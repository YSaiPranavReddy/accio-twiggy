from __future__ import annotations

from datetime import datetime, timezone

from app.config import get_settings
from app.models import Order
from app.services.constants import CANCELLABLE_STAGES, STAGE_THRESHOLDS_SECONDS


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def compute_order_status(order: Order, now: datetime | None = None, time_scale: float | None = None) -> dict:
    """Compute current order status deterministically from placed_at + elapsed time.

    This guarantees sleeping/restarting servers never freeze order progression.
    """
    current = _ensure_utc(now) if now else datetime.now(timezone.utc)
    placed = _ensure_utc(order.placed_at)
    scale = time_scale if time_scale is not None else get_settings().order_time_scale
    scale = max(scale, 0.001)

    if order.cancelled_at is not None:
        cancelled_at = _ensure_utc(order.cancelled_at)
        return {
            "status": "CANCELLED",
            "can_cancel": False,
            "elapsed_seconds": max(0, int((cancelled_at - placed).total_seconds())),
            "remaining_eta_minutes": 0,
            "progress_pct": 0,
            "next_stage": None,
            "next_stage_in_seconds": None,
            "timeline": _build_timeline("CANCELLED", placed, scale),
        }

    elapsed_real = max(0.0, (current - placed).total_seconds())
    elapsed_scaled = elapsed_real * scale

    status = STAGE_THRESHOLDS_SECONDS[0][0]
    status_idx = 0
    next_stage: str | None = None
    next_stage_in: int | None = None
    for idx, (stage_name, threshold) in enumerate(STAGE_THRESHOLDS_SECONDS):
        if elapsed_scaled >= threshold:
            status = stage_name
            status_idx = idx
        else:
            next_stage = stage_name
            next_stage_in = int(max(1, round((threshold - elapsed_scaled) / scale)))
            break

    max_threshold = STAGE_THRESHOLDS_SECONDS[-1][1]
    num_segments = max(1, len(STAGE_THRESHOLDS_SECONDS) - 1)
    if status == "DELIVERED":
        remaining_eta = 0
        progress_pct = 100
    else:
        # Align progress_pct evenly across the 5 visual stepper milestones (0/25/50/75/100%)
        seg_start = STAGE_THRESHOLDS_SECONDS[status_idx][1]
        seg_end = STAGE_THRESHOLDS_SECONDS[status_idx + 1][1]
        seg_frac = min(1.0, max(0.0, (elapsed_scaled - seg_start) / max(1e-6, seg_end - seg_start)))
        progress_pct = int(round(((status_idx + seg_frac) / num_segments) * 100))

        # Keep remaining ETA tied to true elapsed time fraction
        fraction_done = min(1.0, elapsed_scaled / max_threshold)
        remaining_eta = max(1, int(round(order.eta_minutes * (1.0 - fraction_done))))

    return {
        "status": status,
        "can_cancel": status in CANCELLABLE_STAGES,
        "elapsed_seconds": int(elapsed_real),
        "remaining_eta_minutes": remaining_eta,
        "progress_pct": progress_pct,
        "next_stage": next_stage,
        "next_stage_in_seconds": next_stage_in,
        "timeline": _build_timeline(status, placed, scale),
    }


def _build_timeline(current_status: str, placed: datetime, scale: float) -> list[dict]:
    if current_status == "CANCELLED":
        return [{"stage": "PLACED", "completed": True}, {"stage": "CANCELLED", "completed": True}]
    reached = True
    steps = []
    for stage_name, _threshold in STAGE_THRESHOLDS_SECONDS:
        steps.append({"stage": stage_name, "completed": reached, "current": stage_name == current_status})
        if stage_name == current_status:
            reached = False
    return steps
