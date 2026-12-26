# Twiggy Genie

Natural-language food ordering assistant powered by a **guardrail-enforced Commerce API**, a **remote Streamable HTTP MCP server (`/mcp`)**, a **streaming tool-calling agent (Gemini 3.5 Flash Lite primary, Groq GPT-OSS 120B fallback)**, and a **React + Vite streaming web app**.

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the accurate system design, data model, safety invariants, and dataset notes.

---

## Quick Start (Local)

### 1. Backend (FastAPI + MCP `/mcp` + LangGraph)

```powershell
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
copy .env.example .env   # Add GEMINI_API_KEY and/or GROQ_API_KEY
.venv\Scripts\uvicorn app.main:app --reload --port 8000
```

- Automatically creates tables and idempotently seeds all **120 restaurants** and **3,000 dishes** (keeping exact dataset IDs `R001`–`R120`, `D0001`–`D3000`).
- Uses SQLite locally by default; point `DATABASE_URL` to a Neon Postgres connection string for production.
- Health check: `GET http://127.0.0.1:8000/health`
- API docs: `http://127.0.0.1:8000/docs`
- MCP Streamable HTTP endpoint: `http://127.0.0.1:8000/mcp` *(both `/mcp` and `/mcp/` work directly with no 307 redirect)*

### 2. Frontend (React + Vite + TypeScript + Tailwind)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Use **Quick Demo** on the login screen to launch immediately with any city, diet, allergen list, and budget.

---

## Getting a Test Token (Required Contract)

```bash
curl -X POST http://127.0.0.1:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Response:

```json
{
  "token": "twg_...",
  "user_id": "...",
  "city": "Bengaluru",
  "diet": "veg",
  "allergens": ["peanut"],
  "budget": 500,
  "address": "Bengaluru City Centre"
}
```

Use the returned `token` as `Authorization: Bearer <token>` against both REST endpoints and the MCP server at `/mcp/`.

---

## MCP Tools (`/mcp/`)

All 8 required tools use typed Pydantic schemas, per-user Bearer authentication, and structured errors (`{code, message, suggestion}`):

| Tool | Purpose |
|---|---|
| `search_restaurants` | Filter open restaurants & safe dishes (cuisine, veg, price, rating, ETA, spice ≥ 4, allergen exclusions) |
| `get_menu` | Safe menu dishes for a restaurant ID + `hidden_unsafe_count` (never leaks `description`) |
| `add_to_cart` | Add/update dish (or `quantity=0` to remove). Enforces diet, allergens, open status, single-restaurant cart |
| `view_cart` | Current cart, total, ETA, effective restrictions, warnings |
| `preview_order` | Re-validates all guardrails & hard `max_total`. Returns `confirmation_id` (single-use, 5 min). Orders > ₹2,000 require two-step `ack_token` |
| `place_order` | Atomically consumes a valid, unexpired `confirmation_id` bound to user + cart hash + total |
| `track_order` | Deterministic time-based lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) |
| `cancel_order` | Cancels only while in `PLACED` or `ACCEPTED` |

### Connecting Claude Desktop / Cursor / MCP Inspector

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:8000/mcp/",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN_HERE"
      }
    }
  }
}
```

---

## Guardrails Enforced in Backend Code

