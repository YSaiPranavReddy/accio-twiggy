from __future__ import annotations

import hmac
import secrets
import string
from collections import defaultdict
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_current_user
from app.config import get_settings
from app.db import get_db
from app.models import CartItem, Dish, GroupOrder, GroupOrderItem, Restaurant, User
from app.services import commerce
from app.services.errors import AppError
from app.services.guardrails import assert_restaurant_open, is_dish_safe
from app.services.rate_limit import check_rate_limit
from app.services.security import hash_token
from app.services.users import resolve_user_from_token

router = APIRouter(prefix="/api/groups", tags=["groups"])


class CreateGroupRequest(BaseModel):
    restaurant_id: str
    title: str = Field(default="Team Food Order", max_length=120)


class AddGroupItemRequest(BaseModel):
    participant_name: str = Field(min_length=1, max_length=80)
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=20)
    participant_token: str | None = None


def _generate_group_code() -> str:
    alphabet = string.ascii_uppercase + string.digits
    return "TWG-" + "".join(secrets.choice(alphabet) for _ in range(6))


def _resolve_optional_user(db: Session, authorization: str | None) -> User | None:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return resolve_user_from_token(db, parts[1].strip())


def _serialize_group(
    db: Session,
    group: GroupOrder,
    include_menu: bool = True,
    viewer_owner_hash: str | None = None,
    viewer_is_host: bool = False,
) -> dict[str, Any]:
    items = db.scalars(
        select(GroupOrderItem).where(GroupOrderItem.group_id == group.id).order_by(GroupOrderItem.created_at.asc())
    ).all()
    by_person: dict[str, list[dict[str, Any]]] = defaultdict(list)
    total = 0
    for it in items:
        total += it.line_total
        can_remove = False
        if group.status == "OPEN":
            if viewer_is_host:
                can_remove = True
            elif viewer_owner_hash and it.owner_token_hash:
                can_remove = hmac.compare_digest(viewer_owner_hash, it.owner_token_hash)
        by_person[it.participant_name].append(
            {
                "id": it.id,
                "participant_name": it.participant_name,
                "dish_id": it.dish_id,
                "dish_name": it.dish_name,
                "veg_type": it.veg_type,
                "allergens": list(it.allergens or []),
                "unit_price": it.unit_price,
                "quantity": it.quantity,
                "line_total": it.line_total,
                "can_remove": can_remove,
            }
        )

    participants = [
        {
            "name": pname,
            "subtotal": sum(x["line_total"] for x in pitems),
            "item_count": sum(x["quantity"] for x in pitems),
            "items": pitems,
        }
        for pname, pitems in by_person.items()
    ]

    menu_out: list[dict[str, Any]] = []
    if include_menu:
        dishes = db.scalars(
            select(Dish).where(Dish.restaurant_id == group.restaurant_id).order_by(Dish.rating.desc(), Dish.price.asc())
        ).all()
        menu_out = [
            {
                "id": d.id,
                "name": d.name,
                "veg_type": d.veg_type,
                "jain_friendly": bool(d.jain_friendly),
                "spice_level": d.spice_level,
                "allergens": list(d.allergens or []),
                "price": d.price,
                "prep_minutes": d.prep_minutes,
                "rating": round(d.rating, 1),
            }
            for d in dishes
        ]

    return {
        "code": group.code,
        "title": group.title,
        "share_path": f"/group/{group.code}",
        "host_user_id": group.host_user_id,
        "restaurant_id": group.restaurant_id,
        "restaurant_name": group.restaurant_name,
        "city": group.city,
        "status": group.status,
        "placed_order_id": group.placed_order_id,
        "total": total,
        "participant_count": len(participants),
        "item_count": sum(it.quantity for it in items),
        "per_person_even_split": round(total / max(1, len(participants))) if participants else 0,
        "participants": participants,
        "menu": menu_out,
        "created_at": group.created_at.isoformat() if group.created_at else None,
    }


