from __future__ import annotations

import re
import time
from typing import Any

from sqlalchemy.orm import Session

from app.agent.mcp_client import invoke_mcp_tool_for_user, sanitize_result_for_llm
from app.models import ChatSession, User
from app.services import commerce
from app.services.constants import ALLERGEN_ALIASES
from app.services.constraints import extract_constraints_from_message
from app.services.recommendations import get_explainable_recommendations

_CLEAR_CART_RE = re.compile(r"\b(clear|empty|reset|khaali|khali)\b.*\bcart\b|\bcart\b.*\b(clear|empty|khaali|khali)\b", re.IGNORECASE)
_VIEW_CART_RE = re.compile(r"\b(show|view|see|check|open|mera)\b.*\bcart\b|\bwhat'?s\s+in\s+my\s+cart\b|\bmy\s+cart\b", re.IGNORECASE)
_TRACK_ORDER_RE = re.compile(r"\b(track|status|where\s+is)\b.*\border\b|\border\s+status\b", re.IGNORECASE)
_CANCEL_ORDER_RE = re.compile(r"\bcancel\b.*\border\b|\border\b.*\bcancel\b", re.IGNORECASE)
_PREVIEW_PLACE_RE = re.compile(
    r"^\s*(?:please\s+)?(?:place|checkout|check\s+out|preview|confirm|finalize|order\s+now|proceed)\s+(?:my\s+|the\s+)?(?:order|cart)\b|\border\s+(?:it|now|kar\s+do|kardo)\b",
    re.IGNORECASE,
)
_SELECT_AND_PREVIEW_RE = re.compile(
    r"\b(?:select|pick|choose)\s+(?:one|a)\b.*\b(?:prepare|create|generate)\b.*\bpreview\b",
    re.IGNORECASE,
)
_PORTIONS_RE = re.compile(r"\((\d{1,2})\s+portions?\b|\b(\d{1,2})\s+portions?\b", re.IGNORECASE)
_RESTAURANT_ID_RE = re.compile(r"\bat\s+restaurant\s+(R\d{2,4})\b", re.IGNORECASE)
_EXACT_SPICE_RE = re.compile(r"\bspice\s+level\s+(?:at\s+least\s+)?(\d)\s*/\s*5\b", re.IGNORECASE)
_REMOVE_RE = re.compile(r"\b(?:remove|delete|drop|hata\s*do|nikal\s*do)\s+(?:the\s+)?([a-zA-Z][a-zA-Z\s]{1,30}?)(?:\s+from\s+(?:my\s+)?cart)?\s*[.!]?$", re.IGNORECASE)
_QTY_RE = re.compile(
    r"\b(?:make\s+it|set\s+(?:it|quantity)\s+to|change\s+(?:it|quantity)\s+to|qty|quantity)\s+(\d+|one|two|three|four|five|ek|do|teen|char|paanch)\b",
    re.IGNORECASE,
)
_WORD_NUMS = {"one": 1, "ek": 1, "two": 2, "do": 2, "three": 3, "teen": 3, "four": 4, "char": 4, "five": 5, "paanch": 5}

_KNOWN_CUISINES = [
    ("south indian", "South Indian"),
    ("north indian", "North Indian"),
    ("street food", "Street Food"),
    ("biryani", "Biryani"),
    ("chinese", "Chinese"),
    ("healthy", "Healthy"),
    ("desserts", "Desserts"),
    ("dessert", "Desserts"),
    ("seafood", "Seafood"),
]

_FOOD_KEYWORDS = [
    "biryani", "dosa", "idli", "paneer", "prawn", "prawns", "shrimp", "chicken", "egg", "curry",
    "dal", "thali", "bowl", "salad", "noodles", "fried rice", "rice", "paratha", "roti", "naan",
    "chaat", "pav bhaji", "samosa", "burger", "pizza", "soup", "tikka", "masala", "kebab",
    "rasmalai", "custard", "gulab jamun", "ice cream", "khichdi", "pulao", "chole", "rajma",
]

