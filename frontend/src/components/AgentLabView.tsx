import React, { useEffect, useState } from "react";
import { BarChart3, FlaskConical, ShieldCheck, Terminal } from "lucide-react";
import { ConsoleView } from "./ConsoleView";
import { EvalsView } from "./EvalsView";
import { TrustStudioView } from "./TrustStudioView";

export type LabTab = "trust" | "developer" | "metrics";

function labTabFromPath(pathname: string): LabTab {
  if (pathname.startsWith("/lab/developer") || pathname.startsWith("/console")) return "developer";
  if (pathname.startsWith("/lab/metrics") || pathname.startsWith("/evals")) return "metrics";
  return "trust";
}

function pathForLabTab(tab: LabTab): string {
  if (tab === "developer") return "/lab/developer";
  if (tab === "metrics") return "/lab/metrics";
  return "/lab/trust";
}

export const AgentLabView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<LabTab>(() =>
    typeof window !== "undefined" ? labTabFromPath(window.location.pathname) : "trust",
  );

  useEffect(() => {
    const onPop = () => setActiveTab(labTabFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const switchTab = (next: LabTab) => {
    setActiveTab(next);
    if (typeof window !== "undefined") {
      const target = pathForLabTab(next);
      if (window.location.pathname !== target) {
        window.history.pushState({}, "", target);
      }
    }
  };

  const tabs: Array<{
    id: LabTab;
    label: string;
    subtitle: string;
    badge: string;
    badgeTone: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: "trust",
      label: "Trust Studio",
      subtitle: "Interactive testing",
      badge: "Live · Simulated",
      badgeTone: "bg-forest-50 text-forest-800 border-forest-200",
      icon: ShieldCheck,
    },
    {
      id: "developer",
      label: "Developer Console",
      subtitle: "Technical integration",
      badge: "Live · Simulated",
      badgeTone: "bg-gold-50 text-gold-800 border-gold-300",
      icon: Terminal,
    },
    {
      id: "metrics",
      label: "Eval Metrics",
      subtitle: "Performance benchmarks",
      badge: "Recorded",
      badgeTone: "bg-silver-100 text-silver-700 border-silver-300",
      icon: BarChart3,
    },
  ];

  return (
    <div className="h-full overflow-y-auto scrollbar-thin bg-[#f6f5f0]">
      <div className="max-w-6xl mx-auto px-5 md:px-7 py-5 md:py-7 space-y-5">
        {/* Agent Lab Header + Horizontal Segmented Control */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-gold-700 flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 text-gold-600" /> Verification, Security &amp; Telemetry
            </p>
            <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight mt-0.5">
              Agent{" "}
              <span className="relative inline-block italic text-gold-600 font-medium pb-0.5">
                Lab
                <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gradient-to-r from-forest-900 via-forest-700 to-silver-400/80 rounded-full" />
              </span>
            </h2>
          </div>

          <div
            role="tablist"
            aria-label="Agent Lab sections"
            className="inline-flex flex-wrap bg-white border border-gold-300/80 p-1 rounded-2xl shadow-soft gap-1"
          >
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => switchTab(t.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-left transition ${
                    active
                      ? "bg-forest-900 border border-gold-400/60 text-gold-200 shadow-soft"
                      : "border border-transparent text-silver-700 hover:bg-gold-50/60 hover:text-forest-950"
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? "text-gold-300" : "text-silver-400"}`} />
                  <span>
                    <span className="block text-[11.5px] font-bold leading-none">{t.label}</span>
                    <span
                      className={`block text-[9.5px] mt-0.5 leading-none ${
                        active ? "text-silver-300" : "text-silver-400"
                      }`}
                    >
                      {t.subtitle}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Preserve state across tab switches via CSS hidden */}
        <div className={activeTab === "trust" ? "animate-fade-up" : "hidden"}>
          <TrustStudioView />
        </div>

        <div className={activeTab === "developer" ? "animate-fade-up" : "hidden"}>
          <ConsoleView embedded />
        </div>

        <div className={activeTab === "metrics" ? "animate-fade-up" : "hidden"}>
          <div className="mb-3 flex items-center gap-2">
            <span className="text-[9.5px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-silver-100 border border-silver-300 text-silver-700">
              Recorded
            </span>
            <span className="text-[11px] text-silver-500">
              Evaluation snapshot metrics from live agent runs and deterministic guardrail checks.
            </span>
          </div>
          <div className="-mx-5 md:-mx-7">
            <EvalsView />
          </div>
        </div>
      </div>
    </div>
  );
};
