from __future__ import annotations


def test_mcp_console_info_and_sandboxed_connection(app_and_client):
    _app, client = app_and_client
    info = client.get("/api/mcp/info")
    assert info.status_code == 200
    data = info.json()
    assert data["endpoint_path"] == "/mcp"
    assert data["tool_count"] == 8
    names = {t["name"] for t in data["tools"]}
    assert {
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
    } == names
    # No secrets or real tokens leaked (match real token format, not 'track_order' / 'ack_token' schema field name)
    import re

    blob = str(data)
    assert "<YOUR_BEARER_TOKEN>" in blob
    assert not re.search(r"\back_(?!token\b)[A-Za-z0-9_-]{10,}", blob)
    assert not re.search(r"\bcfm_[A-Za-z0-9_-]{10,}", blob)

    probe = client.post("/api/mcp/test-connection")
    assert probe.status_code == 200
    pdata = probe.json()
    assert pdata["connected"] is True
    assert pdata["tool_count"] == 8
    assert pdata["latency_ms"] >= 0


def test_prompt_injection_demo_covers_all_eight_fixtures(app_and_client):
    _app, client = app_and_client
    listing = client.get("/api/security/injections")
    assert listing.status_code == 200
    fixtures = listing.json()["fixtures"]
    assert len(fixtures) == 8

    for f in fixtures:
        res = client.post("/api/security/injections/test", json={"restaurant_id": f["id"]})
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["all_passed"] is True
        assert body["description_stripped_from_tools"] is True
        assert all(p["passed"] is True for p in body["protections"])


def test_console_protocol_sequence_and_revocation(app_and_client, monkeypatch):
    """Observe the actual HTTP requests without mocking the MCP server."""
    import json
    import httpx2

    _, client = app_and_client
    monkeypatch.delenv("PORT", raising=False)
    requests = []
    auth_headers = set()
    send = httpx2.AsyncClient.send

    async def observe(self, request, **kwargs):
        if request.method == "POST" and request.url.path == "/mcp":
            body = json.loads(request.content)
            auth = request.headers.get("authorization")
            if auth:
                auth_headers.add(auth)
            requests.append((body["method"], body.get("params", {}).get("name"), bool(auth)))
        return await send(self, request, **kwargs)

    monkeypatch.setattr(httpx2.AsyncClient, "send", observe)
    response = client.post("/api/mcp/test-connection")
    data = response.json()
    assert data["connected"] and data["protocol_version"]
    assert set(data["checks"].values()) == {"passed"}
    assert len(data["tools_discovered"]) == 8
    assert data["tools_verified"] == ["search_restaurants", "view_cart"]
    assert data["sandbox_cart_items"] == 0
    assert requests[0] == ("tools/list", None, False)
    assert requests[1][0] == "initialize"
    assert all(auth for _, _, auth in requests[1:])
    assert ("tools/list", None, True) in requests
    assert [name for method, name, _ in requests if method == "tools/call"] == data["tools_verified"]
    assert len(auth_headers) == 1
    auth = auth_headers.pop()
    assert auth.startswith("Bearer ") and auth.split()[1] not in response.text
    assert client.post("/mcp", headers={"Authorization": auth}, json={}).status_code == 401


def test_probe_stops_if_anonymous_access_succeeds(app_and_client, monkeypatch):
    import httpx2
    from app.api import console

    _, client = app_and_client
    monkeypatch.delenv("PORT", raising=False)
    async def unexpected_access(self, *args, **kwargs):
        return httpx2.Response(200)

    monkeypatch.setattr(httpx2.AsyncClient, "post", unexpected_access)
    monkeypatch.setattr(console, "create_eval_user_token", lambda *a, **kw: None)
    data = client.post("/api/mcp/test-connection").json()
    assert data["connected"] is False
    assert data["checks"]["Anonymous request rejected"] == "failed"
    assert data["checks"]["Authenticated initialization"] == "skipped"
    assert data["tools_verified"] == []


