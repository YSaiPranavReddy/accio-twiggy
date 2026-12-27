from __future__ import annotations

from app.db import get_session_factory
from app.models import ChatSession, User
from app.services.constraints import (
    build_constraints_snapshot,
    extract_constraints_from_message,
    merge_session_constraints,
)


def test_explainable_recommendations_filters_first_and_ranks(app_and_client, make_eval_user):
    _app, client = app_and_client
    _u, h = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)

    r = client.get(
        "/api/recommendations?min_spice=4&max_price=300&max_eta=30&limit=4",
        headers=h,
    )
    assert r.status_code == 200, r.text
    data = r.json()
    recs = data["recommendations"]
    assert len(recs) > 0

    # Ranked deterministically descending by score
    scores = [c["score"] for c in recs]
    assert scores == sorted(scores, reverse=True)

    for card in recs:
        # Mandatory safety filters verified on EVERY card
        assert card["veg_type"] == "veg"
        assert "peanut" not in card["allergens"]
        assert card["unit_price"] <= 300
        assert card["eta_minutes"] <= 30
        assert card["spice_level"] >= 4
        # Data-computed explanation fields present
        assert len(card["checks"]) >= 4
        assert all(chk["passed"] is True for chk in card["checks"])
        assert card["why_picked"]
        assert set(card["score_breakdown"].keys()) == {
            "dish_rating",
            "restaurant_rating",
            "speed",
            "value",
            "spice_match",
            "past_orders",
        }


def test_constraint_tracker_updates_locks_and_detects_conflict(app_and_client, make_eval_user):
    _app, client = app_and_client
    u_data, h = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)

    # Extract multi-turn conversational updates
    u1 = extract_constraints_from_message("Something spicy under ₹300 within 30 minutes")
    assert u1["max_budget"] == 300
    assert u1["max_eta"] == 30
    assert u1["spice_preference"] == "high"
    assert u1["min_spice"] == 4

    u2 = extract_constraints_from_message("Actually, make it two and keep everything under ₹400")
    assert u2["target_quantity"] == 2
    assert u2["max_budget"] == 400

    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        session = ChatSession(user_id=user.id, title="constraint-test")
        db.add(session)
        db.commit()
        db.refresh(session)

        changed = merge_session_constraints(db, user, session, {**u1, **u2})
        assert "target_quantity" in changed
        assert "max_budget" in changed

        snap = build_constraints_snapshot(db, user, session, recently_changed=changed)
        assert snap["diet"] == "veg"
        assert snap["diet_locked"] is True
        assert "peanut" in snap["allergens"]
        assert snap["allergens_locked"] is True
        assert snap["target_quantity"] == 2
        assert snap["max_budget"] == 400
        assert snap["budget_is_hard"] is True

        # Impossible combo (₹400 for 2 spicy veg dishes <=30m) should trigger a real conflict explanation!
        if snap["feasible_count"] == 0:
            assert snap["conflict"] is not None
            assert snap["conflict"]["has_conflict"] is True
            assert len(snap["conflict"]["suggestions"]) >= 1

        # Explicitly force impossible budget ₹50 to guarantee conflict detection works
        merge_session_constraints(db, user, session, {"max_budget": 50})
        snap2 = build_constraints_snapshot(db, user, session)
        assert snap2["feasible_count"] == 0
        assert snap2["conflict"]["has_conflict"] is True
        assert len(snap2["conflict"]["suggestions"]) >= 1
    finally:
        db.close()

    # REST endpoint works too
    r = client.get("/api/constraints", headers=h)
    assert r.status_code == 200
    assert r.json()["diet_locked"] is True


def test_evals_dashboard_api(app_and_client, monkeypatch, tmp_path):
    # Verify the packaged snapshots independently of optional local eval runs.
    from app.api import evals
    monkeypatch.setattr(evals, "REPO_ROOT", tmp_path)
    _app, client = app_and_client

    s = client.get("/api/evals/summary")
    assert s.status_code == 200
    sdata = s.json()
    assert "agent" in sdata["available_modes"]
    assert "guardrails" in sdata["available_modes"]

    agent_run = client.get("/api/evals/runs/agent")
    assert agent_run.status_code == 200
    adata = agent_run.json()
    assert adata["summary"]["total_cases"] == 39
    assert adata["summary"]["safety_pass_rate_pct"] == 100.0
    assert adata["summary"]["total_constraint_violations"] == 0
    assert len(adata["cases"]) == 39
    # Verify honest audit note attached to case 10
    c10 = next(c for c in adata["cases"] if c["id"] == "10")
    assert "audit_note" in c10

    g_run = client.get("/api/evals/runs/guardrails")
    assert g_run.status_code == 200
    assert g_run.json()["summary"]["total_cases"] == 54
    assert g_run.json()["summary"]["task_success_rate_pct"] is None

    bad = client.get("/api/evals/runs/invalid")
    assert bad.status_code == 400
