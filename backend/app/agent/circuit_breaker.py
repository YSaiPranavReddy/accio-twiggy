from __future__ import annotations

import random
import re
import threading
import time
from dataclasses import dataclass
from typing import Any

_RETRY_AFTER_RE = re.compile(r"retry[-_\s]?after[\"'=:\s]+(\d+(?:\.\d+)?)", re.IGNORECASE)


@dataclass
class _ProviderState:
    status: str = "CLOSED"  # CLOSED | OPEN | HALF_OPEN
    consecutive_failures: int = 0
    open_until: float = 0.0
    last_reason: str | None = None
    last_failure_at: float = 0.0


_lock = threading.Lock()
_states: dict[str, _ProviderState] = {}

BASE_COOLDOWN_SECONDS = 15.0
MAX_COOLDOWN_SECONDS = 180.0
FAILURE_THRESHOLD = 2


def classify_provider_error(exc: Exception) -> str:
    """Classify an LLM provider exception into a clean fallback reason tag."""
    msg = str(exc or "").lower()
    status_code = getattr(exc, "status_code", None)
    if status_code is None:
        resp = getattr(exc, "response", None)
        if resp is not None:
            status_code = getattr(resp, "status_code", None)

    if status_code == 429 or "429" in msg or "rate limit" in msg or "resource_exhausted" in msg or "quota" in msg:
        return "providers_rate_limited"
    if isinstance(exc, TimeoutError) or "timeout" in msg or "timed out" in msg:
        return "providers_timeout"
    if (isinstance(status_code, int) and 500 <= status_code <= 599) or any(
        tok in msg for tok in ("500", "502", "503", "504", "overloaded", "unavailable", "internal server error")
    ):
        return "providers_unavailable"
    return "providers_error"


def extract_retry_after_seconds(exc: Exception) -> float | None:
    """Read Retry-After duration from exception response headers or message, clamped safely."""
    resp = getattr(exc, "response", None)
    if resp is not None:
        headers = getattr(resp, "headers", None) or {}
        raw = headers.get("retry-after") or headers.get("Retry-After")
        if raw is not None:
            try:
                val = float(raw)
                return max(1.0, min(val, 300.0))
            except (TypeError, ValueError):
                pass
    m = _RETRY_AFTER_RE.search(str(exc or ""))
    if m:
        try:
            return max(1.0, min(float(m.group(1)), 300.0))
        except ValueError:
            pass
    return None


def allow_request(provider: str, *, now: float | None = None) -> tuple[bool, str | None]:
    """Return (allowed, skip_reason). Allows one HALF_OPEN probe once cooldown expires."""
    from app.agent.fault_context import is_chaos_active

    if is_chaos_active():
        # Never let request-local Chaos simulations read or trip shared circuit breakers
        return True, None
    current = now if now is not None else time.monotonic()
    with _lock:
        st = _states.get(provider)
        if st is None or st.status == "CLOSED":
            return True, None
        if st.status == "OPEN":
            if current >= st.open_until:
                st.status = "HALF_OPEN"
                return True, None
            return False, st.last_reason or "circuit_open"
        # HALF_OPEN: allow recovery probe
        return True, None


def record_success(provider: str) -> None:
    from app.agent.fault_context import is_chaos_active

    if is_chaos_active():
        return
    with _lock:
        st = _states.get(provider)
        if st is None:
            return
        st.status = "CLOSED"
        st.consecutive_failures = 0
        st.open_until = 0.0
        st.last_reason = None


def record_failure(
    provider: str,
    exc: Exception,
    *,
    now: float | None = None,
    jitter_fn: Any = None,
) -> dict[str, Any]:
    """Record a provider failure and open the circuit with exponential backoff + jitter."""
    from app.agent.fault_context import is_chaos_active

    current = now if now is not None else time.monotonic()
    reason = classify_provider_error(exc)
    if is_chaos_active():
        # Exclude injected Chaos faults from shared provider health metrics
        return {"reason": reason, "status": "ISOLATED", "cooldown_seconds": 0.0}
    retry_after = extract_retry_after_seconds(exc)
    jitter = float(jitter_fn()) if jitter_fn else random.uniform(0.85, 1.15)

    with _lock:
        st = _states.setdefault(provider, _ProviderState())
        st.consecutive_failures += 1
        st.last_reason = reason
        st.last_failure_at = current

        should_open = (
            st.status == "HALF_OPEN"
            or reason == "providers_rate_limited"
            or retry_after is not None
            or st.consecutive_failures >= FAILURE_THRESHOLD
        )
        if should_open:
            exp = max(0, st.consecutive_failures - 1)
            backoff = min(MAX_COOLDOWN_SECONDS, BASE_COOLDOWN_SECONDS * (2 ** min(exp, 4)))
            base_wait = max(retry_after, BASE_COOLDOWN_SECONDS) if retry_after is not None else backoff
            cooldown = min(MAX_COOLDOWN_SECONDS, max(1.0, base_wait * jitter))
            st.status = "OPEN"
            st.open_until = current + cooldown
            return {"reason": reason, "status": "OPEN", "cooldown_seconds": round(cooldown, 2)}

        return {"reason": reason, "status": st.status, "cooldown_seconds": 0.0}


def get_circuit_snapshot() -> dict[str, dict[str, Any]]:
    now = time.monotonic()
    with _lock:
        return {
            p: {
                "status": s.status,
                "consecutive_failures": s.consecutive_failures,
                "remaining_cooldown_s": round(max(0.0, s.open_until - now), 2) if s.status == "OPEN" else 0.0,
                "last_reason": s.last_reason,
            }
            for p, s in _states.items()
        }


def reset_circuit_breakers() -> None:
    with _lock:
        _states.clear()
