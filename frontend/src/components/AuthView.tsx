import React, { useState } from "react";
import { ArrowRight, BarChart3, Lock, ShieldCheck, Sparkles, UtensilsCrossed, Zap } from "lucide-react";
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
    <div className="min-h-screen flex items-center justify-center p-4 md:p-6">
      <div className="w-full max-w-5xl grid md:grid-cols-12 bg-white rounded-[28px] shadow-card border border-stone-200/70 overflow-hidden animate-fade-up">
        {/* Left Brand Showcase */}
        <div className="md:col-span-5 relative bg-gradient-to-br from-[#ff5a1f] via-[#ec460f] to-[#b82d07] text-white p-8 md:p-10 flex flex-col justify-between overflow-hidden">
          <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full bg-orange-300/20 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-20 -left-16 w-56 h-56 rounded-full bg-amber-300/20 blur-3xl pointer-events-none" />

          <div className="relative z-10">
            <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur-md border border-white/20 px-3 py-1 rounded-full text-[11px] font-semibold tracking-wide mb-7">
              <Sparkles className="w-3.5 h-3.5 text-amber-200" /> AI Food Ordering · Guardrail-Verified
            </div>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-white text-brand-500 flex items-center justify-center shadow-lg">
                <UtensilsCrossed className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-3xl font-extrabold tracking-tight leading-none">Twiggy Genie</h1>
                <p className="text-[11px] text-orange-100/90 font-medium mt-1">Safe, fast, explainable ordering</p>
              </div>
            </div>

            <p className="text-orange-50/95 text-sm leading-relaxed mt-4">
              Order naturally across 6 Indian cities — in English, Hinglish, or voice. Every diet, allergen, budget, and
              confirmation rule is enforced in backend code, never left to prompt luck.
            </p>

            {/* Quick metrics strip */}
            <div className="grid grid-cols-3 gap-2 mt-7">
              {[
                { val: "120", label: "Restaurants" },
                { val: "3,000", label: "Dishes" },
                { val: "8", label: "MCP Tools" },
              ].map((s) => (
                <div key={s.label} className="rounded-xl bg-white/12 backdrop-blur-sm border border-white/15 p-2.5 text-center">
                  <p className="text-lg font-extrabold tabular-nums leading-none">{s.val}</p>
                  <p className="text-[10px] text-orange-100/85 mt-1 font-medium">{s.label}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="relative z-10 space-y-2.5 mt-8 text-xs">
            <div className="flex items-start gap-2.5 bg-white/10 backdrop-blur-sm border border-white/15 rounded-xl p-3">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-200" />
              <div>
                <p className="font-bold">Zero Allergen &amp; Diet Leaks</p>
                <p className="text-orange-100/80 text-[11px]">39/39 live eval safety pass · 0 violations.</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 bg-white/10 backdrop-blur-sm border border-white/15 rounded-xl p-3">
              <Zap className="w-4 h-4 shrink-0 mt-0.5 text-amber-200" />
              <div>
                <p className="font-bold">Remote Streamable HTTP MCP</p>
                <p className="text-orange-100/80 text-[11px]">Works with Claude Desktop, Cursor &amp; Inspector.</p>
              </div>
            </div>

            <button
              type="button"
              onClick={openEvals}
              className="w-full mt-2 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-black/15 hover:bg-black/25 border border-white/20 text-[11px] font-semibold transition"
            >
              <BarChart3 className="w-3.5 h-3.5" /> View Public Evaluation Dashboard (/evals)
            </button>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="md:col-span-7 p-7 md:p-10 flex flex-col justify-center">
          <div className="flex gap-1 bg-stone-100 p-1 rounded-2xl mb-6 border border-stone-200/70">
            {[
              { id: "demo", label: "Quick Demo" },
              { id: "login", label: "Log In" },
              { id: "signup", label: "Sign Up" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id as any);
                  setError(null);
                }}
                className={`flex-1 py-2.5 text-xs font-bold rounded-xl transition ${
                  mode === tab.id
                    ? "bg-white text-ink-900 shadow-soft"
                    : "text-ink-500 hover:text-ink-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="mb-5">
            <h2 className="text-xl font-extrabold text-ink-900">
              {mode === "demo"
                ? "Try Twiggy Genie instantly"
                : mode === "login"
                  ? "Welcome back"
                  : "Create your food profile"}
            </h2>
            <p className="text-xs text-ink-500 mt-1">
              {mode === "demo"
                ? "Customize your dietary guardrails below to spin up an isolated sandbox profile."
                : mode === "login"
                  ? "Log in to resume your saved chat, cart, and order history."
                  : "Your diet & allergen settings are enforced strictly in backend code."}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode !== "demo" && (
              <>
                {mode === "signup" && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-ink-700 mb-1">Full Name</label>
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50/50 focus:bg-white focus:border-brand-500 focus:ring-4 focus:ring-brand-100 outline-none text-sm transition"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-ink-700 mb-1">Delivery Address</label>
                      <input
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50/50 focus:bg-white focus:border-brand-500 focus:ring-4 focus:ring-brand-100 outline-none text-sm transition"
                      />
                    </div>
                  </div>
                )}
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-ink-700 mb-1">Email</label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50/50 focus:bg-white focus:border-brand-500 focus:ring-4 focus:ring-brand-100 outline-none text-sm transition"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-ink-700 mb-1">
                      Password {mode === "signup" && <span className="text-ink-400 font-normal">(min 8 chars)</span>}
                    </label>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={mode === "signup" ? 8 : 6}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50/50 focus:bg-white focus:border-brand-500 focus:ring-4 focus:ring-brand-100 outline-none text-sm transition"
                    />
                  </div>
                </div>
              </>
            )}

            {mode !== "login" && (
              <>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-ink-700 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 bg-stone-50/50 focus:bg-white focus:border-brand-500 outline-none text-sm transition"
                    >
                      {ALL_CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-ink-700 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 bg-stone-50/50 focus:bg-white focus:border-brand-500 outline-none text-sm transition"
                    >
                      {ALL_DIETS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-ink-700 mb-1">Default Budget (₹)</label>
                    <input
                      type="number"
                      min={50}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 bg-stone-50/50 focus:bg-white focus:border-brand-500 outline-none text-sm tabular-nums transition"
                    />
                  </div>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-[11px] font-bold text-ink-700 mb-2">
                    <Lock className="w-3 h-3 text-emerald-600" /> Blocked Allergens (enforced strictly in code)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ALL_ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                            active
                              ? "bg-red-50 border-red-300 text-red-700 shadow-sm"
                              : "bg-stone-50 border-stone-200 text-ink-600 hover:border-stone-300 hover:bg-white"
                          }`}
                        >
                          {active ? `✕ ${a.replace("_", " ")}` : a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-brand-500 to-brand-600 hover:from-brand-600 hover:to-brand-700 disabled:opacity-60 text-white font-bold text-sm shadow-glow inline-flex items-center justify-center gap-2 transition active:scale-[0.99]"
            >
              {loading
                ? "Please wait..."
                : mode === "demo"
                  ? "Launch Genie with This Profile"
                  : mode === "login"
                    ? "Log In"
                    : "Create Account & Start"}
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>

            {mode === "demo" && (
              <p className="text-[11px] text-center text-ink-400">
                Calls <code className="bg-stone-100 text-ink-600 px-1.5 py-0.5 rounded font-mono text-[10px]">POST /api/eval/token</code> — creates an isolated user with your guardrails &amp; MCP Bearer token.
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
