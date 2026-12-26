import React, { useState } from "react";
import { Check, Copy, KeyRound, Lock, LogOut, X } from "lucide-react";
import { api, getStoredToken } from "../api";
import { ALL_ALLERGENS, ALL_CITIES, ALL_DIETS, type User } from "../types";

interface Props {
  user: User;
  onClose: () => void;
  onSaved: (user: User) => void;
  onLogout: () => void;
}

export const ProfileModal: React.FC<Props> = ({ user, onClose, onSaved, onLogout }) => {
  const [name, setName] = useState(user.name);
  const [address, setAddress] = useState(user.address);
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState<string>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const token = getStoredToken() || "";

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateProfile({ name, address, city, diet: diet as any, allergens, budget });
      onSaved(res.user);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const copyToken = () => {
    navigator.clipboard.writeText(token);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 bg-forest-950/55 backdrop-blur-sm flex items-center justify-center p-4 z-50"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-3xl p-[1.5px] bg-gradient-to-br from-gold-300 via-gold-500/75 to-gold-300/60 shadow-card animate-fade-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rounded-[22px] bg-[#fdfcf9] overflow-hidden">
          {/* Header */}
          <div className="px-6 py-5 bg-gradient-to-r from-[#f8f5ec] to-[#fdfcf9] border-b border-gold-200/70 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold tracking-[0.2em] uppercase text-gold-700">
                Dining Profile &amp; Guardrails
              </p>
              <h2 className="font-serif text-2xl font-semibold text-forest-950 mt-0.5 leading-none">
                Your <span className="italic text-gold-600 font-medium">preferences</span>
              </h2>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-full border border-silver-200 hover:border-gold-400 bg-white text-silver-500 hover:text-forest-900 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSave} className="p-6 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                  Name
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm text-forest-950 font-medium outline-none transition"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                  City
                </label>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm text-forest-950 font-medium outline-none cursor-pointer transition"
                >
                  {ALL_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                Delivery Address
              </label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm text-forest-950 font-medium outline-none transition"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                  Dietary Style
                </label>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm text-forest-950 font-medium outline-none cursor-pointer transition"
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
                  Soft Default Budget (₹)
                </label>
                <input
                  type="number"
                  min={50}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm text-forest-950 font-medium tabular-nums outline-none transition"
                />
              </div>
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-2">
                <Lock className="w-3 h-3 text-gold-600" /> Blocked Allergens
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
                          ? "bg-forest-900 border-gold-400 text-gold-200 shadow-sm"
                          : "bg-white border-silver-200 text-silver-700 hover:border-gold-400 hover:bg-gold-50/70"
                      }`}
                    >
                      {active && <Check className="w-3 h-3 text-gold-300" />}
                      <span className="capitalize">{a.replace("_", " ")}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* MCP Bearer Token Vault */}
            <div className="rounded-2xl bg-forest-950 border border-gold-400/40 p-3.5 text-silver-100">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] font-bold tracking-[0.15em] uppercase text-gold-300 flex items-center gap-1.5">
                  <KeyRound className="w-3 h-3" /> Your MCP Bearer Token (/mcp)
                </span>
                <button
                  type="button"
                  onClick={copyToken}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-forest-800 hover:bg-forest-700 border border-gold-400/40 text-[10px] font-semibold text-gold-200 transition"
                >
                  {copied ? <Check className="w-3 h-3 text-gold-300" /> : <Copy className="w-3 h-3" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="font-mono text-[10px] text-silver-300/90 break-all leading-relaxed">{token}</p>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-silver-100">
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#8c2d2d] hover:bg-[#faf0f0] transition"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-forest-950 via-forest-900 to-forest-800 hover:from-forest-900 hover:to-forest-700 border border-gold-400/55 text-gold-200 text-xs font-bold tracking-[0.12em] uppercase shadow-glow transition"
              >
                {saving ? "Saving..." : "Save Profile"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
