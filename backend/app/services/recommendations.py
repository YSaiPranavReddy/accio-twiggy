from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.models import Dish, Restaurant, User
from app.services.commerce import get_effective_restrictions, get_or_create_cart, get_preference_summary
from app.services.geo import compute_eta_minutes, haversine_km
from app.services.guardrails import check_restaurant_open, is_dish_safe, tighten_diet

DIET_LABELS = {
    "veg": "Vegetarian",
    "jain": "Jain-friendly",
    "eggetarian": "Eggetarian-safe",
    "nonveg": "Matches your diet",
}


def _build_dish_checks(
    dish: Dish,
    restaurant: Restaurant,
    *,
    effective_diet: str,
    effective_allergens: list[str],
    eta_minutes: int,
    max_price: int | None,
    max_eta: int | None,
    min_spice: int | None,
    quantity: int,
    fav_restaurant_ids: set[str],
    freq_dish_ids: set[str],
) -> list[dict[str, Any]]:
    checks: list[dict[str, Any]] = []

    # 1. Diet check (always verified true because mandatory filters run first)
    if effective_diet == "jain":
        checks.append({"label": "Jain-friendly & vegetarian", "passed": True, "kind": "diet"})
    elif effective_diet == "veg":
        checks.append({"label": "Vegetarian", "passed": True, "kind": "diet"})
    elif effective_diet == "eggetarian":
        label = "Vegetarian" if dish.veg_type == "veg" else "Egg-only (no meat/fish)"
        checks.append({"label": label, "passed": True, "kind": "diet"})
    else:
        checks.append({"label": f"{dish.veg_type.capitalize()} dish", "passed": True, "kind": "diet"})

    # 2. Allergen checks
    if effective_allergens:
        if len(effective_allergens) <= 2:
            for a in effective_allergens:
                checks.append({
                    "label": f"No listed {a.replace('_', ' ')} allergen",
                    "passed": True,
                    "kind": "allergen",
                })
        else:
            joined = ", ".join(a.replace("_", " ") for a in effective_allergens)
            checks.append({"label": f"Free of {joined}", "passed": True, "kind": "allergen"})
    elif not (dish.allergens or []):
        checks.append({"label": "No common allergens listed", "passed": True, "kind": "allergen"})

    # 3. Budget check (respect quantity when set!)
    line_total = dish.price * max(1, quantity)
    if max_price is not None:
        diff = max_price - line_total
        if quantity > 1:
            checks.append({
                "label": f"₹{diff} below budget for {quantity}× (₹{line_total})" if diff >= 0 else f"₹{abs(diff)} over budget for {quantity}×",
                "passed": diff >= 0,
                "kind": "budget",
            })
        else:
            checks.append({
                "label": f"₹{diff} below budget" if diff > 0 else "Meets budget exactly",
                "passed": diff >= 0,
                "kind": "budget",
            })

    # 4. Delivery ETA check
    if max_eta is not None:
        checks.append({
            "label": f"Arrives within {max_eta} min ({eta_minutes} min)",
            "passed": eta_minutes <= max_eta,
            "kind": "eta",
        })
    else:
        checks.append({"label": f"Est. delivery {eta_minutes} min", "passed": True, "kind": "eta"})

    # 5. Spice check
    if min_spice is not None and min_spice > 0:
        checks.append({
            "label": f"Spice level {dish.spice_level}/5",
            "passed": dish.spice_level >= min_spice,
            "kind": "spice",
        })
    elif dish.spice_level >= 4:
        checks.append({"label": f"Spicy ({dish.spice_level}/5)", "passed": True, "kind": "spice"})

    # 6. Preference memory check
    if dish.id in freq_dish_ids:
        checks.append({"label": "One of your past favourites", "passed": True, "kind": "preference"})
    elif restaurant.id in fav_restaurant_ids:
        checks.append({"label": "From a restaurant you ordered before", "passed": True, "kind": "preference"})

    return checks


