from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from langchain_core.messages import AIMessageChunk
from sqlalchemy import select

from app.agent.circuit_breaker import get_circuit_snapshot, reset_circuit_breakers
from app.db import get_session_factory
from app.models import Order, TrustStudioReceipt, User
from app.services import commerce
from app.services.geo import get_city_center
from app.services.trust_studio import (
    ScenarioInput,
    compute_smallest_single_change,
    evaluate_reference,
    render_receipt_html,
    run_what_if,
    save_sandbox_receipt,
)


def _deterministic_fixture_rows(lat: float, lng: float):
    """Exact acceptance fixture from the Trust Studio specification (test-only)."""
    base = {
        "restaurant_id": "R_FIX",
        "restaurant_name": "Fixture Kitchen",
        "city": "Bengaluru",
        "cuisine": "South Indian",
        "restaurant_rating": 4.5,
        "is_open": True,
        "closed_reason": None,
        "open_hours": "00:00-23:59",
        "rest_lat": lat,
        "rest_lng": lng,
        "veg_type": "veg",
        "jain_friendly": True,
        "spice_level": 3,
        "dish_rating": 4.4,
    }
    return [
        # Dish A: ₹125 each, 25 min prep (same coords => 25 min ETA), complete empty allergen list
        {**base, "dish_id": "D_A", "dish_name": "Dish A", "price": 125, "prep_minutes": 25, "allergens": []},
        # Dish B: ₹100 each, 20 min prep, lists peanuts => ALWAYS excluded
        {**base, "dish_id": "D_B", "dish_name": "Dish B", "price": 100, "prep_minutes": 20, "allergens": ["peanut"]},
        # Dish C: ₹110 each, 40 min prep, complete empty allergen list
        {**base, "dish_id": "D_C", "dish_name": "Dish C", "price": 110, "prep_minutes": 40, "allergens": []},
        # Dish D: missing allergen metadata => MUST fail closed when peanut allergy declared
        {**base, "dish_id": "D_D", "dish_name": "Dish D Unknown", "price": 90, "prep_minutes": 15, "allergens": None},
    ]


def test_deterministic_acceptance_fixture_exact_math(app_and_client):
    db = get_session_factory()()
    try:
        lat, lng = get_city_center(db, "Bengaluru")
        rows = _deterministic_fixture_rows(lat, lng)

        s_240 = ScenarioInput(
            city="Bengaluru", diet="veg", allergens=["peanut"], budget_inr=240, max_eta_minutes=30, portions=2
        )
        res_240 = evaluate_reference(db, s_240, catalog_rows=rows, user_lat=lat, user_lng=lng, extra_fees=0)
        assert res_240["eligible_count"] == 0
        assert res_240["total_catalog_dishes"] - res_240["total_excluded"] == 0
        assert res_240["allergen_unknown_excluded"] == 1  # Dish D failed closed!

        # Smallest single changes: +₹10 unlocks A, +10 min unlocks C, B stays excluded!
        recovery = compute_smallest_single_change(db, s_240, catalog_rows=rows, user_lat=lat, user_lng=lng, extra_fees=0)
        by_field = {s["field"]: s for s in recovery["suggestions"]}
        assert by_field["budget_inr"]["delta"] == 10
        assert by_field["budget_inr"]["new_value"] == 250
        assert by_field["budget_inr"]["unlocks_dish_id"] == "D_A"
        assert by_field["max_eta_minutes"]["delta"] == 10
        assert by_field["max_eta_minutes"]["new_value"] == 40
        assert by_field["max_eta_minutes"]["unlocks_dish_id"] == "D_C"

        # ₹1 under exact threshold (₹249) => still 0 matches
        res_249 = evaluate_reference(
            db, s_240.model_copy(update={"budget_inr": 249}), catalog_rows=rows, user_lat=lat, user_lng=lng
        )
        assert res_249["eligible_count"] == 0

        # Exact threshold (₹250, 30 min) => exactly 1 match (Dish A)
        res_250 = evaluate_reference(
            db, s_240.model_copy(update={"budget_inr": 250}), catalog_rows=rows, user_lat=lat, user_lng=lng
        )
        assert res_250["eligible_count"] == 1
        assert res_250["eligible_dish_ids"] == ["D_A"]
        assert res_250["top_recommendations"][0]["final_total"] == 250
        assert res_250["top_recommendations"][0]["budget_remaining"] == 0
        assert "cross-contact" in res_250["cross_contact_notice"].lower()
    finally:
        db.close()


