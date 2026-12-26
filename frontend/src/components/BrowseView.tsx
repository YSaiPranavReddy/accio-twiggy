import React, { useEffect, useState } from "react";
import { ArrowLeft, Clock, Flame, Plus, Search, ShieldCheck, Star } from "lucide-react";
import { api } from "../api";
import type { CartData, Dish, RestaurantItem, User } from "../types";

interface Props {
  user: User;
  onCartUpdate: (cart: CartData) => void;
}

const CUISINES = [
  "",
  "South Indian",
  "North Indian",
  "Biryani",
  "Chinese",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
];

/** Signature animated Twiggy Genie cloche-crest loader */
const BrandLoader: React.FC<{ label?: string }> = ({ label = "Curating safe kitchens..." }) => (
  <div className="flex flex-col items-center justify-center py-20 gap-4 animate-fade-up">
    <div className="relative w-16 h-16 flex items-center justify-center">
      {/* Subtle rotating champagne-gold ring */}
      <div className="absolute inset-0 rounded-full border-2 border-gold-200/60 border-t-gold-500 animate-spin" />
      <div className="w-12 h-12 rounded-xl p-[1px] bg-gradient-to-br from-gold-300 via-gold-500/70 to-gold-300/30 shadow-soft">
        <div className="w-full h-full rounded-[11px] bg-gradient-to-br from-forest-900 to-forest-950 flex items-center justify-center">
          <svg viewBox="0 0 32 32" fill="none" className="w-6 h-6 animate-pulse" aria-hidden="true">
            <path d="M7 22h18M9 19a7 7 0 0 1 14 0" stroke="#e0c896" strokeWidth="1.6" strokeLinecap="round" />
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
    </div>
    <p className="text-xs font-semibold tracking-[0.16em] uppercase text-gold-700 animate-pulse">{label}</p>
  </div>
);

