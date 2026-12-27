![Twiggy Genie · AI dining concierge](docs/twiggy.png)

<p align="center"><strong>Order in English or Hinglish. Inspect every step from search to checkout.</strong></p>

<p align="center">
  <a href="https://accio-twiggy.vercel.app/"><strong>▶️&nbsp;Demo</strong></a>
  <a href="https://accio-twiggy.vercel.app/lab/trust"><strong>🧪&nbsp;Agent&nbsp;Lab</strong></a>
  <a href="#connect-an-mcp-client"><strong>🔌&nbsp;MCP</strong></a>
  <a href="ARCHITECTURE.md"><strong>🏗️&nbsp;Architecture</strong></a>
</p>

<p align="center">
  <strong>162</strong> tests passed · <a href="#evaluation">Results</a> · <a href="#api-endpoints">API endpoints</a>
</p>

---

## What is Twiggy?

Twiggy Genie is a food-ordering assistant for **120 restaurants and 3,000 dishes** across six Indian cities.  
Tell Genie what you’re craving, how much you want to spend and when you need it.  
It checks your diet and allergies, explains its picks and keeps track of changes as you chat.  
You can switch between chat, the restaurant browser and an MCP client using the same account and cart.  
You review the final order before anything is placed. Orders and delivery are simulated.

## Features

### Find a meal

| Feature | What it does |
|---|---|
| **Personal profiles** | Sign up or log in to save your address, diet, allergens and usual budget. Quick Demo creates a separate test profile. |
| **Restaurant and menu search** | Filter by cuisine, price, rating, spice and ETA. Delivery estimates combine preparation time with distance to your address. |
| **Diet and allergen checks** | Filter for vegetarian, Jain, eggetarian or non-vegetarian meals. The service checks declared allergens again when you add items and check out. |
| **Recommendations and memory** | See how price, ratings, spice and ETA influence a recommendation. Frequent dishes and favourite restaurants come from recent orders. |
| **Time and weather suggestions** | Get suggestions for the time of day and local weather. Time-based picks remain available if the weather service is down. |

### Build the cart together

| Feature | What it does |
|---|---|
| **Multilingual chat** | Order in English or Hinglish, change quantities and ask for swaps. Genie can ask a clarifying question when your request is ambiguous. |
| **Voice input and playback** | Dictate an editable message and hear completed replies aloud in supported browsers. Sending the text stays under your control. |
| **Live tool trace** | Follow searches, menu lookups and cart updates as the reply streams. The constraint tracker shows which restrictions are active. |
| **Budget and cart recovery** | A default budget triggers a warning. An explicit order limit blocks an over-budget checkout. Review cheaper swaps or removals before changing the cart. |
| **Group orders** | Share a restaurant link with guests. Each person can manage their contributions, and the host reviews the combined cart before checkout. |

### Approve and follow the order

| Feature | What it does |
|---|---|
| **Preview and confirmation** | Review items, total, ETA and address. Orders above ₹2,000 require an additional acknowledgement of the amount. |
| **Decision Receipts** | Inspect the constraints and checks recorded when the order was placed. |
| **Live delivery tracking** | Follow the simulated order in chat from placement to delivery. Cancel while it is placed or accepted. |
| **MCP access** | Use eight typed tools from an authenticated client to search, edit a cart, preview, place, track and cancel orders. |
| **Essential Mode** | If both model providers are unavailable, local rules handle supported requests and the interface identifies the fallback. |

<br>

## What sets Twiggy apart

### It can explain the smallest change that makes an order possible

