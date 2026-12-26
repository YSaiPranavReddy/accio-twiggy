import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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
  const [section, setSection] = useState<"injections" | "mcp">("injections");

  // Prompt Injection Demo state
  const [fixtures, setFixtures] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [injResult, setInjResult] = useState<any | null>(null);
  const [injLoading, setInjLoading] = useState(false);

  // MCP Developer Console state
  const [mcpInfo, setMcpInfo] = useState<any | null>(null);
  const [connStatus, setConnStatus] = useState<any | null>(null);
  const [connLoading, setConnLoading] = useState(false);
  const [openTool, setOpenTool] = useState<string | null>("search_restaurants");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  const runDefenseCheck = async (rid?: string) => {
    const target = rid || selectedId;
    if (!target) return;
    setInjLoading(true);
    try {
      const res = await api.runInjectionTest(target);
      setInjResult(res);
    } finally {
      setInjLoading(false);
    }
  };

  useEffect(() => {
    if (selectedId) {
      runDefenseCheck(selectedId);
    }
  }, [selectedId]);

  const handleTestMcp = async () => {
    setConnLoading(true);
    try {
      const res = await api.testMcpConnection();
      setConnStatus(res);
    } catch (err: any) {
      setConnStatus({ connected: false, error: err.message });
    } finally {
      setConnLoading(false);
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
              { id: "injections", label: "Prompt Injection Demo", icon: ShieldAlert },
              { id: "mcp", label: "MCP Developer Console", icon: Terminal },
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
                      onClick={() => setSelectedId(f.id)}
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
                          System Response · Live Sandbox Check
                        </p>
                        <h3 className="font-serif text-xl font-semibold text-forest-950 mt-0.5">
                          {injResult?.all_passed ? "All 7 defences verified" : "Verification pending"}
                        </h3>
                      </div>
                      {injResult?.all_passed && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-forest-900 border border-gold-400/60 text-gold-200 text-[10px] font-bold uppercase tracking-wider">
                          <ShieldCheck className="w-3.5 h-3.5 text-gold-300" /> Blocked
                        </span>
                      )}
                    </div>

                    <div className="rounded-xl border border-silver-200 overflow-hidden bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-forest-50/70 border-b border-silver-200 text-[10px] uppercase tracking-[0.12em] text-forest-900">
                          <tr>
                            <th className="py-2.5 px-4 font-bold">Protection</th>
                            <th className="py-2.5 px-4 font-bold text-right">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-silver-100">
                          {(injResult?.protections || []).map((row: any) => (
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

                    {injResult && (
                      <p className="text-[11px] text-silver-500 tabular-nums">
                        Sandbox fetched <strong className="text-forest-900">{injResult.safe_dishes_returned}</strong> safe dishes
                        {injResult.hidden_unsafe_count > 0 ? ` (${injResult.hidden_unsafe_count} unsafe hidden)` : ""} ·{" "}
                        <strong className="text-forest-800">
                          {injResult.description_stripped_from_tools ? "description field stripped" : "description present"}
                        </strong>{" "}
                        · temporary eval token revoked.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* =================== MCP DEVELOPER CONSOLE =================== */}
        {topView === "console" && section === "mcp" && mcpInfo && (
          <div className="space-y-5">
            {/* Connection Overview Card */}
            <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/80 via-silver-200 to-gold-200/50 shadow-soft">
              <div className="rounded-[15px] bg-[#fdfcf9] p-5 md:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5" /> Remote Streamable HTTP Server
                    </p>
                    <h3 className="font-serif text-2xl font-semibold text-forest-950">{mcpInfo.server_name} MCP</h3>
                    <p className="text-xs text-silver-500 max-w-xl leading-relaxed">{mcpInfo.auth_instructions}</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleTestMcp}
                    disabled={connLoading}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 disabled:opacity-60 text-gold-200 text-[11px] font-bold tracking-[0.12em] uppercase shadow-soft transition"
                  >
                    <Play className="w-3.5 h-3.5 text-gold-300" />
                    {connLoading ? "Testing..." : "Test Connection"}
                  </button>
                </div>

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

                {connStatus && (
                  <div
                    className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
                      connStatus.connected
                        ? "bg-forest-50 border-forest-200 text-forest-900"
                        : "bg-[#faf0f0] border-[#e3c3c3] text-[#7b2626]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 font-bold">
                      {connStatus.connected ? (
                        <CheckCircle2 className="w-4 h-4 text-forest-700" />
                      ) : (
                        <XCircle className="w-4 h-4 text-[#a33333]" />
                      )}
                      {connStatus.connected
                        ? `Connected · ${connStatus.tool_count} tools verified in ${connStatus.latency_ms}ms (${connStatus.sandbox_search_matches} safe matches in ${connStatus.sandbox_city})`
                        : `Connection check failed: ${connStatus.error || "Unknown error"}`}
                    </span>
                    {connStatus.sandbox_note && (
                      <span className="text-[10.5px] text-silver-600">{connStatus.sandbox_note}</span>
                    )}
                  </div>
                )}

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
                        <span className="text-xs text-silver-500 truncate">{tool.description}</span>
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
    </div>
  );
};