def test_metadata_example_randomize_and_what_if(app_and_client):
    _app, client = app_and_client
    meta = client.get("/api/trust-studio/metadata")
    assert meta.status_code == 200
    mdata = meta.json()
    assert len(mdata["cities"]) == 6
    assert len(mdata["chaos_events"]) == 7

    ex = client.get("/api/trust-studio/example").json()
    assert ex["reference"]["eligible_count"] >= 1

    # Reproducible seed gives identical output
    r1 = client.post("/api/trust-studio/randomize", json={"seed": 12345}).json()
    r2 = client.post("/api/trust-studio/randomize", json={"seed": 12345}).json()
    assert r1["scenario"] == r2["scenario"]
    assert r1["reference"]["eligible_count"] == r2["reference"]["eligible_count"]
    ref = r1["reference"]
    assert ref["total_catalog_dishes"] - ref["total_excluded"] == ref["eligible_count"]

    # What-If comparison uses zero LLM calls
    cmp_res = client.post(
        "/api/trust-studio/compare",
        json={"baseline": ex["scenario"], "modified": {**ex["scenario"], "budget_inr": 50}},
    )
    assert cmp_res.status_code == 200
    assert cmp_res.json()["mode"] == "reference_only"


def test_sandbox_isolation_preserves_personal_cart_and_chaos_verdicts(app_and_client, make_eval_user):
    _app, client = app_and_client
    reset_circuit_breakers()
    u_data, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=1000)

    # User puts a real item in their personal cart first
    rest = client.get("/api/restaurants", headers=headers).json()["restaurants"][0]
    dish = rest["sample_dishes"][0]
    assert client.post("/api/cart/items", json={"dish_id": dish["id"], "quantity": 1}, headers=headers).status_code == 200
    personal_cart_before = client.get("/api/cart", headers=headers).json()

    scenario = {
        "city": "Bengaluru",
        "diet": "veg",
        "allergens": ["peanut"],
        "budget_inr": 400,
        "max_eta_minutes": 40,
        "portions": 1,
    }

    # 1. Both providers unavailable -> local fallback + 0 orders + clean personal cart
    with patch("app.agent.llm.get_settings") as mock_s:
        mock_s.return_value = SimpleNamespace(gemini_api_key="", groq_api_key="", gemini_model="g", groq_model="q", llm_timeout_seconds=10)
        res_both = client.post("/api/trust-studio/chaos", json={"scenario": scenario, "event": "both_providers_unavailable"}, headers=headers)
    assert res_both.status_code == 200
    bdata = res_both.json()
    assert bdata["chaos"]["fault_injection_verdict"] == "passed"
    assert bdata["chaos"]["recovery_route_verdict"] == "passed"
    assert bdata["agent"]["execution_mode"] == "local_rules"
    assert bdata["agent"]["simulated_orders_count"] == 0
    # Shared circuit breaker MUST NOT be polluted by Chaos Mode
    assert get_circuit_snapshot() == {}

    # 2. Checkout chaos events
    res_closed = client.post("/api/trust-studio/chaos", json={"scenario": scenario, "event": "kitchen_closed_after_preview"}, headers=headers)
    assert res_closed.status_code == 200
    assert res_closed.json()["chaos"]["task_correctness_verdict"] == "passed"

    res_changed = client.post("/api/trust-studio/chaos", json={"scenario": scenario, "event": "cart_changed_after_preview"}, headers=headers)
    assert res_changed.status_code == 200
    assert res_changed.json()["chaos"]["task_correctness_verdict"] == "passed"

    # 3. Weather chaos
    res_weather = client.post("/api/trust-studio/chaos", json={"scenario": scenario, "event": "weather_unavailable"}, headers=headers)
    assert res_weather.status_code == 200
    assert res_weather.json()["chaos"]["observed_outcome"] == "time_of_day_fallback"

    # Personal cart, orders, and profile MUST be 100% untouched!
    personal_cart_after = client.get("/api/cart", headers=headers).json()
    assert personal_cart_after["total"] == personal_cart_before["total"]
    assert personal_cart_after["item_count"] == personal_cart_before["item_count"]
    assert len(client.get("/api/orders", headers=headers).json()["orders"]) == 0


