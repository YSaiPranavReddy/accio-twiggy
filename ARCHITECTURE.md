[← Twiggy Genie](README.md)

# How an order gets approved

The language model can search, edit a cart and request a preview. **It cannot place an order.** A separate Python handler acts on the diner’s confirmation, and the commerce service checks that the cart still matches the preview.

```mermaid
flowchart TB
    Chat["Genie chat"] --> Agent["Agent · 7 tools"]
    External["MCP client"] --> Server["Bearer auth · 8 tools"]
    Agent --> Tools["Shared tool functions"]
    Server --> Tools
    Tools --> Core["Commerce service"]
    Manual["Manual checkout"] --> Core
    Core --> DB[("SQLite / PostgreSQL")]
    classDef core fill:#113d32,color:#fffbee,stroke:#548376
    class Tools,Core core
```

The browser calls FastAPI. Genie invokes the registered MCP functions in-process. External clients reach those functions over Streamable HTTP. All three paths share the same cart and order rules.

<details>
<summary><strong>Request paths and source files</strong></summary>

| Entry point | Code path | Responsibility |
|---|---|---|
| Browser | [API client](frontend/src/api.ts) → [REST routes](backend/app/api/commerce.py) | Profiles, browsing, recovery, cart edits and order updates |
| Built-in Genie | [Chat SSE](backend/app/api/chat.py) → [turn loop](backend/app/agent/graph.py) → [dispatcher](backend/app/agent/mcp_client.py) | Translate intent into validated tool calls, then stream evidence and a reply |
| External client | [MCP server](backend/app/mcp/server.py) → [typed results](backend/app/schemas/mcp_schemas.py) | Authenticate the caller, expose tool schemas and return structured results |
| All three | [Commerce service](backend/app/services/commerce.py) → [database](backend/app/db.py) | Apply eligibility rules, reprice the cart and commit state changes |

