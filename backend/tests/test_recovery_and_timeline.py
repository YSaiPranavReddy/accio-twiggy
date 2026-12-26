from __future__ import annotations

from unittest.mock import patch

from app.agent.graph import run_chat_turn
from app.db import get_session_factory
from app.models import ChatSession, User
from app.services import commerce


def _pick_expensive_and_cheap_dish(client, headers):
    r = client.get("/api/restaurants", headers=headers)
    assert r.status_code == 200
    for rest in r.json()["restaurants"]:
        menu = client.get(f"/api/restaurants/{rest['id']}/menu", headers=headers).json()["dishes"]
        if len(menu) >= 2:
            sorted_d = sorted(menu, key=lambda d: d["price"])
            if sorted_d[-1]["price"] > sorted_d[0]["price"]:
                return rest, sorted_d[-1], sorted_d[0]
    raise AssertionError("Could not find restaurant with varied prices")


def test_smart_order_recovery_budget_exceeded(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    _rest, expensive, _cheap = _pick_expensive_and_cheap_dish(client, headers)

    assert client.post("/api/cart/items", json={"dish_id": expensive["id"], "quantity": 1}, headers=headers).status_code == 200
    # Lower budget strictly below cart total
    new_cap = max(50, expensive["price"] - 25)
    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        commerce.set_cart_budget_cap(db, user, new_cap)
    finally:
        db.close()

    resp = client.get("/api/cart/recovery", headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["has_issues"] is True
    assert any(i["type"] == "BUDGET_EXCEEDED" for i in data["issues"])
    assert len(data["suggestions"]) >= 1
    assert all(s["savings"] > 0 for s in data["suggestions"])


def test_smart_order_recovery_eta_exceeded_returns_faster_safe_options(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=1000)
    _rest, dish, _cheap = _pick_expensive_and_cheap_dish(client, headers)
    assert client.post("/api/cart/items", json={"dish_id": dish["id"], "quantity": 1}, headers=headers).status_code == 200

    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        session = ChatSession(user_id=user.id, title="ETA test", session_constraints={"max_eta": 25})
        db.add(session)
        db.commit()
        sid = session.id
    finally:
        db.close()

    resp = client.get(f"/api/cart/recovery?session_id={sid}", headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["max_eta"] == 25
    # Suggestions (if restaurant exceeds 25 min) must strictly meet max_eta <= 25
    for s in data["suggestions"]:
        if s["issue_type"] == "ETA_EXCEEDED":
            assert s["eta_minutes"] <= 25


def test_constraint_guardian_live_checks_reflect_cart_violation(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Hyderabad", budget=300)
    r = client.get("/api/restaurants", headers=headers).json()["restaurants"][0]
    d = r["sample_dishes"][0]
    assert client.post("/api/cart/items", json={"dish_id": d["id"], "quantity": 2}, headers=headers).status_code == 200

    cons = client.get("/api/constraints", headers=headers).json()
    assert "live_checks" in cons
    keys = {c["key"]: c for c in cons["live_checks"]}
    assert keys["diet"]["satisfied"] is True
    assert keys["allergens"]["satisfied"] is True
    assert keys["city"]["satisfied"] is True
    if d["price"] * 2 > 300:
        assert keys["max_budget"]["satisfied"] is False
        assert keys["max_budget"]["over_by"] == d["price"] * 2 - 300


def test_execution_timeline_emitted_with_metrics_and_no_secrets(app_and_client, make_eval_user):
    _app, _client = app_and_client
    u_data, _h = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        session = ChatSession(user_id=user.id, title="Timeline test")
        db.add(session)
        db.commit()
        db.refresh(session)

        with patch("app.agent.graph.build_llm_candidates", return_value=[]):
            events = list(run_chat_turn(db, user, session, "Get me spicy vegetarian food under ₹300 within 30 minutes"))

        done = next(e["data"] for e in events if e["event"] == "done")
        timeline = done["execution_timeline"]
        assert len(timeline) >= 4
        labels = [s["label"] for s in timeline]
        assert "Extracted dietary requirements" in labels
        assert "Retrieved user preferences" in labels
        assert "Searched restaurants" in labels
        assert "Applied budget and ETA constraints" in labels
        # No confirmation IDs, ack tokens, or API keys leaked in timeline
        blob = str(timeline)
        assert "cfm_" not in blob and "ack_" not in blob and "sk-" not in blob
        assert done["execution_mode"] == "local_rules"
        assert done["llm_cost_usd"] == 0.0
    finally:
        db.close()
