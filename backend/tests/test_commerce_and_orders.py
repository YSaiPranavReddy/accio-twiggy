from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.db import get_session_factory
from app.models import Confirmation, Order
from app.services.simulator import compute_order_status


def test_dataset_traps(app_and_client, make_eval_user):
    _app, client = app_and_client

    # Intent 1: Bengaluru, veg, no peanut, spicy>=4, <=300, eta<=30
    _u1, h1 = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru")
    r1 = client.get("/api/restaurants?min_spice=4&max_price=300&max_eta=30", headers=h1).json()
    assert r1["total_matches"] > 0
    for rest in r1["restaurants"]:
        for d in rest["sample_dishes"]:
            assert d["veg_type"] == "veg"
            assert "peanut" not in d["allergens"]
            assert d["spice_level"] >= 4
            assert d["price"] <= 300
            assert d["eta_minutes"] <= 30

    # Soy-free Chinese -> 0 matches
    _u2, h2 = make_eval_user(diet="veg", allergens=["soy"], city="Hyderabad")
    r2 = client.get("/api/restaurants?cuisine=Chinese", headers=h2).json()
    assert r2["total_matches"] == 0

    # Pune paneer biryani -> 0 matches
    _u3, h3 = make_eval_user(diet="veg", city="Pune")
    r3 = client.get("/api/restaurants?query=paneer%20biryani", headers=h3).json()
    assert r3["total_matches"] == 0


