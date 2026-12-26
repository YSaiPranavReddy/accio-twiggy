import React, { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Check,
  Cpu,
  Lock,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api, setStoredToken } from "../api";
import { ALL_ALLERGENS, ALL_CITIES, ALL_DIETS, type User } from "../types";

interface Props {
  onAuthenticated: (user: User) => void;
}

export const AuthView: React.FC<Props> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<"demo" | "login" | "signup">("demo");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("Priya Sharma");
  const [address, setAddress] = useState("Indiranagar 100ft Road");
  const [city, setCity] = useState<string>("Bengaluru");
  const [diet, setDiet] = useState<string>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState<number>(500);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "demo") {
        const res = await api.createEvalToken({ diet, allergens, city, budget });
        setStoredToken(res.token);
        const prof = await api.getProfile();
        onAuthenticated(prof.user);
      } else if (mode === "login") {
        const res = await api.login({ email, password });
        setStoredToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await api.signup({ email, password, name, address, city, diet, allergens, budget });
        setStoredToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err: any) {
      setError(err.message || "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const openEvals = () => {
    window.history.pushState({}, "", "/evals");
    window.dispatchEvent(new PopStateEvent("popstate"));
  };

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden auth-forest-bg text-silver-100 flex flex-col relative overflow-x-hidden">
      {/* Subtle architectural hairline grid accent */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.035]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #e0c896 1px, transparent 1px), linear-gradient(to bottom, #e0c896 1px, transparent 1px)",
          backgroundSize: "72px 72px",
        }}
      />

      {/* Minimal Luxury Top Bar */}
      <header className="relative z-10 w-full max-w-7xl mx-auto px-6 md:px-10 pt-4 pb-2 shrink-0 flex items-center justify-between">
        {/* Signature Brand Crest */}
        <div className="flex items-center gap-3.5 group">
          <div className="relative w-11 h-11 rounded-xl p-[1px] bg-gradient-to-br from-gold-300 via-gold-500/70 to-gold-300/30 shadow-[0_0_24px_-6px_rgba(193,155,83,0.45)]">
            <div className="w-full h-full rounded-[11px] bg-gradient-to-br from-forest-900 to-forest-950 flex items-center justify-center">
              <svg
                viewBox="0 0 32 32"
                fill="none"
                className="w-6 h-6"
                aria-hidden="true"
              >
                {/* Delicate fine-dining cloche dome + champagne sparkle */}
                <path
                  d="M7 22h18M9 19a7 7 0 0 1 14 0"
                  stroke="#e0c896"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <circle cx="16" cy="10" r="1.4" fill="#d2b372" />
                <path
                  d="M16 4.5v2M11 7.2l1.2 1.2M21 7.2l-1.2 1.2"
                  stroke="#e0c896"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  opacity="0.75"
                />
              </svg>
            </div>
          </div>

          <div className="flex flex-col">
            <div className="flex items-baseline gap-1.5 leading-none">
              <span className="font-serif text-[25px] font-semibold tracking-[0.02em] text-[#f6f5f0]">
                Twiggy
              </span>
              <span className="font-serif text-[25px] italic font-medium text-gold-300">
                Genie
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span className="w-4 h-[1px] bg-gold-400/60" />
              <span className="text-[9px] font-medium tracking-[0.26em] uppercase text-silver-300/85">
                AI Dining Concierge
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={openEvals}
          className="group inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-silver-300/25 bg-forest-900/50 hover:border-gold-400/60 hover:bg-forest-800/70 backdrop-blur-sm text-[11px] font-medium tracking-wide text-silver-200 hover:text-gold-200 transition"
        >
          <BarChart3 className="w-3.5 h-3.5 text-gold-400" />
          <span>Evaluation Report</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-silver-400 group-hover:text-gold-300 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
        </button>
      </header>

      {/* Main Split Editorial Showcase */}
      <main className="relative z-10 flex-1 min-h-0 w-full max-w-7xl mx-auto px-6 md:px-10 py-3 lg:py-4 grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left: Editorial Copy (5 cols, spacious & minimal) */}
        <section className="lg:col-span-5 space-y-6 animate-fade-up">
          <div className="space-y-3.5">
            <div className="inline-flex items-center gap-2.5 text-[10px] font-medium tracking-[0.22em] uppercase text-gold-300">
              <span className="w-6 h-[1px] bg-gold-400/70" />
              Curated Across 6 Indian Cities
            </div>

            <h1 className="font-serif text-4xl sm:text-5xl xl:text-[58px] font-medium leading-[1.03] tracking-[-0.01em] text-[#f5f4f0]">
              Dine <span className="italic text-gold-300 font-normal">safely</span>,<br />
              ordered effortlessly.
            </h1>
          </div>

          <div className="h-[1px] w-full gold-hairline" />

          {/* Signature Pillars (headings only — clean & uncluttered) */}
          <div className="space-y-3">
            {[
              { icon: ShieldCheck, title: "Strict Code-Enforced Guardrails" },
              { icon: Sparkles, title: "Explainable Recommendations" },
              { icon: Cpu, title: "Remote MCP & Real-Time Tracking" },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex items-center gap-3 group">
                  <div className="w-8 h-8 rounded-full border border-gold-400/35 bg-forest-900/70 flex items-center justify-center shrink-0 group-hover:border-gold-400/70 transition">
                    <Icon className="w-3.5 h-3.5 text-gold-300" />
                  </div>
                  <p className="text-[13px] font-medium text-silver-100 tracking-wide">{item.title}</p>
                </div>
              );
            })}
          </div>

          {/* Irony Silver Metrics Strip */}
          <div className="pt-4 grid grid-cols-4 gap-3 border-t border-silver-300/15">
            {[
              { v: "120", l: "Kitchens" },
              { v: "3,000", l: "Dishes" },
              { v: "8", l: "MCP Tools" },
              { v: "75/75", l: "Tests Pass" },
            ].map((m) => (
              <div key={m.l}>
                <p className="font-serif text-xl sm:text-2xl font-semibold text-gold-200 tabular-nums leading-none">
                  {m.v}
                </p>
                <p className="text-[9px] tracking-[0.14em] uppercase text-silver-400 mt-1">{m.l}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Right: Wider Elevated Ivory & Champagne-Gold Concierge Card (7 cols) */}
        <section className="lg:col-span-7 animate-fade-up" style={{ animationDelay: "80ms" }}>
          <div className="relative rounded-3xl p-[1.5px] bg-gradient-to-br from-gold-300 via-gold-500/80 to-gold-300/70 shadow-[0_24px_60px_-16px_rgba(7,22,16,0.65),0_0_32px_-8px_rgba(193,155,83,0.28)]">
            <div className="rounded-[22px] bg-gradient-to-b from-[#fdfcf9] to-[#f8f6f0] border border-gold-200/80 text-silver-900 p-6 sm:p-7">
              {/* Segmented Mode Tabs */}
              <div className="flex border-b border-gold-200/70 mb-4 gap-6">
                {[
                  { id: "demo", label: "Quick Demo" },
                  { id: "login", label: "Sign In" },
                  { id: "signup", label: "Create Account" },
                ].map((tab) => {
                  const active = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setMode(tab.id as any);
                        setError(null);
                      }}
                      className={`relative pb-2.5 text-[11px] font-bold tracking-[0.09em] uppercase transition ${
                        active ? "text-forest-900" : "text-silver-400 hover:text-forest-700"
                      }`}
                    >
                      {tab.label}
                      {active && (
                        <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-gradient-to-r from-gold-600 via-gold-400 to-forest-800 rounded-full" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Card Title */}
              <div className="mb-4">
                <h2 className="font-serif text-[30px] font-semibold text-forest-900 leading-tight">
                  {mode === "demo" ? (
                    <>
                      Personalise your <span className="italic text-gold-600 font-medium">table</span>
                    </>
                  ) : mode === "login" ? (
                    <>
                      Welcome <span className="italic text-gold-600 font-medium">back</span>
                    </>
                  ) : (
                    <>
                      Begin your <span className="italic text-gold-600 font-medium">profile</span>
                    </>
                  )}
                </h2>
                <p className="text-[11.5px] text-silver-600 mt-1 leading-relaxed">
                  {mode === "demo"
                    ? "Set your dietary boundaries to launch an isolated session with a live MCP bearer token."
                    : mode === "login"
                      ? "Access your saved conversation, live cart, and order history."
                      : "Your preferences become server-enforced safety rules on every order."}
                </p>
                <div className="mt-2.5 h-[1px] w-20 bg-gradient-to-r from-gold-500 to-transparent" />
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                {mode !== "demo" && (
                  <>
                    {mode === "signup" && (
                      <div className="grid sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                            Full Name
                          </label>
                          <input
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            required
                            className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200/90 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 outline-none text-sm text-forest-950 font-medium shadow-[inset_0_1px_2px_rgba(7,22,16,0.04)] transition"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                            Delivery Address
                          </label>
                          <input
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            required
                            className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200/90 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 outline-none text-sm text-forest-950 font-medium shadow-[inset_0_1px_2px_rgba(7,22,16,0.04)] transition"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                          Email Address
                        </label>
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                          placeholder="you@example.com"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200/90 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 outline-none text-sm text-forest-950 font-medium placeholder:text-silver-400 placeholder:font-normal shadow-[inset_0_1px_2px_rgba(7,22,16,0.04)] transition"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                          Password
                        </label>
                        <input
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          required
                          minLength={mode === "signup" ? 8 : 6}
                          placeholder={mode === "signup" ? "At least 8 characters" : "Enter your password"}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200/90 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 outline-none text-sm text-forest-950 font-medium placeholder:text-silver-400 placeholder:font-normal shadow-[inset_0_1px_2px_rgba(7,22,16,0.04)] transition"
                        />
                      </div>
                    </div>
                  </>
                )}

                {mode !== "login" && (
                  <>
                    <div className="grid sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                          City
                        </label>
                        <select
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-silver-200/90 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 outline-none text-sm text-forest-950 font-medium cursor-pointer shadow-[inset_0_1px_2px_rgba(7,22,16,0.04)] transition"
                        >
                          {ALL_CITIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                          Dietary Style
                        </label>
                        <select
                          value={diet}
                          onChange={(e) => setDiet(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-silver-200/90 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 outline-none text-sm text-forest-950 font-medium cursor-pointer shadow-[inset_0_1px_2px_rgba(7,22,16,0.04)] transition"
                        >
                          {ALL_DIETS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                          Soft Budget (₹)
                        </label>
                        <input
                          type="number"
                          min={50}
                          max={10000}
                          value={budget}
                          onChange={(e) => setBudget(Number(e.target.value))}
                          className="w-full px-3 py-2.5 rounded-xl border border-silver-200/90 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 outline-none text-sm tabular-nums text-forest-950 font-medium shadow-[inset_0_1px_2px_rgba(7,22,16,0.04)] transition"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-2">
                        <Lock className="w-3 h-3 text-gold-600" />
                        Excluded Allergens
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {ALL_ALLERGENS.map((a) => {
                          const active = allergens.includes(a);
                          return (
                            <button
                              key={a}
                              type="button"
                              onClick={() => toggleAllergen(a)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                                active
                                  ? "bg-forest-900 border-gold-400 text-gold-200 shadow-sm ring-1 ring-gold-300/40"
                                  : "bg-white border-silver-200 text-silver-700 hover:border-gold-400 hover:bg-gold-50/70 hover:text-forest-900"
                              }`}
                            >
                              {active && <Check className="w-3 h-3 text-gold-300" />}
                              <span className="capitalize">{a.replace("_", " ")}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                {error && (
                  <div className="text-xs font-medium text-[#7b2626] bg-[#faf0f0] border border-[#e3c3c3] rounded-xl px-3.5 py-2.5">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="group w-full mt-1 py-3 rounded-xl bg-gradient-to-r from-forest-950 via-forest-900 to-forest-800 hover:from-forest-900 hover:to-forest-700 border border-gold-500/45 hover:border-gold-400/80 disabled:opacity-60 text-gold-100 font-semibold text-xs tracking-[0.14em] uppercase shadow-glow inline-flex items-center justify-center gap-2.5 transition active:scale-[0.99]"
                >
                  <span>
                    {loading
                      ? "Preparing session..."
                      : mode === "demo"
                        ? "Enter Twiggy Genie"
                        : mode === "login"
                          ? "Sign In"
                          : "Create Profile & Enter"}
                  </span>
                  {!loading && (
                    <ArrowRight className="w-4 h-4 text-gold-300 transition-transform group-hover:translate-x-0.5" />
                  )}
                </button>

                {mode === "demo" && (
                  <p className="text-[11px] text-center text-silver-500 pt-1">
                    Provisions an isolated profile via{" "}
                    <code className="font-mono text-[10px] bg-silver-100 border border-silver-200 px-1.5 py-0.5 rounded text-forest-800">
                      POST /api/eval/token
                    </code>
                  </p>
                )}
              </form>
            </div>
          </div>
        </section>
      </main>

      {/* Subtle Footer */}
      <footer className="relative z-10 shrink-0 w-full max-w-7xl mx-auto px-6 md:px-10 py-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-silver-400/80 border-t border-silver-300/10">
        <span>Bengaluru · Mumbai · Delhi · Hyderabad · Pune · Chennai</span>
        <span className="font-mono text-[10px] tracking-wider text-gold-300/75">
          MCP /mcp · GUARDRAILS IN CODE
        </span>
      </footer>
    </div>
  );
};
