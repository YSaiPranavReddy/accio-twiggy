from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import configure_engine, get_session_factory, init_db
from app.agent.circuit_breaker import reset_circuit_breakers
from app.main import create_app
from app.services.rate_limit import reset_rate_limits
from app.services.seed import seed_dataset
from app.services.weather_cache import clear_weather_cache


@pytest.fixture(autouse=True)
def _reset_in_memory_state():
    reset_rate_limits()
    clear_weather_cache()
    reset_circuit_breakers()
    yield
    reset_rate_limits()
    clear_weather_cache()
    reset_circuit_breakers()


@pytest.fixture(scope="session")
def test_db_path() -> Path:
    fd, path = tempfile.mkstemp(prefix="twiggy_test_", suffix=".db")
    os.close(fd)
    p = Path(path)
    yield p
    try:
        p.unlink(missing_ok=True)
    except Exception:
        pass


@pytest.fixture()
def app_and_client(test_db_path: Path):
    configure_engine(f"sqlite:///{test_db_path.as_posix()}")
    get_settings.cache_clear()
    init_db()
    db = get_session_factory()()
    try:
        seed_dataset(db)
    finally:
        db.close()

    app = create_app()
    with TestClient(app) as client:
        yield app, client


@pytest.fixture()
def make_eval_user(app_and_client):
    _app, client = app_and_client

    def _create(diet="veg", allergens=None, city="Bengaluru", budget=500):
        resp = client.post(
            "/api/eval/token",
            json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget},
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        return data, {"Authorization": f"Bearer {data['token']}"}

    return _create
