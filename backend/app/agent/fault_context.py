from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any

ALLOWLISTED_CHAOS_EVENTS = (
    "normal_control",
    "gemini_unavailable",
    "both_providers_unavailable",
    "slow_provider",
    "weather_unavailable",
    "kitchen_closed_after_preview",
    "cart_changed_after_preview",
)


@dataclass
class FaultInjectionState:
    event: str = "normal_control"
    provider_events: list[dict[str, Any]] = field(default_factory=list)
    weather_cache_bypassed: bool = False
    injected_count: int = 0

    def record_step(self, step: str, adapter: str, origin: str, detail: str = "") -> None:
        self.provider_events.append(
            {"step": step, "adapter": adapter, "origin": origin, "detail": detail}
        )


_fault_var: ContextVar[FaultInjectionState | None] = ContextVar("twiggy_fault_injection", default=None)


@contextmanager
def activate_fault(event: str) -> Generator[FaultInjectionState, None, None]:
    """Install a strictly request-local Chaos fault hook without mutating shared state."""
    safe_event = event if event in ALLOWLISTED_CHAOS_EVENTS else "normal_control"
    state = FaultInjectionState(event=safe_event)
    tok = _fault_var.set(state)
    try:
        yield state
    finally:
        _fault_var.reset(tok)


def get_active_fault() -> FaultInjectionState | None:
    return _fault_var.get()


def is_chaos_active() -> bool:
    st = _fault_var.get()
    return st is not None and st.event != "normal_control"
