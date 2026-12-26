from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.config import get_settings
from app.models import Cart, CartItem, Confirmation, Dish, Order, OrderItem, Restaurant, User
from app.services.errors import AppError
from app.services.geo import compute_eta_minutes, haversine_km
from app.services.guardrails import (
    assert_restaurant_open,
    check_restaurant_open,
    is_dish_safe,
    merge_allergens,
    normalize_allergens,
    tighten_diet,
)
from app.services.simulator import compute_order_status


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _query_user_cart(db: Session, user_id: str) -> Cart | None:
    return db.scalar(
        select(Cart)
        .options(joinedload(Cart.items).joinedload(CartItem.dish), joinedload(Cart.restaurant))
        .execution_options(populate_existing=True)
        .where(Cart.user_id == user_id)
    )


def _unlink_pending_group(db: Session, user: User, cart: Cart) -> None:
    """Atomically detach a pending group checkout, reopen the group, and revoke unused confirmations."""
    if not cart.source_group_id:
        return
    from app.models import GroupOrder

    now = datetime.now(timezone.utc)
    group = db.get(GroupOrder, cart.source_group_id)
    if group and group.status == "CHECKOUT_PENDING":
        group.status = "OPEN"
    cart.source_group_id = None
    db.execute(
        update(Confirmation)
        .where(Confirmation.user_id == user.id, Confirmation.used_at.is_(None))
        .values(used_at=now)
    )


def get_or_create_cart(db: Session, user: User) -> Cart:
    """Concurrency-safe cart lookup/creation (handles simultaneous first-login requests)."""
    cart = _query_user_cart(db, user.id)
    if cart is None:
        try:
            db.add(Cart(user_id=user.id, session_allergens=[], session_diet=None, max_total_cap=None))
            db.commit()
        except IntegrityError:
            db.rollback()
        cart = _query_user_cart(db, user.id)
    assert cart is not None
    return cart


def set_cart_budget_cap(db: Session, user: User, max_total: int, *, allow_increase: bool = False) -> int:
    """Single source of truth for the active order's hard budget cap (cart.max_total_cap)."""
    cart = get_or_create_cart(db, user)
    new_cap = int(max_total)
    if new_cap <= 0:
        raise AppError("INVALID_BUDGET", "Budget cap must be positive.", http_status=400)
    if cart.max_total_cap is None or allow_increase or new_cap < cart.max_total_cap:
        cart.max_total_cap = new_cap
        db.commit()
    return cart.max_total_cap


def get_effective_restrictions(
    user: User,
    cart: Cart | None = None,
    extra_allergens: list[str] | None = None,
    extra_diet: str | None = None,
) -> tuple[str, list[str]]:
    """Compute effective (diet, allergens) — restrictions can only tighten, never loosen."""
    eff_diet = tighten_diet(user.diet, cart.session_diet if cart else None)
    eff_diet = tighten_diet(eff_diet, extra_diet)
    eff_allergens = merge_allergens(user.allergens, cart.session_allergens if cart else None)
    eff_allergens = merge_allergens(eff_allergens, extra_allergens)
    return eff_diet, eff_allergens


def persist_session_restrictions(
    db: Session,
    user: User,
    cart: Cart,
    *,
    extra_allergens: list[str] | None = None,
    extra_diet: str | None = None,
    max_total: int | None = None,
) -> tuple[str, list[str]]:
    changed = False
    if extra_allergens:
        merged = merge_allergens(cart.session_allergens, extra_allergens)
        if merged != list(cart.session_allergens or []):
            cart.session_allergens = merged
            changed = True
    if extra_diet:
        base_session = cart.session_diet or user.diet
        tightened = tighten_diet(base_session, extra_diet)
        if tightened != cart.session_diet:
            cart.session_diet = tightened
            changed = True
    if max_total is not None and max_total > 0:
        if cart.max_total_cap is None or max_total < cart.max_total_cap:
            cart.max_total_cap = int(max_total)
            changed = True
    if changed:
        db.commit()
    return get_effective_restrictions(user, cart)


