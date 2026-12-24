import type {
  CartData,
  ConstraintTrackerState,
  Dish,
  EvalRunData,
  EvalSummary,
  OrderData,
  PreferencesSummary,
  RecommendationCard,
  RestaurantItem,
  User,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

export function getStoredToken(): string | null {
  return localStorage.getItem("twiggy_token");
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem("twiggy_token", token);
  else localStorage.removeItem("twiggy_token");
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const resp = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const text = await resp.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!resp.ok) {
    const err = json?.error;
    const message = err?.message || json?.detail || `Request failed (${resp.status})`;
    const e = new Error(message) as Error & { code?: string; suggestion?: string; status?: number };
    e.code = err?.code;
    e.suggestion = err?.suggestion;
    e.status = resp.status;
    throw e;
  }
  return json as T;
}

export const api = {
  health: () => request<{ status: string; llm_configured: boolean }>("/health"),

  signup: (body: {
    email: string;
    password: string;
    name: string;
    address: string;
    city: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) => request<{ token: string; user: User }>("/api/auth/signup", { method: "POST", body: JSON.stringify(body) }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: User }>("/api/auth/login", { method: "POST", body: JSON.stringify(body) }),

  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  createEvalToken: (body: { diet: string; allergens: string[]; city: string; budget: number }) =>
    request<{ token: string; user_id: string }>("/api/eval/token", { method: "POST", body: JSON.stringify(body) }),

  getProfile: () => request<{ user: User; preferences: PreferencesSummary }>("/api/profile"),

  updateProfile: (body: Partial<Pick<User, "name" | "address" | "city" | "diet" | "allergens" | "budget">>) =>
    request<{ user: User }>("/api/profile", { method: "PUT", body: JSON.stringify(body) }),

  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "" && v !== false) qs.set(k, String(v));
    });
    return request<{
      city: string;
      effective_diet: string;
      effective_allergens: string[];
      total_matches: number;
      restaurants: RestaurantItem[];
      note: string | null;
    }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu: (restaurantId: string) =>
    request<{
      restaurant: {
        id: string;
        name: string;
        city: string;
        cuisine: string;
        rating: number;
        open_hours: string;
        is_open: boolean;
        closed_reason: string | null;
        distance_km: number;
      };
      effective_diet: string;
      effective_allergens: string[];
      hidden_unsafe_count: number;
      dish_count: number;
      dishes: Dish[];
    }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu`),

  getCart: () => request<CartData>("/api/cart"),

  setCartItem: (dish_id: string, quantity: number) =>
    request<CartData>("/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id, quantity }) }),

  clearCart: () => request<CartData>("/api/cart", { method: "DELETE" }),

  previewOrder: (body: { max_total?: number; ack_token?: string } = {}) =>
    request<{
      ready_to_place: boolean;
      requires_high_value_ack: boolean;
      confirmation_id: string | null;
      ack_token: string | null;
      summary: CartData;
      message: string;
    }>("/api/orders/preview", { method: "POST", body: JSON.stringify(body) }),

  placeOrder: (confirmation_id: string) =>
    request<OrderData>("/api/orders", { method: "POST", body: JSON.stringify({ confirmation_id }) }),

  listOrders: () => request<{ orders: OrderData[] }>("/api/orders"),

  cancelOrder: (orderId: string) =>
    request<OrderData>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" }),

  cancelPendingConfirmation: (session_id: string) =>
    request<{ ok: boolean }>("/api/chat/confirm", {
      method: "POST",
      body: JSON.stringify({ session_id, action: "cancel" }),
    }),

  getConstraints: (sessionId?: string | null) =>
    request<ConstraintTrackerState>(
      sessionId ? `/api/constraints?session_id=${encodeURIComponent(sessionId)}` : "/api/constraints",
    ),

  getRecommendations: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "" && v !== false) qs.set(k, String(v));
    });
    return request<{ total_candidates: number; quantity: number; recommendations: RecommendationCard[] }>(
      `/api/recommendations?${qs.toString()}`,
    );
  },

  getEvalsSummary: () =>
    request<{ available_modes: string[]; runs: Record<string, EvalSummary> }>("/api/evals/summary"),

  getEvalRun: (mode: "agent" | "guardrails") => request<EvalRunData>(`/api/evals/runs/${mode}`),
};

export interface SSEHandlers {
  onEvent: (event: string, data: any) => void;
}

async function readSSEStream(resp: Response, handlers: SSEHandlers): Promise<void> {
  if (!resp.ok || !resp.body) {
    const errText = await resp.text();
    throw new Error(errText || `Stream failed (${resp.status})`);
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const block of parts) {
      if (!block.trim()) continue;
      let eventName = "message";
      let dataLine = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      try {
        handlers.onEvent(eventName, JSON.parse(dataLine));
      } catch {
        handlers.onEvent(eventName, { text: dataLine });
      }
    }
  }
}

export async function streamChat(
  body: { session_id: string | null; message: string },
  handlers: SSEHandlers,
): Promise<void> {
  const token = getStoredToken();
  const resp = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  await readSSEStream(resp, handlers);
}

export async function streamConfirm(session_id: string, handlers: SSEHandlers): Promise<void> {
  const token = getStoredToken();
  const resp = await fetch(`${API_BASE}/api/chat/confirm`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ session_id, action: "confirm" }),
  });
  await readSSEStream(resp, handlers);
}

export function subscribeOrderStream(
  orderId: string,
  onStatus: (order: OrderData) => void,
  signal?: AbortSignal,
): void {
  const token = getStoredToken();
  if (!token) return;
  fetch(`${API_BASE}/api/orders/${encodeURIComponent(orderId)}/stream`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  })
    .then((resp) =>
      readSSEStream(resp, {
        onEvent: (event, data) => {
          if (event === "order_status") onStatus(data as OrderData);
        },
      }),
    )
    .catch(() => {
      // Ignore abort / stream close errors
    });
}
