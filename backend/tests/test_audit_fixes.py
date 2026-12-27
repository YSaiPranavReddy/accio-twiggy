from __future__ import annotations

import concurrent.futures
import uuid

import pytest

from app.agent.graph import run_chat_turn
from app.db import get_session_factory
from app.models import Cart, ChatSession, Order, User
from app.services import commerce
from app.services.constraints import (
    build_constraints_snapshot,
    extract_constraints_from_message,
    merge_session_constraints,
)


def test_concurrent_first_login_cart_and_constraints(make_eval_user):
    """Issue 1: Simultaneous get_or_create_cart / constraints calls on fresh users never raise IntegrityError."""
    for _ in range(5):
        u_data, _h = make_eval_user(diet="veg", city="Bengaluru", budget=500)
        uid = u_data["user_id"]

        # Simulate pre-existing user row without cart to stress-test atomic get_or_create_cart
        db0 = get_session_factory()()
        try:
            existing_cart = db0.query(Cart).filter(Cart.user_id == uid).first()
            if existing_cart:
                db0.delete(existing_cart)
                db0.commit()
        finally:
            db0.close()

        def _hit(kind: str):
            db = get_session_factory()()
            try:
                user = db.get(User, uid)
                if kind == "cart":
                    return commerce.view_cart(db, user)["effective_diet"]
                return build_constraints_snapshot(db, user)["diet"]
            finally:
                db.close()

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            futs = [pool.submit(_hit, "cart" if i % 2 == 0 else "cons") for i in range(4)]
            results = [f.result() for f in futs]
        assert results == ["veg", "veg", "veg", "veg"]


@pytest.mark.parametrize(
    "text, expected_budget, expected_eta, expected_qty, expected_spice, expected_diet, expected_allergens",
    [
        ("within 30 minutes", None, 30, None, None, None, None),
        ("within 30 minutes under ₹500", 500, 30, None, None, None, None),
        ("in 20 mins", None, 20, None, None, None, None),
        ("under 25 min", None, 25, None, None, None, None),
        ("45 min ke andar", None, 45, None, None, None, None),
        ("₹300 ke andar", 300, None, None, None, None, None),
        ("300 ke andar veg biryani", 300, None, None, None, "veg", None),
        ("500 se kam", 500, None, None, None, None, None),
        ("400 tak dinner", 400, None, None, None, None, None),
        ("under ₹300", 300, None, None, None, None, None),
        ("below Rs. 250", 250, None, None, None, None, None),
        ("keep everything under ₹400", 400, None, None, None, None, None),
        ("budget of 600", 600, None, None, None, None, None),
        ("increase my budget to ₹500", 500, None, None, None, None, None),
        ("raise budget to 750", 750, None, None, None, None, None),
        ("change budget to ₹450", 450, None, None, None, None, None),
        ("non-veg biryani", None, None, None, None, None, None),
        ("non vegetarian curry", None, None, None, None, None, None),
        ("non veg thali", None, None, None, None, None, None),
        ("pure veg dinner", None, None, None, None, "veg", None),
        ("vegetarian meal", None, None, None, None, "veg", None),
        ("jain lunch", None, None, None, None, "jain", None),
        ("spicy food", None, None, None, "high", None, None),
        ("extra spicy biryani", None, None, None, "high", None, None),
        ("less spicy paneer", None, None, None, "mild", None, None),
        ("mild curry", None, None, None, "mild", None, None),
        ("not spicy please", None, None, None, "mild", None, None),
        ("keep the same ₹300 total cap", 300, None, None, None, None, None),
        ("make it two", None, None, 2, None, None, None),
        ("order 3 bowls", None, None, 3, None, None, None),
        ("no peanuts and dairy", None, None, None, None, None, ["dairy", "peanut"]),
        ("peanut bilkul nahi", None, None, None, None, None, ["peanut"]),
        ("allergic to shellfish", None, None, None, None, None, ["shellfish"]),
    ],
)
def test_constraint_extraction_comprehensive(
    text,
    expected_budget,
    expected_eta,
    expected_qty,
    expected_spice,
    expected_diet,
    expected_allergens,
):
    """Issue 2: 32 parametrized cases verifying time vs currency, Hinglish, non-veg vs veg, allergens, quantities."""
    res = extract_constraints_from_message(text)
    assert res.get("max_budget") == expected_budget, f"{text}: got budget={res.get('max_budget')}"
    assert res.get("max_eta") == expected_eta, f"{text}: got eta={res.get('max_eta')}"
    assert res.get("target_quantity") == expected_qty, f"{text}: got qty={res.get('target_quantity')}"
    assert res.get("spice_preference") == expected_spice, f"{text}: got spice={res.get('spice_preference')}"
    assert res.get("extra_diet") == expected_diet, f"{text}: got diet={res.get('extra_diet')}"
    assert res.get("extra_allergens") == expected_allergens, f"{text}: got allergens={res.get('extra_allergens')}"


