# Twiggy Genie architecture

## 1. Request paths

A React client, an external MCP client and the built-in chat agent share the same catalog and checkout services. Model access is optional for commerce. All orders are simulated.

```mermaid
flowchart LR
    UI[React browser] -->|REST and SSE| API[FastAPI]
    API --> Agent[Chat turn loop]
    Agent -->|Validated calls| Tools[Eight MCP functions]
    Client[External MCP client] -->|Streamable HTTP| Tools
    API --> Core[Commerce services]
    Tools --> Core
    Core --> DB[(SQLite or PostgreSQL)]
```

- `frontend/src/api.ts` manages authenticated requests, session expiry and streamed responses. `App.tsx` routes the shopping views, shared group links and Agent Lab.
- `backend/app/main.py` initializes storage, seeds the catalog, mounts the API routers and normalizes MCP paths. `/health` reports configuration. It cannot establish provider availability.
- `backend/app/mcp/server.py` exposes a stateless HTTP endpoint. Bearer middleware binds the authenticated user ID to the request context and resets it after dispatch. Tool inputs come from annotated functions and results use Pydantic models in `schemas/mcp_schemas.py`.
- `agent/mcp_client.py` invokes those same functions in-process for chat. This avoids a network hop and keeps commerce validation identical. Network transport is exercised separately by MCP Inspector and `evals/mcp_smoke.py`.

## 2. Identity and data ownership

Signup uses salted scrypt password hashes. Login and evaluation sessions issue random opaque bearer tokens. Storage retains token hashes, owner, expiry and revocation state. A fresh `/api/eval/token` call creates a separate evaluation user. The browser stores the active bearer locally and clears session state on authenticated 401 responses.

| State | Owner and boundary |
|---|---|
| Restaurant, Dish | Shared catalog. Each dish belongs to one kitchen |
| User, ApiToken | Profile and authenticated identity. Tool arguments cannot select another account |
| Cart, CartItem | One cart per user across conversations. Lines belong to one restaurant |
| ChatSession, ChatMessage | Per-user conversation state, pending checkout and tool history |
| Confirmation | User, kind, fingerprint, total, expiry and consumption time |
| Order, OrderItem | Owner and purchase-time snapshots. Unique confirmation ID |
| Group and participant lines | Host controls checkout. Participant token hashes authorize guest removal |

The session and cart have different lifetimes. Opening another conversation does not create a separate personal cart. The server checks the current cart again when an older conversation attempts checkout.

## 3. Search and safety

`services/commerce.py` scopes search to the delivery city. Browsing a menu in another city is allowed. Add, preview and placement reject city mismatches. A false open flag always wins. Optional time-based checks use Indian local time.

For each dish the service computes `ceil(prep_minutes + haversine_km × ETA_MINUTES_PER_KM)`. The default travel multiplier is 3. A cart uses the slowest line. This estimate is separate from the accelerated status simulator.

Diet restrictions tighten across a session. Jain requires both vegetarian classification and the Jain-friendly flag. Eggetarian permits vegetarian and egg dishes. The service combines saved and session exclusions, normalizes aliases and rejects unknown allergen inputs. The seed loader rejects missing or malformed allergen declarations. An explicit empty list means the dataset lists no allergens. Cross-contact information is unavailable.

Restaurant descriptions are untrusted. Search and menu projections omit them. The injection demo deliberately displays the original fixture in a separate diagnostic view. It exercises search, menu projection, profile preservation, missing-confirmation rejection and absence of orders on a temporary identity. It does not send the original description to a model. The demo revokes its token on exit.

## 4. Three distinct price concepts

| Value | Meaning | Enforcement |
|---|---|---|
| `User.budget` | Default preference | Warning |
| `search_restaurants.max_price` | Per-dish search ceiling | Limits the current query |
| `Cart.max_total_cap` | Explicit whole-order ceiling | Checked at preview and placement |

