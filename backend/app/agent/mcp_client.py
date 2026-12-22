from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.mcp.server import MCP_TOOL_FUNCTIONS, current_user_id

# CRITICAL SAFETY INVARIANT: The LLM is NEVER allowed to invoke place_order.
AGENT_ALLOWED_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "track_order",
    "cancel_order",
}


class _StrictArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchRestaurantsArgs(_StrictArgs):
    query: str | None = Field(default=None, description="Dish name, keyword, or restaurant name.")
    cuisine: str | None = Field(
        default=None,
        description="Cuisine filter: South Indian, North Indian, Chinese, Biryani, Street Food, Healthy, Desserts, Seafood.",
    )
    veg_only: bool = Field(default=False, description="Set true if user asks for vegetarian food.")
    max_price: int | None = Field(default=None, description="Max dish price in rupees.")
    min_rating: float | None = Field(default=None, description="Minimum restaurant rating (0-5).")
    max_eta: int | None = Field(default=None, description="Maximum delivery ETA in minutes.")
    min_spice: int | None = Field(default=None, description="Minimum spice level (0-5). Use 4 for 'spicy'.")
    exclude_allergens: list[str] | None = Field(
        default=None,
        description="Additional allergens to exclude for this session: dairy, gluten, soy, peanut, tree_nut, egg, shellfish.",
    )
    limit: int = Field(default=10, description="Max restaurants to return (1-30).")


class GetMenuArgs(_StrictArgs):
    restaurant_id: str = Field(description="Restaurant ID such as R001.")
    exclude_allergens: list[str] | None = Field(default=None, description="Additional allergens to exclude.")
    query: str | None = Field(default=None, description="Filter dish name substring.")
    max_price: int | None = Field(default=None, description="Max dish price in rupees.")
    min_spice: int | None = Field(default=None, description="Min spice level (0-5).")


class AddToCartArgs(_StrictArgs):
    dish_id: str = Field(description="Exact dish ID such as D0001.")
    quantity: int = Field(default=1, description="Desired quantity (0 removes the item from cart).")
    exclude_allergens: list[str] | None = Field(default=None, description="Additional allergens to exclude.")


class ViewCartArgs(_StrictArgs):
    pass


class PreviewOrderArgs(_StrictArgs):
    max_total: int | None = Field(
        default=None,
        description="Hard cap on total order price in rupees when the user specifies a limit like 'under 300'.",
    )


class TrackOrderArgs(_StrictArgs):
    order_id: str = Field(description="Order ID to track.")


class CancelOrderArgs(_StrictArgs):
    order_id: str = Field(description="Order ID to cancel.")


AGENT_ARG_SCHEMAS: dict[str, type[BaseModel]] = {
    "search_restaurants": SearchRestaurantsArgs,
    "get_menu": GetMenuArgs,
    "add_to_cart": AddToCartArgs,
    "view_cart": ViewCartArgs,
    "preview_order": PreviewOrderArgs,
    "track_order": TrackOrderArgs,
    "cancel_order": CancelOrderArgs,
}


def sanitize_result_for_llm(tool_name: str, result: dict[str, Any]) -> dict[str, Any]:
    """Strip privileged tokens (ack_token, confirmation_id) before returning tool output to the LLM."""
    if tool_name == "preview_order" and isinstance(result, dict):
        sanitized = dict(result)
        if sanitized.get("ack_token"):
            sanitized["ack_token"] = "[REDACTED_TRUSTED_FLOW]"
        if sanitized.get("confirmation_id"):
            sanitized["confirmation_id"] = "[REDACTED_TRUSTED_FLOW]"
        return sanitized
    return result


