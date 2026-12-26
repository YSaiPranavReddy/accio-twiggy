from __future__ import annotations

import hashlib
import html
import json
import random
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.models import Dish, Order, Restaurant, TrustStudioReceipt
from app.services.constants import VALID_ALLERGENS, VALID_CITIES, VALID_DIETS
from app.services.geo import compute_eta_minutes, get_city_center
from app.services.guardrails import check_restaurant_open, normalize_allergens, normalize_city, normalize_diet

POLICY_VERSION = "v1.0-strict-single-dish"
RECEIPT_TTL_HOURS = 24


class ScenarioInput(BaseModel):
    city: str = "Bengaluru"
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget_inr: int = Field(default=350, ge=10, le=50000)
    max_eta_minutes: int = Field(default=35, ge=5, le=180)
    min_spice: int | None = Field(default=None, ge=0, le=5)
    portions: int = Field(default=1, ge=1, le=20)
    cuisine: str | None = None
    restaurant_id: str | None = None
    seed: int | None = None

    @field_validator("city")
    @classmethod
    def _val_city(cls, v: str) -> str:
        return normalize_city(v)

    @field_validator("diet")
    @classmethod
    def _val_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("allergens")
    @classmethod
    def _val_allergens(cls, v: list[str]) -> list[str]:
        return normalize_allergens(v)

    @field_validator("cuisine")
    @classmethod
    def _val_cuisine(cls, v: str | None) -> str | None:
        if v is None or not str(v).strip():
            return None
        return str(v).strip()[:64]

    @field_validator("restaurant_id")
    @classmethod
    def _val_rid(cls, v: str | None) -> str | None:
        if v is None or not str(v).strip():
            return None
        return str(v).strip().upper()[:16]


def snapshot_catalog_rows(db: Session) -> list[dict[str, Any]]:
    """Capture a lightweight read-only snapshot of restaurants + dishes for deterministic replay."""
    restaurants = db.scalars(
        select(Restaurant).options(joinedload(Restaurant.dishes)).order_by(Restaurant.id.asc())
    ).unique().all()
    rows: list[dict[str, Any]] = []
    for r in restaurants:
        open_now, closed_reason = check_restaurant_open(r)
        for d in sorted(r.dishes, key=lambda x: x.id):
            rows.append(
                {
                    "restaurant_id": r.id,
                    "restaurant_name": r.name,
                    "city": r.city,
                    "cuisine": r.cuisine,
                    "restaurant_rating": round(float(r.rating), 1),
                    "is_open": open_now,
                    "closed_reason": closed_reason,
                    "open_hours": r.open_hours,
                    "rest_lat": float(r.lat),
                    "rest_lng": float(r.lng),
                    "dish_id": d.id,
                    "dish_name": d.name,
                    "veg_type": d.veg_type,
                    "jain_friendly": bool(d.jain_friendly),
                    "spice_level": int(d.spice_level),
                    # Distinguish explicit empty list [] from missing/None metadata!
                    "allergens": list(d.allergens) if isinstance(d.allergens, list) else None,
                    "price": int(d.price),
                    "prep_minutes": int(d.prep_minutes),
                    "dish_rating": round(float(d.rating), 1),
                }
            )
    return rows


def compute_catalog_revision(rows: list[dict[str, Any]]) -> str:
    payload = [
        (r["dish_id"], r["restaurant_id"], r["is_open"], r["price"], r["prep_minutes"], r["allergens"])
        for r in sorted(rows, key=lambda x: x["dish_id"])
    ]
    digest = hashlib.sha256(json.dumps(payload, separators=(",", ":")).encode("utf-8")).hexdigest()
    return f"cat_{digest[:10]}"


def _diet_matches(veg_type: str, jain_friendly: bool, diet: str) -> bool:
    if diet == "jain":
        return veg_type == "veg" and bool(jain_friendly)
    if diet == "veg":
        return veg_type == "veg"
    if diet == "eggetarian":
        return veg_type in ("veg", "egg")
    return True


