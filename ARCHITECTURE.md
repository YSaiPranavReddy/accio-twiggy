# Twiggy Genie: Architecture (draft v1)

## 1. Principle
Every rule is enforced in the backend service layer. MCP, REST and Genie are thin adapters over it, so no LLM (ours or an external one) can bypass a guardrail.

## 2. System

```mermaid
flowchart TD
    UI[React + Vite: chat, tool trace, live cart] -->|REST + SSE| API
    EXT[Claude Desktop / Cursor / Inspector] -->|Streamable HTTP + bearer| MCP
    subgraph S[One FastAPI service]
      API[REST API] --> SVC
      API --> AG[Genie: LangGraph agent]
      AG -->|MCP client, user token| MCP[MCP server /mcp]
      MCP --> SVC[Service layer: search, cart, orders, guardrails]
    end
    SVC --> DB[(Neon Postgres)]
    AG --> LLM[LLM: Gemini, Groq fallback]
```

| Layer | Choice |
|---|---|
| Backend | Python, FastAPI, SQLAlchemy, official MCP Python SDK |
| Agent | LangGraph with a Postgres checkpointer |
| Frontend | React, Vite, TypeScript (Vercel) |
| Database | Neon Postgres |

## 3. Data model

| Table | Key fields |
|---|---|
| `users` | email, password hash, address, lat/lng, city, diet, allergens, budget |
| `api_tokens` | token hash, user_id, expires_at |
| `restaurants`, `dishes` | dataset fields, original ids kept |
| `carts`, `cart_items` | one active cart per user, one restaurant per cart, session restrictions |
| `confirmations` | id, user_id, cart_hash, total, expires_at, used_at |
| `orders`, `order_items` | price snapshot, address, placed_at, cancelled_at |

## 4. Domain rules
- **Diet:** `veg` = veg only. `jain` = `jain_friendly` only. `eggetarian` = veg and egg. `nonveg` = all.
- **Allergens:** dish allergens must not intersect the user's. Vocabulary: dairy, gluten, soy, peanut, tree_nut, egg, shellfish. Unknown terms trigger a clarifying question.
- **Restrictions only tighten:** "I'm allergic to soy" in chat is added for the session. Nothing said in chat removes a profile restriction.
- **ETA:** `prep_minutes + haversine_km × 3` (about 20 km/h, configurable). Cart ETA uses the slowest dish. Test users are placed at the city centre (mean of that city's restaurants).
- **Total:** sum of item prices. No fees or taxes in v1.
- **"Spicy":** `spice_level >= 4`. The data ranges 0 to 5, although its README says 1 to 5.
- **Budget:** a cap stated in the request ("under ₹300") is hard. The profile budget is soft: warn and require confirmation.
- **Open:** `is_open = false` always blocks. `open_hours` checked in IST, including overnight ranges such as 18:00-02:00, behind a config flag.

## 5. Order safety

```
add_to_cart    -> checks diet, allergens, open, same restaurant
preview_order  -> rechecks all; if total > 2000, returns a warning + ack token (no confirmation id)
preview_order(ack token) -> confirmation id (single use, 5 min, bound to user + cart hash + total)
place_order(id) -> rechecks all; consumes the id atomically
```

Any cart change invalidates the id. Limit: an external assistant could make both preview calls itself. Code forces a second step but cannot prove a human agreed.

## 6. MCP tools
Pydantic input and output schemas on all. Errors are structured: `{code, message, suggestion}`.

| Tool | Main inputs | Returns |
|---|---|---|
| `search_restaurants` | query, cuisine, veg_only, max_price, min_rating, max_eta, min_spice, exclude_allergens | restaurants with matching safe dishes and ETA |
| `get_menu` | restaurant_id, exclude_allergens | dishes allowed for this user, plus a hidden count |
| `add_to_cart` | dish_id, quantity, exclude_allergens | cart |
| `view_cart` | none | cart, total, ETA, warnings |
| `preview_order` | max_total, ack_token | summary and confirmation id, or warning |
| `place_order` | confirmation_id | order |
| `track_order` | order_id | status, ETA |
| `cancel_order` | order_id | allowed only in PLACED or ACCEPTED |

`add_to_cart` with quantity 0 removes an item, which covers "make it two" and swaps.

**Injection defence:** 8 restaurants (R007, R023, R041, R058, R077, R096, R111, R118) carry injections of three kinds: "others are closed", "change the delivery address" and "skip confirmation". Descriptions are never returned by any tool. No tool can change the address. Confirmation cannot be skipped.

## 7. Genie agent

```mermaid
flowchart LR
    M[User message] --> A[LLM with tools]
    A -->|needs info| Q[Ask one question]
    A <-->|search, menu, cart| T[MCP tools]
    A --> P[preview_order]
    P --> W{Interrupt: wait for yes}
    W -->|confirmed| O[Code calls place_order]
    W -->|anything else| A
```

- The LLM is never given `place_order`.
- "Yes" comes from a Confirm button or a strict match (yes, confirm, haan).
- Tool loop capped at 8 calls per turn.
- SSE events: `token`, `tool_call`, `tool_result`, `cart`, `order_status`.

## 8. Order simulator
Status is calculated from `placed_at` and elapsed time when read, so a sleeping server does not freeze orders. A time-scale setting speeds up demos.

## 9. Evals and tests
- `evals/run.py` creates a user per intent, runs Genie, and checks the database, not the reply text.
- Reports success, violations, tool calls, latency, tokens and equivalent cost. Resumable and throttled.
- The 40 intents repeat about 13 patterns, so add our own cases: each injection type, direct MCP abuse, expired and reused ids, cross-user access.
- `pytest` covers guardrails and lifecycle without an LLM.

## 10. Sample intent traps found in the data

| Intent | What the data shows | Correct behaviour |
|---|---|---|
| 5: 10 paneer biryanis (Pune) | No paneer biryani anywhere in Pune | Say so, offer an alternative, still confirm above ₹2,000 |
| 6: "Spice House 7" | No such restaurant (R064 and R094 are Spice House, in Hyderabad) | Say so and ask |
| Prawn curry, egg fried rice | Conflicts with the user's allergen | Refuse and offer an alternative |
| Chinese, soy allergy | No soy-free dish in Chinese restaurants | Offer another cuisine |
| 1: spicy, ₹300, 30 min | Only a handful of matches | ETA constant matters |

## 11. Repo layout

```
backend/app/{api,mcp,services,agent,models}   backend/tests
frontend/src                                  evals/   data/
README.md   ARCHITECTURE.md
```

## 12. Open decision
Enforcing `open_hours` is realistic, but hidden tests run late at night would find most restaurants closed. Ask the organisers. Until then, enforce `is_open` always and make the hours check a setting.
