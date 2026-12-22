import React, { useCallback, useEffect, useState } from "react";
import { Compass, MessageSquareText, Package, ShoppingBag, User as UserIcon, UtensilsCrossed } from "lucide-react";
import { api, getStoredToken, setStoredToken } from "./api";
import { AuthView } from "./components/AuthView";
import { BrowseView } from "./components/BrowseView";
import { CartPanel } from "./components/CartPanel";
import { ChatView } from "./components/ChatView";
import { OrdersView } from "./components/OrdersView";
import { ProfileModal } from "./components/ProfileModal";
import type { CartData, OrderData, PreferencesSummary, User } from "./types";

type Tab = "chat" | "browse" | "orders";

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [llmConfigured, setLlmConfigured] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  const [cart, setCart] = useState<CartData | null>(null);
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [prefs, setPrefs] = useState<PreferencesSummary | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);

  const refreshAll = useCallback(async () => {
    try {
      const [c, o, p] = await Promise.all([api.getCart(), api.listOrders(), api.getProfile()]);
      setCart(c);
      setOrders(o.orders);
      setPrefs(p.preferences);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    api.health().then((h) => setLlmConfigured(h.llm_configured)).catch(() => {});
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api
      .getProfile()
      .then((res) => {
        setUser(res.user);
        setPrefs(res.preferences);
        return refreshAll();
      })
      .catch(() => setStoredToken(null))
      .finally(() => setCheckingAuth(false));
  }, [refreshAll]);

  const handleAuthenticated = async (u: User) => {
    setUser(u);
    await refreshAll();
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setShowProfile(false);
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-cream text-ink-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="h-screen flex flex-col bg-cream overflow-hidden">
      {/* Top Navbar */}
      <header className="h-16 bg-white border-b border-stone-200/80 px-4 md:px-6 flex items-center justify-between shrink-0 z-20">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-brand-500 text-white flex items-center justify-center shadow-sm">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-extrabold tracking-tight leading-none">Twiggy Genie</h1>
            <p className="text-[11px] text-ink-500 mt-0.5">{user.city} · {user.diet}</p>
          </div>
        </div>

        <nav className="flex items-center gap-1 bg-stone-100 p-1 rounded-xl">
          {[
            { id: "chat", label: "Genie", icon: MessageSquareText },
            { id: "browse", label: "Browse", icon: Compass },
            { id: "orders", label: "Orders", icon: Package },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as Tab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  active ? "bg-white text-brand-600 shadow-sm" : "text-ink-500 hover:text-ink-900"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowMobileCart(true)}
            className="lg:hidden relative p-2 rounded-xl bg-brand-50 text-brand-600"
          >
            <ShoppingBag className="w-4 h-4" />
            {cart && cart.item_count > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 bg-brand-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                {cart.item_count}
              </span>
            )}
          </button>
          <button
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-stone-200 hover:border-brand-300 bg-white text-xs font-semibold text-ink-800 transition"
          >
            <UserIcon className="w-3.5 h-3.5 text-brand-500" />
            <span className="hidden sm:inline max-w-[110px] truncate">{user.name}</span>
          </button>
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 min-w-0 h-full overflow-hidden">
          {tab === "chat" && (
            <ChatView
              user={user}
              llmConfigured={llmConfigured}
              onCartUpdate={setCart}
              onOrderUpdate={(o) => {
                setOrders((prev) => {
                  const idx = prev.findIndex((x) => x.order_id === o.order_id);
                  if (idx >= 0) {
                    const next = [...prev];
                    next[idx] = o;
                    return next;
                  }
                  return [o, ...prev];
                });
              }}
            />
          )}
          {tab === "browse" && <BrowseView user={user} onCartUpdate={setCart} />}
          {tab === "orders" && <OrdersView orders={orders} preferences={prefs} onRefresh={refreshAll} />}
        </main>

        {/* Desktop Live Cart */}
        <div className="hidden lg:block w-[340px] shrink-0 h-full">
          <CartPanel
            cart={cart}
            onCartChange={setCart}
            onOrderPlaced={(o) => {
              setOrders((prev) => [o, ...prev]);
              setTab("orders");
            }}
          />
        </div>
      </div>

      {/* Mobile Cart Drawer */}
      {showMobileCart && (
        <div className="fixed inset-0 bg-ink-900/40 z-40 flex justify-end lg:hidden" onClick={() => setShowMobileCart(false)}>
          <div className="w-full max-w-xs h-full bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <CartPanel
              cart={cart}
              onCartChange={setCart}
              onOrderPlaced={(o) => {
                setOrders((prev) => [o, ...prev]);
                setShowMobileCart(false);
                setTab("orders");
              }}
            />
          </div>
        </div>
      )}

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={async (updated) => {
            setUser(updated);
            await refreshAll();
          }}
          onLogout={handleLogout}
        />
      )}
    </div>
  );
}

export default App;
