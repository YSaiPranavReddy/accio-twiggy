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
    <div className="min-h-screen auth-forest-bg text-silver-100 flex flex-col relative overflow-x-hidden">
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
      <header className="relative z-10 w-full max-w-6xl mx-auto px-6 md:px-10 pt-7 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg border border-gold-400/50 bg-forest-900/80 flex items-center justify-center shadow-glow">
            <span className="font-serif text-lg font-semibold tracking-wider text-gold-300">TG</span>
          </div>
          <div>
            <p className="font-sans text-[12px] font-semibold tracking-[0.26em] uppercase text-silver-100 leading-none">
              Twiggy Genie
            </p>
            <p className="text-[10px] tracking-[0.14em] uppercase text-silver-400 mt-1">
              AI Dining Concierge
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openEvals}
          className="group inline-flex items-center gap-2 px-4 py-2 rounded-full border border-silver-300/25 bg-forest-900/50 hover:border-gold-400/60 hover:bg-forest-800/70 backdrop-blur-sm text-[11px] font-medium tracking-wide text-silver-200 hover:text-gold-200 transition"
        >
          <BarChart3 className="w-3.5 h-3.5 text-gold-400" />
          <span>Evaluation Report</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-silver-400 group-hover:text-gold-300 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
        </button>
      </header>

      {/* Main Split Editorial Showcase */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-6 md:px-10 py-8 md:py-12 grid lg:grid-cols-12 gap-10 lg:gap-14 items-center">
        {/* Left: Editorial Copy */}
        <section className="lg:col-span-6 space-y-8 animate-fade-up">
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2.5 text-[11px] font-medium tracking-[0.22em] uppercase text-gold-300">
              <span className="w-6 h-[1px] bg-gold-400/70" />
              Curated Across 6 Indian Cities
            </div>

            <h1 className="font-serif text-5xl sm:text-6xl xl:text-[66px] font-medium leading-[1.03] tracking-[-0.01em] text-[#f5f4f0]">
              Dine <span className="italic text-gold-300 font-normal">safely</span>,<br />
              ordered effortlessly.
            </h1>

            <p className="text-[15px] leading-relaxed text-silver-300/90 max-w-lg font-normal">
              An intelligent ordering concierge fluent in English, Hinglish, and voice. Every dietary rule, allergen
              boundary, spending cap, and order confirmation is enforced in backend code — never left to chance.
            </p>
          </div>

          <div className="h-[1px] w-full gold-hairline" />

          {/* Signature Pillars */}
          <div className="space-y-4">
            {[
              {
                icon: ShieldCheck,
                title: "Strict Code-Enforced Guardrails",
                desc: "Allergens, diets, city bounds, and ₹2,000+ double confirmations locked server-side.",
              },
              {
                icon: Sparkles,
                title: "Explainable Recommendations",
                desc: "Every dish shows why it qualifies — price delta, ETA, spice match, and safety proof.",
              },
              {
                icon: Cpu,
                title: "Remote MCP & Real-Time Tracking",
                desc: "Streamable HTTP `/mcp` compatible with Claude Desktop, Cursor, and Inspector.",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex items-start gap-4 group">
                  <div className="w-9 h-9 rounded-full border border-gold-400/35 bg-forest-900/70 flex items-center justify-center shrink-0 mt-0.5 group-hover:border-gold-400/70 transition">
                    <Icon className="w-4 h-4 text-gold-300" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-silver-100 tracking-wide">{item.title}</p>
                    <p className="text-xs text-silver-400 leading-relaxed mt-0.5">{item.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Irony Silver Metrics Strip */}
          <div className="pt-4 grid grid-cols-4 gap-4 border-t border-silver-300/15">
            {[
              { v: "120", l: "Kitchens" },
              { v: "3,000", l: "Dishes" },
              { v: "8", l: "MCP Tools" },
              { v: "75/75", l: "Tests Pass" },
            ].map((m) => (
              <div key={m.l}>
                <p className="font-serif text-2xl sm:text-[26px] font-semibold text-gold-200 tabular-nums leading-none">
                  {m.v}
                </p>
                <p className="text-[10px] tracking-[0.14em] uppercase text-silver-400 mt-1.5">{m.l}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Right: Elevated Ivory & Irony Silver Concierge Card */}
        <section className="lg:col-span-6 animate-fade-up" style={{ animationDelay: "80ms" }}>
          <div className="relative rounded-3xl p-[1px] bg-gradient-to-br from-gold-300/60 via-silver-300/35 to-forest-600/40 shadow-card">
            <div className="rounded-[23px] bg-[#fafaf8] text-silver-900 p-7 sm:p-9">
              {/* Segmented Mode Tabs */}
              <div className="flex border-b border-silver-200 mb-6 gap-6">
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
                      className={`relative pb-3 text-[12px] font-semibold tracking-[0.06em] uppercase transition ${
                        active ? "text-forest-900" : "text-silver-400 hover:text-silver-700"
                      }`}
                    >
                      {tab.label}
                      {active && (
                        <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-gradient-to-r from-forest-800 to-gold-500 rounded-full" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Card Title */}
              <div className="mb-6">
                <h2 className="font-serif text-[32px] font-semibold text-forest-950 leading-tight">
                  {mode === "demo"
                    ? "Personalise your table"
                    : mode === "login"
                      ? "Welcome back"
                      : "Begin your profile"}
                </h2>
                <p className="text-xs text-silver-500 mt-1 leading-relaxed">
                  {mode === "demo"
                    ? "Set your dietary boundaries to launch an isolated session with a live MCP bearer token."
                    : mode === "login"
                      ? "Access your saved conversation, live cart, and order history."
                      : "Your preferences become server-enforced safety rules on every order."}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode !== "demo" && (
                  <>
                    {mode === "signup" && (
                      <div className="grid sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-1.5">
                            Full Name
                          </label>
                          <input
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            required
                            className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-200/60 outline-none text-sm text-silver-900 transition"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-1.5">
                            Delivery Address
                          </label>
                          <input
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            required
                            className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-200/60 outline-none text-sm text-silver-900 transition"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-1.5">
                          Email Address
                        </label>
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                          placeholder="you@example.com"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-200/60 outline-none text-sm text-silver-900 placeholder:text-silver-400 transition"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-1.5">
                          Password {mode === "signup" && <span className="normal-case font-normal text-silver-400">(8+ chars)</span>}
                        </label>
                        <input
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          required
                          minLength={mode === "signup" ? 8 : 6}
                          placeholder="••••••••"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-200/60 outline-none text-sm text-silver-900 placeholder:text-silver-400 transition"
                        />
                      </div>
                    </div>
                  </>
                )}

                {mode !== "login" && (
                  <>
                    <div className="grid sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-1.5">
                          City
                        </label>
                        <select
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-silver-200 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-200/60 outline-none text-sm text-silver-900 transition"
                        >
                          {ALL_CITIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-1.5">
                          Dietary Style
                        </label>
                        <select
                          value={diet}
                          onChange={(e) => setDiet(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-silver-200 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-200/60 outline-none text-sm text-silver-900 transition"
                        >
                          {ALL_DIETS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-1.5">
                          Soft Budget (₹)
                        </label>
                        <input
                          type="number"
                          min={50}
                          max={10000}
                          value={budget}
                          onChange={(e) => setBudget(Number(e.target.value))}
                          className="w-full px-3 py-2.5 rounded-xl border border-silver-200 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-200/60 outline-none text-sm tabular-nums text-silver-900 transition"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.14em] uppercase text-silver-600 mb-2">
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
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                                active
                                  ? "bg-forest-900 border-gold-500/60 text-gold-200 shadow-sm"
                                  : "bg-silver-50 border-silver-200 text-silver-600 hover:border-silver-400 hover:bg-white"
                              }`}
                            >
                              {active && <Check className="w-3 h-3 text-gold-400" />}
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
                  className="group w-full mt-2 py-3.5 rounded-xl bg-gradient-to-r from-forest-950 via-forest-900 to-forest-800 hover:from-forest-900 hover:to-forest-700 border border-gold-500/45 hover:border-gold-400/80 disabled:opacity-60 text-gold-100 font-semibold text-xs tracking-[0.14em] uppercase shadow-glow inline-flex items-center justify-center gap-2.5 transition active:scale-[0.99]"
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
      <footer className="relative z-10 w-full max-w-6xl mx-auto px-6 md:px-10 py-5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-silver-400/80 border-t border-silver-300/10">
        <span>Bengaluru · Mumbai · Delhi · Hyderabad · Pune · Chennai</span>
        <span className="font-mono text-[10px] tracking-wider text-gold-300/75">
          MCP /mcp · GUARDRAILS IN CODE
        </span>
      </footer>
    </div>
  );
};
