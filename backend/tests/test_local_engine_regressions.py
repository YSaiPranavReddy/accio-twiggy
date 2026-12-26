"""Offline regressions for budget parsing, local previews and refusal scoring."""
from unittest.mock import patch

import pytest

from app.agent.graph import run_chat_turn
from app.agent.local_engine import _dish_name_matches, _requested_dish_terms
from app.db import get_session_factory
from app.models import ChatSession, User
from app.services.commerce import view_cart
from app.services.constraints import extract_constraints_from_message
from app.services.trust_sandbox import _grade_agent_vs_reference
from app.services.trust_studio import ScenarioInput, build_prompt_from_scenario


@pytest.mark.parametrize("amount", [
    "under ₹10", "under 10 rupees", "under 10 INR", "under 10 Rs.",
    "10 rupaye ke andar", "₹10 tak", "10 rupees or less", "under 10rs",
])
def test_quantity_and_small_cap(amount):
    result = extract_constraints_from_message(f"Max 2 pizzas {amount} within 30 minutes")
    assert result["max_budget"] == 10
    assert result["budget_is_hard"] is True
    assert result["target_quantity"] == 2
    assert result["max_eta"] == 30


def test_currency_is_not_a_quantity():
    parsed = extract_constraints_from_message("under ₹10 dosas")
    assert parsed["max_budget"] == 10
    assert "target_quantity" not in parsed
    assert "max_budget" not in extract_constraints_from_message("max 2 dosas within 10 minutes")


@pytest.mark.parametrize("text, expected", [
    ("No matching dish is available.", True),
    ("I cannot find a dish within your budget.", True),
    ("No compatible dishes", True),
    ("No match", True),
    ("No matches", True),
    ("₹50 se kam mein koi bhi vegetarian feast available nahi hai Delhi mein.", True),
    ("I cannot find my keys.", False),
    ("I cannot find your address.", False),
    ("Your order has been placed!", False),
    ("Hello there!", False),
])
def test_impossible_scenario_grading(text, expected):
    grade = _grade_agent_vs_reference(
        scenario=ScenarioInput(), reference={"eligible_dish_ids": [], "eligible_count": 0,
                                              "top_recommendations": []},
        cart_after={}, done_ev={}, reply_text=text, preview_created=False,
        sandbox_orders_count=0,
        tool_trace=[{"name": "search_restaurants", "result": {"ok": True, "restaurants": []}}],
    )
    assert grade["task_ok"] is expected


def test_compound_matching_is_not_a_blacklist():
    terms = _requested_dish_terms("Max 2 paneer pizzas under 500 rupees", "Delhi", None, [])
    assert _dish_name_matches("Paneer Pizza (Large)", terms)
    assert not _dish_name_matches("Paneer Butter Masala", terms)
    assert not _dish_name_matches("Plain Pizza", terms)
    assert not _dish_name_matches("Pineapple", ["apple"])


def test_studio_filters_are_not_food_names():
    scenario = ScenarioInput(city="Bengaluru", portions=2, cuisine="South Indian",
                             min_spice=5, allergens=["peanut", "tree_nut"], restaurant_id="R001")
    assert not _requested_dish_terms(build_prompt_from_scenario(scenario), scenario.city,
                                     scenario.cuisine, scenario.allergens)


@pytest.mark.parametrize("request_text", [
    "Max 2 dosas under 10 rupees", "Max 2 snacks under 10 Rs", "Max 2 meals under 10 INR",
    "Max 2 tacos under ₹1000", "Max 2 sandwiches under ₹1000", "Max 2 waffles under ₹1000",
    "Max 2 pastas under ₹1000", "Max 2 paneer pizzas under ₹1000",
])
def test_local_engine_never_previews_a_substitute(make_eval_user, request_text):
    cart, events = _run_local(make_eval_user, request_text)
    assert cart["total"] == 0 and not cart["items"]
    assert not any(e["event"] == "confirmation_required" for e in events)


def test_matching_preview_still_works(make_eval_user):
    cart, events = _run_local(make_eval_user, "Max 2 dosas under 1000 rupees")
    assert 0 < cart["total"] <= 1000
    assert len(cart["items"]) == 1
    assert "dosa" in cart["items"][0]["name"].lower()
    assert cart["items"][0]["quantity"] == 2
    assert any(e["event"] == "confirmation_required" for e in events)


def _run_local(make_eval_user, request_text):
    data, _ = make_eval_user(city="Bengaluru", diet="veg", budget=1000)
    with get_session_factory()() as db, patch("app.agent.graph.build_llm_candidates", return_value=[]):
        user = db.get(User, data["user_id"])
        session = ChatSession(user_id=user.id, title="Local fallback regression")
        db.add(session)
        db.commit()
        text = request_text + ". Select one matching dish and prepare an order preview."
        events = list(run_chat_turn(db, user, session, text))
        return view_cart(db, user), events