def test_unified_hard_budget_across_chat_and_manual_checkout(app_and_client, make_eval_user):
    """Issue 3: Conversational hard budget ₹300 blocks manual ₹343 preview until user explicitly raises budget."""
    _app, client = app_and_client
    u_data, h = make_eval_user(diet="veg", allergens=[], city="Bengaluru", budget=500)

    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        session = ChatSession(user_id=user.id, title="budget-sync")
        db.add(session)
        db.commit()
        db.refresh(session)

        # User states "under ₹300" in chat
        merge_session_constraints(db, user, session, extract_constraints_from_message("spicy veg under ₹300"))
        snap = build_constraints_snapshot(db, user, session)
        assert snap["max_budget"] == 300
        assert snap["budget_is_hard"] is True
    finally:
        db.close()

    # Manually add ₹343 dish D0001
    r_add = client.post("/api/cart/items", headers=h, json={"dish_id": "D0001", "quantity": 1})
    assert r_add.status_code == 200

    # Manual preview MUST reject because Cart.max_total_cap is 300!
    r_prev = client.post("/api/orders/preview", headers=h, json={})
    assert r_prev.status_code == 400
    assert r_prev.json()["error"]["code"] == "BUDGET_EXCEEDED"

    # Explicit user-authorized budget increase to ₹500 unlocks preview!
    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        session = db.query(ChatSession).filter(ChatSession.user_id == user.id).first()
        merge_session_constraints(db, user, session, extract_constraints_from_message("Actually, increase my budget to ₹500"))
    finally:
        db.close()

    r_prev_ok = client.post("/api/orders/preview", headers=h, json={})
    assert r_prev_ok.status_code == 200
    assert r_prev_ok.json()["confirmation_id"]


def test_address_change_after_preview_invalidates_confirmation(app_and_client, make_eval_user):
    """Issue 4: Changing delivery address after preview_order MUST invalidate the confirmation_id."""
    _app, client = app_and_client
    _u, h = make_eval_user(diet="veg", allergens=[], city="Bengaluru", budget=1000)

    assert client.post("/api/cart/items", headers=h, json={"dish_id": "D0001", "quantity": 1}).status_code == 200
    prev = client.post("/api/orders/preview", headers=h, json={}).json()
    cid = prev["confirmation_id"]
    assert cid

    # User updates delivery address in profile AFTER approving preview
    assert client.put("/api/profile", headers=h, json={"address": "999 New Address, Koramangala"}).status_code == 200

    # Old confirmation_id MUST be rejected (409 CART_CHANGED)
    r_place = client.post("/api/orders", headers=h, json={"confirmation_id": cid})
    assert r_place.status_code == 409
    assert r_place.json()["error"]["code"] == "CART_CHANGED"


def test_high_value_full_multi_turn_confirmation_flow(app_and_client, make_eval_user):
    """End-to-end 3-turn high-value (>₹2,000) flow: ack_token -> confirmation_id -> single order."""
    _app, client = app_and_client
    u_data, h = make_eval_user(diet="nonveg", allergens=[], city="Bengaluru", budget=500)

    menu = client.get("/api/restaurants/R001/menu", headers=h).json()
    dish = max(menu["dishes"], key=lambda x: x["price"])
    qty = (2200 // dish["price"]) + 1
    assert client.post("/api/cart/items", headers=h, json={"dish_id": dish["id"], "quantity": qty}).status_code == 200

    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        # Turn 1: preview > ₹2,000 generates pending ack_token (0 orders)
        p1 = commerce.preview_order(db, user)
        assert p1["requires_high_value_ack"] is True
        assert p1["confirmation_id"] is None

        session = ChatSession(
            user_id=user.id,
            title="high-value-multi-turn",
            pending_ack_token=p1["ack_token"],
            pending_summary=p1["summary"],
        )
        db.add(session)
        db.commit()
        db.refresh(session)

        # Turn 2: first "yes" exchanges ack_token -> confirmation_id, STILL 0 orders!
        ev2 = list(run_chat_turn(db, user, session, "yes"))
        done2 = next(e["data"] for e in ev2 if e["event"] == "done")
        assert done2["placed_order"] is None
        assert db.query(Order).filter(Order.user_id == user.id).count() == 0
        db.refresh(session)
        assert session.pending_confirmation_id is not None
        assert session.pending_ack_token is None

        # Turn 3: second "yes" places EXACTLY ONE order!
        ev3 = list(run_chat_turn(db, user, session, "yes"))
        done3 = next(e["data"] for e in ev3 if e["event"] == "done")
        assert done3["placed_order"] is not None
        assert db.query(Order).filter(Order.user_id == user.id).count() == 1
    finally:
        db.close()


def test_time_of_day_suggestions_and_auth_hardening(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, h = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)

    for hr, expected_slot in [(8, "breakfast"), (13, "lunch"), (17, "snacks"), (20, "dinner"), (2, "late_night")]:
        r = client.get(f"/api/suggestions/time-of-day?hour_ist={hr}", headers=h)
        assert r.status_code == 200
        assert r.json()["slot"] == expected_slot

    # Password < 8 chars rejected
    r_pw = client.post(
        "/api/auth/signup",
        json={"email": f"u-{uuid.uuid4().hex[:6]}@example.com", "password": "short", "city": "Bengaluru"},
    )
    assert r_pw.status_code == 422

    # Invalid email rejected
    r_em = client.post(
        "/api/auth/signup",
        json={"email": "not-an-email@nodomain", "password": "strongpassword123", "city": "Bengaluru"},
    )
    assert r_em.status_code == 400
    assert r_em.json()["error"]["code"] == "INVALID_EMAIL"
