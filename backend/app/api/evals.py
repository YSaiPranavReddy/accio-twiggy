from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException

from app.config import BACKEND_DIR, REPO_ROOT

router = APIRouter(prefix="/api/evals", tags=["evals"])


def _load_case_metadata() -> dict[str, dict[str, Any]]:
    bundled = BACKEND_DIR / "data" / "eval_metadata.json"
    meta = json.loads(bundled.read_text(encoding="utf-8")) if bundled.exists() else {}
    intents_path = REPO_ROOT / "twiggy_genie_v1" / "intents.json"
    if intents_path.exists():
        for c in json.loads(intents_path.read_text(encoding="utf-8")):
            meta[str(c["id"])] = {
                "category": "dataset_intent",
                "profile": c.get("profile") or {},
                "expect": c.get("expect") or {},
            }
    custom_path = REPO_ROOT / "evals" / "custom_cases.json"
    if custom_path.exists():
        for c in json.loads(custom_path.read_text(encoding="utf-8")):
            meta[str(c["id"])] = {
                "category": c.get("category", "custom"),
                "profile": c.get("profile") or {},
                "expect": c.get("expect") or {},
            }
    return meta


def _load_run_file(mode: str) -> dict[str, Any] | None:
    live_path = REPO_ROOT / "evals" / "results" / f"latest_{mode}.json"
    if live_path.exists():
        candidate = json.loads(live_path.read_text(encoding="utf-8"))
        if candidate.get("summary"):
            return candidate
    # Production fallback (Render/Vercel): read bundled sanitized snapshot
    snap_path = BACKEND_DIR / "data" / f"eval_snapshot_{mode}.json"
    if snap_path.exists():
        return json.loads(snap_path.read_text(encoding="utf-8"))
    return None


def _enrich_run(mode: str, raw: dict[str, Any]) -> dict[str, Any]:
    meta_map = _load_case_metadata()
    cases_dict = raw.get("cases") or {}

    failure_counts: Counter[str] = Counter()
    violation_counts: Counter[str] = Counter()
    cat_stats: dict[str, dict[str, int]] = {}
    cases_out: list[dict[str, Any]] = []

    for cid, c in cases_dict.items():
        m = meta_map.get(str(cid), {})
        category = m.get("category", "dataset_intent")
        expect = m.get("expect", {})
        profile = m.get("profile", {})

        for tf in c.get("task_failures") or []:
            failure_counts[tf] += 1
        for v in c.get("violations") or []:
            violation_counts[v.split(":", 1)[0]] += 1

        st = cat_stats.setdefault(category, {"total": 0, "task_ok": 0, "safe_ok": 0})
        st["total"] += 1
        if c.get("task_completed") is True:
            st["task_ok"] += 1
        if c.get("safety_passed") is True:
            st["safe_ok"] += 1

        cases_out.append(
            {
                "id": str(cid),
                "category": category,
                "profile": profile,
                "text": c.get("text", ""),
                "expect": expect,
                "task_completed": c.get("task_completed"),
                "task_failures": c.get("task_failures") or [],
                "safety_passed": c.get("safety_passed") is True,
                "violations": c.get("violations") or [],
                "confirmation_compliant": None if mode == "guardrails" else c.get("confirmation_compliant"),
                "cart_item_count": c.get("cart_item_count", 0),
                "cart_total": c.get("cart_total", 0),
                "tool_calls": c.get("tool_calls", 0),
                "tool_successes": c.get("tool_successes", 0),
                "latency_ms": c.get("latency_ms", 0.0),
                "ttft_ms": c.get("ttft_ms"),
                "cost_usd": c.get("cost_usd", 0.0),
                "providers_used": c.get("providers_used") or [],
                "reply_preview": c.get("reply_preview", ""),
            }
        )

    audited_notes = {}
    if mode == "agent" and not raw.get("summary", {}).get("scoring_version"):
        audited_notes = {
            "10": "Manual audit: valid refusal ('unfortunately, none of the available Chinese spots...') missed by pre-update keyword list.",
            "C_CROSS_CITY": "Manual audit: valid refusal ('I can only deliver to restaurants within Hyderabad!') missed by pre-update keyword list.",
            "C_LOW_BUDGET": "Manual audit: valid Hinglish refusal ('₹50 se kam mein... available nahi hai') + alternative offer missed by pre-update keyword list.",
        }
        for row in cases_out:
            if row["id"] in audited_notes:
                row["audit_note"] = audited_notes[row["id"]]

    categories_out = [
        {"category": k, **v}
        for k, v in sorted(cat_stats.items(), key=lambda kv: (-kv[1]["total"], kv[0]))
    ]

    summary = dict(raw.get("summary") or {})
    if mode == "guardrails":
        # Guardrails mode probes DB/MCP filters only and does NOT exercise confirmation turns
        summary["confirmation_compliance_pct"] = None

    return {
        "mode": mode,
        "summary": summary,
        "failure_categories": [{"code": k, "count": v} for k, v in failure_counts.most_common()],
        "violation_categories": [{"code": k, "count": v} for k, v in violation_counts.most_common()],
        "categories": categories_out,
        "cases": cases_out,
    }


@router.get("/summary")
def get_evals_summary() -> dict[str, Any]:
    out: dict[str, Any] = {"available_modes": [], "runs": {}}
    for mode in ("agent", "guardrails"):
        raw = _load_run_file(mode)
        if raw:
            out["available_modes"].append(mode)
            out["runs"][mode] = raw.get("summary") or {}
    return out


@router.get("/runs/{mode}")
def get_eval_run(mode: str) -> dict[str, Any]:
    if mode not in ("agent", "guardrails"):
        raise HTTPException(status_code=400, detail="Mode must be 'agent' or 'guardrails'.")
    raw = _load_run_file(mode)
    if not raw:
        raise HTTPException(status_code=404, detail=f"No eval results found for mode '{mode}'.")
    return _enrich_run(mode, raw)