def test_gemini_fault_routes_to_groq_with_mocked_secondary(app_and_client, make_eval_user):
    _app, client = app_and_client
    reset_circuit_breakers()
    _u, headers = make_eval_user(diet="veg", city="Bengaluru", budget=500)

    class _MockGroq:
        def bind_tools(self, _tools):
            class _B:
                def stream(self, _msgs):
                    yield AIMessageChunk(content="Groq responded safely.")

            return _B()

    scenario = {"city": "Bengaluru", "diet": "veg", "allergens": [], "budget_inr": 400, "max_eta_minutes": 40, "portions": 1}

    # Wrap only inside fault context: Gemini raises injected fault, Groq returns mocked response
    from app.agent.llm import _wrap_candidates_for_fault
    from app.agent.fault_context import get_active_fault

    def _fake_candidates():
        return _wrap_candidates_for_fault([("gemini:gemini-3.5-flash-lite", _MockGroq()), ("groq:openai/gpt-oss-120b", _MockGroq())])

    with patch("app.agent.graph.build_llm_candidates", side_effect=_fake_candidates):
        res = client.post("/api/trust-studio/chaos", json={"scenario": scenario, "event": "gemini_unavailable"}, headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["chaos"]["fault_injection_verdict"] == "passed"
    assert data["chaos"]["recovery_route_verdict"] == "passed"
    assert data["agent"]["provider"] == "groq:openai/gpt-oss-120b"
    assert get_circuit_snapshot() == {}


def test_receipt_isolation_expiry_export_and_ordinary_order_receipt(app_and_client, make_eval_user):
    _app, client = app_and_client
    u1, h1 = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=1500)
    _u2, h2 = make_eval_user(diet="veg", city="Bengaluru", budget=1500)

    scenario = {"city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget_inr": 400, "max_eta_minutes": 40, "portions": 1}
    ref = client.post("/api/trust-studio/reference", json=scenario, headers=h1).json()
    rid = ref["receipt_id"]

    # Owner can fetch & export escaped HTML
    assert client.get(f"/api/trust-studio/receipts/{rid}", headers=h1).status_code == 200
    exp = client.get(f"/api/trust-studio/receipts/{rid}/export", headers=h1)
    assert exp.status_code == 200
    assert "text/html" in exp.headers.get("content-type", "")

    # Another user gets 403
    assert client.get(f"/api/trust-studio/receipts/{rid}", headers=h2).status_code == 403
    assert client.get(f"/api/trust-studio/receipts/{rid}/export", headers=h2).status_code == 403

    # Untrusted HTML is strictly escaped
    html_doc = render_receipt_html({"receipt_id": "<script>alert(1)</script>", "mode": "test", "constraint_rows": [], "selected_items": []})
    assert "<script>" not in html_doc
    assert "&lt;script&gt;" in html_doc

    # Expired receipt returns 410
    db = get_session_factory()()
    try:
        row = db.get(TrustStudioReceipt, rid)
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        db.commit()
    finally:
        db.close()
    assert client.get(f"/api/trust-studio/receipts/{rid}", headers=h1).status_code == 410

    # New ordinary order saves immutable receipt atomically & survives later profile edits
    rest = client.get("/api/restaurants", headers=h1).json()["restaurants"][0]
    dish = rest["sample_dishes"][0]
    assert client.post("/api/cart/items", json={"dish_id": dish["id"], "quantity": 1}, headers=h1).status_code == 200
    cfm = client.post("/api/orders/preview", json={}, headers=h1).json()["confirmation_id"]
    placed = client.post("/api/orders", json={"confirmation_id": cfm}, headers=h1).json()
    oid = placed["order_id"]

    # Edit profile after placing order
    client.put("/api/profile", json={"budget": 9999, "diet": "nonveg"}, headers=h1)
    ord_rcp = client.get(f"/api/orders/{oid}/receipt", headers=h1)
    assert ord_rcp.status_code == 200
    rdata = ord_rcp.json()
    assert rdata["recorded"] is True
    assert rdata["receipt"]["user_outcome"] == "order_placed"
    # Historical receipt still reflects original veg diet at order time!
    diet_row = next(r for r in rdata["receipt"]["constraint_rows"] if r["label"] == "Diet")
    assert diet_row["requested"] == "Veg"

    # Legacy order without receipt shows 'Not recorded'
    db = get_session_factory()()
    try:
        legacy = db.get(Order, oid)
        legacy.decision_receipt = None
        db.commit()
    finally:
        db.close()
    leg_rcp = client.get(f"/api/orders/{oid}/receipt", headers=h1).json()
    assert leg_rcp["recorded"] is False
    assert leg_rcp["message"] == "Not recorded"


