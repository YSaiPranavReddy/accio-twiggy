import React, { useState } from "react";
import { AlertTriangle, Clock, MapPin, Minus, Plus, ShieldCheck, ShoppingBag, Trash2 } from "lucide-react";
import { api } from "../api";
import type { CartData, ConstraintTrackerState, OrderData } from "../types";
import { ConstraintTracker } from "./ConstraintTracker";

interface Props {
  cart: CartData | null;
  constraints?: ConstraintTrackerState | null;
  onCartChange: (cart: CartData) => void;
  onOrderPlaced: (order: OrderData) => void;
}

export const CartPanel: React.FC<Props> = ({ cart, constraints, onCartChange, onOrderPlaced }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    confirmation_id: string | null;
    ack_token: string | null;
    requires_high_value_ack: boolean;
    message: string;
  } | null>(null);

  const updateQty = async (dishId: string, qty: number) => {
    setError(null);
    setPreview(null);
    setLoading(true);
    try {
      const updated = await api.setCartItem(dishId, Math.max(0, qty));
      onCartChange(updated);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const clearAll = async () => {
    setError(null);
    setPreview(null);
    setLoading(true);
    try {
      const updated = await api.clearCart();
      onCartChange(updated);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handlePreview = async (ackToken?: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.previewOrder(ackToken ? { ack_token: ackToken } : {});
      setPreview({
        confirmation_id: res.confirmation_id,
        ack_token: res.ack_token,
        requires_high_value_ack: res.requires_high_value_ack,
        message: res.message,
      });
      onCartChange(res.summary);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handlePlace = async () => {
    if (!preview?.confirmation_id) return;
    setError(null);
    setLoading(true);
    try {
      const order = await api.placeOrder(preview.confirmation_id);
      setPreview(null);
      const freshCart = await api.getCart();
      onCartChange(freshCart);
      onOrderPlaced(order);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const items = cart?.items || [];

  return (
    <aside className="bg-white border-l border-stone-200/80 flex flex-col h-full w-full">
      <ConstraintTracker constraints={constraints || null} />
      <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-brand-50 text-brand-500 flex items-center justify-center">
            <ShoppingBag className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-bold text-sm text-ink-900">Live Cart</h2>
            <p className="text-[11px] text-ink-500">
              {cart?.item_count ? `${cart.item_count} item(s) · ETA ~${cart.eta_minutes}m` : "Empty"}
            </p>
          </div>
        </div>
        {items.length > 0 && (
          <button
            onClick={clearAll}
            disabled={loading}
            className="text-xs text-ink-500 hover:text-red-600 flex items-center gap-1 transition"
            title="Clear cart"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      {/* Active guardrails bar */}
      {cart && (
        <div className="px-5 py-2.5 bg-emerald-50/70 border-b border-emerald-100 flex items-center gap-2 flex-wrap">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span className="text-[11px] font-semibold text-emerald-800 uppercase">{cart.effective_diet}</span>
          {cart.effective_allergens.map((a) => (
            <span key={a} className="text-[10px] font-semibold bg-white border border-red-200 text-red-700 px-2 py-0.5 rounded-full">
              no {a.replace("_", " ")}
            </span>
          ))}
          {cart.max_total_cap && (
            <span className="text-[10px] font-semibold bg-white border border-amber-200 text-amber-800 px-2 py-0.5 rounded-full">
              cap ₹{cart.max_total_cap}
            </span>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto scrollbar-thin px-5 py-4 space-y-3">
        {items.length === 0 ? (
          <div className="text-center py-10 px-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-stone-100 to-orange-50 text-brand-400 flex items-center justify-center mx-auto mb-3 border border-stone-200/70">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-ink-800">Your cart is empty</p>
            <p className="text-xs text-ink-500 mt-1 leading-relaxed">
              Ask Genie for a safe recommendation, or add dishes from Browse.
            </p>
          </div>
        ) : (
          <>
            {cart?.restaurant_name && (
              <div className="text-xs font-bold text-ink-900 pb-2 border-b border-stone-100 flex items-center justify-between">
                <span>{cart.restaurant_name}</span>
                <span className="text-[11px] font-medium text-ink-500 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {cart.eta_minutes} min
                </span>
              </div>
            )}

            {items.map((item) => (
              <div key={item.dish_id} className="flex items-start justify-between gap-3 py-2 border-b border-stone-100/80 last:border-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-sm border flex items-center justify-center shrink-0 ${
                        item.veg_type === "veg"
                          ? "border-emerald-600"
                          : item.veg_type === "egg"
                            ? "border-amber-500"
                            : "border-red-600"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          item.veg_type === "veg"
                            ? "bg-emerald-600"
                            : item.veg_type === "egg"
                              ? "bg-amber-500"
                              : "bg-red-600"
                        }`}
                      />
                    </span>
                    <p className="text-sm font-semibold text-ink-900 truncate">{item.name}</p>
                  </div>
                  <p className="text-[11px] text-ink-500 mt-0.5">
                    ₹{item.unit_price} each · {item.dish_id}
                    {item.spice_level >= 4 ? " · 🌶️ spicy" : ""}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <div className="flex items-center border border-stone-200 rounded-lg overflow-hidden bg-stone-50">
                    <button
                      onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                      disabled={loading}
                      className="p-1.5 hover:bg-stone-200/70 transition"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-2.5 text-xs font-bold">{item.quantity}</span>
                    <button
                      onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                      disabled={loading}
                      className="p-1.5 hover:bg-stone-200/70 transition"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                  <span className="text-xs font-bold text-ink-900">₹{item.line_total}</span>
                </div>
              </div>
            ))}

            {cart?.warnings && cart.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1">
                {cart.warnings.map((w, i) => (
                  <p key={i} className="text-[11px] text-amber-900 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </>
        )}

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 font-medium">
            {error}
          </div>
        )}

        {preview && (
          <div
            className={`rounded-xl p-3 border text-xs space-y-2 ${
              preview.requires_high_value_ack
                ? "bg-amber-50 border-amber-300 text-amber-900"
                : "bg-emerald-50 border-emerald-200 text-emerald-900"
            }`}
          >
            <p className="font-semibold">{preview.requires_high_value_ack ? "High-Value Check (>₹2,000)" : "Ready to Order"}</p>
            <p>{preview.message}</p>
            {preview.requires_high_value_ack && preview.ack_token ? (
              <button
                onClick={() => handlePreview(preview.ack_token!)}
                disabled={loading}
                className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold transition"
              >
                Acknowledge &amp; Proceed
              </button>
            ) : (
              <button
                onClick={handlePlace}
                disabled={loading}
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition"
              >
                Confirm &amp; Place Order · ₹{cart?.total}
              </button>
            )}
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div className="p-5 border-t border-stone-200/80 bg-white space-y-3 shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.08)]">
          <div className="flex items-center gap-1.5 text-[11px] text-ink-500 bg-stone-50 border border-stone-100 rounded-xl px-2.5 py-1.5">
            <MapPin className="w-3.5 h-3.5 text-brand-500 shrink-0" />
            <span className="truncate font-medium">{cart?.delivery_address}</span>
          </div>
          <div className="flex items-center justify-between text-base font-extrabold tabular-nums">
            <span>Total</span>
            <span>₹{cart?.total}</span>
          </div>
          {!preview && (
            <button
              onClick={() => handlePreview()}
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-brand-500 to-brand-600 hover:from-brand-600 hover:to-brand-700 disabled:opacity-60 text-white text-sm font-bold shadow-glow transition active:scale-[0.99]"
            >
              {loading ? "Validating safety..." : "Preview Order"}
            </button>
          )}
        </div>
      )}
    </aside>
  );
};