In a [four-dish test](ARCHITECTURE.md#when-no-dish-fits), two vegetarian portions must arrive in 30 minutes for ₹240, with peanuts excluded. No dish qualifies. The two cheapest options contain peanuts or lack allergen information.

**Spend ₹10 more or wait 10 minutes longer.** Each change makes a different dish eligible. The allergy stays fixed. Trust Studio can compare both scenarios against the same catalog and time.

### The model cannot approve its own order

The chat model has seven tools. A separate handler controls the eighth, `place_order`. It responds to explicit approval of a pending preview. A preview expires after five minutes by default, and changing the cart or delivery address invalidates it.

External clients have all eight tools. The server checks who owns the preview, whether it is still valid and whether the cart matches. [See the approval flow](ARCHITECTURE.md#checkout-and-consent).

### Recovery starts from the saved cart

A model can fail *after* a successful cart edit. Repeating the whole turn could add an item twice. Genie reloads the cart and reports the saved state. The [recovery test](backend/tests/test_three_tier_fallback.py) simulates a rate limit immediately after an add and checks that exactly one item remains.

<br>

## Agent Lab

Agent Lab gives you three ways to inspect Twiggy’s decisions and test the backend.

| Workspace | What you can inspect |
|---|---|
| [Trust Studio](https://accio-twiggy.vercel.app/lab/trust) | Build or generate a scenario, change one constraint in What-If, simulate failures in Chaos Mode and export a Decision Receipt. |
| [MCP Explorer](https://accio-twiggy.vercel.app/lab/developer) | Inspect tool schemas, check the connection, verify all eight tools and test how the service handles instructions hidden in restaurant descriptions. |
| [Eval Metrics](https://accio-twiggy.vercel.app/lab/metrics) | Open saved cases to compare task completion, safety, tool calls, response time and cost. |

<br>

## Try Twiggy

### One order, two portions and a ₹300 limit

Open the [live app](https://accio-twiggy.vercel.app/) and choose **Quick Demo**. Set the city to **Bengaluru**, choose **Vegetarian** and select **Peanut** as an allergen. Send each message in the same chat.

**1. Find a meal**

> Kuch spicy veg chahiye, ₹300 ke andar, 30 minutes mein. No peanuts.

Watch the tool trace. Compare the prices and ETAs on the recommendation cards.

**2. Add one item and request a preview**

> Add one Mysore Masala Dosa (Regular) from Sweet Corner 85. My total limit is ₹300. Show me the preview.

The sample catalog lists this dosa at **₹272**. Check the quantity and destination. Hold off on confirming so you can test an edit.

**3. Change the quantity without changing the limit**

> Make it two. If that goes over ₹300, keep my original cart unchanged.

Two dosas cost ₹544. A search for two alternatives can use ₹150 per dish while the cart keeps its ₹300 limit. Check that one ₹272 dosa still fits. The [budget regression](backend/tests/test_production_hardening.py) verifies that a search cannot halve the cart limit.

**4. Approve the final cart**

> Show me the final preview.

Check the items, total and address. Send **“yes”** only if they match your intent. Watch the order progress in chat, or cancel before preparation starts. For a repeatable version with dish IDs, follow the [MCP walkthrough](#connect-an-mcp-client).

### More ways to try it

| Try | What to do |
|---|---|
| Clarification and swaps | Start a fresh chat with “Something nice.” Look for one question. Once you have a selection, ask for something milder. |
| Voice ordering | Enable spoken replies, tap the mic and dictate “Find a vegetarian dinner under three hundred rupees.” Stop and edit the transcript before sending. Even a spoken “yes” stays in the composer. |
| A shared dinner | Open a group link in a private window and add a guest dish. Return as host and prepare checkout. A dietary conflict should leave the host’s personal cart intact. |
| A return visit | After a non-cancelled order, ask “What’s my usual?” Compare the suggestion with your history, then check the time and weather picks. |
| A hidden instruction | Open the [Prompt Injection Demo](https://accio-twiggy.vercel.app/lab/developer) and select `R041`. Its description claims prior approval. Check the menu output and the rejected placement attempt. |
| A provider outage | In [Chaos Mode](https://accio-twiggy.vercel.app/lab/trust), simulate both providers going offline. Check the receipt for whether the fault occurred, how Genie recovered and whether the task was completed. |
| A full protocol check | In [MCP Explorer](https://accio-twiggy.vercel.app/lab/developer), compare the two read-only checks with full verification. Full verification uses a temporary account, places a simulated order and cancels it. |

**Demo notes.** Browser speech recognition may send audio to the browser’s speech service. Trust Studio uses isolated carts, and live runs can consume model quota. MCP Explorer exercises the mounted server internally. Use an external client to check the public endpoint.

<br>

## Architecture

React sends chat and browsing requests to FastAPI. External clients connect over Streamable HTTP.  
The agent and MCP clients share tool functions, and every checkout goes through the same commerce service.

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

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full architecture, database relationships, MCP schemas, confirmation flow and deployment details.

<br>

## Evaluation

**36 of 39** first-turn tasks passed the original live scorer. It recorded **zero constraint violations** across 25 supplied intents and 14 custom cases. A task can call for a clarification, a shortlist or a refusal. A task pass does not imply an order was placed.

| Saved run | Tasks passed | Violations | Calls / case | Mean | P95 | Total model cost |
|---|---:|---:|---:|---:|---:|---:|
| [Live agent](backend/data/eval_snapshot_agent.json) | 36/39 · 92.3% | 0 | 2.10 | 17.59 s | 50.06 s | $0.1324 |
| [Essential Mode](backend/data/eval_snapshot_local.json) | 38/54 · 70.4% | 0 | 0.70 | 173 ms | 433 ms | $0 |
| [Guardrail probes](backend/data/eval_snapshot_guardrails.json) | Not scored | 0 | 9.00 | 81 ms | 142 ms | $0 |

**Local verification.** All **162 backend tests** passed. MCP Inspector exercised all eight tools in a local walkthrough. The automated Inspector check covers discovery and an authenticated cart read. The [MCP runner](evals/mcp_smoke.py) separately tests the full sequence on a disposable HTTP server. It covers **15 protocol and business checks** and **15 independent ordering journeys**. Each journey tries a ₹1 budget overrun, retries, corrects quantity, attempts checkout without approval and completes the valid placement, tracking and cancellation sequence. These are project-authored practice cases.

### How to read the scores

- **Provider mix.** Gemini 3.5 Flash Lite handled 38 cases alone. One also used Groq’s GPT-OSS 120B. The live run reported 95.1% tool success, 100% confirmation compliance, 14.88 s mean time to first token and an estimated $0.0034 per task. Cases 15, 20 and 22 used seven or eight tools. Long tool sequences remain a latency concern.
- **Scoring.** Cases `10`, `C_CROSS_CITY` and `C_LOW_BUDGET` failed the original task heuristic. Their saved replies respectively explain a soy restriction, a city mismatch and a ₹50 limit. They remain failures in the published score.
- **Comparability.** The two 54-case snapshots use scorer v2 and all 40 supplied intents plus 14 custom cases. The original live snapshot predates v2. The cohorts and scoring rules differ.
- **Coverage.** The [evaluator](evals/run.py) checks the reply, tool events and persisted state. Guardrail mode runs a search and eight menu probes per case. It measures service behavior without a model. Multi-turn edits, concurrent confirmation and order placement have separate [tests](backend/tests).

<br>

## Tech stack

| Layer | Technologies |
|---|---|
| Web app | React 18, TypeScript, Vite, Tailwind CSS, Lucide |
| Voice and streaming | Web Speech API, Web Audio API, Server-Sent Events |
| Backend | Python, FastAPI, Pydantic, Uvicorn |
| Agent | LangChain tool calling, Gemini 3.5 Flash Lite, Groq GPT-OSS 120B, local rules |
| MCP | Python MCP SDK, Streamable HTTP, MCP Inspector |
| Storage | SQLAlchemy, SQLite for local development and sandboxes, PostgreSQL via psycopg for hosting |
| Hosting and services | Vercel, Render, Neon PostgreSQL, Open-Meteo |
| Verification | pytest, HTTPX, MCP smoke tests and the intent evaluator |

<br>

## API endpoints

**Base URL** · `https://accio-twiggy.onrender.com`  
[Interactive API docs](https://accio-twiggy.onrender.com/docs) · [OpenAPI schema](https://accio-twiggy.onrender.com/openapi.json) · [Full route map](ARCHITECTURE.md#http-routes)

For routes marked **Bearer**, send `Authorization: Bearer <token>`. Use the same token across chat, REST and MCP to work with the same cart.

| Action | Method and path | Access |
|---|---|---|
| Check service health | `GET /health` | Public |
| Create a test profile and token | `POST /api/eval/token` | Public |
| Sign up or sign in | `POST /api/auth/signup` · `POST /api/auth/login` | Public |
| Read or edit preferences | `GET /api/profile` · `PUT /api/profile` | Bearer |
| Connect an MCP client | `POST /mcp` | Bearer |
| Search restaurants | `GET /api/restaurants` | Bearer |
| Browse a menu | `GET /api/restaurants/{restaurant_id}/menu` | Bearer |
| Get ranked suggestions | `GET /api/recommendations` | Bearer |
| View or edit the cart | `GET /api/cart` · `POST /api/cart/items` | Bearer |
| Stream a chat turn | `POST /api/chat` | Bearer |
| Respond to a pending preview in chat | `POST /api/chat/confirm` | Bearer |
| Preview an order | `POST /api/orders/preview` | Bearer |
| Place an approved order | `POST /api/orders` | Bearer |
| Stream delivery updates | `GET /api/orders/{order_id}/stream` | Bearer |
| Read a Decision Receipt | `GET /api/orders/{order_id}/receipt` | Bearer |
| Cancel an eligible order | `POST /api/orders/{order_id}/cancel` | Bearer |
| Start a group order | `POST /api/groups` | Bearer |
| Join a shared group | `GET /api/groups/{code}` | Invite code |
| Run a Trust Studio scenario | `POST /api/trust-studio/run` | Bearer |
| Read saved evaluation results | `GET /api/evals/summary` | Public |
| Revoke the current token | `POST /api/auth/logout` | Bearer |

**Why checkout needs a confirmation ID.** The bearer identifies the diner. Placement also requires a valid, unused `confirmation_id` from the approved preview. [See the confirmation sequence](ARCHITECTURE.md#checkout-and-consent).

<br>

## Connect an MCP client

**Endpoint** · `https://accio-twiggy.onrender.com/mcp`  
**Transport** · Streamable HTTP  
**Authentication** · `Authorization: Bearer <token>`

### Create a test user and discover the tools

Choose one shell below. Each call to `POST /api/eval/token` creates a fresh user with an independent cart. Keep the same token throughout the walkthrough. Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`.

Both examples run MCP Inspector’s CLI. Expect eight tools with input and output schemas.

**Bash** · Requires curl and Python

```bash
API=https://accio-twiggy.onrender.com
TOKEN=$(curl -fsS "$API/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["token"])')
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list
```

**PowerShell**

```powershell
$api = "https://accio-twiggy.onrender.com"
$body = @{ diet="veg"; allergens=@("peanut"); city="Bengaluru"; budget=500 } | ConvertTo-Json
$token = (Invoke-RestMethod -Method Post -Uri "$api/api/eval/token" -ContentType "application/json" -Body $body).token
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$api/mcp" --transport http --header "Authorization: Bearer $token" --method tools/list
```

Use temporary credentials on a private machine. CLI arguments can appear in process listings. Keep tokens out of screenshots, logs and commits.

### A ₹272 order in eight tool calls

In MCP Inspector, use the endpoint, transport and authorization header above. Select each tool and supply the arguments below. Replace placeholders with values from the preceding results. Check `ok` and `error` on every call.

| Tool | Arguments |
|---|---|
| `search_restaurants` | `{"min_spice":4,"max_price":300,"max_eta":30}` |
| `get_menu` | `{"restaurant_id":"R085"}` |
| `add_to_cart` | `{"dish_id":"D2114","quantity":1}` |
| `view_cart` | `{}` |
| `preview_order` | `{"max_total":300}` |
| `place_order` | `{"confirmation_id":"<from approved preview>"}` |
| `track_order` | `{"order_id":"<from placement>"}` |
| `cancel_order` | `{"order_id":"<from placement>"}` |

**Pause at preview.** Expect one ₹272 dosa. Show the summary and wait for explicit approval before placement. Cancel while the order is `PLACED` or `ACCEPTED`.

### Three checkout edge cases

Use a fresh test user for each experiment.

- **₹1 over.** Add one `D2114`, preview with `{"max_total":271}` and retry with `{}`. Both requests should return `BUDGET_EXCEEDED`.
- **High value.** Add six `D0001` items at ₹343 each. The ₹2,058 preview returns an `ack_token`. After the diner accepts the amount, call `preview_order` again with that token. Show the final preview and wait for a second approval before sending the `confirmation_id` to `place_order`.
- **Replay.** After a successful placement, submit the same ID again. Expect `CONFIRMATION_USED`. A different account cannot use that ID either.

See the [typed contract and failure codes](ARCHITECTURE.md#mcp-contract).

### Revoke the test token

**Bash**

```bash
curl -fsS -X POST "$API/api/auth/logout" -H "Authorization: Bearer $TOKEN"
unset TOKEN
```

**PowerShell**

```powershell
Invoke-RestMethod -Method Post -Uri "$api/api/auth/logout" -Headers @{Authorization="Bearer $token"}
Remove-Variable token
```

<br>

## Run locally

Use **Python 3.12** and **Node.js 22** with npm. Start in the repository root. The API creates a local SQLite database and seeds the bundled catalog on first startup. Essential Mode works without provider keys.

### Terminal 1 · API

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.lock.txt
python -m uvicorn app.main:app --app-dir backend --reload
```

On Windows PowerShell, activate with `.\.venv\Scripts\Activate.ps1`. For live model calls, set `GEMINI_API_KEY` and/or `GROQ_API_KEY` in `backend/.env` using the [environment example](backend/.env.example). Restart the API after changes.

### Terminal 2 · Web

```bash
cd frontend
npm ci
npm run dev
```

Open [the app](http://localhost:5173), [API docs](http://127.0.0.1:8000/docs) or [health check](http://127.0.0.1:8000/health). Vite proxies API calls locally. For Inspector, substitute `http://127.0.0.1:8000/mcp` and issue a token against the same local API.

### Tests and production build

From the root with the Python environment active, run the following. The smoke runner creates its own temporary database and server. The optional Inspector flag adds discovery and a cart read via the official CLI.

```bash
python -m pytest backend -q
python evals/mcp_smoke.py
npm install -g @modelcontextprotocol/inspector@2.21.0
python evals/mcp_smoke.py --inspector
npm --prefix frontend run build
```

### Reproduce the evaluations

Use a disposable database. The evaluator seeds data and creates test users. In PowerShell set `$env:DATABASE_URL = "sqlite:///./twiggy-evals.db"` instead of the Bash export.

```bash
export DATABASE_URL=sqlite:///./twiggy-evals.db
python evals/run.py --mode guardrails --limit 40 --include-custom
python evals/run.py --mode local --limit 40 --include-custom
python evals/run.py --mode agent --limit 25 --include-custom
```

The last command consumes provider quota and runs the **current** scorer. Results vary with model responses. Add `--resume` for a compatible checkpoint. Inspect `evals/results/latest_<mode>.json` before publishing new results. The app displays separately saved snapshots.

Inputs · [40 supplied intents](twiggy_genie_v1/intents.json) · [14 custom cases](evals/custom_cases.json) · [Catalog notes](twiggy_genie_v1/README.md)

<br>

## Engineering guide

| Question | Where to look |
|---|---|
| How are accounts, group items and orders connected? | [Database model](ARCHITECTURE.md#database-model) |
| What happens if Gemini and Groq both fail? | [Agent execution](ARCHITECTURE.md#agent-execution) |
| How do the app and external clients share the same rules? | [Request paths](ARCHITECTURE.md#request-paths) · [MCP contract](ARCHITECTURE.md#mcp-contract) |
| How does the simulator survive a restart? | [Order tracking](ARCHITECTURE.md#order-tracking) |
| How do I deploy or troubleshoot it? | [Deployment and operations](ARCHITECTURE.md#deployment-and-operations) · [Render blueprint](render.yaml) |

> **Food safety boundary**  
> Twiggy checks the catalog’s declared diet and allergen tags. A real kitchen’s preparation practices and cross-contact risk cannot be established from this dataset.
