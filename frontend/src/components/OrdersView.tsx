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
    <div className="p-5 md:p-6 overflow-y-auto h-full scrollbar-thin space-y-6">
      {preferences && preferences.order_count > 0 && (
        <div className="bg-gradient-to-r from-brand-50 to-orange-50 border border-orange-100 rounded-2xl p-4">
          <p className="text-xs font-bold text-brand-700 flex items-center gap-1.5 mb-2">
            <Heart className="w-3.5 h-3.5" /> Preference Memory ({preferences.order_count} past orders)
          </p>
          <div className="flex flex-wrap gap-2">
            {preferences.favorite_restaurants.map((r) => (
              <span key={r.restaurant_id} className="bg-white border border-orange-200 px-3 py-1 rounded-full text-xs font-semibold text-ink-800">
                {r.name} ({r.orders}×)
              </span>
            ))}
          </div>
        </div>
      )}

      {orders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-stone-200 py-14 text-center">
          <Package className="w-10 h-10 text-stone-300 mx-auto mb-2" />
          <p className="font-bold text-ink-700">No orders placed yet</p>
          <p className="text-xs text-ink-500 mt-1">Place your first order via Genie or the Cart panel.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((o) => (
            <div key={o.order_id}>
              <OrderCardInline order={o} onCancel={handleCancel} />
              <div className="mt-1 px-2 text-[11px] text-ink-500 flex flex-wrap gap-x-3">
                <span>ID: {o.order_id}</span>
                <span>{o.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(", ")}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
