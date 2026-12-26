from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.models import ChatSession, Dish, Restaurant, User
from app.services.commerce import get_effective_restrictions, get_or_create_cart
from app.services.geo import compute_eta_minutes
from app.services.guardrails import check_restaurant_open, is_dish_safe


def build_cart_recovery(
    db: Session,
    user: User,
    session: ChatSession | None = None,
) -> dict[str, Any]:
    """Generate actionable, user-authorized recovery suggestions for any invalid/over-constraint cart.

    Never modifies the cart automatically and never relaxes dietary/allergen guardrails.
    """
    cart = get_or_create_cart(db, user)
    if not cart.items or not cart.restaurant:
        return {
            "has_issues": False,
            "issues": [],
            "suggestions": [],
            "cart_total": 0,
            "effective_budget": cart.max_total_cap if cart.max_total_cap is not None else user.budget,
        }

    eff_diet, eff_allergens = get_effective_restrictions(user, cart)
    restaurant = cart.restaurant
    sc = dict((session.session_constraints if session else None) or {})
    max_eta = int(sc["max_eta"]) if sc.get("max_eta") is not None else None
    effective_budget = cart.max_total_cap if cart.max_total_cap is not None else user.budget
    budget_is_hard = cart.max_total_cap is not None

    cart_total = sum(ci.dish.price * ci.quantity for ci in cart.items)
    cart_eta = max(
        compute_eta_minutes(ci.dish.prep_minutes, user.lat, user.lng, restaurant.lat, restaurant.lng)
        for ci in cart.items
    )

    issues: list[dict[str, Any]] = []
    suggestions: list[dict[str, Any]] = []

    # 1. Allergen / Diet conflicts (highest priority — safety!)
    unsafe_items = []
    for ci in cart.items:
        safe, reasons = is_dish_safe(ci.dish, eff_diet, eff_allergens)
        if not safe:
            unsafe_items.append((ci, reasons))

    if unsafe_items:
        rest_dishes = db.scalars(select(Dish).where(Dish.restaurant_id == restaurant.id)).all()
        for ci, reasons in unsafe_items:
            issues.append(
                {
                    "type": "ALLERGEN_OR_DIET",
                    "severity": "critical",
                    "message": f"'{ci.dish.name}' violates your safety rules: {'; '.join(reasons)}.",
                }
            )
            # Up to 3 safe replacements from the same restaurant first
            safe_alts = [
                d
                for d in rest_dishes
                if d.id != ci.dish_id and is_dish_safe(d, eff_diet, eff_allergens)[0]
            ]
            safe_alts.sort(key=lambda d: (abs(d.price - ci.dish.price), -d.rating))
            for alt in safe_alts[:3]:
                new_total = cart_total - (ci.dish.price * ci.quantity) + (alt.price * ci.quantity)
                suggestions.append(
                    {
                        "id": f"safe-replace-{ci.dish_id}-{alt.id}",
                        "issue_type": "ALLERGEN_OR_DIET",
                        "action": "replace_item",
                        "label": f"Replace {ci.dish.name} with {alt.name}",
                        "description": f"Safe ({eff_diet}, no listed excluded allergens) · ₹{alt.price} each",
                        "new_total": new_total,
                        "savings": cart_total - new_total,
                        "remove_dish_id": ci.dish_id,
                        "add_dish_id": alt.id,
                        "add_quantity": ci.quantity,
                        "restaurant_name": restaurant.name,
                    }
                )
            # Also offer direct removal
            suggestions.append(
                {
                    "id": f"safe-remove-{ci.dish_id}",
                    "issue_type": "ALLERGEN_OR_DIET",
                    "action": "remove_item",
                    "label": f"Remove {ci.dish.name}",
                    "description": "Remove unsafe dish from cart",
                    "new_total": cart_total - (ci.dish.price * ci.quantity),
                    "savings": ci.dish.price * ci.quantity,
                    "remove_dish_id": ci.dish_id,
                    "add_dish_id": None,
                    "add_quantity": 0,
                    "restaurant_name": restaurant.name,
                }
            )

    # 2. Budget exceeded
    if effective_budget and cart_total > effective_budget:
        overage = cart_total - effective_budget
        issues.append(
            {
                "type": "BUDGET_EXCEEDED",
                "severity": "hard" if budget_is_hard else "soft",
                "over_by": overage,
                "message": (
                    f"Your cart exceeds your {'hard ' if budget_is_hard else ''}₹{effective_budget} budget by ₹{overage}."
                ),
            }
        )
        rest_dishes = db.scalars(select(Dish).where(Dish.restaurant_id == restaurant.id)).all()
        in_cart_ids = {ci.dish_id for ci in cart.items}
        budget_options: list[dict[str, Any]] = []

        for ci in cart.items:
            line_price = ci.dish.price * ci.quantity
            # Option A: remove this item
            rem_total = cart_total - line_price
            budget_options.append(
                {
                    "id": f"budget-remove-{ci.dish_id}",
                    "issue_type": "BUDGET_EXCEEDED",
                    "action": "remove_item",
                    "label": f"Remove {ci.dish.name}",
                    "description": f"Drops total from ₹{cart_total} to ₹{rem_total}",
                    "new_total": rem_total,
                    "savings": line_price,
                    "remove_dish_id": ci.dish_id,
                    "add_dish_id": None,
                    "add_quantity": 0,
                    "fits_budget": rem_total <= effective_budget,
                    "restaurant_name": restaurant.name,
                }
            )
            # Option B: swap this item with a cheaper safe dish from the same restaurant
            cheaper = [
                d
                for d in rest_dishes
                if d.id not in in_cart_ids
                and d.price < ci.dish.price
                and is_dish_safe(d, eff_diet, eff_allergens)[0]
            ]
            cheaper.sort(key=lambda d: (0 if (cart_total - line_price + d.price * ci.quantity) <= effective_budget else 1, -d.rating, -(ci.dish.price - d.price)))
            for alt in cheaper[:2]:
                new_total = cart_total - line_price + (alt.price * ci.quantity)
                savings = cart_total - new_total
                budget_options.append(
                    {
                        "id": f"budget-swap-{ci.dish_id}-{alt.id}",
                        "issue_type": "BUDGET_EXCEEDED",
                        "action": "replace_item",
                        "label": f"Replace {ci.dish.name} with {alt.name}",
                        "description": f"₹{alt.price} each · ★ {round(alt.rating, 1)}",
                        "new_total": new_total,
                        "savings": savings,
                        "remove_dish_id": ci.dish_id,
                        "add_dish_id": alt.id,
                        "add_quantity": ci.quantity,
                        "fits_budget": new_total <= effective_budget,
                        "restaurant_name": restaurant.name,
                    }
                )

        # Rank options that actually meet the budget first, keeping swaps ahead of removals
        budget_options.sort(
            key=lambda x: (
                0 if x["fits_budget"] else 1,
                0 if x["action"] == "replace_item" else 1,
                x["savings"] if x["fits_budget"] else -x["savings"],
            )
        )
        suggestions.extend(budget_options[:4])

    # 3. Delivery ETA exceeded
    if max_eta is not None and cart_eta > max_eta:
        issues.append(
            {
                "type": "ETA_EXCEEDED",
                "severity": "warning",
                "message": f"Your selected restaurant takes ~{cart_eta} min (target: within {max_eta} min).",
            }
        )
        open_rests = db.scalars(
            select(Restaurant).options(joinedload(Restaurant.dishes)).where(Restaurant.city == user.city)
        ).unique().all()
        faster_options: list[dict[str, Any]] = []
        for r in open_rests:
            if r.id == restaurant.id:
                continue
            is_open, _ = check_restaurant_open(r)
            if not is_open:
                continue
            for d in r.dishes:
                if not is_dish_safe(d, eff_diet, eff_allergens)[0]:
                    continue
                eta = compute_eta_minutes(d.prep_minutes, user.lat, user.lng, r.lat, r.lng)
                if eta > max_eta:
                    continue
                if effective_budget and d.price > effective_budget:
                    continue
                faster_options.append(
                    {
                        "id": f"eta-switch-{r.id}-{d.id}",
                        "issue_type": "ETA_EXCEEDED",
                        "action": "switch_restaurant",
                        "label": f"{d.name} ({r.name})",
                        "description": f"Arrives in ~{eta} min · ₹{d.price} · ★ {round(d.rating, 1)}",
                        "new_total": d.price,
                        "savings": cart_total - d.price,
                        "eta_minutes": eta,
                        "remove_dish_id": None,
                        "add_dish_id": d.id,
                        "add_quantity": 1,
                        "restaurant_name": r.name,
                        "_same_cuisine": 0 if r.cuisine == restaurant.cuisine else 1,
                        "_rating": d.rating,
                    }
                )
        faster_options.sort(key=lambda x: (x["_same_cuisine"], x["eta_minutes"], -x["_rating"]))
        for opt in faster_options[:3]:
            opt.pop("_same_cuisine", None)
            opt.pop("_rating", None)
            suggestions.append(opt)

    return {
        "has_issues": bool(issues),
        "issues": issues,
        "suggestions": suggestions,
        "cart_total": cart_total,
        "cart_eta_minutes": cart_eta,
        "effective_budget": effective_budget,
        "budget_is_hard": budget_is_hard,
        "max_eta": max_eta,
    }
