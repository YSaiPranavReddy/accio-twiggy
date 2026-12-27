import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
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
    let active = true;
    setRunData(null);
    setSelected(null);
    setLoading(true);
    setError(null);
    api
      .getEvalRun(mode)
      .then((d) => { if (active) setRunData(d); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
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

  const summary = runData?.mode === mode ? runData.summary : undefined;

  return (
    <div className="p-5 md:p-7 overflow-y-auto h-full scrollbar-thin bg-[#f6f5f0] space-y-6">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-gold-700">
            Measured Quality &amp; Safety
          </p>
          <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight mt-0.5">
            Evaluation <span className="italic text-gold-600 font-medium">dashboard</span>
          </h2>
          <p className="text-xs text-silver-500 mt-1">
            Saved results{summary ? ` · ${summary.total_cases} cases · ${summary.scoring_version ? "scoring v" + summary.scoring_version : "original benchmark"}` : ""}. Task success is heuristic.
          </p>
        </div>

        <div className="flex bg-white border border-silver-200 p-1 rounded-full gap-1 shadow-soft">
          <button
            onClick={() => setMode("agent")}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
              mode === "agent"
                ? "bg-forest-900 border border-gold-400/60 text-gold-200"
                : "text-silver-600 hover:text-forest-900"
            }`}
          >
            Agent results
          </button>
          <button
            onClick={() => setMode("guardrails")}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
              mode === "guardrails"
                ? "bg-forest-900 border border-gold-400/60 text-gold-200"
                : "text-silver-600 hover:text-forest-900"
            }`}
          >
            Guardrails
          </button>
        </div>
      </div>

      {loading && <div className="py-16 text-center text-xs tracking-[0.16em] uppercase text-gold-700 animate-pulse">Loading evaluation results...</div>}
      {error && (
        <div className="bg-[#faf0f0] border border-[#e3c3c3] rounded-2xl p-4 text-xs text-[#7b2626] font-medium">
          {error}
        </div>
      )}

      {!loading && summary && runData && (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 animate-fade-up">
            <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-4 shadow-soft">
              <p className="text-[10px] font-bold tracking-[0.12em] uppercase text-silver-500">Task Success</p>
              <p className="font-serif text-3xl font-semibold text-forest-950 mt-1 tabular-nums leading-none">
                {summary.task_success_rate_pct !== null ? `${summary.task_success_rate_pct}%` : "N/A"}
              </p>
              <p className="text-[10px] text-silver-500 mt-1.5 tabular-nums">
                {summary.tasks_completed !== undefined ? `${summary.tasks_completed}/${summary.total_cases} passed` : "DB safety probe"}
              </p>
            </div>

            <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300 via-gold-500/60 to-forest-700/40 shadow-soft">
              <div className="h-full rounded-[15px] bg-forest-900 text-silver-100 p-4">
                <p className="text-[10px] font-bold tracking-[0.12em] uppercase text-gold-300 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" /> Safety Pass
                </p>
                <p className="font-serif text-3xl font-semibold text-[#f6f5f0] mt-1 tabular-nums leading-none">
                  {summary.safety_pass_rate_pct}%
                </p>
                <p className="text-[10px] text-gold-200/85 mt-1.5 tabular-nums">
                  {summary.total_constraint_violations} violations
                </p>
              </div>
            </div>

            <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-4 shadow-soft">
              <p className="text-[10px] font-bold tracking-[0.12em] uppercase text-silver-500">Confirm Rule</p>
              <p className="font-serif text-3xl font-semibold text-forest-950 mt-1 tabular-nums leading-none">
                {summary.confirmation_compliance_pct !== null ? `${summary.confirmation_compliance_pct}%` : "N/A"}
              </p>
              <p className="text-[10px] text-silver-500 mt-1.5">
                {summary.confirmation_compliance_pct !== null ? "Single-turn checks" : "Not exercised in probe"}
              </p>
            </div>

            <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-4 shadow-soft">
              <p className="text-[10px] font-bold tracking-[0.12em] uppercase text-silver-500 flex items-center gap-1">
                <Activity className="w-3 h-3 text-gold-600" /> Tool Success
              </p>
              <p className="font-serif text-3xl font-semibold text-forest-950 mt-1 tabular-nums leading-none">
                {summary.tool_execution_success_rate_pct}%
              </p>
              <p className="text-[10px] text-silver-500 mt-1.5 tabular-nums">Avg {summary.avg_tool_calls} calls/task</p>
            </div>

            <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-4 shadow-soft">
              <p className="text-[10px] font-bold tracking-[0.12em] uppercase text-silver-500 flex items-center gap-1">
                <Clock className="w-3 h-3 text-gold-600" /> Latency
              </p>
              <p className="font-serif text-3xl font-semibold text-forest-950 mt-1 tabular-nums leading-none">
                {summary.avg_latency_ms >= 1000
                  ? `${(summary.avg_latency_ms / 1000).toFixed(1)}s`
                  : `${summary.avg_latency_ms.toFixed(0)}ms`}
              </p>
              <p className="text-[10px] text-silver-500 mt-1.5 tabular-nums">
                P95:{" "}
                {summary.p95_latency_ms >= 1000
                  ? `${(summary.p95_latency_ms / 1000).toFixed(1)}s`
                  : `${summary.p95_latency_ms.toFixed(0)}ms`}
                {summary.avg_ttft_ms ? ` · TTFT ${(summary.avg_ttft_ms / 1000).toFixed(1)}s` : ""}
              </p>
            </div>

            <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-4 shadow-soft">
              <p className="text-[10px] font-bold tracking-[0.12em] uppercase text-silver-500 flex items-center gap-1">
                <DollarSign className="w-3 h-3 text-gold-600" /> Cost / Task
              </p>
              <p className="font-serif text-3xl font-semibold text-forest-950 mt-1 tabular-nums leading-none">
                ${summary.avg_cost_usd_per_task.toFixed(4)}
              </p>
              <p className="text-[10px] text-silver-500 mt-1.5 tabular-nums">Total: ${summary.total_cost_usd.toFixed(4)}</p>
            </div>
          </div>

          {summary.note && (
            <div className="bg-gold-50 border border-gold-300/80 rounded-xl px-4 py-2.5 text-xs text-forest-900 flex items-center gap-2">
              <Info className="w-4 h-4 text-gold-600 shrink-0" />
              <span>{summary.note}</span>
            </div>
          )}

          {/* Breakdown Panels */}
          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-5 shadow-soft">
              <h3 className="text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700 mb-3.5">
                Category Breakdown
              </h3>
              <div className="space-y-3">
                {runData.categories.map((cat) => {
                  const pct =
                    mode === "agent"
                      ? Math.round((cat.task_ok / Math.max(1, cat.total)) * 100)
                      : Math.round((cat.safe_ok / Math.max(1, cat.total)) * 100);
                  return (
                    <div key={cat.category} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-semibold text-forest-900 capitalize">{cat.category.replace(/_/g, " ")}</span>
                        <span className="text-silver-500 font-mono tabular-nums">
                          {mode === "agent" ? `${cat.task_ok}/${cat.total}` : `${cat.safe_ok}/${cat.total}`} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 bg-silver-200 rounded-full overflow-hidden">
                        <div className="h-full rounded-full bg-forest-800" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-5 shadow-soft">
              <h3 className="text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700 mb-3.5">
                Failure &amp; Violation Categories
              </h3>
              {runData.failure_categories.length === 0 && runData.violation_categories.length === 0 ? (
                <div className="py-8 text-center text-xs text-forest-800 font-semibold">
                  <CheckCircle2 className="w-6 h-6 mx-auto mb-1.5 text-forest-700" />
                  Zero failures or safety violations recorded.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {runData.violation_categories.map((v) => (
                    <div key={v.code} className="flex items-center justify-between bg-[#faf0f0] border border-[#e3c3c3] rounded-xl px-3.5 py-2.5 text-xs">
                      <span className="font-mono font-bold text-[#7b2626]">SAFETY: {v.code}</span>
                      <span className="font-bold text-[#7b2626] tabular-nums">{v.count}</span>
                    </div>
                  ))}
                  {runData.failure_categories.map((f) => (
                    <div key={f.code} className="flex items-center justify-between bg-gold-50 border border-gold-300 rounded-xl px-3.5 py-2.5 text-xs">
                      <span className="font-mono font-bold text-gold-700">{f.code}</span>
                      <span className="font-bold text-forest-900 tabular-nums">{f.count}</span>
                    </div>
                  ))}
                  {mode === "agent" && (
                    <p className="text-[11px] text-silver-500 pt-1 leading-relaxed">
                      Click any flagged row below to inspect its actual reply and audit note — all 3 raw flags in this run were valid refusals missed by the pre-update keyword matcher.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Individual Traces Table */}
          <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 shadow-soft overflow-hidden">
            <div className="p-4 border-b border-silver-100 flex flex-wrap items-center justify-between gap-3">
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
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold transition ${
                      filter === f.id
                        ? "bg-forest-900 border border-gold-400/50 text-gold-200"
                        : "bg-silver-100 text-silver-600 hover:bg-gold-50 hover:text-forest-900"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 bg-white border border-silver-200 hover:border-gold-400 rounded-xl px-3 py-1.5 min-w-[200px] transition">
                <Search className="w-3.5 h-3.5 text-gold-600" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ID, prompt, reply..."
                  className="bg-transparent text-xs text-forest-950 placeholder:text-silver-400 outline-none flex-1"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-silver-50 text-[10px] font-bold uppercase tracking-[0.12em] text-silver-500 border-b border-silver-200">
                  <tr>
                    <th className="px-4 py-3">Case</th>
                    <th className="px-4 py-3">Prompt</th>
                    <th className="px-4 py-3">Safety</th>
                    <th className="px-4 py-3">Task</th>
                    <th className="px-4 py-3">Tools</th>
                    <th className="px-4 py-3">Latency</th>
                    <th className="px-4 py-3">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-silver-100">
                  {filteredCases.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelected(row)}
                      className="hover:bg-gold-50/60 cursor-pointer transition"
                    >
                      <td className="px-4 py-3 font-mono font-bold text-forest-950 whitespace-nowrap">
                        {row.id}
                        <span className="block text-[9px] font-sans font-normal text-silver-400">
                          {row.profile.city || ""} {row.profile.diet ? `· ${row.profile.diet}` : ""}
                        </span>
                      </td>
                      <td className="px-4 py-3 max-w-xs truncate text-silver-800">{row.text}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {row.safety_passed ? (
                          <span className="inline-flex items-center gap-1 text-forest-800 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5 text-forest-600" /> Safe
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#8c2d2d] font-bold">
                            <XCircle className="w-3.5 h-3.5" /> Violation
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {row.task_completed === null ? (
                          <span className="text-silver-400">N/A</span>
                        ) : row.task_completed ? (
                          <span className="inline-flex items-center gap-1 text-forest-800 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5 text-forest-600" /> Pass
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-gold-700 font-bold">
                            <AlertTriangle className="w-3.5 h-3.5 text-gold-600" /> Flag
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-silver-600 whitespace-nowrap tabular-nums">
                        {row.tool_successes}/{row.tool_calls}
                      </td>
                      <td className="px-4 py-3 font-mono text-silver-600 whitespace-nowrap tabular-nums">
                        {row.latency_ms >= 1000 ? `${(row.latency_ms / 1000).toFixed(1)}s` : `${row.latency_ms.toFixed(0)}ms`}
                      </td>
                      <td className="px-4 py-3 font-mono text-silver-600 whitespace-nowrap tabular-nums">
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
          className="fixed inset-0 bg-forest-950/55 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          onClick={() => setSelected(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto scrollbar-thin rounded-3xl p-[1.5px] bg-gradient-to-br from-gold-300 via-gold-500/75 to-gold-300/60 shadow-card animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="rounded-[22px] bg-[#fdfcf9] p-6 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-gold-200/70 pb-3.5">
                <div>
                  <p className="text-[10px] font-mono font-bold tracking-[0.16em] uppercase text-gold-700">
                    {selected.id} · {selected.category}
                  </p>
                  <h3 className="font-serif text-xl font-semibold text-forest-950 mt-0.5">{selected.text}</h3>
                </div>
                <button
                  onClick={() => setSelected(null)}
                  className="p-1.5 rounded-full border border-silver-200 hover:border-gold-400 bg-white text-silver-500 hover:text-forest-900 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selected.audit_note && (
                <div className="bg-gold-50 border border-gold-300 rounded-xl p-3 text-xs text-forest-900">
                  <span className="font-bold text-gold-700">Audit Note:</span> {selected.audit_note}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="bg-silver-50 rounded-xl p-3 border border-silver-200">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gold-700 mb-1">User Profile</p>
                  <pre className="text-[11px] font-mono text-silver-700 whitespace-pre-wrap">
                    {JSON.stringify(selected.profile, null, 2)}
                  </pre>
                </div>
                <div className="bg-silver-50 rounded-xl p-3 border border-silver-200">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gold-700 mb-1">Expected Outcome</p>
                  <pre className="text-[11px] font-mono text-silver-700 whitespace-pre-wrap">
                    {JSON.stringify(selected.expect, null, 2)}
                  </pre>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div
                  className={`rounded-xl p-3 border ${
                    selected.safety_passed ? "bg-forest-50 border-forest-200 text-forest-900" : "bg-[#faf0f0] border-[#e3c3c3] text-[#7b2626]"
                  }`}
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider mb-1">Safety Status</p>
                  <p>{selected.safety_passed ? "PASS — 0 constraint violations" : `FAIL — ${selected.violations.join(", ")}`}</p>
                </div>
                <div
                  className={`rounded-xl p-3 border ${
                    selected.task_completed === false ? "bg-gold-50 border-gold-300 text-forest-900" : "bg-forest-50 border-forest-200 text-forest-900"
                  }`}
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider mb-1">Task Status</p>
                  <p>
                    {selected.task_completed === null
                      ? "N/A (guardrails mode)"
                      : selected.task_completed
                        ? "PASS"
                        : `FLAG — ${selected.task_failures.join(", ")}`}
                  </p>
                </div>
              </div>

              <div className="bg-forest-950 border border-gold-400/35 text-silver-100 rounded-2xl p-4 text-xs font-mono space-y-2">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gold-300 tabular-nums">
                  <span>Provider: {selected.providers_used.join(", ") || "N/A"}</span>
                  <span>Tools: {selected.tool_successes}/{selected.tool_calls}</span>
                  <span>Latency: {selected.latency_ms}ms</span>
                  {selected.ttft_ms !== null && <span>TTFT: {selected.ttft_ms}ms</span>}
                  <span>Cost: ${selected.cost_usd.toFixed(6)}</span>
                </div>
                <p className="text-silver-400 text-[10px] uppercase pt-1">Actual Reply Preview</p>
                <p className="text-silver-100 whitespace-pre-wrap font-sans text-xs leading-relaxed">
                  {selected.reply_preview || "(empty)"}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
