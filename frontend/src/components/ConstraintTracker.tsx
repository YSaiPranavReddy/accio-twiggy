import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Lock, ShieldCheck, XCircle } from "lucide-react";
import type { ConstraintTrackerState } from "../types";

interface Props {
  constraints: ConstraintTrackerState | null;
}

export const ConstraintTracker: React.FC<Props> = ({ constraints }) => {
  const [open, setOpen] = useState(true);
  if (!constraints) return null;

  const changed = new Set(constraints.recently_changed || []);
  const liveChecks = constraints.live_checks || [];

  const emojiForKey: Record<string, string> = {
    diet: "🥗",
    allergens: "🥜",
    max_budget: "💰",
    max_eta: "⏱️",
    spice_preference: "🌶️",
    city: "📍",
    target_quantity: "👥",
  };

  const rows: Array<{
    key: string;
    emoji: string;
    label: string;
    value: string;
    satisfied: boolean;
    locked?: boolean;
    badge?: string;
  }> =
    liveChecks.length > 0
      ? liveChecks.map((c) => ({
          key: c.key,
          emoji: emojiForKey[c.key] || "✓",
          label: c.label,
          value: c.status_text,
          satisfied: c.satisfied,
          locked: c.locked,
          badge: c.key === "max_budget" ? (constraints.budget_is_hard ? "HARD" : "SOFT") : undefined,
        }))
      : [
          {
            key: "diet",
            emoji: "🥗",
            label: "Diet",
            value: constraints.diet.charAt(0).toUpperCase() + constraints.diet.slice(1),
            satisfied: true,
            locked: constraints.diet_locked,
          },
          {
            key: "allergens",
            emoji: "🥜",
            label: "Allergens",
            value: constraints.allergens.length
              ? constraints.allergens.map((a) => a.replace("_", " ")).join(", ")
              : "None",
            satisfied: true,
            locked: constraints.allergens_locked,
          },
          {
            key: "max_budget",
            emoji: "💰",
            label: "Max budget",
            value: `₹${constraints.max_budget}`,
            satisfied: true,
            badge: constraints.budget_is_hard ? "HARD" : "SOFT",
          },
        ];

  const anyViolated = rows.some((r) => !r.satisfied);
  const hasConflict = Boolean(constraints.conflict?.has_conflict) || anyViolated;

  return (
    <div className="border-b border-silver-200 bg-gradient-to-b from-[#f4f2eb] to-[#fafaf8]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-gold-50/50 transition"
      >
        <div className="flex items-center gap-2.5">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center border ${
              hasConflict
                ? "bg-[#faf0f0] border-[#e3c3c3] text-[#8c2d2d]"
                : "bg-forest-900 border-gold-400/50 text-gold-300"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-bold tracking-[0.12em] uppercase text-forest-900 leading-none">
              Constraint Guardian
            </p>
            <p className="text-[10.5px] mt-1 flex items-center gap-1.5 font-medium text-silver-500">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasConflict ? "bg-[#a33333] animate-pulse" : "bg-forest-600"
                }`}
              />
              {anyViolated
                ? "Cart violates an active requirement"
                : constraints.conflict?.has_conflict
                  ? "Conflict — 0 matching dishes"
                  : `${constraints.feasible_count} safe option${constraints.feasible_count === 1 ? "" : "s"} match`}
            </p>
          </div>
        </div>
        {open ? <ChevronUp className="w-4 h-4 text-silver-400" /> : <ChevronDown className="w-4 h-4 text-silver-400" />}
      </button>

      {open && (
        <div className="px-5 pb-4 space-y-2.5">
          <div className="rounded-2xl border border-gold-200/80 overflow-hidden bg-white shadow-soft divide-y divide-silver-100">
            {rows.map((r) => {
              const highlight = changed.has(r.key);
              return (
                <div
                  key={r.key}
                  className={`flex items-center justify-between gap-2 px-3.5 py-2.5 text-[11px] ${
                    !r.satisfied
                      ? "bg-[#faf0f0]/75"
                      : highlight
                        ? "animate-pulse-highlight bg-gold-100/70"
                        : ""
                  }`}
                >
                  <span className="text-silver-700 flex items-center gap-2 font-medium min-w-0">
                    <span className="text-xs shrink-0">{r.emoji}</span>
                    <span className="truncate">{r.label}</span>
                  </span>
                  <span
                    className={`font-semibold flex items-center gap-1.5 text-right shrink-0 tabular-nums ${
                      r.satisfied ? "text-forest-950" : "text-[#8c2d2d]"
                    }`}
                  >
                    {r.satisfied ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-forest-700 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#a33333] shrink-0" />
                    )}
                    <span>{r.value}</span>
                    {r.locked && (
                      <span
                        className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-forest-900 border border-gold-400/60 shrink-0"
                        title="Locked guardrail"
                      >
                        <Lock className="w-2.5 h-2.5 text-gold-300" />
                      </span>
                    )}
                    {r.badge && (
                      <span
                        className={`text-[9px] font-bold tracking-wider px-1.5 py-0.5 rounded ${
                          r.badge === "HARD"
                            ? "bg-gold-100 text-gold-700 border border-gold-300/80"
                            : "bg-silver-100 text-silver-600 border border-silver-200"
                        }`}
                      >
                        {r.badge}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          {constraints.conflict?.has_conflict && constraints.conflict && (
            <div className="rounded-xl bg-[#faf0f0] border border-[#e3c3c3] p-3 text-[11px] text-[#7b2626] space-y-1.5 animate-fade-up">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-[#a33333] shrink-0" />
                {constraints.conflict.message}
              </p>
              <ul className="list-disc pl-4 space-y-0.5 text-[10px] font-medium">
                {constraints.conflict.suggestions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
