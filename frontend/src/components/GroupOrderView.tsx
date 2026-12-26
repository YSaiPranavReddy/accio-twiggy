import React, { useEffect, useState } from "react";
import { ArrowLeft, Check, Copy, Plus, Share2, ShoppingCart, Trash2, Users } from "lucide-react";
import { api } from "../api";
import type { CartData, RestaurantItem, User } from "../types";

interface Props {
  user: User | null;
  initialCode?: string | null;
  onCartLoaded?: (cart: CartData) => void;
}

export const GroupOrderView: React.FC<Props> = ({ user, initialCode, onCartLoaded }) => {
  const [activeCode, setActiveCode] = useState<string | null>(initialCode || null);
  const [group, setGroup] = useState<any | null>(null);
  const [myGroups, setMyGroups] = useState<any[]>([]);
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [selectedRestId, setSelectedRestId] = useState("");
  const [title, setTitle] = useState("Team Lunch");
  const [joinCode, setJoinCode] = useState("");
  const [participantName, setParticipantName] = useState(user?.name || "");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadGroup = async (code: string) => {
    try {
      const data = await api.getGroup(code);
      setGroup(data);
      setActiveCode(data.code);
      setError(null);
    } catch (err: any) {
      setError(err.message || "Group order not found.");
    }
  };

  useEffect(() => {
    if (initialCode) loadGroup(initialCode);
  }, [initialCode]);

  useEffect(() => {
    if (!user) return;
    api.listMyGroups().then((r) => setMyGroups(r.groups)).catch(() => {});
    api
      .searchRestaurants({ limit: 20 })
      .then((r) => {
        setRestaurants(r.restaurants);
        if (r.restaurants[0]) setSelectedRestId((prev) => prev || r.restaurants[0].id);
      })
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    if (!activeCode) return;
    const t = setInterval(() => loadGroup(activeCode), 4000);
    return () => clearInterval(t);
  }, [activeCode]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRestId) return;
    setError(null);
    try {
      const g = await api.createGroup(selectedRestId, title);
      setGroup(g);
      setActiveCode(g.code);
      setMyGroups((prev) => [g, ...prev]);
      if (typeof window !== "undefined") {
        window.history.pushState({}, "", `/group/${g.code}`);
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddItem = async (dishId: string) => {
    if (!activeCode) return;
    const name = participantName.trim();
    if (!name) {
      setError("Enter your name first so everyone knows what you picked.");
      return;
    }
    setError(null);
    try {
      const g = await api.addGroupItem(activeCode, name, dishId, 1);
      setGroup((prev: any) => ({ ...g, menu: prev?.menu || g.menu }));
      setNotice(`Added item for ${name}`);
      setTimeout(() => setNotice(null), 1800);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRemove = async (itemId: string) => {
    if (!activeCode) return;
    try {
      const g = await api.removeGroupItem(activeCode, itemId);
      setGroup((prev: any) => ({ ...g, menu: prev?.menu || g.menu }));
    } catch (err: any) {
      setError(err.message);
    }
  };

  const copyLink = () => {
    if (!group) return;
    const url = `${window.location.origin}/group/${group.code}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handlePrepareCheckout = async () => {
    if (!group) return;
    setError(null);
    try {
      const preview = await api.prepareGroupCheckout(group.code);
      if (preview.summary && onCartLoaded) onCartLoaded(preview.summary);
      setNotice(
        preview.requires_high_value_ack
          ? "Loaded into your cart! Order is > ₹2,000 — acknowledge & confirm in the Live Cart panel."
          : "Loaded into your cart! Review & confirm in the Live Cart panel.",
      );
      loadGroup(group.code);
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (group) {
    const shareUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/group/${group.code}`;
    const isHost = user && user.id === group.host_user_id;
    return (
      <div className="p-5 md:p-7 overflow-y-auto h-full scrollbar-thin bg-[#f6f5f0] space-y-5 animate-fade-up">
        <button
          onClick={() => {
            setGroup(null);
            setActiveCode(null);
            if (typeof window !== "undefined") window.history.pushState({}, "", "/");
          }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-silver-600 hover:text-forest-900 transition"
        >
          <ArrowLeft className="w-4 h-4 text-gold-600" /> All group orders
        </button>

        {/* Gold-bordered group header */}
        <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/80 via-silver-200 to-gold-200/60 shadow-soft">
          <div className="rounded-[15px] bg-[#fdfcf9] p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-2 text-[10px] font-bold tracking-[0.14em] uppercase px-3 py-1 rounded-full bg-forest-900 border border-gold-400/50 text-gold-200 mb-2">
                  <Users className="w-3 h-3 text-gold-300" />
                  <span>{group.code}</span>
                  <span className="text-gold-400/60">·</span>
                  <span>{group.status}</span>
                </div>
                <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight">{group.title}</h2>
                {group.status === "PLACED" && group.placed_order_id && (
                  <p className="text-xs font-bold text-forest-800 mt-1.5">
                    Order placed! ID:{" "}
                    <code className="font-mono text-[11px] bg-forest-50 border border-forest-200 px-2 py-0.5 rounded">
                      {group.placed_order_id}
                    </code>
                  </p>
                )}
                <p className="text-xs text-silver-500 mt-1.5 tabular-nums">
                  <span className="font-semibold text-forest-800">{group.restaurant_name}</span> · {group.city} ·{" "}
                  {group.participant_count} guest(s) · Total{" "}
                  <strong className="text-forest-950">₹{group.total}</strong>
                  {group.participant_count > 0 ? ` (~₹${group.per_person_even_split}/person)` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={copyLink}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-gold-50 border border-silver-200 hover:border-gold-400 text-xs font-semibold text-forest-900 transition"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-forest-700" /> : <Copy className="w-3.5 h-3.5 text-gold-600" />}
                  {copied ? "Link Copied" : "Copy Share Link"}
                </button>
                {isHost && group.status === "CHECKOUT_PENDING" && (
                  <button
                    onClick={async () => {
                      const g = await api.reopenGroup(group.code);
                      setGroup((prev: any) => ({ ...g, menu: prev?.menu || g.menu }));
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gold-100 hover:bg-gold-200 border border-gold-300 text-gold-700 text-xs font-bold transition"
                  >
                    Reopen Group
                  </button>
                )}
                {isHost && group.status === "OPEN" && group.item_count > 0 && (
                  <button
                    onClick={handlePrepareCheckout}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 text-gold-200 text-xs font-bold tracking-wider uppercase transition"
                  >
                    <ShoppingCart className="w-3.5 h-3.5 text-gold-300" /> Load into Cart
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 bg-silver-50 border border-silver-200 rounded-xl px-3.5 py-2 text-[11px] font-mono text-silver-600">
              <Share2 className="w-3.5 h-3.5 text-gold-600 shrink-0" />
              <span className="truncate">{shareUrl}</span>
            </div>

            {error && (
              <div className="bg-[#faf0f0] border border-[#e3c3c3] text-[#7b2626] text-xs rounded-xl p-3 font-medium">
                {error}
              </div>
            )}
            {notice && (
              <div className="bg-forest-50 border border-forest-200 text-forest-900 text-xs rounded-xl p-3 font-medium">
                {notice}
              </div>
            )}
          </div>
        </div>

        {/* Participant Carts + Add Dish */}
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-5 shadow-soft space-y-3">
            <h3 className="text-[11px] font-bold tracking-[0.14em] uppercase text-gold-700 tabular-nums">
              Shared Cart ({group.item_count} items · ₹{group.total})
            </h3>
            {group.participants.length === 0 ? (
              <p className="text-xs text-silver-500 py-8 text-center">No dishes yet — enter your name and pick from the menu.</p>
            ) : (
              group.participants.map((p: any) => (
                <div key={p.name} className="rounded-xl border border-silver-200/80 bg-white p-3.5 space-y-1.5">
                  <div className="flex justify-between text-xs font-bold text-forest-950 tabular-nums">
                    <span>{p.name}</span>
                    <span className="text-gold-700">₹{p.subtotal}</span>
                  </div>
                  {p.items.map((it: any) => (
                    <div key={it.id} className="flex items-center justify-between text-[11px] text-silver-600 tabular-nums">
                      <span>
                        {it.quantity}× {it.dish_name} (₹{it.line_total})
                      </span>
                      {group.status === "OPEN" && it.can_remove && (
                        <button onClick={() => handleRemove(it.id)} className="text-silver-400 hover:text-[#8c2d2d]" title="Remove item">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>

          <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-5 shadow-soft space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-bold tracking-[0.14em] uppercase text-gold-700">Add Your Dish</h3>
              <input
                value={participantName}
                onChange={(e) => setParticipantName(e.target.value)}
                placeholder="Your name..."
                className="px-3 py-1.5 rounded-lg border border-silver-200 hover:border-gold-400 focus:border-forest-700 bg-white text-xs text-forest-950 outline-none w-40 transition"
              />
            </div>
            <div className="max-h-80 overflow-y-auto scrollbar-thin space-y-2 pr-1">
              {(group.menu || []).map((d: any) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2 border border-silver-200/70 bg-white rounded-xl p-2.5 hover:border-gold-300 transition"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-forest-950 truncate">{d.name}</p>
                    <p className="text-[10px] text-silver-500 tabular-nums">
                      ₹{d.price} · {d.veg_type} · ★ {d.rating}
                      {d.allergens.length > 0 ? ` · ⚠ ${d.allergens.join(", ")}` : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => handleAddItem(d.id)}
                    disabled={group.status !== "OPEN"}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-forest-900 hover:bg-forest-800 border border-gold-400/50 text-gold-200 disabled:opacity-40 disabled:pointer-events-none text-[10.5px] font-bold uppercase tracking-wider transition"
                  >
                    <Plus className="w-3 h-3 text-gold-300" /> Add
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-5 md:p-7 overflow-y-auto h-full scrollbar-thin bg-[#f6f5f0]">
      <div className="max-w-3xl mx-auto space-y-6 animate-fade-up">
        <div>
          <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-gold-700">
            Collaborative Dining
          </p>
          <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight mt-0.5">
            Group{" "}
            <span className="relative inline-block italic text-gold-600 font-medium pb-0.5">
              orders
              <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gradient-to-r from-forest-900 via-forest-700 to-silver-400/80 rounded-full" />
            </span>
          </h2>
          <p className="text-xs text-silver-500 mt-1">
            Share a live link with friends or teammates — guests add dishes without creating an account.
          </p>
        </div>

        {error && (
          <div className="bg-[#faf0f0] border border-[#e3c3c3] text-[#7b2626] text-xs rounded-xl p-3 font-medium">
            {error}
          </div>
        )}

        {user && (
          <div className="rounded-2xl p-[1px] bg-gradient-to-br from-gold-300/80 via-silver-200 to-gold-200/50 shadow-soft">
            <form onSubmit={handleCreate} className="rounded-[15px] bg-[#fdfcf9] p-6 space-y-4">
              <h3 className="font-serif text-xl font-semibold text-forest-950">Start a new group order</h3>
              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                    Title
                  </label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Friday Team Lunch"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm text-forest-950 outline-none transition"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold tracking-[0.15em] uppercase text-gold-700 mb-1.5">
                    Kitchen
                  </label>
                  <select
                    value={selectedRestId}
                    onChange={(e) => setSelectedRestId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm text-forest-950 outline-none cursor-pointer transition"
                  >
                    {restaurants.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.cuisine})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-forest-950 via-forest-900 to-forest-800 hover:from-forest-900 hover:to-forest-700 border border-gold-400/55 text-gold-200 text-xs font-bold tracking-[0.12em] uppercase shadow-glow transition"
              >
                Create &amp; Get Share Link
              </button>
            </form>
          </div>
        )}

        <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 p-6 shadow-soft space-y-3">
          <h3 className="font-serif text-xl font-semibold text-forest-950">Join with a share code</h3>
          <div className="flex gap-2.5">
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="TWG-XXXXXX"
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-silver-200 hover:border-gold-400/80 bg-white focus:border-forest-700 focus:ring-2 focus:ring-gold-300/60 text-sm font-mono uppercase text-forest-950 outline-none transition"
            />
            <button
              onClick={() => joinCode.trim() && loadGroup(joinCode.trim())}
              className="px-5 py-2.5 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/50 text-gold-200 text-xs font-bold tracking-[0.12em] uppercase transition"
            >
              Join
            </button>
          </div>
        </div>

        {myGroups.length > 0 && (
          <div className="space-y-2.5">
            <h3 className="text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700">Your Recent Group Orders</h3>
            {myGroups.map((g) => (
              <button
                key={g.code}
                onClick={() => loadGroup(g.code)}
                className="w-full text-left bg-[#fdfcf9] border border-silver-200 hover:border-gold-400 rounded-xl p-4 flex items-center justify-between shadow-soft transition"
              >
                <div>
                  <p className="font-serif text-lg font-semibold text-forest-950">{g.title}</p>
                  <p className="text-[11px] text-silver-500 mt-0.5 tabular-nums">
                    <span className="font-mono text-gold-700">{g.code}</span> · {g.restaurant_name} · {g.participant_count} guest(s) · {g.status}
                  </p>
                </div>
                <span className="font-serif text-xl font-semibold text-forest-900 tabular-nums">₹{g.total}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
