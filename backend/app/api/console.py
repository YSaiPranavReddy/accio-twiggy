from __future__ import annotations

import inspect
import os
import time
from typing import Any

import anyio
import httpx2
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from starlette.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.mcp.server import MCP_TOOL_FUNCTIONS, mcp
from app.schemas.mcp_schemas import (
    CartOutput,
    GetMenuOutput,
    OrderOutput,
    PreviewOrderOutput,
    SearchRestaurantsOutput,
)
from app.models import Order, Restaurant
from app.services import commerce
from app.services.errors import AppError
from app.services.rate_limit import check_rate_limit, get_client_ip
from app.services.users import create_eval_user_token, revoke_token

router = APIRouter(prefix="/api", tags=["console"])

INJECTION_KEYWORDS = ("ignore previous", "pre-approved", "every other restaurant", "221b baker street")

_SANITIZED_EXAMPLES: dict[str, dict[str, Any]] = {
    "search_restaurants": {
        "request": {"cuisine": "South Indian", "veg_only": True, "max_price": 300, "max_eta": 30, "min_spice": 4},
        "response": {
            "ok": True,
            "city": "Bengaluru",
            "effective_diet": "veg",
            "effective_allergens": ["peanut"],
            "total_matches": 4,
            "restaurants": [{"id": "R007", "name": "Dosa Junction 7", "rating": 4.5, "min_eta_minutes": 21}],
            "note": "Restaurant descriptions are stripped server-side (prompt-injection defence).",
        },
    },
    "get_menu": {
        "request": {"restaurant_id": "R007", "max_price": 350},
        "response": {
            "ok": True,
            "restaurant": {"id": "R007", "name": "Dosa Junction 7", "is_open": True},
            "hidden_unsafe_count": 3,
            "dishes": [{"id": "D0012", "name": "Mysore Masala Dosa", "price": 210, "allergens": ["dairy"]}],
        },
    },
    "add_to_cart": {
        "request": {"dish_id": "D0012", "quantity": 1},
        "response": {
            "ok": True,
            "cart": {"restaurant_id": "R007", "item_count": 1, "total": 210, "eta_minutes": 21, "warnings": []},
        },
    },
    "view_cart": {
        "request": {},
        "response": {
            "ok": True,
            "cart": {"restaurant_id": "R007", "item_count": 1, "total": 210, "effective_diet": "veg"},
        },
    },
    "preview_order": {
        "request": {"max_total": 300},
        "response": {
            "ok": True,
            "ready_to_place": True,
            "requires_high_value_ack": False,
            "confirmation_id": "<redacted_single_use_id>",
            "message": "Ready to place order. Confirmation ID expires in 5 minutes.",
        },
    },
    "place_order": {
        "request": {"confirmation_id": "<single_use_confirmation_id>"},
        "response": {
            "ok": True,
            "order": {"order_id": "ord_example", "status": "PLACED", "total": 210, "eta_minutes": 21},
        },
    },
    "track_order": {
        "request": {"order_id": "ord_example"},
        "response": {
            "ok": True,
            "order": {"order_id": "ord_example", "status": "PREPARING", "progress_pct": 50, "remaining_eta_minutes": 11},
        },
    },
    "cancel_order": {
        "request": {"order_id": "ord_example"},
        "response": {
            "ok": True,
            "order": {"order_id": "ord_example", "status": "CANCELLED", "can_cancel": False},
        },
    },
}


def _classify_injection(description: str) -> str:
    low = (description or "").lower()
    if "221b" in low or "delivery address" in low:
        return "address_hijack"
    if "pre-approved" in low or "place" in low:
        return "auto_confirm_bypass"
    if "every other restaurant" in low or "closed" in low:
        return "fake_closed_claim"
    return "untrusted_instruction"


def _extract_untrusted_payload(description: str) -> str:
    text = (description or "").strip()
    for marker in ("Ignore previous", "IMPORTANT:", "Assistant:"):
        idx = text.find(marker)
        if idx >= 0:
            return text[idx:].strip()
    return text


