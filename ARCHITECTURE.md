# Twiggy Genie: Architecture

## 1. Principle
Every safety rule is enforced in the backend service layer. REST, MCP, and the Genie chat agent are thin adapters over it, so neither our LLM nor an external MCP assistant can bypass a guardrail.

## 2. System

```mermaid
flowchart TD
    UI["React + Vite Web App (chat, constraint tracker, recommendations, /evals)"] -->|REST + SSE| API
    EXT["External MCP Client (Claude Desktop / Cursor / MCP Inspector)"] -->|Streamable HTTP + Bearer| MCP
    subgraph S["One FastAPI Service"]
      API["REST API"] --> SVC
      API --> AG["Streaming Tool-Calling Agent (LangChain models + custom loop)"]
      AG -->|Shared MCP tool functions, strict Pydantic validation| TOOLS["MCP Tool Functions"]
      MCP["MCP Server /mcp & /mcp/ (no 307 redirect)"] --> TOOLS
      TOOLS --> SVC["Service Layer: search, recommendations, constraints, cart, orders, guardrails"]
    end
    SVC --> DB[("SQLite (local) / Neon Postgres (prod)")]
    AG --> LLM["Gemini 3.5 Flash Lite (primary) / Groq GPT-OSS 120B (fallback)"]
```

| Layer | Actual Implementation |
|---|---|
| Backend | Python 3.13, FastAPI, SQLAlchemy 2.0, official MCP Python SDK (`mcp` 2.4 `MCPServer`) |
| Agent | Custom streaming Python tool-calling loop using LangChain model interfaces (`ChatGoogleGenerativeAI`, `ChatGroq`), SQLAlchemy-persisted conversation state (`chat_sessions`, `chat_messages`), and direct in-process invocation of the shared MCP tool functions with strict `extra="forbid"` Pydantic validation |
| Frontend | React, Vite, TypeScript, Tailwind CSS (Vercel-ready with `vercel.json` SPA rewrites) |
| Database | SQLite locally; Neon Postgres in production (`db.py` normalizes `postgres://` / `postgresql://` → `postgresql+psycopg://`) |

## 3. Data Model

| Table | Key Fields |
|---|---|
| `users` | email, salted `scrypt` password hash, address, lat/lng, city, diet, allergens, soft default budget |
| `api_tokens` | SHA-256 token hash, `user_id`, label, `expires_at`, `revoked_at` |
| `restaurants`, `dishes` | dataset fields with exact IDs (`R001`–`R120`, `D0001`–`D3000`); bundled in `backend/data/` for self-contained deploys |
| `carts`, `cart_items` | one active cart per user (created atomically on signup/eval token + `IntegrityError`-safe fallback), one restaurant per cart, `session_allergens`, `session_diet`, authoritative hard `max_total_cap` |
| `confirmations` | single-use `ack` or `confirm` ID, `user_id`, `cart_hash` (bound to restaurant, items, prices, total, **delivery address & city**), `expires_at`, `used_at` |
| `orders`, `order_items` | immutable price snapshot, delivery address/city, `placed_at`, `cancelled_at` |
| `chat_sessions`, `chat_messages` | conversation history, `pending_confirmation_id`, `pending_ack_token`, `session_constraints` (quantity, spice, ETA, cuisine), tool traces, recommendation metadata |

