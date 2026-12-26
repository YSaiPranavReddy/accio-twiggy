from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager
from contextvars import ContextVar

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def _normalize_database_url(url: str) -> str:
    # Support Neon/Heroku-style postgres:// or postgresql:// URLs with psycopg3
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://"):]
    if url.startswith("postgresql://") and "+psycopg" not in url and "+asyncpg" not in url:
        return "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


def _build_engine(url: str) -> Engine:
    normalized = _normalize_database_url(url)
    kwargs: dict = {"pool_pre_ping": True}
    if normalized.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
    elif "pooler." in normalized and normalized.startswith("postgresql+psycopg://"):
        # Neon pooled endpoints run PgBouncer in transaction mode; disable psycopg3 auto-prepared statements
        kwargs["connect_args"] = {"prepare_threshold": None}
    engine = create_engine(normalized, **kwargs)
    if normalized.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
    return engine


_engine: Engine | None = None
_SessionLocal: sessionmaker[Session] | None = None
_session_factory_override: ContextVar[sessionmaker[Session] | None] = ContextVar(
    "twiggy_session_factory_override", default=None
)


@contextmanager
def override_session_factory(factory: sessionmaker[Session]) -> Generator[None, None, None]:
    """Request-local DB isolation hook used by Trust Studio disposable sandbox runs."""
    tok = _session_factory_override.set(factory)
    try:
        yield
    finally:
        _session_factory_override.reset(tok)


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        _engine = _build_engine(get_settings().database_url)
    return _engine


def get_session_factory() -> sessionmaker[Session]:
    override = _session_factory_override.get()
    if override is not None:
        return override
    global _SessionLocal
    if _SessionLocal is None:
        _SessionLocal = sessionmaker(
            bind=get_engine(),
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )
    return _SessionLocal


def configure_engine(url: str) -> None:
    """Reconfigure engine (used by tests to swap in an isolated DB)."""
    global _engine, _SessionLocal
    if _engine is not None:
        _engine.dispose()
    _engine = _build_engine(url)
    _SessionLocal = sessionmaker(
        bind=_engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )


def get_db() -> Generator[Session, None, None]:
    session = get_session_factory()()
    try:
        yield session
    finally:
        session.close()


def init_db() -> None:
    from sqlalchemy import inspect, text

    from app.models import entities  # noqa: F401

    engine = get_engine()
    Base.metadata.create_all(bind=engine)

    # Lightweight additive migration for existing SQLite/Postgres databases
    insp = inspect(engine)
    table_names = set(insp.get_table_names())
    col_type = "JSON" if not engine.dialect.name.startswith("sqlite") else "TEXT"
    migrations = [
        ("chat_sessions", "session_constraints", col_type),
        ("carts", "source_group_id", "VARCHAR(36)"),
        ("group_order_items", "owner_token_hash", "VARCHAR(64)"),
        ("orders", "decision_receipt", col_type),
        ("trust_studio_receipts", "fingerprint", "VARCHAR(64)"),
        ("trust_studio_receipts", "response_json", col_type),
    ]
    for tbl, col, ctype in migrations:
        if tbl in table_names:
            cols = {c["name"] for c in insp.get_columns(tbl)}
            if col not in cols:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN {col} {ctype}"))

    # Ensure composite performance indexes exist on pre-existing SQLite/Postgres databases
    index_ddls = [
        "CREATE INDEX IF NOT EXISTS ix_restaurants_city_open ON restaurants (city, is_open)",
        "CREATE INDEX IF NOT EXISTS ix_dishes_restaurant_price ON dishes (restaurant_id, price)",
        "CREATE INDEX IF NOT EXISTS ix_orders_user_placed ON orders (user_id, placed_at)",
        "CREATE INDEX IF NOT EXISTS ix_chat_messages_session_created ON chat_messages (session_id, created_at)",
    ]
    with engine.begin() as conn:
        for ddl in index_ddls:
            conn.execute(text(ddl))
