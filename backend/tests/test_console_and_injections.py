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
