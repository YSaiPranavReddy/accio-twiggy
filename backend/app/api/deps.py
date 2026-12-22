from __future__ import annotations

from fastapi import Depends, Header
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.services.errors import AppError
from app.services.users import resolve_user_from_token


def extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise AppError(
            code="UNAUTHORIZED",
            message="Missing Authorization header.",
            suggestion="Provide Authorization: Bearer <token>.",
            http_status=401,
        )
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise AppError(
            code="UNAUTHORIZED",
            message="Invalid Authorization header format.",
            suggestion="Use Authorization: Bearer <token>.",
            http_status=401,
        )
    return parts[1].strip()


def get_current_user(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> User:
    token = extract_bearer_token(authorization)
    user = resolve_user_from_token(db, token)
    if not user:
        raise AppError(
            code="UNAUTHORIZED",
            message="Invalid or expired token.",
            suggestion="Log in again or request a fresh token via POST /api/eval/token.",
            http_status=401,
        )
    return user
