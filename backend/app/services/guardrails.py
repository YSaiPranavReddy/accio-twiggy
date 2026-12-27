from __future__ import annotations

from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo

from app.config import get_settings
from app.models import Dish, Restaurant
from app.services.constants import (
    ALLERGEN_ALIASES,
    CITY_ALIASES,
    DIET_ALIASES,
    DIET_STRICTNESS,
    VALID_ALLERGENS,
    VALID_CITIES,
    VALID_DIETS,
)
from app.services.errors import AppError

IST = ZoneInfo("Asia/Kolkata")


def normalize_city(city: str) -> str:
    key = city.strip().lower()
    if key in CITY_ALIASES:
        return CITY_ALIASES[key]
    for valid in VALID_CITIES:
        if valid.lower() == key:
            return valid
    raise AppError(
        code="INVALID_CITY",
        message=f"Unsupported city '{city}'.",
        suggestion=f"Choose one of: {', '.join(VALID_CITIES)}.",
        http_status=400,
    )


def normalize_diet(diet: str) -> str:
    key = diet.strip().lower()
    if key in DIET_ALIASES:
        return DIET_ALIASES[key]
    if key in VALID_DIETS:
        return key
    raise AppError(
        code="INVALID_DIET",
        message=f"Unsupported diet '{diet}'.",
        suggestion=f"Choose one of: {', '.join(VALID_DIETS)}.",
        http_status=400,
    )


def normalize_allergens(raw: list[str] | None) -> list[str]:
    """Normalize allergen names; reject unknown terms so the agent clarifies instead of guessing."""
    if not raw:
        return []
    normalized: set[str] = set()
    unknown: list[str] = []
    for item in raw:
        if not item or not item.strip():
            continue
        key = item.strip().lower().replace("-", "_")
        # Check exact canonical match, alias, or space-normalized alias
        if key in VALID_ALLERGENS:
            normalized.add(key)
        elif key in ALLERGEN_ALIASES:
            normalized.add(ALLERGEN_ALIASES[key])
        elif key.replace("_", " ") in ALLERGEN_ALIASES:
            normalized.add(ALLERGEN_ALIASES[key.replace("_", " ")])
        else:
            unknown.append(item.strip())
    if unknown:
        raise AppError(
            code="UNKNOWN_ALLERGEN",
            message=f"Unrecognized allergen(s): {', '.join(unknown)}.",
            suggestion=f"Please clarify using our allergen list: {', '.join(VALID_ALLERGENS)}.",
            http_status=400,
        )
    return sorted(normalized)


def tighten_diet(base_diet: str, extra_diet: str | None) -> str:
    base = normalize_diet(base_diet)
    if not extra_diet:
        return base
    extra = normalize_diet(extra_diet)
    return base if DIET_STRICTNESS[base] >= DIET_STRICTNESS[extra] else extra


def merge_allergens(base: list[str] | None, extra: list[str] | None) -> list[str]:
    """Monotonic union: restrictions only tighten, never loosen."""
    b = normalize_allergens(base)
    e = normalize_allergens(extra)
    return sorted(set(b) | set(e))


def is_dish_allowed_for_diet(dish: Dish, diet: str) -> bool:
    d = normalize_diet(diet)
    if d == "nonveg":
        return True
    if d == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    if d == "veg":
        return dish.veg_type == "veg"
    if d == "jain":
        return bool(dish.jain_friendly) and dish.veg_type == "veg"
    return False


def find_dish_allergen_conflicts(dish: Dish, allergens: list[str]) -> list[str]:
    dish_allergens = {a.lower() for a in (dish.allergens or [])}
    user_allergens = {a.lower() for a in allergens}
    return sorted(dish_allergens & user_allergens)


def is_dish_safe(dish: Dish, diet: str, allergens: list[str]) -> tuple[bool, list[str]]:
    reasons: list[str] = []
    if not isinstance(dish.allergens, list) or any(tag not in VALID_ALLERGENS for tag in dish.allergens):
        return False, ["unknown allergen information"]
    if not is_dish_allowed_for_diet(dish, diet):
        if diet == "jain":
            reasons.append(f"not Jain-friendly (veg_type={dish.veg_type}, jain_friendly={dish.jain_friendly})")
        else:
            reasons.append(f"violates {diet} diet (dish is {dish.veg_type})")
    conflicts = find_dish_allergen_conflicts(dish, allergens)
    if conflicts:
        reasons.append(f"contains allergen(s): {', '.join(conflicts)}")
    return len(reasons) == 0, reasons


def _parse_hhmm(value: str) -> time:
    hh, mm = value.strip().split(":")
    return time(hour=int(hh), minute=int(mm))


def is_within_open_hours(open_hours: str, now: datetime | None = None) -> bool:
    """Check HH:MM-HH:MM range in IST, correctly handling overnight ranges such as 18:00-02:00."""
    try:
        start_s, end_s = open_hours.split("-", 1)
        start = _parse_hhmm(start_s)
        end = _parse_hhmm(end_s)
    except Exception:
        return True
    ref = (now or datetime.now(timezone.utc)).astimezone(IST).time()
    if start <= end:
        return start <= ref <= end
    # Overnight span (e.g., 18:00-02:00)
    return ref >= start or ref <= end


def check_restaurant_open(
    restaurant: Restaurant,
    enforce_hours: bool | None = None,
    now: datetime | None = None,
) -> tuple[bool, str | None]:
    if not restaurant.is_open:
        return False, f"{restaurant.name} is currently closed."
    should_check_hours = enforce_hours if enforce_hours is not None else get_settings().enforce_open_hours
    if should_check_hours and not is_within_open_hours(restaurant.open_hours, now=now):
        return False, f"{restaurant.name} is outside its opening hours ({restaurant.open_hours} IST)."
    return True, None


def assert_restaurant_open(restaurant: Restaurant, enforce_hours: bool | None = None) -> None:
    open_now, reason = check_restaurant_open(restaurant, enforce_hours=enforce_hours)
    if not open_now:
        raise AppError(
            code="RESTAURANT_CLOSED",
            message=reason or f"{restaurant.name} is currently closed.",
            suggestion="Search for open restaurants in your city.",
            http_status=400,
        )
