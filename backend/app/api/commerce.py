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


@router.get("/suggestions/time-of-day")
def time_of_day_suggestions(
    hour_ist: int | None = Query(default=None, ge=0, le=23),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Bonus: Time-of-day smart food suggestions computed in IST using real explainable ranking."""
    from datetime import datetime, timezone
    from zoneinfo import ZoneInfo

    ist_now = datetime.now(timezone.utc).astimezone(ZoneInfo("Asia/Kolkata"))
    hour = hour_ist if hour_ist is not None else ist_now.hour

    if 6 <= hour < 11:
        slot, label, cuisine, max_eta, prompt = (
            "breakfast",
            "Good morning — quick breakfast picks",
            "South Indian",
            30,
            "Quick South Indian breakfast under ₹250 within 30 minutes",
        )
    elif 11 <= hour < 16:
        slot, label, cuisine, max_eta, prompt = (
            "lunch",
            "Lunchtime — balanced safe picks",
            None,
            35,
            "A filling lunch under ₹350 within 35 minutes",
        )
    elif 16 <= hour < 19:
        slot, label, cuisine, max_eta, prompt = (
            "snacks",
            "Evening snack hour — light & fast",
            "Street Food",
            30,
            "Quick evening snack under ₹250 within 30 minutes",
        )
    elif 19 <= hour < 23:
        slot, label, cuisine, max_eta, prompt = (
            "dinner",
            "Dinner time — top-rated dishes in your city",
            None,
            40,
            "Top-rated dinner under ₹400",
        )
    else:
        slot, label, cuisine, max_eta, prompt = (
            "late_night",
            "Late-night cravings — fastest open kitchens",
            None,
            35,
            "Something comforting under ₹350 that arrives fast",
        )

    recs = get_explainable_recommendations(
        db,
        user,
        cuisine=cuisine,
        max_price=user.budget,
        max_eta=max_eta,
        limit=3,
    )
    if not recs["recommendations"]:
        recs = get_explainable_recommendations(db, user, max_eta=None, limit=3)

    return {
        "slot": slot,
        "hour_ist": hour,
        "label": label,
        "suggested_prompt": prompt,
        "recommendations": recs["recommendations"],
    }


@router.get("/suggestions/weather")
def weather_suggestions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Bonus: Live weather-aware food suggestions via keyless Open-Meteo API with 15-min cache & offline fallback."""
    from datetime import datetime, timezone
    from zoneinfo import ZoneInfo
    import httpx

    from app.services.weather_cache import get_cached_weather, set_cached_weather

    cached_weather = get_cached_weather(user.city)
    weather_info: dict | None = cached_weather
    cache_hit = cached_weather is not None

    if weather_info is None:
        try:
            resp = httpx.get(
                "https://api.open-meteo.com/v1/forecast",
                params={
                    "latitude": user.lat,
                    "longitude": user.lng,
                    "current": "temperature_2m,precipitation,weather_code",
                },
                timeout=3.5,
            )
            if resp.status_code == 200:
                cur = resp.json().get("current") or {}
                temp = cur.get("temperature_2m")
                precip = float(cur.get("precipitation") or 0.0)
                code = int(cur.get("weather_code") or 0)
                if temp is not None:
                    is_rainy = precip > 0.1 or code in {51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99}
                    weather_info = {
                        "temperature_c": round(float(temp), 1),
                        "precipitation_mm": precip,
                        "weather_code": code,
                        "is_rainy": is_rainy,
                    }
                    set_cached_weather(user.city, weather_info)
        except Exception:
            weather_info = None

    if weather_info:
        t = weather_info["temperature_c"]
        if weather_info["is_rainy"]:
            mood, label, cuisine, min_spice, prompt = (
                "rainy",
                f"🌧️ {t}°C & rainy in {user.city} — hot spicy comfort picks",
                None,
                3,
                "Something hot and spicy for rainy weather under ₹350",
            )
        elif t >= 32:
            mood, label, cuisine, min_spice, prompt = (
                "hot",
                f"☀️ {t}°C & warm in {user.city} — light, cooling picks",
                "Healthy",
                None,
                "Something light and fresh for hot weather under ₹300",
            )
        elif t <= 22:
            mood, label, cuisine, min_spice, prompt = (
                "cool",
                f"🌥️ {t}°C & cool in {user.city} — cozy warm bowls & biryani",
                "Biryani",
                None,
                "Warm cozy biryani or curry under ₹400",
            )
        else:
            mood, label, cuisine, min_spice, prompt = (
                "pleasant",
                f"🌤️ {t}°C in {user.city} — top-rated picks right now",
                None,
                None,
                "Top-rated meal in my city under ₹350",
            )

        recs = get_explainable_recommendations(
            db,
            user,
            cuisine=cuisine,
            max_price=user.budget,
            min_spice=min_spice,
            limit=3,
        )
        if not recs["recommendations"]:
            recs = get_explainable_recommendations(db, user, max_price=user.budget, limit=3)

        return {
            "source": "open-meteo",
            "cached": cache_hit,
            "mood": mood,
            "weather": weather_info,
            "label": label,
            "suggested_prompt": prompt,
            "recommendations": recs["recommendations"],
        }

    # Graceful offline fallback to IST time-of-day suggestions
    ist_hour = datetime.now(timezone.utc).astimezone(ZoneInfo("Asia/Kolkata")).hour
    fallback = time_of_day_suggestions(hour_ist=ist_hour, user=user, db=db)
    return {
        "source": "time_of_day_fallback",
        "cached": False,
        "mood": fallback["slot"],
        "weather": None,
        "label": f"🕒 {fallback['label']}",
        "suggested_prompt": fallback["suggested_prompt"],
        "recommendations": fallback["recommendations"],
    }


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


@router.get("/cart/recovery")
def get_cart_recovery(
    session_id: str | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Smart Order Recovery: actionable, user-authorized fixes for budget/ETA/allergen issues."""
    from sqlalchemy import select

    from app.models import ChatSession
    from app.services.recovery import build_cart_recovery

    session = None
    if session_id:
        session = db.scalar(select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id))
    return build_cart_recovery(db, user, session)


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


@router.get("/orders/{order_id}/receipt")
def get_order_receipt(order_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    """Return the immutable decision receipt captured at order placement (or honest 'Not recorded')."""
    from app.models import Order
    from sqlalchemy import select

    order = db.scalar(select(Order).where(Order.id == order_id.strip(), Order.user_id == user.id))
    if not order:
        from app.services.errors import AppError

        raise AppError("ORDER_NOT_FOUND", "Order not found.", http_status=404)
    if not order.decision_receipt:
        return {"order_id": order.id, "recorded": False, "message": "Not recorded", "receipt": None}
    return {"order_id": order.id, "recorded": True, "receipt": order.decision_receipt}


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
        # The simulator needs 600 seconds at default speed. Stop at a terminal
        # state or when StreamingResponse cancels the generator on disconnect.
        while True:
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