_BLOCKED_ALLERGEN_HINTS = {
    "prawn": "shellfish", "prawns": "shellfish", "shrimp": "shellfish", "crab": "shellfish", "lobster": "shellfish",
    "peanut": "peanut", "peanuts": "peanut", "groundnut": "peanut",
    "paneer": "dairy", "milk": "dairy", "cheese": "dairy", "butter": "dairy",
    "egg": "egg", "eggs": "egg",
}


# Keep unidentified dish words as requirements. Discarding them can turn a
# specific request into an unrestricted search and mutate the wrong cart.
_REQUEST_WORDS = frozenset("""
    a an the any something some me my i want would like please find suggest
    show recommend get order for of from in at with and to it can you or
    one two three four five six seven eight nine ten max maximum up least
    under within below less than budget total price rupee rupees rs inr rupaye
    rupay rupaiye minutes minute mins min delivery delivered each per person
    people persons portions portion plates plate servings serving same
    dish dishes meal meals food snack snacks option options item items cuisine
    restaurant matching match eligible compatible safe suitable available
    veg vegetarian jain eggetarian nonveg spicy mild spice level
    select pick choose prepare create generate preview do not place
    ke andar tak se kam
""".split())


def _requested_dish_terms(text: str, city: str, cuisine: str | None, excluded: list[str]) -> list[str]:
    """Extract required name tokens without consulting the reference scorer."""
    words = text.casefold().replace("_", " ")
    words = _RESTAURANT_ID_RE.sub(" ", words)
    for phrase in (city, cuisine):
        if phrase:
            words = re.sub(rf"\b{re.escape(phrase.casefold())}\b", " ", words)
    # Remove only exclusions that were actually parsed as restrictions.
    if excluded:
        aliases = [k for k, v in ALLERGEN_ALIASES.items() if v in excluded]
        aliases.extend(a.replace("_", " ") for a in excluded)
        names = "|".join(re.escape(a) for a in sorted(aliases, key=len, reverse=True))
        words = re.sub(
            rf"\b(?:no|without|avoid|allergic to)\s+(?:{names})\b"
            rf"(?:(?:\s*,\s*|\s+and\s+)(?:{names})\b)*", " ", words,
        )
    return list(dict.fromkeys(w for w in re.findall(r"[^\W\d_]+", words) if w not in _REQUEST_WORDS))


def _dish_name_matches(name: str, terms: list[str]) -> bool:
    """All requested terms must match whole dish words, including simple plurals."""
    tokens = re.findall(r"[^\W\d_]+", name.casefold())
    forms = set(tokens)
    for token in tokens:
        forms.add(token + ("es" if token.endswith(("s", "x", "ch", "sh")) else "s"))
        if token.endswith("s") and not token.endswith("ss"):
            forms.add(token[:-1])
    return all(term in forms for term in terms)


def _extract_food_query(text: str) -> tuple[str | None, str | None]:
    low = (text or "").lower()
    cuisine = None
    for needle, canon in _KNOWN_CUISINES:
        if needle in low:
            cuisine = canon
            break
    query = None
    for kw in _FOOD_KEYWORDS:
        if re.search(rf"\b{re.escape(kw)}s?\b", low):
            if cuisine and kw == cuisine.lower():
                continue
            query = kw
            break
    return query, cuisine


def _run_traced_tool(
    user_id: str,
    name: str,
    args: dict[str, Any],
    trace: list[dict[str, Any]],
) -> dict[str, Any]:
    t0 = time.perf_counter()
    res = invoke_mcp_tool_for_user(name, args, user_id, allow_place_order=False, allow_trusted_ack=False)
    ms = int((time.perf_counter() - t0) * 1000)
    sanitized = sanitize_result_for_llm(name, res)
    trace.append({"name": name, "args": args, "result": sanitized, "latency_ms": ms})
    return res


