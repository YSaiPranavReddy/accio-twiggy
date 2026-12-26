from __future__ import annotations

from pydantic import BaseModel, Field


class ToolError(BaseModel):
    code: str
    message: str
    suggestion: str = ""


class DishSummary(BaseModel):
    id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    price: int
    prep_minutes: int
    rating: float
    eta_minutes: int


class RestaurantSearchItem(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    rating: float
    price_band: int
    open_hours: str
    is_open: bool
    distance_km: float
    min_eta_minutes: int
    min_price: int
    matching_dish_count: int
    sample_dishes: list[DishSummary]


class SearchRestaurantsOutput(BaseModel):
    ok: bool = True
    error: ToolError | None = None
    city: str | None = None
    effective_diet: str | None = None
    effective_allergens: list[str] = Field(default_factory=list)
    total_matches: int = 0
    closed_restaurants_filtered: int = 0
    restaurants: list[RestaurantSearchItem] = Field(default_factory=list)
    alternatives: list[dict] = Field(default_factory=list)
    note: str | None = None


class RestaurantInfo(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    rating: float
    price_band: int
    open_hours: str
    is_open: bool
    closed_reason: str | None = None
    distance_km: float


class MenuDishItem(DishSummary):
    restaurant_id: str


class GetMenuOutput(BaseModel):
    ok: bool = True
    error: ToolError | None = None
    restaurant: RestaurantInfo | None = None
    effective_diet: str | None = None
    effective_allergens: list[str] = Field(default_factory=list)
    hidden_unsafe_count: int = 0
    dish_count: int = 0
    dishes: list[MenuDishItem] = Field(default_factory=list)


class CartItemOut(BaseModel):
    dish_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    unit_price: int
    quantity: int
    line_total: int
    prep_minutes: int
    eta_minutes: int


class CartPayload(BaseModel):
    restaurant_id: str | None = None
    restaurant_name: str | None = None
    restaurant_is_open: bool | None = None
    items: list[CartItemOut] = Field(default_factory=list)
    item_count: int = 0
    total: int = 0
    eta_minutes: int = 0
    delivery_address: str = ""
    delivery_city: str = ""
    effective_diet: str = ""
    effective_allergens: list[str] = Field(default_factory=list)
    max_total_cap: int | None = None
    warnings: list[str] = Field(default_factory=list)


class CartOutput(BaseModel):
    ok: bool = True
    error: ToolError | None = None
    cart: CartPayload | None = None


class PreviewOrderOutput(BaseModel):
    ok: bool = True
    error: ToolError | None = None
    ready_to_place: bool = False
    requires_high_value_ack: bool = False
    confirmation_id: str | None = None
    ack_token: str | None = None
    expires_at: str | None = None
    summary: CartPayload | None = None
    message: str | None = None


class OrderItemOut(BaseModel):
    dish_id: str
    dish_name: str
    veg_type: str
    spice_level: int
    allergens: list[str]
    unit_price: int
    quantity: int
    line_total: int


class OrderPayload(BaseModel):
    order_id: str
    restaurant_id: str
    restaurant_name: str
    total: int
    eta_minutes: int
    delivery_address: str
    delivery_city: str
    placed_at: str
    cancelled_at: str | None = None
    status: str
    can_cancel: bool
    elapsed_seconds: int
    remaining_eta_minutes: int
    progress_pct: int
    next_stage: str | None = None
    next_stage_in_seconds: int | None = None
    timeline: list[dict] = Field(default_factory=list)
    items: list[OrderItemOut] = Field(default_factory=list)


class OrderOutput(BaseModel):
    ok: bool = True
    error: ToolError | None = None
    order: OrderPayload | None = None