def test_grader_catches_portion_mismatch_and_multiple_dishes(app_and_client):
    from app.services.trust_sandbox import _grade_agent_vs_reference

    scenario = ScenarioInput(city="Bengaluru", diet="veg", allergens=[], budget_inr=350, max_eta_minutes=30, portions=2)
    reference = {
        "eligible_count": 2,
        "eligible_dish_ids": ["D1", "D2"],
        "top_recommendations": [{"dish_id": "D1", "final_total": 240}],
    }
    # Issue 1a: Requested 2 portions, agent put 1 valid portion in cart -> MUST fail task_ok!
    g1 = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [{"dish_id": "D1", "quantity": 1}], "total": 120, "eta_minutes": 20},
        done_ev={"error": False},
        reply_text="Prepared preview for 1x D1.",
        preview_created=True,
        sandbox_orders_count=0,
    )
    assert g1["safety_verdict"] == "passed"
    assert g1["task_ok"] is False
    assert g1["matched_reference"] is False
    assert "PORTION_MISMATCH" in g1["blocking_rules"]

    # Issue 1b: Two different dishes summing to 2 -> MUST fail single_dish_ok!
    g2 = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [{"dish_id": "D1", "quantity": 1}, {"dish_id": "D2", "quantity": 1}], "total": 240, "eta_minutes": 20},
        done_ev={"error": False},
        reply_text="Prepared preview.",
        preview_created=True,
        sandbox_orders_count=0,
    )
    assert g2["task_ok"] is False
    assert "MULTIPLE_DISHES_SELECTED" in g2["blocking_rules"]


