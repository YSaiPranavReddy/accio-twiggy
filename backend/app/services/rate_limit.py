from __future__ import annotations

import math
import threading
import time
from collections import deque

from fastapi import Request

from app.config import get_settings
from app.services.errors import AppError

_lock = threading.Lock()
_buckets: dict[tuple[str, str], deque[float]] = {}
_MAX_BUCKETS = 10_000


def get_client_ip(request: Request) -> str:
    """Resolve client IP safely (respecting the first hop of X-Forwarded-For behind Render)."""
    xff = request.headers.get("x-forwarded-for")
    if xff:
        first = xff.split(",", 1)[0].strip()
        if first:
            return first
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _prune_expired(now: float, window_seconds: float) -> None:
    if len(_buckets) < _MAX_BUCKETS:
        return
    cutoff = now - window_seconds
    stale_keys = [k for k, q in _buckets.items() if not q or q[-1] <= cutoff]
    for k in stale_keys:
        _buckets.pop(k, None)


def check_rate_limit(scope: str, key: str, limit: int, window_seconds: float = 60.0) -> None:
    """Sliding-window in-memory rate limiter (raises HTTP 429 AppError when exceeded)."""
    if not get_settings().rate_limit_enabled or limit <= 0:
        return
    now = time.monotonic()
    cutoff = now - window_seconds
    bucket_key = (scope, key or "unknown")

    with _lock:
        _prune_expired(now, window_seconds)
        dq = _buckets.get(bucket_key)
        if dq is None:
            dq = deque()
            _buckets[bucket_key] = dq
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= limit:
            retry_after = max(1, int(math.ceil(window_seconds - (now - dq[0]))))
            raise AppError(
                code="RATE_LIMITED",
                message=f"Too many requests for {scope}. Please wait {retry_after}s and try again.",
                suggestion=f"Limit is {limit} requests per {int(window_seconds)} seconds.",
                http_status=429,
                extra={"retry_after_seconds": retry_after, "scope": scope},
            )
        dq.append(now)


def reset_rate_limits() -> None:
    """Clear all buckets (used by automated tests)."""
    with _lock:
        _buckets.clear()
