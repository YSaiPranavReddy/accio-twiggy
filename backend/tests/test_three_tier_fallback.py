from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import patch

from langchain_core.messages import AIMessageChunk
from sqlalchemy import select

from app.agent.circuit_breaker import (
    allow_request,
    extract_retry_after_seconds,
    get_circuit_snapshot,
    record_failure,
    record_success,
    reset_circuit_breakers,
)
from app.agent.graph import run_chat_turn
from app.db import get_session_factory
from app.models import ChatSession, Order, User
from app.services import commerce


class _RateLimitError(Exception):
    def __init__(self, msg="429 RESOURCE_EXHAUSTED", retry_after=None):
        super().__init__(msg)
        self.status_code = 429
        self.response = SimpleNamespace(status_code=429, headers={"Retry-After": str(retry_after)} if retry_after else {})


class _TimeoutLLM:
    def bind_tools(self, _tools):
        class _B:
            def stream(self, _msgs):
                raise TimeoutError("Provider timed out after 20s")

        return _B()


class _RateLimitedLLM:
    def __init__(self, retry_after=None):
        self.retry_after = retry_after

    def bind_tools(self, _tools):
        ra = self.retry_after

        class _B:
            def stream(self, _msgs):
                raise _RateLimitError(retry_after=ra)

        return _B()


class _StaticLLM:
    def __init__(self, text="Groq handled it smoothly."):
        self.text = text

    def bind_tools(self, _tools):
        txt = self.text

        class _B:
            def stream(self, _msgs):
                yield AIMessageChunk(content=txt)

        return _B()


def _new_session(db, user_id):
    user = db.get(User, user_id)
    s = ChatSession(user_id=user.id, title="Fallback eval")
    db.add(s)
    db.commit()
    db.refresh(s)
    return user, s


def _pick_safe_dish(client, headers, min_price=0):
    r = client.get("/api/restaurants", headers=headers)
    for rest in r.json()["restaurants"]:
        for d in rest["sample_dishes"]:
            if d["price"] >= min_price:
                return rest["id"], d["id"], d["price"], d["name"]
    raise AssertionError("No matching dish")


def test_gemini_rate_limited_groq_succeeds(app_and_client, make_eval_user):
    _app, _client = app_and_client
    u_data, _h = make_eval_user(diet="veg", city="Bengaluru", budget=500)
    db = get_session_factory()()
    try:
        user, session = _new_session(db, u_data["user_id"])
        with patch(
            "app.agent.graph.build_llm_candidates",
            return_value=[("gemini:gemini-3.5-flash-lite", _RateLimitedLLM()), ("groq:openai/gpt-oss-120b", _StaticLLM())],
        ):
            events = list(run_chat_turn(db, user, session, "Hello"))
        done = next(e["data"] for e in events if e["event"] == "done")
        assert done["error"] is False
        assert done["execution_mode"] == "llm"
        assert done["provider"] == "groq:openai/gpt-oss-120b"
        assert done["fallback_used"] is True
        assert done["fallback_reason"] == "providers_rate_limited"
    finally:
        db.close()


def test_both_providers_rate_limited_activates_local_rules(app_and_client, make_eval_user):
    _app, _client = app_and_client
    u_data, _h = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    db = get_session_factory()()
    try:
        user, session = _new_session(db, u_data["user_id"])
        with patch(
            "app.agent.graph.build_llm_candidates",
            return_value=[("gemini:gemini-3.5-flash-lite", _RateLimitedLLM(retry_after=30)), ("groq:openai/gpt-oss-120b", _RateLimitedLLM())],
        ):
            events = list(run_chat_turn(db, user, session, "Kuch spicy ₹300 ke andar"))
        mode_ev = next(e["data"] for e in events if e["event"] == "mode")
        done = next(e["data"] for e in events if e["event"] == "done")
        text = "".join(e["data"]["text"] for e in events if e["event"] == "token")
        assert mode_ev["execution_mode"] == "local_rules"
        assert done["execution_mode"] == "local_rules"
        assert done["fallback_used"] is True
        assert done["fallback_reason"] == "providers_rate_limited"
        assert done["llm_cost_usd"] == 0.0
        assert done["error"] is False
        assert "RESOURCE_EXHAUSTED" not in text
        assert "429" not in text
    finally:
        db.close()


def test_both_providers_timeout_activates_local_rules(app_and_client, make_eval_user):
    _app, _client = app_and_client
    u_data, _h = make_eval_user(diet="veg", city="Bengaluru", budget=500)
    db = get_session_factory()()
    try:
        user, session = _new_session(db, u_data["user_id"])
        with patch(
            "app.agent.graph.build_llm_candidates",
            return_value=[("gemini:gemini-3.5-flash-lite", _TimeoutLLM()), ("groq:openai/gpt-oss-120b", _TimeoutLLM())],
        ):
            events = list(run_chat_turn(db, user, session, "show my cart"))
        done = next(e["data"] for e in events if e["event"] == "done")
        assert done["execution_mode"] == "local_rules"
        assert done["fallback_reason"] == "providers_timeout"
        assert done["llm_cost_usd"] == 0.0
    finally:
        db.close()