The in-process path avoids a network call for every chat tool. It also means a successful conversation cannot verify the public endpoint. [MCP Inspector](README.md#connect-over-mcp) exercises the HTTP connection independently.

</details>

<br>

## From a request to a shortlist

A diner asks for spicy vegetarian food under ₹300, with no peanuts, in 30 minutes. The [constraint parser](backend/app/services/constraints.py) identifies the time expression first so that `30` never becomes a price.

The service checks city, availability, diet and allergens before it scores a dish. A favourite restaurant can lift an eligible dish higher in the list. It cannot bring an excluded dish back.

<details>
<summary><strong>How one chat turn runs</strong></summary>

> “Koi spicy veg dish under ₹300, 30 minutes mein, no peanuts.”

1. **Resolve the caller.** The bearer token identifies the user. Chat loads a session owned by that user, their current cart and recent preferences.
2. **Extract constraints.** The [parser](backend/app/services/constraints.py) handles time expressions before money. Here `30` describes minutes, `300` describes rupees and “spicy” requests a minimum spice level of 4. Exclusions combine with saved restrictions.
3. **Find candidates.** Search considers open kitchens in the delivery city. The backend checks diet and allergen declarations before ranking. If exact matches are unavailable, alternatives identify which softer constraints would change.
4. **Explain the shortlist.** Recommendation cards show the checks and score components. The model receives compact tool results. Raw restaurant descriptions never belong in search or menu projections.
5. **Edit, preview and wait.** Adding a dish changes the draft. Preview reprices the cart and returns an approval challenge. Only explicit approval can advance chat checkout.

</details>

<details>
<summary><strong>Diet, allergens, kitchen availability and ETA</strong></summary>

| Rule | Enforcement |
|---|---|
| City and availability | A menu can be viewed across cities. Add, preview and placement require the delivery city to match. The catalog’s closed flag always blocks ordering. Optional trading hours use IST. |
| Diet | Vegetarian accepts veg dishes. Jain additionally requires `jain_friendly`. Eggetarian permits veg and egg. A conversation can tighten the saved diet. |
| Allergens | Profile and session exclusions are combined. Aliases such as milk → dairy and groundnut → peanut are normalized. Unknown terms require clarification. The catalog loader rejects missing or malformed declarations. |
| ETA | Round up prep minutes plus Haversine distance in kilometres × 3 minutes/km by default. A cart uses its slowest line. This is a distance estimate, not a road-routing service. |
| Single kitchen | A personal cart holds one restaurant. Setting a line quantity to zero removes it. A switch requires clearing conflicting lines. |

</details>

<details>
<summary><strong>Ranking weights and preference memory</strong></summary>

The [ranking function](backend/app/services/recommendations.py) assigns up to **100 points** to eligible candidates. Price and ETA scores depend on the requested limits. A favourite can rank higher only after it passes the same checks as every other dish.

| Factor | Maximum points |
|---|---:|
| Dish rating | 35 |
| Kitchen rating | 20 |
| Delivery time | 15 |
| Line price | 10 |
| Spice fit | 10 |
| Past preference | 10 |

Preference memory uses up to ten recent non-cancelled orders, summarizing frequent dishes and favourite kitchens. A returning diner can ask for their usual. If a new exclusion rules it out, the saved preference cannot override that restriction.

</details>

### Why the ₹272 dosa still fits

The diner asks for two portions and keeps the ₹300 limit. Two ₹272 dosas would cost ₹544. A new search can use **₹150 per dish** while the cart keeps its **₹300 total cap**.

| Value | Purpose |
|---|---|
| `User.budget` | A preference. Crossing it triggers a warning. |
| `max_price` | A per-dish filter for one search. |
| `Cart.max_total_cap` | A hard order limit checked at preview and placement. |

The [budget regression](backend/tests/test_production_hardening.py) replays the two searches and checks that one dosa still costs ₹272, the cap remains ₹300 and a new preview succeeds. A failed preview also retains its cap on retry.

<br>

## Checkout authorization

A preview binds approval to the **items, quantities, prices, total, kitchen and delivery destination** shown to the diner. Both the approval and high-value acknowledgement expire after five minutes by default.

```mermaid
sequenceDiagram
    actor D as Diner
    participant C as Client
    participant S as Commerce
    C->>S: Request preview
    opt Total above ₹2,000
        S-->>C: Return acknowledgement token
        C-->>D: Show amount
        D->>C: Acknowledge
        C->>S: Preview again with token
    end
    S-->>C: Summary and confirmation ID
    C-->>D: Show final preview
    D->>C: Confirm
    C->>S: Place with confirmation ID
    S->>S: Recheck current cart and owner
    S-->>C: Order ID or rejection
```

At **₹2,000**, one final confirmation is enough. At **₹2,001**, the diner must first acknowledge the amount and then confirm the final preview.

<details>
<summary><strong>Who holds the confirmation credentials?</strong></summary>

**Inside Genie.** The dispatcher rejects unexpected tool arguments. The model cannot invoke `place_order` or pass a trusted acknowledgement. The handler stores pending credentials in the chat session and redacts them from model-facing tool results. A strict affirmative reply such as `yes` or `haan`, or the confirmation button, invokes the trusted path. Another conversational turn clears the pending approval.

**Outside Genie.** An MCP client receives the credentials because it must complete the protocol. It must present the summary and collect consent. The server can verify that it issued a valid preview for the current state. It cannot observe a human decision in another client.

</details>

<details>
<summary><strong>Stale previews, replay and concurrent orders</strong></summary>

| Change between preview and placement | Server response |
|---|---|
| No ID, unknown ID or another user’s ID | `CONFIRMATION_REQUIRED`, `INVALID_CONFIRMATION` or `FORBIDDEN_CONFIRMATION` |
| Expired or consumed ID | `CONFIRMATION_EXPIRED` or `CONFIRMATION_USED` |
| Different cart, price or address | The fingerprint check rejects the outdated preview. A more specific eligibility check may reject it first. |
| New allergen conflict, city mismatch, kitchen closure or lower cap | Eligibility and budget checks run again before placement. |
| Two concurrent approvals | A conditional update claims the unused credential. The transaction also retires other open credentials for that user. A unique order confirmation ID provides a second duplicate check. |

The fingerprint includes restaurant ID, sorted dish IDs, quantities, unit prices, total, delivery address and city. A hash alone cannot stop two simultaneous writes. The [concurrency tests](backend/tests/test_production_hardening.py) cover both reuse of one ID and competing IDs for one cart on SQLite. PostgreSQL contention should be tested separately before scaling.

</details>

## Personal and shared carts

One user has one personal cart across conversations. A shared group holds contributions separately until the host prepares checkout.

If a guest adds an egg dish to a vegetarian host’s group, the [group handler](backend/app/api/groups.py) rejects checkout before replacing the host’s cart. The guest can remove their own line and the host can retry.

<details>
<summary><strong>Group lifecycle and editing permissions</strong></summary>

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> OPEN: Guest adds or removes own item
    OPEN --> CHECKOUT_PENDING: Host validates combined cart
    CHECKOUT_PENDING --> OPEN: Reopen and invalidate approval
    CHECKOUT_PENDING --> PLACED: Host confirms order
    PLACED --> [*]
```

Only the host prepares checkout. Pending groups block edits until reopened. Reopening invalidates the previous approval. Placed groups stay locked. A guest’s participant credential establishes ownership of their lines.

Group views poll every four seconds. Order tracking uses a separate server-sent event stream. The link lets guests contribute without an account, so treat the invitation URL as private.

</details>

<details>
<summary><strong>Accounts, tokens and database ownership</strong></summary>

The [SQLAlchemy models](backend/app/models/entities.py) separate identity, conversation, draft and purchase history.

| State | Lifetime and owner |
|---|---|
| `User` and `ApiToken` | Passwords use salted scrypt. Opaque tokens are stored as hashes with expiry and revocation state. Each Quick Demo creates a new evaluation identity. |
| `ChatSession` and `ChatMessage` | The conversation owns its history and pending credentials. The API looks up the session under the authenticated user. |
| `Cart` and `CartItem` | One personal cart per user across conversations. Another chat can change that cart, which is why checkout revalidates it. |
| `Order` and `OrderItem` | The purchase records the owner, delivery details and line snapshots. Tracking and cancellation check ownership. |
| `GroupOrder` and `GroupOrderItem` | The host owns checkout. A guest can remove their own contribution using a participant credential. A display name alone grants no authority. |

</details>

<br>

## When a provider fails

Gemini handles the first attempt. If it fails before streaming text, Genie can try Groq. When neither provider is available, Essential Mode handles supported requests locally.

**The recovery path depends on what already happened.** If a tool has changed the cart, the agent reloads that state and reports it. Retrying the entire request could repeat a completed edit.

<details>
<summary><strong>Timeouts, circuit breakers and read caching</strong></summary>

The [agent loop](backend/app/agent/graph.py) streams LangChain message chunks. The default budget is eight tool calls per turn, with a 20-second provider timeout. A turn can contain several calls and take longer than one timeout.

| Situation | Response |
|---|---|
| Gemini fails before emitting text | Try configured Groq access when its circuit allows a request. |
| Both providers are unavailable before a mutation | [Essential Mode](backend/app/agent/local_engine.py) handles supported requests using local rules. It also runs when no provider is configured. |
| A provider fails after a cart mutation | Reload the cart and report the current state. Replaying a completed mutation could produce a different order. |
| A read repeats within a turn | Reuse the cached result for the same tool and arguments. Cart edits and cancellations invalidate the cache. |
| Weather fails | Fall back to time-of-day suggestions. Successful forecast data is cached per city for 15 minutes by default. |

The [circuit breaker](backend/app/agent/circuit_breaker.py) tracks provider health in each process. An open circuit skips calls until a recovery probe is allowed. The execution timeline reports routing, fallback reason, tool calls, cache hits, first-token time, elapsed time and estimated token cost.

</details>

## Live tracking

Chat receives tokens and tool events over server-sent events. After checkout, a separate authenticated stream pushes order progress until delivery, cancellation or disconnect.

The simulator calculates progress from the placement timestamp. A server restart preserves elapsed time. The demonstration clock runs independently of the shopping ETA.

<details>
<summary><strong>Delivery stages and stream lifetime</strong></summary>

`POST /api/chat` streams replies and tool events. After placement, [ChatView](frontend/src/components/ChatView.tsx) subscribes to `GET /api/orders/{order_id}/stream`. The endpoint checks ownership and emits status or progress changes until cancellation, delivery or disconnect.

| Elapsed time at scale 1 | Stage | Can cancel? |
|---:|---|:---:|
| 0:00 | PLACED | Yes |
| 0:30 | ACCEPTED | Yes |
| 1:30 | PREPARING | No |
| 4:00 | OUT_FOR_DELIVERY | No |
| 10:00 | DELIVERED | No |

The stream must stay open long enough for the last transition. A fixed limit of 120 two-second polls would cut it off at four minutes. The [lifecycle test](backend/tests/test_commerce_and_orders.py) advances a controlled clock through all five stages and checks that a different user cannot read the stream.

</details>

## Inside Trust Studio

The reference evaluator and the agent receive the same scenario. Trust Studio compares the actual outcome with the catalog’s eligible dishes and records the result in a **Decision Receipt**.

### The cost of one more option

A diner wants two vegetarian portions for **₹240 or less**, delivered in **30 minutes**, and has a peanut allergy. The [fixed test catalog](backend/tests/test_trust_studio.py) puts all four dishes at the same location and sets extra fees to zero. That isolates the reason each dish fails.

| Two portions | ETA | Why excluded | One change that works |
|---|---:|---|---|
| A · ₹250 | 25 min | ₹10 over budget | Raise the cap to ₹250 |
| B · ₹200 | 20 min | Contains peanuts | None within the allergy rule |
| C · ₹220 | 40 min | 10 minutes late | Allow 40 minutes |
| D · ₹180 | 15 min | Unknown allergens | Requires reliable allergen data |

The cheapest, fastest dish has missing allergen data. The evaluator excludes it before suggesting changes. **At ₹249, zero dishes qualify. At ₹250, exactly one does** with the original deadline. A diner who prefers to wait can keep the ₹240 cap and choose C instead.

<details>
<summary><strong>Reproduce the boundary and compare it with a live scenario</strong></summary>

From the repository root with backend dependencies installed, run the fixed test. It needs no model key.

```bash
cd backend
python -m pytest -q tests/test_trust_studio.py::test_deterministic_acceptance_fixture_exact_math
```

For a different catalog, [What-If](backend/app/services/trust_studio.py) evaluates both scenarios against the same snapshot and timestamp. It reports changes in eligible count, top choice, total and ETA. When the modified scenario has no matches, it checks which single constraint could change. These are suggestions for the diner. The comparison runs without a model call and leaves the cart untouched.

</details>

<details>
<summary><strong>How the sandbox separates a test from a real cart</strong></summary>

```mermaid
flowchart TB
    S["Scenario + catalog revision"] --> R["Reference evaluator"]
    S --> T["Temporary SQLite catalog"]
    T --> A["Synthetic user and agent turn"]
    F["Optional request-local fault"] -.-> A
    R --> G["Compare constraints and outcome"]
    A --> G
    G --> D["Owner-scoped Decision Receipt"]
    classDef green fill:#103b30,color:#fff9e8,stroke:#568674
    classDef cream fill:#fff3d7,color:#36280f,stroke:#be954b
    class R,A green
    class D cream
```

- **Scenario Builder** supports explicit inputs and seeded randomization. The [reference evaluator](backend/app/services/trust_studio.py) records exclusions and eligible dishes. What-If comparisons can identify a small change to a flexible constraint while keeping diet and allergen restrictions intact.

- **Sandbox isolation** uses a disposable SQLite database with a copied catalog and a scoped session factory. The agent can exercise real commerce code without modifying the personal cart. The [sandbox](backend/app/services/trust_sandbox.py) disposes of its database after the run. Live model calls may still consume quota.

</details>

<details>
<summary><strong>Chaos Mode and Decision Receipts</strong></summary>

- **Chaos Mode** installs an [allowlisted fault](backend/app/agent/fault_context.py) for one request. Cases include primary or dual provider outages, slow responses, weather failure, kitchen closure and cart changes after preview. A fallback to local rules can be safe yet degraded. A fault that was never reached receives `not_reached`.

- **Decision Receipts** distinguish execution status, user outcome and safety verdict. They also record policy and catalog revisions, constraints, selected items, blocking rules and routing. Sandbox receipts expire after 24 hours. An owner can export a receipt as HTML. Reusing an idempotency key for a different scenario is rejected.

</details>

<details>
<summary><strong>What the prompt injection demo verifies</strong></summary>

The diagnostic view intentionally displays the untrusted catalog text. The normal order path omits descriptions from menu and search results. The [demo endpoint](backend/app/api/console.py) checks known fixtures, measures whether the instruction leaked, compares the profile, attempts placement without a confirmation ID and checks that no order appeared. It revokes the temporary token afterward.

This is a direct test of the application boundary. It does not measure how a model would behave if arbitrary malicious text were placed directly in its context.

</details>

<br>

## Verification and deployment

A request can fail without breaking a safety rule. The evaluator records completion and safety separately. Checkout tests exercise the state changes that a single-turn benchmark cannot cover.

<details>
<summary><strong>Test map by engineering question</strong></summary>

| Question | Reproducible evidence |
|---|---|
| Can a new user obtain a token, update a profile and log out? | [Authentication tests](backend/tests/test_auth.py) |
| Does search honour restrictions and checkout reject invalid approvals? | [Guardrail tests](backend/tests/test_guardrails.py) · [Commerce tests](backend/tests/test_commerce_and_orders.py) |
| Do the tools work over an HTTP connection? | [MCP test suite](backend/tests/test_mcp.py) · [Independent HTTP runner](evals/mcp_smoke.py) |
| Can a model bypass approval or replay a failed turn? | [Agent safety](backend/tests/test_agent_safety.py) · [Provider recovery](backend/tests/test_three_tier_fallback.py) |
| What if the address changes or a guest adds an incompatible dish? | [Checkout regressions](backend/tests/test_audit_fixes.py) · [Group tests](backend/tests/test_bonus_features.py) |
| Do the diagnostics detect broken protection? | [Injection tests](backend/tests/test_console_and_injections.py) · [Sandbox tests](backend/tests/test_trust_studio.py) |
| How are incomplete tasks counted? | [Scorer](evals/run.py) · [Results and limitations](README.md#benchmarks) |

</details>

<details>
<summary><strong>Hosting, observability and operational limits</strong></summary>

- **Deployment.** Vercel serves the React app. Render runs FastAPI with PostgreSQL support. SQLite supports local development and disposable tests. [Configuration defaults](backend/app/config.py) and the [deployment manifest](render.yaml) define the runtime settings.

- **Diagnostics.** Request IDs connect HTTP and agent events. Structured logging filters sensitive fields. The browser clears expired authenticated sessions on 401. Demo profiles use synthetic details. For model-backed chat the prompt includes profile fields such as address and dietary exclusions, so use test data during demonstrations. Protect browser storage and keep tokens out of shared logs.

- **Scaling.** Rate limits, circuit state and caches are process-local. Multiple replicas need shared coordination for consistent global limits. The MCP SDK’s DNS rebinding protection is disabled in this configuration. Restrict accepted hosts at ingress.

- **Verification scope.** The panel’s loopback test, a local Inspector run and a public client connection exercise different paths. Check the deployed endpoint after proxy or host changes. The health endpoint reports configuration, not provider reachability.

- **Retention.** Revoking a token leaves stored evaluation data intact. Inspect [cleanup candidates](backend/scripts/cleanup_demo_accounts.py) using `--dry-run` before applying a retention policy.

</details>

[View benchmarks](README.md#benchmarks) · [Run the project](README.md#run-locally)
