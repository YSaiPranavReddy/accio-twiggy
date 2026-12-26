from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ApiToken, Cart, User

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
from app.services.errors import AppError
from app.services.geo import get_city_center
from app.services.guardrails import normalize_allergens, normalize_city, normalize_diet
from app.services.security import (
    generate_opaque_token,
    hash_password,
    hash_token,
    token_expiry,
    verify_password,
)


def serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "address": user.address,
        "city": user.city,
        "lat": round(user.lat, 5),
        "lng": round(user.lng, 5),
        "diet": user.diet,
        "allergens": list(user.allergens or []),
        "budget": user.budget,
        "is_eval": user.is_eval,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


def issue_token(db: Session, user: User, label: str = "session") -> str:
    raw = generate_opaque_token()
    tok = ApiToken(
        token_hash=hash_token(raw),
        user_id=user.id,
        label=label,
        expires_at=token_expiry(),
    )
    db.add(tok)
    db.commit()
    return raw


def signup_user(
    db: Session,
    *,
    email: str,
    password: str,
    name: str = "Twiggy User",
    address: str | None = None,
    city: str = "Bengaluru",
    diet: str = "veg",
    allergens: list[str] | None = None,
    budget: int = 500,
) -> tuple[User, str]:
    clean_email = email.strip().lower()
    if not EMAIL_RE.match(clean_email):
        raise AppError("INVALID_EMAIL", "Please provide a valid email address.", http_status=400)
    if len(password) < 8:
        raise AppError("WEAK_PASSWORD", "Password must be at least 8 characters.", http_status=400)
    existing = db.scalar(select(User).where(User.email == clean_email))
    if existing:
        raise AppError("EMAIL_EXISTS", "An account with this email already exists.", "Try logging in instead.", 409)

    norm_city = normalize_city(city)
    norm_diet = normalize_diet(diet)
    norm_allergens = normalize_allergens(allergens)
    lat, lng = get_city_center(db, norm_city)

    user = User(
        email=clean_email,
        name=(name or "Twiggy User").strip()[:120],
        password_hash=hash_password(password),
        address=(address or f"{norm_city} City Centre").strip()[:500],
        city=norm_city,
        lat=lat,
        lng=lng,
        diet=norm_diet,
        allergens=norm_allergens,
        budget=max(50, int(budget)),
        is_eval=False,
    )
    db.add(user)
    db.flush()
    # Create the user's initial cart atomically in the same transaction to eliminate first-login races
    db.add(Cart(user_id=user.id, session_allergens=[], session_diet=None, max_total_cap=None))
    db.commit()
    db.refresh(user)
    token = issue_token(db, user, label="signup")
    return user, token


def login_user(db: Session, *, email: str, password: str) -> tuple[User, str]:
    clean_email = email.strip().lower()
    user = db.scalar(select(User).where(User.email == clean_email))
    if not user or not verify_password(password, user.password_hash):
        raise AppError("INVALID_CREDENTIALS", "Invalid email or password.", http_status=401)
    token = issue_token(db, user, label="login")
    return user, token


def create_eval_user_token(
    db: Session,
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
    address: str | None = None,
) -> tuple[User, str]:
    norm_city = normalize_city(city)
    norm_diet = normalize_diet(diet)
    norm_allergens = normalize_allergens(allergens)
    lat, lng = get_city_center(db, norm_city)

    uid = uuid.uuid4().hex[:12]
    user = User(
        email=f"eval-{uid}@twiggy.local",
        name=f"Eval User ({norm_city})",
        password_hash=hash_password(uuid.uuid4().hex),
        address=(address or f"{norm_city} City Centre").strip()[:500],
        city=norm_city,
        lat=lat,
        lng=lng,
        diet=norm_diet,
        allergens=norm_allergens,
        budget=max(1, int(budget)),
        is_eval=True,
    )
    db.add(user)
    db.flush()
    db.add(Cart(user_id=user.id, session_allergens=[], session_diet=None, max_total_cap=None))
    db.commit()
    db.refresh(user)
    token = issue_token(db, user, label="eval")
    return user, token


def update_user_profile(
    db: Session,
    user: User,
    *,
    name: str | None = None,
    address: str | None = None,
    city: str | None = None,
    diet: str | None = None,
    allergens: list[str] | None = None,
    budget: int | None = None,
) -> User:
    if name is not None:
        user.name = name.strip()[:120] or user.name
    if address is not None:
        user.address = address.strip()[:500] or user.address
    if city is not None:
        norm_city = normalize_city(city)
        if norm_city != user.city:
            user.city = norm_city
            user.lat, user.lng = get_city_center(db, norm_city)
    if diet is not None:
        user.diet = normalize_diet(diet)
    if allergens is not None:
        user.allergens = normalize_allergens(allergens)
    if budget is not None:
        if budget < 50:
            raise AppError("INVALID_BUDGET", "Budget must be at least ₹50.", http_status=400)
        user.budget = int(budget)
    db.commit()
    db.refresh(user)
    return user


def resolve_user_from_token(db: Session, raw_token: str) -> User | None:
    if not raw_token:
        return None
    hashed = hash_token(raw_token.strip())
    tok = db.scalar(select(ApiToken).where(ApiToken.token_hash == hashed))
    if not tok or tok.revoked_at is not None:
        return None
    exp = tok.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp <= datetime.now(timezone.utc):
        return None
    return db.get(User, tok.user_id)


def revoke_token(db: Session, raw_token: str) -> bool:
    hashed = hash_token(raw_token.strip())
    tok = db.scalar(select(ApiToken).where(ApiToken.token_hash == hashed))
    if not tok:
        return False
    tok.revoked_at = datetime.now(timezone.utc)
    db.commit()
    return True


def cleanup_expired_eval_accounts(
    db: Session,
    *,
    max_age_hours: int = 72,
    dry_run: bool = False,
) -> dict[str, int]:
    """Remove old ephemeral eval/demo accounts plus expired tokens and confirmations."""
    from datetime import timedelta

    from sqlalchemy import delete, func, or_

    from app.models import Confirmation

    now = datetime.now(timezone.utc)
    user_cutoff = now - timedelta(hours=max(1, int(max_age_hours)))
    tok_cutoff = now - timedelta(days=1)

    eval_users_q = select(func.count()).select_from(User).where(User.is_eval.is_(True), User.created_at < user_cutoff)
    stale_tokens_q = (
        select(func.count())
        .select_from(ApiToken)
        .where(or_(ApiToken.expires_at < now, ApiToken.revoked_at < tok_cutoff))
    )
    expired_conf_q = select(func.count()).select_from(Confirmation).where(Confirmation.expires_at < tok_cutoff)

    counts = {
        "eval_users": int(db.scalar(eval_users_q) or 0),
        "stale_tokens": int(db.scalar(stale_tokens_q) or 0),
        "expired_confirmations": int(db.scalar(expired_conf_q) or 0),
    }
    if dry_run:
        return counts

    db.execute(delete(ApiToken).where(or_(ApiToken.expires_at < now, ApiToken.revoked_at < tok_cutoff)))
    db.execute(delete(Confirmation).where(Confirmation.expires_at < tok_cutoff))
    old_evals = db.scalars(select(User).where(User.is_eval.is_(True), User.created_at < user_cutoff)).all()
    for u in old_evals:
        db.delete(u)
    db.commit()
    return counts