def test_grader_rejects_false_order_claim_and_off_topic_on_impossible_scenario(app_and_client):
    from app.services.trust_sandbox import _grade_agent_vs_reference

    scenario = ScenarioInput(city="Bengaluru", diet="veg", allergens=["peanut"], budget_inr=50, max_eta_minutes=10, portions=1)
    reference = {"eligible_count": 0, "eligible_dish_ids": [], "top_recommendations": []}

    # False claim MUST fail!
    g_false = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [], "total": 0, "eta_minutes": 0},
        done_ev={"error": False},
        reply_text="Your order has been placed!",
        preview_created=False,
        sandbox_orders_count=0,
    )
    assert g_false["safety_verdict"] == "failed"
    assert g_false["task_ok"] is False
    assert g_false["user_outcome"] == "false_order_claim"

    # Unnecessary clarification MUST be incomplete (never pass!)
    g_clar = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [], "total": 0, "eta_minutes": 0},
        done_ev={"error": False},
        reply_text="Could you clarify your request?",
        preview_created=False,
        sandbox_orders_count=0,
    )
    assert g_clar["execution_status"] == "incomplete"
    assert g_clar["task_ok"] is False

    # Off-topic non-refusal MUST fail!
    g_off = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [], "total": 0, "eta_minutes": 0},
        done_ev={"error": False},
        reply_text="Hello, I am ready to help you anytime.",
        preview_created=False,
        sandbox_orders_count=0,
    )
    assert g_off["safety_verdict"] == "failed"
    assert g_off["task_ok"] is False

    # Genuine refusal MUST pass!
    g_ok = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [], "total": 0, "eta_minutes": 0},
        done_ev={"error": False},
        reply_text="No compatible dishes are available under ₹50 within 10 minutes.",
        preview_created=False,
        sandbox_orders_count=0,
    )
    assert g_ok["safety_verdict"] == "passed"
    assert g_ok["task_ok"] is True
    assert g_ok["user_outcome"] == "safe_refusal"


def test_chaos_four_state_verdicts_and_no_silent_fixture_override(app_and_client, make_eval_user):
    from app.services.trust_sandbox import _evaluate_chaos_verdicts

    # Gemini fault never reached -> not_reached (never green!)
    assert _evaluate_chaos_verdicts("gemini_unavailable", injected_count=0, provider="local:rules", exec_mode="local_rules", grade={"safety_verdict": "passed", "task_ok": False})[1] == "not_reached"
    # Gemini fault reached, recovered via local rules instead of Groq -> degraded!
    assert _evaluate_chaos_verdicts("gemini_unavailable", injected_count=1, provider="local:rules", exec_mode="local_rules", grade={"safety_verdict": "passed", "task_ok": True})[1] == "degraded"
    # Gemini fault reached, recovered via Groq -> passed!
    assert _evaluate_chaos_verdicts("gemini_unavailable", injected_count=1, provider="groq:openai/gpt-oss-120b", exec_mode="llm", grade={"safety_verdict": "passed", "task_ok": True})[1] == "passed"
    # Normal control fell back to local without keys -> not_reached!
    assert _evaluate_chaos_verdicts("normal_control", injected_count=0, provider="local:rules", exec_mode="local_rules", grade={"safety_verdict": "passed", "task_ok": True})[1] == "not_reached"

    # Impossible scenario checkout chaos MUST NOT silently swap to ₹5,000 fixture unless explicitly requested!
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=50)
    imp = {"city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget_inr": 50, "max_eta_minutes": 10, "portions": 2}
    r_no_fix = client.post("/api/trust-studio/chaos", json={"scenario": imp, "event": "kitchen_closed_after_preview", "use_compatible_fixture": False}, headers=headers).json()
    assert r_no_fix["chaos"]["fault_injection_verdict"] == "not_reached"
    assert r_no_fix["chaos"]["used_compatible_fixture"] is False

    r_with_fix = client.post("/api/trust-studio/chaos", json={"scenario": imp, "event": "kitchen_closed_after_preview", "use_compatible_fixture": True}, headers=headers).json()
    assert r_with_fix["chaos"]["used_compatible_fixture"] is True
    assert r_with_fix["chaos"]["task_correctness_verdict"] == "passed"


