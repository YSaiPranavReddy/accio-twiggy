import React, { useState } from "react";
import { ShieldCheck, Sparkles, UtensilsCrossed, Zap } from "lucide-react";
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

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#fff5ee] via-cream to-[#f7f1ea] flex items-center justify-center p-4">
      <div className="w-full max-w-5xl grid md:grid-cols-12 bg-white rounded-3xl shadow-xl shadow-orange-950/5 border border-orange-100 overflow-hidden">
        {/* Left hero */}
        <div className="md:col-span-5 bg-gradient-to-br from-brand-500 to-[#d93d0b] text-white p-8 md:p-10 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur px-3 py-1.5 rounded-full text-xs font-semibold mb-8">
              <Sparkles className="w-3.5 h-3.5" /> AI-Powered · Guardrail-Verified
            </div>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-11 h-11 rounded-2xl bg-white text-brand-500 flex items-center justify-center shadow-md">
                <UtensilsCrossed className="w-6 h-6" />
              </div>
              <h1 className="text-3xl font-extrabold tracking-tight">Twiggy Genie</h1>
            </div>
            <p className="text-orange-50/95 text-base leading-relaxed mt-3">
              Order food in natural language across 6 Indian cities — safely, every time. Every diet, allergen, budget,
              and confirmation check is enforced in backend code.
            </p>
          </div>

          <div className="space-y-3 mt-10 text-sm">
            <div className="flex items-start gap-2.5 bg-white/10 rounded-xl p-3">
              <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5 text-orange-100" />
              <div>
                <p className="font-semibold">Zero Allergen &amp; Diet Leaks</p>
                <p className="text-orange-100/80 text-xs">Strict server-side guardrails + injection-proof MCP tools.</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 bg-white/10 rounded-xl p-3">
              <Zap className="w-5 h-5 shrink-0 mt-0.5 text-orange-100" />
              <div>
                <p className="font-semibold">Live MCP + Streaming Tool Trace</p>
                <p className="text-orange-100/80 text-xs">120 restaurants, 3,000 dishes, real Streamable HTTP `/mcp`.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right form */}
        <div className="md:col-span-7 p-7 md:p-10">
          <div className="flex gap-1.5 bg-stone-100 p-1 rounded-xl mb-6">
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
                className={`flex-1 py-2 text-sm font-semibold rounded-lg transition ${
                  mode === tab.id ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode !== "demo" && (
              <>
                {mode === "signup" && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-ink-700 mb-1">Name</label>
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 outline-none text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-ink-700 mb-1">Address</label>
                      <input
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 outline-none text-sm"
                      />
                    </div>
                  </div>
                )}
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-ink-700 mb-1">Email</label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink-700 mb-1">Password</label>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={mode === "signup" ? 8 : 6}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 outline-none text-sm"
                    />
                  </div>
                </div>
              </>
            )}

            {mode !== "login" && (
              <>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-ink-700 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 bg-white focus:border-brand-500 outline-none text-sm"
                    >
                      {ALL_CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink-700 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 bg-white focus:border-brand-500 outline-none text-sm"
                    >
                      {ALL_DIETS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink-700 mb-1">Default Budget (₹)</label>
                    <input
                      type="number"
                      min={50}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 focus:border-brand-500 outline-none text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink-700 mb-1.5">
                    Allergens to block (strictly enforced in code)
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
                              ? "bg-red-50 border-red-300 text-red-700"
                              : "bg-stone-50 border-stone-200 text-ink-500 hover:border-stone-300"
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
              <div className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-bold text-sm shadow-md shadow-brand-500/20 transition"
            >
              {loading
                ? "Please wait..."
                : mode === "demo"
                  ? "Launch Genie with This Profile"
                  : mode === "login"
                    ? "Log In"
                    : "Create Account & Start"}
            </button>

            {mode === "demo" && (
              <p className="text-[11px] text-center text-ink-500">
                Calls <code className="bg-stone-100 px-1.5 py-0.5 rounded">POST /api/eval/token</code> to create an
                isolated test user with your dietary profile and MCP Bearer token.
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
