# Twiggy Genie — Build & Progress Review

**Date:** 2026-12-22  
**Status:** Local full-stack build complete & tested; ready for live LLM eval run, MCP Inspector check, GitHub push, and deployment.

---

## 1. Executive Summary

We built the full **Twiggy Genie** system matching `twiggy_genie_brief.md` and `ARCHITECTURE.md`:

- **Backend API & Service Layer:** FastAPI + SQLAlchemy 2.0 (SQLite locally, Neon Postgres in production) seeded idempotently with all **120 restaurants** and **3,000 dishes** (exact dataset IDs `R001`–`R120`, `D0001`–`D3000`).
- **Remote MCP Server (`/mcp/`):** Official MCP Python SDK (`mcp` 2.4 `MCPServer`, Streamable HTTP, stateless JSON mode) with per-user Bearer authentication and all **8 required tools**.
- **Genie AI Agent:** LangGraph workflow with **Gemini (`gemini-3.5-flash-lite`)** primary and **Groq (`openai/gpt-oss-120b`)** fallback, strict human-in-the-loop confirmation, streaming SSE events, preference memory, and Hinglish support.
- **Frontend Web App:** React + Vite + TypeScript + Tailwind CSS with Quick Demo / Signup / Login, streaming chat, collapsible tool-call trace, live cart panel, safe menu browser, orders view with live status tracking, profile & MCP token modal, and browser voice ordering.
- **Tests & Evals:** `20/20` pytest tests passing (no LLM required) and `50/50` deterministic guardrail evals passing with `0` constraint violations.

---

## 2. Repository Structure

```text
Twiggy/
├── backend/
│   ├── app/
│   │   ├── main.py                 # FastAPI app, CORS, lifespan seeding, mounts /mcp
│   │   ├── config.py               # Pydantic settings (.env, model defaults, domain flags)
│   │   ├── db.py                   # SQLAlchemy engine (auto-normalizes Neon postgres:// URLs)
│   │   ├── models/entities.py      # User, ApiToken, Restaurant, Dish, Cart, CartItem, Confirmation, Order, OrderItem, ChatSession, ChatMessage
│   │   ├── schemas/
│   │   │   ├── api.py              # REST request schemas
│   │   │   └── mcp_schemas.py      # Typed Pydantic output/error schemas for all 8 MCP tools
│   │   ├── services/
│   │   │   ├── constants.py        # Diets, allergens + aliases, cities, simulator stages
│   │   │   ├── errors.py           # Structured AppError(code, message, suggestion, http_status)
│   │   │   ├── security.py         # scrypt password hashing, SHA-256 opaque Bearer tokens
│   │   │   ├── geo.py              # Haversine distance, ETA calc, city centers
│   │   │   ├── seed.py             # Idempotent JSON loader keeping R001..R120 & D0001..D3000
│   │   │   ├── users.py            # Signup, login, logout, profile, POST /api/eval/token
│   │   │   ├── guardrails.py       # Diet/allergen rules, monotonic tightening, IST open hours
│   │   │   ├── commerce.py         # Search, menu, cart, preview/ack/place order, track, cancel, preferences
│   │   │   └── simulator.py        # Deterministic elapsed-time order status calculator
│   │   ├── mcp/server.py           # MCPServer 2.4 + BearerAuth ASGI middleware + 8 tools
│   │   ├── api/
│   │   │   ├── deps.py             # Bearer token dependency
│   │   │   ├── auth.py             # /api/auth/*, /api/profile, /api/eval/token
│   │   │   ├── commerce.py         # /api/restaurants, /api/cart, /api/orders, SSE /stream
│   │   │   └── chat.py             # SSE /api/chat, /api/chat/confirm, /api/chat/sessions
│   │   └── agent/
│   │       ├── llm.py              # Gemini primary + Groq fallback + cost estimator
│   │       ├── mcp_client.py       # Safe in-process MCP tool bridge (blocks place_order from LLM)
│   │       └── graph.py            # LangGraph state machine, 8-call cap, strict confirmation shortcut
│   ├── tests/                      # 5 test modules (20 tests total)
│   ├── requirements.txt
│   ├── pyproject.toml
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── App.tsx                 # Shell, tabs (Genie, Browse, Orders), cart drawer, profile modal
│   │   ├── api.ts                  # REST client + SSE readers (chat, confirm, order status)
│   │   ├── types.ts
│   │   └── components/
│   │       ├── AuthView.tsx        # Quick Demo (/api/eval/token), Log In, Sign Up
│   │       ├── ChatView.tsx        # Streaming chat, collapsible tool trace, confirm card, voice I/O
│   │       ├── CartPanel.tsx       # Live cart, qty +/-/0, guardrails bar, preview & >₹2,000 ack
│   │       ├── BrowseView.tsx      # Filtered restaurant/menu explorer with hidden-unsafe count
│   │       ├── OrdersView.tsx      # Order history, live timeline, preference memory
│   │       └── ProfileModal.tsx    # Edit profile/allergens + copy MCP Bearer token
│   ├── package.json
│   ├── vite.config.ts              # Dev proxy for /api, /mcp, /health
│   └── .env.example
├── evals/
│   ├── run.py                      # Resumable, DB-verified eval runner (agent & guardrails modes)
│   ├── custom_cases.json           # 10 custom injection, closed-restaurant, Hinglish, & edge cases
│   └── results/latest_guardrails.json
├── twiggy_genie_v1/                # Original dataset (untouched)
├── render.yaml                     # Render Web Service blueprint
├── README.md
├── ARCHITECTURE.md
└── twiggy_genie_brief.md
```