@router.get("")
def list_my_groups(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    groups = db.scalars(
        select(GroupOrder).where(GroupOrder.host_user_id == user.id).order_by(GroupOrder.created_at.desc()).limit(20)
    ).all()
    return {"groups": [_serialize_group(db, g, include_menu=False, viewer_is_host=True) for g in groups]}


@router.post("")
def create_group_order(
    payload: CreateGroupRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    check_rate_limit("group_create", user.id, get_settings().rate_limit_group_per_min)
    rid = payload.restaurant_id.strip().upper()
    restaurant = db.get(Restaurant, rid)
    if not restaurant:
        raise AppError("RESTAURANT_NOT_FOUND", f"Restaurant '{rid}' not found.", http_status=404)
    if restaurant.city.strip().lower() != user.city.strip().lower():
        raise AppError(
            "CITY_MISMATCH",
            f"'{restaurant.name}' is in {restaurant.city}, but your city is {user.city}.",
            f"Pick an open restaurant in {user.city}.",
            400,
        )
    assert_restaurant_open(restaurant)

    code = _generate_group_code()
    while db.scalar(select(GroupOrder).where(GroupOrder.code == code)):
        code = _generate_group_code()

    group = GroupOrder(
        code=code,
        host_user_id=user.id,
        restaurant_id=restaurant.id,
        restaurant_name=restaurant.name,
        city=restaurant.city,
        title=(payload.title or "Team Food Order").strip()[:120],
        status="OPEN",
    )
    db.add(group)
    db.commit()
    db.refresh(group)
    return _serialize_group(db, group, include_menu=True, viewer_is_host=True)


@router.get("/{code}")
def get_group_order(
    code: str,
    authorization: str | None = Header(default=None),
    x_participant_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Public share-link endpoint so invited friends can browse and add items without signing up."""
    group = db.scalar(select(GroupOrder).where(GroupOrder.code == code.strip().upper()))
    if not group:
        raise HTTPException(status_code=404, detail="Group order not found.")
    viewer = _resolve_optional_user(db, authorization)
    is_host = bool(viewer and viewer.id == group.host_user_id)
    owner_hash = hash_token(x_participant_token.strip()) if x_participant_token and x_participant_token.strip() else None
    return _serialize_group(db, group, include_menu=True, viewer_owner_hash=owner_hash, viewer_is_host=is_host)


@router.post("/{code}/items")
def add_group_item(
    code: str,
    payload: AddGroupItemRequest,
    authorization: str | None = Header(default=None),
    x_participant_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    group = db.scalar(select(GroupOrder).where(GroupOrder.code == code.strip().upper()))
    if not group:
        raise HTTPException(status_code=404, detail="Group order not found.")
    if group.status != "OPEN":
        raise AppError(
            "GROUP_LOCKED",
            f"This group order is currently {group.status} and cannot be modified.",
            "Ask the host to reopen it or start a new group order." if group.status == "CHECKOUT_PENDING" else "This order has already been placed.",
            400,
        )

    restaurant = db.get(Restaurant, group.restaurant_id)
    if not restaurant:
        raise AppError("RESTAURANT_NOT_FOUND", "Group restaurant missing.", http_status=404)
    assert_restaurant_open(restaurant)

    dish = db.get(Dish, payload.dish_id.strip().upper())
    if not dish or dish.restaurant_id != group.restaurant_id:
        raise AppError(
            "DISH_NOT_FOUND",
            f"Dish '{payload.dish_id}' does not belong to {group.restaurant_name}.",
            http_status=400,
        )

    raw_token = (x_participant_token or payload.participant_token or "").strip()
    issued_token = raw_token or f"gp_{secrets.token_urlsafe(24)}"
    owner_hash = hash_token(issued_token)

    item = GroupOrderItem(
        group_id=group.id,
        participant_name=payload.participant_name.strip()[:80],
        owner_token_hash=owner_hash,
        dish_id=dish.id,
        dish_name=dish.name,
        veg_type=dish.veg_type,
        allergens=list(dish.allergens or []),
        unit_price=dish.price,
        quantity=payload.quantity,
        line_total=dish.price * payload.quantity,
    )
    db.add(item)
    db.commit()

    viewer = _resolve_optional_user(db, authorization)
    is_host = bool(viewer and viewer.id == group.host_user_id)
    out = _serialize_group(db, group, include_menu=False, viewer_owner_hash=owner_hash, viewer_is_host=is_host)
    if not raw_token:
        out["participant_token"] = issued_token
    return out


@router.delete("/{code}/items/{item_id}")
def remove_group_item(
    code: str,
    item_id: str,
    authorization: str | None = Header(default=None),
    x_participant_token: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Only the host OR the participant with matching X-Participant-Token may remove an item."""
    group = db.scalar(select(GroupOrder).where(GroupOrder.code == code.strip().upper()))
    if not group:
        raise HTTPException(status_code=404, detail="Group order not found.")
    if group.status != "OPEN":
        raise AppError(
            "GROUP_LOCKED",
            f"This group order is currently {group.status} and cannot be modified.",
            http_status=400,
        )

    item = db.scalar(select(GroupOrderItem).where(GroupOrderItem.id == item_id, GroupOrderItem.group_id == group.id))
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")

    viewer = _resolve_optional_user(db, authorization)
    is_host = bool(viewer and viewer.id == group.host_user_id)
    owner_hash = hash_token(x_participant_token.strip()) if x_participant_token and x_participant_token.strip() else None

    if not is_host:
        if not owner_hash or not item.owner_token_hash or not hmac.compare_digest(owner_hash, item.owner_token_hash):
            raise AppError(
                "FORBIDDEN",
                "You can only remove items you added yourself (or be the group host).",
                http_status=403,
            )

    db.delete(item)
    db.commit()
    return _serialize_group(db, group, include_menu=False, viewer_owner_hash=owner_hash, viewer_is_host=is_host)


@router.post("/{code}/reopen")
def reopen_group_order(
    code: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Host unlocks a CHECKOUT_PENDING group so participants can edit items again."""
    group = db.scalar(select(GroupOrder).where(GroupOrder.code == code.strip().upper()))
    if not group:
        raise AppError("GROUP_NOT_FOUND", "Group order not found.", http_status=404)
    if group.host_user_id != user.id:
        raise AppError("FORBIDDEN", "Only the group host can reopen this group.", http_status=403)
    if group.status == "PLACED":
        raise AppError("GROUP_CLOSED", "This group order has already been placed.", http_status=400)
    group.status = "OPEN"
    # Unlink host cart and invalidate any issued confirmations if tied to this group
    cart = commerce.get_or_create_cart(db, user)
    if cart.source_group_id == group.id:
        commerce._unlink_pending_group(db, user, cart)
    db.commit()
    return _serialize_group(db, group, include_menu=False, viewer_is_host=True)


@router.post("/{code}/prepare-checkout")
def prepare_group_checkout(
    code: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Atomically validate ALL group dishes against host guardrails BEFORE modifying the host's cart.

    If ANY check fails (allergen, diet, city, closed, budget), the host's original cart is 100% preserved!
    """
    group = db.scalar(
        select(GroupOrder).options(joinedload(GroupOrder.items)).where(GroupOrder.code == code.strip().upper())
    )
    if not group:
        raise AppError("GROUP_NOT_FOUND", "Group order not found.", http_status=404)
    if group.host_user_id != user.id:
        raise AppError("FORBIDDEN", "Only the group host can check out this order.", http_status=403)
    if group.status == "PLACED":
        raise AppError("GROUP_CLOSED", "This group order has already been placed.", http_status=400)
    if not group.items:
        raise AppError("EMPTY_GROUP", "Add at least one item before checking out.", http_status=400)

    restaurant = db.get(Restaurant, group.restaurant_id)
    if not restaurant:
        raise AppError("RESTAURANT_NOT_FOUND", "Group restaurant missing.", http_status=404)
    if restaurant.city.strip().lower() != user.city.strip().lower():
        raise AppError(
            "CITY_MISMATCH",
            f"'{restaurant.name}' is in {restaurant.city}, but your delivery address is in {user.city}.",
            http_status=400,
        )
    assert_restaurant_open(restaurant)

    # ---------- 1. VALIDATE EVERYTHING BEFORE TOUCHING HOST CART ----------
    cart = commerce.get_or_create_cart(db, user)
    eff_diet, eff_allergens = commerce.get_effective_restrictions(user, cart)

    agg: dict[str, int] = defaultdict(int)
    for it in group.items:
        agg[it.dish_id] += it.quantity

    validated_dishes: list[tuple[Dish, int]] = []
    group_total = 0
    for did, qty in agg.items():
        dish = db.get(Dish, did)
        if not dish or dish.restaurant_id != restaurant.id:
            raise AppError(
                "DISH_NOT_FOUND",
                f"Dish '{did}' is no longer available from {restaurant.name}.",
                "Remove it from the group order and try again.",
                400,
            )
        safe, reasons = is_dish_safe(dish, eff_diet, eff_allergens)
        if not safe:
            code_err = "ALLERGEN_CONFLICT" if any("allergen" in r for r in reasons) else "DIET_VIOLATION"
            raise AppError(
                code=code_err,
                message=f"Group item '{dish.name}' violates your safety rules: {'; '.join(reasons)}. Your personal cart was NOT changed.",
                suggestion="Remove the incompatible item from the group order before checking out.",
                http_status=400,
            )
        validated_dishes.append((dish, qty))
        group_total += dish.price * qty

    if cart.max_total_cap is not None and group_total > cart.max_total_cap:
        raise AppError(
            code="BUDGET_EXCEEDED",
            message=f"Group total ₹{group_total} exceeds your hard budget cap of ₹{cart.max_total_cap}. Your personal cart was NOT changed.",
            suggestion="Remove items or explicitly raise your budget before checking out.",
            http_status=400,
        )

    # ---------- 2. ATOMICALLY REPLACE CART & LOCK GROUP AS CHECKOUT_PENDING ----------
    try:
        reopened_previous_group_code: str | None = None
        if cart.source_group_id and cart.source_group_id != group.id:
            prev_group = db.get(GroupOrder, cart.source_group_id)
            if prev_group:
                reopened_previous_group_code = prev_group.code
            # Automatically reopen the previous pending group and revoke its confirmations
            commerce._unlink_pending_group(db, user, cart)

        for ci in list(cart.items):
            db.delete(ci)
        cart.restaurant_id = restaurant.id
        cart.source_group_id = group.id
        group.status = "CHECKOUT_PENDING"
        db.flush()
        for dish, qty in validated_dishes:
            db.add(CartItem(cart_id=cart.id, dish_id=dish.id, quantity=qty))
        db.flush()

        preview = commerce.preview_order(db, user)
        preview["group_code"] = group.code
        preview["group_status"] = group.status
        if reopened_previous_group_code:
            preview["reopened_previous_group_code"] = reopened_previous_group_code
        return preview
    except Exception:
        db.rollback()
        raise