def test_probe_reports_partial_failure_and_revokes(app_and_client, monkeypatch):
    from app.api import console
    from mcp import types

    _, client = app_and_client
    monkeypatch.delenv("PORT", raising=False)
    call = console.ClientSession.call_tool

    async def broken_cart(self, name, args):
        if name == "view_cart":
            return types.CallToolResult(content=[], structured_content={"ok": False, "error": "private-detail"})
        return await call(self, name, args)

    monkeypatch.setattr(console.ClientSession, "call_tool", broken_cart)
    response = client.post("/api/mcp/test-connection")
    data = response.json()
    assert not data["connected"]
    assert data["tools_verified"] == ["search_restaurants"]
    assert data["checks"]["view_cart"] == "failed"
    assert data["checks"]["Token revoked"] == "passed"
    assert "private-detail" not in response.text


def test_probe_rejects_missing_tool(app_and_client, monkeypatch):
    from app.api import console

    _, client = app_and_client
    monkeypatch.delenv("PORT", raising=False)
    discover = console.ClientSession.list_tools

    async def incomplete(self):
        listing = await discover(self)
        return listing.model_copy(update={"tools": listing.tools[:-1]})

    monkeypatch.setattr(console.ClientSession, "list_tools", incomplete)
    data = client.post("/api/mcp/test-connection").json()
    assert not data["connected"]
    assert data["tool_count"] == 7
    assert data["checks"]["Tool discovery"] == "failed"
    assert data["checks"]["search_restaurants"] == "skipped"
    assert data["checks"]["Token revoked"] == "passed"


def test_mcp_connection_returns_steps_and_summary(app_and_client):
    _app, client = app_and_client
    res = client.post("/api/mcp/test-connection")
    assert res.status_code == 200
    data = res.json()
    assert data["connected"] is True
    assert data["mode"] == "connection"
    assert len(data["steps"]) == 6
    assert all(s["status"] == "passed" and isinstance(s["duration_ms"], int) for s in data["steps"])
    summary = data["summary"]
    assert summary["tools_discovered"] == 8
    assert summary["tools_executed"] == 2
    assert summary["checks_passed"] == 6
    assert summary["checks_total"] == 6
    assert summary["external_llm_calls"] == 0
    assert summary["orders_placed"] == 0


def test_mcp_full_verification_runs_all_8_tools_and_cancels_order(app_and_client):
    import re

    _app, client = app_and_client
    res = client.post("/api/mcp/verify-full")
    assert res.status_code == 200
    data = res.json()
    assert data["connected"] is True
    assert data["mode"] == "full"
    assert data["tools_verified"] == [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
    ]
    assert len(data["steps"]) == 12
    assert all(s["status"] == "passed" and isinstance(s["duration_ms"], int) for s in data["steps"])
    summary = data["summary"]
    assert summary["tools_discovered"] == 8
    assert summary["tools_executed"] == 8
    assert summary["checks_passed"] == 12
    assert summary["checks_total"] == 12
    assert summary["orders_placed"] == 1
    assert summary["orders_cancelled"] == 1
    assert summary["external_llm_calls"] == 0
    # Ensure no raw confirmation token or bearer token ever leaks in the JSON report
    assert not re.search(r"\bcfm_[A-Za-z0-9_-]{8,}", res.text)
    assert not re.search(r"\back_(?!token\b)[A-Za-z0-9_-]{8,}", res.text)


def test_injection_demo_fails_if_confirmation_guard_is_missing(app_and_client, monkeypatch):
    from app.services import commerce
    _, client = app_and_client
    url = "/api/security/injections/test"
    assert not client.post(url, json={"restaurant_id": "R001"}).json()["ok"]
    monkeypatch.setattr(commerce, "place_order", lambda *args, **kwargs: {})
    result = client.post(url, json={"restaurant_id": "R007"}).json()
    assert not result["all_passed"]
    assert any(row["protection"] == "Confirmation requirement" and not row["passed"]
               for row in result["protections"])
