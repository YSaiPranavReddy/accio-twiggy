from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db, get_session_factory
from app.models import User
from app.schemas.api import CartItemRequest, PlaceOrderRequest, PreviewOrderRequest
from app.services import commerce
from app.services.constraints import build_constraints_snapshot
from app.services.recommendations import get_explainable_recommendations

router = APIRouter(prefix="/api", tags=["commerce"])


@router.get("/recommendations")
def explainable_recommendations(
    query: str | None = None,
    cuisine: str | None = None,
    veg_only: bool = False,
    max_price: int | None = Query(default=None, ge=1),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta: int | None = Query(default=None, ge=1),
    min_spice: int | None = Query(default=None, ge=0, le=5),
    exclude_allergens: str | None = None,
    quantity: int = Query(default=1, ge=1, le=50),
    limit: int = Query(default=4, ge=1, le=8),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    extra = [a.strip() for a in exclude_allergens.split(",") if a.strip()] if exclude_allergens else None
    return get_explainable_recommendations(
        db,
        user,
        query=query,
        cuisine=cuisine,
        veg_only=veg_only,
        max_price=max_price,
        min_rating=min_rating,
        max_eta=max_eta,
        min_spice=min_spice,
        exclude_allergens=extra,
        quantity=quantity,
        limit=limit,
    )


@router.get("/constraints")
def get_active_constraints(
    session_id: str | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    from app.models import ChatSession
    from sqlalchemy import select

    session = None
    if session_id:
        session = db.scalar(select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id))
    return build_constraints_snapshot(db, user, session)


@router.get("/restaurants")
def list_restaurants(
    query: str | None = None,
    cuisine: str | None = None,
    veg_only: bool = False,
    max_price: int | None = Query(default=None, ge=1),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta: int | None = Query(default=None, ge=1),
    min_spice: int | None = Query(default=None, ge=0, le=5),
    exclude_allergens: str | None = None,
    include_closed: bool = False,
    limit: int = Query(default=15, ge=1, le=30),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    extra = [a.strip() for a in exclude_allergens.split(",") if a.strip()] if exclude_allergens else None
    return commerce.search_restaurants(
        db,
        user,
        query=query,
        cuisine=cuisine,
        veg_only=veg_only,
        max_price=max_price,
        min_rating=min_rating,
        max_eta=max_eta,
        min_spice=min_spice,
        exclude_allergens=extra,
        include_closed=include_closed,
        limit=limit,
    )


@router.get("/restaurants/{restaurant_id}/menu")
def restaurant_menu(
    restaurant_id: str,
    query: str | None = None,
    max_price: int | None = Query(default=None, ge=1),
    min_spice: int | None = Query(default=None, ge=0, le=5),
    exclude_allergens: str | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    extra = [a.strip() for a in exclude_allergens.split(",") if a.strip()] if exclude_allergens else None
    return commerce.get_menu(
        db,
        user,
        restaurant_id=restaurant_id,
        exclude_allergens=extra,
        query=query,
        max_price=max_price,
        min_spice=min_spice,
    )


@router.get("/cart")
def get_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    return commerce.view_cart(db, user)


@router.post("/cart/items")
def update_cart_item(
    payload: CartItemRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return commerce.add_to_cart(
        db,
        user,
        dish_id=payload.dish_id,
        quantity=payload.quantity,
        exclude_allergens=payload.exclude_allergens,
    )


@router.delete("/cart")
def delete_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    return commerce.clear_cart(db, user)


@router.post("/orders/preview")
def preview_order_endpoint(
    payload: PreviewOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return commerce.preview_order(
        db,
        user,
        max_total=payload.max_total,
        ack_token=payload.ack_token,
    )


@router.post("/orders")
def place_order_endpoint(
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return commerce.place_order(db, user, confirmation_id=payload.confirmation_id)


@router.get("/orders")
def get_orders(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    return {"orders": commerce.list_orders(db, user)}


@router.get("/orders/{order_id}")
def get_order(order_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    return commerce.track_order(db, user, order_id=order_id)


@router.post("/orders/{order_id}/cancel")
def cancel_order_endpoint(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return commerce.cancel_order(db, user, order_id=order_id)


@router.get("/orders/{order_id}/stream")
async def stream_order_status(order_id: str, user: User = Depends(get_current_user)):
    """Live order-status SSE stream (G3)."""

    async def event_gen():
        last_status = None
        last_pct = None
        for _ in range(120):
            db = get_session_factory()()
            try:
                data = commerce.track_order(db, user, order_id=order_id)
            except Exception:
                yield f"event: error\ndata: {json.dumps({'message': 'Order not found'})}\n\n"
                return
            finally:
                db.close()

            if data["status"] != last_status or data["progress_pct"] != last_pct:
                last_status = data["status"]
                last_pct = data["progress_pct"]
                yield f"event: order_status\ndata: {json.dumps(data)}\n\n"

            if data["status"] in ("DELIVERED", "CANCELLED"):
                return
            await asyncio.sleep(2.0)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
