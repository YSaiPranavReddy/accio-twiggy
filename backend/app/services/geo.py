from __future__ import annotations

import math

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Restaurant

EARTH_RADIUS_KM = 6371.0


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def compute_eta_minutes(
    prep_minutes: int,
    user_lat: float,
    user_lng: float,
    rest_lat: float,
    rest_lng: float,
    minutes_per_km: float | None = None,
) -> int:
    rate = minutes_per_km if minutes_per_km is not None else get_settings().eta_minutes_per_km
    km = haversine_km(user_lat, user_lng, rest_lat, rest_lng)
    return int(math.ceil(prep_minutes + km * rate))


def get_city_center(db: Session, city: str) -> tuple[float, float]:
    row = db.execute(
        select(func.avg(Restaurant.lat), func.avg(Restaurant.lng)).where(Restaurant.city == city)
    ).first()
    if row and row[0] is not None and row[1] is not None:
        return float(row[0]), float(row[1])
    # Fallback coordinates if city table is unexpectedly empty
    defaults = {
        "Bengaluru": (12.9716, 77.5946),
        "Mumbai": (19.0760, 72.8777),
        "Delhi": (28.6139, 77.2090),
        "Hyderabad": (17.3850, 78.4867),
        "Pune": (18.5204, 73.8567),
        "Chennai": (13.0827, 80.2707),
    }
    return defaults.get(city, (12.9716, 77.5946))
