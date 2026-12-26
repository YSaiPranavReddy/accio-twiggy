import React, { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  ChevronsLeft,
  Compass,
  MessageSquareText,
  Package,
  ShoppingBag,
  SlidersHorizontal,
  Terminal,
  User as UserIcon,
  Users,
  X,
} from "lucide-react";
import { SESSION_EXPIRED_EVENT, api, getStoredToken, setStoredToken } from "./api";
import { AuthView } from "./components/AuthView";
import { BrandLogo } from "./components/BrandLogo";
import { BrowseView } from "./components/BrowseView";
import { CartPanel } from "./components/CartPanel";
import { ChatView } from "./components/ChatView";
import { ConsoleView } from "./components/ConsoleView";
import { ConstraintTracker } from "./components/ConstraintTracker";
import { EvalsView } from "./components/EvalsView";
import { GroupOrderView } from "./components/GroupOrderView";
import { OrdersView } from "./components/OrdersView";
import { ProfileModal } from "./components/ProfileModal";
import type { CartData, ConstraintTrackerState, OrderData, PreferencesSummary, User } from "./types";

type Tab = "chat" | "browse" | "groups" | "orders" | "console" | "evals";

function initialTabFromUrl(): Tab {
  if (typeof window !== "undefined") {
    if (window.location.pathname.startsWith("/evals")) return "evals";
    if (window.location.pathname.startsWith("/console")) return "console";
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
  const [slowWake, setSlowWake] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState(true);
  const [tab, setTab] = useState<Tab>(initialTabFromUrl);
  const [cart, setCart] = useState<CartData | null>(null);
  const [constraints, setConstraints] = useState<ConstraintTrackerState | null>(null);
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [prefs, setPrefs] = useState<PreferencesSummary | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [showConstraints, setShowConstraints] = useState(false);
  const [cartOpen, setCartOpen] = useState(true);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const navigateTab = useCallback((next: Tab) => {
    setTab(next);
    if (typeof window !== "undefined") {
      const target = next === "evals" ? "/evals" : next === "console" ? "/console" : "/";
      if (window.location.pathname !== target) {
        window.history.pushState({}, "", target);
      }
    }
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setStoredToken(null);
      setUser(null);
      setCart(null);
      setConstraints(null);
      setOrders([]);
      setPrefs(null);
      setShowProfile(false);
      setShowConstraints(false);
      setSessionNotice("Your session has expired. Please sign in again.");
      navigateTab("chat");
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [navigateTab]);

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

  useEffect(() => {
    if (!checkingAuth) {
      setSlowWake(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowWake(true), 1000);
    return () => window.clearTimeout(timer);
  }, [checkingAuth]);

  const handleAuthenticated = async (u: User) => {
    setSessionNotice(null);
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
    setSessionNotice(null);
    setUser(null);
    setCart(null);
    setConstraints(null);
    setOrders([]);
    setPrefs(null);
    setShowProfile(false);
    setShowConstraints(false);
    navigateTab("chat");
  };

  // Public /group/<code> shared link view
  if (!user && tab === "groups") {
    return (
      <div className="h-screen flex flex-col bg-[#f6f5f0] overflow-hidden">
        <header className="h-16 bg-white/95 backdrop-blur-md border-b border-silver-200 px-4 md:px-6 flex items-center justify-between shrink-0 z-20">
          <BrandLogo compact tone="light" subtitle="Shared Group Order" />
          <button
            onClick={() => navigateTab("chat")}
            className="px-4 py-2 rounded-full border border-gold-400/70 bg-forest-900 hover:bg-forest-800 text-gold-200 text-xs font-semibold tracking-wide transition"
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

  // Public /console MCP & Prompt Injection demo view
  if (!user && tab === "console") {
    return (
      <div className="h-screen flex flex-col bg-[#f6f5f0] overflow-hidden">
        <header className="h-16 bg-white/95 backdrop-blur-md border-b border-silver-200 px-4 md:px-6 flex items-center justify-between shrink-0 z-20">
          <BrandLogo compact tone="light" subtitle="MCP & Security Console" />
          <button
            onClick={() => navigateTab("chat")}
            className="px-4 py-2 rounded-full border border-gold-400/70 bg-forest-900 hover:bg-forest-800 text-gold-200 text-xs font-semibold tracking-wide transition"
          >
            Open Genie App
          </button>
        </header>
        <main className="flex-1 min-h-0 overflow-hidden">
          <ConsoleView />
        </main>
      </div>
    );
  }

  // Public /evals dashboard view
  if (!user && tab === "evals") {
    return (
      <div className="h-screen flex flex-col bg-[#f6f5f0] overflow-hidden">
        <header className="h-16 bg-white/95 backdrop-blur-md border-b border-silver-200 px-4 md:px-6 flex items-center justify-between shrink-0 z-20">
          <BrandLogo compact tone="light" subtitle="Evaluation Report" />
          <button
            onClick={() => navigateTab("chat")}
            className="px-4 py-2 rounded-full border border-gold-400/70 bg-forest-900 hover:bg-forest-800 text-gold-200 text-xs font-semibold tracking-wide transition"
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
      <div className="min-h-screen auth-forest-bg flex flex-col items-center justify-center gap-4 text-silver-200 px-6 text-center">
        <BrandLogo subtitle="Preparing your table..." />
        {slowWake && (
          <div className="mt-2 inline-flex flex-col items-center gap-1.5 animate-fade-up">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-gold-200">
              <span className="w-1.5 h-1.5 rounded-full bg-gold-400 animate-pulse" />
              <span>Waking up backend server…</span>
            </div>
            <p className="text-[11px] text-silver-400/90 max-w-xs leading-relaxed">
              Render free tier spins down when idle — cold starts typically take 20–50 seconds.
            </p>
          </div>
        )}
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={handleAuthenticated} sessionNotice={sessionNotice} />;
  }

  return (
    <div className="h-screen flex flex-col bg-[#f6f5f0] overflow-hidden">
      {/* Clean White / Ivory Top Navbar with subtle champagne-gold accent */}
      <header className="h-16 bg-white/95 backdrop-blur-md border-b border-silver-200/90 px-4 md:px-6 flex items-center justify-between shrink-0 z-20 shadow-[0_1px_12px_-4px_rgba(7,22,16,0.06)]">
        <div className="flex items-center gap-4">
          <BrandLogo compact tone="light" subtitle={`${user.city} · ${user.diet}`} />
        </div>

        <nav className="flex items-center gap-1 bg-silver-100/90 border border-silver-200/80 p-1 rounded-full">
          {[
            { id: "chat", label: "Genie", icon: MessageSquareText },
            { id: "browse", label: "Browse", icon: Compass },
            { id: "groups", label: "Groups", icon: Users },
            { id: "orders", label: "Orders", icon: Package },
            { id: "console", label: "Console", icon: Terminal },
            { id: "evals", label: "Evals", icon: BarChart3 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigateTab(item.id as Tab)}
                className={`inline-flex items-center gap-1.5 px-3 md:px-4 py-1.5 rounded-full text-[11px] font-semibold tracking-[0.02em] transition ${
                  active
                    ? "bg-forest-900 border border-gold-400/60 text-gold-200 shadow-soft"
                    : "border border-transparent text-silver-600 hover:text-forest-900 hover:bg-white/70"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? "text-gold-300" : "text-silver-400"}`} />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          {tab !== "evals" && tab !== "console" && (
            <button
              onClick={() => setShowMobileCart(true)}
              className="lg:hidden relative p-2 rounded-full bg-gold-50 text-forest-900 border border-gold-300"
            >
              <ShoppingBag className="w-4 h-4" />
              {cart && cart.item_count > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-forest-900 text-gold-200 border border-gold-400/60 text-[10px] font-bold rounded-full flex items-center justify-center tabular-nums">
                  {cart.item_count}
                </span>
              )}
            </button>
          )}
          <button
            onClick={() => setShowConstraints(true)}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-silver-200 hover:border-gold-400 bg-white hover:bg-gold-50/50 text-xs font-semibold text-forest-900 shadow-soft transition"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-gold-600" />
            <span className="hidden md:inline">Active Constraints</span>
            {constraints && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  constraints.conflict?.has_conflict ? "bg-[#a33333] animate-pulse" : "bg-forest-600"
                }`}
              />
            )}
          </button>
          <button
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-silver-200 hover:border-gold-400 bg-white hover:bg-gold-50/50 text-xs font-semibold text-forest-900 shadow-soft transition"
          >
            <UserIcon className="w-3.5 h-3.5 text-gold-600" />
            <span>Profile</span>
          </button>
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 min-w-0 h-full overflow-hidden relative">
          {/* Keep ChatView mounted across tab switches */}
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
          {tab === "console" && <ConsoleView />}
          {tab === "evals" && <EvalsView />}
        </main>

        {/* Desktop Collapsible Live Cart Rail */}
        {tab !== "evals" && tab !== "console" && (
          cartOpen ? (
            <div className="hidden lg:block w-[360px] shrink-0 h-full transition-all">
              <CartPanel
                cart={cart}
                constraints={constraints}
                onCartChange={setCart}
                onCollapse={() => setCartOpen(false)}
                onOrderPlaced={(o) => {
                  setOrders((prev) => [o, ...prev]);
                  navigateTab("orders");
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              title="Expand Live Cart"
              className="hidden lg:flex flex-col items-center gap-3 w-12 shrink-0 h-full py-4 bg-[#fafaf8] border-l border-silver-200 hover:bg-gold-50/60 transition group"
            >
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-silver-200 group-hover:border-gold-400 bg-white text-silver-500 group-hover:text-forest-900 transition">
                <ChevronsLeft className="w-4 h-4" />
              </span>
              <span className="relative inline-flex items-center justify-center w-8 h-8 rounded-lg bg-forest-50 border border-forest-200/70 text-forest-800">
                <ShoppingBag className="w-4 h-4" />
                {cart && cart.item_count > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-forest-900 text-gold-200 border border-gold-400/60 text-[10px] font-bold rounded-full flex items-center justify-center tabular-nums">
                    {cart.item_count}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-bold tracking-[0.2em] uppercase text-silver-500 [writing-mode:vertical-rl] rotate-180 mt-2">
                Live Cart
              </span>
            </button>
          )
        )}
      </div>

      {/* Mobile Cart Drawer */}
      {showMobileCart && (
        <div
          className="fixed inset-0 bg-forest-950/55 backdrop-blur-xs z-40 flex justify-end lg:hidden"
          onClick={() => setShowMobileCart(false)}
        >
          <div className="w-full max-w-xs h-full bg-[#fafaf8] shadow-2xl" onClick={(e) => e.stopPropagation()}>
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

      {showConstraints && (
        <div
          className="fixed inset-0 bg-forest-950/55 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          onClick={() => setShowConstraints(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl p-[1.5px] bg-gradient-to-br from-gold-300 via-gold-500/75 to-gold-300/60 shadow-card animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="rounded-[22px] bg-[#fdfcf9] overflow-hidden">
              <div className="px-6 py-4 bg-gradient-to-r from-[#f8f5ec] to-[#fdfcf9] border-b border-gold-200/70 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold tracking-[0.2em] uppercase text-gold-700">
                    Live Guardrail State
                  </p>
                  <h2 className="font-serif text-2xl font-semibold text-forest-950 mt-0.5 leading-none">
                    Active <span className="italic text-gold-600 font-medium">constraints</span>
                  </h2>
                </div>
                <button
                  onClick={() => setShowConstraints(false)}
                  className="p-2 rounded-full border border-silver-200 hover:border-gold-400 bg-white text-silver-500 hover:text-forest-900 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ConstraintTracker constraints={constraints} />
            </div>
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
