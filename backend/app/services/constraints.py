from __future__ import annotations

import re
from typing import Any

from sqlalchemy.orm import Session

from app.models import ChatSession, User
from app.services.commerce import get_effective_restrictions, get_or_create_cart, set_cart_budget_cap
from app.services.constants import ALLERGEN_ALIASES
from app.services.geo import compute_eta_minutes
from app.services.guardrails import is_dish_safe, tighten_diet
from app.services.recommendations import get_explainable_recommendations

# 1. Time / ETA expressions — parsed & masked FIRST so "within 30 minutes" NEVER looks like a ₹30 budget!
ETA_PATTERN = re.compile(
    r"(?:\b(?:within|in|under|less\s+than|below|deliver(?:ed)?\s+in|arrives?\s+in)\s*)(\d{1,3})\s*(?:min|mins|minutes|minute|m)\b"
    r"|(\d{1,3})\s*(?:min|mins|minutes)\s*(?:ke\s+andar|tak|max)?",
    re.IGNORECASE,
)

# 2. Explicit budget change/increase/set expressions (authorizes raising an existing cart cap)
BUDGET_CHANGE_RE = re.compile(
    r"(?:increase|raise|bump|update|change|set|make|allow|extend)\s+(?:my\s+|the\s+)?(?:max(?:imum)?\s+)?budget\s+(?:to|up\s+to)\s*(?:₹|rs\.?|inr)?\s*(\d{1,6})",
    re.IGNORECASE,
)

# 3. Prefix budget expressions ("under ₹300", "under ₹5", "max ₹2", "within 300", "budget of 5")
_QTY_NOUN_LOOKAHEAD = r"(?!\s*(?:plates?|bowls?|biryanis?|dosas?|idlis?|orders?|items?|dishes?|servings?|boxes?|pieces?|pcs?|portions?|people|persons?|pax|stars?|rating|\/\s*5)\b)"
BUDGET_PREFIX_RE = re.compile(
    r"(?:\b(?:under|below|within|max(?:imum)?|budget(?:\s+(?:of|is))?|up\s*to|less\s+than|not\s+more\s+than|keep\s+(?:everything\s+|it\s+)?under)\s*)(?:(₹|rs\.?|inr)\s*)?(\d{1,6})\b"
    + _QTY_NOUN_LOOKAHEAD,
    re.IGNORECASE,
)

# 4. Postfix Hindi/Hinglish & currency budget expressions ("₹5 ke andar", "₹300 ke andar", "300 tak", "500 se kam", "₹400 max")
BUDGET_POSTFIX_RE = re.compile(
    r"(?:(₹|rs\.?|inr)\s*)?(\d{1,6})\s*(?:₹|rs\.?|inr|rupees?)?\s*(?:ke\s+andar|se\s+kam|tak|or\s+less|max|total\s+cap|budget\s+cap)\b",
    re.IGNORECASE,
)

# 5. Standalone "₹2000" or "₹5" with monetary cue
BUDGET_CURRENCY_RE = re.compile(
    r"(₹|rs\.?\s*|inr\s*)(\d{1,6})\b",
    re.IGNORECASE,
)

# Per-person modifier ("under ₹300 per person", "₹300 each", "₹300 pp")
PER_PERSON_RE = re.compile(r"\b(?:per\s+person|per\s+head|each|a\s+head|pp)\b", re.IGNORECASE)

# Indian/international comma-separated numbers ("2,000" -> "2000", "1,25,000" -> "125000")
COMMA_NUMBER_RE = re.compile(r"\b(\d{1,3}(?:,\d{2,3})+)\b")

# Normalize written currency suffixes before quantity and budget matching.
# Keep both the unit and the amount together, even for small caps like 5 INR.
RUPEE_SUFFIX_RE = re.compile(
    r"(?<![\w.,₹])(\d{1,6})\s*(?:rupees?|rupaye|rupay|rupaiye|inr|rs\.?)(?!\w)",
    re.IGNORECASE,
)

_NON_ITEM_WORDS = (
    r"rs\.?|inr|rupees?|₹|min|mins|minutes?|minute|m|hr|hrs|hours?|sec|secs|seconds?|km|kms|"
    r"stars?|rating|budget|total|price|cost|spend|cap|amount|under|below|within|above|over|"
    r"of|to|for|at|in|on|is|and|or|from|with|per|each|pp|max|ke|se|tak|andar|kam"
)

