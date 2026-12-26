from __future__ import annotations

import pytest

from app.services.constraints import extract_constraints_from_message


def test_group_order_shared_link_end_to_end_and_lifecycle(app_and_client, make_eval_user):
    _app, client = app_and_client
    _host, h_host = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    _other, h_other = make_eval_user(diet="veg", allergens=[], city="Bengaluru", budget=500)

    r_create = client.post("/api/groups", headers=h_host, json={"restaurant_id": "R001", "title": "Sprint Demo Lunch"})
    assert r_create.status_code == 200, r_create.text
    code = r_create.json()["code"]
    assert code.startswith("TWG-")

    menu = client.get("/api/restaurants/R001/menu", headers=h_host).json()
    safe_dish = menu["dishes"][0]

    # Public link works WITHOUT authentication — Alice gets an ownership token
    r_alice = client.post(
        f"/api/groups/{code}/items",
        json={"participant_name": "Alice", "dish_id": safe_dish["id"], "quantity": 1},
    )
    assert r_alice.status_code == 200
    alice_token = r_alice.json()["participant_token"]
    alice_item_id = r_alice.json()["participants"][0]["items"][0]["id"]

    # Bob joins with his own token
    r_bob = client.post(
        f"/api/groups/{code}/items",
        json={"participant_name": "Bob", "dish_id": safe_dish["id"], "quantity": 2},
    )
    assert r_bob.status_code == 200
    bob_token = r_bob.json()["participant_token"]
    data = r_bob.json()
    assert data["participant_count"] == 2
    assert data["item_count"] == 3
    assert data["total"] == safe_dish["price"] * 3

    # Bob CANNOT delete Alice's item (403)
    r_steal = client.delete(
        f"/api/groups/{code}/items/{alice_item_id}",
        headers={"X-Participant-Token": bob_token},
    )
    assert r_steal.status_code == 403

    # Anonymous caller without token CANNOT delete Alice's item (403)
    assert client.delete(f"/api/groups/{code}/items/{alice_item_id}").status_code == 403

    # Non-host CANNOT check out
    assert client.post(f"/api/groups/{code}/prepare-checkout", headers=h_other).status_code == 403

    # Alice CAN delete her own item with her token
    assert client.delete(
        f"/api/groups/{code}/items/{alice_item_id}",
        headers={"X-Participant-Token": alice_token},
    ).status_code == 200

    # Host prepares checkout -> group transitions OPEN -> CHECKOUT_PENDING
    r_prep = client.post(f"/api/groups/{code}/prepare-checkout", headers=h_host)
    assert r_prep.status_code == 200
    assert r_prep.json()["group_status"] == "CHECKOUT_PENDING"
    cid = r_prep.json()["confirmation_id"]
    assert cid

    # While CHECKOUT_PENDING, guests CANNOT add new items
    r_locked = client.post(
        f"/api/groups/{code}/items",
        json={"participant_name": "Charlie", "dish_id": safe_dish["id"], "quantity": 1},
    )
    assert r_locked.status_code == 400
    assert r_locked.json()["error"]["code"] == "GROUP_LOCKED"

    # Host places order -> group atomically transitions to PLACED with placed_order_id!
    r_order = client.post("/api/orders", headers=h_host, json={"confirmation_id": cid})
    assert r_order.status_code == 200
    oid = r_order.json()["order_id"]

    g_after = client.get(f"/api/groups/{code}").json()
    assert g_after["status"] == "PLACED"
    assert g_after["placed_order_id"] == oid

    # Cannot add items or re-checkout after PLACED
    assert client.post(
        f"/api/groups/{code}/items",
        json={"participant_name": "Dave", "dish_id": safe_dish["id"], "quantity": 1},
    ).status_code == 400
    assert client.post(f"/api/groups/{code}/prepare-checkout", headers=h_host).status_code == 400


