import React, { useEffect, useState } from "react";
import { Check, Copy, Plus, Share2, ShoppingCart, Trash2, Users } from "lucide-react";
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
    api.searchRestaurants({ limit: 20 }).then((r) => {
      setRestaurants(r.restaurants);
      if (r.restaurants[0]) setSelectedRestId((prev) => prev || r.restaurants[0].id);
    }).catch(() => {});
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
    const g = await api.removeGroupItem(activeCode, itemId);
    setGroup((prev: any) => ({ ...g, menu: prev?.menu || g.menu }));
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
          ? "Loaded into your cart! Order is > ₹2,000 — acknowledge & confirm in the Cart panel."
          : "Loaded into your cart! Review & confirm in the Cart panel.",
      );
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (group) {
    const shareUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/group/${group.code}`;
    const isHost = user && user.id === group.host_user_id;
    return (
      <div className="p-5 md:p-6 overflow-y-auto h-full scrollbar-thin space-y-5">
        <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-brand-600 bg-brand-50 px-2.5 py-0.5 rounded-full mb-1.5">
                <Users className="w-3.5 h-3.5" /> Group Order · {group.code} ·{" "}
                <span className={group.status === "PLACED" ? "text-emerald-700" : group.status === "CHECKOUT_PENDING" ? "text-amber-700" : ""}>
                  {group.status}
                </span>
              </div>
              <h2 className="text-xl font-extrabold text-ink-900">{group.title}</h2>
              {group.status === "PLACED" && group.placed_order_id && (
                <p className="text-xs font-bold text-emerald-700 mt-1">
                  Order placed! ID: <code className="bg-emerald-50 px-1.5 py-0.5 rounded">{group.placed_order_id}</code>
                </p>
              )}
              <p className="text-xs text-ink-500 mt-0.5">
                {group.restaurant_name} · {group.city} · {group.participant_count} participant(s) · Total{" "}
                <strong className="text-ink-900">₹{group.total}</strong>
                {group.participant_count > 0 ? ` (~₹${group.per_person_even_split}/person)` : ""}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={copyLink}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs font-bold text-ink-800 transition"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "Link Copied!" : "Copy Share Link"}
              </button>
              {isHost && group.status === "CHECKOUT_PENDING" && (
                <button
                  onClick={async () => {
                    const g = await api.reopenGroup(group.code);
                    setGroup((prev: any) => ({ ...g, menu: prev?.menu || g.menu }));
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold transition"
                >
                  Reopen Group
                </button>
              )}
              {isHost && group.status === "OPEN" && group.item_count > 0 && (
                <button
                  onClick={handlePrepareCheckout}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
                >
                  <ShoppingCart className="w-3.5 h-3.5" /> Load into Host Cart
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 bg-stone-50 border border-stone-200 rounded-xl px-3 py-2 text-[11px] font-mono text-ink-600">
            <Share2 className="w-3.5 h-3.5 text-brand-500 shrink-0" />
            <span className="truncate">{shareUrl}</span>
          </div>

          {error && <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3">{error}</div>}
          {notice && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl p-3 font-medium">{notice}</div>}
        </div>

        {/* Participant Carts */}
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-900">
              Shared Cart ({group.item_count} items · ₹{group.total})
            </h3>
            {group.participants.length === 0 ? (
              <p className="text-xs text-ink-500 py-6 text-center">No items yet — enter your name and pick a dish!</p>
            ) : (
              group.participants.map((p: any) => (
                <div key={p.name} className="rounded-xl border border-stone-100 bg-stone-50/70 p-3 space-y-1.5">
                  <div className="flex justify-between text-xs font-bold text-ink-900">
                    <span>{p.name}</span>
                    <span>₹{p.subtotal}</span>
                  </div>
                  {p.items.map((it: any) => (
                    <div key={it.id} className="flex items-center justify-between text-[11px] text-ink-600">
                      <span>
                        {it.quantity}× {it.dish_name} (₹{it.line_total})
                      </span>
                      {group.status === "OPEN" && it.can_remove && (
                        <button onClick={() => handleRemove(it.id)} className="text-stone-400 hover:text-red-600" title="Remove item">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>

          <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-900">Add Your Dish</h3>
              <input
                value={participantName}
                onChange={(e) => setParticipantName(e.target.value)}
                placeholder="Your name..."
                className="px-2.5 py-1 rounded-lg border border-stone-200 text-xs outline-none focus:border-brand-500 w-36"
              />
            </div>
            <div className="max-h-80 overflow-y-auto scrollbar-thin space-y-2 pr-1">
              {(group.menu || []).map((d: any) => (
                <div key={d.id} className="flex items-center justify-between gap-2 border border-stone-100 rounded-xl p-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-ink-900 truncate">{d.name}</p>
                    <p className="text-[10px] text-ink-500">
                      ₹{d.price} · {d.veg_type} · ★ {d.rating}
                      {d.allergens.length > 0 ? ` · ⚠ ${d.allergens.join(", ")}` : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => handleAddItem(d.id)}
                    disabled={group.status !== "OPEN"}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-50 hover:bg-brand-500 text-brand-600 hover:text-white disabled:opacity-40 disabled:pointer-events-none text-[11px] font-bold transition"
                  >
                    <Plus className="w-3 h-3" /> Add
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
    <div className="p-5 md:p-6 overflow-y-auto h-full scrollbar-thin space-y-6 max-w-3xl mx-auto">
      <div>
        <h2 className="text-xl font-extrabold text-ink-900 flex items-center gap-2">
          <Users className="w-5 h-5 text-brand-500" /> Group Orders via Shared Link
        </h2>
        <p className="text-xs text-ink-500 mt-0.5">
          Share a live link with friends or teammates — anyone can add dishes without creating an account.
        </p>
      </div>

      {error && <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3">{error}</div>}

      {user && (
        <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-bold text-ink-900">Start a New Group Order</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Friday Team Lunch"
              className="px-3 py-2 rounded-xl border border-stone-200 text-sm outline-none focus:border-brand-500"
            />
            <select
              value={selectedRestId}
              onChange={(e) => setSelectedRestId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-stone-200 bg-white text-sm outline-none"
            >
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.cuisine})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
          >
            Create &amp; Get Share Link
          </button>
        </form>
      )}

      <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm space-y-3">
        <h3 className="text-sm font-bold text-ink-900">Join with Share Code</h3>
        <div className="flex gap-2">
          <input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="TWG-XXXXXX"
            className="flex-1 px-3 py-2 rounded-xl border border-stone-200 text-sm font-mono uppercase outline-none focus:border-brand-500"
          />
          <button
            onClick={() => joinCode.trim() && loadGroup(joinCode.trim())}
            className="px-4 py-2 rounded-xl bg-ink-900 hover:bg-ink-700 text-white text-xs font-bold transition"
          >
            Join
          </button>
        </div>
      </div>

      {myGroups.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold text-ink-500 uppercase tracking-wide">Your Recent Group Orders</h3>
          {myGroups.map((g) => (
            <button
              key={g.code}
              onClick={() => loadGroup(g.code)}
              className="w-full text-left bg-white border border-stone-200 hover:border-brand-300 rounded-xl p-3.5 flex items-center justify-between transition"
            >
              <div>
                <p className="text-sm font-bold text-ink-900">{g.title}</p>
                <p className="text-[11px] text-ink-500">
                  {g.code} · {g.restaurant_name} · {g.participant_count} people
                </p>
              </div>
              <span className="text-xs font-extrabold text-brand-600">₹{g.total}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
