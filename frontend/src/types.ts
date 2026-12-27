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

export interface RecommendationCheck {
  label: string;
  passed: boolean;
  kind: "diet" | "allergen" | "budget" | "eta" | "spice" | "preference";
}

export interface RecommendationCard {
  rank: number;
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  total_price: number;
  dish_rating: number;
  restaurant_rating: number;
  eta_minutes: number;
  distance_km: number;
  score: number;
  score_breakdown: Record<string, number>;
  checks: RecommendationCheck[];
  why_picked: string;
}

export interface ExecutionTimelineStep {
  step: number;
  label: string;
  status: "done" | "pending" | "blocked";
  detail?: string | null;
}

export interface ConstraintLiveCheck {
  key: string;
  label: string;
  status_text: string;
  satisfied: boolean;
  locked?: boolean;
  over_by?: number;
}

export interface CartRecoveryIssue {
  type: "ALLERGEN_OR_DIET" | "BUDGET_EXCEEDED" | "ETA_EXCEEDED";
  severity: "critical" | "hard" | "soft" | "warning";
  over_by?: number;
  message: string;
}

export interface CartRecoverySuggestion {
  id: string;
  issue_type: "ALLERGEN_OR_DIET" | "BUDGET_EXCEEDED" | "ETA_EXCEEDED";
  action: "replace_item" | "remove_item" | "switch_restaurant";
  label: string;
  description: string;
  new_total: number;
  savings: number;
  eta_minutes?: number;
  remove_dish_id: string | null;
  add_dish_id: string | null;
  add_quantity: number;
  fits_budget?: boolean;
  restaurant_name: string;
}

export interface CartRecoveryData {
  has_issues: boolean;
  issues: CartRecoveryIssue[];
  suggestions: CartRecoverySuggestion[];
  cart_total: number;
  cart_eta_minutes?: number;
  effective_budget: number;
  budget_is_hard?: boolean;
  max_eta?: number | null;
}

export interface ConstraintConflict {
  has_conflict: boolean;
  message: string;
  suggestions: string[];
}

export interface ConstraintTrackerState {
  diet: string;
  diet_locked: boolean;
  allergens: string[];
  allergens_locked: boolean;
  profile_allergens: string[];
  max_budget: number;
  budget_is_hard: boolean;
  spice_preference: string | null;
  min_spice: number | null;
  max_eta: number | null;
  target_quantity: number;
  cuisine: string | null;
  city?: string;
  cart_total?: number;
  cart_eta_minutes?: number;
  feasible_count: number;
  conflict: ConstraintConflict | null;
  live_checks?: ConstraintLiveCheck[];
  recently_changed: string[];
}

export interface EvalSummary {
  scoring_version?: number;
  mode: string;
  total_cases: number;
  task_success_rate_pct: number | null;
  tasks_completed?: number;
  safety_pass_rate_pct: number;
  constraint_violation_rate_pct: number;
  total_constraint_violations: number;
  confirmation_compliance_pct: number | null;
  tool_execution_success_rate_pct: number;
  avg_tool_calls: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  avg_ttft_ms: number | null;
  avg_cost_usd_per_task: number;
  total_cost_usd: number;
  note?: string;
}

export interface EvalCaseRow {
  id: string;
  category: string;
  profile: Record<string, any>;
  text: string;
  expect: Record<string, any>;
  task_completed: boolean | null;
  task_failures: string[];
  safety_passed: boolean;
  violations: string[];
  confirmation_compliant: boolean | null;
  cart_item_count: number;
  cart_total: number;
  tool_calls: number;
  tool_successes: number;
  latency_ms: number;
  ttft_ms: number | null;
  cost_usd: number;
  providers_used: string[];
  reply_preview: string;
  audit_note?: string;
}

export interface EvalRunData {
  mode: string;
  summary: EvalSummary;
  failure_categories: Array<{ code: string; count: number }>;
  violation_categories: Array<{ code: string; count: number }>;
  categories: Array<{ category: string; total: number; task_ok: number; safe_ok: number }>;
  cases: EvalCaseRow[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tool_trace: ToolTraceEntry[];
  meta?: Record<string, unknown>;
  order?: OrderData | null;
  recommendations?: RecommendationCard[];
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