def _compute_rank_score(
    dish: Dish,
    restaurant: Restaurant,
    *,
    eta_minutes: int,
    max_price: int | None,
    max_eta: int | None,
    min_spice: int | None,
    quantity: int,
    fav_restaurant_ids: set[str],
    freq_dish_ids: set[str],
) -> tuple[float, dict[str, float]]:
    """Deterministic multi-factor ranking applied ONLY after mandatory safety filters pass."""
    # Weights sum to 100
    dish_rating_score = (min(5.0, max(0.0, dish.rating)) / 5.0) * 35.0
    rest_rating_score = (min(5.0, max(0.0, restaurant.rating)) / 5.0) * 20.0

    eta_cap = float(max_eta) if max_eta else 60.0
    eta_norm = max(0.0, min(1.0, 1.0 - (eta_minutes / max(eta_cap * 1.2, 1.0))))
    eta_score = eta_norm * 15.0

    line_total = dish.price * max(1, quantity)
    price_ref = float(max_price) if max_price else 700.0
    price_norm = max(0.0, min(1.0, 1.0 - (line_total / max(price_ref * 1.2, 1.0))))
    price_score = price_norm * 10.0

    if min_spice is not None and min_spice > 0:
        spice_score = 10.0 if dish.spice_level == min_spice else (8.5 if dish.spice_level > min_spice else 0.0)
    else:
        spice_score = 5.0

    if dish.id in freq_dish_ids:
        pref_score = 10.0
    elif restaurant.id in fav_restaurant_ids:
        pref_score = 7.0
    else:
        pref_score = 0.0

    breakdown = {
        "dish_rating": round(dish_rating_score, 1),
        "restaurant_rating": round(rest_rating_score, 1),
        "speed": round(eta_score, 1),
        "value": round(price_score, 1),
        "spice_match": round(spice_score, 1),
        "past_orders": round(pref_score, 1),
    }
    total = round(sum(breakdown.values()), 1)
    return total, breakdown


def _compose_why_picked(
    rank_idx: int,
    dish: Dish,
    restaurant: Restaurant,
    *,
    eta_minutes: int,
    min_eta_in_set: int,
    min_price_in_set: int,
    max_rating_in_set: float,
    req_count: int,
    fav_restaurant_ids: set[str],
    freq_dish_ids: set[str],
    max_price: int | None,
    quantity: int,
) -> str:
    req_phrase = f"all {req_count} of your requirements" if req_count >= 2 else "your requirements"
    if dish.id in freq_dish_ids:
        return f"Matches {req_phrase} and is a dish you've enjoyed before from {restaurant.name}."
    if rank_idx == 0 and dish.rating >= max_rating_in_set:
        return f"Highest-rated safe option ({dish.rating}★) matching {req_phrase}."
    if eta_minutes == min_eta_in_set:
        return f"Fastest delivery ({eta_minutes} min) matching {req_phrase}."
    if dish.price == min_price_in_set:
        line_total = dish.price * max(1, quantity)
        if max_price is not None and max_price > line_total:
            return f"Best value option (₹{max_price - line_total} under budget) matching {req_phrase}."
        return f"Best value option (₹{dish.price}) matching {req_phrase}."
    if restaurant.id in fav_restaurant_ids:
        return f"Strong match ({dish.rating}★, {eta_minutes} min) from a restaurant you ordered before."
    if rank_idx == 0:
        return f"Top overall score combining rating ({dish.rating}★), speed ({eta_minutes} min), and price."
    return f"Well-balanced safe alternative ({dish.rating}★, {eta_minutes} min) matching {req_phrase}."