def invoke_mcp_tool_for_user(
    tool_name: str,
    args: dict[str, Any],
    user_id: str,
    *,
    allow_place_order: bool = False,
    allow_trusted_ack: bool = False,
) -> dict[str, Any]:
    """Execute an MCP tool function in-process under the user's authenticated context.

    When called by the LLM (`allow_place_order=False, allow_trusted_ack=False`):
    - `place_order` is strictly forbidden.
    - All arguments are validated against the tool's strict Pydantic schema (`extra='forbid'`),
      so unexpected arguments such as `ack_token` are ALWAYS rejected.
    """
    if tool_name == "place_order" and not allow_place_order:
        return {
            "ok": False,
            "error": {
                "code": "TOOL_FORBIDDEN",
                "message": "place_order cannot be called by the LLM. Wait for explicit user confirmation.",
                "suggestion": "Call preview_order and ask the user to confirm.",
            },
        }
    if tool_name not in MCP_TOOL_FUNCTIONS:
        return {
            "ok": False,
            "error": {"code": "UNKNOWN_TOOL", "message": f"Unknown tool: {tool_name}", "suggestion": ""},
        }

    validated_args = dict(args or {})
    if not allow_trusted_ack and tool_name in AGENT_ARG_SCHEMAS:
        schema_cls = AGENT_ARG_SCHEMAS[tool_name]
        try:
            parsed = schema_cls.model_validate(validated_args)
            validated_args = parsed.model_dump()
        except ValidationError as exc:
            return {
                "ok": False,
                "error": {
                    "code": "INVALID_TOOL_ARGS",
                    "message": f"Invalid or forbidden argument(s) for {tool_name}.",
                    "suggestion": str(exc.errors()[0].get("msg", "Check allowed tool parameters.")) if exc.errors() else "",
                },
            }

    fn = MCP_TOOL_FUNCTIONS[tool_name]
    ctx_tok = current_user_id.set(user_id)
    try:
        output = fn(**validated_args)
        if hasattr(output, "model_dump"):
            return output.model_dump()
        return json.loads(json.dumps(output, default=str))
    except Exception as exc:
        return {
            "ok": False,
            "error": {"code": "TOOL_ERROR", "message": str(exc), "suggestion": "Check tool arguments."},
        }
    finally:
        current_user_id.reset(ctx_tok)


def build_langchain_tools(user_id: str) -> list[Any]:
    """Create the 7 safe LangChain StructuredTools bound to the authenticated user (NO place_order)."""
    from langchain_core.tools import StructuredTool

    def _make_runner(name: str):
        def _run(**kwargs):
            raw = invoke_mcp_tool_for_user(
                name,
                kwargs,
                user_id=user_id,
                allow_place_order=False,
                allow_trusted_ack=False,
            )
            return sanitize_result_for_llm(name, raw)

        return _run

    return [
        StructuredTool.from_function(
            func=_make_runner("search_restaurants"),
            name="search_restaurants",
            description=(
                "Search open restaurants and safe dishes in the user's city. "
                "Automatically enforces diet and allergens. Use min_spice=4 for spicy."
            ),
            args_schema=SearchRestaurantsArgs,
        ),
        StructuredTool.from_function(
            func=_make_runner("get_menu"),
            name="get_menu",
            description="Get safe menu dishes for a restaurant by ID (e.g. R001).",
            args_schema=GetMenuArgs,
        ),
        StructuredTool.from_function(
            func=_make_runner("add_to_cart"),
            name="add_to_cart",
            description="Add, update, or remove (quantity=0) a dish in the cart.",
            args_schema=AddToCartArgs,
        ),
        StructuredTool.from_function(
            func=_make_runner("view_cart"),
            name="view_cart",
            description="View the user's current cart, total, ETA, and warnings.",
            args_schema=ViewCartArgs,
        ),
        StructuredTool.from_function(
            func=_make_runner("preview_order"),
            name="preview_order",
            description=(
                "Preview the cart before placing an order. Validates diet, allergens, open status, "
                "city match, and hard budget cap (max_total). After calling preview_order, ALWAYS stop and ask the user to confirm."
            ),
            args_schema=PreviewOrderArgs,
        ),
        StructuredTool.from_function(
            func=_make_runner("track_order"),
            name="track_order",
            description="Track an order's live status and ETA.",
            args_schema=TrackOrderArgs,
        ),
        StructuredTool.from_function(
            func=_make_runner("cancel_order"),
            name="cancel_order",
            description="Cancel an order (allowed only in PLACED or ACCEPTED status).",
            args_schema=CancelOrderArgs,
        ),
    ]