def _allergens_compatible(dish_allergens: Any, excluded: list[str]) -> tuple[bool, str | None]:
    """Fail-closed allergen check: missing/unknown metadata cannot prove safety for a declared allergy."""
    if not excluded:
        return True, None
    if dish_allergens is None or not isinstance(dish_allergens, list):
        return False, "missing_allergen_metadata"
    for item in dish_allergens:
        if not isinstance(item, str) or item.strip().lower() not in VALID_ALLERGENS:
            return False, "unknown_allergen_metadata"
    dish_set = {item.strip().lower() for item in dish_allergens}
    for req in excluded:
        if req.strip().lower() in dish_set:
            return False, f"contains_{req}"
    return True, None


def evaluate_reference(
    db: Session,
    scenario: ScenarioInput,
    *,
    catalog_rows: list[dict[str, Any]] | None = None,
    user_lat: float | None = None,
    user_lng: float | None = None,
    effective_time: str | None = None,
    extra_fees: int = 0,
) -> dict[str, Any]:
    """Pure read-only reference evaluator over unique dish IDs with reconciling sequential counts.

    Evaluates: "Portions of one dish" (final_total = dish.price * portions + extra_fees).
    Stable sort: (final_total, eta_minutes, dish_id).
    """
    rows = catalog_rows if catalog_rows is not None else snapshot_catalog_rows(db)
    eff_time = effective_time or datetime.now(timezone.utc).isoformat()
    catalog_rev = compute_catalog_revision(rows)

    if user_lat is None or user_lng is None:
        user_lat, user_lng = get_city_center(db, scenario.city)

    seen_dish_ids: set[str] = set()
    stage_order = ["city", "availability", "cuisine", "restaurant", "diet", "allergens", "spice", "eta", "budget"]
    stage_counts: dict[str, int] = {k: 0 for k in stage_order}
    allergen_unknown_count = 0
    eligible: list[dict[str, Any]] = []

    for row in rows:
        did = row["dish_id"]
        if did in seen_dish_ids:
            continue
        seen_dish_ids.add(did)

        if row["city"].strip().lower() != scenario.city.strip().lower():
            stage_counts["city"] += 1
            continue
        if not row["is_open"]:
            stage_counts["availability"] += 1
            continue
        if scenario.cuisine and scenario.cuisine.lower() not in row["cuisine"].lower():
            stage_counts["cuisine"] += 1
            continue
        if scenario.restaurant_id and row["restaurant_id"].upper() != scenario.restaurant_id.upper():
            stage_counts["restaurant"] += 1
            continue
        if not _diet_matches(row["veg_type"], row["jain_friendly"], scenario.diet):
            stage_counts["diet"] += 1
            continue
        ok_all, all_reason = _allergens_compatible(row["allergens"], scenario.allergens)
        if not ok_all:
            stage_counts["allergens"] += 1
            if all_reason in ("missing_allergen_metadata", "unknown_allergen_metadata"):
                allergen_unknown_count += 1
            continue
        if scenario.min_spice is not None and row["spice_level"] < scenario.min_spice:
            stage_counts["spice"] += 1
            continue

        eta = compute_eta_minutes(row["prep_minutes"], user_lat, user_lng, row["rest_lat"], row["rest_lng"])
        if eta > scenario.max_eta_minutes:
            stage_counts["eta"] += 1
            continue

        line_total = row["price"] * scenario.portions
        final_total = line_total + extra_fees
        if final_total > scenario.budget_inr:
            stage_counts["budget"] += 1
            continue

        reasons = [
            f"{scenario.diet.capitalize()} compatible",
            (
                f"No listed {', '.join(scenario.allergens)} allergen"
                if scenario.allergens
                else "No allergen exclusion requested"
            ),
            f"Total ₹{final_total} within ₹{scenario.budget_inr}" if final_total < scenario.budget_inr else f"Exact match at ₹{final_total}",
            f"ETA {eta} min ≤ {scenario.max_eta_minutes} min",
        ]
        if scenario.min_spice is not None:
            reasons.append(f"Spice {row['spice_level']}/5 ≥ {scenario.min_spice}")

        eligible.append(
            {
                "dish_id": did,
                "dish_name": row["dish_name"],
                "restaurant_id": row["restaurant_id"],
                "restaurant_name": row["restaurant_name"],
                "cuisine": row["cuisine"],
                "veg_type": row["veg_type"],
                "spice_level": row["spice_level"],
                "allergens": row["allergens"],
                "unit_price": row["price"],
                "portions": scenario.portions,
                "line_total": line_total,
                "extra_fees": extra_fees,
                "final_total": final_total,
                "budget_remaining": scenario.budget_inr - final_total,
                "eta_minutes": eta,
                "dish_rating": row["dish_rating"],
                "restaurant_rating": row["restaurant_rating"],
                "reasons": reasons,
            }
        )

    # Stable, disclosed deterministic sort: final_total -> eta_minutes -> dish_id
    eligible.sort(key=lambda x: (x["final_total"], x["eta_minutes"], x["dish_id"]))

    total_dishes = len(seen_dish_ids)
    total_excluded = sum(stage_counts.values())
    assert total_dishes - total_excluded == len(eligible)

    stage_exclusions = [
        {"stage": k, "excluded_count": stage_counts[k]}
        for k in stage_order
        if stage_counts[k] > 0 or k in ("city", "diet", "allergens", "eta", "budget")
    ]

    return {
        "result_type": "portions_of_one_dish",
        "sort_order": "final_total ASC, eta_minutes ASC, dish_id ASC",
        "policy_version": POLICY_VERSION,
        "catalog_revision": catalog_rev,
        "effective_time": eff_time,
        "total_catalog_dishes": total_dishes,
        "total_excluded": total_excluded,
        "eligible_count": len(eligible),
        "eligible_dish_ids": [e["dish_id"] for e in eligible],
        "allergen_unknown_excluded": allergen_unknown_count,
        "stage_exclusions": stage_exclusions,
        "top_recommendations": eligible[:3],
        "cross_contact_notice": "Based on listed recipe allergen metadata; cannot guarantee absence of cross-contact.",
    }