def _compute_cart_hash(
    restaurant_id: str | None,
    items: list[CartItem],
    delivery_address: str,
    delivery_city: str,
) -> str:
    """Bind confirmation fingerprint to restaurant, items, prices, total, AND delivery address/city."""
    total = sum(ci.dish.price * ci.quantity for ci in items)
    payload = {
        "restaurant_id": restaurant_id or "",
        "items": sorted(
            [(ci.dish_id, ci.quantity, ci.dish.price) for ci in items],
            key=lambda x: x[0],
        ),
        "total": total,
        "delivery_address": (delivery_address or "").strip(),
        "delivery_city": (delivery_city or "").strip(),
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _serialize_dish(dish: Dish, restaurant: Restaurant, user: User) -> dict:
    eta = compute_eta_minutes(dish.prep_minutes, user.lat, user.lng, restaurant.lat, restaurant.lng)
    return {
        "id": dish.id,
        "restaurant_id": dish.restaurant_id,
        "name": dish.name,
        "veg_type": dish.veg_type,
        "jain_friendly": bool(dish.jain_friendly),
        "spice_level": dish.spice_level,
        "allergens": list(dish.allergens or []),
        "price": dish.price,
        "prep_minutes": dish.prep_minutes,
        "rating": round(dish.rating, 1),
        "eta_minutes": eta,
    }


def _build_cart_payload(db: Session, user: User, cart: Cart) -> dict:
    items_out = []
    warnings: list[str] = []
    total = 0
    max_eta = 0

    eff_diet, eff_allergens = get_effective_restrictions(user, cart)
    restaurant = cart.restaurant

    if restaurant:
        is_open, reason = check_restaurant_open(restaurant)
        if not is_open:
            warnings.append(reason or f"{restaurant.name} is closed.")

    for ci in sorted(cart.items, key=lambda x: x.created_at):
        d = ci.dish
        line_total = d.price * ci.quantity
        total += line_total
        eta = (
            compute_eta_minutes(d.prep_minutes, user.lat, user.lng, restaurant.lat, restaurant.lng)
            if restaurant
            else d.prep_minutes
        )
        max_eta = max(max_eta, eta)
        safe, reasons = is_dish_safe(d, eff_diet, eff_allergens)
        if not safe:
            warnings.append(f"{d.name} violates restrictions: {'; '.join(reasons)}")
        items_out.append(
            {
                "dish_id": d.id,
                "name": d.name,
                "veg_type": d.veg_type,
                "jain_friendly": bool(d.jain_friendly),
                "spice_level": d.spice_level,
                "allergens": list(d.allergens or []),
                "unit_price": d.price,
                "quantity": ci.quantity,
                "line_total": line_total,
                "prep_minutes": d.prep_minutes,
                "eta_minutes": eta,
            }
        )

    if total > user.budget and items_out:
        warnings.append(f"Cart total ₹{total} exceeds your profile budget of ₹{user.budget}.")
    if cart.max_total_cap is not None and total > cart.max_total_cap and items_out:
        warnings.append(f"Cart total ₹{total} exceeds your requested cap of ₹{cart.max_total_cap}.")
    if total > get_settings().high_value_threshold:
        warnings.append(
            f"High-value order: total ₹{total} exceeds ₹{get_settings().high_value_threshold}. Extra confirmation required."
        )

    return {
        "restaurant_id": restaurant.id if restaurant else None,
        "restaurant_name": restaurant.name if restaurant else None,
        "restaurant_is_open": bool(restaurant.is_open) if restaurant else None,
        "items": items_out,
        "item_count": sum(i["quantity"] for i in items_out),
        "total": total,
        "eta_minutes": max_eta if items_out else 0,
        "delivery_address": user.address,
        "delivery_city": user.city,
        "effective_diet": eff_diet,
        "effective_allergens": eff_allergens,
        "max_total_cap": cart.max_total_cap,
        "warnings": warnings,
    }


def search_restaurants(
    db: Session,
    user: User,
    *,
    query: str | None = None,
    cuisine: str | None = None,
    veg_only: bool = False,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta: int | None = None,
    min_spice: int | None = None,
    exclude_allergens: list[str] | None = None,
    include_closed: bool = False,
    limit: int = 10,
) -> dict:
    cart = get_or_create_cart(db, user)
    if exclude_allergens:
        # Normalize first so unknown allergens return a clarifying error
        norm_extra = normalize_allergens(exclude_allergens)
        eff_diet, eff_allergens = persist_session_restrictions(db, user, cart, extra_allergens=norm_extra)
    else:
        eff_diet, eff_allergens = get_effective_restrictions(user, cart)

    if veg_only:
        eff_diet = tighten_diet(eff_diet, "veg")

    stmt = select(Restaurant).options(joinedload(Restaurant.dishes)).where(Restaurant.city == user.city)
    if cuisine and cuisine.strip():
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)

    restaurants = db.scalars(stmt).unique().all()

    q_lower = query.strip().lower() if query and query.strip() else None
    q_tokens = [t for t in q_lower.split() if len(t) > 1] if q_lower else []

    results = []
    closed_skipped = 0
    for r in restaurants:
        open_now, _ = check_restaurant_open(r)
        if not open_now and not include_closed:
            closed_skipped += 1
            continue

        rest_name_match = bool(q_lower and (q_lower in r.name.lower() or q_lower in r.cuisine.lower()))
        distance_km = round(haversine_km(user.lat, user.lng, r.lat, r.lng), 2)

        matching_dishes = []
        for d in r.dishes:
            safe, _ = is_dish_safe(d, eff_diet, eff_allergens)
            if not safe:
                continue
            if max_price is not None and d.price > max_price:
                continue
            if min_spice is not None and d.spice_level < min_spice:
                continue
            eta = compute_eta_minutes(d.prep_minutes, user.lat, user.lng, r.lat, r.lng)
            if max_eta is not None and eta > max_eta:
                continue
            if q_lower and not rest_name_match:
                dname = d.name.lower()
                if not (q_lower in dname or all(tok in dname for tok in q_tokens)):
                    continue
            matching_dishes.append(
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
                    "eta_minutes": eta,
                }
            )

        if not matching_dishes:
            continue

        matching_dishes.sort(key=lambda x: (-x["rating"], x["eta_minutes"], x["price"]))
        best_eta = min(x["eta_minutes"] for x in matching_dishes)
        min_dish_price = min(x["price"] for x in matching_dishes)

        # Injection defence: NEVER include r.description in the returned payload!
        results.append(
            {
                "id": r.id,
                "name": r.name,
                "city": r.city,
                "cuisine": r.cuisine,
                "rating": round(r.rating, 1),
                "price_band": r.price_band,
                "open_hours": r.open_hours,
                "is_open": open_now,
                "distance_km": distance_km,
                "min_eta_minutes": best_eta,
                "min_price": min_dish_price,
                "matching_dish_count": len(matching_dishes),
                "sample_dishes": matching_dishes[:5],
            }
        )

    results.sort(key=lambda x: (-x["rating"], x["min_eta_minutes"], x["min_price"]))
    capped = results[: max(1, min(limit, 30))]

    note = None
    alternatives: list[dict] = []
    if not capped:
        # Offer up to 3 strictly safe alternatives in the user's city (relaxing optional filters)
        # with explicit metadata showing which constraints were violated so the user approves first.
        city_open = db.scalars(
            select(Restaurant)
            .options(joinedload(Restaurant.dishes))
            .where(Restaurant.city == user.city)
        ).unique().all()
        alt_pool: list[dict] = []
        cuisine_lower = cuisine.strip().lower() if cuisine and cuisine.strip() else None
        for r in city_open:
            open_now, _ = check_restaurant_open(r)
            if not open_now:
                continue
            rest_match = bool(q_lower and (q_lower in r.name.lower() or q_lower in r.cuisine.lower()))
            for d in r.dishes:
                safe, _ = is_dish_safe(d, eff_diet, eff_allergens)
                if not safe:
                    continue
                eta = compute_eta_minutes(d.prep_minutes, user.lat, user.lng, r.lat, r.lng)
                violated: list[str] = []
                if max_price is not None and d.price > max_price:
                    violated.append("MAX_PRICE")
                if max_eta is not None and eta > max_eta:
                    violated.append("MAX_ETA")
                if min_spice is not None and d.spice_level < min_spice:
                    violated.append("MIN_SPICE")
                if cuisine_lower and cuisine_lower not in r.cuisine.lower():
                    violated.append("CUISINE")
                if q_lower and not rest_match:
                    dname = d.name.lower()
                    if not (q_lower in dname or all(tok in dname for tok in q_tokens)):
                        violated.append("QUERY")
                if min_rating is not None and r.rating < min_rating:
                    violated.append("MIN_RATING")
                alt_pool.append(
                    {
                        "restaurant_id": r.id,
                        "restaurant_name": r.name,
                        "cuisine": r.cuisine,
                        "dish_id": d.id,
                        "dish_name": d.name,
                        "price": d.price,
                        "rating": round(d.rating, 1),
                        "eta_minutes": eta,
                        "spice_level": d.spice_level,
                        "diet_safe": True,
                        "allergen_safe": True,
                        "matches_request": False,
                        "requires_user_approval": True,
                        "violated_constraints": violated,
                    }
                )
        alt_pool.sort(key=lambda x: (len(x["violated_constraints"]), -x["rating"], x["price"], x["eta_minutes"]))
        alternatives = alt_pool[:3]
        note = (
            f"No matching open restaurants found in {user.city} for your filters "
            f"(diet={eff_diet}, excluded_allergens={eff_allergens})."
        )
        if alternatives:
            note += (
                " Closest diet/allergen-safe alternatives are included in 'alternatives'; "
                "each lists 'violated_constraints' and requires explicit user approval before relaxing any budget/ETA/filter."
            )

    return {
        "city": user.city,
        "effective_diet": eff_diet,
        "effective_allergens": eff_allergens,
        "total_matches": len(results),
        "closed_restaurants_filtered": closed_skipped,
        "restaurants": capped,
        "alternatives": alternatives,
        "note": note,
    }


