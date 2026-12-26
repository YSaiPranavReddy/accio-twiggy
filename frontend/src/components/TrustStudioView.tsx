import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  FlaskConical,
  GitCompare,
  Lock,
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

interface Props {
  isAuthenticated?: boolean;
  onQuickDemo?: () => Promise<void> | void;
}

export const TrustStudioView: React.FC<Props> = ({ isAuthenticated = true, onQuickDemo }) => {
  const [subTab, setSubTab] = useState<"builder" | "chaos" | "whatif">("builder");
  const [meta, setMeta] = useState<any | null>(null);
  const [scenario, setScenario] = useState<any>(DEFAULT_SCENARIO);
  const [promptPreview, setPromptPreview] = useState<string>("");
  const [showPrompt, setShowPrompt] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  // Builder state
  const [refResult, setRefResult] = useState<any | null>(null);
  const [liveResult, setLiveResult] = useState<any | null>(null);
  const [progressSteps, setProgressSteps] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inputsDirty, setInputsDirty] = useState(false);

  // What-If state (always stays synced whenever a new baseline is established!)
  const [baseline, setBaseline] = useState<any>({ ...DEFAULT_SCENARIO });
  const [modified, setModified] = useState<any>({ ...DEFAULT_SCENARIO });
  const [compareData, setCompareData] = useState<any | null>(null);
  const [comparing, setComparing] = useState(false);
  const compareAbort = useRef<AbortController | null>(null);

  // Chaos state
  const [chaosEvent, setChaosEvent] = useState<string>("gemini_unavailable");
  const [useCompatibleFixture, setUseCompatibleFixture] = useState(false);
  const [chaosResult, setChaosResult] = useState<any | null>(null);
  const [suiteResults, setSuiteResults] = useState<any[]>([]);
  const [suiteRunning, setSuiteRunning] = useState(false);
  const suiteCancelRef = useRef(false);

  // Logical idempotency key per explicit execution (reused on retry of same scenario)
  const pendingRunKeyRef = useRef<string | null>(null);

  // Per-mode receipts so switching tabs never displays a stale receipt from another mode
  const [builderReceipt, setBuilderReceipt] = useState<any | null>(null);
  const [whatIfReceipt, setWhatIfReceipt] = useState<any | null>(null);
  const [chaosReceipt, setChaosReceipt] = useState<any | null>(null);
  const activeReceipt =
    subTab === "builder" ? builderReceipt : subTab === "chaos" ? chaosReceipt : whatIfReceipt;

  useEffect(() => {
    api.getStudioMetadata().then(setMeta).catch(() => {});
  }, []);

  const syncBaseline = (next: any) => {
    setBaseline({ ...next });
    setModified({ ...next });
    setCompareData(null);
  };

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

  const handleStartQuickDemo = async () => {
    if (!onQuickDemo) return;
    setDemoLoading(true);
    setError(null);
    try {
      await onQuickDemo();
    } catch (e: any) {
      setError(e.message || "Could not start demo session.");
    } finally {
      setDemoLoading(false);
    }
  };

  const handleTryExample = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.getStudioExample();
      setScenario(res.scenario);
      syncBaseline(res.scenario);
      setRefResult(res.reference);
      setPromptPreview(res.prompt);
      setLiveResult(null);
      setBuilderReceipt(null);
      setInputsDirty(false);
      pendingRunKeyRef.current = null;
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
      syncBaseline(res.scenario);
      setRefResult(res.reference);
      setPromptPreview(res.prompt);
      setLiveResult(null);
      setBuilderReceipt(null);
      setInputsDirty(false);
      pendingRunKeyRef.current = null;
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
      setLiveResult(null);
      setPromptPreview(res.prompt);
      syncBaseline(scenario);
      setBuilderReceipt(res.receipt);
      setInputsDirty(false);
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
    setProgressSteps(["Starting isolated sandbox run..."]);
    const idemKey =
      pendingRunKeyRef.current ||
      `studio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    pendingRunKeyRef.current = idemKey;

    try {
      let finalPayload: any = null;
      await api.runStudioLiveStream(target, idemKey, {
        onEvent: (evName, data) => {
          if (evName === "progress" && data?.message) {
            setProgressSteps((prev) => [...prev, data.message]);
          } else if (evName === "result") {
            finalPayload = data;
          } else if (evName === "error") {
            throw new Error(data?.message || "Sandbox execution failed.");
          }
        },
      });
      if (finalPayload) {
        setRefResult(finalPayload.reference);
        setLiveResult(finalPayload);
        if (customScenario) {
          // Keep original baseline intact until user clicks "Use modified as baseline"
          setWhatIfReceipt(finalPayload.receipt);
        } else {
          syncBaseline(target);
          setBuilderReceipt(finalPayload.receipt);
          setInputsDirty(false);
        }
        setPromptPreview(finalPayload.prompt);
        pendingRunKeyRef.current = null;
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunChaos = async (evName: string) => {
    setError(null);
    setBusy(true);
    const key = `chaos-${evName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const res = await api.runStudioChaos(scenario, evName, key, useCompatibleFixture);
      setChaosResult(res);
      setChaosReceipt(res.receipt);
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
      const key = `suite-${ev}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      try {
        const res = await api.runStudioChaos(scenario, ev, key, useCompatibleFixture);
        setSuiteResults((prev) => [...prev, res]);
        setChaosResult(res);
        setChaosReceipt(res.receipt);
      } catch (e: any) {
        setSuiteResults((prev) => [
          ...prev,
          {
            chaos: {
              event: ev,
              fault_injection_verdict: "failed",
              recovery_route_verdict: "failed",
              task_correctness_verdict: "failed",
            },
            error: e.message,
          },
        ]);
      }
    }
    setSuiteRunning(false);
  };

  const markDirty = () => {
    if (refResult || liveResult) setInputsDirty(true);
    pendingRunKeyRef.current = null;
  };

  const updateScenario = (changes: Partial<typeof DEFAULT_SCENARIO>) => {
    setScenario((previous: any) => ({ ...previous, ...changes }));
    markDirty();
    setCompareData(null);
  };

  const toggleAllergen = (a: string, target: any, setter: (v: any) => void) => {
    const cur: string[] = target.allergens || [];
    setter({ ...target, allergens: cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a] });
  };

  const verdictBadge = (v: string) => {
    const low = (v || "").toLowerCase();
    const cls =
      low === "passed" || low === "not_applicable"
        ? "bg-forest-50 text-forest-800 border-forest-200"
        : low === "degraded"
          ? "bg-gold-50 text-gold-800 border-gold-300"
          : low === "not_reached" || low === "branch_not_reached"
            ? "bg-silver-100 text-silver-700 border-silver-300"
            : "bg-[#faf0f0] text-[#8c2d2d] border-[#e3c3c3]";
    return (
      <span className={`text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${cls}`}>
        {String(v || "—").replace(/_/g, " ")}
      </span>
    );
  };

  const cityRestaurants = (meta?.restaurants || []).filter((r: any) => r.city === scenario.city);
  const isCheckoutChaos =
    chaosEvent === "kitchen_closed_after_preview" || chaosEvent === "cart_changed_after_preview";

  const modeTabs: Array<{ id: "builder" | "chaos" | "whatif"; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: "builder", label: "Scenario Builder", icon: FlaskConical },
    { id: "chaos", label: "Chaos Mode", icon: ShieldAlert },
    { id: "whatif", label: "What-If Simulator", icon: GitCompare },
  ];

  return (
    <div className="space-y-5">
      {/* Clean minimal underline mode navigation + simple Sandbox tag */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-silver-200/90">
        <div className="flex items-center gap-6">
          {modeTabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`relative pb-3 inline-flex items-center gap-2 text-xs font-bold tracking-wide transition ${
                  active ? "text-forest-950" : "text-silver-500 hover:text-forest-800"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? "text-gold-600" : "text-silver-400"}`} />
                <span>{t.label}</span>
                {active && (
                  <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-gradient-to-r from-forest-900 via-gold-500 to-forest-800 rounded-full animate-fade-up" />
                )}
              </button>
            );
          })}
        </div>

        <span className="pb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-forest-800">
          <ShieldCheck className="w-3.5 h-3.5 text-gold-600 shrink-0" />
          Sandbox · No real order
        </span>
      </div>

      {/* Auth-aware CTA for unauthenticated public /lab/trust visitors */}
      {!isAuthenticated && (
        <div className="rounded-xl bg-gold-50 border border-gold-300/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-forest-950">
          <span className="inline-flex items-center gap-2 font-medium">
            <Lock className="w-4 h-4 text-gold-700 shrink-0" />
            Start a temporary demo session to execute live scenarios and resilience tests.
          </span>
          {onQuickDemo && (
            <button
              type="button"
              onClick={handleStartQuickDemo}
              disabled={demoLoading}
              className="px-4 py-2 rounded-full bg-forest-900 hover:bg-forest-800 border border-gold-400/60 text-gold-200 text-[11px] font-bold tracking-wide transition shrink-0"
            >
              {demoLoading ? "Starting..." : "Start Quick Demo"}
            </button>
          )}
        </div>
      )}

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
                        setScenario({ ...DEFAULT_SCENARIO });
                        syncBaseline(DEFAULT_SCENARIO);
                        setRefResult(null);
                        setLiveResult(null);
                        setBuilderReceipt(null);
                        pendingRunKeyRef.current = null;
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
                      onChange={(e) => updateScenario({ city: e.target.value, restaurant_id: null })}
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
                      onChange={(e) => updateScenario({ diet: e.target.value })}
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
                      onChange={(e) => updateScenario({ cuisine: e.target.value || null })}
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
                      onChange={(e) => updateScenario({ budget_inr: Number(e.target.value) })}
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
                      onChange={(e) => updateScenario({ max_eta_minutes: Number(e.target.value) })}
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
                      onChange={(e) => updateScenario({ portions: Math.max(1, Number(e.target.value)) })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Min Spice Level</span>
                    <select
                      value={scenario.min_spice === null || scenario.min_spice === undefined ? "" : String(scenario.min_spice)}
                      onChange={(e) => updateScenario({ min_spice: e.target.value === "" ? null : Number(e.target.value) })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium"
                    >
                      <option value="">Any spice</option>
                      {[0, 1, 2, 3, 4, 5].map((lv) => (
                        <option key={lv} value={lv}>Level {lv}/5{lv === 4 ? " (Spicy)" : ""}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Restaurant (optional)</span>
                    <select
                      value={scenario.restaurant_id || ""}
                      onChange={(e) => updateScenario({ restaurant_id: e.target.value || null })}
                      className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium"
                    >
                      <option value="">Any open kitchen in {scenario.city}</option>
                      {cityRestaurants.map((r: any) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.cuisine}){r.is_open ? "" : " — Closed"}
                        </option>
                      ))}
                    </select>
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
                          onClick={() => {
                            const cur: string[] = scenario.allergens || [];
                            const nextAll = cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a];
                            updateScenario({ allergens: nextAll });
                          }}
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
                    disabled={busy || !isAuthenticated}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-45 text-gold-200 text-[11px] font-bold tracking-wider uppercase transition"
                  >
                    <Play className="w-3.5 h-3.5 text-gold-300" />
                    {busy ? "Running..." : "Run live scenario"}
                  </button>
                  <button
                    type="button"
                    onClick={handleCheckFeasibility}
                    disabled={busy || !isAuthenticated}
                    className="px-3.5 py-2.5 rounded-xl border border-gold-300 bg-gold-50 hover:bg-gold-100 disabled:opacity-45 text-gold-800 text-[11px] font-bold tracking-wider uppercase transition"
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

                {/* Live SSE progress stream */}
                {busy && progressSteps.length > 0 && (
                  <div className="rounded-xl bg-forest-50 border border-forest-200 px-3.5 py-2.5 text-[11px] text-forest-900 space-y-1">
                    {progressSteps.map((st, idx) => (
                      <p key={idx} className="flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-gold-500 animate-pulse shrink-0" />
                        <span>{st}</span>
                      </p>
                    ))}
                  </div>
                )}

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

              {/* Stale result notice */}
              {inputsDirty && (refResult || liveResult) && (
                <div className="rounded-xl bg-gold-50 border border-gold-300 px-3.5 py-2 text-[11px] font-semibold text-gold-800">
                  Scenario modified. Run again to refresh results.
                </div>
              )}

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
                        <p className="text-[10.5px] text-silver-500">Ranked by lowest price, then fastest delivery</p>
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

          {/* ==================== 2. CHAOS MODE ==================== */}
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

              {isCheckoutChaos && (
                <label className="flex items-center gap-2 text-xs text-silver-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useCompatibleFixture}
                    onChange={(e) => setUseCompatibleFixture(e.target.checked)}
                    className="accent-forest-800"
                  />
                  <span>Use compatible test fixture if current scenario has 0 eligible dishes</span>
                </label>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleRunChaos("normal_control")}
                  disabled={busy || suiteRunning || !isAuthenticated}
                  className="px-3.5 py-2 rounded-xl border border-silver-200 bg-white hover:border-gold-400 disabled:opacity-45 text-[11px] font-bold text-forest-900"
                >
                  Run control
                </button>
                <button
                  type="button"
                  onClick={() => handleRunChaos(chaosEvent)}
                  disabled={busy || suiteRunning || !isAuthenticated}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-45 text-gold-200 text-[11px] font-bold tracking-wider uppercase"
                >
                  <Play className="w-3.5 h-3.5 text-gold-300" /> Run selected failure
                </button>
                {!suiteRunning ? (
                  <button
                    type="button"
                    onClick={handleRunFullSuite}
                    disabled={busy || !isAuthenticated}
                    className="px-3.5 py-2 rounded-xl border border-gold-300 bg-gold-50 hover:bg-gold-100 disabled:opacity-45 text-[11px] font-bold text-gold-800"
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
                    <p className="text-xs font-bold text-forest-950">
                      {CHAOS_LABELS[chaosResult.chaos?.event] || chaosResult.chaos?.event}
                      {chaosResult.chaos?.used_compatible_fixture && (
                        <span className="ml-2 text-[9.5px] font-bold uppercase px-1.5 py-0.5 rounded bg-gold-100 text-gold-800">
                          Fixture
                        </span>
                      )}
                    </p>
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
                        <th className="py-2 px-3">Fault</th>
                        <th className="py-2 px-3">Recovery</th>
                        <th className="py-2 px-3 text-right">Task</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-silver-100">
                      {suiteResults.map((r, i) => (
                        <tr key={i}>
                          <td className="py-2 px-3 font-mono text-[10.5px]">{r.chaos?.event}</td>
                          <td className="py-2 px-3">{verdictBadge(r.chaos?.fault_injection_verdict)}</td>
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
                Provider verdicts show <strong>not reached</strong> when keys are missing and <strong>degraded</strong> when local fallback runs instead of Groq.
              </p>
            </div>
          )}

          {/* ==================== 3. WHAT-IF ==================== */}
          {subTab === "whatif" && (
            <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 p-5 shadow-soft space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-serif text-xl font-semibold text-forest-950">What-If Simulator</h3>
                  <p className="text-[11.5px] text-silver-600 mt-1 leading-relaxed">
                    Adjust your budget or delivery time to instantly see how your available dishes change.
                    <br />
                    If nothing matches, Twiggy finds the smallest tweak needed without dropping any safety rules.
                  </p>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setModified({ ...baseline })}
                    className="px-2.5 py-1 rounded-lg border border-silver-200 bg-white text-[10.5px] font-semibold text-silver-600"
                  >
                    Reset comparison
                  </button>
                  <button
                    type="button"
                    onClick={() => syncBaseline(modified)}
                    className="px-2.5 py-1 rounded-lg border border-gold-300 bg-gold-50 text-[10.5px] font-bold text-gold-800"
                  >
                    Use modified as baseline
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4 text-xs">
                <label className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Budget (₹)</span>
                    <input
                      type="number"
                      min={10}
                      max={5000}
                      value={modified.budget_inr}
                      onChange={(e) => setModified({ ...modified, budget_inr: Math.max(10, Number(e.target.value)) })}
                      className="w-20 px-2 py-0.5 rounded border border-silver-200 bg-white font-mono text-right font-bold tabular-nums"
                    />
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={1500}
                    step={10}
                    value={Math.min(1500, modified.budget_inr)}
                    onChange={(e) => setModified({ ...modified, budget_inr: Number(e.target.value) })}
                    className="w-full accent-forest-800"
                  />
                </label>
                <label className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Max ETA (min)</span>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      value={modified.max_eta_minutes}
                      onChange={(e) => setModified({ ...modified, max_eta_minutes: Math.max(5, Number(e.target.value)) })}
                      className="w-20 px-2 py-0.5 rounded border border-silver-200 bg-white font-mono text-right font-bold tabular-nums"
                    />
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={5}
                    value={Math.min(90, modified.max_eta_minutes)}
                    onChange={(e) => setModified({ ...modified, max_eta_minutes: Number(e.target.value) })}
                    className="w-full accent-forest-800"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Cuisine</span>
                  <select
                    value={modified.cuisine || ""}
                    onChange={(e) => setModified({ ...modified, cuisine: e.target.value || null })}
                    className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium"
                  >
                    <option value="">Any cuisine</option>
                    {(meta?.cuisines || []).map((c: string) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700">Min Spice Level</span>
                  <select
                    value={modified.min_spice === null || modified.min_spice === undefined ? "" : String(modified.min_spice)}
                    onChange={(e) => setModified({ ...modified, min_spice: e.target.value === "" ? null : Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-xl border border-silver-200 bg-white text-forest-950 font-medium"
                  >
                    <option value="">Any spice</option>
                    {[0, 1, 2, 3, 4, 5].map((lv) => (
                      <option key={lv} value={lv}>Level {lv}/5</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-1.5">
                <span className="text-[9.5px] font-bold uppercase tracking-wider text-gold-700 block">Add Allergen Exclusions</span>
                <div className="flex flex-wrap gap-1.5">
                  {(meta?.allergens || ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"]).map((a: string) => {
                    const active = (modified.allergens || []).includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a, modified, setModified)}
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

              {compareData && (
                <div className="grid sm:grid-cols-2 gap-3 text-xs tabular-nums">
                  <div className="rounded-xl border border-silver-200 bg-white p-3.5 space-y-1">
                    <p className="text-[9.5px] font-bold uppercase tracking-wider text-silver-500">Original Baseline</p>
                    <p className="font-serif text-2xl font-semibold text-forest-950">{compareData.baseline.eligible_count} matches</p>
                    <p className="text-[11px] text-silver-600">
                      {baseline.city} · {baseline.diet} · ₹{baseline.budget_inr} · ≤{baseline.max_eta_minutes}m
                    </p>
                    <p className="text-[11px] text-silver-500">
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
                      {modified.city} · {modified.diet} · ₹{modified.budget_inr} · ≤{modified.max_eta_minutes}m
                    </p>
                    <p className="text-[11px] text-silver-600">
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
                  setScenario({ ...modified });
                  handleRunLive(modified);
                }}
                disabled={busy || !isAuthenticated}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-45 text-gold-200 text-[11px] font-bold tracking-wider uppercase"
              >
                <Play className="w-3.5 h-3.5 text-gold-300" /> Run agent on modified scenario
              </button>
            </div>
          )}
        </div>

        {/* Right: Shared per-mode Decision Receipt (below on mobile) */}
        <div className="lg:col-span-5 lg:sticky lg:top-4">
          <DecisionReceiptCard receipt={activeReceipt} />
        </div>
      </div>
    </div>
  );
};