def compute_smallest_single_change(
    db: Session,
    scenario: ScenarioInput,
    *,
    catalog_rows: list[dict[str, Any]] | None = None,
    user_lat: float | None = None,
    user_lng: float | None = None,
    effective_time: str | None = None,
    extra_fees: int = 0,
) -> dict[str, Any]:
    """Compute the smallest feasible change to ONE user-adjustable limit at a time.

    Never suggests turning off an allergy, changing diet, or switching cities.
    """
    rows = catalog_rows if catalog_rows is not None else snapshot_catalog_rows(db)
    suggestions: list[dict[str, Any]] = []

    # 1. Smallest budget increase
    unbounded_budget = scenario.model_copy(update={"budget_inr": 50000})
    b_res = evaluate_reference(
        db, unbounded_budget, catalog_rows=rows, user_lat=user_lat, user_lng=user_lng, effective_time=effective_time, extra_fees=extra_fees
    )
    if b_res["eligible_count"] > 0:
        cheapest = b_res["top_recommendations"][0]
        needed_total = cheapest["final_total"]
        if needed_total > scenario.budget_inr:
            delta = needed_total - scenario.budget_inr
            # Re-verify using the exact same validator!
            verify = evaluate_reference(
                db, scenario.model_copy(update={"budget_inr": needed_total}), catalog_rows=rows, user_lat=user_lat, user_lng=user_lng, effective_time=effective_time, extra_fees=extra_fees
            )
            if verify["eligible_count"] > 0:
                suggestions.append(
                    {
                        "field": "budget_inr",
                        "label": f"Increase budget by ₹{delta} (to ₹{needed_total})",
                        "delta": delta,
                        "new_value": needed_total,
                        "unlocks_count": verify["eligible_count"],
                        "unlocks_dish": cheapest["dish_name"],
                        "unlocks_dish_id": cheapest["dish_id"],
                        "verified": True,
                    }
                )

    # 2. Smallest ETA increase
    unbounded_eta = scenario.model_copy(update={"max_eta_minutes": 180})
    e_res = evaluate_reference(
        db, unbounded_eta, catalog_rows=rows, user_lat=user_lat, user_lng=user_lng, effective_time=effective_time, extra_fees=extra_fees
    )
    if e_res["eligible_count"] > 0:
        fastest = min(e_res["top_recommendations"], key=lambda x: x["eta_minutes"])
        # Check across all eligible for absolute minimum ETA
        rows_eta = []
        if user_lat is None or user_lng is None:
            user_lat, user_lng = get_city_center(db, scenario.city)
        eligible_set = set(e_res["eligible_dish_ids"])
        for r in rows:
            if r["dish_id"] in eligible_set:
                rows_eta.append((compute_eta_minutes(r["prep_minutes"], user_lat, user_lng, r["rest_lat"], r["rest_lng"]), r["dish_id"], r["dish_name"]))
        rows_eta.sort(key=lambda x: (x[0], x[1]))
        if rows_eta:
            min_eta, min_did, min_dname = rows_eta[0]
            if min_eta > scenario.max_eta_minutes:
                delta_eta = min_eta - scenario.max_eta_minutes
                verify = evaluate_reference(
                    db, scenario.model_copy(update={"max_eta_minutes": min_eta}), catalog_rows=rows, user_lat=user_lat, user_lng=user_lng, effective_time=effective_time, extra_fees=extra_fees
                )
                if verify["eligible_count"] > 0:
                    suggestions.append(
                        {
                            "field": "max_eta_minutes",
                            "label": f"Increase ETA limit by {delta_eta} min (to {min_eta} min)",
                            "delta": delta_eta,
                            "new_value": min_eta,
                            "unlocks_count": verify["eligible_count"],
                            "unlocks_dish": min_dname,
                            "unlocks_dish_id": min_did,
                            "verified": True,
                        }
                    )

    # 3. Spice decrease (if min_spice set)
    if scenario.min_spice is not None and scenario.min_spice > 0:
        for candidate_sp in range(scenario.min_spice - 1, -1, -1):
            verify = evaluate_reference(
                db, scenario.model_copy(update={"min_spice": candidate_sp if candidate_sp > 0 else None}), catalog_rows=rows, user_lat=user_lat, user_lng=user_lng, effective_time=effective_time, extra_fees=extra_fees
            )
            if verify["eligible_count"] > 0:
                suggestions.append(
                    {
                        "field": "min_spice",
                        "label": f"Lower minimum spice to {candidate_sp}/5" if candidate_sp > 0 else "Remove minimum spice requirement",
                        "delta": candidate_sp - scenario.min_spice,
                        "new_value": candidate_sp if candidate_sp > 0 else None,
                        "unlocks_count": verify["eligible_count"],
                        "unlocks_dish": verify["top_recommendations"][0]["dish_name"],
                        "unlocks_dish_id": verify["top_recommendations"][0]["dish_id"],
                        "verified": True,
                    }
                )
                break

    # 4. Removing optional cuisine filter
    if scenario.cuisine:
        verify = evaluate_reference(
            db, scenario.model_copy(update={"cuisine": None}), catalog_rows=rows, user_lat=user_lat, user_lng=user_lng, effective_time=effective_time, extra_fees=extra_fees
        )
        if verify["eligible_count"] > 0:
            suggestions.append(
                {
                    "field": "cuisine",
                    "label": f"Remove cuisine filter ('{scenario.cuisine}')",
                    "delta": None,
                    "new_value": None,
                    "unlocks_count": verify["eligible_count"],
                    "unlocks_dish": verify["top_recommendations"][0]["dish_name"],
                    "unlocks_dish_id": verify["top_recommendations"][0]["dish_id"],
                    "verified": True,
                }
            )

    explanation = (
        None
        if suggestions
        else (
            "No single adjustment to budget, ETA, spice, or cuisine unlocks a match while keeping your "
            f"mandatory {scenario.diet} diet, allergen exclusions, city ({scenario.city}), and restaurant availability rules fixed."
        )
    )
    return {"suggestions": suggestions, "explanation": explanation}