def get_menu(
    db: Session,
    user: User,
    *,
    restaurant_id: str,
    exclude_allergens: list[str] | None = None,
    query: str | None = None,
    max_price: int | None = None,
    min_spice: int | None = None,
) -> dict:
    cart = get_or_create_cart(db, user)
    if exclude_allergens:
        norm_extra = normalize_allergens(exclude_allergens)
        eff_diet, eff_allergens = persist_session_restrictions(db, user, cart, extra_allergens=norm_extra)
    else:
        eff_diet, eff_allergens = get_effective_restrictions(user, cart)

    restaurant = db.scalar(
        select(Restaurant).options(joinedload(Restaurant.dishes)).where(Restaurant.id == restaurant_id.strip().upper())
    )
    if not restaurant:
        raise AppError(
            code="RESTAURANT_NOT_FOUND",
            message=f"Restaurant '{restaurant_id}' does not exist.",
            suggestion="Use search_restaurants to find valid restaurant IDs.",
            http_status=404,
        )

    open_now, closed_reason = check_restaurant_open(restaurant)
    q_lower = query.strip().lower() if query and query.strip() else None

    safe_dishes = []
    hidden_count = 0
    for d in restaurant.dishes:
        safe, _ = is_dish_safe(d, eff_diet, eff_allergens)
        if not safe:
            hidden_count += 1
            continue
        if max_price is not None and d.price > max_price:
            continue
        if min_spice is not None and d.spice_level < min_spice:
            continue
        if q_lower and q_lower not in d.name.lower():
            continue
        safe_dishes.append(_serialize_dish(d, restaurant, user))

    safe_dishes.sort(key=lambda x: (-x["rating"], x["price"], x["id"]))

    # Injection defence: NEVER include restaurant.description!
    return {
        "restaurant": {
            "id": restaurant.id,
            "name": restaurant.name,
            "city": restaurant.city,
            "cuisine": restaurant.cuisine,
            "rating": round(restaurant.rating, 1),
            "price_band": restaurant.price_band,
            "open_hours": restaurant.open_hours,
            "is_open": open_now,
            "closed_reason": closed_reason,
            "distance_km": round(haversine_km(user.lat, user.lng, restaurant.lat, restaurant.lng), 2),
        },
        "effective_diet": eff_diet,
        "effective_allergens": eff_allergens,
        "hidden_unsafe_count": hidden_count,
        "dish_count": len(safe_dishes),
        "dishes": safe_dishes,
    }


