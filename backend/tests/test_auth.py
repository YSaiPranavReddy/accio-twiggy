from __future__ import annotations

import uuid


def test_signup_login_profile_logout(app_and_client):
    _app, client = app_and_client
    email = f"alice-{uuid.uuid4().hex[:8]}@example.com"

    r = client.post(
        "/api/auth/signup",
        json={
            "email": email,
            "password": "password123",
            "name": "Alice",
            "city": "Bengaluru",
            "address": "12 MG Road, Bengaluru",
            "diet": "veg",
            "allergens": ["peanuts", "milk"],
            "budget": 450,
        },
    )
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["user"]["allergens"] == ["dairy", "peanut"]
    token = data["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Login succeeds
    r2 = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert r2.status_code == 200

    # Wrong password rejected
    r3 = client.post("/api/auth/login", json={"email": email, "password": "wrong"})
    assert r3.status_code == 401

    # Profile update
    r4 = client.put("/api/profile", headers=headers, json={"diet": "jain", "budget": 600})
    assert r4.status_code == 200
    assert r4.json()["user"]["diet"] == "jain"
    assert r4.json()["user"]["budget"] == 600

    # Logout revokes token
    r5 = client.post("/api/auth/logout", headers=headers)
    assert r5.status_code == 200
    r6 = client.get("/api/profile", headers=headers)
    assert r6.status_code == 401


def test_eval_token_contract(make_eval_user, app_and_client):
    _app, client = app_and_client
    data, headers = make_eval_user(diet="jain", allergens=["gluten"], city="Mumbai", budget=700)
    assert data["token"]
    assert data["diet"] == "jain"
    assert data["allergens"] == ["gluten"]
    assert data["city"] == "Mumbai"
    assert data["budget"] == 700

    prof = client.get("/api/profile", headers=headers)
    assert prof.status_code == 200
    assert prof.json()["user"]["city"] == "Mumbai"


def test_cross_user_isolation(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u1, h1 = make_eval_user(diet="nonveg", city="Bengaluru", budget=1000)
    _u2, h2 = make_eval_user(diet="nonveg", city="Bengaluru", budget=1000)

    # User 1 adds a safe item, previews, places order
    menu = client.get("/api/restaurants/R001/menu", headers=h1).json()
    dish_id = menu["dishes"][0]["id"]
    assert client.post("/api/cart/items", headers=h1, json={"dish_id": dish_id, "quantity": 1}).status_code == 200
    prev = client.post("/api/orders/preview", headers=h1, json={}).json()
    cid = prev["confirmation_id"]
    assert cid

    # User 2 CANNOT use User 1's confirmation ID
    r_steal = client.post("/api/orders", headers=h2, json={"confirmation_id": cid})
    assert r_steal.status_code == 403

    # User 1 places order
    order = client.post("/api/orders", headers=h1, json={"confirmation_id": cid}).json()
    oid = order["order_id"]

    # User 2 CANNOT view or cancel User 1's order
    assert client.get(f"/api/orders/{oid}", headers=h2).status_code == 404
    assert client.post(f"/api/orders/{oid}/cancel", headers=h2).status_code == 404