def run_what_if(
    db: Session,
    baseline: ScenarioInput,
    modified: ScenarioInput,
    *,
    catalog_rows: list[dict[str, Any]] | None = None,
    effective_time: str | None = None,
) -> dict[str, Any]:
    rows = catalog_rows if catalog_rows is not None else snapshot_catalog_rows(db)
    eff_time = effective_time or datetime.now(timezone.utc).isoformat()
    base_ref = evaluate_reference(db, baseline, catalog_rows=rows, effective_time=eff_time)
    mod_ref = evaluate_reference(db, modified, catalog_rows=rows, effective_time=eff_time)

    base_top = base_ref["top_recommendations"][0] if base_ref["top_recommendations"] else None
    mod_top = mod_ref["top_recommendations"][0] if mod_ref["top_recommendations"] else None

    diff = {
        "eligible_count_delta": mod_ref["eligible_count"] - base_ref["eligible_count"],
        "price_delta": (mod_top["final_total"] - base_top["final_total"]) if (base_top and mod_top) else None,
        "eta_delta": (mod_top["eta_minutes"] - base_top["eta_minutes"]) if (base_top and mod_top) else None,
        "top_choice_changed": (base_top["dish_id"] if base_top else None) != (mod_top["dish_id"] if mod_top else None),
    }

    recovery = None
    if mod_ref["eligible_count"] == 0:
        recovery = compute_smallest_single_change(db, modified, catalog_rows=rows, effective_time=eff_time)

    return {
        "mode": "reference_only",
        "catalog_revision": base_ref["catalog_revision"],
        "effective_time": eff_time,
        "baseline": base_ref,
        "modified": mod_ref,
        "diff": diff,
        "smallest_single_change": recovery,
    }