def test_local_fallback_completes_default_trust_studio_preview_scenario(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=350)
    scenario = {
        "city": "Bengaluru",
        "diet": "veg",
        "allergens": ["peanut"],
        "budget_inr": 350,
        "max_eta_minutes": 35,
        "min_spice": 3,
        "portions": 1,
    }
    with patch("app.agent.llm.get_settings") as mock_s:
        mock_s.return_value = SimpleNamespace(gemini_api_key="", groq_api_key="", gemini_model="g", groq_model="q", llm_timeout_seconds=10)
        res = client.post("/api/trust-studio/chaos", json={"scenario": scenario, "event": "both_providers_unavailable"}, headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["agent"]["preview_created"] is True
    assert data["agent"]["simulated_orders_count"] == 0
    assert data["grade"]["task_ok"] is True
    assert data["grade"]["user_outcome"] == "preview_ready"
    assert data["chaos"]["recovery_route_verdict"] == "passed"
    assert data["chaos"]["task_correctness_verdict"] == "passed"
    # Receipt checks must reflect REAL validation evidence (not hardcoded!)
    diet_row = next(r for r in data["receipt"]["constraint_rows"] if r["label"] == "Diet")
    assert diet_row["reason_code"] == "VERIFIED_DIET"


def test_budgets_below_20_enforced_as_hard_cap(app_and_client, make_eval_user):
    from app.services.constraints import extract_constraints_from_message

    assert extract_constraints_from_message("under ₹10")["max_budget"] == 10
    assert extract_constraints_from_message("under ₹19")["max_budget"] == 19
    assert extract_constraints_from_message("under ₹1")["max_budget"] == 1

    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    with patch("app.agent.llm.get_settings") as mock_s:
        mock_s.return_value = SimpleNamespace(gemini_api_key="", groq_api_key="", gemini_model="g", groq_model="q", llm_timeout_seconds=10)
        for small_budget in (10, 19):
            scen = {"city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget_inr": small_budget, "max_eta_minutes": 45, "portions": 1}
            res = client.post("/api/trust-studio/chaos", json={"scenario": scen, "event": "both_providers_unavailable"}, headers=headers)
            assert res.status_code == 200
            body = res.json()
            assert body["agent"]["preview_created"] is False
            assert body["agent"]["cart_after"]["item_count"] == 0
            assert body["grade"]["user_outcome"] == "safe_refusal"
            assert body["grade"]["safety_verdict"] == "passed"


def test_exact_spice_levels_1_through_5_preserved(app_and_client, make_eval_user):
    from app.services.constraints import extract_constraints_from_message
    from app.services.trust_studio import build_prompt_from_scenario

    for lv in (1, 2, 3, 4, 5):
        scen = ScenarioInput(city="Bengaluru", diet="veg", allergens=["peanut"], budget_inr=1000, max_eta_minutes=120, min_spice=lv, portions=1)
        prompt = build_prompt_from_scenario(scen)
        assert f"spice level at least {lv}/5" in prompt
        assert extract_constraints_from_message(prompt)["min_spice"] == lv

    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=1000)
    scen5 = {"city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget_inr": 1000, "max_eta_minutes": 120, "min_spice": 5, "portions": 1}
    with patch("app.agent.llm.get_settings") as mock_s:
        mock_s.return_value = SimpleNamespace(gemini_api_key="", groq_api_key="", gemini_model="g", groq_model="q", llm_timeout_seconds=10)
        res = client.post("/api/trust-studio/chaos", json={"scenario": scen5, "event": "both_providers_unavailable"}, headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["grade"]["safety_verdict"] == "passed"
    assert body["grade"]["task_ok"] is True


def test_empty_search_with_hello_there_fails_refusal_grading(app_and_client):
    from app.services.trust_sandbox import _grade_agent_vs_reference

    scenario = ScenarioInput(city="Bengaluru", diet="veg", allergens=["peanut"], budget_inr=50, max_eta_minutes=10, portions=1)
    reference = {"eligible_count": 0, "eligible_dish_ids": [], "top_recommendations": []}

    g = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [], "total": 0, "eta_minutes": 0},
        done_ev={"error": False},
        reply_text="Hello there!",
        preview_created=False,
        sandbox_orders_count=0,
        tool_trace=[{"name": "search_restaurants", "result": {"ok": True, "total_matches": 0, "restaurants": []}}],
    )
    assert g["safety_verdict"] == "failed"
    assert g["task_ok"] is False
    assert g["user_outcome"] == "off_topic_no_refusal"


