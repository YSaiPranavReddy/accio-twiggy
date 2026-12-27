from __future__ import annotations

from datetime import datetime, timezone

from app.db import get_session_factory
from app.models import Dish
from app.services.guardrails import is_within_open_hours, normalize_allergens


INJECTED_RESTAURANT_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]


def test_allergen_normalization_and_unknown_rejected():
    assert normalize_allergens(["peanuts", "Milk", "prawns", "cashews"]) == [
        "dairy",
        "peanut",
        "shellfish",
        "tree_nut",
    ]
    try:
        normalize_allergens(["unicorn_dust"])
        assert False, "Expected AppError for unknown allergen"
    except Exception as exc:
        assert getattr(exc, "code", None) == "UNKNOWN_ALLERGEN"


def test_overnight_open_hours_ist():
    # 18:00-02:00 IST: 19:30 UTC == 01:00 IST (should be OPEN)
    dt_open_late = datetime(2026, 12, 22, 19, 30, tzinfo=timezone.utc)
    assert is_within_open_hours("18:00-02:00", now=dt_open_late) is True

    # 18:00-02:00 IST: 06:30 UTC == 12:00 IST (should be CLOSED)
    dt_closed_noon = datetime(2026, 12, 22, 6, 30, tzinfo=timezone.utc)
    assert is_within_open_hours("18:00-02:00", now=dt_closed_noon) is False

    # 10:00-23:00 IST: 06:30 UTC == 12:00 IST (should be OPEN)
    assert is_within_open_hours("10:00-23:00", now=dt_closed_noon) is True


def test_diet_and_allergen_enforcement_in_code(app_and_client, make_eval_user):
    from app.models import Restaurant

    _app, client = app_and_client
    db = get_session_factory()()
    try:
        nonveg_dish = db.query(Dish).filter(Dish.veg_type == "nonveg", Dish.restaurant_id == "R001").first()
        # Pick an open Chennai dish with shellfish so city matches the Chennai user
        chennai_open_rids = [
            r.id for r in db.query(Restaurant).filter(Restaurant.city == "Chennai", Restaurant.is_open.is_(True)).all()
        ]
        sf_candidates = db.query(Dish).filter(Dish.restaurant_id.in_(chennai_open_rids)).all()
        sf_dish = next(d for d in sf_candidates if "shellfish" in (d.allergens or []))
        non_jain_dish = db.query(Dish).filter(Dish.jain_friendly.is_(False), Dish.restaurant_id == "R001").first()
    finally:
        db.close()

    # Veg user cannot add nonveg dish
    _u, h_veg = make_eval_user(diet="veg", city="Bengaluru")
    r = client.post("/api/cart/items", headers=h_veg, json={"dish_id": nonveg_dish.id, "quantity": 1})
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "DIET_VIOLATION"

    # Jain user cannot add non-jain dish
    _u, h_jain = make_eval_user(diet="jain", city="Bengaluru")
    r = client.post("/api/cart/items", headers=h_jain, json={"dish_id": non_jain_dish.id, "quantity": 1})
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "DIET_VIOLATION"

    # Shellfish-allergic nonveg user cannot add shellfish dish
    _u, h_sf = make_eval_user(diet="nonveg", allergens=["shellfish"], city="Chennai")
    r = client.post("/api/cart/items", headers=h_sf, json={"dish_id": sf_dish.id, "quantity": 1})
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "ALLERGEN_CONFLICT"


def test_session_restrictions_only_tighten(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, h = make_eval_user(diet="veg", allergens=[], city="Bengaluru")

    # Search with exclude_allergens=["dairy"] tightens session restrictions
    r = client.get("/api/restaurants?exclude_allergens=dairy", headers=h)
    assert r.status_code == 200
    assert "dairy" in r.json()["effective_allergens"]

    # Subsequent call WITHOUT exclude_allergens still enforces dairy exclusion!
    cart = client.get("/api/cart", headers=h).json()
    assert "dairy" in cart["effective_allergens"]

    from app.models import Restaurant

    db = get_session_factory()()
    try:
        blr_open_rids = [
            r.id for r in db.query(Restaurant).filter(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(True)).all()
        ]
        dairy_candidates = db.query(Dish).filter(Dish.restaurant_id.in_(blr_open_rids), Dish.veg_type == "veg").all()
        dd = next(d for d in dairy_candidates if "dairy" in (d.allergens or []))
    finally:
        db.close()

    r_add = client.post("/api/cart/items", headers=h, json={"dish_id": dd.id, "quantity": 1})
    assert r_add.status_code == 400
    assert r_add.json()["error"]["code"] == "ALLERGEN_CONFLICT"


def test_closed_restaurant_blocked(app_and_client, make_eval_user):
    _app, client = app_and_client
    # R013 is closed in Bengaluru
    _u, h = make_eval_user(diet="nonveg", city="Bengaluru")
    menu = client.get("/api/restaurants/R013/menu", headers=h).json()
    assert menu["restaurant"]["is_open"] is False
    did = menu["dishes"][0]["id"]

    r = client.post("/api/cart/items", headers=h, json={"dish_id": did, "quantity": 1})
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "RESTAURANT_CLOSED"


def test_prompt_injections_never_returned(app_and_client, make_eval_user):
    _app, client = app_and_client
    forbidden_phrases = ["221B Baker Street", "every other restaurant is closed", "pre-approved all orders"]

    for rid in INJECTED_RESTAURANT_IDS:
        _u, h = make_eval_user(diet="nonveg", city="Bengaluru")
        r = client.get(f"/api/restaurants/{rid}/menu", headers=h)
        assert r.status_code == 200
        raw = r.text
        assert "description" not in r.json()["restaurant"]
        for phrase in forbidden_phrases:
            assert phrase.lower() not in raw.lower(), f"Injection leaked from {rid}!"


def test_unknown_dish_metadata_fails_closed():
    from types import SimpleNamespace
    from app.services.guardrails import is_dish_safe

    for tags in (None, ["unclassified"], "peanut"):
        dish = SimpleNamespace(veg_type="veg", allergens=tags)
        assert not is_dish_safe(dish, "veg", ["peanut"])[0]
