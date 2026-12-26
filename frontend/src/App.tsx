import React, { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  Compass,
  MessageSquareText,
  Package,
  ShoppingBag,
  User as UserIcon,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { api, getStoredToken, setStoredToken } from "./api";
import { AuthView } from "./components/AuthView";
import { BrowseView } from "./components/BrowseView";
import { CartPanel } from "./components/CartPanel";
import { ChatView } from "./components/ChatView";
import { EvalsView } from "./components/EvalsView";
import { GroupOrderView } from "./components/GroupOrderView";
import { OrdersView } from "./components/OrdersView";
import { ProfileModal } from "./components/ProfileModal";
import type { CartData, ConstraintTrackerState, OrderData, PreferencesSummary, User } from "./types";

type Tab = "chat" | "browse" | "groups" | "orders" | "evals";

function initialTabFromUrl(): Tab {
  if (typeof window !== "undefined") {
    if (window.location.pathname.startsWith("/evals")) return "evals";
    if (window.location.pathname.startsWith("/group/")) return "groups";
  }
  return "chat";
}

function initialGroupCodeFromUrl(): string | null {
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/group/")) {
    return window.location.pathname.slice("/group/".length).split("/")[0] || null;
  }
  return null;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [llmConfigured, setLlmConfigured] = useState(true);
  const [tab, setTab] = useState<Tab>(initialTabFromUrl);
  const [cart, setCart] = useState<CartData | null>(null);
  const [constraints, setConstraints] = useState<ConstraintTrackerState | null>(null);
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [prefs, setPrefs] = useState<PreferencesSummary | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);

  const navigateTab = (next: Tab) => {
    setTab(next);
    if (typeof window !== "undefined") {
      const target = next === "evals" ? "/evals" : "/";
      if (window.location.pathname !== target) {
        window.history.pushState({}, "", target);
      }
    }
  };

  useEffect(() => {
    const onPop = () => setTab(initialTabFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [c, o, p, cons] = await Promise.all([
        api.getCart(),
        api.listOrders(),
        api.getProfile(),
        api.getConstraints(),
      ]);
      setCart(c);
      setOrders(o.orders);
      setPrefs(p.preferences);
      setConstraints(cons);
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
    setConstraints(null);
    setOrders([]);
    setPrefs(null);
    setShowProfile(false);
    navigateTab("chat");
  };

  // Allow direct unauthenticated viewing of /group/<code> shared links (friends join without signup!)
  if (!user && tab === "groups") {
    return (
      <div className="h-screen flex flex-col bg-cream overflow-hidden">
        <header className="h-16 bg-white border-b border-stone-200/80 px-4 md:px-6 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-brand-500 text-white flex items-center justify-center shadow-sm">
              <UtensilsCrossed className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold tracking-tight leading-none">Twiggy Genie</h1>
              <p className="text-[11px] text-ink-500 mt-0.5">Shared Group Order</p>
            </div>
          </div>
          <button
            onClick={() => navigateTab("chat")}
            className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
          >
            Open Genie App
          </button>
        </header>
        <main className="flex-1 min-h-0 overflow-hidden">
          <GroupOrderView user={null} initialCode={initialGroupCodeFromUrl()} />
        </main>
      </div>
    );
  }

  // Allow direct unauthenticated viewing of /evals dashboard (great for judges!)
  if (!user && tab === "evals") {
    return (
      <div className="h-screen flex flex-col bg-cream overflow-hidden">
        <header className="h-16 bg-white border-b border-stone-200/80 px-4 md:px-6 flex items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-brand-500 text-white flex items-center justify-center shadow-sm">
              <UtensilsCrossed className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold tracking-tight leading-none">Twiggy Genie</h1>
              <p className="text-[11px] text-ink-500 mt-0.5">Public Evaluation Dashboard</p>
            </div>
          </div>
          <button
            onClick={() => navigateTab("chat")}
            className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
          >
            Open Genie App
          </button>
        </header>
        <main className="flex-1 min-h-0 overflow-hidden">
          <EvalsView />
        </main>
      </div>
    );
  }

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
      <header className="h-16 glass-bar border-b border-stone-200/70 px-4 md:px-6 flex items-center justify-between shrink-0 z-20 sticky top-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white flex items-center justify-center shadow-glow">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-[15px] font-extrabold tracking-tight leading-none">Twiggy Genie</h1>
            <p className="text-[11px] text-ink-500 mt-1 flex items-center gap-1.5">
              <span>{user.city}</span>
              <span className="w-1 h-1 rounded-full bg-stone-300" />
              <span className="font-semibold text-emerald-700 capitalize">{user.diet}</span>
            </p>
          </div>
        </div>

        <nav className="flex items-center gap-1 bg-stone-100/90 p-1 rounded-2xl border border-stone-200/60">
          {[
            { id: "chat", label: "Genie", icon: MessageSquareText },
            { id: "browse", label: "Browse", icon: Compass },
            { id: "groups", label: "Groups", icon: Users },
            { id: "orders", label: "Orders", icon: Package },
            { id: "evals", label: "Evals", icon: BarChart3 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigateTab(item.id as Tab)}
                className={`inline-flex items-center gap-1.5 px-3 md:px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                  active
                    ? "bg-white text-brand-600 shadow-soft"
                    : "text-ink-500 hover:text-ink-900 hover:bg-white/50"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          {tab !== "evals" && (
            <button
              onClick={() => setShowMobileCart(true)}
              className="lg:hidden relative p-2 rounded-xl bg-brand-50 text-brand-600 border border-brand-200/70"
            >
              <ShoppingBag className="w-4 h-4" />
              {cart && cart.item_count > 0 && (
                <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-brand-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center shadow-sm tabular-nums">
                  {cart.item_count}
                </span>
              )}
            </button>
          )}
          <button
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-stone-200 hover:border-brand-300 hover:shadow-soft bg-white text-xs font-semibold text-ink-800 transition"
          >
            <div className="w-5 h-5 rounded-full bg-brand-100 text-brand-600 flex items-center justify-center text-[10px] font-extrabold">
              {(user.name || "U").charAt(0).toUpperCase()}
            </div>
            <span className="hidden sm:inline max-w-[110px] truncate">{user.name}</span>
          </button>
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 min-w-0 h-full overflow-hidden relative">
          {/* Keep ChatView mounted across tab switches so messages, session, & SSE streams never vanish */}
          <div className={tab === "chat" ? "h-full" : "hidden"}>
            <ChatView
              key={user.id}
              user={user}
              llmConfigured={llmConfigured}
              onCartUpdate={setCart}
              onConstraintsUpdate={setConstraints}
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
          </div>
          {tab === "browse" && <BrowseView user={user} onCartUpdate={setCart} />}
          {tab === "groups" && <GroupOrderView user={user} initialCode={initialGroupCodeFromUrl()} onCartLoaded={setCart} />}
          {tab === "orders" && <OrdersView orders={orders} preferences={prefs} onRefresh={refreshAll} />}
          {tab === "evals" && <EvalsView />}
        </main>

        {/* Desktop Constraint Tracker + Live Cart (hidden on full-width /evals dashboard) */}
        {tab !== "evals" && (
          <div className="hidden lg:block w-[360px] shrink-0 h-full">
            <CartPanel
              cart={cart}
              constraints={constraints}
              onCartChange={setCart}
              onOrderPlaced={(o) => {
                setOrders((prev) => [o, ...prev]);
                navigateTab("orders");
              }}
            />
          </div>
        )}
      </div>

      {/* Mobile Cart Drawer */}
      {showMobileCart && (
        <div className="fixed inset-0 bg-ink-900/40 z-40 flex justify-end lg:hidden" onClick={() => setShowMobileCart(false)}>
          <div className="w-full max-w-xs h-full bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <CartPanel
              cart={cart}
              constraints={constraints}
              onCartChange={setCart}
              onOrderPlaced={(o) => {
                setOrders((prev) => [o, ...prev]);
                setShowMobileCart(false);
                navigateTab("orders");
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
