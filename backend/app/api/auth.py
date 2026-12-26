from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy.orm import Session

from app.api.deps import extract_bearer_token, get_current_user
from app.config import get_settings
from app.db import get_db
from app.models import User
from app.schemas.api import EvalTokenRequest, LoginRequest, ProfileUpdateRequest, SignupRequest
from app.services.commerce import get_preference_summary
from app.services.rate_limit import check_rate_limit, get_client_ip
from app.services.users import (
    create_eval_user_token,
    login_user,
    revoke_token,
    serialize_user,
    signup_user,
    update_user_profile,
)

router = APIRouter(prefix="/api", tags=["auth"])


@router.post("/auth/signup")
def signup(payload: SignupRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    check_rate_limit("signup", get_client_ip(request), get_settings().rate_limit_signup_per_min)
    user, token = signup_user(
        db,
        email=payload.email,
        password=payload.password,
        name=payload.name,
        address=payload.address,
        city=payload.city,
        diet=payload.diet,
        allergens=payload.allergens,
        budget=payload.budget,
    )
    return {"token": token, "user": serialize_user(user)}


@router.post("/auth/login")
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    check_rate_limit("login", get_client_ip(request), get_settings().rate_limit_login_per_min)
    user, token = login_user(db, email=payload.email, password=payload.password)
    return {"token": token, "user": serialize_user(user)}


@router.post("/auth/logout")
def logout(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict:
    token = extract_bearer_token(authorization)
    revoke_token(db, token)
    return {"ok": True}


@router.get("/profile")
def get_profile(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    return {
        "user": serialize_user(user),
        "preferences": get_preference_summary(db, user),
    }


@router.put("/profile")
def put_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    updated = update_user_profile(
        db,
        user,
        name=payload.name,
        address=payload.address,
        city=payload.city,
        diet=payload.diet,
        allergens=payload.allergens,
        budget=payload.budget,
    )
    return {"user": serialize_user(updated)}


@router.post("/eval/token")
def create_eval_token(payload: EvalTokenRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    """Required contract for automated evaluation tests.

    Creates a fresh user placed at the city centre with the specified profile
    and returns a bearer token usable for both REST and MCP (/mcp).
    """
    check_rate_limit("eval_token", get_client_ip(request), get_settings().rate_limit_eval_token_per_min)
    user, token = create_eval_user_token(
        db,
        diet=payload.diet,
        allergens=payload.allergens,
        city=payload.city,
        budget=payload.budget,
        address=payload.address,
    )
    return {
        "token": token,
        "user_id": user.id,
        "city": user.city,
        "diet": user.diet,
        "allergens": list(user.allergens or []),
        "budget": user.budget,
        "address": user.address,
    }
