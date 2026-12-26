from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import auth, chat, commerce, console, evals, groups, trust_studio
from app.config import get_settings
from app.db import get_session_factory, init_db
from app.mcp.server import build_mcp_asgi_app, mcp
from app.services.errors import AppError
from app.services.observability import log_structured, new_request_id, request_id_var
from app.services.seed import seed_dataset
from app.services.users import cleanup_expired_eval_accounts

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    init_db()
    db = get_session_factory()()
    try:
        info = seed_dataset(db)
        logger.info("Dataset ready: %s", info)
        if settings.eval_account_max_age_hours > 0:
            try:
                cleaned = cleanup_expired_eval_accounts(db, max_age_hours=settings.eval_account_max_age_hours)
                if any(cleaned.values()):
                    log_structured("startup_cleanup", **cleaned)
            except Exception as exc:
                logger.warning("Startup demo-account cleanup skipped: %s", exc)
                db.rollback()
    finally:
        db.close()

    # Run MCP session manager lifespan cleanly if supported
    try:
        async with mcp.session_manager.run():
            yield
    except Exception:
        yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Twiggy Genie API",
        version="1.0.0",
        description="Commerce API, remote Streamable HTTP MCP server (/mcp), and streaming tool-calling Genie agent.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(AppError)
    async def app_error_handler(_request: Request, exc: AppError):
        headers = {}
        if exc.http_status == 429 and exc.extra and exc.extra.get("retry_after_seconds"):
            headers["Retry-After"] = str(exc.extra["retry_after_seconds"])
        return JSONResponse(status_code=exc.http_status, content={"error": exc.to_dict()}, headers=headers)

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "service": "twiggy-genie",
            "llm_configured": bool(settings.gemini_api_key or settings.groq_api_key),
            "enforce_open_hours": settings.enforce_open_hours,
        }

    app.include_router(auth.router)
    app.include_router(commerce.router)
    app.include_router(chat.router)
    app.include_router(evals.router)
    app.include_router(groups.router)
    app.include_router(console.router)
    app.include_router(trust_studio.router)

    # Mount official MCP Streamable HTTP server at BOTH /mcp and /mcp/ directly (no 307 redirect!)
    mcp_app = build_mcp_asgi_app()

    @app.middleware("http")
    async def request_context_and_mcp_middleware(request: Request, call_next):
        incoming_id = (request.headers.get("x-request-id") or "").strip()[:64]
        req_id = incoming_id or new_request_id()
        token = request_id_var.set(req_id)
        t0 = time.perf_counter()

        # Rewrite /mcp -> /mcp/ directly so automated MCP clients never see a 307 redirect
        if request.url.path == "/mcp":
            scope = request.scope
            scope["path"] = "/mcp/"
            if "raw_path" in scope:
                scope["raw_path"] = b"/mcp/"

        try:
            response = await call_next(request)
            response.headers["X-Request-ID"] = req_id
            if request.url.path != "/health":
                log_structured(
                    "http_request",
                    method=request.method,
                    path=request.url.path,
                    status_code=response.status_code,
                    latency_ms=int((time.perf_counter() - t0) * 1000),
                )
            return response
        finally:
            request_id_var.reset(token)

    app.mount("/mcp", mcp_app)

    return app


app = create_app()