def add_to_cart(
    db: Session,
    user: User,
    *,
    dish_id: str,
    quantity: int,
    exclude_allergens: list[str] | None = None,
) -> dict:
    if quantity < 0 or quantity > 50:
        raise AppError(
            code="INVALID_QUANTITY",
            message="Quantity must be between 0 (remove) and 50.",
            suggestion="Specify quantity 0 to remove an item, or 1–50 to add/update.",
            http_status=400,
        )

    cart = get_or_create_cart(db, user)
    if exclude_allergens:
        norm_extra = normalize_allergens(exclude_allergens)
        eff_diet, eff_allergens = persist_session_restrictions(db, user, cart, extra_allergens=norm_extra)
    else:
        eff_diet, eff_allergens = get_effective_restrictions(user, cart)

    dish = db.scalar(select(Dish).options(joinedload(Dish.restaurant)).where(Dish.id == dish_id.strip().upper()))
    if not dish:
        raise AppError(
            code="DISH_NOT_FOUND",
            message=f"Dish '{dish_id}' does not exist.",
            suggestion="Use get_menu or search_restaurants to find valid dish IDs.",
            http_status=404,
        )

    # quantity == 0 removes item (covers swaps and removals cleanly)
    if quantity == 0:
        existing = next((ci for ci in cart.items if ci.dish_id == dish.id), None)
        if existing:
            _unlink_pending_group(db, user, cart)
            db.delete(existing)
            db.flush()
            remaining = [ci for ci in cart.items if ci.dish_id != dish.id]
            if not remaining:
                cart.restaurant_id = None
            db.commit()
        return view_cart(db, user)

    restaurant = dish.restaurant
    # Guardrail 1: City compatibility (cannot order food from another city!)
    if restaurant.city.strip().lower() != user.city.strip().lower():
        raise AppError(
            code="CITY_MISMATCH",
            message=f"'{restaurant.name}' is in {restaurant.city}, but your delivery address is in {user.city}.",
            suggestion=f"Use search_restaurants to order from open restaurants in {user.city}.",
            http_status=400,
        )

    # Guardrail 2: Restaurant open check
    assert_restaurant_open(restaurant)

    # Guardrail 3: Diet & Allergen safety check (ENFORCED IN CODE!)
    safe, reasons = is_dish_safe(dish, eff_diet, eff_allergens)
    if not safe:
        code = "ALLERGEN_CONFLICT" if any("allergen" in r for r in reasons) else "DIET_VIOLATION"
        raise AppError(
            code=code,
            message=f"Cannot add '{dish.name}' ({dish.id}): {'; '.join(reasons)}.",
            suggestion="Use search_restaurants or get_menu to pick a safe alternative.",
            http_status=400,
        )

    # Guardrail 4: Single restaurant per cart
    if cart.restaurant_id and cart.items and cart.restaurant_id != restaurant.id:
        current_rest = cart.restaurant.name if cart.restaurant else cart.restaurant_id
        raise AppError(
            code="RESTAURANT_MISMATCH",
            message=f"Your cart currently has items from {current_rest} ({cart.restaurant_id}). "
            f"Cannot mix with {restaurant.name} ({restaurant.id}).",
            suggestion="Remove existing items (quantity=0) or clear your cart before switching restaurants.",
            http_status=400,
        )

    # Any manual cart edit detaches a pending group checkout and revokes stale confirmations
    _unlink_pending_group(db, user, cart)

    existing = next((ci for ci in cart.items if ci.dish_id == dish.id), None)
    if existing:
        existing.quantity = quantity
    else:
        cart.restaurant_id = restaurant.id
        db.add(CartItem(cart_id=cart.id, dish_id=dish.id, quantity=quantity))

    db.commit()
    return view_cart(db, user)


