from __future__ import annotations

import re
from typing import Any

from sqlalchemy.orm import Session

from app.models import ChatSession, User
from app.services.commerce import get_effective_restrictions, get_or_create_cart
from app.services.constants import ALLERGEN_ALIASES
from app.services.guardrails import tighten_diet
from app.services.recommendations import get_explainable_recommendations

BUDGET_PATTERN = re.compile(
    r"(?:under|below|within|max(?:imum)?|budget(?:\s+of)?|up\s*to|less\s+than|ke\s+andar|tak)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})",
    re.IGNORECASE,
)
ETA_PATTERN = re.compile(
    r"(?:within|in|under|less\s+than)\s*(\d{1,3})\s*(?:min|mins|minutes|m)\b",
    re.IGNORECASE,
)
QTY_PATTERNS = [
    re.compile(r"\b(?:make\s+it|order|for|want)\s+(two|2)\b", re.IGNORECASE),
    re.compile(r"\b(?:make\s+it|order|for|want)\s+(three|3)\b", re.IGNORECASE),
    re.compile(r"\b(?:make\s+it|order|for|want)\s+(four|4)\b", re.IGNORECASE),
    re.compile(r"\b(?:make\s+it|order|for|want)\s+(five|5)\b", re.IGNORECASE),
    re.compile(r"\b(?:order|want|need|get)\s+(\d{1,2})\s+\w+", re.IGNORECASE),
]
SPICY_HIGH_RE = re.compile(r"\b(spicy|extra\s+spicy|very\s+spicy|hot|teekha|mirchi)\b", re.IGNORECASE)
SPICY_MILD_RE = re.compile(r"\b(less\s+spicy|mild|not\s+spicy|non[- ]spicy|low\s+spice|kam\s+mirchi)\b", re.IGNORECASE)
NO_ALLERGEN_RE = re.compile(r"\b(?:no|without|allergic\s+to|avoid|free\s+of)\s+([a-z][a-z\s_-]{2,18})", re.IGNORECASE)

WORD_TO_QTY = {"two": 2, "three": 3, "four": 4, "five": 5}


def _extract_qty(text: str) -> int | None:
    for idx, pat in enumerate(QTY_PATTERNS):
        m = pat.search(text)
        if m:
            raw = m.group(1).lower()
            if raw in WORD_TO_QTY:
                return WORD_TO_QTY[raw]
            try:
                val = int(raw)
                if 1 <= val <= 50:
                    return val
            except ValueError:
                pass
    return None


def extract_constraints_from_message(text: str) -> dict[str, Any]:
    """Parse explicit conversational preference updates (never loosens locked diet/allergens)."""
    updates: dict[str, Any] = {}
    if not text:
        return updates

    m_budget = BUDGET_PATTERN.search(text)
    if m_budget:
        val = int(m_budget.group(1))
        if val >= 20:
            updates["max_budget"] = val
            updates["budget_is_hard"] = True

    m_eta = ETA_PATTERN.search(text)
    if m_eta:
        val = int(m_eta.group(1))
        if 5 <= val <= 180:
            updates["max_eta"] = val

    qty = _extract_qty(text)
    if qty is not None:
        updates["target_quantity"] = qty

    if SPICY_MILD_RE.search(text):
        updates["spice_preference"] = "mild"
        updates["min_spice"] = None
    elif SPICY_HIGH_RE.search(text):
        updates["spice_preference"] = "high"
        updates["min_spice"] = 4

    lower = text.lower()
    if "jain" in lower:
        updates["extra_diet"] = "jain"
    elif "vegetarian" in lower or re.search(r"\bveg\b", lower):
        updates["extra_diet"] = "veg"

    # Extract recognized allergens from "no peanuts / allergic to dairy / without soy"
    found_allergens: set[str] = set()
    for m in NO_ALLERGEN_RE.finditer(text):
        phrase = m.group(1).strip().lower()
        for token in re.split(r"[\s,/]+(?:and\s+|or\s+)?", phrase):
            tok = token.strip()
            if tok in ALLERGEN_ALIASES:
                found_allergens.add(ALLERGEN_ALIASES[tok])
    if found_allergens:
        updates["extra_allergens"] = sorted(found_allergens)

    return updates


def merge_session_constraints(
    db: Session,
    user: User,
    session: ChatSession,
    updates: dict[str, Any],
) -> list[str]:
    """Merge new conversational updates onto ChatSession.session_constraints.

    Returns the list of constraint keys that changed (for UI highlight pulses!).
    """
    current = dict(session.session_constraints or {})
    changed: list[str] = []

    if updates.get("max_budget") is not None:
        new_b = int(updates["max_budget"])
        if current.get("max_budget") != new_b:
            current["max_budget"] = new_b
            current["budget_is_hard"] = True
            changed.append("max_budget")

    if updates.get("max_eta") is not None:
        new_e = int(updates["max_eta"])
        if current.get("max_eta") != new_e:
            current["max_eta"] = new_e
            changed.append("max_eta")

    if updates.get("target_quantity") is not None:
        new_q = int(updates["target_quantity"])
        if current.get("target_quantity") != new_q:
            current["target_quantity"] = new_q
            changed.append("target_quantity")

    if "spice_preference" in updates:
        new_sp = updates["spice_preference"]
        if current.get("spice_preference") != new_sp:
            current["spice_preference"] = new_sp
            current["min_spice"] = updates.get("min_spice")
            changed.append("spice_preference")

    if updates.get("cuisine"):
        new_c = str(updates["cuisine"])
        if current.get("cuisine") != new_c:
            current["cuisine"] = new_c
            changed.append("cuisine")

    if updates.get("extra_diet"):
        cart = get_or_create_cart(db, user)
        tightened = tighten_diet(cart.session_diet or user.diet, updates["extra_diet"])
        if tightened != cart.session_diet and tightened != user.diet:
            cart.session_diet = tightened
            changed.append("diet")
            db.flush()

    if updates.get("extra_allergens"):
        cart = get_or_create_cart(db, user)
        before = set(cart.session_allergens or [])
        merged = sorted(before | set(updates["extra_allergens"]))
        if set(merged) != before:
            cart.session_allergens = merged
            changed.append("allergens")
            db.flush()

    if changed:
        session.session_constraints = current
        db.commit()
    return changed