def get_explainable_recommendations(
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
    quantity: int = 1,
    limit: int = 4,
) -> dict[str, Any]:
    """Return deterministically ranked, explainable dish recommendation cards.

    Mandatory safety filters (diet, profile + session allergens, open restaurant, city match)
    are ALWAYS applied BEFORE ranking.
    """
    cart = get_or_create_cart(db, user)
    eff_diet, eff_allergens = get_effective_restrictions(user, cart, extra_allergens=exclude_allergens)
    if veg_only:
        eff_diet = tighten_diet(eff_diet, "veg")

    prefs = get_preference_summary(db, user)
    fav_rest_ids = {r["restaurant_id"] for r in prefs.get("favorite_restaurants", [])}
    freq_dish_ids = {d["dish_id"] for d in prefs.get("frequent_dishes", [])}

    stmt = select(Restaurant).options(joinedload(Restaurant.dishes)).where(Restaurant.city == user.city)
    if cuisine and cuisine.strip():
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)

    restaurants = db.scalars(stmt).unique().all()
    q_lower = query.strip().lower() if query and query.strip() else None
    q_tokens = [t for t in q_lower.split() if len(t) > 1] if q_lower else []
    qty = max(1, int(quantity or 1))

    # Per-unit cap derived from total budget when quantity > 1
    per_unit_cap = (max_price // qty) if (max_price is not None and qty > 1) else max_price

    candidates: list[dict[str, Any]] = []
    for r in restaurants:
        open_now, _ = check_restaurant_open(r)
        if not open_now:
            continue
        rest_match = bool(q_lower and (q_lower in r.name.lower() or q_lower in r.cuisine.lower()))
        dist_km = round(haversine_km(user.lat, user.lng, r.lat, r.lng), 2)

        for d in r.dishes:
            # --- MANDATORY SAFETY FILTERS FIRST ---
            safe, _ = is_dish_safe(d, eff_diet, eff_allergens)
            if not safe:
                continue
            if per_unit_cap is not None and d.price > per_unit_cap:
                continue
            if min_spice is not None and d.spice_level < min_spice:
                continue
            eta = compute_eta_minutes(d.prep_minutes, user.lat, user.lng, r.lat, r.lng)
            if max_eta is not None and eta > max_eta:
                continue
            if q_lower and not rest_match:
                dn = d.name.lower()
                if not (q_lower in dn or all(tok in dn for tok in q_tokens)):
                    continue

            score, breakdown = _compute_rank_score(
                d,
                r,
                eta_minutes=eta,
                max_price=max_price,
                max_eta=max_eta,
                min_spice=min_spice,
                quantity=qty,
                fav_restaurant_ids=fav_rest_ids,
                freq_dish_ids=freq_dish_ids,
            )
            candidates.append(
                {
                    "dish": d,
                    "restaurant": r,
                    "eta_minutes": eta,
                    "distance_km": dist_km,
                    "score": score,
                    "score_breakdown": breakdown,
                }
            )

    # Sort deterministically: score desc, dish rating desc, ETA asc, price asc, dish id asc
    candidates.sort(
        key=lambda c: (-c["score"], -c["dish"].rating, c["eta_minutes"], c["dish"].price, c["dish"].id)
    )

    # Diversify top picks: at most 2 dishes per restaurant unless fewer options exist
    picked: list[dict[str, Any]] = []
    per_rest: dict[str, int] = {}
    for c in candidates:
        rid = c["restaurant"].id
        if per_rest.get(rid, 0) >= 2 and len(candidates) > limit:
            continue
        picked.append(c)
        per_rest[rid] = per_rest.get(rid, 0) + 1
        if len(picked) >= max(1, min(limit, 8)):
            break

    if not picked:
        return {
            "total_candidates": 0,
            "quantity": qty,
            "recommendations": [],
        }

    min_eta_set = min(p["eta_minutes"] for p in picked)
    min_price_set = min(p["dish"].price for p in picked)
    max_rating_set = max(p["dish"].rating for p in picked)

    req_count = sum(
        [
            1,  # diet always enforced
            1 if eff_allergens else 0,
            1 if max_price is not None else 0,
            1 if max_eta is not None else 0,
            1 if (min_spice is not None and min_spice > 0) else 0,
        ]
    )

    recs = []
    for idx, p in enumerate(picked):
        d: Dish = p["dish"]
        r: Restaurant = p["restaurant"]
        checks = _build_dish_checks(
            d,
            r,
            effective_diet=eff_diet,
            effective_allergens=eff_allergens,
            eta_minutes=p["eta_minutes"],
            max_price=max_price,
            max_eta=max_eta,
            min_spice=min_spice,
            quantity=qty,
            fav_restaurant_ids=fav_rest_ids,
            freq_dish_ids=freq_dish_ids,
        )
        why = _compose_why_picked(
            idx,
            d,
            r,
            eta_minutes=p["eta_minutes"],
            min_eta_in_set=min_eta_set,
            min_price_in_set=min_price_set,
            max_rating_in_set=max_rating_set,
            req_count=req_count,
            fav_restaurant_ids=fav_rest_ids,
            freq_dish_ids=freq_dish_ids,
            max_price=max_price,
            quantity=qty,
        )
        recs.append(
            {
                "rank": idx + 1,
                "dish_id": d.id,
                "dish_name": d.name,
                "restaurant_id": r.id,
                "restaurant_name": r.name,
                "cuisine": r.cuisine,
                "veg_type": d.veg_type,
                "jain_friendly": bool(d.jain_friendly),
                "spice_level": d.spice_level,
                "allergens": list(d.allergens or []),
                "unit_price": d.price,
                "quantity": qty,
                "total_price": d.price * qty,
                "dish_rating": round(d.rating, 1),
                "restaurant_rating": round(r.rating, 1),
                "eta_minutes": p["eta_minutes"],
                "distance_km": p["distance_km"],
                "score": p["score"],
                "score_breakdown": p["score_breakdown"],
                "checks": checks,
                "why_picked": why,
            }
        )

    return {
        "total_candidates": len(candidates),
        "quantity": qty,
        "recommendations": recs,
    }