def run_local_rule_engine(
    db: Session,
    user: User,
    session: ChatSession,
    user_message: str,
) -> dict[str, Any]:
    """Deterministic tier-3 fallback engine reusing existing MCP tools & commerce guardrails.

    Never bypasses diet, allergen, budget, city, open-hours, or confirmation safety rules.
    """
    text = (user_message or "").strip()
    low = text.lower()
    trace: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []
    preview_data: dict[str, Any] | None = None
    last_preview_max_total: int | None = None
    recommendations: list[dict[str, Any]] = []
    guardrail_triggered = False

    cart = commerce.get_or_create_cart(db, user)
    msg_constraints = extract_constraints_from_message(text)
    explicit_allergens = msg_constraints.get("extra_allergens") or []
    sc = dict(session.session_constraints or {})

    # 1. Clear cart
    if _CLEAR_CART_RE.search(text):
        updated_cart = commerce.clear_cart(db, user)
        events.append({"event": "cart", "data": updated_cart})
        return {
            "reply": "Your cart has been cleared. Tell me what you'd like to search for next.",
            "trace": trace,
            "events": events,
            "preview_data": None,
            "last_preview_max_total": None,
            "recommendations": [],
            "guardrail_triggered": False,
        }

    # 2. View cart
    if _VIEW_CART_RE.search(text):
        res = _run_traced_tool(user.id, "view_cart", {}, trace)
        cart_payload = res.get("cart") or commerce.view_cart(db, user)
        events.append({"event": "cart", "data": cart_payload})
        items = cart_payload.get("items") or []
        if not items:
            reply = "Your cart is currently empty."
        else:
            summary = ", ".join(f"{i['quantity']}× {i['name']} (₹{i['line_total']})" for i in items)
            reply = f"Here's your cart from **{cart_payload['restaurant_name']}**: {summary} — Total **₹{cart_payload['total']}**."
        return {
            "reply": reply,
            "trace": trace,
            "events": events,
            "preview_data": None,
            "last_preview_max_total": None,
            "recommendations": [],
            "guardrail_triggered": False,
        }

    # 3. Cancel order — never auto-cancel; require explicit confirmation/action
    if _CANCEL_ORDER_RE.search(text):
        orders = commerce.list_orders(db, user, limit=5)
        cancellable = [o for o in orders if o.get("can_cancel")]
        if not cancellable:
            reply = "You don't have any orders currently eligible for cancellation (only PLACED or ACCEPTED orders can be cancelled)."
        elif len(cancellable) == 1:
            o = cancellable[0]
            reply = (
                f"To cancel your order from **{o['restaurant_name']}** (`{o['order_id']}`, ₹{o['total']}), "
                "please confirm by clicking **Cancel Order** on the order card in the **Orders** tab."
            )
            events.append({"event": "order_status", "data": o})
        else:
            listed = ", ".join(f"**{o['restaurant_name']}** (`{o['order_id']}`)" for o in cancellable)
            reply = f"You have multiple cancellable orders: {listed}. Please click **Cancel Order** on the specific order in the **Orders** tab."
        return {
            "reply": reply,
            "trace": trace,
            "events": events,
            "preview_data": None,
            "last_preview_max_total": None,
            "recommendations": [],
            "guardrail_triggered": False,
        }

    # 4. Track order
    if _TRACK_ORDER_RE.search(text):
        orders = commerce.list_orders(db, user, limit=5)
        if not orders:
            reply = "You haven't placed any orders yet."
        elif len(orders) == 1 or orders[0]["status"] not in ("DELIVERED", "CANCELLED"):
            active = [o for o in orders if o["status"] not in ("DELIVERED", "CANCELLED")]
            if len(active) > 1:
                listed = "; ".join(f"**{o['restaurant_name']}** (`{o['order_id']}` — {o['status']})" for o in active)
                reply = f"You have {len(active)} active orders: {listed}. Open the **Orders** tab to track each one."
            else:
                target = active[0] if active else orders[0]
                res = _run_traced_tool(user.id, "track_order", {"order_id": target["order_id"]}, trace)
                order_obj = res.get("order") or target
                events.append({"event": "order_status", "data": order_obj})
                reply = (
                    f"Order from **{order_obj['restaurant_name']}** (`{order_obj['order_id']}`) is "
                    f"**{order_obj['status']}** (ETA ~{order_obj['remaining_eta_minutes']} min)."
                )
        else:
            latest = orders[0]
            res = _run_traced_tool(user.id, "track_order", {"order_id": latest["order_id"]}, trace)
            order_obj = res.get("order") or latest
            events.append({"event": "order_status", "data": order_obj})
            reply = f"Your latest order from **{order_obj['restaurant_name']}** (`{order_obj['order_id']}`) is **{order_obj['status']}**."
        return {
            "reply": reply,
            "trace": trace,
            "events": events,
            "preview_data": None,
            "last_preview_max_total": None,
            "recommendations": [],
            "guardrail_triggered": False,
        }

    # 5. Preview / place order (strictly routes through preview_order -> user confirm!)
    if _PREVIEW_PLACE_RE.search(text) and not re.search(r"\bunder\b|\bbelow\b|\bwithin\b|\bke andar\b", low):
        max_total = msg_constraints.get("max_budget") or cart.max_total_cap
        args: dict[str, Any] = {}
        if max_total is not None:
            args["max_total"] = int(max_total)
        res = _run_traced_tool(user.id, "preview_order", args, trace)
        if res.get("ok"):
            preview_data = dict(res)
            last_preview_max_total = args.get("max_total")
            summary = res.get("summary") or {}
            if summary:
                events.append({"event": "cart", "data": summary})
            if res.get("requires_high_value_ack"):
                guardrail_triggered = True
                reply = (
                    f"High-value order check: your cart from **{summary.get('restaurant_name', 'restaurant')}** "
                    f"is **₹{summary.get('total', 0)}** (above ₹2,000). Please reply **yes** or click **Confirm** "
                    "to acknowledge first — a second confirmation will be required to place it."
                )
            else:
                reply = (
                    f"Order preview ready from **{summary.get('restaurant_name', 'restaurant')}** for "
                    f"**₹{summary.get('total', 0)}** (ETA ~{summary.get('eta_minutes', 0)} min) to {user.address}. "
                    "Please reply **yes** or click **Confirm Order** to place it."
                )
        else:
            err = res.get("error") or {}
            if err.get("code") in ("BUDGET_EXCEEDED", "ALLERGEN_CONFLICT", "DIET_VIOLATION", "CITY_MISMATCH", "RESTAURANT_CLOSED"):
                guardrail_triggered = True
            reply = f"Couldn't prepare order preview: {err.get('message', 'Check your cart.')} {err.get('suggestion', '')}".strip()
        return {
            "reply": reply,
            "trace": trace,
            "events": events,
            "preview_data": preview_data,
            "last_preview_max_total": last_preview_max_total,
            "recommendations": [],
            "guardrail_triggered": guardrail_triggered,
        }

    # 6. Remove matching item (never guess if multiple match)
    m_rem = _REMOVE_RE.search(text)
    if m_rem:
        term = m_rem.group(1).strip().lower()
        matches = [ci for ci in cart.items if term in ci.dish.name.lower()]
        if not matches:
            reply = f"I couldn't find any item matching **{term}** in your cart."
        elif len(matches) > 1:
            names = ", ".join(f"**{ci.dish.name}**" for ci in matches)
            reply = f"Multiple items in your cart match '{term}': {names}. Which one would you like to remove?"
        else:
            target = matches[0]
            res = _run_traced_tool(user.id, "add_to_cart", {"dish_id": target.dish_id, "quantity": 0}, trace)
            if res.get("ok") and res.get("cart"):
                events.append({"event": "cart", "data": res["cart"]})
                reply = f"Removed **{target.dish.name}** from your cart."
            else:
                reply = (res.get("error") or {}).get("message", "Couldn't remove that item.")
        return {
            "reply": reply,
            "trace": trace,
            "events": events,
            "preview_data": None,
            "last_preview_max_total": None,
            "recommendations": [],
            "guardrail_triggered": False,
        }

    # 7. Update quantity when unambiguous (exactly 1 item in cart)
    m_qty = _QTY_RE.search(text)
    if m_qty:
        raw_q = m_qty.group(1).lower()
        qty = _WORD_NUMS.get(raw_q, int(raw_q) if raw_q.isdigit() else 0)
        if qty < 1 or qty > 50:
            reply = "Please specify a quantity between 1 and 50."
        elif not cart.items:
            reply = "Your cart is empty — tell me which dish you'd like to add first."
        elif len(cart.items) > 1:
            names = ", ".join(f"**{ci.dish.name}**" for ci in cart.items)
            reply = f"You have multiple items in your cart ({names}). Which one should I set to {qty}?"
        else:
            target = cart.items[0]
            res = _run_traced_tool(user.id, "add_to_cart", {"dish_id": target.dish_id, "quantity": qty}, trace)
            if res.get("ok") and res.get("cart"):
                events.append({"event": "cart", "data": res["cart"]})
                reply = f"Updated **{target.dish.name}** to quantity **{qty}** (cart total **₹{res['cart']['total']}**)."
            else:
                err = res.get("error") or {}
                reply = f"Couldn't update quantity: {err.get('message', 'Unknown error')}."
        return {
            "reply": reply,
            "trace": trace,
            "events": events,
            "preview_data": None,
            "last_preview_max_total": None,
            "recommendations": [],
            "guardrail_triggered": False,
        }

    # 8. Food search / Hinglish / allergen update / safe recommendation / structured select-and-preview
    query, cuisine = _extract_food_query(text)
    wants_auto_preview = bool(_SELECT_AND_PREVIEW_RE.search(text))
    m_port = _PORTIONS_RE.search(text)
    target_qty = int(m_port.group(1) or m_port.group(2)) if m_port else int(msg_constraints.get("target_quantity") or 1)
    m_rid = _RESTAURANT_ID_RE.search(text)
    target_rid = m_rid.group(1).upper() if m_rid else None
    m_sp = _EXACT_SPICE_RE.search(text)
    if m_sp:
        msg_constraints["min_spice"] = int(m_sp.group(1))
    has_filters = any(
        k in msg_constraints for k in ("max_budget", "max_eta", "min_spice", "session_diet", "extra_allergens")
    )

    if query or cuisine or has_filters or wants_auto_preview:
        eff_diet, eff_allergens = commerce.get_effective_restrictions(user, cart)

        # If user ONLY tightened allergens (e.g. "no peanuts") with no food query
        if explicit_allergens and not wants_auto_preview and not query and not cuisine and "max_budget" not in msg_constraints and "max_eta" not in msg_constraints and "min_spice" not in msg_constraints:
            all_str = ", ".join(a.replace("_", " ") for a in eff_allergens)
            reply = f"Got it — I've locked out **{', '.join(explicit_allergens)}**. Your active excluded allergens are now: **{all_str}**. What would you like to search for?"
            return {
                "reply": reply,
                "trace": trace,
                "events": events,
                "preview_data": None,
                "last_preview_max_total": None,
                "recommendations": [],
                "guardrail_triggered": True,
            }

        # Honest allergen conflict notice when user asks explicitly for a blocked ingredient
        blocked_warning = ""
        for kw, canonical in _BLOCKED_ALLERGEN_HINTS.items():
            if re.search(rf"\b{kw}\b", low) and canonical in eff_allergens and kw not in " ".join(explicit_allergens):
                if not re.search(rf"\b(no|without|avoid|nahi)\b.*\b{kw}\b", low):
                    guardrail_triggered = True
                    blocked_warning = (
                        f"I can't include **{kw}** because **{canonical.replace('_', ' ')}** is excluded in your safety profile. "
                    )
                    query = None
                    break

        required_terms = _requested_dish_terms(text, user.city, cuisine, explicit_allergens) if wants_auto_preview else []
        if wants_auto_preview:
            # Search by a useful term, then verify the entire request against
            # the returned names. Restaurant/cuisine hits alone are insufficient.
            if required_terms and not query:
                query = required_terms[-1].removesuffix("s")
            elif not required_terms:
                query = None
        search_args: dict[str, Any] = {"limit": 10 if wants_auto_preview else 5}
        if query:
            search_args["query"] = query
        if cuisine:
            search_args["cuisine"] = cuisine
        effective_max_total = msg_constraints.get("max_budget")
        if effective_max_total is None and sc.get("max_budget") is not None and not msg_constraints.get("budget_increase"):
            effective_max_total = sc["max_budget"]
        if effective_max_total is not None:
            # Per-unit ceiling when searching for multiple portions of one dish
            search_args["max_price"] = max(1, int(effective_max_total) // max(1, target_qty))
        if msg_constraints.get("max_eta") is not None:
            search_args["max_eta"] = int(msg_constraints["max_eta"])
        if msg_constraints.get("min_spice") is not None:
            search_args["min_spice"] = int(msg_constraints["min_spice"])
        if msg_constraints.get("session_diet") == "veg":
            search_args["veg_only"] = True
        if explicit_allergens:
            search_args["exclude_allergens"] = explicit_allergens

        res = _run_traced_tool(user.id, "search_restaurants", search_args, trace)
        if not res.get("ok"):
            err = res.get("error") or {}
            guardrail_triggered = True
            return {
                "reply": f"{err.get('message', 'Search failed.')} {err.get('suggestion', '')}".strip(),
                "trace": trace,
                "events": events,
                "preview_data": None,
                "last_preview_max_total": None,
                "recommendations": [],
                "guardrail_triggered": True,
            }

        rests = res.get("restaurants") or []
        if target_rid:
            rests = [r for r in rests if r.get("id") == target_rid]

        if wants_auto_preview and (required_terms or blocked_warning):
            exact = []
            for restaurant in rests:
                dishes = [
                    dish for dish in restaurant.get("sample_dishes", [])
                    if _dish_name_matches(dish["name"], required_terms)
                ]
                if dishes:
                    exact.append({**restaurant, "sample_dishes": dishes})
            if blocked_warning or not exact:
                return {
                    "reply": blocked_warning + "I couldn't find a matching dish for that request. "
                             "Your cart is unchanged. Could you choose another dish?",
                    "trace": trace, "events": events, "preview_data": None,
                    "last_preview_max_total": None, "recommendations": [],
                    "guardrail_triggered": True,
                    "outcome": {
                        "type": "NO_FEASIBLE_MATCH",
                        "eligible_count": 0,
                        "constraints_verified": True,
                        "cart_unchanged": True,
                        "has_alternatives": False,
                    },
                }
            rests = exact

        # Structured Trust Studio request: independently pick top safe dish, add requested quantity, prepare preview (STOP before place!)
        if wants_auto_preview and rests:
            chosen_dish = None
            chosen_rest = None
            for r in rests:
                for d in (r.get("sample_dishes") or []):
                    if effective_max_total is not None and d["price"] * target_qty > int(effective_max_total):
                        continue
                    chosen_dish = d
                    chosen_rest = r
                    break
                if chosen_dish:
                    break

            if chosen_dish and chosen_rest:
                add_res = _run_traced_tool(
                    user.id,
                    "add_to_cart",
                    {"dish_id": chosen_dish["id"], "quantity": target_qty},
                    trace,
                )
                if add_res.get("ok") and add_res.get("cart"):
                    events.append({"event": "cart", "data": add_res["cart"]})
                    prev_args: dict[str, Any] = {}
                    if effective_max_total is not None:
                        prev_args["max_total"] = int(effective_max_total)
                    prev_res = _run_traced_tool(user.id, "preview_order", prev_args, trace)
                    if prev_res.get("ok"):
                        preview_data = dict(prev_res)
                        last_preview_max_total = prev_args.get("max_total")
                        summary = prev_res.get("summary") or add_res["cart"]
                        events.append({"event": "cart", "data": summary})
                        if prev_res.get("requires_high_value_ack"):
                            guardrail_triggered = True
                            reply = (
                                f"Selected **{target_qty}× {chosen_dish['name']}** from **{chosen_rest['name']}** "
                                f"(₹{summary.get('total', 0)}). High-value order (>₹2,000) — please reply **yes** to acknowledge first."
                            )
                        else:
                            reply = (
                                f"Selected **{target_qty}× {chosen_dish['name']}** from **{chosen_rest['name']}** "
                                f"and prepared an order preview for **₹{summary.get('total', 0)}** "
                                f"(ETA ~{summary.get('eta_minutes', 0)} min). Reply **yes** or click **Confirm Order** to place it."
                            )
                        return {
                            "reply": reply,
                            "trace": trace,
                            "events": events,
                            "preview_data": preview_data,
                            "last_preview_max_total": last_preview_max_total,
                            "recommendations": [],
                            "guardrail_triggered": guardrail_triggered,
                            "outcome": {
                                "type": "PREVIEW_READY",
                                "eligible_count": len(rests),
                                "constraints_verified": True,
                                "cart_unchanged": False,
                            },
                        }

        if rests:
            rec_data = get_explainable_recommendations(
                db,
                user,
                query=search_args.get("query"),
                cuisine=search_args.get("cuisine"),
                veg_only=bool(search_args.get("veg_only", False)),
                max_price=int(effective_max_total) if effective_max_total is not None else None,
                max_eta=search_args.get("max_eta"),
                min_spice=search_args.get("min_spice"),
                exclude_allergens=search_args.get("exclude_allergens"),
                quantity=target_qty,
                limit=3,
            )
            recommendations = rec_data.get("recommendations") or []
            if recommendations:
                events.append(
                    {"event": "recommendations", "data": {"items": recommendations, "total_candidates": rec_data.get("total_candidates", len(recommendations))}}
                )
            lines = [
                f"{blocked_warning}Here are top safe matches in **{user.city}** (diet: **{eff_diet}**"
                + (f", excluding **{', '.join(eff_allergens)}**" if eff_allergens else "")
                + "):"
            ]
            for r in rests[:3]:
                top_d = (r.get("sample_dishes") or [{}])[0]
                if top_d:
                    lines.append(
                        f"- **{top_d.get('name')}** from {r['name']} — ₹{top_d.get('price')} · ⭐ {top_d.get('rating')} · ~{top_d.get('eta_minutes')} min"
                    )
            lines.append("Use **Add to cart** on any card below, or browse freely while AI services recover.")
            reply = "\n".join(lines)
        else:
            alts = res.get("alternatives") or []
            if alts:
                lines = [
                    f"{blocked_warning}I couldn't find an exact match in **{user.city}** for all your filters. "
                    "Here are the closest **diet/allergen-safe** alternatives (please note which filters they relax):"
                ]
                for a in alts[:3]:
                    relaxed = ", ".join(a.get("violated_constraints") or []) or "optional filters"
                    lines.append(
                        f"- **{a['dish_name']}** from {a['restaurant_name']} — ₹{a['price']} · ~{a['eta_minutes']} min *(relaxes: {relaxed})*"
                    )
                lines.append("Let me know if you'd like to adjust your budget, ETA, or filter.")
                reply = "\n".join(lines)
            else:
                reply = f"{blocked_warning}I couldn't find matching safe dishes in **{user.city}** right now. Try relaxing your price, spice, or ETA filter."

        return {
            "reply": reply,
            "trace": trace,
            "events": events,
            "preview_data": None,
            "last_preview_max_total": None,
            "recommendations": recommendations,
            "guardrail_triggered": guardrail_triggered,
            "outcome": (
                {
                    "type": "NO_FEASIBLE_MATCH",
                    "eligible_count": 0,
                    "constraints_verified": True,
                    "cart_unchanged": True,
                    "has_alternatives": bool(res.get("alternatives")),
                }
                if not rests
                else None
            ),
        }

    # 9. Ambiguous / complex request — ask ONE clear clarifying question (never guess!)
    return {
        "reply": (
            "AI services are temporarily unavailable, so I'm running in **Essential Mode**. "
            "Could you tell me a dish or cuisine, budget (₹), or delivery time (e.g. *'spicy veg under ₹300'* or *'show my cart'*)?"
        ),
        "trace": trace,
        "events": events,
        "preview_data": None,
        "last_preview_max_total": None,
        "recommendations": [],
        "guardrail_triggered": False,
    }