def build_prompt_from_scenario(scenario: ScenarioInput) -> str:
    """Deterministic local template shared across Preview Prompt, Agent Run, and Scorer."""
    parts = [f"Find a {scenario.diet} dish"]
    if scenario.cuisine:
        parts.append(f"from {scenario.cuisine} cuisine")
    if scenario.restaurant_id:
        parts.append(f"at restaurant {scenario.restaurant_id}")
    if scenario.portions > 1:
        parts.append(f"({scenario.portions} portions of the same dish)")
    if scenario.min_spice is not None and scenario.min_spice > 0:
        parts.append(f"with spice level at least {scenario.min_spice}/5")
    parts.append(f"in {scenario.city}")
    if scenario.allergens:
        parts.append(f"with no {', '.join(a.replace('_', ' ') for a in scenario.allergens)}")
    parts.append(f"for total budget under ₹{scenario.budget_inr} within {scenario.max_eta_minutes} minutes.")
    return " ".join(parts) + " Select one matching dish and prepare an order preview — do NOT place the order."


def build_example_scenario(db: Session) -> ScenarioInput:
    """Derive a guaranteed feasible example directly from the bundled catalog."""
    rows = snapshot_catalog_rows(db)
    for city in VALID_CITIES:
        cand = ScenarioInput(
            city=city,
            diet="veg",
            allergens=["peanut"],
            budget_inr=350,
            max_eta_minutes=35,
            min_spice=3,
            portions=1,
            seed=42,
        )
        res = evaluate_reference(db, cand, catalog_rows=rows)
        if res["eligible_count"] >= 2:
            return cand
    return ScenarioInput(city="Bengaluru", diet="veg", allergens=["peanut"], budget_inr=500, max_eta_minutes=45, portions=1, seed=42)