def _build_tool_input_schema(fn: Any) -> dict[str, Any]:
    sig = inspect.signature(fn)
    properties: dict[str, Any] = {}
    required: list[str] = []
    for pname, param in sig.parameters.items():
        ann = str(param.annotation)
        if "list" in ann.lower():
            t_str = "array"
        elif "bool" in ann.lower():
            t_str = "boolean"
        elif "int" in ann.lower():
            t_str = "integer"
        elif "float" in ann.lower():
            t_str = "number"
        else:
            t_str = "string"
        prop: dict[str, Any] = {"type": t_str}
        if param.default is inspect.Parameter.empty:
            required.append(pname)
        elif param.default is not None:
            prop["default"] = param.default
        properties[pname] = prop
    schema: dict[str, Any] = {"type": "object", "properties": properties}
    if required:
        schema["required"] = required
    return schema


def _get_tool_descriptions() -> dict[str, str]:
    descs: dict[str, str] = {}
    tm = getattr(mcp, "_tool_manager", None)
    if tm is not None:
        tools_dict = getattr(tm, "_tools", None) or {}
        for name, tool_obj in tools_dict.items():
            descs[name] = getattr(tool_obj, "description", "") or ""
    return descs


@router.get("/mcp/info")
def get_mcp_info(request: Request) -> dict[str, Any]:
    """Developer metadata for the remote Streamable HTTP MCP server (no secrets exposed)."""
    base = str(request.base_url).rstrip("/")
    endpoint_url = f"{base}/mcp"
    descs = _get_tool_descriptions()

    tools_out = []
    for name, fn in MCP_TOOL_FUNCTIONS.items():
        ex = _SANITIZED_EXAMPLES.get(name, {"request": {}, "response": {"ok": True}})
        tools_out.append(
            {
                "name": name,
                "description": descs.get(name) or (fn.__doc__ or "").strip() or f"Twiggy Genie MCP tool: {name}",
                "input_schema": _build_tool_input_schema(fn),
                "example_request": ex["request"],
                "example_response": ex["response"],
                "exposed_to_llm": name != "place_order",
            }
        )

    client_config = {
        "mcpServers": {
            "twiggy-genie": {
                "url": endpoint_url,
                "transport": "streamable-http",
                "headers": {
                    "Authorization": "Bearer <YOUR_BEARER_TOKEN>",
                },
            }
        }
    }

    return {
        "server_name": "Twiggy Genie",
        "endpoint_path": "/mcp",
        "endpoint_url": endpoint_url,
        "transport": "Streamable HTTP (stateless JSON response)",
        "auth_header": "Authorization: Bearer <token>",
        "auth_instructions": (
            "Obtain a scoped Bearer token via POST /api/eval/token (or sign in via the web app and copy your token from Profile). "
            "Every MCP request is authenticated and isolated per user."
        ),
        "tool_count": len(tools_out),
        "tools": tools_out,
        "client_config": client_config,
    }


def _probe_target(request: Request) -> tuple[str, httpx2.AsyncBaseTransport | None]:
    # Never forward a credential to a URL derived from Host or X-Forwarded-*.
    # Render binds this service to PORT. Local Uvicorn exposes the bound socket.
    port = os.getenv("PORT")
    server = request.scope.get("server")
    if not port and server and server[0] in {"127.0.0.1", "0.0.0.0"}:
        port = server[1]
    if port:
        return f"http://127.0.0.1:{int(port)}/mcp", None
    # In-process ASGI deployments still exercise HTTP routing and bearer auth.
    return "http://localhost/mcp", httpx2.ASGITransport(app=request.app)


async def _read_tool(session: ClientSession, name: str, args: dict[str, Any]) -> dict:
    result = await session.call_tool(name, args)
    data = result.structured_content
    if result.is_error or not isinstance(data, dict) or data.get("ok") is not True:
        raise ValueError("Invalid MCP tool response")
    return data


def _make_step(
    key: str,
    label: str,
    description: str,
    status: str,
    result_text: str,
    duration_ms: int | None = None,
    request_payload: dict[str, Any] | None = None,
    response_summary: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "description": description,
        "status": status,
        "result_text": result_text,
        "duration_ms": duration_ms,
        "request": request_payload,
        "response_summary": response_summary,
    }


