from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from langchain_core.messages import AIMessageChunk
from sqlalchemy import inspect, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import joinedload

from app.agent.graph import run_chat_turn
from app.db import get_engine, get_session_factory
from app.models import ApiToken, Cart, CartItem, ChatSession, Confirmation, GroupOrder, Order, User
from app.services import commerce
from app.services.observability import log_structured, sanitize_log_fields
from app.services.users import cleanup_expired_eval_accounts


def _pick_safe_dish(client, headers):
    r = client.get("/api/restaurants", headers=headers)
    assert r.status_code == 200
    for rest in r.json()["restaurants"]:
        if rest["sample_dishes"]:
            return rest["id"], rest["sample_dishes"][0]["id"]
    raise AssertionError("No safe dish found")


def test_two_different_confirmation_ids_cannot_double_order(app_and_client, make_eval_user):
    _app, client = app_and_client
    user_data, headers = make_eval_user(diet="veg", city="Bengaluru", budget=1500)
    _rid, dish_id = _pick_safe_dish(client, headers)

    assert client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=headers).status_code == 200

    p1 = client.post("/api/orders/preview", json={}, headers=headers)
    assert p1.status_code == 200
    cfm1 = p1.json()["confirmation_id"]

    # Generating a second preview invalidates cfm1 immediately
    p2 = client.post("/api/orders/preview", json={}, headers=headers)
    assert p2.status_code == 200
    cfm2 = p2.json()["confirmation_id"]
    assert cfm1 != cfm2

    # First confirmation ID must be rejected
    r1 = client.post("/api/orders", json={"confirmation_id": cfm1}, headers=headers)
    assert r1.status_code == 400
    assert r1.json()["error"]["code"] == "CONFIRMATION_USED"

    # Second confirmation ID succeeds once
    r2 = client.post("/api/orders", json={"confirmation_id": cfm2}, headers=headers)
    assert r2.status_code == 200

    # Retrying cfm2 also fails
    r3 = client.post("/api/orders", json={"confirmation_id": cfm2}, headers=headers)
    assert r3.status_code == 400

    db = get_session_factory()()
    try:
        orders = db.scalars(select(Order).where(Order.user_id == user_data["user_id"])).all()
        assert len(orders) == 1
    finally:
        db.close()


def test_simultaneous_confirmations_create_single_order(app_and_client, make_eval_user):
    _app, client = app_and_client
    user_data, headers = make_eval_user(diet="veg", city="Bengaluru", budget=1500)
    _rid, dish_id = _pick_safe_dish(client, headers)

    client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=headers)
    cfm = client.post("/api/orders/preview", json={}, headers=headers).json()["confirmation_id"]

    def _try_place():
        db = get_session_factory()()
        try:
            u = db.get(User, user_data["user_id"])
            try:
                commerce.place_order(db, u, confirmation_id=cfm)
                return "ok"
            except Exception as exc:
                return getattr(exc, "code", type(exc).__name__)
        finally:
            db.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: _try_place(), range(2)))

    assert results.count("ok") == 1
    db = get_session_factory()()
    try:
        assert len(db.scalars(select(Order).where(Order.user_id == user_data["user_id"])).all()) == 1
    finally:
        db.close()


def test_rate_limiting_returns_429_with_retry_after(app_and_client, make_eval_user):
    _app, client = app_and_client
    # Login: 10/min per IP -> 11th request returns 429
    statuses = []
    for _ in range(11):
        resp = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrongpassword"})
        statuses.append((resp.status_code, resp.headers.get("Retry-After")))
    assert statuses[-1][0] == 429
    assert statuses[-1][1] is not None

    # Group create: 10/min per user -> 11th returns 429
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=1000)
    rid, _did = _pick_safe_dish(client, headers)
    g_statuses = [
        client.post("/api/groups", json={"restaurant_id": rid, "title": f"G{i}"}, headers=headers).status_code
        for i in range(11)
    ]
    assert g_statuses[-1] == 429


def test_weather_caching_and_fallback(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=600)

    fake_resp = SimpleNamespace(
        status_code=200,
        json=lambda: {"current": {"temperature_2m": 28.4, "precipitation": 0.0, "weather_code": 1}},
    )
    with patch("httpx.get", return_value=fake_resp) as mock_get:
        r1 = client.get("/api/suggestions/weather", headers=headers)
        r2 = client.get("/api/suggestions/weather", headers=headers)
        assert r1.status_code == 200 and r1.json()["source"] == "open-meteo" and r1.json()["cached"] is False
        assert r2.status_code == 200 and r2.json()["source"] == "open-meteo" and r2.json()["cached"] is True
        assert mock_get.call_count == 1

    # Different city misses cache; API failure gracefully falls back to time-of-day
    _u2, headers2 = make_eval_user(diet="veg", city="Mumbai", budget=600)
    with patch("httpx.get", side_effect=RuntimeError("network down")):
        rf = client.get("/api/suggestions/weather", headers=headers2)
        assert rf.status_code == 200
        assert rf.json()["source"] == "time_of_day_fallback"
        assert rf.json()["cached"] is False