def build_constraints_snapshot(
    db: Session,
    user: User,
    session: ChatSession | None = None,
    *,
    recently_changed: list[str] | None = None,
) -> dict[str, Any]:
    """Compute the live Constraint Tracker payload including real DB feasibility & conflicts."""
    cart = get_or_create_cart(db, user)
    sc = dict((session.session_constraints if session else None) or {})
    eff_diet, eff_allergens = get_effective_restrictions(user, cart)

    # Explicit hard cap (conversation or cart.max_total_cap) vs soft profile default
    hard_cap = cart.max_total_cap
    if sc.get("max_budget") is not None:
        hard_cap = min(hard_cap, int(sc["max_budget"])) if hard_cap is not None else int(sc["max_budget"])

    max_budget = hard_cap if hard_cap is not None else user.budget
    budget_is_hard = hard_cap is not None

    max_eta = int(sc["max_eta"]) if sc.get("max_eta") is not None else None
    min_spice = int(sc["min_spice"]) if sc.get("min_spice") is not None else None
    spice_pref = sc.get("spice_preference") or ("high" if (min_spice and min_spice >= 4) else None)
    qty = int(sc.get("target_quantity") or max(1, sum(ci.quantity for ci in cart.items)) or 1)
    cuisine = sc.get("cuisine")

    # Live DB feasibility check!
    conflict: dict[str, Any] | None = None
    match_res = get_explainable_recommendations(
        db,
        user,
        cuisine=cuisine,
        max_price=hard_cap,
        max_eta=max_eta,
        min_spice=min_spice,
        quantity=qty,
        limit=1,
    )
    feasible_count = match_res["total_candidates"]

    if feasible_count == 0 and (hard_cap is not None or max_eta is not None or min_spice is not None or cuisine or qty > 1):
        # Diagnose the closest single-constraint relaxation so Genie offers useful alternatives
        suggestions: list[str] = []
        if hard_cap is not None:
            relaxed_b = get_explainable_recommendations(
                db, user, cuisine=cuisine, max_price=None, max_eta=max_eta, min_spice=min_spice, quantity=qty, limit=1
            )
            if relaxed_b["total_candidates"] > 0:
                cheapest = relaxed_b["recommendations"][0]["total_price"]
                suggestions.append(f"Raise budget to ₹{cheapest} ({relaxed_b['total_candidates']} option(s) available)")
        if qty > 1:
            relaxed_q = get_explainable_recommendations(
                db, user, cuisine=cuisine, max_price=hard_cap, max_eta=max_eta, min_spice=min_spice, quantity=1, limit=1
            )
            if relaxed_q["total_candidates"] > 0:
                suggestions.append(f"Order quantity 1 instead of {qty} within ₹{hard_cap}")
        if max_eta is not None:
            relaxed_e = get_explainable_recommendations(
                db, user, cuisine=cuisine, max_price=hard_cap, max_eta=None, min_spice=min_spice, quantity=qty, limit=1
            )
            if relaxed_e["total_candidates"] > 0:
                fastest = relaxed_e["recommendations"][0]["eta_minutes"]
                suggestions.append(f"Extend delivery deadline to {fastest} min")
        if cuisine:
            relaxed_c = get_explainable_recommendations(
                db, user, cuisine=None, max_price=hard_cap, max_eta=max_eta, min_spice=min_spice, quantity=qty, limit=1
            )
            if relaxed_c["total_candidates"] > 0:
                suggestions.append(f"Try another cuisine ({relaxed_c['total_candidates']} safe match(es) in {user.city})")
        if min_spice is not None:
            relaxed_s = get_explainable_recommendations(
                db, user, cuisine=cuisine, max_price=hard_cap, max_eta=max_eta, min_spice=None, quantity=qty, limit=1
            )
            if relaxed_s["total_candidates"] > 0:
                suggestions.append(f"Lower spice preference ({relaxed_s['total_candidates']} match(es))")

        conflict = {
            "has_conflict": True,
            "message": f"No safe dish in {user.city} satisfies all active constraints simultaneously (0 matches).",
            "suggestions": suggestions or ["Relax budget, ETA, or cuisine to see safe alternatives."],
        }

    return {
        "diet": eff_diet,
        "diet_locked": True,
        "allergens": eff_allergens,
        "allergens_locked": True,
        "profile_allergens": list(user.allergens or []),
        "max_budget": max_budget,
        "budget_is_hard": budget_is_hard,
        "spice_preference": spice_pref,
        "min_spice": min_spice,
        "max_eta": max_eta,
        "target_quantity": qty,
        "cuisine": cuisine,
        "feasible_count": feasible_count,
        "conflict": conflict,
        "recently_changed": list(recently_changed or []),
    }