export const BrowseView: React.FC<Props> = ({ user, onCartUpdate }) => {
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [spicyOnly, setSpicyOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [selectedRest, setSelectedRest] = useState<string | null>(null);
  const [menuData, setMenuData] = useState<{
    restaurant: {
      id: string;
      name: string;
      cuisine: string;
      rating: number;
      is_open: boolean;
      open_hours: string;
      closed_reason: string | null;
    };
    hidden_unsafe_count: number;
    dishes: Dish[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const loadRestaurants = async () => {
    setLoading(true);
    try {
      const res = await api.searchRestaurants({
        query: query || undefined,
        cuisine: cuisine || undefined,
        min_spice: spicyOnly ? 4 : undefined,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        max_eta: maxEta ? Number(maxEta) : undefined,
        limit: 24,
      });
      setRestaurants(res.restaurants);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRestaurants();
  }, [user.city, user.diet, cuisine, spicyOnly]);

  const openMenu = async (rid: string) => {
    setSelectedRest(rid);
    setMenuData(null);
    setLoadingMenu(true);
    try {
      const data = await api.getMenu(rid);
      setMenuData(data);
    } finally {
      setLoadingMenu(false);
    }
  };

  const addDish = async (dishId: string, dishName: string) => {
    try {
      const updated = await api.setCartItem(dishId, 1);
      onCartUpdate(updated);
      setToast(`Added ${dishName} to cart`);
      setTimeout(() => setToast(null), 2200);
    } catch (err: any) {
      setToast(err.message);
      setTimeout(() => setToast(null), 3500);
    }
  };

  if (selectedRest) {
    return (
      <div className="p-5 md:p-7 overflow-y-auto h-full scrollbar-thin bg-[#f6f5f0]">
        <button
          onClick={() => {
            setSelectedRest(null);
            setMenuData(null);
          }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-silver-600 hover:text-forest-900 mb-4 transition"
        >
          <ArrowLeft className="w-4 h-4 text-gold-600" /> Back to kitchens
        </button>

        {loadingMenu || !menuData ? (
          <BrandLoader label="Loading safe menu..." />
        ) : (
          <div className="space-y-5 animate-fade-up">
            {/* Menu Header */}
            <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/70 via-silver-200 to-gold-200/50 shadow-soft">
              <div className="rounded-[15px] bg-[#fdfcf9] p-5 md:p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="font-serif text-2xl md:text-3xl font-semibold text-forest-950 leading-tight">
                      {menuData.restaurant.name}
                    </h2>
                    <span className="text-[10px] font-mono font-semibold text-gold-700 bg-gold-50 border border-gold-200 px-2 py-0.5 rounded-full">
                      {menuData.restaurant.id}
                    </span>
                  </div>
                  <p className="text-xs text-silver-500 mt-1.5 flex items-center flex-wrap gap-2 tabular-nums">
                    <span className="font-medium text-forest-800">{menuData.restaurant.cuisine}</span>
                    <span className="text-silver-300">·</span>
                    <span>{menuData.restaurant.open_hours} IST</span>
                    <span className="text-silver-300">·</span>
                    <span className="inline-flex items-center gap-1 text-gold-700 font-bold">
                      <Star className="w-3.5 h-3.5 fill-gold-500 text-gold-500" /> {menuData.restaurant.rating}
                    </span>
                  </p>
                </div>

                {menuData.hidden_unsafe_count > 0 && (
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold bg-forest-50 text-forest-900 border border-forest-200 px-3.5 py-1.5 rounded-full tabular-nums">
                    <ShieldCheck className="w-4 h-4 text-forest-700" />
                    {menuData.hidden_unsafe_count} unsafe dish{menuData.hidden_unsafe_count === 1 ? "" : "es"} hidden
                  </div>
                )}
              </div>
            </div>

            {/* Dish Grid */}
            <div className="grid sm:grid-cols-2 gap-3.5">
              {menuData.dishes.map((d) => (
                <div
                  key={d.id}
                  className="bg-[#fdfcf9] rounded-2xl border border-silver-200 hover:border-gold-400/80 p-4 flex items-center justify-between gap-3 shadow-soft hover:shadow-card transition-all"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-3 h-3 rounded-[2px] border-[1.5px] flex items-center justify-center shrink-0 ${
                          d.veg_type === "veg"
                            ? "border-forest-600"
                            : d.veg_type === "egg"
                              ? "border-gold-600"
                              : "border-[#8c2d2d]"
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            d.veg_type === "veg"
                              ? "bg-forest-600"
                              : d.veg_type === "egg"
                                ? "bg-gold-600"
                                : "bg-[#8c2d2d]"
                          }`}
                        />
                      </span>
                      <p className="font-serif text-[17px] font-semibold text-forest-950 truncate leading-tight">
                        {d.name}
                      </p>
                    </div>
                    <div className="flex items-center flex-wrap gap-2.5 mt-1.5 text-[11px] text-silver-600 tabular-nums">
                      <span className="font-bold text-forest-950">₹{d.price}</span>
                      <span className="inline-flex items-center gap-0.5 text-gold-700 font-semibold">
                        <Star className="w-3 h-3 fill-gold-500 text-gold-500" /> {d.rating}
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-silver-500">
                        <Clock className="w-3 h-3 text-silver-400" /> ~{d.eta_minutes}m
                      </span>
                      {d.spice_level >= 4 && (
                        <span className="inline-flex items-center gap-0.5 text-[#8c3723] font-semibold">
                          <Flame className="w-3 h-3" /> {d.spice_level}/5
                        </span>
                      )}
                      {d.jain_friendly && (
                        <span className="text-[10px] font-bold uppercase tracking-wider text-forest-800 bg-forest-50 border border-forest-200 px-1.5 py-0.5 rounded">
                          Jain
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => addDish(d.id, d.name)}
                    className="shrink-0 inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/50 text-gold-200 text-[11px] font-bold tracking-wider uppercase transition active:scale-[0.98]"
                  >
                    <Plus className="w-3.5 h-3.5 text-gold-300" /> Add
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {toast && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-forest-950 border border-gold-400/50 text-gold-100 text-xs font-semibold px-5 py-2.5 rounded-full shadow-card z-50 animate-fade-up">
            {toast}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="p-5 md:p-7 overflow-y-auto h-full scrollbar-thin space-y-5 bg-[#f6f5f0]">
      {/* Page Title */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-gold-700">
            Curated Kitchens · {user.city}
          </p>
          <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight mt-0.5">
            Explore safe{" "}
            <span className="relative inline-block italic text-gold-600 font-medium pb-0.5">
              dining
              <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gradient-to-r from-forest-900 via-forest-700 to-silver-400/80 rounded-full" />
            </span>
          </h2>
        </div>
        <p className="text-xs text-silver-500 tabular-nums">
          {loading ? "Filtering..." : `${restaurants.length} open kitchen${restaurants.length === 1 ? "" : "s"}`}
        </p>
      </div>

      {/* Filter Bar */}
      <div className="rounded-2xl bg-[#fdfcf9] border border-silver-200 shadow-soft p-3.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadRestaurants();
          }}
          className="flex flex-wrap gap-2.5"
        >
          <div className="flex-1 min-w-[210px] flex items-center gap-2 bg-white border border-silver-200 hover:border-gold-400/80 focus-within:border-forest-700 focus-within:ring-2 focus-within:ring-gold-200/60 rounded-xl px-3.5 py-2 transition">
            <Search className="w-4 h-4 text-gold-600 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search safe dishes in ${user.city}...`}
              className="flex-1 bg-transparent text-sm text-forest-950 placeholder:text-silver-400 outline-none"
            />
          </div>
          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="px-3 py-2 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white text-xs font-semibold text-forest-900 outline-none cursor-pointer transition"
          >
            <option value="">All Cuisines</option>
            {CUISINES.filter(Boolean).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="number"
            placeholder="Max ₹"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="w-24 px-3 py-2 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white text-xs text-forest-950 placeholder:text-silver-400 tabular-nums outline-none transition"
          />
          <input
            type="number"
            placeholder="Max min"
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            className="w-24 px-3 py-2 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white text-xs text-forest-950 placeholder:text-silver-400 tabular-nums outline-none transition"
          />
          <button
            type="button"
            onClick={() => setSpicyOnly((s) => !s)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1 transition ${
              spicyOnly
                ? "bg-forest-900 border-gold-400/70 text-gold-200"
                : "bg-white border-silver-200 text-silver-600 hover:border-gold-400"
            }`}
          >
            <Flame className="w-3.5 h-3.5" /> Spicy
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/55 text-gold-200 text-xs font-bold tracking-[0.1em] uppercase transition"
          >
            Filter
          </button>
        </form>
      </div>

      {/* Results */}
      {loading ? (
        <BrandLoader label={`Searching safe kitchens in ${user.city}...`} />
      ) : restaurants.length === 0 ? (
        <div className="text-center py-16 bg-[#fdfcf9] rounded-2xl border border-silver-200 shadow-soft">
          <p className="font-serif text-xl font-semibold text-forest-900">No safe matches found</p>
          <p className="text-xs text-silver-500 mt-1">Try loosening price, delivery time, or cuisine.</p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-fade-up">
          {restaurants.map((r) => (
            <button
              key={r.id}
              onClick={() => openMenu(r.id)}
              className="group text-left bg-[#fdfcf9] rounded-2xl border border-silver-200 hover:border-gold-400 p-4 shadow-soft hover:shadow-card hover:-translate-y-0.5 transition-all flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-serif text-[19px] font-semibold text-forest-950 group-hover:text-gold-700 transition truncate leading-tight">
                      {r.name}
                    </h3>
                    <p className="text-[11px] text-silver-500 font-medium mt-0.5">{r.cuisine}</p>
                  </div>
                  <span className="shrink-0 inline-flex items-center gap-1 bg-forest-900 border border-gold-400/50 text-gold-200 text-[11px] font-bold px-2 py-0.5 rounded-lg tabular-nums">
                    <Star className="w-3 h-3 fill-gold-400 text-gold-400" /> {r.rating}
                  </span>
                </div>
                <p className="text-[11px] text-silver-500 mt-2.5 line-clamp-1">
                  {r.sample_dishes.map((d) => d.name).slice(0, 2).join(" · ")}
                </p>
              </div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-forest-900 pt-2.5 border-t border-silver-100 tabular-nums">
                <span className="flex items-center gap-1 text-silver-600">
                  <Clock className="w-3 h-3 text-gold-600" /> {r.min_eta_minutes} min
                </span>
                <span>from ₹{r.min_price}</span>
                <span className="text-forest-800 bg-forest-50 border border-forest-200/70 px-2 py-0.5 rounded-full text-[10px]">
                  {r.matching_dish_count} safe
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-forest-950 border border-gold-400/50 text-gold-100 text-xs font-semibold px-5 py-2.5 rounded-full shadow-card z-50 animate-fade-up">
          {toast}
        </div>
      )}
    </div>
  );
};
