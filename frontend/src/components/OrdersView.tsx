import React, { useEffect } from "react";
import { Heart, Package } from "lucide-react";
import { api } from "../api";
import type { OrderData, PreferencesSummary } from "../types";
import { OrderCardInline } from "./ChatView";

interface Props {
  orders: OrderData[];
  preferences: PreferencesSummary | null;
  onRefresh: () => void;
}

export const OrdersView: React.FC<Props> = ({ orders, preferences, onRefresh }) => {
  useEffect(() => {
    const timer = setInterval(onRefresh, 8000);
    return () => clearInterval(timer);
  }, [onRefresh]);

  const handleCancel = async (orderId: string) => {
    try {
      await api.cancelOrder(orderId);
      onRefresh();
    } catch (err: any) {
      alert(err.message);
    }
  };

  return (
    <div className="p-5 md:p-7 overflow-y-auto h-full scrollbar-thin bg-[#f6f5f0] space-y-6 animate-fade-up">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-gold-700">
            Live Order Tracking
          </p>
          <h2 className="font-serif text-3xl font-semibold text-forest-950 leading-tight mt-0.5">
            Your{" "}
            <span className="relative inline-block italic text-gold-600 font-medium pb-0.5">
              orders
              <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gradient-to-r from-forest-900 via-forest-700 to-silver-400/80 rounded-full" />
            </span>
          </h2>
        </div>

        {preferences && preferences.order_count > 0 && (
          <div className="rounded-2xl bg-gradient-to-br from-[#faf8f2] to-forest-50/40 border border-gold-300/70 p-4 shadow-soft">
            <p className="text-[10px] font-bold tracking-[0.16em] uppercase text-gold-700 flex items-center gap-1.5 mb-2.5 tabular-nums">
              <Heart className="w-3.5 h-3.5 text-gold-600" /> Preference Memory · {preferences.order_count} past orders
            </p>
            <div className="flex flex-wrap gap-2">
              {preferences.favorite_restaurants.map((r) => (
                <span
                  key={r.restaurant_id}
                  className="bg-white border border-gold-200 px-3 py-1 rounded-full text-xs font-semibold text-forest-900 tabular-nums"
                >
                  {r.name} ({r.orders}×)
                </span>
              ))}
            </div>
          </div>
        )}

        {orders.length === 0 ? (
          <div className="bg-[#fdfcf9] rounded-2xl border border-silver-200 py-16 text-center shadow-soft">
            <div className="w-12 h-12 rounded-2xl bg-gold-50 border border-gold-200 text-gold-600 flex items-center justify-center mx-auto mb-3">
              <Package className="w-5 h-5" />
            </div>
            <p className="font-serif text-xl font-semibold text-forest-950">No orders placed yet</p>
            <p className="text-xs text-silver-500 mt-1">Order through Genie or Browse to track live delivery progress.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((o) => (
              <div key={o.order_id}>
                <OrderCardInline order={o} onCancel={handleCancel} />
                <div className="mt-1.5 px-2 text-[11px] text-silver-500 flex flex-wrap gap-x-3 tabular-nums">
                  <span className="font-mono text-[10px] text-gold-700">ID: {o.order_id}</span>
                  <span>{o.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(", ")}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
