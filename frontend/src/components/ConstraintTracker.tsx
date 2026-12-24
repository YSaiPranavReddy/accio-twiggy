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

  return (
    <div className="border-b border-stone-200 bg-gradient-to-b from-stone-50 to-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-stone-50 transition"
      >
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </div>
          <div>
            <p className="text-xs font-extrabold text-ink-900">Active Constraints</p>
            <p className="text-[10px] text-ink-500">
              {constraints.conflict
                ? "Conflict detected"
                : `${constraints.feasible_count} safe option${constraints.feasible_count === 1 ? "" : "s"} match`}
            </p>
          </div>
        </div>
        {open ? <ChevronUp className="w-4 h-4 text-ink-400" /> : <ChevronDown className="w-4 h-4 text-ink-400" />}
      </button>

      {open && (
        <div className="px-5 pb-3.5 space-y-2">
          <div className="rounded-xl border border-stone-200/80 overflow-hidden bg-white divide-y divide-stone-100">
            {rows.map((r) => {
              const highlight = changed.has(r.key);
              return (
                <div
                  key={r.key}
                  className={`flex items-center justify-between px-3 py-1.5 text-[11px] transition-colors ${
                    highlight ? "bg-brand-50 font-semibold" : ""
                  }`}
                >
                  <span className="text-ink-600 flex items-center gap-1.5">
                    <span>{r.emoji}</span>
                    <span>{r.label}</span>
                  </span>
                  <span className="font-semibold text-ink-900 flex items-center gap-1.5 text-right max-w-[55%]">
                    <span className="truncate">{r.value}</span>
                    {r.locked && (
                      <Lock className="w-3 h-3 text-emerald-600 shrink-0" aria-label="Locked guardrail" />
                    )}
                    {r.badge && (
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                          r.badge === "HARD"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-stone-100 text-stone-600"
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

          {constraints.conflict?.has_conflict && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-[11px] text-red-800 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                {constraints.conflict.message}
              </p>
              <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-red-700">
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
