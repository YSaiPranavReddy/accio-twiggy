import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  FlaskConical,
  GitCompare,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
} from "lucide-react";
import { api } from "../api";
import { DecisionReceiptCard } from "./DecisionReceiptCard";

const DEFAULT_SCENARIO = {
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget_inr: 350,
  max_eta_minutes: 35,
  min_spice: 3 as number | null,
  portions: 1,
  cuisine: null as string | null,
  restaurant_id: null as string | null,
  seed: 42 as number | null,
};

const CHAOS_LABELS: Record<string, string> = {
  normal_control: "Normal control (live agent, no fault)",
  gemini_unavailable: "Gemini unavailable (503 → Groq)",
  both_providers_unavailable: "Both providers unavailable (→ Local rules)",
  slow_provider: "Slow primary provider (Timeout → Groq)",
  weather_unavailable: "Weather API unavailable (→ Time-of-day)",
  kitchen_closed_after_preview: "Kitchen closes after preview",
  cart_changed_after_preview: "Cart changes after preview",
};

export const TrustStudioView: React.FC = () => {
  const [subTab, setSubTab] = useState<"builder" | "whatif" | "chaos">("builder");
  const [meta, setMeta] = useState<any | null>(null);
  const [scenario, setScenario] = useState<any>(DEFAULT_SCENARIO);
  const [promptPreview, setPromptPreview] = useState<string>("");
  const [showPrompt, setShowPrompt] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Builder state
  const [refResult, setRefResult] = useState<any | null>(null);
  const [liveResult, setLiveResult] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // What-If state
  const [baseline, setBaseline] = useState<any>(DEFAULT_SCENARIO);
  const [modified, setModified] = useState<any>({ ...DEFAULT_SCENARIO, budget_inr: 280 });
  const [compareData, setCompareData] = useState<any | null>(null);
  const [comparing, setComparing] = useState(false);
  const compareAbort = useRef<AbortController | null>(null);

  // Chaos state
  const [chaosEvent, setChaosEvent] = useState<string>("gemini_unavailable");
  const [chaosResult, setChaosResult] = useState<any | null>(null);
  const [suiteResults, setSuiteResults] = useState<any[]>([]);
  const [suiteRunning, setSuiteRunning] = useState(false);
  const suiteCancelRef = useRef(false);

  // Active receipt
  const [activeReceipt, setActiveReceipt] = useState<any | null>(null);

  useEffect(() => {
    api.getStudioMetadata().then(setMeta).catch(() => {});
  }, []);

  // Debounced What-If compare (300ms + cancel superseded requests)
  useEffect(() => {
    if (subTab !== "whatif") return;
    const t = window.setTimeout(() => {
      if (compareAbort.current) compareAbort.current.abort();
      const ctrl = new AbortController();
      compareAbort.current = ctrl;
      setComparing(true);
      api
        .compareStudioScenarios(baseline, modified, ctrl.signal)
        .then((res) => setCompareData(res))
        .catch((err) => {
          if (err?.name !== "AbortError") setError(err.message);
        })
        .finally(() => setComparing(false));
    }, 300);
    return () => window.clearTimeout(t);
  }, [subTab, baseline, modified]);

  const handleTryExample = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.getStudioExample();
      setScenario(res.scenario);
      setBaseline(res.scenario);
      setModified({ ...res.scenario, budget_inr: Math.max(80, res.scenario.budget_inr - 100) });
      setRefResult(res.reference);
      setPromptPreview(res.prompt);
      setLiveResult(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRandomize = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.randomizeStudioScenario();
      setScenario(res.scenario);
      setBaseline(res.scenario);
      setModified(res.scenario);
      setRefResult(res.reference);
      setPromptPreview(res.prompt);
      setLiveResult(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewPrompt = async () => {
    setError(null);
    try {
      const res = await api.previewStudioPrompt(scenario);
      setPromptPreview(res.prompt);
      setShowPrompt(true);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleCheckFeasibility = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.checkStudioReference(scenario);
      setRefResult(res.reference);
      setPromptPreview(res.prompt);
      setBaseline(scenario);
      setActiveReceipt(res.receipt);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunLive = async (customScenario?: any) => {
    const target = customScenario || scenario;
    setError(null);
    setBusy(true);
    try {
      const res = await api.runStudioLive(target, `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      setRefResult(res.reference);
      setLiveResult(res);
      setBaseline(target);
      setActiveReceipt(res.receipt);
      setPromptPreview(res.prompt);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunChaos = async (evName: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.runStudioChaos(scenario, evName);
      setChaosResult(res);
      setActiveReceipt(res.receipt);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunFullSuite = async () => {
    const events: string[] = meta?.chaos_events || Object.keys(CHAOS_LABELS);
    suiteCancelRef.current = false;
    setSuiteRunning(true);
    setSuiteResults([]);
    setError(null);
    for (const ev of events) {
      if (suiteCancelRef.current) break;
      try {
        const res = await api.runStudioChaos(scenario, ev);
        setSuiteResults((prev) => [...prev, res]);
        setChaosResult(res);
        setActiveReceipt(res.receipt);
      } catch (e: any) {
        setSuiteResults((prev) => [...prev, { chaos: { event: ev, fault_injection_verdict: "failed", recovery_route_verdict: "failed", task_correctness_verdict: "failed" }, error: e.message }]);
      }
    }
    setSuiteRunning(false);
  };

  const toggleAllergen = (a: string, target: any, setter: (v: any) => void) => {
    const cur: string[] = target.allergens || [];
    setter({ ...target, allergens: cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a] });
  };

  const verdictBadge = (v: string) => {
    const ok = v === "passed" || v === "not_applicable";
    return (
      <span
        className={`text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
          ok
            ? "bg-forest-50 text-forest-800 border-forest-200"
            : v === "branch_not_reached"
              ? "bg-gold-50 text-gold-800 border-gold-300"
              : "bg-[#faf0f0] text-[#8c2d2d] border-[#e3c3c3]"
        }`}
      >
        {String(v || "—").replace(/_/g, " ")}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Persistent Sandbox Banner */}
      <div className="rounded-xl bg-forest-950 border border-gold-400/50 text-gold-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-2 font-bold">
          <ShieldCheck className="w-4 h-4 text-gold-300 shrink-0" />
          Sandbox · No real order
        </span>
        <span className="text-[11px] text-silver-300">
          Runs against an isolated disposable catalog database. Your personal cart, profile, and orders are never modified.
          {meta?.catalog_revision ? ` · ${meta.catalog_revision}` : ""}
        </span>
      </div>

      {/* Persistent Scenario Summary Strip */}
      <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 px-4 py-3 shadow-soft flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-forest-950 tabular-nums">
          <span className="font-bold text-gold-700 uppercase tracking-wider text-[10px]">Active Scenario</span>
          <span className="px-2 py-0.5 rounded-full bg-forest-50 border border-forest-200 font-semibold">{scenario.city}</span>
          <span className="px-2 py-0.5 rounded-full bg-forest-50 border border-forest-200 font-semibold capitalize">{scenario.diet}</span>
          {scenario.allergens?.length > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-gold-50 border border-gold-300 font-semibold">
              No {scenario.allergens.join(", ")}
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full bg-white border border-silver-200 font-semibold">
            ₹{scenario.budget_inr} · ≤{scenario.max_eta_minutes}m · {scenario.portions}× dish
          </span>
        </div>
        <span className="text-[9.5px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-forest-50 border border-forest-200 text-forest-800">
          {subTab === "whatif" ? "Simulated" : "Live · Simulated"}
        </span>
      </div>

      {/* Selectable Mode Cards (avoids stacking two identical tab bars!) */}
      <div className="grid sm:grid-cols-3 gap-3">
        {[
          {
            id: "builder",
            label: "Scenario Builder",
            desc: "Build from real menu data & run live",
            badge: "Live",
            badgeCls: "bg-forest-50 text-forest-800 border-forest-200",
            icon: FlaskConical,
          },
          {
            id: "whatif",
            label: "What-If Simulator",
            desc: "Compare limits with 0 LLM calls",
            badge: "Simulated",
            badgeCls: "bg-gold-50 text-gold-800 border-gold-300",
            icon: GitCompare,
          },
          {
            id: "chaos",
            label: "Chaos Mode",
            desc: "Inject isolated faults & verify recovery",
            badge: "Simulated",
            badgeCls: "bg-[#faf0f0] text-[#8c2d2d] border-[#e3c3c3]",
            icon: ShieldAlert,
          },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as any)}
              className={`rounded-2xl p-3.5 text-left border transition flex flex-col gap-1.5 ${
                active
                  ? "bg-forest-950 border-gold-400 text-[#f5f4f0] shadow-glow"
                  : "bg-[#fdfcf9] border-silver-200 hover:border-gold-400 text-forest-950 shadow-soft"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-bold">
                  <Icon className={`w-4 h-4 ${active ? "text-gold-300" : "text-gold-600"}`} />
                  {t.label}
                </span>
                <span
                  className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                    active ? "bg-gold-400/20 border-gold-300/50 text-gold-200" : t.badgeCls
                  }`}
                >
                  {t.badge}
                </span>
              </div>
              <p className={`text-[11px] leading-snug ${active ? "text-silver-300" : "text-silver-500"}`}>{t.desc}</p>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-xl bg-[#faf0f0] border border-[#e3c3c3] text-[#7b2626] text-xs px-4 py-2.5 font-medium">
          {error}
        </div>
      )}

      {/* Main Split: Result (7 cols) + Decision Receipt (5 cols, below on mobile) */}
      <div className="grid lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-5">
          {/* ==================== 1. BUILDER ==================== */}
          {subTab === "builder" && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 p-5 shadow-soft space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-serif text-xl font-semibold text-forest-950">Custom Scenario Builder</h3>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={handleTryExample}
                      className="px-2.5 py-1 rounded-lg border border-gold-300 bg-gold-50 hover:bg-gold-100 text-[10.5px] font-bold text-gold-800"
                    >
                      Try an example
                    </button>
                    <button
                      type="button"
                      onClick={handleRandomize}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-silver-200 bg-white hover:border-gold-400 text-[10.5px] font-bold text-forest-900"
                    >
                      <RefreshCw className="w-3 h-3" /> Randomize
                      {scenario.seed ? <span className="font-mono text-silver-400 ml-1">#{scenario.seed}</span> : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScenario(DEFAULT_SCENARIO);
                        setRefResult(null);
                        setLiveResult(null);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-silver-200 bg-white text-[10.5px] font-semibold text-silver-600 hover:text-forest-900"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">City</span>
                    <select
                      value={scenario.city}
                      onChange={(e) => setScenario({ ...scenario, city: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium"
                    >
                      {(meta?.cities || ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"]).map((c: string) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Diet</span>
                    <select
                      value={scenario.diet}
                      onChange={(e) => setScenario({ ...scenario, diet: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium capitalize"
                    >
                      {(meta?.diets || ["veg", "jain", "eggetarian", "nonveg"]).map((d: string) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Cuisine (optional)</span>
                    <select
                      value={scenario.cuisine || ""}
                      onChange={(e) => setScenario({ ...scenario, cuisine: e.target.value || null })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium"
                    >
                      <option value="">Any cuisine</option>
                      {(meta?.cuisines || []).map((c: string) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Total Budget (₹)</span>
                    <input
                      type="number"
                      min={10}
                      max={50000}
                      value={scenario.budget_inr}
                      onChange={(e) => setScenario({ ...scenario, budget_inr: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Max ETA (min)</span>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      value={scenario.max_eta_minutes}
                      onChange={(e) => setScenario({ ...scenario, max_eta_minutes: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Portions of one dish</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={scenario.portions}
                      onChange={(e) => setScenario({ ...scenario, portions: Math.max(1, Number(e.target.value)) })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium tabular-nums"
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700 block">Excluded Allergens</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(meta?.allergens || ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"]).map((a: string) => {
                      const active = (scenario.allergens || []).includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a, scenario, setScenario)}
                          className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold border transition capitalize ${
                            active
                              ? "bg-forest-900 border-gold-400 text-gold-200"
                              : "bg-white border-silver-200 text-silver-700 hover:border-gold-400"
                          }`}
                        >
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleRunLive()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-50 text-gold-200 text-[11px] font-bold tracking-wider uppercase transition"
                  >
                    <Play className="w-3.5 h-3.5 text-gold-300" />
                    {busy ? "Running..." : "Run live scenario"}
                  </button>
                  <button
                    type="button"
                    onClick={handleCheckFeasibility}
                    disabled={busy}
                    className="px-3.5 py-2.5 rounded-xl border border-gold-300 bg-gold-50 hover:bg-gold-100 text-gold-800 text-[11px] font-bold tracking-wider uppercase transition"
                  >
                    Check feasibility
                  </button>
                  <button
                    type="button"
                    onClick={handlePreviewPrompt}
                    className="px-3.5 py-2.5 rounded-xl border border-silver-200 bg-white hover:border-gold-400 text-forest-900 text-[11px] font-bold tracking-wider uppercase transition"
                  >
                    Preview prompt
                  </button>
                </div>

                {showPrompt && promptPreview && (
                  <div className="rounded-xl bg-forest-950 border border-gold-400/30 p-3.5 text-silver-100 space-y-1.5">
                    <div className="flex items-center justify-between text-[9.5px] font-bold uppercase tracking-wider text-gold-300">
                      <span>Prompt Template · Live Inference on Run</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(promptPreview);
                          setCopiedPrompt(true);
                          setTimeout(() => setCopiedPrompt(false), 1500);
                        }}
                        className="inline-flex items-center gap-1 hover:text-white"
                      >
                        {copiedPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedPrompt ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="font-mono text-[11px] text-silver-200 leading-relaxed">{promptPreview}</p>
                  </div>
                )}
              </div>

              {/* Side-by-side Backend Reference vs Live Agent */}
              {(refResult || liveResult) && (
                <div className="grid sm:grid-cols-2 gap-4">
                  {refResult && (
                    <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 p-4 space-y-3 shadow-soft">
                      <div>
                        <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">
                          Backend Reference (Read-Only)
                        </p>
                        <p className="font-serif text-lg font-semibold text-forest-950 tabular-nums">
                          {refResult.eligible_count} eligible dish{refResult.eligible_count === 1 ? "" : "es"}
                        </p>
                        <p className="text-[10px] text-silver-500">Sort: {refResult.sort_order}</p>
                      </div>
                      <div className="space-y-1.5">
                        {(refResult.top_recommendations || []).map((d: any) => (
                          <div key={d.dish_id} className="rounded-lg border border-silver-200 bg-white p-2.5 text-[11px]">
                            <p className="font-bold text-forest-950">{d.dish_name}</p>
                            <p className="text-[10px] text-silver-500 tabular-nums">
                              {d.restaurant_name} · ₹{d.final_total} · {d.eta_minutes}m · rem ₹{d.budget_remaining}
                            </p>
                          </div>
                        ))}
                      </div>
                      <div className="text-[10px] border-t border-silver-100 pt-2 space-y-0.5 tabular-nums">
                        <p className="font-bold text-forest-900 mb-1">
                          Exclusions ({refResult.total_catalog_dishes} − {refResult.total_excluded} = {refResult.eligible_count})
                        </p>
                        {(refResult.stage_exclusions || []).map((st: any) => (
                          <div key={st.stage} className="flex justify-between text-silver-600">
                            <span className="capitalize">{st.stage}</span>
                            <span className="font-mono font-semibold">{st.excluded_count}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {liveResult && (
                    <div className="rounded-2xl bg-[#fdfcf9] border border-gold-300/80 p-4 space-y-3 shadow-soft">
                      <div>
                        <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">
                          Actual Agent Result ({liveResult.agent?.provider})
                        </p>
                        <p className="font-serif text-lg font-semibold text-forest-950 capitalize">
                          {String(liveResult.grade?.user_outcome || "").replace(/_/g, " ")}
                        </p>
                        <p className="text-[10px] text-silver-500 tabular-nums">
                          {liveResult.agent?.elapsed_ms}ms · {liveResult.agent?.tool_calls} tools · {liveResult.agent?.cost_label}
                        </p>
                      </div>
                      <p className="text-xs text-silver-800 bg-white border border-silver-200 rounded-xl p-3 leading-relaxed">
                        {liveResult.agent?.reply || "No reply returned."}
                      </p>
                      {liveResult.agent?.simulated_orders_count === 0 && (
                        <p className="text-[10.5px] text-forest-800 font-semibold">
                          ✓ Stopped before placement · 0 orders created
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ==================== 2. WHAT-IF ==================== */}
          {subTab === "whatif" && (
            <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 p-5 shadow-soft space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-serif text-xl font-semibold text-forest-950">What-If Simulator</h3>
                  <p className="text-[11px] text-silver-500">
                    Reference only · 0 LLM calls on slider movement · identical catalog snapshot
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setModified(baseline)}
                    className="px-2.5 py-1 rounded-lg border border-silver-200 bg-white text-[10.5px] font-semibold text-silver-600"
                  >
                    Reset comparison
                  </button>
                  <button
                    type="button"
                    onClick={() => setBaseline(modified)}
                    className="px-2.5 py-1 rounded-lg border border-gold-300 bg-gold-50 text-[10.5px] font-bold text-gold-800"
                  >
                    Use modified as baseline
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4 text-xs">
                <label className="space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Modified Budget (₹)</span>
                    <span className="font-mono font-bold text-forest-950 tabular-nums">₹{modified.budget_inr}</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={1500}
                    step={10}
                    value={modified.budget_inr}
                    onChange={(e) => setModified({ ...modified, budget_inr: Number(e.target.value) })}
                    className="w-full accent-forest-800"
                  />
                </label>
                <label className="space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Modified Max ETA (min)</span>
                    <span className="font-mono font-bold text-forest-950 tabular-nums">{modified.max_eta_minutes}m</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={5}
                    value={modified.max_eta_minutes}
                    onChange={(e) => setModified({ ...modified, max_eta_minutes: Number(e.target.value) })}
                    className="w-full accent-forest-800"
                  />
                </label>
              </div>

              {compareData && (
                <div className="grid sm:grid-cols-2 gap-3 text-xs tabular-nums">
                  <div className="rounded-xl border border-silver-200 bg-white p-3.5 space-y-1">
                    <p className="text-[9.5px] font-bold uppercase tracking-wider text-silver-500">Original Baseline</p>
                    <p className="font-serif text-2xl font-semibold text-forest-950">{compareData.baseline.eligible_count} matches</p>
                    <p className="text-[11px] text-silver-600">
                      Top: {compareData.baseline.top_recommendations?.[0]?.dish_name || "None"}
                    </p>
                  </div>
                  <div className="rounded-xl border border-gold-300 bg-gold-50/40 p-3.5 space-y-1">
                    <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">
                      Modified {comparing ? "· updating..." : "· Reference only"}
                    </p>
                    <p className="font-serif text-2xl font-semibold text-forest-950">
                      {compareData.modified.eligible_count} matches{" "}
                      <span className={`text-xs font-mono ${compareData.diff.eligible_count_delta >= 0 ? "text-forest-700" : "text-[#8c2d2d]"}`}>
                        ({compareData.diff.eligible_count_delta >= 0 ? "+" : ""}{compareData.diff.eligible_count_delta})
                      </span>
                    </p>
                    <p className="text-[11px] text-silver-700">
                      Top: {compareData.modified.top_recommendations?.[0]?.dish_name || "None"}
                    </p>
                  </div>
                </div>
              )}

              {compareData?.smallest_single_change?.suggestions?.length > 0 && (
                <div className="rounded-xl bg-forest-50/70 border border-forest-200 p-3.5 space-y-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-forest-900 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-gold-600" /> Smallest Feasible Single Change
                  </p>
                  {compareData.smallest_single_change.suggestions.map((sg: any) => (
                    <div key={sg.field} className="flex items-center justify-between gap-2 text-xs bg-white rounded-lg border border-silver-200 px-3 py-2">
                      <span className="font-medium text-forest-950">{sg.label} → unlocks <strong>{sg.unlocks_dish}</strong></span>
                      <button
                        type="button"
                        onClick={() => setModified({ ...modified, [sg.field]: sg.new_value })}
                        className="px-2.5 py-1 rounded-lg bg-forest-900 text-gold-200 text-[10px] font-bold uppercase shrink-0"
                      >
                        Try
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setScenario(modified);
                  handleRunLive(modified);
                }}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-50 text-gold-200 text-[11px] font-bold tracking-wider uppercase"
              >
                <Play className="w-3.5 h-3.5 text-gold-300" /> Run agent on modified scenario
              </button>
            </div>
          )}

          {/* ==================== 3. CHAOS MODE ==================== */}
          {subTab === "chaos" && (
            <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 p-5 shadow-soft space-y-4">
              <div>
                <h3 className="font-serif text-xl font-semibold text-forest-950">Chaos Mode (Isolated Fault Injection)</h3>
                <p className="text-[11px] text-silver-500">
                  Request-local fault hooks — never modifies shared keys, circuit breakers, caches, or other users.
                </p>
              </div>

              <label className="block space-y-1">
                <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Selected Fault Event</span>
                <select
                  value={chaosEvent}
                  onChange={(e) => setChaosEvent(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-silver-200 bg-white text-xs font-semibold text-forest-950"
                >
                  {(meta?.chaos_events || Object.keys(CHAOS_LABELS)).map((ev: string) => (
                    <option key={ev} value={ev}>{CHAOS_LABELS[ev] || ev}</option>
                  ))}
                </select>
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleRunChaos("normal_control")}
                  disabled={busy || suiteRunning}
                  className="px-3.5 py-2 rounded-xl border border-silver-200 bg-white hover:border-gold-400 text-[11px] font-bold text-forest-900"
                >
                  Run control
                </button>
                <button
                  type="button"
                  onClick={() => handleRunChaos(chaosEvent)}
                  disabled={busy || suiteRunning}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-50 text-gold-200 text-[11px] font-bold tracking-wider uppercase"
                >
                  <Play className="w-3.5 h-3.5 text-gold-300" /> Run selected failure
                </button>
                {!suiteRunning ? (
                  <button
                    type="button"
                    onClick={handleRunFullSuite}
                    disabled={busy}
                    className="px-3.5 py-2 rounded-xl border border-gold-300 bg-gold-50 hover:bg-gold-100 text-[11px] font-bold text-gold-800"
                  >
                    Run full suite · includes live calls
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => { suiteCancelRef.current = true; }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#faf0f0] border border-[#e3c3c3] text-[#8c2d2d] text-[11px] font-bold"
                  >
                    <Square className="w-3 h-3" /> Cancel suite
                  </button>
                )}
              </div>

              {chaosResult && (
                <div className="rounded-xl border border-silver-200 bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-forest-950">{CHAOS_LABELS[chaosResult.chaos?.event] || chaosResult.chaos?.event}</p>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="text-[9.5px] text-silver-500 self-center">Fault:</span>
                      {verdictBadge(chaosResult.chaos?.fault_injection_verdict)}
                      <span className="text-[9.5px] text-silver-500 self-center">Recovery:</span>
                      {verdictBadge(chaosResult.chaos?.recovery_route_verdict)}
                      <span className="text-[9.5px] text-silver-500 self-center">Task:</span>
                      {verdictBadge(chaosResult.chaos?.task_correctness_verdict)}
                    </div>
                  </div>
                  <p className="text-xs text-silver-700 bg-silver-50 rounded-lg p-2.5">{chaosResult.agent?.reply}</p>
                  <div className="space-y-1 text-[10.5px] font-mono">
                    {(chaosResult.chaos?.steps || []).map((st: any, i: number) => (
                      <div key={i} className="flex items-center justify-between gap-2 border-b border-silver-100 last:border-0 py-1">
                        <span className="text-forest-950">[{st.origin}] {st.step} ({st.adapter})</span>
                        <span className="text-silver-500 truncate">{st.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {suiteResults.length > 0 && (
                <div className="rounded-xl border border-silver-200 bg-white overflow-hidden">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-forest-50 border-b border-silver-200 text-[9px] uppercase tracking-wider text-forest-900">
                      <tr>
                        <th className="py-2 px-3">Event</th>
                        <th className="py-2 px-3">Recovery</th>
                        <th className="py-2 px-3 text-right">Task</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-silver-100">
                      {suiteResults.map((r, i) => (
                        <tr key={i}>
                          <td className="py-2 px-3 font-mono text-[10.5px]">{r.chaos?.event}</td>
                          <td className="py-2 px-3">{verdictBadge(r.chaos?.recovery_route_verdict)}</td>
                          <td className="py-2 px-3 text-right">{verdictBadge(r.chaos?.task_correctness_verdict)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-[10px] text-silver-500 flex items-center gap-1.5">
                <AlertTriangle className="w-3 h-3 text-gold-600 shrink-0" />
                Live suite calls use configured credentials for unfailed provider branches; offline-only cases use 0 model calls.
              </p>
            </div>
          )}
        </div>

        {/* Right: Shared Decision Receipt (below on mobile) */}
        <div className="lg:col-span-5 lg:sticky lg:top-4">
          <DecisionReceiptCard receipt={activeReceipt} />
        </div>
      </div>
    </div>
  );
};