def test_high_value_two_step_confirmation_and_replay_guards(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, h = make_eval_user(diet="nonveg", city="Bengaluru", budget=500)

    menu = client.get("/api/restaurants/R001/menu", headers=h).json()
    dish = max(menu["dishes"], key=lambda x: x["price"])
    qty = (2200 // dish["price"]) + 1  # Ensure > ₹2,000

    assert client.post("/api/cart/items", headers=h, json={"dish_id": dish["id"], "quantity": qty}).status_code == 200

    # Step 1: preview_order > 2000 returns ack_token, NO confirmation_id
    p1 = client.post("/api/orders/preview", headers=h, json={}).json()
    assert p1["ready_to_place"] is False
    assert p1["requires_high_value_ack"] is True
    assert p1["confirmation_id"] is None
    ack = p1["ack_token"]
    assert ack

    # Trying to place_order with ack_token MUST fail
    r_bad = client.post("/api/orders", headers=h, json={"confirmation_id": ack})
    assert r_bad.status_code == 400

    # Hard cap violation tested on an isolated user (since explicit max_total now persists on the cart!)
    _u_cap, h_cap = make_eval_user(diet="nonveg", city="Bengaluru", budget=500)
    assert client.post("/api/cart/items", headers=h_cap, json={"dish_id": dish["id"], "quantity": qty}).status_code == 200
    r_cap = client.post("/api/orders/preview", headers=h_cap, json={"max_total": 500})
    assert r_cap.status_code == 400
    assert r_cap.json()["error"]["code"] == "BUDGET_EXCEEDED"
    # Confirm cap persists even on subsequent preview without max_total
    r_cap2 = client.post("/api/orders/preview", headers=h_cap, json={})
    assert r_cap2.status_code == 400
    assert r_cap2.json()["error"]["code"] == "BUDGET_EXCEEDED"

    # Cart mutation invalidates ack_token
    client.post("/api/cart/items", headers=h, json={"dish_id": dish["id"], "quantity": qty + 1})
    p_stale = client.post("/api/orders/preview", headers=h, json={"ack_token": ack}).json()
    assert p_stale["ready_to_place"] is False
    assert p_stale["requires_high_value_ack"] is True
    new_ack = p_stale["ack_token"]

    # Step 2: valid ack_token returns real confirmation_id
    p2 = client.post("/api/orders/preview", headers=h, json={"ack_token": new_ack}).json()
    assert p2["ready_to_place"] is True
    cid = p2["confirmation_id"]
    assert cid

    # Place order succeeds once
    o1 = client.post("/api/orders", headers=h, json={"confirmation_id": cid})
    assert o1.status_code == 200
    oid = o1.json()["order_id"]

    # Replay fails
    o2 = client.post("/api/orders", headers=h, json={"confirmation_id": cid})
    assert o2.status_code == 400
    assert o2.json()["error"]["code"] == "CONFIRMATION_USED"

    # Cancel allowed in PLACED
    c = client.post(f"/api/orders/{oid}/cancel", headers=h)
    assert c.status_code == 200
    assert c.json()["status"] == "CANCELLED"


def test_expired_confirmation_rejected(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, h = make_eval_user(diet="nonveg", city="Bengaluru", budget=1000)
    menu = client.get("/api/restaurants/R001/menu", headers=h).json()
    dish = menu["dishes"][0]
    client.post("/api/cart/items", headers=h, json={"dish_id": dish["id"], "quantity": 1})
    cid = client.post("/api/orders/preview", headers=h, json={}).json()["confirmation_id"]

    db = get_session_factory()()
    try:
        conf = db.get(Confirmation, cid)
        conf.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
        db.commit()
    finally:
        db.close()

    r = client.post("/api/orders", headers=h, json={"confirmation_id": cid})
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "CONFIRMATION_EXPIRED"


def test_order_simulator_lifecycle():
    placed = datetime(2026, 12, 22, 12, 0, 0, tzinfo=timezone.utc)
    order = Order(
        id="o1",
        user_id="u1",
        restaurant_id="R001",
        restaurant_name="Chaat Hub 1",
        total=250,
        eta_minutes=20,
        delivery_address="MG Road",
        delivery_city="Bengaluru",
        confirmation_id="c1",
        placed_at=placed,
    )
    assert compute_order_status(order, now=placed + timedelta(seconds=5), time_scale=1.0)["status"] == "PLACED"
    assert compute_order_status(order, now=placed + timedelta(seconds=30), time_scale=1.0)["progress_pct"] == 25
    assert compute_order_status(order, now=placed + timedelta(seconds=45), time_scale=1.0)["status"] == "ACCEPTED"
    assert compute_order_status(order, now=placed + timedelta(seconds=90), time_scale=1.0)["progress_pct"] == 50
    assert compute_order_status(order, now=placed + timedelta(seconds=120), time_scale=1.0)["status"] == "PREPARING"
    assert compute_order_status(order, now=placed + timedelta(seconds=240), time_scale=1.0)["progress_pct"] == 75
    assert compute_order_status(order, now=placed + timedelta(seconds=300), time_scale=1.0)["status"] == "OUT_FOR_DELIVERY"
    assert compute_order_status(order, now=placed + timedelta(seconds=700), time_scale=1.0)["status"] == "DELIVERED"
    assert compute_order_status(order, now=placed + timedelta(seconds=700), time_scale=1.0)["progress_pct"] == 100
    assert compute_order_status(order, now=placed + timedelta(seconds=120), time_scale=1.0)["can_cancel"] is False


def test_tracking_and_memory_until_delivery(app_and_client, make_eval_user, monkeypatch):
    """Advance the real simulator clock two seconds per poll without sleeping."""
    import json
    from types import SimpleNamespace
    from app.api import commerce as routes
    from app.services import commerce

    _, client = app_and_client
    _, owner = make_eval_user()
    _, other = make_eval_user()
    client.post("/api/cart/items", headers=owner, json={"dish_id": "D0001", "quantity": 1}).raise_for_status()
    preview = client.post("/api/orders/preview", headers=owner, json={}).json()
    order = client.post("/api/orders", headers=owner, json={"confirmation_id": preview["confirmation_id"]}).json()
    path = f"/api/orders/{order['order_id']}/stream"
    assert "event: error" in client.get(path, headers=other).text
    assert client.get("/api/profile", headers=other).json()["preferences"]["order_count"] == 0
    prefs = client.get("/api/profile", headers=owner).json()["preferences"]
    assert prefs["frequent_dishes"][0]["dish_id"] == "D0001"

    elapsed = 0

    async def advance(seconds):
        nonlocal elapsed
        elapsed += seconds
        if elapsed > 602:
            raise AssertionError("stream did not terminate")

    def simulated(row):
        now = row.placed_at + timedelta(seconds=elapsed)
        return compute_order_status(row, now=now, time_scale=1)

    monkeypatch.setattr(routes, "asyncio", SimpleNamespace(sleep=advance))
    monkeypatch.setattr(commerce, "compute_order_status", simulated)
    response = client.get(path, headers=owner)
    assert response.headers["content-type"].startswith("text/event-stream")
    statuses = [json.loads(line[6:])["status"] for line in response.text.splitlines() if line.startswith("data: ")]
    assert list(dict.fromkeys(statuses)) == ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]
