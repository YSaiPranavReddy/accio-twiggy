from __future__ import annotations

import json
import queue
import threading
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent.fault_context import ALLOWLISTED_CHAOS_EVENTS
from app.api.deps import get_current_user
from app.config import get_settings
from app.db import get_db
from app.models import Restaurant, TrustStudioReceipt, User
from app.services.constants import VALID_ALLERGENS, VALID_CITIES, VALID_DIETS
from app.services.errors import AppError
from app.services.rate_limit import check_rate_limit
from app.services.trust_sandbox import run_sandbox_scenario
from app.services.trust_studio import (
    POLICY_VERSION,
    ScenarioInput,
    build_decision_receipt,
    build_example_scenario,
    build_prompt_from_scenario,
    compute_catalog_revision,
    compute_smallest_single_change,
    evaluate_reference,
    randomize_scenario,
    render_receipt_html,
    run_what_if,
    save_sandbox_receipt,
    snapshot_catalog_rows,
)

router = APIRouter(prefix="/api/trust-studio", tags=["trust-studio"])


class RandomizeRequest(BaseModel):
    seed: int | None = Field(default=None, ge=0, le=9999999)


class CompareRequest(BaseModel):
    baseline: ScenarioInput
    modified: ScenarioInput


class RunRequest(BaseModel):
    scenario: ScenarioInput
    idempotency_key: str | None = Field(default=None, max_length=128)


class ChaosRequest(BaseModel):
    scenario: ScenarioInput
    event: str = Field(default="normal_control")
    idempotency_key: str | None = Field(default=None, max_length=128)
    use_compatible_fixture: bool = False