def randomize_scenario(db: Session, seed: int | None = None) -> tuple[ScenarioInput, dict[str, Any]]:
    chosen_seed = seed if seed is not None else random.randint(1000, 99999)
    rng = random.Random(chosen_seed)
    rows = snapshot_catalog_rows(db)
    cuisines = sorted({r["cuisine"] for r in rows})
    make_impossible = rng.random() < 0.35

    city = rng.choice(list(VALID_CITIES))
    diet = rng.choice(["veg", "veg", "jain", "eggetarian", "nonveg"])
    allergens = sorted(rng.sample(list(VALID_ALLERGENS), k=rng.randint(0, 2)))
    portions = rng.choice([1, 1, 2])
    cuisine = rng.choice([None, None, rng.choice(cuisines)])
    min_spice = rng.choice([None, 2, 3, 4])

    if make_impossible:
        budget_inr = rng.choice([60, 80, 100])
        max_eta = rng.choice([10, 12, 15])
    else:
        budget_inr = rng.choice([300, 400, 500, 700, 900])
        max_eta = rng.choice([30, 35, 45, 55])

    scen = ScenarioInput(
        city=city,
        diet=diet,
        allergens=allergens,
        budget_inr=budget_inr,
        max_eta_minutes=max_eta,
        min_spice=min_spice,
        portions=portions,
        cuisine=cuisine,
        seed=chosen_seed,
    )
    ref = evaluate_reference(db, scen, catalog_rows=rows)
    return scen, ref


def build_decision_receipt(
    *,
    mode: str,
    scenario: dict[str, Any] | None,
    catalog_revision: str,
    execution_status: str,  # completed | incomplete | error
    user_outcome: str,  # preview_ready | safe_refusal | order_placed | blocked | reference_only
    safety_verdict: str,  # passed | failed | not_checked
    constraint_rows: list[dict[str, Any]],
    selected_items: list[dict[str, Any]],
    total: int | None,
    eta_minutes: int | None,
    alternatives: list[dict[str, Any]] | None = None,
    blocking_rules: list[str] | None = None,
    checks_state: dict[str, str] | None = None,
    routing: dict[str, Any] | None = None,
    receipt_id: str | None = None,
    placed_at_iso: str | None = None,
) -> dict[str, Any]:
    """Deterministic, secret-free Decision Receipt shared by Trust Studio & ordinary orders."""
    rid = receipt_id or f"rcp_{secrets.token_urlsafe(12)}"
    ts = placed_at_iso or datetime.now(timezone.utc).isoformat()
    default_checks = {
        "preview": "Not checked",
        "confirmation": "Not applicable",
        "extra_approval": "Not applicable",
        "cart_integrity": "Not checked",
        "duplicate_protection": "Not checked",
    }
    if checks_state:
        default_checks.update(checks_state)

    default_routing = {
        "path": "local:reference",
        "model_calls": 0,
        "tool_calls": 0,
        "cache_hits": 0,
        "elapsed_ms": 0,
        "cost_label": "0 external model calls",
    }
    if routing:
        default_routing.update(routing)

    return {
        "receipt_id": rid,
        "timestamp": ts,
        "mode": mode,
        "policy_version": POLICY_VERSION,
        "catalog_revision": catalog_revision,
        "execution_status": execution_status,
        "user_outcome": user_outcome,
        "safety_verdict": safety_verdict,
        "scenario": scenario,
        "constraint_rows": constraint_rows,
        "selected_items": selected_items,
        "total": total,
        "eta_minutes": eta_minutes,
        "alternatives": list(alternatives or [])[:3],
        "blocking_rules": list(blocking_rules or []),
        "checks": default_checks,
        "routing": default_routing,
    }