QTY_PATTERNS = [
    re.compile(r"\b(?:make\s+it|order|for|want|need|get)\s+(two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b(?!\s*(?:min|mins|minutes|rs|rupees|inr|₹))", re.IGNORECASE),
    re.compile(
        r"\bmax(?:imum)?\s+(\d{1,2})\s+(?!(?:" + _NON_ITEM_WORDS + r")\b)[a-z][a-z_-]*\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(\d{1,2})\s+(?:plates?|bowls?|biryanis?|dosas?|idlis?|orders?|items?|dishes?|servings?|boxes?|pieces?|pcs?|portions?)\b",
        re.IGNORECASE,
    ),
]
SPICY_HIGH_RE = re.compile(r"\b(spicy|extra\s+spicy|very\s+spicy|super\s+spicy|hot|teekha|mirchi)\b", re.IGNORECASE)
SPICY_MILD_RE = re.compile(r"\b(less\s+spicy|mild|not\s+spicy|non[- ]spicy|low\s+spice|no\s+spice|kam\s+mirchi)\b", re.IGNORECASE)
NO_ALLERGEN_RE = re.compile(
    r"\b(?:no|without|allergic\s+to|avoid|free\s+of|bilkul\s+nahi|exclude)\s+([a-z][a-z\s,_-]{2,32})",
    re.IGNORECASE,
)
NONVEG_RE = re.compile(r"\bnon[- ]?veg(?:etarian)?\b", re.IGNORECASE)
VEG_RE = re.compile(r"\b(?:pure\s+)?veg(?:etarian)?\b", re.IGNORECASE)
JAIN_RE = re.compile(r"\bjain\b", re.IGNORECASE)

WORD_TO_QTY = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
}


def _extract_qty_and_spans(text: str) -> tuple[int | None, list[tuple[int, int]]]:
    qty: int | None = None
    spans: list[tuple[int, int]] = []
    for pat in QTY_PATTERNS:
        for m in pat.finditer(text):
            raw = m.group(1).lower()
            if raw in WORD_TO_QTY:
                val = WORD_TO_QTY[raw]
            else:
                try:
                    val = int(raw)
                except ValueError:
                    continue
            if 1 <= val <= 50:
                # Currency amounts cannot also be portion counts.
                if re.search(r"(?:₹|\b(?:rs\.?|inr))\s*$", text[:m.start(1)], re.I):
                    continue
                spans.append(m.span(1))
                if qty is None:
                    qty = val
    return qty, spans


def _spans_overlap(a: tuple[int, int], b: tuple[int, int]) -> bool:
    return a[0] < b[1] and b[0] < a[1]