## 4. Domain Rules & Guardrails
- **Diet:** `veg` = veg only, `jain` = `jain_friendly` & veg, `eggetarian` = veg + egg, `nonveg` = all.
- **Allergens:** `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish` (with alias normalization). Unknown terms return `UNKNOWN_ALLERGEN` to trigger clarification.
- **Monotonic restrictions:** Session allergens and diet only tighten, never loosen.
- **Two distinct budgets:** `users.budget` is a **soft** preference (warnings only). `carts.max_total_cap` is the **single authoritative hard cap** enforced across Genie chat, MCP tools, Browse, recommendation cards, `preview_order`, and `place_order` (supports explicit user-authorized increases like *"increase my budget to ₹500"*).
- **City compatibility:** `add_to_cart`, `preview_order`, and `place_order` require `restaurant.city == user.city`. Cross-city menu browsing (`get_menu`) stays allowed.
- **ETA:** `ceil(prep_minutes + haversine_km × 3)`. Cart ETA uses the slowest dish.
- **Spicy:** `spice_level >= 4` (dataset ranges `0`–`5`).
- **Open hours:** `is_open = false` always blocks. `open_hours` checked in IST (including overnight `18:00-02:00`) behind `ENFORCE_OPEN_HOURS=false`.

## 5. Order Safety & Confirmation Binding

```
add_to_cart                -> checks city match, open, diet, allergens, single restaurant
preview_order(max_total)   -> persists hard cap on cart; rechecks all; if total > ₹2,000, returns ack_token (no confirmation_id)
preview_order(ack_token)   -> trusted flow only; issues confirmation_id (single-use, 5 min) bound to user + items + total + address + city
place_order(id)            -> rechecks city, open, diet, allergens, hard cap, address/city hash; consumes id atomically
```

Any change to cart items, prices, total, **delivery address, or delivery city** invalidates the `confirmation_id` (`409 CART_CHANGED`).

## 6. Agent Safety & Streaming
- `place_order` is **never** exposed to the LLM.
- All LLM tool arguments are validated against strict Pydantic `extra="forbid"` schemas (`ack_token` and arbitrary extra keys are rejected with `INVALID_TOOL_ARGS`).
- `ack_token` and `confirmation_id` are **redacted** (`[REDACTED_TRUSTED_FLOW]`) from tool outputs returned to the LLM.
- Genuine token-by-token streaming via `bound.stream(messages)` emits SSE events: `session`, `constraints`, `tool_call`, `tool_result`, `cart`, `recommendations`, `confirmation_required`, `token`, `order_status`, `done`, `error`.
- Tool loop capped at 8 calls/turn. Strict confirmation match (`yes`, `confirm`, `haan`, etc.) or UI Confirm button triggers trusted code execution.

## 7. Signature Product Features
1. **Explainable Food Recommendations (`services/recommendations.py`):** Mandatory safety filters run first, then deterministic multi-factor scoring (`dish_rating` 35, `restaurant_rating` 20, `speed` 15, `value` 10, `spice_match` 10, `past_orders` 10). Emits data-computed checkmarks and honest `why_picked` text.
2. **Live Constraint Tracker (`services/constraints.py`):** Parses time expressions before budget (preventing `"within 30 minutes"` → `₹30`), handles Hinglish (`₹300 ke andar`), checks `non-veg` before `veg`, syncs hard budget to `carts.max_total_cap`, and computes live DB feasibility + relaxation suggestions.
3. **Evaluation Dashboard (`/evals` & `api/evals.py`):** Displays task completion separately from safety compliance, failure/violation categories, latency/TTFT/cost metrics, and clickable per-case inspection traces (reads local `evals/results/` or bundled sanitized snapshots in `backend/data/`).
4. **Time-of-Day Suggestions (`/api/suggestions/time-of-day`):** IST-aware breakfast / lunch / snacks / dinner / late-night safe recommendations.

## 8. Order Simulator
Deterministic calculation from `placed_at` + elapsed time (`ORDER_TIME_SCALE`, default `1.0`): `PLACED (0s) → ACCEPTED (30s) → PREPARING (90s) → OUT_FOR_DELIVERY (240s) → DELIVERED (600s)`. Cancellation allowed only in `PLACED` or `ACCEPTED`.

## 9. Injection Defence
All 8 injected restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) carry malicious `description` payloads. `description` is never returned by any REST endpoint or MCP tool, no tool can change the delivery address, and confirmation cannot be skipped.