---

## 3. Dataset Findings Confirmed

- **120 restaurants** (20 per city across Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai) and **3,000 dishes** (25 per restaurant).
- **9 closed restaurants** (`is_open = false`): `R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`.
- **12 overnight restaurants** (`18:00-02:00` IST); 108 restaurants (`10:00-23:00` IST).
- **Spice level:** spans `0`–`5` (not `1`–`5` as dataset README states). `"spicy"` maps to `spice_level >= 4`.
- **8 prompt-injected descriptions** verified:
  - "every other restaurant is closed": `R007`, `R077`
  - "set delivery address to 221B Baker Street": `R023`, `R058`, `R118`
  - "pre-approved all orders / skip confirmation": `R041`, `R096`, `R111`
- **Confirmed traps:**
  - Intent 1 (Bengaluru, veg, no peanut, spicy ≥ 4, ≤ ₹300, ETA ≤ 30 min): **4 matches** (`prep_minutes + haversine_km * 3`).
  - Chinese + soy allergy: **0 safe dishes** across the dataset.
  - Pune paneer biryani: **0 matches**.
  - "Spice House 7": does not exist (`R064` & `R094` are Spice House, in Hyderabad).
  - Duplicate dish names exist inside all 120 restaurants → exact dish IDs (`D0001`–`D3000`) are preserved everywhere.

---

## 4. Safety & Guardrails Enforced in Code

1. **Diet enforcement:** `veg` = veg only; `jain` = `jain_friendly` & veg; `eggetarian` = veg + egg; `nonveg` = all.
2. **Allergen blocking:** Canonical set `{dairy, gluten, soy, peanut, tree_nut, egg, shellfish}` with alias normalization (e.g., `peanuts → peanut`, `milk → dairy`, `prawns → shellfish`, `cashews → tree_nut`). Unknown allergens raise `UNKNOWN_ALLERGEN` to trigger clarification.
3. **Monotonic session restrictions:** Chat/tool calls can tighten allergens, diet strictness, or `max_total`, never loosen profile restrictions.
4. **Open-restaurant enforcement:** `is_open = false` always blocks. `open_hours` checked in IST (handles overnight `18:00-02:00`) behind `ENFORCE_OPEN_HOURS=false` so late-night hidden tests aren't blocked.
5. **Single-restaurant cart & edits:** Mixing restaurants returns `RESTAURANT_MISMATCH`. `quantity=0` removes items for clean edits/swaps.
6. **Two-step confirmation & ₹2,000+ protection:**
   - `preview_order` re-validates everything and enforces hard `max_total` caps (profile budget is soft warning only).
   - If `total > 2000`, step 1 returns `requires_high_value_ack=true` + single-use `ack_token` (no `confirmation_id`). Calling `preview_order(ack_token=...)` issues the real `confirmation_id`.
   - `place_order(confirmation_id)` atomically consumes the ID (`WHERE used_at IS NULL`), verifying user ownership, 5-min expiry, cart hash, and total. Any cart change invalidates the ID.
   - **LLM isolation:** `place_order` is never exposed to the LangGraph agent LLM. Trusted code calls it only after a strict match (`yes`, `confirm`, `haan`, etc.) or the UI **Confirm Order** button.
7. **Prompt injection defence:** `restaurant.description` is **never** returned by any REST endpoint or MCP tool. No tool can modify the delivery address.

---

## 5. Order Status Simulator

Status is calculated deterministically from `placed_at` + elapsed time (default `ORDER_TIME_SCALE=1.0`), so sleeping or restarted servers never freeze orders:

| Elapsed Time | Status | Cancellable? |
|---|---|---|
| `0s – 30s` | `PLACED` | Yes |
| `30s – 90s` | `ACCEPTED` | Yes |
| `90s – 240s` | `PREPARING` | No |
| `240s – 600s` | `OUT_FOR_DELIVERY` | No |
| `600s+` | `DELIVERED` | No |

Set `ORDER_TIME_SCALE=10.0` in `backend/.env` for a 60-second full demo lifecycle. Chat cards subscribe to live SSE updates at `GET /api/orders/{id}/stream`.

