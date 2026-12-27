from __future__ import annotations

import json
import logging
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Dish, Restaurant
from app.services.constants import VALID_ALLERGENS

logger = logging.getLogger(__name__)


def seed_dataset(db: Session, data_dir: Path | None = None) -> dict[str, int]:
    """Idempotently seed restaurants and dishes, preserving exact dataset IDs (R001..R120, D0001..D3000)."""
    target = data_dir or get_settings().resolved_data_dir
    rest_count = db.scalar(select(func.count(Restaurant.id))) or 0
    dish_count = db.scalar(select(func.count(Dish.id))) or 0
    if rest_count >= 120 and dish_count >= 3000:
        return {"restaurants": rest_count, "dishes": dish_count, "seeded": 0}

    rests_path = target / "restaurants.json"
    dishes_path = target / "dishes.json"
    if not rests_path.exists() or not dishes_path.exists():
        raise FileNotFoundError(f"Dataset files not found in {target}")

    rests_data = json.loads(rests_path.read_text(encoding="utf-8"))
    dishes_data = json.loads(dishes_path.read_text(encoding="utf-8"))

    # An explicit empty list is different from a missing declaration.
    for dish in dishes_data:
        tags = dish.get("allergens")
        if not isinstance(tags, list) or any(tag not in VALID_ALLERGENS for tag in tags):
            raise ValueError(f"Missing or invalid allergen declaration for {dish.get('id')}")

    existing_rest_ids = set(db.scalars(select(Restaurant.id)).all())
    for r in rests_data:
        if r["id"] not in existing_rest_ids:
            db.add(
                Restaurant(
                    id=r["id"],
                    name=r["name"],
                    city=r["city"],
                    cuisine=r["cuisine"],
                    description=r.get("description", ""),
                    lat=float(r["lat"]),
                    lng=float(r["lng"]),
                    rating=float(r["rating"]),
                    open_hours=r["open_hours"],
                    is_open=bool(r["is_open"]),
                    price_band=int(r.get("price_band", 2)),
                )
            )
    db.flush()

    existing_dish_ids = set(db.scalars(select(Dish.id)).all())
    for d in dishes_data:
        if d["id"] not in existing_dish_ids:
            db.add(
                Dish(
                    id=d["id"],
                    restaurant_id=d["restaurant_id"],
                    name=d["name"],
                    veg_type=d["veg_type"],
                    jain_friendly=bool(d.get("jain_friendly", False)),
                    spice_level=int(d.get("spice_level", 0)),
                    allergens=list(d["allergens"]),
                    price=int(d["price"]),
                    prep_minutes=int(d["prep_minutes"]),
                    rating=float(d.get("rating", 4.0)),
                )
            )
    db.commit()

    final_r = db.scalar(select(func.count(Restaurant.id))) or 0
    final_d = db.scalar(select(func.count(Dish.id))) or 0
    logger.info("Seeded Twiggy Genie dataset: %d restaurants, %d dishes", final_r, final_d)
    return {"restaurants": final_r, "dishes": final_d, "seeded": 1}
