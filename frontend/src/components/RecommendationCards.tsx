import React, { useState } from "react";
import { Award, Check, CheckCircle2, ChevronDown, ChevronUp, Clock, Flame, Plus, RefreshCw, Star } from "lucide-react";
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
  const [showAllBreakdowns, setShowAllBreakdowns] = useState(false);

  if (!cards.length) return null;

  const cleanWhy = (text: string) =>
    text
      .replace(/\s*matching\s+(?:all\s+\d+\s+of\s+)?your\s+requirements\.?/gi, ".")
      .replace(/\.\./g, ".")
      .trim();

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
    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 animate-fade-up">
      {cards.map((card) => {
        const isTop = card.rank === 1;
        const isOpen = showAllBreakdowns;

        // Group dietary style + allergen checks on the SAME compact horizontal row!
        const inlineChecks = card.checks.filter((c) => c.kind === "diet" || c.kind === "allergen");
        const otherChecks = card.checks.filter((c) => c.kind !== "diet" && c.kind !== "allergen");

        return (
          <article
            key={card.dish_id}
            className={`group relative rounded-2xl p-[1px] transition-all duration-200 hover:-translate-y-0.5 ${
              isTop
                ? "bg-gradient-to-br from-gold-300 via-gold-500/75 to-gold-300/60 shadow-[0_12px_28px_-14px_rgba(7,22,16,0.28)]"
                : "bg-silver-200/90 hover:bg-gradient-to-br hover:from-gold-300/80 hover:to-silver-300 shadow-soft"
            }`}
          >
            <div className="h-full rounded-[15px] bg-[#fdfcf9] p-3.5 flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                {/* Top badge row */}
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1 text-[9.5px] font-bold tracking-[0.1em] uppercase px-2 py-0.5 rounded-full ${
                      isTop
                        ? "bg-forest-900 border border-gold-400/70 text-gold-200"
                        : "bg-silver-100 border border-silver-200 text-silver-600"
                    }`}
                  >
                    {isTop && <Award className="w-2.5 h-2.5 text-gold-300" />}
                    {isTop ? "Top Pick" : `Pick #${card.rank}`}
                  </span>
                  <span className="font-mono text-[10.5px] font-semibold text-gold-700 tabular-nums">
                    {card.score}/100
                  </span>
                </div>

                {/* Dish title + restaurant */}
                <div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-[2px] border-[1.5px] flex items-center justify-center shrink-0 ${
                        card.veg_type === "veg"
                          ? "border-forest-600"
                          : card.veg_type === "egg"
                            ? "border-gold-600"
                            : "border-[#8c2d2d]"
                      }`}
                    >
                      <span
                        className={`w-1 h-1 rounded-full ${
                          card.veg_type === "veg"
                            ? "bg-forest-600"
                            : card.veg_type === "egg"
                              ? "bg-gold-600"
                              : "bg-[#8c2d2d]"
                        }`}
                      />
                    </span>
                    <h4 className="font-serif text-[17px] font-semibold text-forest-950 truncate leading-tight">
                      {card.dish_name}
                    </h4>
                  </div>
                  <p className="text-[10.5px] text-silver-500 mt-0.5 truncate">
                    {card.restaurant_name} · {card.cuisine}
                  </p>
                </div>

                {/* Compact metrics strip */}
                <div className="grid grid-cols-3 divide-x divide-silver-200 rounded-xl bg-silver-50/90 border border-silver-200/80 py-1.5 text-center tabular-nums">
                  <div>
                    <p className="text-xs font-bold text-forest-950">₹{card.unit_price}</p>
                    <p className="text-[8.5px] uppercase tracking-wider text-silver-500 font-semibold">Price</p>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-gold-700 inline-flex items-center gap-0.5">
                      <Star className="w-2.5 h-2.5 fill-gold-500 text-gold-500" /> {card.dish_rating}
                    </p>
                    <p className="text-[8.5px] uppercase tracking-wider text-silver-500 font-semibold">Rating</p>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-forest-900 inline-flex items-center gap-0.5">
                      <Clock className="w-2.5 h-2.5 text-silver-400" /> {card.eta_minutes}m
                    </p>
                    <p className="text-[8.5px] uppercase tracking-wider text-silver-500 font-semibold">ETA</p>
                  </div>
                </div>

                {/* Dietary style + no allergen checks on the SAME compact line */}
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {inlineChecks.slice(0, 2).map((chk, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-forest-800"
                    >
                      <CheckCircle2 className="w-3 h-3 text-forest-600 shrink-0" />
                      <span>{chk.label}</span>
                    </span>
                  ))}
                  {card.spice_level >= 4 && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#8c3723]">
                      <Flame className="w-3 h-3 shrink-0" /> {card.spice_level}/5
                    </span>
                  )}
                </div>

                {/* Remaining key checks (compact, max 2) */}
                {otherChecks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {otherChecks.slice(0, 2).map((chk, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1 text-[10px] text-silver-600 font-medium">
                        <CheckCircle2 className="w-2.5 h-2.5 text-forest-500 shrink-0" />
                        <span>{chk.label}</span>
                      </span>
                    ))}
                  </div>
                )}

                {/* Why Genie picked this */}
                <div className="rounded-lg bg-gradient-to-br from-gold-50 to-[#faf7ef] border border-gold-200/90 px-2.5 py-2 text-[10.5px] text-silver-700 leading-snug">
                  <span className="text-[8.5px] font-bold tracking-[0.15em] uppercase text-gold-700 mr-1.5">
                    Why:
                  </span>
                  {cleanWhy(card.why_picked)}
                </div>

                {/* Score breakdown toggle — expands ALL 3 picks together for clean comparison */}
                <button
                  type="button"
                  onClick={() => setShowAllBreakdowns((v) => !v)}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-silver-500 hover:text-forest-900 transition"
                >
                  Score breakdown
                  {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
                {isOpen && (
                  <div className="bg-silver-50 rounded-xl p-2 space-y-1 border border-silver-200/80">
                    {Object.entries(card.score_breakdown).map(([k, v]) => {
                      const max = MAX_WEIGHTS[k] || 20;
                      const pct = Math.min(100, Math.round((v / max) * 100));
                      return (
                        <div key={k} className="space-y-0.5">
                          <div className="flex justify-between text-[9.5px] text-silver-600">
                            <span className="capitalize font-medium">{k.replace("_", " ")}</span>
                            <span className="font-mono font-semibold tabular-nums">
                              {v}/{max}
                            </span>
                          </div>
                          <div className="h-1 bg-silver-200/80 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full bg-forest-800"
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
              <div className="flex gap-1.5 pt-2 border-t border-silver-100">
                <button
                  type="button"
                  onClick={() => handleAdd(card)}
                  disabled={addingId === card.dish_id}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-[10.5px] font-bold tracking-[0.08em] uppercase transition active:scale-[0.98] ${
                    addedId === card.dish_id
                      ? "bg-forest-600 text-white"
                      : "bg-forest-900 hover:bg-forest-800 border border-gold-400/55 text-gold-200 disabled:opacity-60"
                  }`}
                >
                  {addedId === card.dish_id ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Added
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5 text-gold-300" />
                      {addingId === card.dish_id ? "Adding..." : "Add to Cart"}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onShowAlternatives(card)}
                  className="inline-flex items-center justify-center px-2.5 py-2 rounded-xl bg-white hover:bg-gold-50 text-silver-600 hover:text-forest-900 border border-silver-200 hover:border-gold-400/70 transition"
                  title="Show safe alternatives"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
};