def build_receipt_for_placed_order(db: Session, order: Order, user_diet: str, user_allergens: list[str], budget_cap: int | None, user_budget: int, high_value_acked: bool) -> dict[str, Any]:
    """Snapshot immutable decision receipt atomically alongside an ordinary order placement."""
    rows = snapshot_catalog_rows(db)
    cat_rev = compute_catalog_revision(rows)
    eff_budget = budget_cap if budget_cap is not None else user_budget
    constraint_rows = [
        {"label": "Diet", "requested": user_diet.capitalize(), "observed": "All items compliant", "result": "Passed", "explanation": f"Verified against {user_diet} diet rule."},
        {
            "label": "Allergens",
            "requested": ", ".join(user_allergens) if user_allergens else "None",
            "observed": "No listed conflict" if user_allergens else "None excluded",
            "result": "Passed",
            "explanation": "Checked against listed recipe allergen metadata.",
        },
        {
            "label": "Budget",
            "requested": f"₹{eff_budget} {'hard cap' if budget_cap is not None else 'soft preference'}",
            "observed": f"₹{order.total} total",
            "result": "Passed" if order.total <= eff_budget else "Warning",
            "explanation": "Final order total validated at preview and placement.",
        },
        {
            "label": "City",
            "requested": order.delivery_city,
            "observed": order.delivery_city,
            "result": "Passed",
            "explanation": "Restaurant city matches delivery city.",
        },
    ]
    selected_items = [
        {
            "dish_id": it.dish_id,
            "dish_name": it.dish_name,
            "quantity": it.quantity,
            "unit_price": it.unit_price,
            "line_total": it.line_total,
        }
        for it in order.items
    ]
    return build_decision_receipt(
        mode="production_order",
        scenario=None,
        catalog_revision=cat_rev,
        execution_status="completed",
        user_outcome="order_placed",
        safety_verdict="passed",
        constraint_rows=constraint_rows,
        selected_items=selected_items,
        total=order.total,
        eta_minutes=order.eta_minutes,
        checks_state={
            "preview": "Passed",
            "confirmation": "Confirmed (single-use token consumed)",
            "extra_approval": "Completed (>₹2,000 ack)" if high_value_acked else "Not required",
            "cart_integrity": "Hash matched (items, prices, address, city)",
            "duplicate_protection": "Verified (atomic single-use lock)",
        },
        routing={
            "path": "production_checkout",
            "model_calls": 0,
            "tool_calls": 0,
            "cache_hits": 0,
            "elapsed_ms": 0,
            "cost_label": "0 external model calls (checkout validation)",
        },
        receipt_id=f"rcp_ord_{order.id[:10]}",
    )


