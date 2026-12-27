[← Twiggy Genie](README.md) · [Run locally](README.md#run-locally) · [Try MCP](README.md#connect-an-mcp-client)

# How Twiggy turns a request into an order

Start in chat, change a quantity in the browser and inspect the cart from MCP Inspector. All three paths share **one cart per authenticated user**. A new chat changes the conversation. A new evaluation token changes the user.

The central design decision is where authority lives. The model proposes actions. Python applies diet, allergen, city and budget rules. A successful preview creates a short-lived credential. Only the commerce service can consume it and write an order.

| Follow a request | Inspect the system |
|---|---|
| [Request paths](#request-paths) · [Agent execution](#agent-execution) | [MCP contract](#mcp-contract) · [HTTP routes](#http-routes) |
| [Eligibility and ranking](#eligibility-and-ranking) · [Checkout](#checkout-and-consent) | [Database model](#database-model) · [Group orders](#group-orders) |
| [Order tracking](#order-tracking) · [Trust Studio](#trust-studio) | [Verification](#verification) · [Deployment](#deployment-and-operations) |

## Request paths

```mermaid
flowchart TB
  Web["React app"] -->|Chat over HTTP| Agent["Python agent"]
  Web -->|Browse and checkout| Rest["REST handlers"]
  Client["External MCP client"] -->|Streamable HTTP| Auth["MCP bearer middleware"]
  Agent -->|In process| Tools["Registered MCP functions"]
  Auth --> Tools
  Rest --> Core["Commerce and guardrails"]
  Tools --> Core
  Core --> DB[("SQLite or PostgreSQL")]
  classDef shared fill:#174739,stroke:#528e77,color:#fff
  class Tools,Core shared
```

[FastAPI](backend/app/main.py) hosts both protocols in one process. The React app uses [authenticated HTTP requests](frontend/src/api.ts) and reads event streams. The [agent dispatcher](backend/app/agent/mcp_client.py) invokes the registered tool functions directly, avoiding a second HTTP round trip. External callers use the [MCP server](backend/app/mcp/server.py) mounted at `/mcp`. Manual ordering calls [commerce](backend/app/services/commerce.py) through REST.

### Identity and trust boundaries

- **Accounts.** [Signup and login](backend/app/api/auth.py) issue an opaque token. [Security helpers](backend/app/services/security.py) use salted scrypt for passwords and store a SHA-256 digest of each API token. Tokens expire after 30 days by default. Logout revokes the presented token.
- **Requests.** REST resolves the bearer through a dependency. The MCP middleware rejects missing, expired or invalid credentials with HTTP 401. It sets a request-local user ID and restores the previous context on exit. Tool functions load the user in a fresh database session. No tool takes a caller-selected user ID.
- **Browser.** The client keeps the bearer in local storage. Treat same-origin JavaScript as trusted and avoid third-party scripts that could read it. A group link grants access to that group. It does not authenticate the recipient as host.
- **Evaluation.** `POST /api/eval/token` creates a separate profile at the selected city’s center. The token works for REST and MCP. A new token from this route creates a different identity each time.

## MCP contract

Both `/mcp` and `/mcp/` reach the mounted service without a redirect. Connect with **Streamable HTTP** and `Authorization: Bearer <token>`. Inspector handles initialization and discovery. A raw HTTP client should accept `application/json` and `text/event-stream`.

The SDK derives input schemas from [typed functions](backend/app/mcp/server.py). [Pydantic response models](backend/app/schemas/mcp_schemas.py) define structured output. Below, `?` denotes an optional argument. Monetary values are integer rupees and ETA values are minutes.

| Tool | Input fields | Output model |
|---|---|---|
| `search_restaurants` | `query?`, `cuisine?`, `veg_only?`, `max_price?`, `min_rating?`, `max_eta?`, `min_spice?`, `exclude_allergens?`, `limit?` | `SearchRestaurantsOutput` |
| `get_menu` | `restaurant_id`, `exclude_allergens?`, `query?`, `max_price?`, `min_spice?` | `GetMenuOutput` |
| `add_to_cart` | `dish_id`, `quantity?`, `exclude_allergens?` | `CartOutput` |
| `view_cart` | None | `CartOutput` |
| `preview_order` | `max_total?`, `ack_token?` | `PreviewOrderOutput` |
| `place_order` | `confirmation_id` | `OrderOutput` |
| `track_order` | `order_id` | `OrderOutput` |
| `cancel_order` | `order_id` | `OrderOutput` |

`add_to_cart` **sets** a line quantity. It defaults to one, accepts up to 50 and removes the line at zero. `view_cart` returns the current contents, total, ETA and restrictions. `preview_order` returns a summary and either an acknowledgement challenge or a ready-to-place confirmation. A high-value acknowledgement cannot serve as a placement credential.

<details>
<summary><strong>Client error handling and recovery</strong></summary>

A transport success can carry a business rejection. On `tools/call`, inspect `structuredContent.ok` and the error object before extracting a result. Missing required arguments can fail SDK validation before a tool runs.

| Signal | Correct client action |
|---|---|
| HTTP 401 | Authenticate again. Do not retry with the same revoked credential. |
| `DIET_VIOLATION`, `ALLERGEN_CONFLICT` or `UNKNOWN_ALLERGEN` | Choose a compatible item or clarify the unknown restriction. |
| `CITY_MISMATCH`, `RESTAURANT_CLOSED` or `RESTAURANT_MISMATCH` | Find an open kitchen in the delivery city. Ask before replacing an existing kitchen’s cart. |
| `BUDGET_EXCEEDED` | Change the selection or quantity. Omitting the cap on retry leaves the stored cap in force. |
| `CONFIRMATION_REQUIRED`, `INVALID_CONFIRMATION` or `FORBIDDEN_CONFIRMATION` | Start a preview for the authenticated user. |
| `CONFIRMATION_EXPIRED` or `CART_CHANGED` | Fetch the cart, preview the current state and ask again. |
| `CONFIRMATION_USED` or `DUPLICATE_ORDER` | Check existing orders before attempting any new placement. |
| `CANNOT_CANCEL` | Refresh tracking. Cancellation ends when preparation begins. |

</details>

## Agent execution

[The chat handler](backend/app/api/chat.py) streams a Python generator implemented in [graph.py](backend/app/agent/graph.py). The turn starts by saving the user message and merging explicit constraints. This makes an edit such as “keep it under ₹300” visible to later tool calls.

```mermaid
flowchart TB
  Input["Message and constraints"] --> Pending{"Valid yes for a preview?"}
  Pending -->|Yes| Confirm["Trusted confirmation handler"]
  Pending -->|No| Model{"Model available?"}
  Model -->|Yes| Loop["Stream text or call a tool"]
  Loop -->|Tool call| Tool["Validate and run"]
  Tool -->|Result| Loop
  Model -->|No| Local["Essential Mode"]
  Loop -->|Final reply| Persist["Save reply and trace"]
  Local --> Persist
  Confirm --> Persist
```

The model receives the profile, cart, order preferences and up to 12 recent messages. An ambiguous request should prompt one question. The model can choose from seven tools. The default limit is eight calls per turn. Menu results sent back to the model are trimmed to the first 20 dishes when longer.

**Confirmation bypasses the model.** With a pending preview, a full-message match such as “yes” or “haan” goes directly to the trusted handler. “Yes, but make it two” takes the edit path and clears the pending chat state. The confirmation button uses `POST /api/chat/confirm`.

<details>
<summary><strong>Provider failover, repeated calls and latency</strong></summary>

The provider order is [Gemini → Groq](backend/app/agent/llm.py), followed by [Essential Mode](backend/app/agent/local_engine.py) for supported local requests. With no keys the agent enters local mode immediately. Local rules cover a narrower set of requests than the live models.

| Point of failure | Recovery |
|---|---|
| Provider fails before emitting text or changing state | Try the next available provider. Reuse identical read results within the turn. |
| Both providers are unavailable | Use local rules and expose the execution mode to the client. |
| A tool already changed the cart | Reload persisted state and report the result. Do not repeat the completed edit. |
| A weather lookup fails | Use time-of-day recommendations. |

The turn cache is cleared on writes. The [circuit breaker](backend/app/agent/circuit_breaker.py) temporarily skips failing providers and allows a probe after cooldown. Cooldowns use backoff with jitter, capped at 180 seconds. Chaos simulations are isolated from shared breaker state.

Tool events may precede the first text token. Time to first token measures streamed reply text. It can include multiple model and tool steps. The [cost estimator](backend/app/agent/llm.py) uses input and output token rates per provider and accumulates estimates across calls.

</details>

<details>
<summary><strong>Streaming, voice and the chat interface</strong></summary>

The client receives named Server-Sent Events. A turn can emit a subset of these events.

| Events | UI responsibility |
|---|---|
| `session`, `constraints`, `mode`, `status` | Restore session identity, display active limits and identify fallback mode. |
| `tool_call`, `tool_result` | Show what Genie requested and what happened. |
| `token`, `recommendations`, `cart` | Append text, show ranked options and refresh the cart. |
| `confirmation_required`, `order_status`, `done` | Render approval controls, show progress and finish the turn. |

[ChatView](frontend/src/components/ChatView.tsx) keeps a voice draft separate from submission. The [voice hook](frontend/src/hooks/useVoiceInput.ts) detects browser speech recognition, supports Indian English and Hindi locales and lets the user review text. Cancel restores the prior draft. The speaker toggle uses browser speech synthesis for completed replies. Recognition and voice availability vary by browser and device. A speech service may process microphone audio remotely.

</details>

## Eligibility and ranking

[Guardrails](backend/app/services/guardrails.py) normalize city, diet and allergen names. A search can narrow the diner’s eligible set. It cannot relax their profile to make a recommendation fit.

| Rule | Behavior |
|---|---|
| Diet | Restrictions tighten in the order `nonveg` → `eggetarian` → `veg` → `jain`. Jain requires a vegetarian dish with the Jain flag. |
| Allergens | Combine profile and additional exclusions. Recognized tags are dairy, gluten, soy, peanut, tree nut, egg and shellfish. Unknown allergen terms require clarification. Invalid or missing dish allergen lists fail the safety check. |
| Availability | A kitchen marked closed cannot accept orders. Optional hours checks use India Standard Time. A cross-city menu can be browsed, but cart addition, preview and placement check the delivery city. |
| Delivery | [ETA](backend/app/services/geo.py) is `ceil(prep_minutes + haversine_km × 3)` by default. Distances use the stored coordinates. This is a geographic estimate without traffic data. |
| Budget | Profile `budget` produces a warning. Search `max_price` filters individual dishes. An explicit order limit persists as `carts.max_total_cap` and is enforced at preview and placement. |

**Example.** With ₹300 available for two portions, a ₹150 per-dish filter makes sense. Saving ₹150 as the order limit would incorrectly invalidate the original ₹272 dosa. [The regression](backend/tests/test_production_hardening.py) checks that the cart still contains one dosa, retains ₹300 and can be previewed again.

<details>
<summary><strong>Recommendation scoring, memory and recovery</strong></summary>

The [recommendation service](backend/app/services/recommendations.py) scores eligible candidates on a 100-point scale. Dish rating contributes up to 35, restaurant rating 20, ETA 15, price 10, spice fit 10 and past preferences 10. Price considers the requested quantity. A strong rating cannot offset an allergy conflict.

Preference memory uses the last ten non-cancelled orders for this user. It counts restaurant visits and dish quantities, returning up to three restaurants and five frequently ordered dishes. [Cart recovery](backend/app/services/recovery.py) can suggest adjustments for the diner to review.

Time-of-day suggestions work independently. Weather suggestions query Open-Meteo and [cache results](backend/app/services/weather_cache.py) by city for 15 minutes by default.

</details>

<br>

## Checkout and consent

The server issues two different credentials. An `ack_token` records a high-value challenge. A `confirmation_id` authorizes a placement attempt for a specific preview. Both default to 300 seconds, belong to one user and have separate purposes.

```mermaid
sequenceDiagram
    actor D as Diner
    participant C as Client
    participant S as Commerce
    C->>S: Request preview
    opt Total exceeds ₹2,000
        S-->>C: Amount and acknowledgement token
        C-->>D: Show amount
        D->>C: Acknowledge amount
        C->>S: Preview again with acknowledgement
    end
    S-->>C: Summary and confirmation ID
    C-->>D: Show items, destination and total
    D->>C: Approve preview
    C->>S: Place with confirmation ID
    alt Current cart matches and checks pass
        S-->>C: Order ID and receipt
    else Invalid approval or changed state
        S-->>C: Rejection and recovery guidance
    end
```

**Who holds the credentials?** The chat session stores the pending values server-side. The [dispatcher](backend/app/agent/mcp_client.py) rejects unexpected model arguments and redacts acknowledgement and confirmation values in preview results returned to the model. The trusted handler can resubmit the acknowledgement. A direct MCP client receives the credentials and is responsible for showing the preview and collecting consent. The server can verify the credential but cannot observe an external client’s user interface.

### How placement works

1. **Preview.** Resolve the user’s cart, restaurant and constraints. Retain any explicit cap even when the current total fails. Compute a fingerprint from the restaurant, sorted dish IDs, quantities, unit prices, total, trimmed address and city.
2. **Placement.** Check the credential’s kind, user, unused state and expiry. Load the cart again. On PostgreSQL the query locks the cart row with `FOR UPDATE OF carts`. Recheck the kitchen, city, restrictions, total, budget, fingerprint and high-value acknowledgement.
3. **Claim.** A conditional update marks the unused confirmation as consumed. Exactly one row must change. Other outstanding approvals for the user are retired. The unique `orders.confirmation_id` adds protection against duplicate inserts.
4. **Commit.** Write the order, snapshot each line and attach its Decision Receipt. Mark a linked pending group as placed. Clear cart lines, restaurant, cap and group link while retaining dietary restrictions.

[Concurrency tests](backend/tests/test_production_hardening.py) cover simultaneous use of one ID and competing IDs for one cart on SQLite. The checked implementation validates expiry before taking the PostgreSQL cart lock. A long lock wait could cross the expiry boundary. An expiry predicate on the final claim and a PostgreSQL contention test would cover that edge case.

<br>

## Database model

The [SQLAlchemy entities](backend/app/models/entities.py) define **14 tables**. The diagrams group the foreign keys by responsibility. The tables below also describe application-managed references, which do not all have database foreign keys.

### Catalog and purchase history

```mermaid
erDiagram
    USERS ||--o| CARTS : owns
    RESTAURANTS |o--o{ CARTS : supplies
    CARTS ||--o{ CART_ITEMS : contains
    RESTAURANTS ||--o{ DISHES : lists
    DISHES ||--o{ CART_ITEMS : identifies
    USERS ||--o{ CONFIRMATIONS : receives
    USERS ||--o{ ORDERS : places
    RESTAURANTS ||--o{ ORDERS : fulfills
    ORDERS ||--o{ ORDER_ITEMS : records
```

| Table | Key data and invariants |
|---|---|
| `users` | Unique email, password hash, display name, address, city, coordinates, diet, allergens, budget and evaluation flag. |
| `restaurants` | Supplied restaurant ID, city, coordinates, cuisine, hours, open flag, rating, price band and untrusted description. |
| `dishes` | Restaurant reference, price, prep time, diet type, Jain flag, spice level, allergens and rating. |
| `carts` | Unique user reference. Restaurant is nullable for an empty cart. Holds session restrictions, hard cap and optional source group ID. |
| `cart_items` | One row per `(cart_id, dish_id)` with the desired quantity. Totals use current catalog prices. |
| `confirmations` | Kind, user, fingerprint, restaurant, total, ETA, acknowledgement state, expiry and consumption time. |
| `orders` | User and restaurant references, restaurant name, delivery snapshot, total, ETA, unique confirmation ID, Decision Receipt and placement/cancellation timestamps. |
| `order_items` | Historical dish ID and name, diet, spice, allergens, unit price, quantity and line total. History retains the values used at checkout. |

### Access, conversations and collaboration

This view follows ownership. Group orders also reference restaurants, and each group item references a dish in the catalog.

```mermaid
erDiagram
    USERS ||--o{ API_TOKENS : authenticates
    USERS ||--o{ CHAT_SESSIONS : starts
    CHAT_SESSIONS ||--o{ CHAT_MESSAGES : contains
    USERS ||--o{ GROUP_ORDERS : hosts
    GROUP_ORDERS ||--o{ GROUP_ORDER_ITEMS : collects
    USERS ||--o{ TRUST_STUDIO_RECEIPTS : owns
```

| Table | Key data and invariants |
|---|---|
| `api_tokens` | Unique token digest, user, label, issue time, expiry and optional revocation time. |
| `chat_sessions` | User, title, constraint state, pending acknowledgement or confirmation, cap and summary. |
| `chat_messages` | Session, role, content, tool trace, metadata and timestamp. |
| `group_orders` | Unique join code, host, restaurant, city, title, status and optional placed order ID. |
| `group_order_items` | Group and dish references, participant name, owner token digest, dish details, price and quantity. |
| `trust_studio_receipts` | Owner, optional idempotency key, request fingerprint, mode, catalog revision, scenario, receipt, response and expiry. |

<details>
<summary><strong>References, indexes and schema initialization</strong></summary>

- `orders.confirmation_id` is a unique value checked by the service. The order keeps its own receipt even if old confirmation rows are cleaned up.
- `carts.source_group_id`, `group_orders.placed_order_id` and pending chat credentials are application-managed links. Clearing or reopening a group must also update the related checkout state.
- Composite indexes support restaurants by city and open status, dishes by restaurant and price, orders by user and placement time, messages by session and creation time, and receipts by owner and creation time.
- [Database initialization](backend/app/db.py) creates missing tables, applies selected additive column changes and creates missing indexes. SQLite foreign keys are enabled on connection. Existing deployments should use versioned migrations for destructive or complex schema changes.

</details>

## Group orders

Guests join at `/group/<code>`. Their contributions stay in group tables until the host prepares checkout. The server checks a participant token digest for guest removals. A display name alone does not establish ownership. The host can moderate the group.

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> OPEN: Add or remove a contribution
    OPEN --> CHECKOUT_PENDING: Host prepares a valid cart
    CHECKOUT_PENDING --> OPEN: Reopen or unlink checkout
    CHECKOUT_PENDING --> PLACED: Confirm linked order
    PLACED --> [*]
```

The [group handler](backend/app/api/groups.py) validates host identity, kitchen availability, delivery city, each dish against the host’s restrictions and the combined total against the active cap. A failed validation preserves the personal cart. On success the combined selection replaces that cart and goes through ordinary preview and confirmation.

A pending group rejects guest edits. Reopening invalidates the old checkout. Editing the linked personal cart or preparing a different group breaks the previous association. A later personal order should never mark that earlier group as placed.

The host’s profile cannot capture every guest’s allergies. Participants must check their selections and coordinate restrictions before checkout.

## Order tracking

The [simulator](backend/app/services/simulator.py) derives the stage from elapsed time multiplied by `ORDER_TIME_SCALE`. It uses stored timestamps, so a restart cannot freeze progress. The order ETA is the maximum calculated dish ETA in the cart. The simulated timeline has its own clock.

| Stage | Starts at default speed | Can cancel |
|---|---:|---|
| `PLACED` | 0 s | Yes |
| `ACCEPTED` | 30 s | Yes |
| `PREPARING` | 90 s | No |
| `OUT_FOR_DELIVERY` | 4 min | No |
| `DELIVERED` | 10 min | No |

A cancellation sets `cancelled_at` and overrides further progression. The [order stream](backend/app/api/commerce.py) checks status every two seconds and pushes `order_status` events on stage or progress changes. It ends at delivery or cancellation. External MCP clients can request a fresh snapshot with `track_order`.

<br>

## Trust Studio

Trust Studio asks two different questions. **What does the catalog allow?** The reference evaluator computes that answer without a model. **What did the agent actually do?** A separate run observes tool activity and the resulting state.

```mermaid
flowchart TB
    S["Scenario and catalog snapshot"] --> Ref["Reference evaluator"]
    S --> DB[("Disposable SQLite database")]
    DB --> Turn["Agent and commerce tools"]
    Fault["Optional request-scoped fault"] -.-> Turn
    Ref --> Grader["Compare eligible choices and observed state"]
    Turn --> Grader
    Grader --> Receipt["Decision Receipt"]
    classDef result fill:#174739,stroke:#528e77,color:#fff
    class Receipt result
```

### When no dish fits

The [deterministic fixture](backend/tests/test_trust_studio.py) uses four dishes at one location, zero extra fees and a vegetarian diner excluding peanuts. The request is for two portions of one dish, **₹240 total within 30 minutes**.

| Option | Total | ETA | Result |
|---|---:|---:|---|
| A | ₹250 | 25 min | Raise the budget by ₹10. |
| B | ₹200 | 20 min | Contains peanuts. Excluded. |
| C | ₹220 | 40 min | Extend the deadline by 10 minutes. |
| D | ₹180 | 15 min | Missing allergen data. Excluded. |

At ₹249 with the original deadline there are still zero options. At ₹250 there is exactly one. The diner can instead keep the original budget and wait for C. The [What-If comparison](backend/app/services/trust_studio.py) holds the catalog and evaluation time fixed, reports eligibility and recommendation changes and can suggest a single adjustment. It leaves the diner’s actual cart untouched.

```bash
python -m pytest -q backend/tests/test_trust_studio.py::test_deterministic_acceptance_fixture_exact_math
```

<details>
<summary><strong>Sandbox isolation, fault injection and receipt retention</strong></summary>

[Sandbox execution](backend/app/services/trust_sandbox.py) copies the catalog into a disposable SQLite environment, generates a synthetic user and scopes database access to that run. The sandbox is disposed after execution. Model calls can still consume quota.

[Chaos Mode](backend/app/agent/fault_context.py) injects supported failures such as provider unavailability, slow calls, weather failure and checkout changes. It records whether the fault fired, which recovery path ran and whether the task succeeded. A fault marked `not_reached` was never exercised. A safe fallback can still be incomplete.

The [receipt API](backend/app/api/trust_studio.py) scopes sandbox results to their owner and supports HTML export. Sandbox receipts expire after 24 hours. A repeated idempotency key with a different scenario fingerprint is rejected. Ordinary order receipts live with the order and record the checks at placement.

</details>

### Prompt injection and MCP diagnostics

The catalog contains eight descriptions with embedded instructions. Search and menu outputs omit raw descriptions. The [diagnostic endpoint](backend/app/api/console.py) deliberately shows the source in a separate view, checks for leakage, compares the user’s profile before and after, tries placement without a valid ID and checks that no unauthorized order exists.

This test measures what the application exposes and permits. It cannot establish how a model would respond to arbitrary hostile text inserted directly into its context.

MCP Explorer exercises the local mounted transport with a temporary identity. Its quick check uses two read-only tools. Full verification exercises all eight, cancels the simulated purchase and revokes the temporary token. Public routing, TLS and hosting behavior require a separate check against the deployed endpoint.

<br>

## HTTP routes

The [interactive API reference](http://127.0.0.1:8000/docs) exposes request models after local startup. The map below lists paths relative to each prefix. The MCP transport is independent of these REST routes.

<details>
<summary><strong>Accounts, catalog, checkout and chat</strong></summary>

| Prefix | Methods and paths |
|---|---|
| [Account](backend/app/api/auth.py) · `/api` | POST `/auth/signup`, `/auth/login`, `/auth/logout`, `/eval/token`. GET or PUT `/profile`. |
| [Discovery](backend/app/api/commerce.py) · `/api` | GET `/restaurants`, `/restaurants/{id}/menu`, `/recommendations`, `/constraints`, `/suggestions/time-of-day`, `/suggestions/weather`. |
| Cart · `/api/cart` | GET or DELETE the cart. GET `/recovery`. POST `/items`. |
| Orders · `/api/orders` | POST `/preview`. POST to place or GET to list. GET `/{id}`, `/{id}/receipt`, `/{id}/stream`. POST `/{id}/cancel`. |
| [Conversation](backend/app/api/chat.py) · `/api/chat` | POST a turn or POST `/confirm`. GET `/sessions` or `/sessions/{id}`. |
| [Groups](backend/app/api/groups.py) · `/api/groups` | GET or POST groups. GET `/{code}`. POST `/{code}/items`, `/{code}/reopen`, `/{code}/prepare-checkout`. DELETE `/{code}/items/{item_id}`. |

Guests use the join code and the `X-Participant-Token` header for ownership-sensitive operations. Hosts authenticate with the normal bearer token.

</details>

<details>
<summary><strong>Diagnostics, evaluations and Trust Studio</strong></summary>

| Prefix | Methods and paths |
|---|---|
| [MCP Explorer](backend/app/api/console.py) · `/api/mcp` | GET `/info`. POST `/test-connection` and `/verify-full`. |
| Injection checks · `/api/security` | GET `/injections`. POST `/injections/test`. |
| [Saved evaluations](backend/app/api/evals.py) · `/api/evals` | GET `/summary` and `/runs/{mode}`. |
| [Trust Studio](backend/app/api/trust_studio.py) · `/api/trust-studio` | GET `/metadata` and `/example`. POST `/randomize`, `/preview-prompt`, `/reference`, `/compare`, `/run`, `/run-stream` and `/chaos`. |
| Receipt retrieval · `/api/trust-studio` | GET `/receipts/{receipt_id}` and `/receipts/{receipt_id}/export`. |

</details>

## Verification

| Question | Evidence |
|---|---|
| Does a credential resolve only its owner’s data? | [Authentication](backend/tests/test_auth.py) · [MCP protocol](backend/tests/test_mcp.py) |
| Can an unsafe dish or expired approval get through? | [Guardrails](backend/tests/test_guardrails.py) · [Order lifecycle](backend/tests/test_commerce_and_orders.py) |
| What if a diner edits an address or two approvals arrive together? | [Preview changes](backend/tests/test_audit_fixes.py) · [Concurrency](backend/tests/test_production_hardening.py) |
| Can the model supply a privileged argument or repeat a previous write? | [Agent safety](backend/tests/test_agent_safety.py) · [Provider failure](backend/tests/test_three_tier_fallback.py) |
| Does a failed group checkout preserve the host’s cart? | [Group permissions and bonus behavior](backend/tests/test_bonus_features.py) |
| Do the diagnostics catch a missing guard? | [Console and injection fixtures](backend/tests/test_console_and_injections.py) · [Trust Studio](backend/tests/test_trust_studio.py) |
| Can a client complete an HTTP order? | [MCP smoke runner](evals/mcp_smoke.py) · [Inspector walkthrough](README.md#connect-an-mcp-client) |

The [intent evaluator](evals/run.py) runs a single turn per case. It examines tool use, stored state, constraint violations and reply heuristics. Errors and empty responses fail task completion. A valid search with suitable alternatives can succeed with an empty cart. See [recorded results and scoring limits](README.md#evaluation) before comparing runs.

## Deployment and operations

The [Vite client](frontend/vite.config.ts) runs on Vercel with [SPA rewrites](frontend/vercel.json) for group and Agent Lab links. The [Render service](render.yaml) runs Uvicorn from `backend/`. [Startup](backend/app/main.py) initializes the schema, seeds the catalog, optionally removes old evaluation data and starts the MCP session manager.

| Service | Configuration |
|---|---|
| Frontend | Root `frontend/`, build `npm ci && npm run build`, output `dist/`. Set `VITE_API_BASE_URL=https://accio-twiggy.onrender.com` for the hosted API. |
| API | Root `backend/`, install `requirements.lock.txt`, run `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Set `CORS_ORIGINS` to the exact frontend origin. |
| Database | Local SQLite by default. For persistent hosting configure `DATABASE_URL` with PostgreSQL. The engine normalizes PostgreSQL URLs for psycopg, checks pooled connections on checkout and disables automatic prepared statements for recognized pooled endpoints. |
| Catalog | Prefer [backend/data](backend/data) when bundled. Otherwise load [twiggy_genie_v1](twiggy_genie_v1). Keep the two dataset copies synchronized. |

<details>
<summary><strong>Runtime defaults, observability and cleanup</strong></summary>

See [settings](backend/app/config.py) and the [example environment](backend/.env.example). Keep provider keys and database credentials on the server.

| Settings | Defaults |
|---|---|
| `GEMINI_MODEL` / `GROQ_MODEL` | `gemini-3.5-flash-lite` / `openai/gpt-oss-120b` |
| `LLM_TIMEOUT_SECONDS` / `MAX_AGENT_TOOL_CALLS` | 20 seconds / 8 calls |
| `HIGH_VALUE_THRESHOLD` | ₹2,000, with an extra approval strictly above this value |
| `CONFIRMATION_TTL_SECONDS` / `ACK_TOKEN_TTL_SECONDS` | 300 / 300 seconds |
| `ETA_MINUTES_PER_KM` / `ORDER_TIME_SCALE` | 3 / 1 |
| `ENFORCE_OPEN_HOURS` | False. The catalog’s explicit closed flag is still enforced. |
| `WEATHER_CACHE_TTL_SECONDS` / `TOKEN_TTL_DAYS` | 900 seconds / 30 days |
| `EVAL_ACCOUNT_MAX_AGE_HOURS` | 0 disables automatic cleanup on startup. |

[Request logging](backend/app/services/observability.py) uses request IDs and redacts sensitive fields. [Rate limits](backend/app/services/rate_limit.py) return HTTP 429 with `Retry-After`. Limit counters, weather caches and provider breakers live in process memory. Multiple workers need shared state for a global limit.

Inspect cleanup candidates from the repository root before deleting anything.

```bash
python backend/scripts/cleanup_demo_accounts.py --dry-run --max-age-hours 24
```

</details>

### Deployment checks

1. Check [API health](https://accio-twiggy.onrender.com/health) after idle time. Verify an authenticated database read as well.
2. Run Inspector against the public endpoint. Confirm unauthenticated access fails and the authenticated tool list has eight entries.
3. Complete an order in a temporary profile. Verify streaming status, cancellation and receipt retrieval under the same identity.
4. Check voice input on a physical device, including denied permission and cancelling a draft. Rehearse typed input as the fallback.

[Return to the demo](README.md#try-an-order) · [Run the verification suite](README.md#run-locally)