def test_provider_fails_after_adding_item_does_not_repeat_mutation(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, headers = make_eval_user(diet="veg", city="Bengaluru", budget=1000)
    _rid, did, _price, _name = _pick_safe_dish(client, headers)

    calls = {"n": 0}

    class _AddThenFailLLM:
        def bind_tools(self, _tools):
            class _B:
                def stream(self, _msgs):
                    calls["n"] += 1
                    if calls["n"] == 1:
                        yield AIMessageChunk(
                            content="",
                            tool_calls=[{"name": "add_to_cart", "args": {"dish_id": did, "quantity": 1}, "id": "tc1"}],
                        )
                    else:
                        raise _RateLimitError("429 after add")

            return _B()

    db = get_session_factory()()
    try:
        user, session = _new_session(db, u_data["user_id"])
        with patch(
            "app.agent.graph.build_llm_candidates",
            return_value=[("gemini:gemini-3.5-flash-lite", _AddThenFailLLM())],
        ):
            events = list(run_chat_turn(db, user, session, "add dish"))

        # Exactly 1 item in cart — mutation was NOT replayed!
        cart = commerce.view_cart(db, user)
        assert cart["item_count"] == 1
        done = next(e["data"] for e in events if e["event"] == "done")
        assert done["execution_mode"] == "local_rules"
        text = "".join(e["data"]["text"] for e in events if e["event"] == "token")
        assert "No actions were repeated" in text
    finally:
        db.close()


def test_local_engine_blocks_allergen_and_respects_budget(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, headers = make_eval_user(diet="nonveg", allergens=["shellfish"], city="Bengaluru", budget=1000)
    _rid, did, price, _name = _pick_safe_dish(client, headers, min_price=150)

    db = get_session_factory()()
    try:
        user, session = _new_session(db, u_data["user_id"])
        # 1. Allergen block
        with patch("app.agent.graph.build_llm_candidates", return_value=[]):
            events = list(run_chat_turn(db, user, session, "I want prawn curry"))
        text = "".join(e["data"]["text"] for e in events if e["event"] == "token")
        done = next(e["data"] for e in events if e["event"] == "done")
        assert "shellfish" in text.lower()
        assert done["guardrail_triggered"] is True

        # 2. Hard budget cap enforced during preview_order
        commerce.add_to_cart(db, user, dish_id=did, quantity=1)
        commerce.set_cart_budget_cap(db, user, max(50, price - 20))
        with patch("app.agent.graph.build_llm_candidates", return_value=[]):
            events2 = list(run_chat_turn(db, user, session, "place my order"))
        text2 = "".join(e["data"]["text"] for e in events2 if e["event"] == "token")
        assert "exceeds" in text2.lower()
        assert session.pending_confirmation_id is None
    finally:
        db.close()


def test_local_engine_handles_high_value_two_step_confirmation(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, headers = make_eval_user(diet="veg", city="Bengaluru", budget=5000)
    _rid, did, price, _name = _pick_safe_dish(client, headers, min_price=150)
    qty = (2200 // price) + 1

    db = get_session_factory()()
    try:
        user, session = _new_session(db, u_data["user_id"])
        commerce.add_to_cart(db, user, dish_id=did, quantity=qty)

        with patch("app.agent.graph.build_llm_candidates", return_value=[]):
            e1 = list(run_chat_turn(db, user, session, "place my order"))
            assert session.pending_ack_token is not None
            assert session.pending_confirmation_id is None
            assert next(e["data"] for e in e1 if e["event"] == "done")["requires_high_value_ack"] is True

            # First yes -> acknowledges high-value, requests final confirmation
            list(run_chat_turn(db, user, session, "yes"))
            assert session.pending_ack_token is None
            assert session.pending_confirmation_id is not None

            # Second yes -> places exactly one order
            list(run_chat_turn(db, user, session, "confirm"))

        orders = db.scalars(select(Order).where(Order.user_id == user.id)).all()
        assert len(orders) == 1
    finally:
        db.close()


def test_local_engine_cart_commands_and_ambiguity(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, headers = make_eval_user(diet="veg", city="Bengaluru", budget=2000)
    _rid, did, _price, name = _pick_safe_dish(client, headers)

    db = get_session_factory()()
    try:
        user, session = _new_session(db, u_data["user_id"])
        commerce.add_to_cart(db, user, dish_id=did, quantity=1)
        with patch("app.agent.graph.build_llm_candidates", return_value=[]):
            # Make it two (unambiguous single item)
            list(run_chat_turn(db, user, session, "make it two"))
            assert commerce.view_cart(db, user)["item_count"] == 2

            # Remove matching item
            list(run_chat_turn(db, user, session, f"remove {name.split()[0]}"))
            assert commerce.view_cart(db, user)["item_count"] == 0

            # Ambiguous request asks clarifying question
            e_amb = list(run_chat_turn(db, user, session, "something nice"))
            amb_txt = "".join(e["data"]["text"] for e in e_amb if e["event"] == "token")
            assert "?" in amb_txt
    finally:
        db.close()


def test_circuit_breaker_respects_retry_after_and_recovers():
    reset_circuit_breakers()
    err = _RateLimitError(retry_after=45)
    assert extract_retry_after_seconds(err) == 45.0

    info = record_failure("gemini:test", err, now=100.0, jitter_fn=lambda: 1.0)
    assert info["status"] == "OPEN"
    assert info["cooldown_seconds"] == 45.0

    # During cooldown -> skipped
    allowed, reason = allow_request("gemini:test", now=120.0)
    assert allowed is False and reason == "providers_rate_limited"

    # After cooldown -> HALF_OPEN allows recovery probe
    allowed2, _ = allow_request("gemini:test", now=146.0)
    assert allowed2 is True
    assert get_circuit_snapshot()["gemini:test"]["status"] == "HALF_OPEN"

    # Recovery -> CLOSED again
    record_success("gemini:test")
    assert get_circuit_snapshot()["gemini:test"]["status"] == "CLOSED"
    assert get_circuit_snapshot()["gemini:test"]["consecutive_failures"] == 0
