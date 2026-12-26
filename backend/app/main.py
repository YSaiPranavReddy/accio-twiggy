from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import auth, chat, commerce, evals, groups
from app.config import get_settings
from app.db import get_session_factory, init_db
from app.mcp.server import build_mcp_asgi_app, mcp
from app.services.errors import AppError
from app.services.seed import seed_dataset

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    db = get_session_factory()()
    try:
        info = seed_dataset(db)
        logger.info("Dataset ready: %s", info)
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
        description="Commerce API, remote Streamable HTTP MCP server (/mcp), and LangGraph Genie agent.",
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
        return JSONResponse(status_code=exc.http_status, content={"error": exc.to_dict()})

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

    # Mount official MCP Streamable HTTP server at BOTH /mcp and /mcp/ directly (no 307 redirect!)
    mcp_app = build_mcp_asgi_app()

    @app.middleware("http")
    async def mcp_no_redirect_middleware(request: Request, call_next):
        if request.url.path == "/mcp":
            scope = request.scope
            scope["path"] = "/mcp/"
            if "raw_path" in scope:
                scope["raw_path"] = b"/mcp/"
        return await call_next(request)

    app.mount("/mcp", mcp_app)

    return app


app = create_app()