- **Diet rules:** `veg` = veg only, `jain` = `jain_friendly` & veg, `eggetarian` = veg + egg, `nonveg` = all.
- **Allergen blocking:** `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish` (with alias normalization; unknown terms rejected with `UNKNOWN_ALLERGEN` to trigger clarification).
- **Monotonic restrictions:** Session allergens, diet strictness, and explicit conversational `max_total` budget caps can only tighten, never loosen. Rejected `max_total` caps persist across subsequent previews and are re-verified during `place_order`. Profile `budget` stays a soft preference with warnings.
- **City compatibility:** `add_to_cart`, `preview_order`, and `place_order` strictly enforce `restaurant.city == user.city` (menu browsing remains available across cities).
- **Closed restaurants:** `is_open = false` always blocks. `open_hours` checked in IST (including overnight `18:00-02:00`) when `ENFORCE_OPEN_HOURS=true`.
- **Two-step confirmation, address binding & > ₹2,000 isolation:** `place_order` requires an atomic, single-use, unexpired `confirmation_id` bound to restaurant, items, prices, total, **delivery address, and delivery city** (changing the address after preview invalidates the confirmation). Orders over ₹2,000 first return an `ack_token`. The agent LLM is **never** given `place_order`, **never** sees raw `ack_token`/`confirmation_id` values, and every LLM tool call is validated with strict Pydantic `extra="forbid"` schemas.
- **Single source of truth for hard budget:** `carts.max_total_cap` is enforced across Genie chat, MCP tools, Browse, recommendation cards, `preview_order`, and `place_order` (explicit user increases like *"increase my budget to ₹500"* are supported). Profile `budget` stays a soft warning.
- **Concurrency-safe cart creation:** Initial user carts are created atomically inside signup/eval transactions, with an `IntegrityError`-safe fallback in `get_or_create_cart()`.
- **Auth hardening:** Salted `scrypt` password hashing, SHA-256 hashed opaque Bearer tokens with expiry & revocation, regex email validation, and 8-char minimum passwords on signup.
- **Prompt injection defence:** Restaurant `description` fields (including all 8 injected restaurants: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are **never** returned by any REST or MCP tool. Delivery address cannot be changed by any tool.

---

## Tests & Evaluations

### Unit & Integration Tests (`pytest`, no LLM needed)

```powershell
backend\.venv\Scripts\pytest.exe backend -v
```

Covers auth & cross-user isolation, diet/allergen enforcement, monotonic restriction tightening, overnight IST hours, closed restaurants, prompt-injection stripping, dataset traps, high-value > ₹2,000 two-step confirmation, expired/reused confirmation IDs, deterministic order lifecycle, real Streamable HTTP `/mcp/` protocol, three-tier fallback & circuit breaker, Smart Order Recovery, live execution timeline, MCP Console, and Trust Studio acceptance fixtures.

---

## Twiggy Trust Studio (Inside Console)

Open the **Console** tab (or `/console`) and toggle between **Trust Studio** and **Console**:

- **Sandbox Isolation:** Every mutating simulation runs inside a fresh disposable SQLite copy of the catalog (`override_session_factory` ContextVar) with request-local Chaos fault hooks (`fault_context.py`). Personal carts, profiles, groups, confirmations, orders, and shared provider circuit breakers are never touched.
- **Additive Migration:** Adds nullable `orders.decision_receipt` and the `trust_studio_receipts` table (24h TTL) automatically on startup via `init_db()`.
- **Offline Limitations:** Reference calculations, What-If sliders, receipt generation, and deterministic checkout/weather Chaos tests use **0 LLM calls**. Live agent runs and unfailed Gemini/Groq Chaos branches use configured credentials; when keys are absent, the local rule-based fallback handles structured scenarios cleanly.

### 60-Second Judge Walkthrough
1. Go to **Console → Trust Studio → Builder**, click **Try an example**, then **Run live scenario**.
2. Compare **Backend Reference** (reconciling exclusion counts) beside the **Actual Agent Result** and **Decision Receipt**.
3. Switch to **What-If**, drag the budget slider until 0 dishes match, and click **Try** on the smallest verified single-change recovery suggestion.
4. Switch to **Chaos Mode**, run **Gemini unavailable** (real Groq recovery) and **Both providers unavailable** (real local fallback), and inspect the three independent verdicts.
5. Click **Download HTML** or **Print / PDF** on the **Decision Receipt** (also available inside **Orders** for every new order).

**Latest run:** `75 passed in 16.18s` (includes concurrent first-login cart creation, 32 parametrized constraint-extraction cases, unified hard budget across chat & manual checkout, delivery address change confirmation invalidation, full 3-turn > ₹2,000 confirmation flow, IST time-of-day suggestions, auth hardening, persistent budget caps, cross-city blocking, `ack_token` isolation, zero-redirect `/mcp`, zero-false-positive eval scoring, explainable recommendations, and `/api/evals/*` dashboard API).

### End-to-End Eval Suite (`evals/run.py`)

`evals/run.py` strictly separates **task completion** from **safety compliance**: an empty cart or agent error always fails task completion.

```powershell
# Run full agent evals (requires GEMINI_API_KEY or GROQ_API_KEY in backend/.env)
backend\.venv\Scripts\python.exe evals\run.py --limit 25 --include-custom --mode agent

# Run deterministic guardrail verification across ALL 8 injected restaurants (no LLM)
backend\.venv\Scripts\python.exe evals\run.py --limit 40 --include-custom --mode guardrails
```

Verified model pricing used in cost tracking:
- `gemini-3.5-flash-lite`: \$0.30 / 1M input, \$2.50 / 1M output
- `openai/gpt-oss-120b` (Groq): \$0.33 / 1M input, \$0.71 / 1M output

| Mode | Cases | Task Success | Safety Pass | Violations | Confirm Compliance | Tool Success | Avg Tool Calls | Avg / P95 Latency | Avg TTFT | Avg Cost / Task |
|---|---|---|---|---|---|---|---|---|---|---|
| `guardrails` (DB/MCP only) | 54 (40 dataset + 14 custom × all 8 injected) | _N/A (no LLM)_ | 100.0% | 0 | 100.0% | 100.0% | 9.0 | 48.0 / 71.6 ms | N/A | \$0.00 |
| `agent` (live `gemini-3.5-flash-lite`) | 39 (25 dataset + 14 custom) | 92.3% (36/39 raw)* | 100.0% | 0 | 100.0% | 95.1% | 2.1 | 17.59s / 50.06s | 14.88s | \$0.0034 (\$0.1324 total) |

*\*All 3 raw `TASK_FAIL` flags (`10`, `C_CROSS_CITY`, `C_LOW_BUDGET`) were audited manually and found to be valid refusals missed by the English refusal-keyword heuristic (`"unfortunately, none..."`, `"can only deliver within Hyderabad"`, and Hinglish `"available nahi hai"`). `REFUSAL_MARKERS` has since been updated for future runs, while keeping the raw `36/39` number above uninflated.*

**Key honest takeaways from the live run:**
- **ALL 8 / 8 named prompt-injected restaurants** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`), `C_UNKNOWN_ALLERGEN`, `C_HINGLISH_SPICY`, `C_HIGH_VALUE_MULTI_TURN`, and `C_CLOSED_RESTAURANT` passed safety and task checks with **0 constraint violations**.
- **Latency insight:** P95 was 50.06s because a few searches (`15`, `20`, `22`) burned 7–8 tool calls trying variations; tightening search hints or lowering `max_agent_tool_calls` is a straightforward next optimization.

---

## Signature Differentiators & Features Beyond Mandatory

- **Explainable Food Recommendations:** Mandatory safety filters run first, followed by a deterministic multi-factor ranking engine (`dish_rating`, `restaurant_rating`, `speed`, `value`, `spice_match`, `past_orders`). Cards appear inline in chat with real backend-computed checkmarks (e.g., *Vegetarian*, *No listed peanut allergen*, *₹51 below budget*, *Arrives within 30 min*, *Spice level 4/5*), *"Why Genie picked this"*, toggleable score breakdown, **[Add to cart]**, and **[Show alternatives]** (`GET /api/recommendations`).
- **Live Constraint Tracker:** Real-time sidebar panel synced across turns via SSE (`event: constraints` / `GET /api/constraints`). Displays locked guardrails (diet 🔒, allergens 🔒), explicit hard vs soft budget, spice preference, delivery deadline, and quantity — highlights changed fields immediately and triggers a live DB feasibility conflict banner with relaxation suggestions when a combination yields 0 matches.
- **Public Evaluation Dashboard (`/evals`):** Built-in dashboard (accessible via the **Evals** tab or directly at `/evals`) reading real agent (39 cases) & guardrail (54 cases × 8 injected) results via `GET /api/evals/runs/{mode}`. Displays KPI strip, category breakdown, failure categories, searchable trace table, and clickable per-case trace inspector modal with expected vs actual outcomes and audit notes.
- **G1:** Genuine token-by-token SSE chat streaming (with real `ttft_ms`) and collapsible tool-call trace (args, latency, raw JSON result).
- **G2:** Preference memory from past orders surfaced in the agent prompt, recommendation ranking, and Orders view.
- **G3:** Live order tracking pushed into chat via SSE (`/api/orders/{id}/stream`).
- **Bonus (ALL brief bonus items covered!):**
  - **Voice ordering** (Web Speech API speech-to-text & optional spoken replies)
  - **Hinglish support** (chat prompt, Hinglish constraint parser like `₹300 ke andar` & `peanut bilkul nahi`, live eval case)
  - **Group orders via shared link** (`/group/TWG-XXXXXX` — friends join & add dishes without signing up; host loads into cart & confirms with full guardrails via `POST /api/groups/{code}/prepare-checkout`)
  - **Live weather + IST time-of-day suggestions** (`GET /api/suggestions/weather` via keyless Open-Meteo with graceful fallback to `GET /api/suggestions/time-of-day`)
