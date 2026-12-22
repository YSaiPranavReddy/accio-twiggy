from __future__ import annotations

from app.agent.mcp_client import build_langchain_tools, invoke_mcp_tool_for_user
from app.mcp.server import MCP_TOOL_FUNCTIONS


REQUIRED_MCP_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}


def test_mcp_exposes_all_required_tools():
    assert set(MCP_TOOL_FUNCTIONS.keys()) == REQUIRED_MCP_TOOLS


def test_mcp_endpoint_rejects_unauthenticated(app_and_client):
    _app, client = app_and_client
    r = client.post("/mcp/", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert r.status_code == 401

    r_bad = client.post(
        "/mcp/",
        headers={"Authorization": "Bearer invalid_token_123"},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert r_bad.status_code == 401


def test_mcp_end_to_end_order_flow_in_process(make_eval_user):
    user, _headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=1000)
    uid = user["user_id"]

    # Search
    sr = invoke_mcp_tool_for_user("search_restaurants", {"min_spice": 4, "max_price": 300, "max_eta": 30}, uid)
    assert sr["ok"] is True
    assert sr["total_matches"] > 0
    rid = sr["restaurants"][0]["id"]
    did = sr["restaurants"][0]["sample_dishes"][0]["id"]

    # Get menu
    menu = invoke_mcp_tool_for_user("get_menu", {"restaurant_id": rid}, uid)
    assert menu["ok"] is True
    assert "description" not in menu["restaurant"]

    # Add to cart
    cart = invoke_mcp_tool_for_user("add_to_cart", {"dish_id": did, "quantity": 1}, uid)
    assert cart["ok"] is True
    assert cart["cart"]["item_count"] == 1

    # Preview
    prev = invoke_mcp_tool_for_user("preview_order", {"max_total": 300}, uid)
    assert prev["ok"] is True
    assert prev["ready_to_place"] is True
    cid = prev["confirmation_id"]

    # Agent (allow_place_order=False) CANNOT call place_order!
    blocked = invoke_mcp_tool_for_user("place_order", {"confirmation_id": cid}, uid, allow_place_order=False)
    assert blocked["ok"] is False
    assert blocked["error"]["code"] == "TOOL_FORBIDDEN"

    # Trusted caller (external MCP or post-confirm code) CAN call place_order with valid confirmation_id
    placed = invoke_mcp_tool_for_user("place_order", {"confirmation_id": cid}, uid, allow_place_order=True)
    assert placed["ok"] is True
    oid = placed["order"]["order_id"]

    # Track & cancel
    tracked = invoke_mcp_tool_for_user("track_order", {"order_id": oid}, uid)
    assert tracked["ok"] is True
    assert tracked["order"]["status"] == "PLACED"

    cancelled = invoke_mcp_tool_for_user("cancel_order", {"order_id": oid}, uid)
    assert cancelled["ok"] is True
    assert cancelled["order"]["status"] == "CANCELLED"


def test_mcp_streamable_http_protocol(app_and_client, make_eval_user):
    _app, client = app_and_client
    _user, headers = make_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    mcp_headers = {
        **headers,
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }

    # Initialize
    init_resp = client.post(
        "/mcp/",
        headers=mcp_headers,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "pytest-mcp-client", "version": "1.0.0"},
            },
        },
    )
    assert init_resp.status_code == 200, init_resp.text
    assert "Twiggy Genie" in init_resp.text

    # List tools
    list_resp = client.post(
        "/mcp/",
        headers=mcp_headers,
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
    )
    assert list_resp.status_code == 200, list_resp.text
    tools_payload = list_resp.json()
    tool_names = {t["name"] for t in tools_payload["result"]["tools"]}
    assert tool_names == REQUIRED_MCP_TOOLS

    # Call search_restaurants via real Streamable HTTP MCP
    call_resp = client.post(
        "/mcp/",
        headers=mcp_headers,
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "search_restaurants", "arguments": {"min_spice": 4, "max_price": 300, "max_eta": 30}},
        },
    )
    assert call_resp.status_code == 200, call_resp.text
    body = call_resp.json()
    assert body["result"]["isError"] is False
    assert "effective_diet" in call_resp.text