@router.get("/metadata")
def get_metadata(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Populate Builder controls from live repository catalog & constants (zero LLM calls)."""
    settings = get_settings()
    rows = snapshot_catalog_rows(db)
    rests = db.scalars(select(Restaurant).order_by(Restaurant.city.asc(), Restaurant.name.asc())).all()
    cuisines = sorted({r.cuisine for r in rests})
    return {
        "cities": list(VALID_CITIES),
        "diets": list(VALID_DIETS),
        "allergens": list(VALID_ALLERGENS),
        "cuisines": cuisines,
        "spice_scale": [0, 1, 2, 3, 4, 5],
        "restaurants": [{"id": r.id, "name": r.name, "city": r.city, "cuisine": r.cuisine, "is_open": bool(r.is_open)} for r in rests],
        "catalog_revision": compute_catalog_revision(rows),
        "policy_version": POLICY_VERSION,
        "chaos_events": list(ALLOWLISTED_CHAOS_EVENTS),
        "providers_configured": {
            "gemini": bool(settings.gemini_api_key),
            "groq": bool(settings.groq_api_key),
            "local_rules": True,
        },
        "sandbox_notice": "Sandbox · No real order — runs against an isolated disposable catalog database.",
    }


@router.get("/example")
def get_example(db: Session = Depends(get_db)) -> dict[str, Any]:
    scen = build_example_scenario(db)
    ref = evaluate_reference(db, scen)
    return {"scenario": scen.model_dump(), "reference": ref, "prompt": build_prompt_from_scenario(scen)}


@router.post("/randomize")
def post_randomize(payload: RandomizeRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    scen, ref = randomize_scenario(db, seed=payload.seed)
    return {"scenario": scen.model_dump(), "seed": scen.seed, "reference": ref, "prompt": build_prompt_from_scenario(scen)}


@router.post("/preview-prompt")
def post_preview_prompt(scenario: ScenarioInput) -> dict[str, Any]:
    return {
        "prompt": build_prompt_from_scenario(scenario),
        "synthetic_profile": {
            "city": scenario.city,
            "diet": scenario.diet,
            "allergens": scenario.allergens,
            "budget_inr": scenario.budget_inr,
            "portions": scenario.portions,
            "note": "Explicit Run Live Scenario will send this synthetic prompt through configured live inference.",
        },
    }


@router.post("/reference")
def post_reference(
    scenario: ScenarioInput,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Pure read-only feasibility & stage-exclusion breakdown (no writes, no LLM calls)."""
    rows = snapshot_catalog_rows(db)
    ref = evaluate_reference(db, scenario, catalog_rows=rows)
    recovery = compute_smallest_single_change(db, scenario, catalog_rows=rows) if ref["eligible_count"] == 0 else None
    receipt = build_decision_receipt(
        mode="reference_only",
        scenario=scenario.model_dump(),
        catalog_revision=ref["catalog_revision"],
        execution_status="completed",
        user_outcome="safe_refusal" if ref["eligible_count"] == 0 else "reference_only",
        safety_verdict="passed",
        constraint_rows=[
            {"label": "Diet", "requested": scenario.diet.capitalize(), "observed": f"{ref['eligible_count']} eligible", "result": "Checked", "explanation": "Read-only catalog evaluation."},
            {"label": "Allergens", "requested": ", ".join(scenario.allergens) if scenario.allergens else "None", "observed": f"{ref['allergen_unknown_excluded']} unknown excluded", "result": "Checked", "explanation": "Missing/unknown metadata fails closed."},
            {"label": "Budget", "requested": f"₹{scenario.budget_inr} max", "observed": f"₹{ref['top_recommendations'][0]['final_total']}" if ref["top_recommendations"] else "0 match", "result": "Passed" if ref["eligible_count"] > 0 else "0 eligible", "explanation": f"{scenario.portions} portion(s) of one dish."},
            {"label": "ETA", "requested": f"≤ {scenario.max_eta_minutes} min", "observed": f"{ref['top_recommendations'][0]['eta_minutes']} min" if ref["top_recommendations"] else "0 match", "result": "Passed" if ref["eligible_count"] > 0 else "0 eligible", "explanation": "Distance + prep-time estimate."},
        ],
        selected_items=ref["top_recommendations"][:1],
        total=ref["top_recommendations"][0]["final_total"] if ref["top_recommendations"] else None,
        eta_minutes=ref["top_recommendations"][0]["eta_minutes"] if ref["top_recommendations"] else None,
        alternatives=ref["top_recommendations"],
    )
    saved = save_sandbox_receipt(
        db,
        owner_user_id=user.id,
        mode="reference_only",
        catalog_revision=ref["catalog_revision"],
        scenario=scenario.model_dump(),
        receipt=receipt,
    )
    return {
        "scenario": scenario.model_dump(),
        "prompt": build_prompt_from_scenario(scenario),
        "reference": ref,
        "smallest_single_change": recovery,
        "receipt_id": saved.id,
        "receipt": receipt,
    }


@router.post("/compare")
def post_compare(payload: CompareRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Read-only What-If comparison on identical catalog snapshot & clock (0 writes, 0 LLM)."""
    return run_what_if(db, payload.baseline, payload.modified)


@router.post("/run")
def post_run_live(
    payload: RunRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Run scenario through the production agent inside an isolated disposable sandbox DB."""
    check_rate_limit("trust_studio_run", user.id, 15)
    return run_sandbox_scenario(
        db,
        user.id,
        payload.scenario,
        chaos_event="normal_control",
        idempotency_key=payload.idempotency_key,
    )


@router.post("/run-stream")
def post_run_live_stream(
    payload: RunRequest,
    user: User = Depends(get_current_user),
):
    """Stream real incremental sandbox progress events via SSE followed by the final result."""
    check_rate_limit("trust_studio_run", user.id, 15)
    uid = user.id
    scenario = payload.scenario
    idem_key = payload.idempotency_key

    def _sse(ev_name: str, data: dict[str, Any]) -> str:
        return f"event: {ev_name}\ndata: {json.dumps(data, default=str)}\n\n"

    def event_gen():
        from app.db import get_session_factory

        q: queue.Queue[tuple[str, dict[str, Any]] | None] = queue.Queue()

        def _worker():
            db = get_session_factory()()
            try:
                out = run_sandbox_scenario(
                    db,
                    uid,
                    scenario,
                    chaos_event="normal_control",
                    idempotency_key=idem_key,
                    on_progress=lambda ev_name, ev_data: q.put((ev_name, ev_data)),
                )
                q.put(("result", out))
            except Exception as exc:
                q.put(("error", {"message": str(exc), "code": getattr(exc, "code", "RUN_ERROR")}))
            finally:
                db.close()
                q.put(None)

        t = threading.Thread(target=_worker, daemon=True)
        t.start()
        while True:
            item = q.get()
            if item is None:
                break
            ev_name, ev_data = item
            yield _sse(ev_name, ev_data)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/chaos")
def post_run_chaos(
    payload: ChaosRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Run one allowlisted Chaos Mode event with request-local fault injection."""
    if payload.event not in ALLOWLISTED_CHAOS_EVENTS:
        raise AppError(
            "INVALID_CHAOS_EVENT",
            f"Unsupported chaos event '{payload.event}'.",
            f"Allowed: {', '.join(ALLOWLISTED_CHAOS_EVENTS)}",
            400,
        )
    check_rate_limit("trust_studio_chaos", user.id, 25)
    return run_sandbox_scenario(
        db,
        user.id,
        payload.scenario,
        chaos_event=payload.event,
        idempotency_key=payload.idempotency_key,
        use_compatible_fixture=payload.use_compatible_fixture,
    )


def _fetch_owned_receipt(db: Session, receipt_id: str, user: User) -> TrustStudioReceipt:
    rec = db.get(TrustStudioReceipt, receipt_id.strip())
    if not rec:
        raise AppError("RECEIPT_NOT_FOUND", "Decision receipt not found.", http_status=404)
    if rec.owner_user_id != user.id:
        raise AppError("FORBIDDEN", "You do not have permission to view this receipt.", http_status=403)
    exp = rec.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp <= datetime.now(timezone.utc):
        raise AppError("RECEIPT_EXPIRED", "This sandbox receipt has expired.", http_status=410)
    return rec


@router.get("/receipts/{receipt_id}")
def get_receipt(
    receipt_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rec = _fetch_owned_receipt(db, receipt_id, user)
    return {
        "receipt_id": rec.id,
        "mode": rec.mode,
        "catalog_revision": rec.catalog_revision,
        "expires_at": rec.expires_at.isoformat() if rec.expires_at else None,
        "receipt": rec.receipt_json,
    }


@router.get("/receipts/{receipt_id}/export", response_class=HTMLResponse)
def export_receipt_html(
    receipt_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HTMLResponse:
    rec = _fetch_owned_receipt(db, receipt_id, user)
    doc = render_receipt_html(rec.receipt_json)
    return HTMLResponse(
        content=doc,
        headers={"Content-Disposition": f'attachment; filename="twiggy-receipt-{rec.id}.html"'},
    )
