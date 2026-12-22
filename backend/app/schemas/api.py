from __future__ import annotations

from pydantic import BaseModel, Field


class SignupRequest(BaseModel):
    email: str
    password: str = Field(min_length=6)
    name: str = "Twiggy User"
    address: str | None = None
    city: str = "Bengaluru"
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget: int = Field(default=500, ge=50)


class LoginRequest(BaseModel):
    email: str
    password: str


class EvalTokenRequest(BaseModel):
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: int = Field(default=500, ge=1)
    address: str | None = None


class ProfileUpdateRequest(BaseModel):
    name: str | None = None
    address: str | None = None
    city: str | None = None
    diet: str | None = None
    allergens: list[str] | None = None
    budget: int | None = Field(default=None, ge=50)


class CartItemRequest(BaseModel):
    dish_id: str
    quantity: int = Field(ge=0, le=50)
    exclude_allergens: list[str] | None = None


class PreviewOrderRequest(BaseModel):
    max_total: int | None = Field(default=None, ge=1)
    ack_token: str | None = None


class PlaceOrderRequest(BaseModel):
    confirmation_id: str


class ChatRequest(BaseModel):
    session_id: str | None = None
    message: str = Field(min_length=1, max_length=2000)


class ChatConfirmRequest(BaseModel):
    session_id: str
    action: str = Field(default="confirm", pattern="^(confirm|cancel)$")