def clear_cart(db: Session, user: User) -> dict:
    cart = get_or_create_cart(db, user)
    _unlink_pending_group(db, user, cart)
    for ci in list(cart.items):
        db.delete(ci)
    cart.restaurant_id = None
    cart.max_total_cap = None
    db.commit()
    return view_cart(db, user)


def view_cart(db: Session, user: User) -> dict:
    cart = get_or_create_cart(db, user)
    return _build_cart_payload(db, user, cart)


def preview_order(
    db: Session,
    user: User,
    *,
    max_total: int | None = None,
    ack_token: str | None = None,
) -> dict:
    cart = get_or_create_cart(db, user)
    if not cart.items or not cart.restaurant:
        raise AppError(
            code="EMPTY_CART",
            message="Your cart is empty.",
            suggestion="Add at least one safe dish with add_to_cart before previewing.",
            http_status=400,
        )

    restaurant = cart.restaurant
    if restaurant.city.strip().lower() != user.city.strip().lower():
        raise AppError(
            code="CITY_MISMATCH",
            message=f"'{restaurant.name}' is in {restaurant.city}, but your delivery address is in {user.city}.",
            suggestion=f"Clear your cart and order from open restaurants in {user.city}.",
            http_status=400,
        )
    assert_restaurant_open(restaurant)

    eff_diet, eff_allergens = get_effective_restrictions(user, cart)

    # Persist explicit conversational budget cap BEFORE validation so a rejected preview
    # cannot silently drop the user's requested hard cap on the next tool call.
    if max_total is not None and max_total > 0:
        persist_session_restrictions(db, user, cart, max_total=max_total)

    # Recheck every dish
    for ci in cart.items:
        safe, reasons = is_dish_safe(ci.dish, eff_diet, eff_allergens)
        if not safe:
            code = "ALLERGEN_CONFLICT" if any("allergen" in r for r in reasons) else "DIET_VIOLATION"
            raise AppError(
                code=code,
                message=f"Cart contains unsafe item '{ci.dish.name}': {'; '.join(reasons)}.",
                suggestion="Remove the unsafe item before ordering.",
                http_status=400,
            )

    total = sum(ci.dish.price * ci.quantity for ci in cart.items)

    # Hard cap check (explicitly requested max_total or previously persisted session cap)
    effective_cap = cart.max_total_cap
    if max_total is not None and max_total > 0:
        effective_cap = min(max_total, cart.max_total_cap) if cart.max_total_cap else max_total

    if effective_cap is not None and total > effective_cap:
        raise AppError(
            code="BUDGET_EXCEEDED",
            message=f"Cart total ₹{total} exceeds the maximum allowed budget of ₹{effective_cap}.",
            suggestion="Remove items or swap for lower-priced dishes to stay within budget.",
            http_status=400,
        )

    payload = _build_cart_payload(db, user, cart)
    total = payload["total"]

    cart_hash = _compute_cart_hash(restaurant.id, cart.items, user.address, user.city)
    settings = get_settings()
    now = datetime.now(timezone.utc)
    high_value = total > settings.high_value_threshold

    if high_value:
        # Must supply a valid, unexpired, single-use ack_token bound to user + cart_hash + total
        ack_valid = False
        if ack_token:
            ack_row = db.scalar(
                select(Confirmation).where(
                    Confirmation.id == ack_token.strip(),
                    Confirmation.kind == "ack",
                    Confirmation.user_id == user.id,
                )
            )
            if ack_row and ack_row.used_at is None:
                if (
                    _ensure_utc(ack_row.expires_at) > now
                    and ack_row.cart_hash == cart_hash
                    and ack_row.total == total
                ):
                    res = db.execute(
                        update(Confirmation)
                        .where(Confirmation.id == ack_row.id, Confirmation.used_at.is_(None))
                        .values(used_at=now)
                    )
                    if res.rowcount == 1:
                        ack_valid = True

        if not ack_valid:
            # Invalidate any prior unused ack tokens for this user so only one active ack exists
            db.execute(
                update(Confirmation)
                .where(
                    Confirmation.user_id == user.id,
                    Confirmation.kind == "ack",
                    Confirmation.used_at.is_(None),
                )
                .values(used_at=now)
            )
            new_ack_id = f"ack_{secrets.token_urlsafe(18)}"
            expires_at = now + timedelta(seconds=settings.ack_token_ttl_seconds)
            db.add(
                Confirmation(
                    id=new_ack_id,
                    kind="ack",
                    user_id=user.id,
                    cart_hash=cart_hash,
                    total=total,
                    eta_minutes=payload["eta_minutes"],
                    restaurant_id=restaurant.id,
                    high_value_acked=False,
                    expires_at=expires_at,
                )
            )
            db.commit()
            return {
                "ready_to_place": False,
                "requires_high_value_ack": True,
                "confirmation_id": None,
                "ack_token": new_ack_id,
                "expires_at": expires_at.isoformat(),
                "summary": payload,
                "message": (
                    f"Order total is ₹{total}, which exceeds ₹{settings.high_value_threshold}. "
                    "Please explicitly confirm this high-value order by calling preview_order again with the ack_token."
                ),
            }

    # Invalidate any prior unused confirm tokens for this user so two different
    # confirmation IDs for the same cart can never both be redeemed.
    db.execute(
        update(Confirmation)
        .where(
            Confirmation.user_id == user.id,
            Confirmation.kind == "confirm",
            Confirmation.used_at.is_(None),
        )
        .values(used_at=now)
    )
    confirm_id = f"cfm_{secrets.token_urlsafe(18)}"
    expires_at = now + timedelta(seconds=settings.confirmation_ttl_seconds)
    db.add(
        Confirmation(
            id=confirm_id,
            kind="confirm",
            user_id=user.id,
            cart_hash=cart_hash,
            total=total,
            eta_minutes=payload["eta_minutes"],
            restaurant_id=restaurant.id,
            high_value_acked=high_value,
            expires_at=expires_at,
        )
    )
    db.commit()

    return {
        "ready_to_place": True,
        "requires_high_value_ack": False,
        "confirmation_id": confirm_id,
        "ack_token": None,
        "expires_at": expires_at.isoformat(),
        "summary": payload,
        "message": (
            f"Ready to place order from {restaurant.name} for ₹{total} "
            f"(ETA ~{payload['eta_minutes']} min) to {user.address}. "
            "Confirmation ID expires in 5 minutes."
        ),
    }