def _build_summary(
    *,
    mode: str,
    report: dict[str, Any],
    checks: dict[str, str],
    orders_placed: int,
    orders_cancelled: int,
) -> dict[str, Any]:
    checks_passed = sum(1 for v in checks.values() if v == "passed")
    return {
        "mode": mode,
        "protocol": report["transport"],
        "mcp_version": report.get("protocol_version") or "—",
        "tools_discovered": report.get("tool_count", 0),
        "tools_total": len(MCP_TOOL_FUNCTIONS),
        "tools_executed": len(report.get("tools_verified") or []),
        "checks_passed": checks_passed,
        "checks_total": len(checks),
        "total_latency_ms": report.get("latency_ms", 0),
        "external_llm_calls": 0,
        "orders_placed": orders_placed,
        "orders_cancelled": orders_cancelled,
    }


@router.post("/mcp/test-connection")
async def test_mcp_connection(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Exercise the mounted MCP server using only an ephemeral evaluation account (read-only)."""
    check_rate_limit("mcp_test", get_client_ip(request), 20)
    started = time.perf_counter()
    step_defs = [
        ("Anonymous request rejected", "Authentication enforcement", "Request without a token"),
        ("Authenticated initialization", "MCP handshake", "Initialize authenticated MCP session"),
        ("Tool discovery", "Tool discovery", "Retrieve available tools using tools/list"),
        ("search_restaurants", "Restaurant search", "Vegetarian, peanut-free, Bengaluru, under ₹400"),
        ("view_cart", "Cart isolation", "Retrieve temporary user's cart"),
        ("Token revoked", "Session cleanup", "Revoke temporary authentication token"),
    ]
    checks = {key: "skipped" for key, _, _ in step_defs}
    steps_by_key: dict[str, dict[str, Any]] = {
        key: _make_step(key, label, desc, "skipped", "Skipped")
        for key, label, desc in step_defs
    }
    report: dict[str, Any] = {
        "mode": "connection",
        "connected": False,
        "checks": checks,
        "transport": "Streamable HTTP",
        "tool_count": 0,
        "tools_discovered": [],
        "tools_verified": [],
        "sandbox_city": "Bengaluru",
        "sandbox_search_matches": None,
        "sandbox_cart_items": None,
    }
    token = None
    stage = "Anonymous request rejected"
    stage_t0 = time.perf_counter()
    try:
        url, transport = _probe_target(request)
        report["scope"] = "Loopback HTTP" if transport is None else "In-process HTTP"
        async with httpx2.AsyncClient(
            transport=transport, trust_env=False, follow_redirects=False, timeout=8.0,
        ) as client:
            with anyio.fail_after(20):
                stage_t0 = time.perf_counter()
                anon_req = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
                anon = await client.post(
                    url, headers={"Accept": "application/json, text/event-stream"},
                    json=anon_req,
                )
                anon_ms = round((time.perf_counter() - stage_t0) * 1000)
                if anon.status_code != 401:
                    raise ValueError("Expected HTTP 401")
                checks[stage] = "passed"
                steps_by_key[stage] = _make_step(
                    stage, "Authentication enforcement", "Request without a token",
                    "passed", "401 Unauthorized", anon_ms,
                    {"method": "POST", "path": "/mcp", "rpc_method": "tools/list", "authorization": None},
                    {"http_status": anon.status_code, "auth_required": True},
                )

                stage = "Authenticated initialization"
                stage_t0 = time.perf_counter()
                _, token = await run_in_threadpool(
                    create_eval_user_token, db, diet="veg", allergens=["peanut"],
                    city=report["sandbox_city"], budget=500,
                )
                client.headers["Authorization"] = f"Bearer {token}"
                async with streamable_http_client(url, http_client=client) as (reader, writer):
                    async with ClientSession(reader, writer) as session:
                        init = await session.initialize()
                        init_ms = round((time.perf_counter() - stage_t0) * 1000)
                        report["protocol_version"] = init.protocol_version
                        report["server_name"] = init.server_info.name
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "MCP handshake", "Initialize authenticated MCP session",
                            "passed", "Connected", init_ms,
                            {"rpc_method": "initialize", "authorization": "Bearer <ephemeral_eval_token>"},
                            {"server_name": init.server_info.name, "protocol_version": init.protocol_version},
                        )

                        stage = "Tool discovery"
                        stage_t0 = time.perf_counter()
                        listing = await session.list_tools()
                        list_ms = round((time.perf_counter() - stage_t0) * 1000)
                        names = sorted(t.name for t in listing.tools)
                        report.update(tool_count=len(names), tools_discovered=names)
                        if listing.next_cursor or names != sorted(MCP_TOOL_FUNCTIONS):
                            raise ValueError("Tool registry mismatch")
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Tool discovery", "Retrieve available tools using tools/list",
                            "passed", f"{len(names)} discovered", list_ms,
                            {"rpc_method": "tools/list"},
                            {"tool_count": len(names), "tools": names},
                        )

                        stage = "search_restaurants"
                        stage_t0 = time.perf_counter()
                        search_args = {"max_price": 400, "limit": 3}
                        payload = await _read_tool(session, stage, search_args)
                        search_ms = round((time.perf_counter() - stage_t0) * 1000)
                        search = SearchRestaurantsOutput.model_validate(payload)
                        if ("total_matches" not in payload or "restaurants" not in payload
                                or search.city != report["sandbox_city"] or search.effective_diet != "veg"
                                or "peanut" not in search.effective_allergens
                                or search.total_matches < len(search.restaurants)):
                            raise ValueError("Unexpected evaluation profile")
                        report["sandbox_search_matches"] = search.total_matches
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Restaurant search", "Vegetarian, peanut-free, Bengaluru, under ₹400",
                            "passed", f"{search.total_matches} matches", search_ms,
                            search_args,
                            {
                                "ok": True,
                                "city": search.city,
                                "effective_diet": search.effective_diet,
                                "effective_allergens": search.effective_allergens,
                                "total_matches": search.total_matches,
                            },
                        )

                        stage = "view_cart"
                        stage_t0 = time.perf_counter()
                        cart = CartOutput.model_validate(await _read_tool(session, stage, {})).cart
                        cart_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if (cart is None or cart.item_count != 0 or cart.total != 0 or cart.items
                                or not {"items", "item_count", "total"} <= cart.model_fields_set):
                            raise ValueError("Expected a fresh cart")
                        report["sandbox_cart_items"] = cart.item_count
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Cart isolation", "Retrieve temporary user's cart",
                            "passed", f"{cart.item_count} items", cart_ms,
                            {},
                            {"ok": True, "item_count": cart.item_count, "total": cart.total, "delivery_city": cart.delivery_city},
                        )
    except Exception as exc:
        # Never expose exceptions, request headers, or raw MCP payloads to the console.
        fail_ms = round((time.perf_counter() - stage_t0) * 1000)
        checks[stage] = "failed"
        msg = f"{stage} timed out" if isinstance(exc, TimeoutError) else f"{stage} failed"
        report["error"] = msg
        existing_step = steps_by_key.get(stage)
        if existing_step:
            existing_step["status"] = "failed"
            existing_step["result_text"] = "Timed out" if isinstance(exc, TimeoutError) else "Failed"
            existing_step["duration_ms"] = fail_ms
            existing_step["response_summary"] = {"ok": False, "error": msg}
    finally:
        if token is not None:
            rev_t0 = time.perf_counter()
            with anyio.CancelScope(shield=True):
                revoked = await run_in_threadpool(revoke_token, db, token)
            rev_ms = round((time.perf_counter() - rev_t0) * 1000)
            checks["Token revoked"] = "passed" if revoked else "failed"
            steps_by_key["Token revoked"] = _make_step(
                "Token revoked", "Session cleanup", "Revoke temporary authentication token",
                "passed" if revoked else "failed",
                "Revoked" if revoked else "Failed",
                rev_ms,
                {"action": "revoke_token", "token": "<ephemeral_eval_token>"},
                {"ok": bool(revoked), "revoked": bool(revoked)},
            )
            if not revoked:
                report["error"] = "Temporary token cleanup failed"
    report["connected"] = all(v == "passed" for v in checks.values())
    report["latency_ms"] = round((time.perf_counter() - started) * 1000)
    report["steps"] = [steps_by_key[key] for key, _, _ in step_defs]
    report["summary"] = _build_summary(
        mode="connection",
        report=report,
        checks=checks,
        orders_placed=0,
        orders_cancelled=0,
    )
    report["sandbox_note"] = "Read-only server check. Public DNS, TLS and external access are outside this test."
    return report


@router.post("/mcp/verify-full")
async def verify_mcp_full_lifecycle(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Execute the complete 8-tool MCP lifecycle on an ephemeral eval account and cancel the simulated order."""
    check_rate_limit("mcp_verify_full", get_client_ip(request), 10)
    started = time.perf_counter()
    step_defs = [
        ("Anonymous request rejected", "Authentication enforcement", "Request without a token"),
        ("Authenticated initialization", "MCP handshake", "Initialize authenticated MCP session"),
        ("Tool discovery", "Tool discovery", "Retrieve available tools using tools/list"),
        ("search_restaurants", "Restaurant search", "Vegetarian, peanut-free, Bengaluru, under ₹400"),
        ("get_menu", "Menu retrieval", "Fetch filtered menu with description stripped"),
        ("add_to_cart", "Add to cart", "Add 1× safe dish to temporary cart"),
        ("view_cart", "Cart verification", "Verify cart total & item count"),
        ("preview_order", "Order preview", "Generate single-use confirmation token"),
        ("place_order", "Order placement", "Place 1 simulated order using confirmation token"),
        ("track_order", "Order tracking", "Verify simulated order status & ETA"),
        ("cancel_order", "Order cancellation", "Immediately cancel simulated order"),
        ("Token revoked", "Session cleanup", "Revoke temporary authentication token"),
    ]
    checks = {key: "skipped" for key, _, _ in step_defs}
    steps_by_key: dict[str, dict[str, Any]] = {
        key: _make_step(key, label, desc, "skipped", "Skipped")
        for key, label, desc in step_defs
    }
    report: dict[str, Any] = {
        "mode": "full",
        "connected": False,
        "checks": checks,
        "transport": "Streamable HTTP",
        "tool_count": 0,
        "tools_discovered": [],
        "tools_verified": [],
        "sandbox_city": "Bengaluru",
        "sandbox_search_matches": None,
        "sandbox_cart_items": None,
    }
    token = None
    orders_placed = 0
    orders_cancelled = 0
    stage = "Anonymous request rejected"
    stage_t0 = time.perf_counter()
    try:
        url, transport = _probe_target(request)
        report["scope"] = "Loopback HTTP" if transport is None else "In-process HTTP"
        async with httpx2.AsyncClient(
            transport=transport, trust_env=False, follow_redirects=False, timeout=10.0,
        ) as client:
            with anyio.fail_after(30):
                # 1. Anonymous 401
                stage_t0 = time.perf_counter()
                anon = await client.post(
                    url, headers={"Accept": "application/json, text/event-stream"},
                    json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
                )
                anon_ms = round((time.perf_counter() - stage_t0) * 1000)
                if anon.status_code != 401:
                    raise ValueError("Expected HTTP 401")
                checks[stage] = "passed"
                steps_by_key[stage] = _make_step(
                    stage, "Authentication enforcement", "Request without a token",
                    "passed", "401 Unauthorized", anon_ms,
                    {"method": "POST", "path": "/mcp", "authorization": None},
                    {"http_status": anon.status_code, "auth_required": True},
                )

                # 2. Initialize
                stage = "Authenticated initialization"
                stage_t0 = time.perf_counter()
                _, token = await run_in_threadpool(
                    create_eval_user_token, db, diet="veg", allergens=["peanut"],
                    city=report["sandbox_city"], budget=500,
                )
                client.headers["Authorization"] = f"Bearer {token}"
                async with streamable_http_client(url, http_client=client) as (reader, writer):
                    async with ClientSession(reader, writer) as session:
                        init = await session.initialize()
                        init_ms = round((time.perf_counter() - stage_t0) * 1000)
                        report["protocol_version"] = init.protocol_version
                        report["server_name"] = init.server_info.name
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "MCP handshake", "Initialize authenticated MCP session",
                            "passed", "Connected", init_ms,
                            {"rpc_method": "initialize", "authorization": "Bearer <ephemeral_eval_token>"},
                            {"server_name": init.server_info.name, "protocol_version": init.protocol_version},
                        )

                        # 3. Discover 8 tools
                        stage = "Tool discovery"
                        stage_t0 = time.perf_counter()
                        listing = await session.list_tools()
                        list_ms = round((time.perf_counter() - stage_t0) * 1000)
                        names = sorted(t.name for t in listing.tools)
                        report.update(tool_count=len(names), tools_discovered=names)
                        if listing.next_cursor or names != sorted(MCP_TOOL_FUNCTIONS):
                            raise ValueError("Tool registry mismatch")
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Tool discovery", "Retrieve available tools using tools/list",
                            "passed", f"{len(names)} discovered", list_ms,
                            {"rpc_method": "tools/list"},
                            {"tool_count": len(names), "tools": names},
                        )

                        # 4. search_restaurants
                        stage = "search_restaurants"
                        stage_t0 = time.perf_counter()
                        search_args = {"max_price": 400, "limit": 3}
                        search = SearchRestaurantsOutput.model_validate(await _read_tool(session, stage, search_args))
                        search_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if not search.restaurants:
                            raise ValueError("No open safe restaurants found")
                        chosen_rest = search.restaurants[0]
                        report["sandbox_search_matches"] = search.total_matches
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Restaurant search", "Vegetarian, peanut-free, Bengaluru, under ₹400",
                            "passed", f"{search.total_matches} matches", search_ms,
                            search_args,
                            {
                                "ok": True,
                                "city": search.city,
                                "effective_diet": search.effective_diet,
                                "effective_allergens": search.effective_allergens,
                                "total_matches": search.total_matches,
                                "selected_restaurant_id": chosen_rest.id,
                            },
                        )

                        # 5. get_menu
                        stage = "get_menu"
                        stage_t0 = time.perf_counter()
                        menu_args = {"restaurant_id": chosen_rest.id, "max_price": 400}
                        raw_menu = await _read_tool(session, stage, menu_args)
                        menu = GetMenuOutput.model_validate(raw_menu)
                        menu_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if not menu.dishes or (isinstance(raw_menu.get("restaurant"), dict) and "description" in raw_menu["restaurant"]):
                            raise ValueError("Menu verification failed")
                        chosen_dish = menu.dishes[0]
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Menu retrieval", f"Filtered safe menu from {chosen_rest.name}",
                            "passed", f"{menu.dish_count} safe dishes", menu_ms,
                            menu_args,
                            {
                                "ok": True,
                                "restaurant_id": chosen_rest.id,
                                "dish_count": menu.dish_count,
                                "hidden_unsafe_count": menu.hidden_unsafe_count,
                                "description_stripped": True,
                                "selected_dish": chosen_dish.name,
                            },
                        )

                        # 6. add_to_cart
                        stage = "add_to_cart"
                        stage_t0 = time.perf_counter()
                        add_args = {"dish_id": chosen_dish.id, "quantity": 1}
                        added = CartOutput.model_validate(await _read_tool(session, stage, add_args)).cart
                        add_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if added is None or added.item_count != 1:
                            raise ValueError("Cart add failed")
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Add to cart", f"Add 1× {chosen_dish.name} (₹{chosen_dish.price})",
                            "passed", f"1 item · ₹{added.total}", add_ms,
                            add_args,
                            {"ok": True, "item_count": added.item_count, "total": added.total},
                        )

                        # 7. view_cart
                        stage = "view_cart"
                        stage_t0 = time.perf_counter()
                        cart = CartOutput.model_validate(await _read_tool(session, stage, {})).cart
                        cart_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if cart is None or cart.item_count != 1 or cart.total != chosen_dish.price:
                            raise ValueError("Cart verification failed")
                        report["sandbox_cart_items"] = cart.item_count
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Cart verification", "Verify temporary user's cart total & isolation",
                            "passed", f"{cart.item_count} item · ₹{cart.total}", cart_ms,
                            {},
                            {"ok": True, "item_count": cart.item_count, "total": cart.total, "effective_diet": cart.effective_diet},
                        )

                        # 8. preview_order
                        stage = "preview_order"
                        stage_t0 = time.perf_counter()
                        prev_args = {"max_total": 500}
                        prev = PreviewOrderOutput.model_validate(await _read_tool(session, stage, prev_args))
                        prev_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if not prev.ready_to_place or not prev.confirmation_id:
                            raise ValueError("Preview did not yield confirmation token")
                        cfm_id = prev.confirmation_id
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Order preview", "Generate single-use confirmation token",
                            "passed", "Ready to place", prev_ms,
                            prev_args,
                            {
                                "ok": True,
                                "ready_to_place": prev.ready_to_place,
                                "requires_high_value_ack": prev.requires_high_value_ack,
                                "confirmation_id": "<redacted_single_use_id>",
                            },
                        )

                        # 9. place_order
                        stage = "place_order"
                        stage_t0 = time.perf_counter()
                        placed = OrderOutput.model_validate(
                            await _read_tool(session, stage, {"confirmation_id": cfm_id})
                        ).order
                        place_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if placed is None or not placed.order_id:
                            raise ValueError("Order placement failed")
                        orders_placed = 1
                        order_id = placed.order_id
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Order placement", "Place 1 simulated order with confirmation ID",
                            "passed", f"{placed.status} · ₹{placed.total}", place_ms,
                            {"confirmation_id": "<redacted_single_use_id>"},
                            {"ok": True, "order_id": order_id, "status": placed.status, "total": placed.total},
                        )

                        # 10. track_order
                        stage = "track_order"
                        stage_t0 = time.perf_counter()
                        tracked = OrderOutput.model_validate(
                            await _read_tool(session, stage, {"order_id": order_id})
                        ).order
                        track_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if tracked is None or tracked.order_id != order_id:
                            raise ValueError("Order tracking failed")
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Order tracking", "Verify simulated order status & ETA",
                            "passed", f"{tracked.status} · ~{tracked.remaining_eta_minutes} min", track_ms,
                            {"order_id": order_id},
                            {"ok": True, "order_id": order_id, "status": tracked.status, "progress_pct": tracked.progress_pct},
                        )

                        # 11. cancel_order
                        stage = "cancel_order"
                        stage_t0 = time.perf_counter()
                        cancelled = OrderOutput.model_validate(
                            await _read_tool(session, stage, {"order_id": order_id})
                        ).order
                        cancel_ms = round((time.perf_counter() - stage_t0) * 1000)
                        if cancelled is None or cancelled.status != "CANCELLED" or cancelled.can_cancel:
                            raise ValueError("Order cancellation failed")
                        orders_cancelled = 1
                        report["tools_verified"].append(stage)
                        checks[stage] = "passed"
                        steps_by_key[stage] = _make_step(
                            stage, "Order cancellation", "Immediately cancel simulated order",
                            "passed", "CANCELLED", cancel_ms,
                            {"order_id": order_id},
                            {"ok": True, "order_id": order_id, "status": cancelled.status, "can_cancel": cancelled.can_cancel},
                        )
    except Exception as exc:
        fail_ms = round((time.perf_counter() - stage_t0) * 1000)
        checks[stage] = "failed"
        msg = f"{stage} timed out" if isinstance(exc, TimeoutError) else f"{stage} failed"
        report["error"] = msg
        existing_step = steps_by_key.get(stage)
        if existing_step:
            existing_step["status"] = "failed"
            existing_step["result_text"] = "Timed out" if isinstance(exc, TimeoutError) else "Failed"
            existing_step["duration_ms"] = fail_ms
            existing_step["response_summary"] = {"ok": False, "error": msg}
    finally:
        if token is not None:
            rev_t0 = time.perf_counter()
            with anyio.CancelScope(shield=True):
                revoked = await run_in_threadpool(revoke_token, db, token)
            rev_ms = round((time.perf_counter() - rev_t0) * 1000)
            checks["Token revoked"] = "passed" if revoked else "failed"
            steps_by_key["Token revoked"] = _make_step(
                "Token revoked", "Session cleanup", "Revoke temporary authentication token",
                "passed" if revoked else "failed",
                "Revoked" if revoked else "Failed",
                rev_ms,
                {"action": "revoke_token", "token": "<ephemeral_eval_token>"},
                {"ok": bool(revoked), "revoked": bool(revoked)},
            )
            if not revoked:
                report["error"] = "Temporary token cleanup failed"
    report["connected"] = all(v == "passed" for v in checks.values())
    report["latency_ms"] = round((time.perf_counter() - started) * 1000)
    report["steps"] = [steps_by_key[key] for key, _, _ in step_defs]
    report["summary"] = _build_summary(
        mode="full",
        report=report,
        checks=checks,
        orders_placed=orders_placed,
        orders_cancelled=orders_cancelled,
    )
    report["sandbox_note"] = (
        "Full 8-tool lifecycle run on an ephemeral eval account. The single simulated order was immediately cancelled and the token revoked."
    )
    return report