Example: two servings under ₹300 can trigger a search with `max_price=150`. That search leaves the total cap at ₹300. Recommendation scoring converts a unit ceiling to a line ceiling before comparing quantity. A failed preview retains its cap. Users can edit quantities, clear the cart or explicitly change the budget. An over-cap draft can exist while editing. It cannot pass checkout.

## 5. Agent loop and recovery

`agent/graph.py` implements an explicit Python turn loop using LangChain messages and streaming model adapters. It extracts constraints, restores conversation context and adds aggregate past-order preferences. Gemini is first, followed by Groq if configured. Circuit breakers, timeouts, a per-turn tool budget and a read cache bound the work. Mutations invalidate read results. Essential Mode handles supported intents when providers are unavailable. Its language coverage is lower than a model's.

The dispatcher validates strict tool arguments. The model has no placement tool and cannot submit an acknowledgement token. Model-facing results omit privileged confirmation values. Server-side session state stores the pending credentials. The browser receives token deltas, tool events, recommendations, constraints and a final timeline over SSE. Provider, fallback, cache hits, latency, first-token timing and estimated cost help diagnose a slow turn. Provider costs are estimates based on token usage and the configured price table.

## 6. Order state and collaboration

Order status derives from elapsed time since placement. At scale 1, transitions occur at 0, 30, 90, 240 and 600 seconds.

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED
    ACCEPTED --> PREPARING
    PREPARING --> OUT_FOR_DELIVERY
    OUT_FOR_DELIVERY --> DELIVERED
    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
```

`GET /api/orders/{order_id}/stream` pushes status updates to chat. A reconnect can recompute progress from the timestamp. No background worker is required for progression.

A shared group link authorizes participation. The host prepares checkout after validating the aggregated lines against the host's effective restrictions and budget. Failed validation preserves the host cart. Pending groups block edits until reopened. Placed groups stay locked. The participant name is a label, not proof of ownership. Participants should avoid sharing invitation URLs publicly.

## 7. Checkout authorization

```mermaid
flowchart TD
    P[Preview current cart] --> H{Above ₹2,000?}
    H -->|No| C[Issue single-use confirmation]
    H -->|Yes| A[Request extra acknowledgement]
    A -->|User agrees, preview again| C
    C --> S[Show final summary]
    S -->|User confirms| V{Still valid?}
    V -->|Yes| O[Consume and place]
    V -->|No| R[Reject and refresh preview]
```

The trusted chat handler accepts a strict affirmative reply or the confirmation control. A different conversational turn clears pending consent. The confirmation fingerprint covers restaurant, sorted dish IDs, quantities, prices, total, delivery address and city. Placement rechecks owner, expiry, use, restaurant, restrictions, price and high-value acknowledgement. A conditional update consumes an unused credential and retires competing credentials. A unique order constraint provides a second check. Concurrent SQLite tests exercise duplicate submissions. Production PostgreSQL concurrency still deserves separate load testing.

External clients receive the credentials needed for the protocol. They must present the preview and collect approval. A valid ID proves that the service issued a preview. It cannot by itself establish who clicked a client-side approval control.

## 8. Diagnostics and operational limits

- **Trust Studio** supplies scenario building, What-If comparisons, request-scoped fault simulation and decision receipts. Live runs can use provider quota.
- **Developer Console** separates loopback transport verification from client documentation. The injection fixtures are diagnostic inputs. Each result applies only to its selected restaurant.
- **Eval Metrics** reads completed reports or bundled snapshots. Single-turn heuristic scores, direct service probes and independent HTTP journeys answer different questions.
- **Voice and suggestions** depend on browser speech capabilities, optional microphone permission and weather availability. Weather uses a per-city cache and falls back to time-of-day suggestions.
- **Operations** include request IDs, log-field filtering and process-local rate limits. Replicas do not share in-memory limiters, caches or circuit breakers. Configure ingress host restrictions when deploying the MCP service, whose SDK DNS rebinding protection is disabled in this version. Restrict access to demo endpoints if the application moves beyond hackathon use.
- **Data retention** is separate from token revocation. Review the cleanup script's dry run before deleting old demo identities. Keep test databases and local environment files outside version control.
