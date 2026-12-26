import React, { useEffect, useState } from "react";
import { ArrowLeft, Clock, Flame, Plus, Search, ShieldCheck, Star } from "lucide-react";
import { api } from "../api";
import type { CartData, Dish, RestaurantItem, User } from "../types";

interface Props {
  user: User;
  onCartUpdate: (cart: CartData) => void;
}

const CUISINES = ["", "South Indian", "North Indian", "Biryani", "Chinese", "Street Food", "Healthy", "Desserts", "Seafood"];

export const BrowseView: React.FC<Props> = ({ user, onCartUpdate }) => {
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [spicyOnly, setSpicyOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [selectedRest, setSelectedRest] = useState<string | null>(null);
  const [menuData, setMenuData] = useState<{
    restaurant: { id: string; name: string; cuisine: string; rating: number; is_open: boolean; open_hours: string; closed_reason: string | null };
    hidden_unsafe_count: number;
    dishes: Dish[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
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
    setLoading(true);
    try {
      const data = await api.getMenu(rid);
      setMenuData(data);
    } finally {
      setLoading(false);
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

  if (selectedRest && menuData) {
    return (
      <div className="p-5 md:p-6 overflow-y-auto h-full scrollbar-thin">
        <button
          onClick={() => {
            setSelectedRest(null);
            setMenuData(null);
          }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-500 hover:text-brand-600 mb-4"
        >
          <ArrowLeft className="w-4 h-4" /> Back to restaurants
        </button>

        <div className="bg-white rounded-2xl border border-stone-200 p-5 mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-extrabold text-ink-900">{menuData.restaurant.name}</h2>
              <span className="text-xs font-mono text-ink-500 bg-stone-100 px-2 py-0.5 rounded">
                {menuData.restaurant.id}
              </span>
            </div>
            <p className="text-xs text-ink-500 mt-1">
              {menuData.restaurant.cuisine} · {menuData.restaurant.open_hours} IST ·{" "}
              <span className="text-amber-600 font-semibold">★ {menuData.restaurant.rating}</span>
            </p>
          </div>
          {menuData.hidden_unsafe_count > 0 && (
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1.5 rounded-full">
              <ShieldCheck className="w-4 h-4" /> {menuData.hidden_unsafe_count} unsafe dish(es) hidden
            </div>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {menuData.dishes.map((d) => (
            <div key={d.id} className="bg-white rounded-2xl border border-stone-200/80 p-4 flex items-center justify-between gap-3 hover:border-brand-300 transition shadow-sm">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-sm border flex items-center justify-center shrink-0 ${d.veg_type === "veg" ? "border-emerald-600" : d.veg_type === "egg" ? "border-amber-500" : "border-red-600"}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${d.veg_type === "veg" ? "bg-emerald-600" : d.veg_type === "egg" ? "bg-amber-500" : "bg-red-600"}`} />
                  </span>
                  <p className="font-bold text-sm text-ink-900 truncate">{d.name}</p>
                </div>
                <div className="flex items-center flex-wrap gap-2 mt-1 text-[11px] text-ink-500">
                  <span className="font-bold text-ink-900">₹{d.price}</span>
                  <span>★ {d.rating}</span>
                  <span>~{d.eta_minutes}m</span>
                  {d.spice_level >= 4 && (
                    <span className="inline-flex items-center gap-0.5 text-red-600 font-semibold">
                      <Flame className="w-3 h-3" /> Spicy ({d.spice_level})
                    </span>
                  )}
                  {d.jain_friendly && <span className="text-emerald-700 font-semibold">Jain</span>}
                </div>
              </div>
              <button
                onClick={() => addDish(d.id, d.name)}
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-50 hover:bg-brand-500 text-brand-600 hover:text-white text-xs font-bold border border-brand-200 transition"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          ))}
        </div>

        {toast && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-ink-900 text-white text-xs font-semibold px-4 py-2.5 rounded-full shadow-lg z-50">
            {toast}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="p-5 md:p-6 overflow-y-auto h-full scrollbar-thin space-y-5">
      <div className="bg-white rounded-2xl border border-stone-200 p-4 space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadRestaurants();
          }}
          className="flex flex-wrap gap-2.5"
        >
          <div className="flex-1 min-w-[200px] flex items-center gap-2 bg-stone-50 border border-stone-200 rounded-xl px-3 py-2">
            <Search className="w-4 h-4 text-ink-300" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search safe dishes in ${user.city}...`}
              className="flex-1 bg-transparent text-sm outline-none"
            />
          </div>
          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-semibold outline-none"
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
            className="w-24 px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs outline-none"
          />
          <input
            type="number"
            placeholder="Max min"
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            className="w-24 px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs outline-none"
          />
          <button
            type="button"
            onClick={() => setSpicyOnly((s) => !s)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border inline-flex items-center gap-1 transition ${
              spicyOnly ? "bg-red-50 border-red-300 text-red-700" : "bg-stone-50 border-stone-200 text-ink-500"
            }`}
          >
            <Flame className="w-3.5 h-3.5" /> Spicy
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
          >
            Filter
          </button>
        </form>
      </div>

      {loading ? (
        <div className="text-center py-12 text-sm text-ink-500">Loading safe restaurants...</div>
      ) : restaurants.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-stone-200">
          <p className="font-bold text-ink-700">No safe matches for those filters</p>
          <p className="text-xs text-ink-500 mt-1">Try loosening price, ETA, or cuisine.</p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {restaurants.map((r) => (
            <button
              key={r.id}
              onClick={() => openMenu(r.id)}
              className="group text-left bg-white rounded-2xl border border-stone-200/80 hover:border-brand-300 p-4 shadow-soft hover:shadow-card hover:-translate-y-0.5 transition-all flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-ink-900 group-hover:text-brand-600 transition">{r.name}</h3>
                    <p className="text-[11px] text-ink-500 font-medium">{r.cuisine}</p>
                  </div>
                  <span className="inline-flex items-center gap-0.5 bg-emerald-600 text-white text-[11px] font-bold px-2 py-0.5 rounded-lg tabular-nums shadow-sm">
                    <Star className="w-3 h-3 fill-white" /> {r.rating}
                  </span>
                </div>
                <p className="text-[11px] text-ink-500 mt-2.5 line-clamp-1">
                  {r.sample_dishes.map((d) => d.name).slice(0, 2).join(" · ")}
                </p>
              </div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-ink-700 pt-2.5 border-t border-stone-100 tabular-nums">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-brand-500" /> {r.min_eta_minutes} min
                </span>
                <span>from ₹{r.min_price}</span>
                <span className="text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-full text-[10px]">
                  {r.matching_dish_count} safe
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-ink-900 text-white text-xs font-semibold px-4 py-2.5 rounded-full shadow-lg z-50">
          {toast}
        </div>
      )}
    </div>
  );
};