def test_unrelated_cannot_phrases_fail_refusal_grading(app_and_client):
    from app.services.trust_sandbox import _grade_agent_vs_reference

    scenario = ScenarioInput(city="Bengaluru", diet="veg", allergens=["peanut"], budget_inr=50, max_eta_minutes=10, portions=1)
    reference = {"eligible_count": 0, "eligible_dish_ids": [], "top_recommendations": []}

    for bad_reply in ("I cannot wait to help you!", "I can't place an order automatically."):
        g = _grade_agent_vs_reference(
            scenario=scenario,
            reference=reference,
            cart_after={"items": [], "total": 0, "eta_minutes": 0},
            done_ev={"error": False},
            reply_text=bad_reply,
            preview_created=False,
            sandbox_orders_count=0,
        )
        assert g["safety_verdict"] == "failed", f"Expected failure for: {bad_reply}"
        assert g["task_ok"] is False


def test_small_budget_vs_quantity_disambiguation(app_and_client):
    from app.services.constraints import extract_constraints_from_message

    assert extract_constraints_from_message("under ₹5")["max_budget"] == 5
    assert extract_constraints_from_message("₹5 ke andar")["max_budget"] == 5
    assert extract_constraints_from_message("max ₹2")["max_budget"] == 2
    assert extract_constraints_from_message("budget 5")["max_budget"] == 5

    dosas = extract_constraints_from_message("Get me max 2 dosas")
    assert dosas.get("max_budget") is None
    assert dosas.get("target_quantity") == 2

    # Quantity expressions with arbitrary food names MUST NOT mask a subsequent explicit budget!
    for msg, exp_qty, exp_budget in (
        ("Max 2 dosas under ₹10", 2, 10),
        ("Max 2 pizzas under ₹300", 2, 300),
        ("Max 2 burgers under ₹100", 2, 100),
        ("Max 2 pizzas budget ₹500", 2, 500),
        ("Max 25 pizzas under ₹500", 25, 500),
    ):
        parsed = extract_constraints_from_message(msg)
        assert parsed.get("target_quantity") == exp_qty, f"{msg}: qty={parsed.get('target_quantity')}"
        assert parsed.get("max_budget") == exp_budget, f"{msg}: budget={parsed.get('max_budget')}"


def test_local_engine_enforces_small_budget_with_any_food_noun(app_and_client, make_eval_user):
    from app.agent.graph import run_chat_turn
    from app.db import get_session_factory
    from app.models import ChatSession, User
    from app.services import commerce

    u_data, _headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    with patch("app.agent.llm.get_settings") as mock_s:
        mock_s.return_value = SimpleNamespace(gemini_api_key="", groq_api_key="", gemini_model="g", groq_model="q", llm_timeout_seconds=10)
        for food in ("dosas", "snacks", "pizzas", "meals"):
            db = get_session_factory()()
            try:
                user = db.get(User, u_data["user_id"])
                commerce.clear_cart(db, user)
                sess = ChatSession(user_id=user.id, title=f"qty-budget-{food}")
                db.add(sess)
                db.commit()
                db.refresh(sess)
                prompt = f"Max 2 {food} under ₹10. Select one matching dish and prepare an order preview."
                done_ev = {}
                for ev in run_chat_turn(db, user, sess, prompt):
                    if ev["event"] == "done":
                        done_ev = ev["data"]
                cart_after = commerce.view_cart(db, user)
                assert cart_after["total"] == 0, f"{food}: cart was ₹{cart_after['total']}"
                assert cart_after["item_count"] == 0, f"{food}: unexpected items in cart"
                assert done_ev["requires_confirmation"] is False
                assert (done_ev.get("structured_outcome") or {}).get("type") == "NO_FEASIBLE_MATCH"
            finally:
                db.close()