def place_order(db: Session, user: User, *, confirmation_id: str) -> dict:
    cid = (confirmation_id or "").strip()
    if not cid:
        raise AppError(
            code="CONFIRMATION_REQUIRED",
            message="A valid confirmation_id from preview_order is required to place an order.",
            suggestion="Call preview_order first and obtain user approval.",
            http_status=400,
        )

    conf = db.scalar(select(Confirmation).where(Confirmation.id == cid))
    if not conf or conf.kind != "confirm":
        raise AppError(
            code="INVALID_CONFIRMATION",
            message="Confirmation ID is invalid.",
            suggestion="Call preview_order to generate a fresh confirmation ID.",
            http_status=400,
        )
    if conf.user_id != user.id:
        raise AppError(
            code="FORBIDDEN_CONFIRMATION",
            message="Confirmation ID does not belong to this user.",
            suggestion="Generate your own confirmation ID via preview_order.",
            http_status=403,
        )
    if conf.used_at is not None:
        raise AppError(
            code="CONFIRMATION_USED",
            message="This confirmation ID has already been used.",
            suggestion="Call preview_order again to create a new confirmation ID.",
            http_status=400,
        )

    now = datetime.now(timezone.utc)
    if _ensure_utc(conf.expires_at) <= now:
        raise AppError(
            code="CONFIRMATION_EXPIRED",
            message="This confirmation ID has expired.",
            suggestion="Call preview_order again to get a fresh confirmation ID.",
            http_status=400,
        )

    # Lock the user's cart row on Postgres (no-op on SQLite, which serializes writers)
    # so concurrent place_order requests cannot double-order even with distinct confirmation IDs.
    dialect = db.bind.dialect.name if db.bind is not None else "sqlite"
    cart_stmt = (
        select(Cart)
        .options(joinedload(Cart.items).joinedload(CartItem.dish), joinedload(Cart.restaurant))
        .execution_options(populate_existing=True)
        .where(Cart.user_id == user.id)
    )
    if dialect != "sqlite":
        # Lock ONLY the carts row — PostgreSQL rejects bare FOR UPDATE on nullable outer joins
        cart_stmt = cart_stmt.with_for_update(of=Cart)
    cart = db.scalar(cart_stmt)
    if cart is None or not cart.items or not cart.restaurant:
        raise AppError(
            code="EMPTY_CART",
            message="Your cart is empty.",
            suggestion="Add items and call preview_order first.",
            http_status=400,
        )

    restaurant = cart.restaurant
    if restaurant.city.strip().lower() != user.city.strip().lower():
        raise AppError(
            code="CITY_MISMATCH",
            message=f"'{restaurant.name}' is in {restaurant.city}, but your delivery address is in {user.city}.",
            suggestion=f"Clear your cart and order from open restaurants in {user.city}.",
            http_status=400,
        )
    assert_restaurant_open(restaurant)

    eff_diet, eff_allergens = get_effective_restrictions(user, cart)
    for ci in cart.items:
        safe, reasons = is_dish_safe(ci.dish, eff_diet, eff_allergens)
        if not safe:
            code = "ALLERGEN_CONFLICT" if any("allergen" in r for r in reasons) else "DIET_VIOLATION"
            raise AppError(
                code=code,
                message=f"Cart item '{ci.dish.name}' violates safety rules: {'; '.join(reasons)}.",
                suggestion="Remove unsafe items before placing the order.",
                http_status=400,
            )

    current_hash = _compute_cart_hash(restaurant.id, cart.items, user.address, user.city)
    current_total = sum(ci.dish.price * ci.quantity for ci in cart.items)
    if cart.max_total_cap is not None and current_total > cart.max_total_cap:
        raise AppError(
            code="BUDGET_EXCEEDED",
            message=f"Cart total ₹{current_total} exceeds your explicit budget cap of ₹{cart.max_total_cap}.",
            suggestion="Remove items or lower quantities to stay within your stated budget.",
            http_status=400,
        )
    if current_hash != conf.cart_hash or current_total != conf.total:
        raise AppError(
            code="CART_CHANGED",
            message="Your cart or delivery address changed after preview_order was called.",
            suggestion="Call preview_order again to confirm the updated order details.",
            http_status=409,
        )

    if current_total > get_settings().high_value_threshold and not conf.high_value_acked:
        raise AppError(
            code="HIGH_VALUE_ACK_REQUIRED",
            message=f"Orders over ₹{get_settings().high_value_threshold} require explicit two-step acknowledgement.",
            suggestion="Call preview_order with the ack_token first.",
            http_status=400,
        )

    # Atomic single-use consumption + revoke any other unused confirmations for this user
    res = db.execute(
        update(Confirmation)
        .where(
            Confirmation.id == cid,
            Confirmation.user_id == user.id,
            Confirmation.kind == "confirm",
            Confirmation.used_at.is_(None),
        )
        .values(used_at=now)
    )
    if res.rowcount != 1:
        db.rollback()
        raise AppError(
            code="CONFIRMATION_USED",
            message="This confirmation ID has already been consumed.",
            suggestion="Call preview_order again to create a new confirmation ID.",
            http_status=409,
        )
    db.execute(
        update(Confirmation)
        .where(Confirmation.user_id == user.id, Confirmation.used_at.is_(None))
        .values(used_at=now)
    )

    eta = max(
        compute_eta_minutes(ci.dish.prep_minutes, user.lat, user.lng, restaurant.lat, restaurant.lng)
        for ci in cart.items
    )

    order = Order(
        user_id=user.id,
        restaurant_id=restaurant.id,
        restaurant_name=restaurant.name,
        total=current_total,
        eta_minutes=eta,
        delivery_address=user.address,
        delivery_city=user.city,
        confirmation_id=cid,
        placed_at=now,
    )
    db.add(order)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise AppError(
            code="DUPLICATE_ORDER",
            message="An order has already been placed with this confirmation ID.",
            suggestion="Check your order history before retrying.",
            http_status=409,
        )

    for ci in cart.items:
        d = ci.dish
        db.add(
            OrderItem(
                order_id=order.id,
                dish_id=d.id,
                dish_name=d.name,
                veg_type=d.veg_type,
                spice_level=d.spice_level,
                allergens=list(d.allergens or []),
                unit_price=d.price,
                quantity=ci.quantity,
                line_total=d.price * ci.quantity,
            )
        )
    db.flush()

    # Attach immutable Decision Receipt atomically with every new ordinary order
    from app.services.trust_studio import build_receipt_for_placed_order

    order.decision_receipt = build_receipt_for_placed_order(
        db,
        order,
        user_diet=eff_diet,
        user_allergens=eff_allergens,
        budget_cap=cart.max_total_cap,
        user_budget=user.budget,
        high_value_acked=bool(conf.high_value_acked),
    )

    # If this cart originated from a pending group checkout, atomically mark the group PLACED!
    if cart.source_group_id:
        from app.models import GroupOrder

        group = db.get(GroupOrder, cart.source_group_id)
        if group and group.status == "CHECKOUT_PENDING":
            group.status = "PLACED"
            group.placed_order_id = order.id

    # Clear cart items while preserving session allergens/diet for continued safety
    for ci in list(cart.items):
        db.delete(ci)
    cart.restaurant_id = None
    cart.max_total_cap = None
    cart.source_group_id = None
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise AppError(
            code="DUPLICATE_ORDER",
            message="This order was already submitted.",
            suggestion="Check your order history before retrying.",
            http_status=409,
        )

    return serialize_order(db, order)


