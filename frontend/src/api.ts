import type {
  CartData,
  CartRecoveryData,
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
  else {
    localStorage.removeItem("twiggy_token");
    localStorage.removeItem("twiggy_active_session_id");
  }
}

export function getStoredSessionId(): string | null {
  return localStorage.getItem("twiggy_active_session_id");
}

export function setStoredSessionId(sessionId: string | null): void {
  if (sessionId) localStorage.setItem("twiggy_active_session_id", sessionId);
  else localStorage.removeItem("twiggy_active_session_id");
}

export function getGroupParticipantToken(): string | null {
  return localStorage.getItem("twiggy_group_owner_token");
}

export function setGroupParticipantToken(token: string): void {
  localStorage.setItem("twiggy_group_owner_token", token);
}

export const SESSION_EXPIRED_EVENT = "twiggy:session-expired";

function handleUnauthorized(status: number, hadToken: boolean, path?: string): void {
  if (status !== 401 || !hadToken) return;
  if (path && (path.startsWith("/api/auth/login") || path.startsWith("/api/auth/signup"))) return;
  setStoredToken(null);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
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
    handleUnauthorized(resp.status, Boolean(token), path);
    const err = json?.error;
    const message =
      resp.status === 401 && token && !path.startsWith("/api/auth/login")
        ? "Your session has expired. Please sign in again."
        : err?.message || json?.detail || `Request failed (${resp.status})`;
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

  getCartRecovery: (sessionId?: string | null) =>
    request<CartRecoveryData>(
      `/api/cart/recovery${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ""}`,
    ),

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

  getChatSession: (sessionId: string) =>
    request<{
      session: {
        id: string;
        title: string;
        has_pending_confirmation: boolean;
        requires_high_value_ack: boolean;
        pending_summary: CartData | null;
      };
      messages: Array<{
        id: string;
        role: "user" | "assistant";
        content: string;
        tool_trace: any[];
        meta: Record<string, any>;
      }>;
    }>(`/api/chat/sessions/${encodeURIComponent(sessionId)}`),

  getTimeOfDaySuggestions: () =>
    request<{
      slot: string;
      hour_ist: number;
      label: string;
      suggested_prompt: string;
      recommendations: RecommendationCard[];
    }>("/api/suggestions/time-of-day"),

  getWeatherSuggestions: () =>
    request<{
      source: string;
      mood: string;
      weather: { temperature_c: number; precipitation_mm: number; is_rainy: boolean } | null;
      label: string;
      suggested_prompt: string;
      recommendations: RecommendationCard[];
    }>("/api/suggestions/weather"),

  listMyGroups: () => request<{ groups: any[] }>("/api/groups"),

  createGroup: (restaurant_id: string, title: string) =>
    request<any>("/api/groups", { method: "POST", body: JSON.stringify({ restaurant_id, title }) }),

  getGroup: (code: string) => {
    const pt = getGroupParticipantToken();
    return request<any>(`/api/groups/${encodeURIComponent(code)}`, {
      headers: pt ? { "X-Participant-Token": pt } : undefined,
    });
  },

  addGroupItem: (code: string, participant_name: string, dish_id: string, quantity: number) => {
    const pt = getGroupParticipantToken();
    return request<any>(`/api/groups/${encodeURIComponent(code)}/items`, {
      method: "POST",
      headers: pt ? { "X-Participant-Token": pt } : undefined,
      body: JSON.stringify({ participant_name, dish_id, quantity, participant_token: pt || undefined }),
    }).then((res) => {
      if (res?.participant_token) setGroupParticipantToken(res.participant_token);
      return res;
    });
  },

  removeGroupItem: (code: string, item_id: string) => {
    const pt = getGroupParticipantToken();
    return request<any>(`/api/groups/${encodeURIComponent(code)}/items/${encodeURIComponent(item_id)}`, {
      method: "DELETE",
      headers: pt ? { "X-Participant-Token": pt } : undefined,
    });
  },

  reopenGroup: (code: string) =>
    request<any>(`/api/groups/${encodeURIComponent(code)}/reopen`, { method: "POST" }),

  prepareGroupCheckout: (code: string) =>
    request<any>(`/api/groups/${encodeURIComponent(code)}/prepare-checkout`, { method: "POST" }),

  getMcpInfo: () => request<any>("/api/mcp/info"),

  testMcpConnection: () => request<any>("/api/mcp/test-connection", { method: "POST" }),

  verifyMcpFull: () => request<any>("/api/mcp/verify-full", { method: "POST" }),

  listInjectionFixtures: () => request<{ count: number; fixtures: any[] }>("/api/security/injections"),

  runInjectionTest: (restaurant_id: string) =>
    request<any>("/api/security/injections/test", {
      method: "POST",
      body: JSON.stringify({ restaurant_id }),
    }),

  getOrderReceipt: (orderId: string) =>
    request<{ order_id: string; recorded: boolean; message?: string; receipt: any | null }>(
      `/api/orders/${encodeURIComponent(orderId)}/receipt`,
    ),

  getStudioMetadata: () => request<any>("/api/trust-studio/metadata"),

  getStudioExample: () => request<any>("/api/trust-studio/example"),

  randomizeStudioScenario: (seed?: number | null) =>
    request<any>("/api/trust-studio/randomize", {
      method: "POST",
      body: JSON.stringify({ seed: seed ?? null }),
    }),

  previewStudioPrompt: (scenario: any) =>
    request<any>("/api/trust-studio/preview-prompt", {
      method: "POST",
      body: JSON.stringify(scenario),
    }),

  checkStudioReference: (scenario: any) =>
    request<any>("/api/trust-studio/reference", {
      method: "POST",
      body: JSON.stringify(scenario),
    }),

  compareStudioScenarios: (baseline: any, modified: any, signal?: AbortSignal) =>
    request<any>("/api/trust-studio/compare", {
      method: "POST",
      body: JSON.stringify({ baseline, modified }),
      signal,
    }),

  runStudioLive: (scenario: any, idempotency_key?: string) =>
    request<any>("/api/trust-studio/run", {
      method: "POST",
      body: JSON.stringify({ scenario, idempotency_key }),
    }),

  runStudioLiveStream: async (
    scenario: any,
    idempotency_key: string,
    handlers: SSEHandlers,
  ): Promise<void> => {
    const token = getStoredToken();
    const resp = await fetch(`${API_BASE}/api/trust-studio/run-stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ scenario, idempotency_key }),
    });
    await readSSEStream(resp, handlers, Boolean(token));
  },

  runStudioChaos: (
    scenario: any,
    event: string,
    idempotency_key?: string,
    use_compatible_fixture = false,
    signal?: AbortSignal,
  ) =>
    request<any>("/api/trust-studio/chaos", {
      method: "POST",
      body: JSON.stringify({ scenario, event, idempotency_key, use_compatible_fixture }),
      signal,
    }),

  downloadStudioReceiptHtml: async (receiptId: string): Promise<void> => {
    const token = getStoredToken();
    const resp = await fetch(`${API_BASE}/api/trust-studio/receipts/${encodeURIComponent(receiptId)}/export`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) {
      handleUnauthorized(resp.status, Boolean(token));
      throw new Error(`Export failed (${resp.status})`);
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `twiggy-receipt-${receiptId}.html`;
    a.click();
    URL.revokeObjectURL(url);
  },
};

export interface SSEHandlers {
  onEvent: (event: string, data: any) => void;
}

async function readSSEStream(resp: Response, handlers: SSEHandlers, hadToken = false): Promise<void> {
  if (!resp.ok || !resp.body) {
    if (resp.status === 401 && hadToken) {
      handleUnauthorized(resp.status, true);
      throw new Error("Your session has expired. Please sign in again.");
    }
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
  await readSSEStream(resp, handlers, Boolean(token));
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
  await readSSEStream(resp, handlers, Boolean(token));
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
      readSSEStream(
        resp,
        {
          onEvent: (event, data) => {
            if (event === "order_status") onStatus(data as OrderData);
          },
        },
        true,
      ),
    )
    .catch(() => {
      // Ignore abort / stream close errors
    });
}