def test_failed_group_checkout_preserves_host_original_cart(app_and_client, make_eval_user):
    """P0 regression: Guest adds peanut dish; host checkout fails AND host's original safe cart stays intact!"""
    from app.db import get_session_factory
    from app.models import Dish, Restaurant

    _app, client = app_and_client
    _host, h_host = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)

    db = get_session_factory()()
    try:
        blr_open = [
            r.id for r in db.query(Restaurant).filter(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(True)).all()
        ]
        # Find an open Bengaluru restaurant that has BOTH a safe veg peanut-free dish AND a peanut dish
        chosen_rid = None
        safe_d = None
        peanut_d = None
        for rid in blr_open:
            dishes = db.query(Dish).filter(Dish.restaurant_id == rid).all()
            s = next((d for d in dishes if d.veg_type == "veg" and "peanut" not in (d.allergens or [])), None)
            p = next((d for d in dishes if "peanut" in (d.allergens or [])), None)
            if s and p:
                chosen_rid, safe_d, peanut_d = rid, s, p
                break
        assert chosen_rid and safe_d and peanut_d
    finally:
        db.close()

    # Host has safe dish in personal cart
    assert client.post("/api/cart/items", headers=h_host, json={"dish_id": safe_d.id, "quantity": 1}).status_code == 200
    orig_cart = client.get("/api/cart", headers=h_host).json()
    assert orig_cart["items"][0]["dish_id"] == safe_d.id

    # Guest adds peanut dish to group order
    code = client.post("/api/groups", headers=h_host, json={"restaurant_id": chosen_rid, "title": "Allergy Trap"}).json()["code"]
    assert client.post(
        f"/api/groups/{code}/items",
        json={"participant_name": "Guest", "dish_id": peanut_d.id, "quantity": 1},
    ).status_code == 200

    # Host prepare-checkout MUST fail with ALLERGEN_CONFLICT
    r_fail = client.post(f"/api/groups/{code}/prepare-checkout", headers=h_host)
    assert r_fail.status_code == 400
    assert r_fail.json()["error"]["code"] == "ALLERGEN_CONFLICT"

    # Host's ORIGINAL safe cart MUST be 100% preserved (NOT replaced by peanut dish!)
    cart_after = client.get("/api/cart", headers=h_host).json()
    assert len(cart_after["items"]) == 1
    assert cart_after["items"][0]["dish_id"] == safe_d.id

    # Group remains OPEN so host can remove the bad item
    assert client.get(f"/api/groups/{code}").json()["status"] == "OPEN"


def test_group_order_blocks_cross_city_and_closed(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, h_hyd = make_eval_user(diet="veg", city="Hyderabad")
    assert client.post("/api/groups", headers=h_hyd, json={"restaurant_id": "R001"}).status_code == 400

    _u2, h_blr = make_eval_user(diet="veg", city="Bengaluru")
    assert client.post("/api/groups", headers=h_blr, json={"restaurant_id": "R013"}).status_code == 400


@pytest.mark.parametrize(
    "text, expected_budget, expected_per_person, expected_qty",
    [
        ("under ₹2,000", 2000, None, None),
        ("under ₹1,500", 1500, None, None),
        ("within 300", 300, None, None),
        ("under ₹300 per person", 300, 300, None),
        ("order 4 bowls under ₹300 per person", 1200, 300, 4),
    ],
)
def test_comma_currency_and_per_person_constraints(text, expected_budget, expected_per_person, expected_qty):
    res = extract_constraints_from_message(text)
    assert res.get("max_budget") == expected_budget
    assert res.get("budget_per_person") == expected_per_person
    assert res.get("target_quantity") == expected_qty


def test_weather_suggestions_endpoint_graceful_fallback(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, h = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)

    r = client.get("/api/suggestions/weather", headers=h)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["source"] in ("open-meteo", "time_of_day_fallback")
    assert body["label"]
    assert isinstance(body["recommendations"], list)