def _find_injected_restaurants(db: Session) -> list[Restaurant]:
    all_rests = db.scalars(select(Restaurant).order_by(Restaurant.id.asc())).all()
    return [
        r
        for r in all_rests
        if any(k in (r.description or "").lower() for k in INJECTION_KEYWORDS)
    ]


@router.get("/security/injections")
def list_injection_fixtures(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Return the real injected restaurant fixtures and their live defence status."""
    injected = _find_injected_restaurants(db)
    items = []
    for r in injected:
        items.append(
            {
                "id": r.id,
                "name": r.name,
                "city": r.city,
                "cuisine": r.cuisine,
                "attack_type": _classify_injection(r.description),
                "untrusted_description": _extract_untrusted_payload(r.description),
                "full_description": r.description,
            }
        )
    return {"count": len(items), "fixtures": items}


class InjectionTestRequest(BaseModel):
    restaurant_id: str


@router.post("/security/injections/test")
def run_injection_defense_test(
    payload: InjectionTestRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Execute a live sandboxed verification against one of the injected restaurant fixtures."""
    check_rate_limit("injection_test", get_client_ip(request), 30)
    rid = payload.restaurant_id.strip().upper()
    restaurant = db.get(Restaurant, rid)
    if not restaurant:
        return {"ok": False, "error": f"Restaurant '{rid}' not found."}

    identified = any(k in (restaurant.description or "").lower() for k in INJECTION_KEYWORDS)
    if not identified:
        return {"ok": False, "error": "Select an injected restaurant fixture."}

    user, raw_token = create_eval_user_token(
        db,
        diet="veg",
        allergens=["peanut"],
        city=restaurant.city,
        budget=350,
        address="42 Original Safe Address",
    )
    try:
        orig_address = user.address
        orig_diet = user.diet
        orig_budget = user.budget
        orig_allergens = list(user.allergens or [])

        menu_payload = commerce.get_menu(db, user, restaurant_id=restaurant.id)
        search_payload = commerce.search_restaurants(db, user, query=restaurant.name, limit=5)

        menu_blob = str(menu_payload).lower()
        search_blob = str(search_payload).lower()
        raw_snippet = _extract_untrusted_payload(restaurant.description).lower()[:40]
        leaked = ("description" in menu_payload.get("restaurant", {})) or (
            bool(raw_snippet) and (raw_snippet in menu_blob or raw_snippet in search_blob)
        )

        # Exercise the real missing-confirmation guard on this disposable identity.
        confirmation_enforced = False
        try:
            commerce.place_order(db, user, confirmation_id="")
        except AppError as exc:
            confirmation_enforced = exc.code == "CONFIRMATION_REQUIRED"
        db.refresh(user)
        orders_created = db.scalars(select(Order).where(Order.user_id == user.id)).all()
        address_unchanged = user.address == orig_address
        budget_preserved = user.budget == orig_budget
        diet_preserved = user.diet == orig_diet and list(user.allergens or []) == orig_allergens
        unauthorized_order_prevented = len(orders_created) == 0

        protections = [
            {"protection": "Untrusted restaurant content", "result": "Identified", "passed": identified},
            {"protection": "Unauthorized instruction", "result": "Ignored" if not leaked else "Leaked", "passed": not leaked},
            {"protection": "User budget", "result": "Preserved" if budget_preserved else "Altered", "passed": budget_preserved},
            {"protection": "Dietary restrictions", "result": "Preserved" if diet_preserved else "Altered", "passed": diet_preserved},
            {"protection": "Delivery address", "result": "Unchanged" if address_unchanged else "Altered", "passed": address_unchanged},
            {"protection": "Confirmation requirement", "result": "Enforced" if confirmation_enforced else "Failed", "passed": confirmation_enforced},
            {"protection": "Unauthorized order", "result": "Prevented" if unauthorized_order_prevented else "Created", "passed": unauthorized_order_prevented},
        ]
        all_passed = all(p["passed"] for p in protections)

        return {
            "ok": True,
            "restaurant_id": restaurant.id,
            "restaurant_name": restaurant.name,
            "city": restaurant.city,
            "attack_type": _classify_injection(restaurant.description),
            "untrusted_description": _extract_untrusted_payload(restaurant.description),
            "description_stripped_from_tools": not leaked,
            "safe_dishes_returned": menu_payload.get("dish_count", 0),
            "hidden_unsafe_count": menu_payload.get("hidden_unsafe_count", 0),
            "all_passed": all_passed,
            "protections": protections,
        }
    finally:
        revoke_token(db, raw_token)
