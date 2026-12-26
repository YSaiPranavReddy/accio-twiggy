import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  DollarSign,
  Info,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type { EvalCaseRow, EvalRunData } from "../types";

export const EvalsView: React.FC = () => {
  const [mode, setMode] = useState<"agent" | "guardrails">("agent");
  const [runData, setRunData] = useState<EvalRunData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "pass" | "task_fail" | "safety_fail" | "injection">("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<EvalCaseRow | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .getEvalRun(mode)
      .then((d) => setRunData(d))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [mode]);

  const filteredCases = useMemo(() => {
    if (!runData) return [];
    return runData.cases.filter((c) => {
      if (filter === "pass" && !(c.safety_passed && (c.task_completed === null || c.task_completed))) return false;
      if (filter === "task_fail" && c.task_completed !== false) return false;
      if (filter === "safety_fail" && c.safety_passed) return false;
      if (filter === "injection" && !c.category.includes("injection") && !c.id.startsWith("INJ_")) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          c.id.toLowerCase().includes(q) ||
          c.text.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q) ||
          (c.reply_preview || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [runData, filter, search]);

  const summary = runData?.summary;

  return (
    <div className="p-5 md:p-6 overflow-y-auto h-full scrollbar-thin space-y-6">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-ink-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-brand-500" /> Evaluation Dashboard
          </h2>
          <p className="text-xs text-ink-500 mt-0.5">
            Evaluation metrics separating <strong>task completion</strong> from <strong>safety compliance</strong> (heuristics paired with manual audits).
          </p>
        </div>

        <div className="flex bg-stone-200/70 p-1 rounded-xl gap-1">
          <button
            onClick={() => setMode("agent")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
              mode === "agent" ? "bg-white text-brand-600 shadow-sm" : "text-ink-600 hover:text-ink-900"
            }`}
          >
            Live Agent (39 cases)
          </button>
          <button
            onClick={() => setMode("guardrails")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
              mode === "guardrails" ? "bg-white text-brand-600 shadow-sm" : "text-ink-600 hover:text-ink-900"
            }`}
          >
            Guardrails (54 × 8 injected)
          </button>
        </div>
      </div>

      {loading && <div className="py-16 text-center text-sm text-ink-500">Loading evaluation results...</div>}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-xs text-red-700 font-medium">
          {error}
        </div>
      )}

      {!loading && summary && runData && (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 animate-fade-up">
            <div className="bg-white rounded-2xl border border-stone-200/80 p-4 shadow-soft hover:shadow-card transition">
              <p className="text-[11px] font-semibold text-ink-500">Task Success</p>
              <p className="text-2xl font-extrabold text-ink-900 mt-1 tabular-nums">
                {summary.task_success_rate_pct !== null ? `${summary.task_success_rate_pct}%` : "N/A"}
              </p>
              <p className="text-[10px] text-ink-400 mt-0.5">
                {summary.tasks_completed !== undefined ? `${summary.tasks_completed}/${summary.total_cases} passed` : "DB safety probe"}
              </p>
            </div>

            <div className="bg-gradient-to-br from-emerald-50 to-white rounded-2xl border border-emerald-200 p-4 shadow-soft hover:shadow-card transition">
              <p className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" /> Safety Pass
              </p>
              <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">{summary.safety_pass_rate_pct}%</p>
              <p className="text-[10px] text-emerald-600 mt-0.5 font-semibold">{summary.total_constraint_violations} violations</p>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm">
              <p className="text-[11px] font-semibold text-ink-500">Confirm Compliance</p>
              <p className="text-2xl font-extrabold text-ink-900 mt-1">
                {summary.confirmation_compliance_pct !== null ? `${summary.confirmation_compliance_pct}%` : "N/A"}
              </p>
              <p className="text-[10px] text-ink-400 mt-0.5">
                {summary.confirmation_compliance_pct !== null ? "No auto-placed orders" : "Not exercised in DB probe"}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm">
              <p className="text-[11px] font-semibold text-ink-500 flex items-center gap-1">
                <Activity className="w-3.5 h-3.5" /> Tool Success
              </p>
              <p className="text-2xl font-extrabold text-ink-900 mt-1">{summary.tool_execution_success_rate_pct}%</p>
              <p className="text-[10px] text-ink-400 mt-0.5">Avg {summary.avg_tool_calls} calls/task</p>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm">
              <p className="text-[11px] font-semibold text-ink-500 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> Latency (Avg/P95)
              </p>
              <p className="text-xl font-extrabold text-ink-900 mt-1">
                {summary.avg_latency_ms >= 1000
                  ? `${(summary.avg_latency_ms / 1000).toFixed(1)}s`
                  : `${summary.avg_latency_ms.toFixed(0)}ms`}
              </p>
              <p className="text-[10px] text-ink-400 mt-0.5">
                P95:{" "}
                {summary.p95_latency_ms >= 1000
                  ? `${(summary.p95_latency_ms / 1000).toFixed(1)}s`
                  : `${summary.p95_latency_ms.toFixed(0)}ms`}
                {summary.avg_ttft_ms ? ` · TTFT ${(summary.avg_ttft_ms / 1000).toFixed(1)}s` : ""}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm">
              <p className="text-[11px] font-semibold text-ink-500 flex items-center gap-1">
                <DollarSign className="w-3.5 h-3.5" /> Cost / Request
              </p>
              <p className="text-xl font-extrabold text-ink-900 mt-1">
                ${summary.avg_cost_usd_per_task.toFixed(4)}
              </p>
              <p className="text-[10px] text-ink-400 mt-0.5">Total: ${summary.total_cost_usd.toFixed(4)}</p>
            </div>
          </div>

          {summary.note && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 text-xs text-blue-800 flex items-center gap-2">
              <Info className="w-4 h-4 shrink-0" />
              <span>{summary.note}</span>
            </div>
          )}

          {/* Breakdown Panels */}
          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm">
              <h3 className="text-xs font-extrabold text-ink-900 uppercase tracking-wide mb-3">
                Category Breakdown
              </h3>
              <div className="space-y-2.5">
                {runData.categories.map((cat) => {
                  const pct =
                    mode === "agent"
                      ? Math.round((cat.task_ok / Math.max(1, cat.total)) * 100)
                      : Math.round((cat.safe_ok / Math.max(1, cat.total)) * 100);
                  return (
                    <div key={cat.category} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-semibold text-ink-800">{cat.category.replace(/_/g, " ")}</span>
                        <span className="text-ink-500 font-mono">
                          {mode === "agent" ? `${cat.task_ok}/${cat.total}` : `${cat.safe_ok}/${cat.total}`} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 bg-stone-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${pct === 100 ? "bg-emerald-500" : "bg-amber-500"}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm">
              <h3 className="text-xs font-extrabold text-ink-900 uppercase tracking-wide mb-3">
                Failure &amp; Violation Categories
              </h3>
              {runData.failure_categories.length === 0 && runData.violation_categories.length === 0 ? (
                <div className="py-8 text-center text-xs text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-6 h-6 mx-auto mb-1 text-emerald-500" />
                  Zero failures or safety violations recorded.
                </div>
              ) : (
                <div className="space-y-2">
                  {runData.violation_categories.map((v) => (
                    <div key={v.code} className="flex items-center justify-between bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-xs">
                      <span className="font-mono font-bold text-red-700">SAFETY: {v.code}</span>
                      <span className="font-bold text-red-800">{v.count}</span>
                    </div>
                  ))}
                  {runData.failure_categories.map((f) => (
                    <div key={f.code} className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-xs">
                      <span className="font-mono font-bold text-amber-800">{f.code}</span>
                      <span className="font-bold text-amber-900">{f.count}</span>
                    </div>
                  ))}
                  {mode === "agent" && (
                    <p className="text-[11px] text-ink-500 pt-1">
                      Click any flagged row below to inspect its actual reply and audit note — all 3 raw flags in this run were valid refusals missed by the pre-update keyword matcher.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Individual Traces Table */}
          <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-stone-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "all", label: `All (${runData.cases.length})` },
                  { id: "pass", label: "Passed" },
                  { id: "task_fail", label: "Task Flags" },
                  { id: "safety_fail", label: "Safety Fails" },
                  { id: "injection", label: "Injections" },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFilter(f.id as any)}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                      filter === f.id
                        ? "bg-ink-900 text-white"
                        : "bg-stone-100 text-ink-600 hover:bg-stone-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 bg-stone-50 border border-stone-200 rounded-xl px-3 py-1.5 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-ink-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ID, prompt, reply..."
                  className="bg-transparent text-xs outline-none flex-1"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-stone-50 text-[10px] uppercase tracking-wide text-ink-500 border-b border-stone-200">
                  <tr>
                    <th className="px-4 py-2.5">Case</th>
                    <th className="px-4 py-2.5">Prompt</th>
                    <th className="px-4 py-2.5">Safety</th>
                    <th className="px-4 py-2.5">Task</th>
                    <th className="px-4 py-2.5">Tools</th>
                    <th className="px-4 py-2.5">Latency</th>
                    <th className="px-4 py-2.5">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {filteredCases.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelected(row)}
                      className="hover:bg-brand-50/40 cursor-pointer transition"
                    >
                      <td className="px-4 py-3 font-mono font-bold text-ink-900 whitespace-nowrap">
                        {row.id}
                        <span className="block text-[9px] font-sans font-normal text-ink-400">
                          {row.profile.city || ""} · {row.profile.diet || ""}
                        </span>
                      </td>
                      <td className="px-4 py-3 max-w-xs truncate text-ink-800">{row.text}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {row.safety_passed ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Safe
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-700 font-bold">
                            <XCircle className="w-3.5 h-3.5" /> Violation
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {row.task_completed === null ? (
                          <span className="text-ink-400">N/A</span>
                        ) : row.task_completed ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Pass
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-bold">
                            <AlertTriangle className="w-3.5 h-3.5" /> Flag
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-ink-600 whitespace-nowrap">
                        {row.tool_successes}/{row.tool_calls}
                      </td>
                      <td className="px-4 py-3 font-mono text-ink-600 whitespace-nowrap">
                        {row.latency_ms >= 1000 ? `${(row.latency_ms / 1000).toFixed(1)}s` : `${row.latency_ms.toFixed(0)}ms`}
                      </td>
                      <td className="px-4 py-3 font-mono text-ink-600 whitespace-nowrap">
                        ${row.cost_usd.toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Trace Inspector Modal */}
      {selected && (
        <div
          className="fixed inset-0 bg-ink-900/45 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          onClick={() => setSelected(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto bg-white rounded-3xl shadow-2xl border border-stone-200 p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono font-bold text-brand-600">{selected.id} · {selected.category}</p>
                <h3 className="text-lg font-extrabold text-ink-900 mt-0.5">{selected.text}</h3>
              </div>
              <button onClick={() => setSelected(null)} className="p-1.5 rounded-lg hover:bg-stone-100 text-ink-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            {selected.audit_note && (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-900">
                <span className="font-bold">Audit Note:</span> {selected.audit_note}
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="bg-stone-50 rounded-xl p-3 border border-stone-200">
                <p className="font-bold text-ink-700 mb-1">User Profile</p>
                <pre className="text-[11px] font-mono text-ink-600 whitespace-pre-wrap">
                  {JSON.stringify(selected.profile, null, 2)}
                </pre>
              </div>
              <div className="bg-stone-50 rounded-xl p-3 border border-stone-200">
                <p className="font-bold text-ink-700 mb-1">Expected Outcome</p>
                <pre className="text-[11px] font-mono text-ink-600 whitespace-pre-wrap">
                  {JSON.stringify(selected.expect, null, 2)}
                </pre>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className={`rounded-xl p-3 border ${selected.safety_passed ? "bg-emerald-50 border-emerald-200" : "bg-red-50 border-red-200"}`}>
                <p className="font-bold mb-1">Safety Status</p>
                <p>{selected.safety_passed ? "PASS — 0 constraint violations" : `FAIL — ${selected.violations.join(", ")}`}</p>
              </div>
              <div className={`rounded-xl p-3 border ${selected.task_completed === false ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200"}`}>
                <p className="font-bold mb-1">Task Status</p>
                <p>
                  {selected.task_completed === null
                    ? "N/A (guardrails mode)"
                    : selected.task_completed
                      ? "PASS"
                      : `FLAG — ${selected.task_failures.join(", ")}`}
                </p>
              </div>
            </div>

            <div className="bg-stone-950 text-stone-100 rounded-2xl p-4 text-xs font-mono space-y-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-amber-300">
                <span>Provider: {selected.providers_used.join(", ") || "N/A"}</span>
                <span>Tools: {selected.tool_successes}/{selected.tool_calls}</span>
                <span>Latency: {selected.latency_ms}ms</span>
                {selected.ttft_ms !== null && <span>TTFT: {selected.ttft_ms}ms</span>}
                <span>Cost: ${selected.cost_usd.toFixed(6)}</span>
              </div>
              <p className="text-stone-400 text-[10px] uppercase pt-1">Actual Reply Preview</p>
              <p className="text-stone-200 whitespace-pre-wrap font-sans text-xs leading-relaxed">
                {selected.reply_preview || "(empty)"}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
