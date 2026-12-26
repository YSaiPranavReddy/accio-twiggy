import React, { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Lock, SlidersHorizontal } from "lucide-react";
import type { ConstraintTrackerState } from "../types";

interface Props {
  constraints: ConstraintTrackerState | null;
}

export const ConstraintTracker: React.FC<Props> = ({ constraints }) => {
  const [open, setOpen] = useState(true);
  if (!constraints) return null;

  const changed = new Set(constraints.recently_changed || []);

  const rows: Array<{
    key: string;
    emoji: string;
    label: string;
    value: string;
    locked?: boolean;
    badge?: string;
  }> = [
    {
      key: "diet",
      emoji: "🥗",
      label: "Diet",
      value: constraints.diet.charAt(0).toUpperCase() + constraints.diet.slice(1),
      locked: constraints.diet_locked,
    },
    {
      key: "allergens",
      emoji: "🥜",
      label: "Allergens",
      value: constraints.allergens.length
        ? constraints.allergens.map((a) => a.replace("_", " ")).join(", ")
        : "None",
      locked: constraints.allergens_locked,
    },
    {
      key: "max_budget",
      emoji: "💰",
      label: "Max budget",
      value: `₹${constraints.max_budget}`,
      badge: constraints.budget_is_hard ? "HARD" : "SOFT",
    },
    {
      key: "spice_preference",
      emoji: "🌶️",
      label: "Spice",
      value: constraints.spice_preference
        ? constraints.spice_preference.charAt(0).toUpperCase() + constraints.spice_preference.slice(1)
        : "Any",
    },
    {
      key: "max_eta",
      emoji: "🕐",
      label: "Deadline",
      value: constraints.max_eta ? `${constraints.max_eta} min` : "Any",
    },
    {
      key: "target_quantity",
      emoji: "👥",
      label: "Quantity",
      value: String(constraints.target_quantity),
    },
  ];

  const hasConflict = Boolean(constraints.conflict?.has_conflict);

  return (
    <div className="border-b border-stone-200/80 bg-gradient-to-b from-stone-50/90 to-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-stone-50 transition"
      >
        <div className="flex items-center gap-2.5">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center ${
              hasConflict ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-700"
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-extrabold text-ink-900 leading-none">Active Constraints</p>
            <p className="text-[10px] mt-1 flex items-center gap-1.5 font-medium text-ink-500">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasConflict ? "bg-red-500 animate-pulse" : "bg-emerald-500"
                }`}
              />
              {hasConflict
                ? "Conflict — 0 matching dishes"
                : `${constraints.feasible_count} safe option${constraints.feasible_count === 1 ? "" : "s"} match`}
            </p>
          </div>
        </div>
        {open ? <ChevronUp className="w-4 h-4 text-ink-400" /> : <ChevronDown className="w-4 h-4 text-ink-400" />}
      </button>

      {open && (
        <div className="px-5 pb-4 space-y-2.5">
          <div className="rounded-2xl border border-stone-200/80 overflow-hidden bg-white shadow-soft divide-y divide-stone-100">
            {rows.map((r) => {
              const highlight = changed.has(r.key);
              return (
                <div
                  key={r.key}
                  className={`flex items-center justify-between px-3.5 py-2 text-[11px] ${
                    highlight ? "animate-pulse-highlight bg-brand-50/60" : ""
                  }`}
                >
                  <span className="text-ink-600 flex items-center gap-2 font-medium">
                    <span className="text-xs">{r.emoji}</span>
                    <span>{r.label}</span>
                  </span>
                  <span className="font-bold text-ink-900 flex items-center gap-1.5 text-right max-w-[58%] tabular-nums">
                    <span className="truncate">{r.value}</span>
                    {r.locked && (
                      <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-50 border border-emerald-200 shrink-0" title="Locked guardrail">
                        <Lock className="w-2.5 h-2.5 text-emerald-700" />
                      </span>
                    )}
                    {r.badge && (
                      <span
                        className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-md ${
                          r.badge === "HARD"
                            ? "bg-amber-100 text-amber-800 border border-amber-200"
                            : "bg-stone-100 text-stone-600 border border-stone-200"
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

          {hasConflict && constraints.conflict && (
            <div className="rounded-2xl bg-red-50 border border-red-200 p-3 text-[11px] text-red-800 space-y-1.5 animate-fade-up">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                {constraints.conflict.message}
              </p>
              <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-red-700 font-medium">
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
