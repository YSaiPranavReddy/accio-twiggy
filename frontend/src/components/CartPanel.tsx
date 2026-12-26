import React, { useState } from "react";
import { AlertTriangle, ChevronsRight, Clock, MapPin, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { api } from "../api";
import type { CartData, ConstraintTrackerState, OrderData } from "../types";

interface Props {
  cart: CartData | null;
  constraints?: ConstraintTrackerState | null;
  onCartChange: (cart: CartData) => void;
  onOrderPlaced: (order: OrderData) => void;
  onCollapse?: () => void;
}

export const CartPanel: React.FC<Props> = ({ cart, onCartChange, onOrderPlaced, onCollapse }) => {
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
    <aside className="bg-[#fafaf8] border-l border-silver-200 flex flex-col h-full w-full">
      <div className="px-4 py-4 border-b border-silver-200/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse cart"
              className="hidden lg:inline-flex items-center justify-center w-7 h-7 rounded-lg border border-silver-200 hover:border-gold-400 bg-white hover:bg-gold-50 text-silver-500 hover:text-forest-900 transition shrink-0"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
          )}
          <div className="w-8 h-8 rounded-lg bg-forest-50 border border-forest-200/70 text-forest-800 flex items-center justify-center shrink-0">
            <ShoppingBag className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-[11px] font-bold tracking-[0.12em] uppercase text-forest-900 leading-none">
              Live Cart
            </h2>
            <p className="text-[10.5px] text-silver-500 mt-1 tabular-nums">
              {cart?.item_count ? `${cart.item_count} item(s) · ~${cart.eta_minutes}m` : "Empty"}
            </p>
          </div>
        </div>
        {items.length > 0 && (
          <button
            onClick={clearAll}
            disabled={loading}
            className="text-[11px] text-silver-500 hover:text-[#8c2d2d] flex items-center gap-1 transition"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin px-5 py-4 space-y-3">
        {items.length === 0 ? (
          <div className="text-center py-10 px-4">
            <div className="w-12 h-12 rounded-2xl bg-gold-50 border border-gold-200/80 text-gold-600 flex items-center justify-center mx-auto mb-3">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <p className="font-serif text-lg font-semibold text-forest-900">Your table is empty</p>
            <p className="text-[11px] text-silver-500 mt-1 leading-relaxed">
              Ask Genie for a curated dish, or browse kitchens safely.
            </p>
          </div>
        ) : (
          <>
            {cart?.restaurant_name && (
              <div className="text-xs font-bold text-forest-900 pb-2 border-b border-silver-200/80 flex items-center justify-between">
                <span>{cart.restaurant_name}</span>
                <span className="text-[11px] font-medium text-silver-500 flex items-center gap-1 tabular-nums">
                  <Clock className="w-3 h-3 text-gold-600" /> {cart.eta_minutes}m
                </span>
              </div>
            )}

            {items.map((item) => (
              <div
                key={item.dish_id}
                className="flex items-start justify-between gap-3 py-2 border-b border-silver-100 last:border-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-[2px] border flex items-center justify-center shrink-0 ${
                        item.veg_type === "veg"
                          ? "border-forest-600"
                          : item.veg_type === "egg"
                            ? "border-gold-600"
                            : "border-[#8c2d2d]"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          item.veg_type === "veg"
                            ? "bg-forest-600"
                            : item.veg_type === "egg"
                              ? "bg-gold-600"
                              : "bg-[#8c2d2d]"
                        }`}
                      />
                    </span>
                    <p className="text-[13px] font-semibold text-forest-950 truncate">{item.name}</p>
                  </div>
                  <p className="text-[10.5px] text-silver-500 mt-0.5 tabular-nums">
                    ₹{item.unit_price} each · {item.dish_id}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <div className="flex items-center border border-silver-200 rounded-lg overflow-hidden bg-white">
                    <button
                      onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                      disabled={loading}
                      className="p-1.5 hover:bg-gold-50 text-forest-900 transition"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-2.5 text-xs font-bold tabular-nums text-forest-950">{item.quantity}</span>
                    <button
                      onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                      disabled={loading}
                      className="p-1.5 hover:bg-gold-50 text-forest-900 transition"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                  <span className="text-xs font-bold text-forest-900 tabular-nums">₹{item.line_total}</span>
                </div>
              </div>
            ))}

            {cart?.warnings && cart.warnings.length > 0 && (
              <div className="bg-gold-50 border border-gold-300 rounded-xl p-3 space-y-1">
                {cart.warnings.map((w, i) => (
                  <p key={i} className="text-[11px] text-gold-700 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-gold-600 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </>
        )}

        {error && (
          <div className="bg-[#faf0f0] border border-[#e3c3c3] rounded-xl p-3 text-xs text-[#7b2626] font-medium">
            {error}
          </div>
        )}

        {preview && (
          <div
            className={`rounded-xl p-3.5 border text-xs space-y-2.5 ${
              preview.requires_high_value_ack
                ? "bg-gold-50 border-gold-300 text-gold-700"
                : "bg-forest-50 border-forest-200 text-forest-900"
            }`}
          >
            <p className="font-bold tracking-wide uppercase text-[10px]">
              {preview.requires_high_value_ack ? "High-Value Verification (>₹2,000)" : "Ready to Confirm"}
            </p>
            <p className="text-[11.5px] leading-relaxed">{preview.message}</p>
            {preview.requires_high_value_ack && preview.ack_token ? (
              <button
                onClick={() => handlePreview(preview.ack_token!)}
                disabled={loading}
                className="w-full py-2 rounded-lg bg-gold-600 hover:bg-gold-700 text-white font-bold text-[11px] tracking-wider uppercase transition"
              >
                Acknowledge &amp; Proceed
              </button>
            ) : (
              <button
                onClick={handlePlace}
                disabled={loading}
                className="w-full py-2.5 rounded-lg bg-forest-900 hover:bg-forest-800 border border-gold-400/50 text-gold-200 font-bold text-[11px] tracking-wider uppercase transition"
              >
                Confirm &amp; Place · ₹{cart?.total}
              </button>
            )}
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div className="p-5 border-t border-gold-200/70 bg-white space-y-3">
          <div className="flex items-center gap-1.5 text-[11px] text-silver-600 bg-silver-50 border border-silver-200 rounded-xl px-3 py-1.5">
            <MapPin className="w-3.5 h-3.5 text-gold-600 shrink-0" />
            <span className="truncate font-medium">{cart?.delivery_address}</span>
          </div>
          <div className="flex items-baseline justify-between tabular-nums">
            <span className="text-[11px] font-bold tracking-[0.14em] uppercase text-gold-700">Subtotal</span>
            <span className="font-serif text-2xl font-semibold text-forest-950">₹{cart?.total}</span>
          </div>
          {!preview && (
            <button
              onClick={() => handlePreview()}
              disabled={loading}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-forest-950 via-forest-900 to-forest-800 hover:from-forest-900 hover:to-forest-700 border border-gold-400/55 disabled:opacity-60 text-gold-200 text-[11px] font-bold tracking-[0.14em] uppercase shadow-glow transition active:scale-[0.99]"
            >
              {loading ? "Validating safety..." : "Preview Order"}
            </button>
          )}
        </div>
      )}
    </aside>
  );
};