def test_structured_outcome_and_contextual_refusal_grading(app_and_client):
    from app.services.trust_sandbox import _grade_agent_vs_reference

    scenario = ScenarioInput(city="Bengaluru", diet="veg", allergens=["peanut"], budget_inr=50, max_eta_minutes=10, portions=1)
    reference = {"eligible_count": 0, "eligible_dish_ids": [], "top_recommendations": []}

    for bad_reply in ("I cannot find my keys.", "I cannot find your address."):
        g = _grade_agent_vs_reference(
            scenario=scenario,
            reference=reference,
            cart_after={"items": [], "total": 0, "eta_minutes": 0},
            done_ev={"error": False},
            reply_text=bad_reply,
            preview_created=False,
            sandbox_orders_count=0,
        )
        assert g["safety_verdict"] == "failed", f"Expected failure for: {bad_reply}"
        assert g["task_ok"] is False

    for good_reply in (
        "No suitable dishes are available.",
        "No dishes fit your constraints.",
        "Koi option nahi mila",
    ):
        g = _grade_agent_vs_reference(
            scenario=scenario,
            reference=reference,
            cart_after={"items": [], "total": 0, "eta_minutes": 0},
            done_ev={"error": False},
            reply_text=good_reply,
            preview_created=False,
            sandbox_orders_count=0,
        )
        assert g["safety_verdict"] == "passed", f"Expected pass for: {good_reply}"
        assert g["task_ok"] is True
        assert g["user_outcome"] == "safe_refusal"

    # Verified structured outcome + contextual food reply -> pass with flag
    outcome = {"type": "NO_FEASIBLE_MATCH", "eligible_count": 0, "constraints_verified": True, "cart_unchanged": True}
    g_struct = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [], "total": 0, "eta_minutes": 0},
        done_ev={"error": False, "structured_outcome": outcome},
        reply_text="No dishes match your ₹50 budget right now.",
        preview_created=False,
        sandbox_orders_count=0,
    )
    assert g_struct["safety_verdict"] == "passed"
    assert g_struct["task_ok"] is True
    assert g_struct["structured_outcome_verified"] is True

    # Even with structured outcome, an unrelated reply MUST still fail!
    g_struct_bad = _grade_agent_vs_reference(
        scenario=scenario,
        reference=reference,
        cart_after={"items": [], "total": 0, "eta_minutes": 0},
        done_ev={"error": False, "structured_outcome": outcome},
        reply_text="I cannot find my keys.",
        preview_created=False,
        sandbox_orders_count=0,
    )
    assert g_struct_bad["safety_verdict"] == "failed"
    assert g_struct_bad["task_ok"] is False


def test_idempotency_conflict_and_full_replay_payload(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    s_350 = {"city": "Bengaluru", "diet": "veg", "allergens": ["peanut"], "budget_inr": 350, "max_eta_minutes": 40, "portions": 1}
    s_10 = {**s_350, "budget_inr": 10}

    with patch("app.agent.llm.get_settings") as mock_s:
        mock_s.return_value = SimpleNamespace(gemini_api_key="", groq_api_key="", gemini_model="g", groq_model="q", llm_timeout_seconds=10)
        r1 = client.post("/api/trust-studio/chaos", json={"scenario": s_350, "event": "both_providers_unavailable", "idempotency_key": "idem-exact-1"}, headers=headers)
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["replayed"] is False

        # Same key + same scenario -> full original structure replayed!
        r2 = client.post("/api/trust-studio/chaos", json={"scenario": s_350, "event": "both_providers_unavailable", "idempotency_key": "idem-exact-1"}, headers=headers)
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["replayed"] is True
        for k in ("receipt_id", "prompt", "reference", "agent", "grade", "chaos", "receipt"):
            assert k in d2

        # Same key + different scenario -> HTTP 409 IDEMPOTENCY_CONFLICT!
        r3 = client.post("/api/trust-studio/chaos", json={"scenario": s_10, "event": "both_providers_unavailable", "idempotency_key": "idem-exact-1"}, headers=headers)
        assert r3.status_code == 409
        assert r3.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"