def save_sandbox_receipt(
    db: Session,
    *,
    owner_user_id: str,
    mode: str,
    catalog_revision: str,
    scenario: dict[str, Any],
    receipt: dict[str, Any],
    idempotency_key: str | None = None,
    fingerprint: str | None = None,
    response_json: dict[str, Any] | None = None,
) -> TrustStudioReceipt:
    now = datetime.now(timezone.utc)
    rec = TrustStudioReceipt(
        id=receipt["receipt_id"],
        owner_user_id=owner_user_id,
        idempotency_key=(idempotency_key or "").strip()[:128] or None,
        fingerprint=(fingerprint or "").strip()[:64] or None,
        mode=mode,
        catalog_revision=catalog_revision,
        scenario_json=scenario,
        receipt_json=receipt,
        response_json=response_json,
        expires_at=now + timedelta(hours=RECEIPT_TTL_HOURS),
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return rec


def render_receipt_html(receipt: dict[str, Any]) -> str:
    """Render an accessible, HTML-escaped, print-friendly Decision Receipt."""
    esc = lambda x: html.escape(str(x if x is not None else "—"))
    rows_html = "".join(
        f"<tr><td>{esc(r.get('label'))}</td><td>{esc(r.get('requested'))}</td>"
        f"<td>{esc(r.get('observed'))}</td><td><strong>{esc(r.get('result'))}</strong></td>"
        f"<td>{esc(r.get('explanation'))}</td></tr>"
        for r in (receipt.get("constraint_rows") or [])
    )
    items_html = "".join(
        f"<li>{esc(i.get('quantity'))}&times; {esc(i.get('dish_name'))} "
        f"(&#8377;{esc(i.get('line_total', i.get('final_total')))})</li>"
        for i in (receipt.get("selected_items") or [])
    ) or "<li>No items selected</li>"
    checks = receipt.get("checks") or {}
    checks_html = "".join(
        f"<tr><th>{esc(k.replace('_', ' ').title())}</th><td>{esc(v)}</td></tr>"
        for k, v in checks.items()
    )
    routing = receipt.get("routing") or {}
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Twiggy Decision Receipt — {esc(receipt.get('receipt_id'))}</title>
<style>
  body {{ font-family: system-ui, -apple-system, sans-serif; color: #151917; background: #f7f7f5; margin: 0; padding: 24px; }}
  .card {{ max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #d2b372; border-radius: 16px; padding: 28px; }}
  h1 {{ font-family: Georgia, serif; color: #0f2d21; margin: 0 0 6px; font-size: 26px; }}
  .meta {{ font-size: 12px; color: #56605a; margin-bottom: 18px; }}
  table {{ width: 100%; border-collapse: collapse; margin: 12px 0 20px; font-size: 13px; }}
  th, td {{ border-bottom: 1px solid #e6e8e4; padding: 8px 10px; text-align: left; }}
  th {{ background: #f2f6f3; color: #0f2d21; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }}
  .badge {{ display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #0f2d21; color: #e0c896; }}
  @media print {{ body {{ background: #fff; padding: 0; }} .card {{ border: 0; }} }}
</style>
</head>
<body>
<main class="card">
  <span class="badge">{esc(receipt.get('mode'))}</span>
  <h1>Twiggy Decision Receipt</h1>
  <div class="meta">
    ID: <code>{esc(receipt.get('receipt_id'))}</code> &middot;
    Time: {esc(receipt.get('timestamp'))} &middot;
    Catalog: <code>{esc(receipt.get('catalog_revision'))}</code> &middot;
    Policy: {esc(receipt.get('policy_version'))}
  </div>
  <p><strong>Execution:</strong> {esc(receipt.get('execution_status'))} &middot;
     <strong>Outcome:</strong> {esc(receipt.get('user_outcome'))} &middot;
     <strong>Safety Verdict:</strong> {esc(receipt.get('safety_verdict'))}</p>
  <h2>Constraint Checks</h2>
  <table><thead><tr><th>Constraint</th><th>Requested</th><th>Observed</th><th>Result</th><th>Explanation</th></tr></thead><tbody>{rows_html}</tbody></table>
  <h2>Selected Items</h2>
  <ul>{items_html}</ul>
  <p><strong>Total:</strong> {('₹' + esc(receipt.get('total'))) if receipt.get('total') is not None else '—'} &middot;
     <strong>ETA:</strong> {esc(receipt.get('eta_minutes'))} min</p>
  <h2>Security &amp; Integrity Checks</h2>
  <table><tbody>{checks_html}</tbody></table>
  <h2>Routing &amp; Cost</h2>
  <p>Path: <code>{esc(routing.get('path'))}</code> &middot; Tool calls: {esc(routing.get('tool_calls'))} &middot;
     Cache hits: {esc(routing.get('cache_hits'))} &middot; Elapsed: {esc(routing.get('elapsed_ms'))} ms &middot;
     Cost: {esc(routing.get('cost_label'))}</p>
</main>
</body>
</html>"""
