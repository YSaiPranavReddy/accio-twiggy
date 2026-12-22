export interface User {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  budget: number;
  is_eval: boolean;
}

export interface PreferencesSummary {
  order_count: number;
  favorite_restaurants: Array<{ restaurant_id: string; name: string; orders: number }>;
  frequent_dishes: Array<{ dish_id: string; name: string; restaurant_id: string; times_ordered: number }>;
}

export interface Dish {
  id: string;
  restaurant_id?: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
}

export interface RestaurantItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  open_hours: string;
  is_open: boolean;
  distance_km: number;
  min_eta_minutes: number;
  min_price: number;
  matching_dish_count: number;
  sample_dishes: Dish[];
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  eta_minutes: number;
}

export interface CartData {
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  delivery_city: string;
  effective_diet: string;
  effective_allergens: string[];
  max_total_cap: number | null;
  warnings: string[];
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  veg_type: string;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderData {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  delivery_city: string;
  placed_at: string;
  cancelled_at: string | null;
  status: string;
  can_cancel: boolean;
  elapsed_seconds: number;
  remaining_eta_minutes: number;
  progress_pct: number;
  next_stage: string | null;
  next_stage_in_seconds: number | null;
  timeline: Array<{ stage: string; completed: boolean; current?: boolean }>;
  items: OrderItem[];
}

export interface ToolTraceEntry {
  name: string;
  args: Record<string, unknown>;
  result?: Record<string, unknown>;
  latency_ms?: number;
  pending?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_trace: ToolTraceEntry[];
  meta?: Record<string, unknown>;
  order?: OrderData | null;
  pendingConfirmation?: {
    confirmation_id: string | null;
    requires_high_value_ack: boolean;
    summary: CartData | null;
  } | null;
}

export const ALL_CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"] as const;
export const ALL_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export const ALL_DIETS = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-Veg" },
] as const;
