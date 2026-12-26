import React, { useState } from "react";
import { Check, CheckCircle2, ChevronDown, ChevronUp, Clock, Flame, Plus, RefreshCw, Sparkles, Star } from "lucide-react";
import type { RecommendationCard } from "../types";

interface Props {
  cards: RecommendationCard[];
  onAddToCart: (card: RecommendationCard) => Promise<void>;
  onShowAlternatives: (card: RecommendationCard) => void;
}

const MAX_WEIGHTS: Record<string, number> = {
  dish_rating: 35,
  restaurant_rating: 20,
  speed: 15,
  value: 10,
  spice_match: 10,
  past_orders: 10,
};

export const RecommendationCards: React.FC<Props> = ({ cards, onAddToCart, onShowAlternatives }) => {
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [expandedScore, setExpandedScore] = useState<string | null>(null);

  if (!cards.length) return null;

  const handleAdd = async (card: RecommendationCard) => {
    setAddingId(card.dish_id);
    try {
      await onAddToCart(card);
      setAddedId(card.dish_id);
      setTimeout(() => setAddedId(null), 2000);
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="mt-3 space-y-2.5 animate-fade-up">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[10px] font-bold text-brand-700 bg-brand-50 border border-brand-200/70 px-2.5 py-1 rounded-full uppercase tracking-wider">
          <Sparkles className="w-3 h-3" /> Explainable Picks · Safety-Filtered First
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => {
          const isTop = card.rank === 1;
          const isOpen = expandedScore === card.dish_id;
          return (
            <div
              key={card.dish_id}
              className={`group relative rounded-2xl border bg-white p-4 shadow-soft flex flex-col justify-between gap-3 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-card ${
                isTop ? "border-brand-300 ring-2 ring-brand-100/80" : "border-stone-200/90"
              }`}
            >
              <div className="space-y-2.5">
                {/* Rank & Dish Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-3 h-3 rounded-[3px] border-[1.5px] flex items-center justify-center shrink-0 ${
                          card.veg_type === "veg"
                            ? "border-emerald-600"
                            : card.veg_type === "egg"
                              ? "border-amber-500"
                              : "border-red-600"
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            card.veg_type === "veg"
                              ? "bg-emerald-600"
                              : card.veg_type === "egg"
                                ? "bg-amber-500"
                                : "bg-red-600"
                          }`}
                        />
                      </span>
                      <p className="font-bold text-[13px] text-ink-900 truncate">{card.dish_name}</p>
                    </div>
                    <p className="text-[11px] text-ink-500 truncate mt-0.5">
                      {card.restaurant_name} · {card.cuisine}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full tabular-nums ${
                      isTop
                        ? "bg-gradient-to-r from-brand-500 to-orange-500 text-white shadow-sm"
                        : "bg-stone-100 text-ink-700"
                    }`}
                  >
                    #{card.rank} · {card.score}
                  </span>
                </div>

                {/* Price / rating / ETA / spice */}
                <div className="flex items-center flex-wrap gap-2 text-xs font-semibold text-ink-800 bg-stone-50/80 border border-stone-100 rounded-xl px-2.5 py-1.5 tabular-nums">
                  <span className="font-extrabold text-ink-900">
                    ₹{card.unit_price}
                    {card.quantity > 1 && (
                      <span className="text-[10px] font-semibold text-ink-500"> ×{card.quantity}</span>
                    )}
                  </span>
                  <span className="text-stone-300">·</span>
                  <span className="inline-flex items-center gap-0.5 text-amber-600">
                    <Star className="w-3 h-3 fill-amber-500 text-amber-500" /> {card.dish_rating}
                  </span>
                  <span className="text-stone-300">·</span>
                  <span className="inline-flex items-center gap-0.5 text-ink-600">
                    <Clock className="w-3 h-3 text-ink-400" /> {card.eta_minutes}m
                  </span>
                  {card.spice_level >= 4 && (
                    <>
                      <span className="text-stone-300">·</span>
                      <span className="inline-flex items-center gap-0.5 text-red-600 text-[11px]">
                        <Flame className="w-3 h-3 fill-red-500 text-red-500" /> {card.spice_level}/5
                      </span>
                    </>
                  )}
                </div>

                {/* Real backend checkmarks */}
                <div className="space-y-1">
                  {card.checks.slice(0, 5).map((chk, idx) => (
                    <div key={idx} className="flex items-center gap-1.5 text-[11px] text-emerald-800">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span className="truncate font-medium">{chk.label}</span>
                    </div>
                  ))}
                </div>

                {/* Why Genie picked this */}
                <div className="bg-gradient-to-br from-brand-50/80 to-amber-50/50 border border-brand-100 rounded-xl p-2.5 text-[11px] text-ink-700 leading-snug">
                  <span className="font-bold text-brand-700 block mb-0.5 text-[10px] uppercase tracking-wide">
                    Why Genie picked this
                  </span>
                  {card.why_picked}
                </div>

                {/* Score Breakdown */}
                <button
                  type="button"
                  onClick={() => setExpandedScore(isOpen ? null : card.dish_id)}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-500 hover:text-brand-600 transition"
                >
                  Ranking breakdown ({card.score}/100)
                  {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
                {isOpen && (
                  <div className="bg-stone-50 rounded-xl p-2.5 space-y-1.5 border border-stone-200/70">
                    {Object.entries(card.score_breakdown).map(([k, v]) => {
                      const max = MAX_WEIGHTS[k] || 20;
                      const pct = Math.min(100, Math.round((v / max) * 100));
                      return (
                        <div key={k} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[10px] text-ink-600">
                            <span className="capitalize font-medium">{k.replace("_", " ")}</span>
                            <span className="font-mono font-semibold tabular-nums">
                              {v}/{max}
                            </span>
                          </div>
                          <div className="h-1.5 bg-stone-200/70 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-brand-400 to-brand-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex gap-1.5 pt-2 border-t border-stone-100">
                <button
                  type="button"
                  onClick={() => handleAdd(card)}
                  disabled={addingId === card.dish_id}
                  className={`flex-1 inline-flex items-center justify-center gap-1 py-2 px-3 rounded-xl text-[11px] font-bold transition active:scale-[0.98] ${
                    addedId === card.dish_id
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "bg-brand-500 hover:bg-brand-600 text-white shadow-sm disabled:opacity-60"
                  }`}
                >
                  {addedId === card.dish_id ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Added
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      {addingId === card.dish_id ? "Adding..." : "Add to cart"}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onShowAlternatives(card)}
                  className="inline-flex items-center justify-center px-2.5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-ink-700 text-[11px] font-semibold transition"
                  title="Show safe alternatives"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
