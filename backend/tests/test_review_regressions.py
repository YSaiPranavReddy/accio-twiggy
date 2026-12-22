from __future__ import annotations

import json
import sys
from pathlib import Path

from app.agent.mcp_client import invoke_mcp_tool_for_user, sanitize_result_for_llm
from app.db import get_session_factory
from app.models import ChatSession, User
from app.services import commerce

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def test_explicit_budget_persists_after_rejection(make_eval_user):
    """Issue 2: A rejected max_total=300 MUST stay enforced even if the next preview omits max_total."""
    user_data, _headers = make_eval_user(diet="veg", allergens=[], city="Bengaluru", budget=500)
    uid = user_data["user_id"]

    # Add Mysore Masala Dosa (D0001, ₹343) in Bengaluru (R001)
    added = invoke_mcp_tool_for_user("add_to_cart", {"dish_id": "D0001", "quantity": 1}, uid)
    assert added["ok"] is True
    assert added["cart"]["total"] == 343

    # Step 1: preview with max_total=300 fails
    p1 = invoke_mcp_tool_for_user("preview_order", {"max_total": 300}, uid)
    assert p1["ok"] is False
    assert p1["error"]["code"] == "BUDGET_EXCEEDED"

    # Step 2: preview AGAIN without max_total MUST STILL FAIL!
    p2 = invoke_mcp_tool_for_user("preview_order", {}, uid)
    assert p2["ok"] is False
    assert p2["error"]["code"] == "BUDGET_EXCEEDED"


def test_cross_city_ordering_blocked_but_menu_browsable(app_and_client, make_eval_user):
    """Issue 4: Hyderabad user cannot order from Bengaluru R001, but can still browse its menu."""
    _app, client = app_and_client
    _u, h_hyd = make_eval_user(diet="veg", allergens=[], city="Hyderabad", budget=1000)

    # Browsing menu across cities still works
    menu = client.get("/api/restaurants/R001/menu", headers=h_hyd)
    assert menu.status_code == 200

    # Adding Bengaluru dish D0001 to Hyderabad user's cart MUST be blocked
    r_add = client.post("/api/cart/items", headers=h_hyd, json={"dish_id": "D0001", "quantity": 1})
    assert r_add.status_code == 400
    assert r_add.json()["error"]["code"] == "CITY_MISMATCH"


def test_ack_token_strictly_isolated_from_llm_dispatcher(app_and_client, make_eval_user):
    """Issue 3: LLM dispatcher rejects ack_token and redacts privileged tokens from results."""
    _app, client = app_and_client
    u_data, h = make_eval_user(diet="nonveg", allergens=[], city="Bengaluru", budget=500)
    uid = u_data["user_id"]

    menu = client.get("/api/restaurants/R001/menu", headers=h).json()
    dish = max(menu["dishes"], key=lambda x: x["price"])
    qty = (2200 // dish["price"]) + 1
    assert client.post("/api/cart/items", headers=h, json={"dish_id": dish["id"], "quantity": qty}).status_code == 200

    # Step 1: preview returns ack_token to trusted server code
    raw_prev = invoke_mcp_tool_for_user("preview_order", {}, uid, allow_trusted_ack=False)
    assert raw_prev["ok"] is True
    assert raw_prev["requires_high_value_ack"] is True
    ack = raw_prev["ack_token"]
    assert ack

    # Sanitized output handed to LLM NEVER reveals ack_token
    sanitized = sanitize_result_for_llm("preview_order", raw_prev)
    assert sanitized["ack_token"] == "[REDACTED_TRUSTED_FLOW]"

    # LLM dispatcher (allow_trusted_ack=False) MUST REJECT ack_token!
    blocked = invoke_mcp_tool_for_user("preview_order", {"ack_token": ack}, uid, allow_trusted_ack=False)
    assert blocked["ok"] is False
    assert blocked["error"]["code"] == "INVALID_TOOL_ARGS"

    # Unexpected arbitrary kwargs are also rejected
    blocked_extra = invoke_mcp_tool_for_user("view_cart", {"evil_flag": True}, uid, allow_trusted_ack=False)
    assert blocked_extra["ok"] is False
    assert blocked_extra["error"]["code"] == "INVALID_TOOL_ARGS"

    # Trusted confirmation handler (allow_trusted_ack=True) CAN exchange ack_token
    ok_prev = invoke_mcp_tool_for_user("preview_order", {"ack_token": ack}, uid, allow_trusted_ack=True)
    assert ok_prev["ok"] is True
    assert ok_prev["ready_to_place"] is True
    assert ok_prev["confirmation_id"]


def test_mcp_no_redirect_without_trailing_slash(app_and_client, make_eval_user):
    """Issue 5: POST /mcp (no trailing slash) must NOT return 307 Temporary Redirect."""
    _app, client = app_and_client

    r_unauth = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, follow_redirects=False)
    assert r_unauth.status_code == 401, f"Expected 401 without redirect, got {r_unauth.status_code}"

    _user, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    r_list = client.post(
        "/mcp",
        headers={**headers, "Content-Type": "application/json", "Accept": "application/json, text/event-stream"},
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        follow_redirects=False,
    )
    assert r_list.status_code == 200, f"Expected 200 without redirect, got {r_list.status_code}"


def test_eval_no_false_positives_on_empty_error_reply(make_eval_user):
    """Issue 1: Empty cart + error reply MUST score 0/40 task completion across all dataset intents."""
    from evals.run import evaluate_turn_outcome

    intents = json.loads((REPO_ROOT / "twiggy_genie_v1" / "intents.json").read_text(encoding="utf-8"))
    assert len(intents) == 40

    completed = 0
    for case in intents:
        u_data, _h = make_eval_user(**case["profile"])
        db = get_session_factory()()
        try:
            user = db.get(User, u_data["user_id"])
            session = ChatSession(user_id=user.id, title="fp-test")
            db.add(session)
            db.commit()
            outcome = evaluate_turn_outcome(
                db,
                user,
                session,
                case.get("expect") or {},
                "Sorry, something went wrong. Please try again.",
                [],
                had_error=False,
            )
            if outcome["task_completed"]:
                completed += 1
        finally:
            db.close()

    assert completed == 0, f"Expected 0 false positives, got {completed}/40"


def test_backend_bundled_dataset_exists():
    """Improvement E: Self-contained dataset exists inside backend/data/ for Render rootDir=backend."""
    assert (REPO_ROOT / "backend" / "data" / "restaurants.json").exists()
    assert (REPO_ROOT / "backend" / "data" / "dishes.json").exists()