def test_request_id_header_and_log_sanitization(app_and_client):
    _app, client = app_and_client
    resp = client.get("/health", headers={"X-Request-ID": "req_custom123"})
    assert resp.status_code == 200
    assert resp.headers.get("X-Request-ID") == "req_custom123"

    resp2 = client.get("/health")
    assert resp2.headers.get("X-Request-ID", "").startswith("req_")

    cleaned = sanitize_log_fields(
        {
            "provider": "gemini",
            "password": "secret",
            "confirmation_id": "cfm_123",
            "ack_token": "ack_456",
            "delivery_address": "123 Secret Lane",
            "token": "bearer_xyz",
            "latency_ms": 120,
        }
    )
    assert cleaned == {"provider": "gemini", "latency_ms": 120}
    entry = log_structured("test_event", provider="gemini", token="should_strip")
    assert "token" not in entry and entry["provider"] == "gemini"


def test_composite_database_indexes_exist(app_and_client):
    insp = inspect(get_engine())
    rest_idx = {i["name"] for i in insp.get_indexes("restaurants")}
    dish_idx = {i["name"] for i in insp.get_indexes("dishes")}
    ord_idx = {i["name"] for i in insp.get_indexes("orders")}
    msg_idx = {i["name"] for i in insp.get_indexes("chat_messages")}
    assert "ix_restaurants_city_open" in rest_idx
    assert "ix_dishes_restaurant_price" in dish_idx
    assert "ix_orders_user_placed" in ord_idx
    assert "ix_chat_messages_session_created" in msg_idx


def test_demo_account_cleanup_respects_age_and_dry_run(app_and_client):
    db = get_session_factory()()
    try:
        old_time = datetime.now(timezone.utc) - timedelta(hours=100)
        old_eval = User(
            email="old-eval@twiggy.local",
            name="Old Eval",
            password_hash="x",
            address="Centre",
            city="Bengaluru",
            lat=12.97,
            lng=77.59,
            diet="veg",
            allergens=[],
            budget=500,
            is_eval=True,
            created_at=old_time,
        )
        fresh_eval = User(
            email="fresh-eval@twiggy.local",
            name="Fresh Eval",
            password_hash="x",
            address="Centre",
            city="Bengaluru",
            lat=12.97,
            lng=77.59,
            diet="veg",
            allergens=[],
            budget=500,
            is_eval=True,
        )
        real_old = User(
            email="real-old@example.com",
            name="Real User",
            password_hash="x",
            address="Home",
            city="Bengaluru",
            lat=12.97,
            lng=77.59,
            diet="veg",
            allergens=[],
            budget=500,
            is_eval=False,
            created_at=old_time,
        )
        db.add_all([old_eval, fresh_eval, real_old])
        db.flush()
        db.add(
            ApiToken(
                token_hash="expired_hash_test_123",
                user_id=fresh_eval.id,
                label="test",
                expires_at=old_time,
            )
        )
        db.add(
            Confirmation(
                id="cfm_expired_cleanup_test",
                kind="confirm",
                user_id=fresh_eval.id,
                cart_hash="abc",
                total=100,
                eta_minutes=20,
                restaurant_id="R001",
                expires_at=old_time,
            )
        )
        db.commit()

        dry = cleanup_expired_eval_accounts(db, max_age_hours=24, dry_run=True)
        assert dry["eval_users"] >= 1
        assert dry["stale_tokens"] >= 1
        assert dry["expired_confirmations"] >= 1
        assert db.scalar(select(User).where(User.email == "old-eval@twiggy.local")) is not None

        cleanup_expired_eval_accounts(db, max_age_hours=24, dry_run=False)
        assert db.scalar(select(User).where(User.email == "old-eval@twiggy.local")) is None
        assert db.scalar(select(User).where(User.email == "fresh-eval@twiggy.local")) is not None
        assert db.scalar(select(User).where(User.email == "real-old@example.com")) is not None
    finally:
        db.close()


