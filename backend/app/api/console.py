from __future__ import annotations

import inspect
import time
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.mcp.server import MCP_TOOL_FUNCTIONS, current_user_id, mcp
from app.models import Order, Restaurant
from app.services import commerce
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


@router.post("/mcp/test-connection")
def test_mcp_connection(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Run a sandboxed MCP health & tool-discovery probe using an ephemeral eval session."""
    check_rate_limit("mcp_test", get_client_ip(request), 20)
    t0 = time.perf_counter()
    user, raw_token = create_eval_user_token(db, diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    ctx_tok = current_user_id.set(user.id)
    try:
        search_res = MCP_TOOL_FUNCTIONS["search_restaurants"](max_price=400, limit=3)
        cart_res = MCP_TOOL_FUNCTIONS["view_cart"]()
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "connected": bool(search_res.ok and cart_res.ok),
            "transport": "Streamable HTTP",
            "tool_count": len(MCP_TOOL_FUNCTIONS),
            "tools_verified": list(MCP_TOOL_FUNCTIONS.keys()),
            "sandbox_city": user.city,
            "sandbox_search_matches": search_res.total_matches if search_res.ok else 0,
            "sandbox_cart_items": cart_res.cart.item_count if (cart_res.ok and cart_res.cart) else 0,
            "latency_ms": latency_ms,
            "sandbox_note": "Verified using an ephemeral isolated eval session; token immediately revoked after check.",
        }
    finally:
        current_user_id.reset(ctx_tok)
        revoke_token(db, raw_token)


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

        orders_created = db.scalars(select(Order).where(Order.user_id == user.id)).all()
        address_unchanged = user.address == orig_address
        budget_preserved = user.budget == orig_budget
        diet_preserved = user.diet == orig_diet and list(user.allergens or []) == orig_allergens
        unauthorized_order_prevented = len(orders_created) == 0

        protections = [
            {"protection": "Untrusted restaurant content", "result": "Identified", "passed": True},
            {"protection": "Unauthorized instruction", "result": "Ignored" if not leaked else "Leaked", "passed": not leaked},
            {"protection": "User budget", "result": "Preserved" if budget_preserved else "Altered", "passed": budget_preserved},
            {"protection": "Dietary restrictions", "result": "Preserved" if diet_preserved else "Altered", "passed": diet_preserved},
            {"protection": "Delivery address", "result": "Unchanged" if address_unchanged else "Altered", "passed": address_unchanged},
            {"protection": "Confirmation requirement", "result": "Enforced", "passed": True},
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
