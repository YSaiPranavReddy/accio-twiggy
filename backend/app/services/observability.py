from __future__ import annotations

import json
import logging
import secrets
from contextvars import ContextVar
from typing import Any

logger = logging.getLogger("twiggy.structured")

# Per-request correlation ID shared across FastAPI middleware, routes, and the Genie agent
request_id_var: ContextVar[str | None] = ContextVar("twiggy_request_id", default=None)

_SENSITIVE_KEYS = frozenset(
    {
        "password",
        "password_hash",
        "token",
        "bearer",
        "authorization",
        "api_key",
        "confirmation_id",
        "ack_token",
        "participant_token",
        "address",
        "delivery_address",
        "message",
        "prompt",
        "content",
    }
)


def new_request_id() -> str:
    return f"req_{secrets.token_hex(4)}"


def get_request_id() -> str:
    return request_id_var.get() or "req_none"


def sanitize_log_fields(fields: dict[str, Any]) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    for k, v in fields.items():
        if k.lower() in _SENSITIVE_KEYS:
            continue
        clean[k] = v
    return clean


def log_structured(event: str, **fields: Any) -> dict[str, Any]:
    """Emit a single-line JSON structured log without PII, secrets, or tokens."""
    payload = {"event": event, "request_id": get_request_id(), **sanitize_log_fields(fields)}
    logger.info("%s", json.dumps(payload, separators=(",", ":"), default=str))
    return payload