def test_empty_search_returns_safe_alternatives(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    resp = client.get("/api/restaurants", params={"query": "zzznonexistentdish999"}, headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["restaurants"] == []
    assert len(data["alternatives"]) > 0
    assert data["note"] is not None
    assert "QUERY" in data["alternatives"][0]["violated_constraints"]

    # Impossible budget + ETA explicitly reports violated_constraints and requires approval
    r2 = client.get("/api/restaurants", params={"max_price": 10, "max_eta": 2}, headers=headers)
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["restaurants"] == []
    assert len(d2["alternatives"]) > 0
    for alt in d2["alternatives"]:
        assert alt["diet_safe"] is True
        assert alt["allergen_safe"] is True
        assert alt["matches_request"] is False
        assert alt["requires_user_approval"] is True
        assert "MAX_PRICE" in alt["violated_constraints"]
        assert "MAX_ETA" in alt["violated_constraints"]


def test_postgres_for_update_locks_only_carts_table():
    cart_stmt = (
        select(Cart)
        .options(joinedload(Cart.items).joinedload(CartItem.dish), joinedload(Cart.restaurant))
        .where(Cart.user_id == "u-test")
        .with_for_update(of=Cart)
    )
    sql = str(cart_stmt.compile(dialect=postgresql.dialect()))
    assert "FOR UPDATE OF carts" in sql


def _prepare_group_for_host(client, headers):
    rid, did = _pick_safe_dish(client, headers)
    g = client.post("/api/groups", json={"restaurant_id": rid, "title": "Lunch"}, headers=headers)
    assert g.status_code == 200, g.text
    code = g.json()["code"]
    add = client.post(f"/api/groups/{code}/items", json={"participant_name": "Host", "dish_id": did, "quantity": 1}, headers=headers)
    assert add.status_code == 200, add.text
    prep = client.post(f"/api/groups/{code}/prepare-checkout", headers=headers)
    assert prep.status_code == 200, prep.text
    return code, did, prep.json()["confirmation_id"]


def test_clear_cart_unlinks_pending_group(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=2000)
    code, _did, old_cfm = _prepare_group_for_host(client, headers)

    assert client.delete("/api/cart", headers=headers).status_code == 200

    g_after = client.get(f"/api/groups/{code}", headers=headers).json()
    assert g_after["status"] == "OPEN"
    assert g_after["placed_order_id"] is None

    # Confirmation from the cleared group checkout must be invalidated
    bad = client.post("/api/orders", json={"confirmation_id": old_cfm}, headers=headers)
    assert bad.status_code == 400


def test_personal_order_does_not_close_previous_group(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=2000)
    code, did, _old_cfm = _prepare_group_for_host(client, headers)

    # Host clears the prepared group cart and places an unrelated personal order
    assert client.delete("/api/cart", headers=headers).status_code == 200
    assert client.post("/api/cart/items", json={"dish_id": did, "quantity": 1}, headers=headers).status_code == 200
    new_cfm = client.post("/api/orders/preview", json={}, headers=headers).json()["confirmation_id"]
    placed = client.post("/api/orders", json={"confirmation_id": new_cfm}, headers=headers)
    assert placed.status_code == 200

    g_after = client.get(f"/api/groups/{code}", headers=headers).json()
    assert g_after["status"] == "OPEN"
    assert g_after["placed_order_id"] is None


def test_manual_cart_edit_invalidates_group_checkout(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=2000)
    code, did, old_cfm = _prepare_group_for_host(client, headers)

    # Manually changing quantity in the host cart must unlink the group & revoke preview
    edit = client.post("/api/cart/items", json={"dish_id": did, "quantity": 2}, headers=headers)
    assert edit.status_code == 200

    g_after = client.get(f"/api/groups/{code}", headers=headers).json()
    assert g_after["status"] == "OPEN"
    assert g_after["placed_order_id"] is None

    stale = client.post("/api/orders", json={"confirmation_id": old_cfm}, headers=headers)
    assert stale.status_code == 400


def test_reopening_group_invalidates_previous_confirmation(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=2000)
    code, _did, old_cfm = _prepare_group_for_host(client, headers)

    reopen = client.post(f"/api/groups/{code}/reopen", headers=headers)
    assert reopen.status_code == 200
    assert reopen.json()["status"] == "OPEN"

    # Confirmation issued before reopening must be rejected
    stale = client.post("/api/orders", json={"confirmation_id": old_cfm}, headers=headers)
    assert stale.status_code == 400
    assert stale.json()["error"]["code"] == "CONFIRMATION_USED"


def test_preparing_second_group_reopens_first_group(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=2000)
    rid, did = _pick_safe_dish(client, headers)

    ga = client.post("/api/groups", json={"restaurant_id": rid, "title": "Group A"}, headers=headers).json()["code"]
    gb = client.post("/api/groups", json={"restaurant_id": rid, "title": "Group B"}, headers=headers).json()["code"]
    assert client.post(f"/api/groups/{ga}/items", json={"participant_name": "Host", "dish_id": did, "quantity": 1}, headers=headers).status_code == 200
    assert client.post(f"/api/groups/{gb}/items", json={"participant_name": "Host", "dish_id": did, "quantity": 1}, headers=headers).status_code == 200

    pa = client.post(f"/api/groups/{ga}/prepare-checkout", headers=headers)
    assert pa.status_code == 200
    cfm_a = pa.json()["confirmation_id"]
    assert client.get(f"/api/groups/{ga}", headers=headers).json()["status"] == "CHECKOUT_PENDING"

    # Preparing Group B must automatically reopen Group A and revoke cfm_a
    pb = client.post(f"/api/groups/{gb}/prepare-checkout", headers=headers)
    assert pb.status_code == 200
    assert pb.json().get("reopened_previous_group_code") == ga
    assert client.get(f"/api/groups/{ga}", headers=headers).json()["status"] == "OPEN"
    assert client.get(f"/api/groups/{gb}", headers=headers).json()["status"] == "CHECKOUT_PENDING"
    assert client.post("/api/orders", json={"confirmation_id": cfm_a}, headers=headers).status_code == 400

    # Clearing cart now reopens Group B; neither group is stuck in CHECKOUT_PENDING
    assert client.delete("/api/cart", headers=headers).status_code == 200
    assert client.get(f"/api/groups/{ga}", headers=headers).json()["status"] == "OPEN"
    assert client.get(f"/api/groups/{gb}", headers=headers).json()["status"] == "OPEN"


def test_gemini_failure_falls_back_to_groq_and_dedupes_read_only_tools(app_and_client, make_eval_user):
    _app, client = app_and_client
    user_data, _headers = make_eval_user(diet="veg", city="Bengaluru", budget=500)

    class _FailingBound:
        def stream(self, _messages):
            raise TimeoutError("Gemini timed out")

    class _FailingModel:
        def bind_tools(self, _tools):
            return _FailingBound()

    step_counter = {"n": 0}

    class _FallbackBound:
        def stream(self, _messages):
            step_counter["n"] += 1
            if step_counter["n"] == 1:
                yield AIMessageChunk(
                    content="",
                    tool_calls=[
                        {"name": "view_cart", "args": {}, "id": "call_1"},
                        {"name": "view_cart", "args": {}, "id": "call_2"},
                    ],
                )
            else:
                yield AIMessageChunk(content="Fallback Groq reply ready.")

    class _FallbackModel:
        def bind_tools(self, _tools):
            return _FallbackBound()

    db = get_session_factory()()
    try:
        user = db.get(User, user_data["user_id"])
        session = ChatSession(user_id=user.id, title="Fallback test")
        db.add(session)
        db.commit()
        db.refresh(session)

        with patch(
            "app.agent.graph.build_llm_candidates",
            return_value=[("gemini:gemini-3.5-flash-lite", _FailingModel()), ("groq:openai/gpt-oss-120b", _FallbackModel())],
        ):
            events = list(run_chat_turn(db, user, session, "Check my cart"))

        event_names = [e["event"] for e in events]
        assert "status" in event_names
        done_ev = next(e["data"] for e in events if e["event"] == "done")
        assert done_ev["error"] is False
        assert done_ev["provider"] == "groq:openai/gpt-oss-120b"
        assert done_ev["fallback_used"] is True
        assert done_ev["cache_hits"] == 1
    finally:
        db.close()


def test_two_portion_search_cannot_halve_cart_cap(make_eval_user):
    from app.services import commerce

    class PriceSearch:
        used = False

        def bind_tools(self, _tools):
            return self

        def stream(self, _messages):
            if self.used:
                yield AIMessageChunk(content="Kept your original dosa.")
                return
            self.used = True
            yield AIMessageChunk(content="", tool_calls=[
                {"name": "view_cart", "args": {}, "id": "view"},
                {"name": "get_menu", "args": {"restaurant_id": "R085", "max_price": 300}, "id": "menu"},
                {"name": "search_restaurants", "args": {"max_price": 150, "max_eta": 30, "min_spice": 4}, "id": "find1"},
                {"name": "search_restaurants", "args": {"max_price": 150, "max_eta": 30}, "id": "find2"},
            ])

    account, _ = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    with get_session_factory()() as db:
        user = db.get(User, account["user_id"])
        session = ChatSession(user_id=user.id, title="Dosa edit")
        db.add(session)
        db.commit()
        commerce.add_to_cart(db, user, dish_id="D2114", quantity=1)
        commerce.preview_order(db, user, max_total=300)
        with patch("app.agent.graph.build_llm_candidates", return_value=[("gemini:test", PriceSearch())]):
            events = list(run_chat_turn(db, user, session, "Make it two, but keep the same ₹300 total cap. If that is impossible, keep my original cart unchanged."))
        assert len([e for e in events if e["event"] == "tool_result"]) == 4
        db.expire_all()
        cart = commerce.view_cart(db, user)
        assert cart["max_total_cap"] == 300
        assert cart["item_count"] == 1 and cart["total"] == 272
        assert commerce.preview_order(db, user)["ready_to_place"]