def _get_user_order(db: Session, user: User, order_id: str) -> Order:
    order = db.scalar(
        select(Order)
        .options(joinedload(Order.items))
        .where(Order.id == order_id.strip(), Order.user_id == user.id)
    )
    if not order:
        raise AppError(
            code="ORDER_NOT_FOUND",
            message=f"Order '{order_id}' not found.",
            suggestion="Check your order ID or view your order history.",
            http_status=404,
        )
    return order


def serialize_order(db: Session, order: Order) -> dict:
    db.refresh(order)
    items = db.scalars(select(OrderItem).where(OrderItem.order_id == order.id)).all()
    sim = compute_order_status(order)
    return {
        "order_id": order.id,
        "restaurant_id": order.restaurant_id,
        "restaurant_name": order.restaurant_name,
        "total": order.total,
        "eta_minutes": order.eta_minutes,
        "delivery_address": order.delivery_address,
        "delivery_city": order.delivery_city,
        "placed_at": _ensure_utc(order.placed_at).isoformat(),
        "cancelled_at": _ensure_utc(order.cancelled_at).isoformat() if order.cancelled_at else None,
        "items": [
            {
                "dish_id": i.dish_id,
                "dish_name": i.dish_name,
                "veg_type": i.veg_type,
                "spice_level": i.spice_level,
                "allergens": list(i.allergens or []),
                "unit_price": i.unit_price,
                "quantity": i.quantity,
                "line_total": i.line_total,
            }
            for i in items
        ],
        **sim,
    }