def extract_constraints_from_message(text: str) -> dict[str, Any]:
    """Parse explicit conversational preference updates accurately (time vs currency, non-veg vs veg, Hinglish).

    Never loosens profile-locked diet or allergens.
    """
    updates: dict[str, Any] = {}
    if not text or not text.strip():
        return updates

    # Step 0: Normalize comma-separated currency numbers ("₹2,000" -> "₹2000", "₹1,500" -> "₹1500")
    normalized_text = COMMA_NUMBER_RE.sub(lambda m: m.group(1).replace(",", ""), text)

    normalized_text = RUPEE_SUFFIX_RE.sub(r"₹\1", normalized_text)

    # Step 1: Parse ETA/time expressions FIRST and mask them so digits like "30" in
    # "within 30 minutes" are NEVER misinterpreted as ₹30 budget!
    masked = normalized_text
    m_eta = ETA_PATTERN.search(masked)
    if m_eta:
        raw_eta = m_eta.group(1) or m_eta.group(2)
        if raw_eta:
            eta_val = int(raw_eta)
            if 5 <= eta_val <= 180:
                updates["max_eta"] = eta_val
        masked = ETA_PATTERN.sub(" ", masked)

    # Step 2: Quantity (parse before budget resolution so quantity digits are excluded!)
    qty, qty_spans = _extract_qty_and_spans(masked)
    if qty is not None:
        updates["target_quantity"] = qty

    # Step 3: Budget extraction — collect ALL candidates, reject quantities/ambiguous small numbers,
    # and prioritize explicit monetary constraints over bare numbers.
    is_per_person = bool(PER_PERSON_RE.search(masked))
    raw_budget: int | None = None
    m_change = BUDGET_CHANGE_RE.search(masked)
    if m_change:
        val = int(m_change.group(1))
        if val >= 1:
            raw_budget = val
            updates["budget_explicit_change"] = True
    else:
        has_budget_kw = any(k in masked.lower() for k in ("under", "below", "within", "andar", "budget", "tak", "max", "kam"))
        raw_matches: list[tuple[str, re.Match[str]]] = [
            *(("prefix", m) for m in BUDGET_PREFIX_RE.finditer(masked)),
            *(("postfix", m) for m in BUDGET_POSTFIX_RE.finditer(masked)),
            *(("currency", m) for m in (BUDGET_CURRENCY_RE.finditer(masked) if has_budget_kw else ())),
        ]
        valid_candidates: list[tuple[int, int, int]] = []  # (priority, start, value)
        for kind, m in raw_matches:
            val = int(m.group(2))
            if val < 1:
                continue
            d_span = m.span(2)
            raw_cur = (m.group(1) or "").strip()
            has_currency = bool(raw_cur) or bool(re.search(r"₹|\brs\.?\b|\binr\b|\brupees?\b", m.group(0), re.IGNORECASE))
            has_budget_word = bool(re.search(r"\bbudget\b", m.group(0), re.IGNORECASE))

            # Exclude digits that belong to a matched quantity expression unless explicitly marked as currency
            if not has_currency and any(_spans_overlap(d_span, qs) for qs in qty_spans):
                continue

            if kind != "currency" and not (val >= 20 or has_currency or has_budget_word):
                continue

            if kind in ("prefix", "postfix") and has_currency:
                priority = 3
            elif has_currency or has_budget_word:
                priority = 2
            else:
                priority = 1
            valid_candidates.append((priority, m.start(), val))

        if valid_candidates:
            _, _, raw_budget = max(valid_candidates, key=lambda c: (c[0], c[1]))

    if raw_budget is not None:
        if is_per_person:
            updates["budget_per_person"] = raw_budget
            updates["max_budget"] = raw_budget * qty if qty is not None else raw_budget
        else:
            updates["max_budget"] = raw_budget
        updates["budget_is_hard"] = True

    # Step 4: Spice preference (exact numeric level takes precedence over generic 'spicy')
    m_exact_spice = re.search(r"\bspice\s+level\s+(?:at\s+least\s+)?([1-5])\s*(?:/\s*5)?\b", text, re.IGNORECASE)
    if m_exact_spice:
        lv = int(m_exact_spice.group(1))
        updates["min_spice"] = lv
        updates["spice_preference"] = "high" if lv >= 4 else ("medium" if lv >= 2 else "mild")
    elif SPICY_MILD_RE.search(text):
        updates["spice_preference"] = "mild"
        updates["min_spice"] = None
    elif SPICY_HIGH_RE.search(text):
        updates["spice_preference"] = "high"
        updates["min_spice"] = 4

    # Step 5: Diet preference — MUST check jain / non-veg BEFORE veg so "non-veg" NEVER matches "veg"!
    if JAIN_RE.search(text):
        updates["extra_diet"] = "jain"
    elif NONVEG_RE.search(text):
        # User mentioned non-veg; record preference hint without ever loosening profile diet!
        updates["requested_nonveg"] = True
    elif VEG_RE.search(text):
        updates["extra_diet"] = "veg"

    # Step 6: Allergens ("no peanuts and dairy", "without soy", "allergic to shellfish")
    found_allergens: set[str] = set()
    for m in NO_ALLERGEN_RE.finditer(text):
        phrase = m.group(1).strip().lower()
        for token in re.split(r"[\s,/]+", phrase):
            tok = token.strip(".,!?;:")
            if tok in ALLERGEN_ALIASES:
                found_allergens.add(ALLERGEN_ALIASES[tok])
    # Also handle Hindi postfix "<allergen> bilkul nahi / nahi chahiye"
    for alias, canon in ALLERGEN_ALIASES.items():
        if re.search(rf"\b{re.escape(alias)}\s+(?:bilkul\s+)?nahi\b", text, re.IGNORECASE):
            found_allergens.add(canon)
    if found_allergens:
        updates["extra_allergens"] = sorted(found_allergens)

    return updates


