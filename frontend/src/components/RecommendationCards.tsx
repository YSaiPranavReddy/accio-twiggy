import React, { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Clock, Flame, Plus, RefreshCw, Sparkles, Star } from "lucide-react";
import type { RecommendationCard } from "../types";

interface Props {
  cards: RecommendationCard[];
  onAddToCart: (card: RecommendationCard) => Promise<void>;
  onShowAlternatives: (card: RecommendationCard) => void;
}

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
    <div className="mt-3 space-y-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-brand-700 uppercase tracking-wide">
        <Sparkles className="w-3.5 h-3.5" /> Explainable Recommendations (Safety-Filtered First)
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => {
          const isTop = card.rank === 1;
          const isOpen = expandedScore === card.dish_id;
          return (
            <div
              key={card.dish_id}
              className={`rounded-2xl border bg-white p-3.5 shadow-sm flex flex-col justify-between gap-2.5 transition hover:shadow-md ${
                isTop ? "border-brand-300 ring-1 ring-brand-100" : "border-stone-200"
              }`}
            >
              <div className="space-y-2">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {card.spice_level >= 4 && <Flame className="w-3.5 h-3.5 text-red-500 shrink-0" />}
                      <p className="font-bold text-sm text-ink-900 truncate">{card.dish_name}</p>
                    </div>
                    <p className="text-[11px] text-ink-500 truncate">{card.restaurant_name} · {card.cuisine}</p>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                      isTop ? "bg-brand-500 text-white" : "bg-stone-100 text-ink-700"
                    }`}
                  >
                    #{card.rank} · {card.score}
                  </span>
                </div>

                {/* Price / rating / ETA */}
                <div className="flex items-center gap-2.5 text-xs font-semibold text-ink-800">
                  <span>
                    ₹{card.unit_price}
                    {card.quantity > 1 ? ` × ${card.quantity}` : ""}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-amber-600">
                    <Star className="w-3 h-3 fill-amber-500 text-amber-500" /> {card.dish_rating}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-ink-500">
                    <Clock className="w-3 h-3" /> {card.eta_minutes} min
                  </span>
                </div>

                {/* Data-backed explanation checks */}
                <div className="space-y-1 pt-1">
                  {card.checks.slice(0, 5).map((chk, idx) => (
                    <div key={idx} className="flex items-center gap-1.5 text-[11px] text-emerald-800">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                      <span className="truncate">{chk.label}</span>
                    </div>
                  ))}
                </div>

                {/* Why picked */}
                <div className="bg-brand-50/60 border border-brand-100 rounded-xl p-2 text-[11px] text-ink-700">
                  <span className="font-bold text-brand-700 block mb-0.5">Why Genie picked this</span>
                  {card.why_picked}
                </div>

                {/* Toggleable deterministic ranking score breakdown */}
                <button
                  type="button"
                  onClick={() => setExpandedScore(isOpen ? null : card.dish_id)}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-500 hover:text-brand-600"
                >
                  Ranking score breakdown
                  {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
                {isOpen && (
                  <div className="bg-stone-50 rounded-lg p-2 space-y-1 border border-stone-100">
                    {Object.entries(card.score_breakdown).map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between text-[10px] text-ink-600">
                        <span className="capitalize">{k.replace("_", " ")}</span>
                        <span className="font-mono font-semibold">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex gap-1.5 pt-1 border-t border-stone-100">
                <button
                  type="button"
                  onClick={() => handleAdd(card)}
                  disabled={addingId === card.dish_id}
                  className={`flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-xl text-[11px] font-bold transition ${
                    addedId === card.dish_id
                      ? "bg-emerald-600 text-white"
                      : "bg-brand-500 hover:bg-brand-600 text-white disabled:opacity-60"
                  }`}
                >
                  {addedId === card.dish_id ? (
                    <>Added</>
                  ) : (
                    <>
                      <Plus className="w-3 h-3" />
                      {addingId === card.dish_id ? "Adding..." : "Add to cart"}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onShowAlternatives(card)}
                  className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-ink-700 text-[11px] font-semibold transition"
                  title="Show alternatives"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