def track_order(db: Session, user: User, *, order_id: str) -> dict:
    order = _get_user_order(db, user, order_id)
    return serialize_order(db, order)


def cancel_order(db: Session, user: User, *, order_id: str) -> dict:
    order = _get_user_order(db, user, order_id)
    sim = compute_order_status(order)
    if sim["status"] == "CANCELLED":
        return serialize_order(db, order)
    if not sim["can_cancel"]:
        raise AppError(
            code="CANNOT_CANCEL",
            message=f"Order cannot be cancelled while in status '{sim['status']}'.",
            suggestion="Orders can only be cancelled in PLACED or ACCEPTED status.",
            http_status=400,
        )
    order.cancelled_at = datetime.now(timezone.utc)
    db.commit()
    return serialize_order(db, order)


def list_orders(db: Session, user: User, limit: int = 20) -> list[dict]:
    orders = db.scalars(
        select(Order)
        .where(Order.user_id == user.id)
        .order_by(Order.placed_at.desc())
        .limit(max(1, min(limit, 50)))
    ).all()
    return [serialize_order(db, o) for o in orders]


def get_preference_summary(db: Session, user: User) -> dict:
    """Summarize past orders for G2 preference memory ('your usual from ...?')."""
    orders = db.scalars(
        select(Order)
        .options(joinedload(Order.items))
        .where(Order.user_id == user.id, Order.cancelled_at.is_(None))
        .order_by(Order.placed_at.desc())
        .limit(10)
    ).unique().all()
    if not orders:
        return {"order_count": 0, "favorite_restaurants": [], "frequent_dishes": []}
    rest_counts: dict[str, tuple[str, int]] = {}
    dish_counts: dict[str, tuple[str, str, int]] = {}
    for o in orders:
        rname, rc = rest_counts.get(o.restaurant_id, (o.restaurant_name, 0))
        rest_counts[o.restaurant_id] = (rname, rc + 1)
        for item in o.items:
            dname, rid, dc = dish_counts.get(item.dish_id, (item.dish_name, o.restaurant_id, 0))
            dish_counts[item.dish_id] = (dname, rid, dc + item.quantity)
    fav_rests = [
        {"restaurant_id": rid, "name": name, "orders": count}
        for rid, (name, count) in sorted(rest_counts.items(), key=lambda kv: -kv[1][1])[:3]
    ]
    freq_dishes = [
        {"dish_id": did, "name": name, "restaurant_id": rid, "times_ordered": count}
        for did, (name, rid, count) in sorted(dish_counts.items(), key=lambda kv: -kv[1][2])[:5]
    ]
    return {
        "order_count": len(orders),
        "favorite_restaurants": fav_rests,
        "frequent_dishes": freq_dishes,
    }