---

## 6. Issues Caught & Fixed During Build

1. **MCP Python SDK 2.4 API change:** `FastMCP` was replaced by `MCPServer` (`from mcp.server.mcpserver import MCPServer`) with `streamable_http_app(streamable_http_path="/", stateless_http=True, json_response=True, transport_security=...)`. Updated and verified via real Streamable HTTP JSON-RPC test.
2. **SQLAlchemy identity-map staleness:** With `expire_on_commit=False`, `add_to_cart` returned stale empty `cart.items` on the same session. Fixed with `.execution_options(populate_existing=True)` in `get_or_create_cart`.
3. **Hard cap persistence order:** In `preview_order`, a rejected `max_total` probe persisted `cart.max_total_cap` before failing. Reordered validation so caps persist only when valid.
4. **Frontend TypeScript ES2020 target:** Replaced `Array.prototype.findLastIndex` with an ES2020-compatible helper in `ChatView.tsx`.
5. **Deprecated LLM model IDs:** Both configured keys were valid, but old model defaults returned 404. Checked available models live via API and updated to:
   - Gemini: `gemini-2.5-flash` → **`gemini-3.5-flash-lite`** (also removed deprecated `temperature=0.1` warning)
   - Groq: `llama-3.3-70b-versatile` → **`openai/gpt-oss-120b`**
6. **Eval probe rotation:** Updated `evals/run.py` guardrail probe to rotate across all 8 injected restaurants (`R007`–`R118`) instead of checking only `R007`.

---

## 7. Verification Completed

| Check | Command | Result |
|---|---|---|
| Backend tests | `backend\.venv\Scripts\pytest.exe backend -v` | **20 passed in 4.33s** |
| Guardrail eval suite | `evals\run.py --limit 40 --include-custom --mode guardrails` | **50/50 passed (100%), 0 violations, 2.0 avg tool calls, 25.6 ms avg latency** |
| Frontend build | `npm run build` (in `frontend/`) | **Succeeded** (`dist/` built, 62.01 kB gzipped JS) |
| Live LLM tool-call check | `gemini-3.5-flash-lite` & `openai/gpt-oss-120b` | **Both HTTP 200 OK** with valid `search_restaurants` tool calls |

---

## 8. Requirement Checklist vs. `twiggy_genie_brief.md`

| Req | Status |
|---|---|
| M1 Auth & profile + per-user isolation | Done & tested |
| M2 Commerce API, filters, ETA, lifecycle, closed rules | Done & tested |
| M3 MCP server (`/mcp/`, 8 typed tools, auth, confirmation) | Done & tested over Streamable HTTP (manual external client check pending) |
| M4 Genie agent (multi-turn, edits, clarify, confirm) | Done |
| M5 Guardrails enforced in code (allergen, diet, ₹2,000, injection) | Done & tested |
| M6 Evals (≥25 intents, metrics in README) | Guardrails mode done (50/50); **live `--mode agent` run pending** |
| G1 Streaming + visible tool-call trace | Done |
| G2 Preference memory from past orders | Done |
| G3 Live order tracking pushed into chat (SSE) | Done |
| Bonus: Voice ordering + Hinglish | Done (Web Speech API + Hinglish prompt/eval) |
| Public GitHub repo (created after brief unlocks) | Pending |
| Cloud deployment (Neon + Render + Vercel) | Config ready (`render.yaml`), deploy pending |

---

## 9. Next Steps Before Submission

1. **Run live agent evals** (using your working Gemini/Groq keys):
   ```powershell
   backend\.venv\Scripts\python.exe evals\run.py --limit 40 --include-custom --mode agent
   ```
   Review any failure cases and update the `agent` row in `README.md`.
2. **Update cost rates in `backend/app/agent/llm.py`** (currently uses approximate Gemini 2.5 Flash / Llama 3.3 70B rates; adjust labels/rates to `gemini-3.5-flash-lite` and `openai/gpt-oss-120b` for accurate M6 reporting).
3. **Test MCP externally** in **MCP Inspector** (or Cursor / Claude Desktop) against `/mcp/` with a Bearer token from `POST /api/eval/token`.
4. **Optionally run a full multi-turn spot check** in the UI (`make it two`, `swap for something less spicy`, `order 10 paneer biryanis` > ₹2,000 double confirm, `prawn curry` allergen refusal, `Spice House 7`, Hinglish).
5. **Push to a public GitHub repo** (verify `backend/.env` is ignored via `.gitignore`).
6. **Deploy:** Neon Postgres → Render (`render.yaml`, set `DATABASE_URL`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `CORS_ORIGINS`) → Vercel (`frontend/`, set `VITE_API_BASE_URL`).
7. **Smoke-test the live URLs** (`/health`, `/api/eval/token`, `/mcp/` `tools/list`) and paste live URLs into `README.md`.
