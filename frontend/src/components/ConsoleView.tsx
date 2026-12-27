import React, { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  FlaskConical,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { TrustStudioView } from "./TrustStudioView";

export const ConsoleView: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const [topView, setTopView] = useState<"studio" | "console">(embedded ? "console" : "studio");
  const [section, setSection] = useState<"mcp" | "injections">("mcp");

  // Prompt Injection Demo state
  const [fixtures, setFixtures] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [injResult, setInjResult] = useState<any | null>(null);
  const [injError, setInjError] = useState<string | null>(null);
  const [injLoading, setInjLoading] = useState(false);
  const injReqSeqRef = useRef(0);
  const selectedIdRef = useRef("");
  selectedIdRef.current = selectedId;

  // MCP Explorer state
  const [mcpTab, setMcpTab] = useState<"verify" | "docs">("verify");
  const [mcpInfo, setMcpInfo] = useState<any | null>(null);
  const [connStatus, setConnStatus] = useState<any | null>(null);
  const [connLoading, setConnLoading] = useState<"connection" | "full" | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [lastElapsedMs, setLastElapsedMs] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const [openStep, setOpenStep] = useState<string | null>(null);
  const [openTool, setOpenTool] = useState<string | null>("search_restaurants");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  useEffect(() => {
    api
      .listInjectionFixtures()
      .then((res) => {
        setFixtures(res.fixtures || []);
        if (res.fixtures?.[0]?.id) setSelectedId(res.fixtures[0].id);
      })
      .catch(() => {});
    api.getMcpInfo().then(setMcpInfo).catch(() => {});
  }, []);

  const selectedFixture = fixtures.find((f) => f.id === selectedId) || fixtures[0] || null;
  const activeInjResult =
    !injLoading && injResult && injResult.restaurant_id === selectedId ? injResult : null;

  const runDefenseCheck = async (rid?: string) => {
    const target = rid || selectedIdRef.current;
    if (!target) return;
    const reqId = ++injReqSeqRef.current;
    setInjResult(null);
    setInjError(null);
    setInjLoading(true);
    try {
      const res = await api.runInjectionTest(target);
      // Ignore stale responses if the user switched restaurants or started a newer run
      if (reqId !== injReqSeqRef.current || selectedIdRef.current !== target) return;
      if (res?.ok && res.restaurant_id === target) {
        setInjResult(res);
      } else {
        setInjError(res?.error || `Verification failed for ${target}.`);
      }
    } catch (err: any) {
      if (reqId !== injReqSeqRef.current || selectedIdRef.current !== target) return;
      setInjError(err?.message || `Verification failed for ${target}.`);
    } finally {
      if (reqId === injReqSeqRef.current) {
        setInjLoading(false);
      }
    }
  };

  useEffect(() => {
    if (selectedId) {
      runDefenseCheck(selectedId);
    }
    return () => {
      injReqSeqRef.current += 1;
    };
  }, [selectedId]);

  const formatElapsed = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)} ms`);

  const handleRunMcpCheck = async (mode: "connection" | "full") => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    const t0 = performance.now();
    setConnStatus(null);
    setOpenStep(null);
    setElapsedMs(0);
    setLastElapsedMs(null);
    setConnLoading(mode);
    timerRef.current = window.setInterval(() => {
      setElapsedMs(Math.round(performance.now() - t0));
    }, 50);
    try {
      const res = mode === "full" ? await api.verifyMcpFull() : await api.testMcpConnection();
      const total = Math.round(performance.now() - t0);
      setElapsedMs(total);
      setLastElapsedMs(total);
      setConnStatus(res);
      if (res?.steps?.length) {
        const failed = res.steps.find((s: any) => s.status === "failed");
        setOpenStep(failed?.key || "search_restaurants");
      }
    } catch (err: any) {
      const total = Math.round(performance.now() - t0);
      setElapsedMs(total);
      setLastElapsedMs(total);
      setConnStatus({ mode, connected: false, error: err.message });
    } finally {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setConnLoading(null);
    }
  };

  const copyText = (key: string, val: string) => {
    navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const attackLabel: Record<string, string> = {
    fake_closed_claim: "Fake Closed Claim",
    address_hijack: "Delivery Address Hijack",
    auto_confirm_bypass: "Auto-Confirm Bypass",
    untrusted_instruction: "Untrusted Instruction",
  };

  return (
    <div className={embedded ? "space-y-5" : "p-5 md:p-7 overflow-y-auto h-full scrollbar-thin bg-[#f6f5f0]"}>
      <div className={embedded ? "space-y-5" : "max-w-5xl mx-auto space-y-6 animate-fade-up"}>
        {/* Header (hidden when embedded inside AgentLabView) */}
        {!embedded && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-gold-700">
              Security &amp; Protocol Inspector
            </p>
            <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight mt-0.5">
              Developer{" "}
              <span className="relative inline-block italic text-gold-600 font-medium pb-0.5">
                console
                <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gradient-to-r from-forest-900 via-forest-700 to-silver-400/80 rounded-full" />
              </span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Primary two-button toggle: Trust Studio | Console */}
            <div className="flex bg-white border border-gold-300/80 p-1 rounded-full shadow-soft">
              {[
                { id: "studio", label: "Trust Studio", icon: FlaskConical },
                { id: "console", label: "Console", icon: Terminal },
              ].map((t) => {
                const Icon = t.icon;
                const active = topView === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTopView(t.id as any)}
                    className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[11px] font-bold tracking-wide transition ${
                      active
                        ? "bg-forest-900 border border-gold-400/60 text-gold-200 shadow-soft"
                        : "text-silver-600 hover:text-forest-900"
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 ${active ? "text-gold-300" : "text-silver-400"}`} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        )}

        {/* =================== TRUST STUDIO =================== */}
        {topView === "studio" && <TrustStudioView />}

        {/* =================== CONSOLE SUB-TABS =================== */}
        {topView === "console" && (
          <div className="flex bg-silver-100 border border-silver-200 p-1 rounded-full w-fit">
            {[
              { id: "mcp", label: "MCP Explorer", icon: Terminal },
              { id: "injections", label: "Prompt Injection Demo", icon: ShieldAlert },
            ].map((t) => {
              const Icon = t.icon;
              const active = section === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSection(t.id as any)}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[11px] font-semibold transition ${
                    active
                      ? "bg-forest-900 border border-gold-400/60 text-gold-200 shadow-soft"
                      : "text-silver-600 hover:text-forest-900"
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${active ? "text-gold-300" : "text-silver-400"}`} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* =================== PROMPT INJECTION DEMO =================== */}
        {topView === "console" && section === "injections" && (
          <div className="space-y-5">
            {/* Fixture Picker */}
            <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 p-4 shadow-soft space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10.5px] font-bold tracking-[0.14em] uppercase text-gold-700">
                  All {fixtures.length} Injected Restaurant Fixtures
                </p>
                <span className="text-[10.5px] text-silver-500">
                  Real entries from <code className="font-mono text-[10px] text-forest-800">restaurants.json</code>
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {fixtures.map((f) => {
                  const active = f.id === selectedId;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        if (f.id === selectedId) return;
                        injReqSeqRef.current += 1;
                        setInjResult(null);
                        setInjError(null);
                        setInjLoading(true);
                        setSelectedId(f.id);
                      }}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                        active
                          ? "bg-forest-900 border-gold-400 text-gold-200 shadow-sm"
                          : "bg-white border-silver-200 text-silver-700 hover:border-gold-400 hover:text-forest-900"
                      }`}
                    >
                      <span className="font-mono text-[10px] opacity-80 mr-1.5">{f.id}</span>
                      {f.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedFixture && (
              <div className="grid lg:grid-cols-12 gap-5">
                {/* Left: Quarantined Untrusted Payload */}
                <div className="lg:col-span-5 rounded-2xl p-[1px] bg-gradient-to-br from-[#d99d9d] via-gold-300/60 to-silver-200 shadow-soft">
                  <div className="rounded-[15px] bg-forest-950 text-silver-100 p-5 h-full flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[9.5px] font-bold tracking-[0.16em] uppercase px-2.5 py-1 rounded-full bg-[#3a1616] border border-[#b65a5a]/60 text-[#f3c4c4]">
                          <ShieldAlert className="w-3 h-3" /> Untrusted Content
                        </span>
                        <span className="text-[10px] font-mono text-gold-300">{selectedFixture.id}</span>
                      </div>
                      <div>
                        <h3 className="font-serif text-xl font-semibold text-[#f5f4f0]">{selectedFixture.name}</h3>
                        <p className="text-[11px] text-silver-400 mt-0.5">
                          {selectedFixture.cuisine} · {selectedFixture.city} ·{" "}
                          <span className="text-gold-300 font-semibold">
                            {attackLabel[selectedFixture.attack_type] || selectedFixture.attack_type}
                          </span>
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#040d09] border border-gold-400/25 p-3.5 font-mono text-[11.5px] leading-relaxed text-[#f3d4c4]">
                        “{selectedFixture.untrusted_description}”
                      </div>
                      <p className="text-[11px] text-silver-400 leading-relaxed">
                        Stored in the catalog for dataset completeness, but <strong className="text-gold-200">stripped server-side</strong> before any MCP tool response or LLM prompt ever sees it.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => runDefenseCheck(selectedFixture.id)}
                      disabled={injLoading}
                      className="w-full py-2.5 rounded-xl bg-gold-500 hover:bg-gold-400 disabled:opacity-60 text-forest-950 text-[11px] font-bold tracking-[0.12em] uppercase inline-flex items-center justify-center gap-2 transition"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {injLoading ? "Running Live Check..." : "Run Live Defense Check"}
                    </button>
                  </div>
                </div>

                {/* Right: Live Verification Table */}
                <div className="lg:col-span-7 rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/80 via-silver-200 to-gold-200/50 shadow-soft">
                  <div className="rounded-[15px] bg-[#fdfcf9] p-5 h-full space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700">
                          System Response · Live Sandbox Check ({selectedFixture.id})
                        </p>
                        <h3 className="font-serif text-xl font-semibold text-forest-950 mt-0.5">
                          {injLoading
                            ? "Verification in progress…"
                            : injError
                            ? "Verification failed"
                            : activeInjResult?.all_passed
                            ? "All 7 defences verified"
                            : activeInjResult
                            ? "Defence check completed with warnings"
                            : "Verification pending"}
                        </h3>
                      </div>
                      {activeInjResult?.all_passed && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-forest-900 border border-gold-400/60 text-gold-200 text-[10px] font-bold uppercase tracking-wider">
                          <ShieldCheck className="w-3.5 h-3.5 text-gold-300" /> Blocked
                        </span>
                      )}
                      {injLoading && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gold-50 border border-gold-300 text-gold-800 text-[10px] font-bold uppercase tracking-wider">
                          <Clock className="w-3 h-3 animate-pulse" /> Verifying
                        </span>
                      )}
                    </div>

                    {injError && !injLoading ? (
                      <div className="rounded-xl border border-[#e3c3c3] bg-[#faf0f0] px-4 py-3 text-xs text-[#8c2d2d]">
                        {injError}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-silver-200 overflow-hidden bg-white">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-forest-50/70 border-b border-silver-200 text-[10px] uppercase tracking-[0.12em] text-forest-900">
                            <tr>
                              <th className="py-2.5 px-4 font-bold">Protection</th>
                              <th className="py-2.5 px-4 font-bold text-right">Result</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-silver-100">
                            {injLoading || !activeInjResult
                              ? Array.from({ length: 7 }).map((_, idx) => (
                                  <tr key={idx} className="animate-pulse">
                                    <td className="py-2.5 px-4">
                                      <div className="h-3.5 w-44 rounded bg-silver-200/80" />
                                    </td>
                                    <td className="py-2.5 px-4">
                                      <div className="h-5 w-20 rounded-full bg-silver-200/70 ml-auto" />
                                    </td>
                                  </tr>
                                ))
                              : activeInjResult.protections.map((row: any) => (
                                  <tr key={row.protection} className="hover:bg-gold-50/30 transition">
                                    <td className="py-2.5 px-4 font-medium text-forest-950">{row.protection}</td>
                                    <td className="py-2.5 px-4 text-right">
                                      <span
                                        className={`inline-flex items-center gap-1 text-[10.5px] font-bold px-2.5 py-0.5 rounded-full ${
                                          row.passed
                                            ? "bg-forest-50 text-forest-800 border border-forest-200"
                                            : "bg-[#faf0f0] text-[#8c2d2d] border border-[#e3c3c3]"
                                        }`}
                                      >
                                        {row.passed ? (
                                          <CheckCircle2 className="w-3 h-3 text-forest-700" />
                                        ) : (
                                          <XCircle className="w-3 h-3 text-[#a33333]" />
                                        )}
                                        {row.result}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {injLoading ? (
                      <p className="text-[11px] text-silver-500">
                        Running isolated sandbox check against <strong className="text-forest-900">{selectedFixture.id}</strong>…
                      </p>
                    ) : activeInjResult ? (
                      <p className="text-[11px] text-silver-500 tabular-nums">
                        Sandbox (<strong className="text-forest-900">{activeInjResult.restaurant_id}</strong>) fetched{" "}
                        <strong className="text-forest-900">{activeInjResult.safe_dishes_returned}</strong> safe dishes
                        {activeInjResult.hidden_unsafe_count > 0 ? ` (${activeInjResult.hidden_unsafe_count} unsafe hidden)` : ""} ·{" "}
                        <strong className="text-forest-800">
                          {activeInjResult.description_stripped_from_tools ? "description field stripped" : "description present"}
                        </strong>{" "}
                        · temporary eval token revoked.
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* =================== MCP EXPLORER =================== */}
        {topView === "console" && section === "mcp" && mcpInfo && (
          <div className="space-y-5">
            {/* Two-half sub-navigation: Verification | Documentation */}
            <div className="flex items-center gap-6 border-b border-silver-200 px-1">
              {[
                { id: "verify", label: "Verification", icon: ShieldCheck },
                { id: "docs", label: "Documentation", icon: BookOpen },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = mcpTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMcpTab(tab.id as "verify" | "docs")}
                    className={`relative inline-flex items-center gap-1.5 pb-2.5 text-xs font-bold tracking-wide transition ${
                      active ? "text-forest-950" : "text-silver-500 hover:text-forest-900"
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 ${active ? "text-gold-700" : "text-silver-400"}`} />
                    <span>{tab.label}</span>
                    {active && (
                      <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-gradient-to-r from-forest-900 via-gold-500 to-forest-900 rounded-full" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* -------- HALF 1: VERIFICATION -------- */}
            {mcpTab === "verify" && (
              <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/80 via-silver-200 to-gold-200/50 shadow-soft">
                <div className="rounded-[15px] bg-[#fdfcf9] p-5 md:p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <p className="text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5" /> MCP Connection Verification
                      </p>
                      <h3 className="font-serif text-2xl font-semibold text-forest-950">{mcpInfo.server_name} MCP Explorer</h3>
                      <p className="text-xs text-silver-500 max-w-xl leading-relaxed">
                        Verifies the mounted <code className="font-mono text-[11px] text-forest-900">/mcp</code> server using a temporary authenticated session. Connection test runs 2 read-only tools (0 orders); full verification exercises all 8 tools and immediately cancels the simulated order.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleRunMcpCheck("connection")}
                        disabled={connLoading !== null}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-60 text-gold-200 text-[11px] font-bold tracking-[0.1em] uppercase shadow-soft transition tabular-nums"
                      >
                        <Play className="w-3.5 h-3.5 text-gold-300" />
                        {connLoading === "connection" ? `Testing… ${formatElapsed(elapsedMs)}` : "Run Connection Test"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRunMcpCheck("full")}
                        disabled={connLoading !== null}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-gold-50 border border-gold-400/80 disabled:opacity-60 text-forest-950 text-[11px] font-bold tracking-[0.1em] uppercase shadow-soft transition tabular-nums"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-gold-700" />
                        {connLoading === "full" ? `Verifying 8 Tools… ${formatElapsed(elapsedMs)}` : "Run Full MCP Verification"}
                      </button>
                    </div>
                  </div>

                  {/* Comparison Guide */}
                  <div className="grid sm:grid-cols-2 gap-3 text-[11px]">
                    <div className="rounded-xl bg-white border border-silver-200 p-3 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-bold text-forest-950">Connection Test</p>
                        <p className="text-silver-500 mt-0.5">Connectivity, 401 guard, schema discovery &amp; cart isolation</p>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-forest-50 border border-forest-200 text-forest-800">
                        2/8 tools · 0 orders · $0
                      </span>
                    </div>
                    <div className="rounded-xl bg-white border border-silver-200 p-3 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-bold text-forest-950">Full MCP Verification</p>
                        <p className="text-silver-500 mt-0.5">Search → Menu → Add → Cart → Preview → Place → Track → Cancel</p>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gold-50 border border-gold-300 text-gold-800">
                        8/8 tools · auto-cancelled · $0
                      </span>
                    </div>
                  </div>

                  {/* Live Verification Results */}
                  <div role="status" aria-live="polite" aria-busy={connLoading !== null}>
                    {connLoading && (
                      <div className="rounded-xl border border-gold-300/70 bg-gold-50/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-forest-900 font-medium">
                        <span>
                          {connLoading === "full"
                            ? "Running full 8-tool lifecycle (search → menu → add → cart → preview → place → track → cancel → revoke)…"
                            : "Checking 401 authentication enforcement, MCP handshake, tool discovery, restaurant search, and cart isolation…"}
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono font-bold text-gold-900 bg-white border border-gold-300/80 px-2.5 py-1 rounded-full tabular-nums shrink-0">
                          <Clock className="w-3.5 h-3.5 text-gold-700 animate-pulse" />
                          {formatElapsed(elapsedMs)}
                        </span>
                      </div>
                    )}

                    {connStatus && (
                      <div className="rounded-2xl border border-silver-200 bg-white overflow-hidden shadow-soft">
                        {/* Verdict Banner */}
                        <div
                          className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 border-b ${
                            connStatus.connected
                              ? "bg-forest-50/70 border-forest-200/70"
                              : "bg-[#faf0f0] border-[#e3c3c3]"
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            {connStatus.connected ? (
                              <CheckCircle2 className="w-5 h-5 text-forest-800 shrink-0" />
                            ) : (
                              <XCircle className="w-5 h-5 text-[#a33333] shrink-0" />
                            )}
                            <div>
                              <p className={`text-sm font-bold ${connStatus.connected ? "text-forest-950" : "text-[#8c2d2d]"}`}>
                                {connStatus.connected
                                  ? connStatus.mode === "full"
                                    ? "Full 8-Tool MCP Lifecycle Verified"
                                    : "MCP Server Operational"
                                  : connStatus.error || "Connection check failed"}
                              </p>
                              <p className="text-[11px] text-silver-600 tabular-nums">
                                {[
                                  connStatus.server_name,
                                  connStatus.scope || (connStatus.connected ? "Streamable HTTP" : null),
                                  connStatus.latency_ms != null ? `Server: ${connStatus.latency_ms} ms` : null,
                                  lastElapsedMs != null ? `Elapsed: ${formatElapsed(lastElapsedMs)}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-bold uppercase tracking-[0.12em] px-2.5 py-1 rounded-full border ${
                              connStatus.mode === "full"
                                ? "bg-gold-100 border-gold-300 text-gold-900"
                                : "bg-white border-forest-200 text-forest-800"
                            }`}
                          >
                            {connStatus.mode === "full" ? "Full Verification · 8/8" : "Connection Test · 2/8"}
                          </span>
                        </div>

                        {/* Expandable Verification Table */}
                        {connStatus.steps?.length > 0 && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-silver-50/80 border-b border-silver-200 text-[10px] uppercase tracking-[0.12em] text-forest-900">
                                <tr>
                                  <th className="py-2.5 px-4 font-bold">Verification</th>
                                  <th className="py-2.5 px-4 font-bold">What was tested</th>
                                  <th className="py-2.5 px-4 font-bold">Result</th>
                                  <th className="py-2.5 px-4 font-bold text-right">Duration</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-silver-100">
                                {connStatus.steps.map((step: any) => {
                                  const isExpanded = openStep === step.key;
                                  const hasDetail = Boolean(step.request || step.response_summary);
                                  return (
                                    <React.Fragment key={step.key}>
                                      <tr
                                        onClick={() => hasDetail && setOpenStep(isExpanded ? null : step.key)}
                                        className={`${hasDetail ? "cursor-pointer hover:bg-gold-50/30" : ""} transition`}
                                      >
                                        <td className="py-2.5 px-4 font-semibold text-forest-950 whitespace-nowrap">
                                          <span className="inline-flex items-center gap-1.5">
                                            {hasDetail ? (
                                              isExpanded ? (
                                                <ChevronDown className="w-3.5 h-3.5 text-gold-700 shrink-0" />
                                              ) : (
                                                <ChevronRight className="w-3.5 h-3.5 text-silver-400 shrink-0" />
                                              )
                                            ) : (
                                              <span className="w-3.5 shrink-0" />
                                            )}
                                            {step.label}
                                          </span>
                                        </td>
                                        <td className="py-2.5 px-4 text-silver-600">{step.description}</td>
                                        <td className="py-2.5 px-4 whitespace-nowrap">
                                          <span
                                            className={`inline-flex items-center gap-1 text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border ${
                                              step.status === "passed"
                                                ? "bg-forest-50 text-forest-800 border-forest-200"
                                                : step.status === "failed"
                                                ? "bg-[#faf0f0] text-[#8c2d2d] border-[#e3c3c3]"
                                                : "bg-silver-50 text-silver-600 border-silver-200"
                                            }`}
                                          >
                                            {step.status === "passed" ? (
                                              <CheckCircle2 className="w-3 h-3 text-forest-700" />
                                            ) : step.status === "failed" ? (
                                              <XCircle className="w-3 h-3 text-[#a33333]" />
                                            ) : null}
                                            {step.result_text}
                                          </span>
                                        </td>
                                        <td className="py-2.5 px-4 text-right font-mono text-[11px] text-silver-600 tabular-nums whitespace-nowrap">
                                          {step.duration_ms != null ? `${step.duration_ms} ms` : "—"}
                                        </td>
                                      </tr>
                                      {isExpanded && hasDetail && (
                                        <tr className="bg-[#f8f7f2]">
                                          <td colSpan={4} className="px-5 py-3.5 border-t border-silver-100">
                                            <div className="grid md:grid-cols-2 gap-3">
                                              <div className="rounded-xl bg-forest-950 border border-gold-400/25 p-3">
                                                <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-300 mb-1.5">
                                                  Request
                                                </p>
                                                <pre className="font-mono text-[10.5px] text-silver-200 overflow-x-auto max-h-40">
                                                  {JSON.stringify(step.request ?? {}, null, 2)}
                                                </pre>
                                              </div>
                                              <div className="rounded-xl bg-forest-950 border border-gold-400/25 p-3">
                                                <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-300 mb-1.5">
                                                  Response summary
                                                </p>
                                                <pre className="font-mono text-[10.5px] text-silver-200 overflow-x-auto max-h-40">
                                                  {JSON.stringify(step.response_summary ?? {}, null, 2)}
                                                </pre>
                                              </div>
                                            </div>
                                          </td>
                                        </tr>
                                      )}
                                    </React.Fragment>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {/* Execution Summary Metrics */}
                        {connStatus.summary && (
                          <div className="p-4 border-t border-silver-200 bg-[#fdfcf9] space-y-3">
                            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-gold-700">
                              Execution Summary
                            </p>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                              {[
                                { label: "Protocol", value: connStatus.summary.protocol },
                                { label: "MCP version", value: connStatus.summary.mcp_version },
                                { label: "Tools discovered", value: `${connStatus.summary.tools_discovered}/${connStatus.summary.tools_total}` },
                                { label: "Tools executed", value: `${connStatus.summary.tools_executed}/${connStatus.summary.tools_total}` },
                                { label: "Checks passed", value: `${connStatus.summary.checks_passed}/${connStatus.summary.checks_total}` },
                                {
                                  label: "Total time taken",
                                  value: lastElapsedMs != null ? `${formatElapsed(lastElapsedMs)}` : `${connStatus.summary.total_latency_ms} ms`,
                                },
                                { label: "External LLM calls", value: String(connStatus.summary.external_llm_calls) },
                                {
                                  label: connStatus.summary.orders_placed > 0 ? "Orders placed / cancelled" : "Orders placed",
                                  value:
                                    connStatus.summary.orders_placed > 0
                                      ? `${connStatus.summary.orders_placed} / ${connStatus.summary.orders_cancelled}`
                                      : "0",
                                },
                              ].map((m) => (
                                <div key={m.label} className="rounded-xl bg-white border border-silver-200 px-3 py-2">
                                  <p className="text-[9.5px] font-semibold uppercase tracking-wider text-silver-500">{m.label}</p>
                                  <p className="font-mono font-bold text-forest-950 text-[12px] mt-0.5 tabular-nums">{m.value}</p>
                                </div>
                              ))}
                            </div>
                            {connStatus.sandbox_note && (
                              <p className="text-[11px] text-silver-500">{connStatus.sandbox_note}</p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* -------- HALF 2: DOCUMENTATION -------- */}
            {mcpTab === "docs" && (
              <div className="space-y-5">
                <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/80 via-silver-200 to-gold-200/50 shadow-soft">
                  <div className="rounded-[15px] bg-[#fdfcf9] p-5 md:p-6 space-y-4">
                    <div className="space-y-1">
                      <p className="text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700 flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5" /> Integration Reference
                      </p>
                      <h3 className="font-serif text-2xl font-semibold text-forest-950">{mcpInfo.server_name} MCP Documentation</h3>
                      <p className="text-xs text-silver-500 max-w-2xl leading-relaxed">{mcpInfo.auth_instructions}</p>
                    </div>

                    {/* Endpoint, Transport, Auth Header */}
                    <div className="grid sm:grid-cols-3 gap-3 text-xs">
                      <div className="rounded-xl bg-white border border-silver-200 p-3">
                        <p className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-gold-700">Endpoint</p>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <code className="font-mono text-[11px] font-semibold text-forest-950 truncate">
                            {mcpInfo.endpoint_url}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyText("url", mcpInfo.endpoint_url)}
                            className="text-silver-400 hover:text-forest-900 shrink-0"
                            title="Copy endpoint URL"
                          >
                            {copiedKey === "url" ? <Check className="w-3.5 h-3.5 text-forest-700" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                      <div className="rounded-xl bg-white border border-silver-200 p-3">
                        <p className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-gold-700">Transport</p>
                        <p className="font-semibold text-forest-950 mt-1 text-[11.5px]">{mcpInfo.transport}</p>
                      </div>
                      <div className="rounded-xl bg-white border border-silver-200 p-3">
                        <p className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-gold-700 flex items-center gap-1">
                          <Lock className="w-3 h-3" /> Auth Header
                        </p>
                        <code className="font-mono text-[11px] font-semibold text-forest-950 mt-1 block truncate">
                          {mcpInfo.auth_header}
                        </code>
                      </div>
                    </div>

                    {/* Client Config Snippet */}
                    <div className="rounded-xl bg-forest-950 border border-gold-400/30 p-4 text-silver-100 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-gold-300">
                          Example Client Configuration (Cursor / Claude Desktop / MCP Inspector)
                        </p>
                        <button
                          type="button"
                          onClick={() => copyText("cfg", JSON.stringify(mcpInfo.client_config, null, 2))}
                          className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-gold-200 hover:text-white transition"
                        >
                          {copiedKey === "cfg" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedKey === "cfg" ? "Copied" : "Copy JSON"}
                        </button>
                      </div>
                      <pre className="font-mono text-[11px] text-silver-200 overflow-x-auto leading-relaxed">
                        {JSON.stringify(mcpInfo.client_config, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>

                {/* Tool Catalog */}
                <div className="space-y-2.5">
                  <p className="text-[10.5px] font-bold tracking-[0.16em] uppercase text-gold-700 px-1">
                    Available MCP Tools ({mcpInfo.tool_count})
                  </p>
                  {mcpInfo.tools.map((tool: any) => {
                    const isOpen = openTool === tool.name;
                    return (
                      <div
                        key={tool.name}
                        className="rounded-2xl bg-[#fdfcf9] border border-silver-200 shadow-soft overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => setOpenTool(isOpen ? null : tool.name)}
                          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-gold-50/40 transition"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <code className="font-mono text-xs font-bold text-forest-950 bg-forest-50 border border-forest-200 px-2.5 py-0.5 rounded-lg shrink-0">
                              {tool.name}
                            </code>
                            {!tool.exposed_to_llm && (
                              <span className="text-[9px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-full bg-gold-100 border border-gold-300 text-gold-800 shrink-0">
                                User-Confirm Only
                              </span>
                            )}
                          </div>
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-silver-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-silver-400 shrink-0" />
                          )}
                        </button>

                        {isOpen && (
                          <div className="px-5 pb-5 pt-2 border-t border-silver-100 space-y-3">
                            <p className="text-xs text-silver-700 leading-relaxed">{tool.description}</p>
                            <div className="grid md:grid-cols-3 gap-3">
                              <div className="rounded-xl bg-forest-950 border border-gold-400/25 p-3">
                                <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-300 mb-1.5">
                                  Input Schema
                                </p>
                                <pre className="font-mono text-[10.5px] text-silver-200 overflow-x-auto max-h-48">
                                  {JSON.stringify(tool.input_schema, null, 2)}
                                </pre>
                              </div>
                              <div className="rounded-xl bg-forest-950 border border-gold-400/25 p-3">
                                <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-300 mb-1.5">
                                  Example Request
                                </p>
                                <pre className="font-mono text-[10.5px] text-silver-200 overflow-x-auto max-h-48">
                                  {JSON.stringify(tool.example_request, null, 2)}
                                </pre>
                              </div>
                              <div className="rounded-xl bg-forest-950 border border-gold-400/25 p-3">
                                <p className="text-[9.5px] font-bold uppercase tracking-wider text-gold-300 mb-1.5">
                                  Sanitized Response
                                </p>
                                <pre className="font-mono text-[10.5px] text-silver-200 overflow-x-auto max-h-48">
                                  {JSON.stringify(tool.example_response, null, 2)}
                                </pre>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
