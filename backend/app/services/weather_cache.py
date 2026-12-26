from __future__ import annotations

import threading
import time
from typing import Any

from app.config import get_settings

_lock = threading.Lock()
_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def _city_key(city: str) -> str:
    return (city or "").strip().lower()


def get_cached_weather(city: str) -> dict[str, Any] | None:
    key = _city_key(city)
    if not key:
        return None
    now = time.monotonic()
    with _lock:
        entry = _cache.get(key)
        if not entry:
            return None
        expires_at, data = entry
        if now >= expires_at:
            _cache.pop(key, None)
            return None
        return dict(data)


def set_cached_weather(city: str, data: dict[str, Any], ttl_seconds: int | None = None) -> None:
    key = _city_key(city)
    if not key:
        return
    ttl = ttl_seconds if ttl_seconds is not None else get_settings().weather_cache_ttl_seconds
    if ttl <= 0:
        return
    expires_at = time.monotonic() + ttl
    with _lock:
        if len(_cache) > 256:
            now = time.monotonic()
            for k in [k for k, (exp, _) in _cache.items() if now >= exp]:
                _cache.pop(k, None)
        _cache[key] = (expires_at, dict(data))


def clear_weather_cache() -> None:
    with _lock:
        _cache.clear()
