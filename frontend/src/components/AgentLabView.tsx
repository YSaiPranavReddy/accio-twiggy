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

export const AgentLabView: React.FC<{
  isAuthenticated?: boolean;
  onQuickDemo?: () => Promise<void> | void;
}> = ({ isAuthenticated = true, onQuickDemo }) => {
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
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: "trust", label: "Trust Studio", subtitle: "Interactive testing", icon: ShieldCheck },
    { id: "developer", label: "Developer Console", subtitle: "MCP & security", icon: Terminal },
    { id: "metrics", label: "Eval Metrics", subtitle: "Benchmarks", icon: BarChart3 },
  ];

  const activeIdx = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeTab),
  );

  return (
    <div className="h-full overflow-y-auto scrollbar-thin bg-[#f6f5f0]">
      <div className="max-w-6xl mx-auto px-5 md:px-7 py-5 md:py-6 space-y-6">
        {/* Heading on left + wide sliding 3-tab bar on right */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="shrink-0">
            <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-gold-700 flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 text-gold-600" /> Verification &amp; Telemetry
            </p>
            <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight mt-0.5">
              Agent{" "}
              <span className="relative inline-block italic text-gold-600 font-medium pb-0.5">
                Lab
                <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gradient-to-r from-forest-900 via-forest-700 to-silver-400/80 rounded-full" />
              </span>
            </h2>
          </div>

          <div className="w-full lg:w-auto lg:flex-1 max-w-3xl ml-auto">
            <div
              role="tablist"
              aria-label="Agent Lab sections"
              className="relative grid grid-cols-3 bg-white border border-gold-300/80 p-1.5 rounded-2xl shadow-soft"
            >
              {/* Animated sliding pill */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1.5 bottom-1.5 left-1.5 w-[calc((100%-12px)/3)] rounded-xl bg-forest-900 border border-gold-400/60 shadow-soft transition-transform duration-300 ease-out"
                style={{ transform: `translateX(${activeIdx * 100}%)` }}
              />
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
                    className={`relative z-10 inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl transition-colors duration-300 ${
                      active ? "text-gold-200" : "text-silver-600 hover:text-forest-950"
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 transition-colors duration-300 ${active ? "text-gold-300" : "text-silver-400"}`} />
                    <span className="text-left">
                      <span className="block text-xs font-bold leading-none">{t.label}</span>
                      <span
                        className={`hidden sm:block text-[10px] mt-1 leading-none transition-colors duration-300 ${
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
        </div>

        {/* Preserve state across tab switches via CSS hidden */}
        <div className={activeTab === "trust" ? "pt-2 animate-fade-up" : "hidden"}>
          <TrustStudioView isAuthenticated={isAuthenticated} onQuickDemo={onQuickDemo} />
        </div>

        <div className={activeTab === "developer" ? "animate-fade-up" : "hidden"}>
          <ConsoleView embedded />
        </div>

        <div className={activeTab === "metrics" ? "animate-fade-up" : "hidden"}>
          <div className="-mx-5 md:-mx-7">
            <EvalsView />
          </div>
        </div>
      </div>
    </div>
  );
};