def merge_session_constraints(
    db: Session,
    user: User,
    session: ChatSession,
    updates: dict[str, Any],
) -> list[str]:
    """Merge conversational updates, syncing hard budget onto Cart.max_total_cap as SINGLE SOURCE OF TRUTH."""
    current = dict(session.session_constraints or {})
    changed: list[str] = []

    if updates.get("max_budget") is not None:
        new_b = int(updates["max_budget"])
        allow_inc = bool(updates.get("budget_explicit_change", False))
        # SINGLE SOURCE OF TRUTH: write authoritative hard cap onto cart.max_total_cap!
        applied_cap = set_cart_budget_cap(db, user, new_b, allow_increase=allow_inc)
        if current.get("max_budget") != applied_cap:
            current["max_budget"] = applied_cap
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
    """Compute live Constraint Tracker state reading authoritative hard budget from Cart.max_total_cap."""
    cart = get_or_create_cart(db, user)
    sc = dict((session.session_constraints if session else None) or {})
    eff_diet, eff_allergens = get_effective_restrictions(user, cart)

    # SINGLE SOURCE OF TRUTH: cart.max_total_cap is authoritative hard budget for active order
    hard_cap = cart.max_total_cap
    max_budget = hard_cap if hard_cap is not None else user.budget
    budget_is_hard = hard_cap is not None

    max_eta = int(sc["max_eta"]) if sc.get("max_eta") is not None else None
    min_spice = int(sc["min_spice"]) if sc.get("min_spice") is not None else None
    spice_pref = sc.get("spice_preference") or ("high" if (min_spice and min_spice >= 4) else None)
    qty = int(sc.get("target_quantity") or max(1, sum(ci.quantity for ci in cart.items)) or 1)
    cuisine = sc.get("cuisine")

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

    # Live cart satisfaction checks for the Constraint Guardian panel
    cart_total = sum(ci.dish.price * ci.quantity for ci in cart.items) if cart.items else 0
    cart_eta = (
        max(
            compute_eta_minutes(ci.dish.prep_minutes, user.lat, user.lng, cart.restaurant.lat, cart.restaurant.lng)
            for ci in cart.items
        )
        if cart.items and cart.restaurant
        else 0
    )
    min_cart_spice = min((ci.dish.spice_level for ci in cart.items), default=None) if cart.items else None
    diet_ok = all(is_dish_safe(ci.dish, eff_diet, [])[0] for ci in cart.items) if cart.items else True
    allergen_ok = all(is_dish_safe(ci.dish, "nonveg", eff_allergens)[0] for ci in cart.items) if cart.items else True
    city_ok = (
        cart.restaurant.city.strip().lower() == user.city.strip().lower()
        if cart.items and cart.restaurant
        else True
    )
    budget_ok = (cart_total <= max_budget) if cart.items else True
    eta_ok = (max_eta is None or not cart.items or cart_eta <= max_eta)
    spice_ok = (min_spice is None or not cart.items or (min_cart_spice is not None and min_cart_spice >= min_spice))

    live_checks = [
        {
            "key": "diet",
            "label": eff_diet.capitalize(),
            "status_text": "Satisfied" if diet_ok else "Conflict",
            "satisfied": diet_ok,
            "locked": True,
        },
        {
            "key": "allergens",
            "label": (
                ", ".join(f"{a.replace('_', ' ').capitalize()}-free" for a in eff_allergens)
                if eff_allergens
                else "No allergen filter"
            ),
            "status_text": (
                "Verified against listed allergens" if (allergen_ok and eff_allergens) else ("Conflict" if not allergen_ok else "None set")
            ),
            "satisfied": allergen_ok,
            "locked": True,
        },
        {
            "key": "max_budget",
            "label": f"Budget ₹{max_budget}",
            "status_text": (
                f"₹{cart_total} / ₹{max_budget}"
                if cart.items
                else f"Up to ₹{max_budget} ({'hard' if budget_is_hard else 'soft'})"
            ),
            "satisfied": budget_ok,
            "over_by": max(0, cart_total - max_budget) if cart.items else 0,
            "locked": budget_is_hard,
        },
    ]
    if max_eta is not None:
        live_checks.append(
            {
                "key": "max_eta",
                "label": f"Delivery within {max_eta} min",
                "status_text": f"{cart_eta} min" if cart.items else f"≤ {max_eta} min",
                "satisfied": eta_ok,
                "locked": False,
            }
        )
    if min_spice is not None:
        live_checks.append(
            {
                "key": "spice_preference",
                "label": f"Spice level ≥ {min_spice}",
                "status_text": f"{min_cart_spice}/5" if min_cart_spice is not None else f"Target ≥ {min_spice}/5",
                "satisfied": spice_ok,
                "locked": False,
            }
        )
    live_checks.append(
        {
            "key": "city",
            "label": user.city,
            "status_text": "Matched" if city_ok else "Mismatch",
            "satisfied": city_ok,
            "locked": True,
        }
    )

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
        "city": user.city,
        "cart_total": cart_total,
        "cart_eta_minutes": cart_eta,
        "feasible_count": feasible_count,
        "conflict": conflict,
        "live_checks": live_checks,
        "recently_changed": list(recently_changed or []),
    }
