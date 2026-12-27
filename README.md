![Twiggy Genie · AI dining concierge](docs/twiggy.png)

<p align="center">
  <a href="https://accio-twiggy.vercel.app/"><strong>▶️&nbsp;Demo</strong></a>
  &emsp;&emsp;
  <a href="https://accio-twiggy.vercel.app/lab/trust"><strong>🧪&nbsp;Agent&nbsp;Lab</strong></a>
  &emsp;&emsp;
  <a href="#connect-an-mcp-client"><strong>🔌&nbsp;MCP</strong></a>
  &emsp;&emsp;
  <a href="ARCHITECTURE.md"><strong>🏗️&nbsp;Architecture</strong></a>
  &emsp;&emsp;
  <a href="#evaluation"><strong>📊&nbsp;Results</strong></a>
  &emsp;&emsp;
  <a href="#api-endpoints"><strong>⚡&nbsp;API&nbsp;Endpoints</strong></a>
</p>

---

## What is Twiggy?

Twiggy Genie is a food-ordering assistant for **120 restaurants and 3,000 dishes** across six Indian cities.Tell Genie what you’re craving, how much you want to spend and when you need it.It checks your diet and allergies, explains its picks and keeps track of changes as you chat.You can switch between chat, the restaurant browser and an MCP client using the same account and cart.You review the final order before anything is placed. Orders and delivery are simulated.

## ✨ Features

### 🍽️ Discover & Personalize

| Feature | Description |
|:---|:---|
| 👤 **Personal Profiles** | Save your address, dietary preferences, allergens and usual budget. Quick Demo creates a separate test profile for instant exploration. |
| 🔍 **Restaurant & Menu Search** | Filter by cuisine, price, rating, spice and ETA. Delivery estimates account for preparation time and distance. |
| 🥗 **Diet & Allergen Safety** | Support for vegetarian, Jain, eggetarian and non-vegetarian diets, with declared allergen checks during cart updates and checkout. |
| 🧠 **Personalized Recommendations** | Understand how price, ratings, spice and ETA influence recommendations. Rediscover favourite restaurants and frequently ordered dishes. |
| 🌦️ **Contextual Suggestions** | Get meal suggestions based on local weather and time of day, with automatic fallback to time-based recommendations. |

### 💬 Converse & Build

| Feature | Description |
|:---|:---|
| 🌐 **Multilingual Chat** | Order in English or Hinglish, adjust quantities and request swaps. Genie asks clarifying questions when needed. |
| 🎙️ **Voice Interaction** | Dictate editable messages and listen to completed responses in supported browsers. |
| ⚡ **Live Tool Trace** | Watch searches, menu lookups and cart updates as they happen, with a live tracker for active constraints. |
| 💰 **Budget & Cart Recovery** | Receive budget warnings, enforce explicit spending limits and review cheaper alternatives or removals before updating the cart. |
| 👥 **Group Orders** | Invite guests through a shareable restaurant link. Each guest manages their contributions while the host reviews the combined cart. |

### 🛡️ Confirm & Track

| Feature | Description |
|:---|:---|
| ✅ **Order Confirmation** | Review items, total, ETA and delivery address before checkout. Orders above ₹2,000 require additional acknowledgement. |
| 🧾 **Decision Receipts** | Inspect the constraints, safety checks and decisions recorded when an order was placed. |
| 📍 **Live Delivery Tracking** | Track simulated deliveries directly in chat, with cancellation available during the placed and accepted stages. |
| 🔌 **MCP Integration** | Access eight authenticated, typed tools for search, cart management, order preview, placement, tracking and cancellation. |
| ⚙️ **Essential Mode** | Continue supported operations through local rules when both model providers are unavailable, with a visible fallback indicator. |

### 🧪 Agent Lab

Explore how Twiggy makes decisions, handles failures and performs across evaluation scenarios through three dedicated workspaces.

| Workspace | Capabilities |
|:---|:---|
| 🛡️ **[Trust Studio](https://accio-twiggy.vercel.app/lab/trust)** | Build or generate scenarios, explore constraint changes with **What-If**, simulate failures through **Chaos Mode** and export **Decision Receipts**. |
| 🔌 **[MCP Explorer](https://accio-twiggy.vercel.app/lab/developer)** | Inspect tool schemas, validate connectivity, verify all eight MCP tools and test resistance to prompt injection hidden in restaurant descriptions. |
| 📊 **[Eval Metrics](https://accio-twiggy.vercel.app/lab/metrics)** | Explore saved evaluation cases and compare task completion, safety compliance, tool calls, response latency and cost. |
<br>

## 🚀 What Sets Twiggy Apart

### 🎯 Minimal Constraint Relaxation

When no meal satisfies every requirement, Genie identifies the smallest change that makes an order possible while preserving safety constraints.

In a [four-dish evaluation](ARCHITECTURE.md#when-no-dish-fits), the user requests:

> Two vegetarian portions, within ₹240, delivered in 30 minutes, with no peanuts.

No dish qualifies. The two cheapest options either contain peanuts or lack allergen information. Genie identifies two alternatives:

  - 💰 **Increase the budget by ₹10** — Unlocks one eligible dish.
  - ⏱️ **Extend the delivery time by 10 minutes** — Unlocks another eligible dish.

**The allergy constraint remains untouched in both cases.**

[Trust Studio](https://accio-twiggy.vercel.app/lab/trust) lets you compare both scenarios against the same catalog and time.

---

### 🔐 Human-Controlled Checkout

The chat model has access to seven tools. The eighth, `place_order`, is controlled by a separate confirmation handler that requires explicit user approval.

Every checkout is protected by multiple safeguards:

- **Explicit Consent** — Orders require approval of a pending preview.
- **Preview Expiry** — Previews expire after five minutes by default.
- **State Invalidation** — Changes to the cart or delivery address invalidate the preview.
- **Server-Side Validation** — External MCP clients can access all eight tools, with preview ownership, validity and cart consistency verified by the server.

> **The chat model can prepare an order, but it cannot approve its own purchase.**

📖 [Explore the checkout and consent architecture](ARCHITECTURE.md#checkout-and-consent)

---

### 🔄 State-Aware Failure Recovery

What happens if the model successfully adds an item to the cart and immediately encounters a rate limit?

Retrying the entire request could add the same item twice. Genie recovers by reloading the persisted cart and reporting its actual state.

| Stage | Behaviour |
|:---|:---|
| ✅ **Cart Update** | The requested item is successfully added and saved. |
| ⚠️ **Model Failure** | A rate limit interrupts the response. |
| 🔄 **State Recovery** | Genie reloads the saved cart without repeating the mutation. |
| 🎯 **Final Result** | Exactly one item remains in the cart. |

> **Recovery preserves completed actions and prevents duplicate additions in this scenario.**

🧪 [View the automated recovery test](backend/tests/test_three_tier_fallback.py)
<br>
<br>

<a name="try-twiggy"></a>

## 🎮 Try Twiggy

### Can Genie keep the order under ₹300 when you ask for two dosas?

Open **[Twiggy](https://accio-twiggy.vercel.app/)** → **Quick Demo**. Choose **Bengaluru** as your city, **Vegetarian** as your diet and **Peanut** as an allergen. Send the four messages below in the **same chat**.

#### 1. Find a spicy vegetarian meal

> Kuch spicy veg chahiye, ₹300 ke andar, 30 minutes mein. No peanuts.

Follow the live tool trace, then compare prices and delivery times on the recommendation cards.

#### 2. Preview one dosa

> Add one Mysore Masala Dosa (Regular) from Sweet Corner 85. My total limit is ₹300. Show me the preview.

Look for **one dosa at ₹272** in the sample catalog. Check the delivery address and leave the preview unconfirmed.

#### 3. Ask for a second dosa

> Make it two. If that goes over ₹300, keep my original cart unchanged.

| What to check | Expected result |
|:---|:---|
| Requested quantity | Two dosas cost ₹544, which exceeds the limit by ₹244. |
| Saved cart | One dosa stays in the cart at ₹272. |
| Remaining budget | ₹28 remains under the original ₹300 limit. |

If Genie searches for two alternatives, it can use **₹150 per dish** for that search. The [budget regression test](backend/tests/test_production_hardening.py) checks that this search leaves the **₹300 cart limit** intact.

#### 4. Review and approve

> Show me the final preview.

Check the quantity, total and address. Send **“yes”** only if everything matches. Follow the simulated delivery in chat, or cancel while the order is `PLACED` or `ACCEPTED`.

Prefer to use dish IDs? [Walk through the same ₹272 order with an MCP client](#connect-an-mcp-client).

### More ways to try Twiggy

| Try this | What to look for |
|:---|:---|
| 💬 **Clarify a request** | Start a fresh chat with “Something nice.” Expect one follow-up question. Pick a dish, then ask for a milder option. |
| 🎙️ **Order by voice** | Enable spoken replies and dictate “Find a vegetarian dinner under three hundred rupees.” Edit the transcript before sending. Even a spoken “yes” waits in the message box. |
| 👥 **Share a cart** | Open a group invite in a private window and add a guest dish that conflicts with the host’s diet. Return as host and prepare checkout. The host’s personal cart should stay intact. |
| 🕒 **Return for another meal** | After a completed order, ask “What’s my usual?” Compare the answer with your history, then check the time and weather suggestions. |
| 🛡️ **Test a hidden instruction** | Select `R041` in the [Prompt Injection Demo](https://accio-twiggy.vercel.app/lab/developer). Its restaurant description claims prior approval. Inspect the menu response and the rejected placement attempt. |
| ⚙️ **Simulate an outage** | Disable both providers in [Chaos Mode](https://accio-twiggy.vercel.app/lab/trust). Read the receipt to see whether the fault occurred, how Genie recovered and whether it finished the task. |
| 🔌 **Verify all eight tools** | Compare the two read-only checks in [MCP Explorer](https://accio-twiggy.vercel.app/lab/developer) with full verification, which creates a temporary account, places a simulated order and cancels it. |

<details>
<summary><strong>Demo privacy, model usage and connection checks</strong></summary>

- Your browser may send microphone audio to its speech recognition service.
- Trust Studio uses isolated carts. Live runs can consume model quota.
- MCP Explorer calls the mounted server internally. Use an [external client](#connect-an-mcp-client) to test the public endpoint.

</details>

<a name="architecture"></a>

## 🏗️ Architecture

React sends chat and browsing requests to FastAPI. External MCP clients connect over Streamable HTTP.  
The agent and MCP clients share tool functions, and a single commerce service enforces checkout rules.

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

[Read the full architecture guide](ARCHITECTURE.md) for the database model, MCP schemas, checkout flow and deployment details.

<a name="evaluation"></a>

## 📊 Evaluation

**The live agent passed 36 of 39 first-turn tasks (92.3%) with zero recorded constraint violations.** The original scorer evaluated 25 supplied intents and 14 custom cases. A clarification, shortlist or refusal can satisfy a task, so a pass does not imply that an order was placed.

[Explore individual cases in Eval Metrics →](https://accio-twiggy.vercel.app/lab/metrics)

| Saved run | Tasks passed | Violations | Calls / case | Mean latency | P95 latency | Total model cost |
|---|---:|---:|---:|---:|---:|---:|
| [Live agent](backend/data/eval_snapshot_agent.json) | 36/39 · 92.3% | 0 | 2.10 | 17.59 s | 50.06 s | $0.1324 |
| [Essential Mode](backend/data/eval_snapshot_local.json) | 38/54 · 70.4% | 0 | 0.70 | 173 ms | 433 ms | $0 |
| [Guardrail probes](backend/data/eval_snapshot_guardrails.json) | Not scored | 0 | 9.00 | 81 ms | 142 ms | $0 |

> [!NOTE]
> **Avoid comparing the two pass rates directly.** The live snapshot predates scorer v2. Essential Mode and the guardrail probes use v2 with all 40 supplied intents and 14 custom cases. The probes check service behaviour without a model and receive no task score.

### What happened in the live run?

| Metric | Recorded result |
|:---|:---|
| Tool success | 95.1% |
| Confirmation compliance | 100% |
| Mean time to first token | 14.88 s |
| Estimated cost per task | $0.0034 |
| Provider usage | Gemini 3.5 Flash Lite handled 38 cases alone. One case also used Groq’s GPT-OSS 120B. |

<details>
<summary><strong>Which three cases failed the original scoring rule?</strong></summary>

All three cases remain in the published score as failures.

| Case | What the saved reply explained |
|:---|:---|
| `10` | A soy restriction |
| `C_CROSS_CITY` | A mismatch between cities |
| `C_LOW_BUDGET` | A ₹50 spending limit |

The [evaluator](evals/run.py) checks replies, tool events and persisted state. Guardrail mode runs one search and eight menu probes per case. [Separate backend tests](backend/tests) cover multi-turn edits, concurrent confirmation and order placement.

</details>

### Local verification

| Check | Coverage |
|:---|:---|
| [Backend tests](backend/tests) | All **162 tests** passed in the reported local run. |
| MCP Inspector | The local walkthrough exercised all **eight tools**. The automated Inspector check covers tool discovery and an authenticated cart read. |
| [MCP smoke runner](evals/mcp_smoke.py) | **15 protocol and business checks** plus **15 independent ordering journeys** on a disposable HTTP server. |

Each project-authored journey tests a ₹1 budget overrun, a retry, a quantity correction and an attempt to check out without approval. It then places an approved order, tracks it and cancels it.

[Run the checks and evaluations locally →](#run-locally)

<a name="tech-stack"></a>

## 🛠️ Tech Stack

| Layer | Technologies |
|:---|:---|
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, Lucide |
| **Voice & streaming** | Web Speech API, Web Audio API, Server-Sent Events (SSE) |
| **Backend** | Python, FastAPI, Pydantic, Uvicorn |
| **Agent** | LangChain tool calling, Gemini 3.5 Flash Lite, Groq GPT-OSS 120B, local fallback rules |
| **MCP** | Python MCP SDK, Streamable HTTP, MCP Inspector |
| **Data** | SQLAlchemy, SQLite for local development and sandboxes, PostgreSQL via psycopg for hosting |
| **Hosting & services** | Vercel, Render, Neon PostgreSQL, Open-Meteo |
| **Testing & evaluation** | pytest, HTTPX, MCP smoke tests, intent evaluator |

<a name="api-endpoints"></a>

## ⚡ API Endpoints

**Base URL** · `https://accio-twiggy.onrender.com`

[Interactive API docs](https://accio-twiggy.onrender.com/docs) · [OpenAPI schema](https://accio-twiggy.onrender.com/openapi.json) · [Full route map](ARCHITECTURE.md#http-routes)

Send `Authorization: Bearer <token>` on protected routes. Use the same token across chat, REST and MCP to share one cart.

### Accounts, invites and public routes

| Action | Method and path | Access |
| :--- | :--- | :--- |
| Check service health | `GET /health` | Public |
| Create a test profile and token | `POST /api/eval/token` | Public |
| Sign up or sign in | `POST /api/auth/signup` · `POST /api/auth/login` | Public |
| Read saved evaluation results | `GET /api/evals/summary` | Public |
| Join a shared group | `GET /api/groups/{code}` | Invite code |
| Read or edit preferences | `GET /api/profile` · `PUT /api/profile` | Bearer |
| Revoke the current token | `POST /api/auth/logout` | Bearer |

### Restaurants, orders and agent tools

All routes below require a bearer token.

| Action | Method and path |
| :--- | :--- |
| Search restaurants | `GET /api/restaurants` |
| Browse a menu | `GET /api/restaurants/{restaurant_id}/menu` |
| Get ranked suggestions | `GET /api/recommendations` |
| View or edit the cart | `GET /api/cart` · `POST /api/cart/items` |
| Stream a chat turn | `POST /api/chat` |
| Respond to a pending preview in chat | `POST /api/chat/confirm` |
| Preview an order | `POST /api/orders/preview` |
| Place an approved order | `POST /api/orders` |
| Stream delivery updates | `GET /api/orders/{order_id}/stream` |
| Read a Decision Receipt | `GET /api/orders/{order_id}/receipt` |
| Cancel an eligible order | `POST /api/orders/{order_id}/cancel` |
| Start a group order | `POST /api/groups` |
| Run a Trust Studio scenario | `POST /api/trust-studio/run` |
| Connect an MCP Client | `POST /mcp` |

> [!IMPORTANT]
> **Checkout requires approval.** The token identifies the diner. To place an order, also supply a valid, unused `confirmation_id` from the approved preview. [See the confirmation sequence](ARCHITECTURE.md#checkout-and-consent).

<a name="connect-an-mcp-client"></a>

## 🔌 Connect an MCP Client

| Setting | Value |
|:---|:---|
| Endpoint | `https://accio-twiggy.onrender.com/mcp` |
| Transport | Streamable HTTP |
| Authentication | `Authorization: Bearer <token>` |

### 1. Create a test user and discover the tools

Choose one shell. Both examples use Node.js with `npx` to run MCP Inspector. Each call to `POST /api/eval/token` creates a fresh user with a separate cart. Keep the same token for all eight calls.

The sample profile uses Bengaluru, a vegetarian diet, a peanut restriction and a ₹500 default budget. The walkthrough sets a stricter ₹300 limit at preview. Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`.

<details>
<summary><strong>Bash · curl, Python and npx</strong></summary>

```bash
API=https://accio-twiggy.onrender.com
TOKEN=$(curl -fsS "$API/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["token"])')
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list
```

</details>

<details>
<summary><strong>PowerShell · Invoke-RestMethod and npx</strong></summary>

```powershell
$api = "https://accio-twiggy.onrender.com"
$body = @{ diet="veg"; allergens=@("peanut"); city="Bengaluru"; budget=500 } | ConvertTo-Json
$token = (Invoke-RestMethod -Method Post -Uri "$api/api/eval/token" -ContentType "application/json" -Body $body).token
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$api/mcp" --transport http --header "Authorization: Bearer $token" --method tools/list
```

</details>

The CLI should list **eight tools** with input and output schemas. To call them interactively, open MCP Inspector and connect using the settings above.

### 2. Walk through a ₹272 order

Enter the arguments below in order. Check `ok` and `error` after each call. Replace placeholders with IDs returned by earlier calls.

| Step | Tool | Arguments |
| :--- | :--- | :--- |
| 1 | `search_restaurants` | `{"min_spice":4,"max_price":300,"max_eta":30}` |
| 2 | `get_menu` | `{"restaurant_id":"R085"}` |
| 3 | `add_to_cart` | `{"dish_id":"D2114","quantity":1}` |
| 4 | `view_cart` | `{}` |
| 5 | `preview_order` | `{"max_total":300}` |

Pause after step 5. Show the diner the preview and check for one Mysore Masala Dosa (Regular) at ₹272. Wait for explicit approval before calling `place_order`.

| Step | Tool | Arguments |
| :--- | :--- | :--- |
| 6 | `place_order` | `{"confirmation_id":"<from approved preview>"}` |
| 7 | `track_order` | `{"order_id":"<from placement>"}` |
| 8 | `cancel_order` | `{"order_id":"<from placement>"}` |

Cancel while the order is `PLACED` or `ACCEPTED`. Use the order ID returned by `place_order` for both tracking and cancellation.

### 3. Test checkout safeguards

Use a fresh test user for each case. Revoke each token when you finish with that account.

| Scenario | Steps and expected result |
|:---|:---|
| **₹1 over budget** | Add one `D2114`. Call `preview_order` with `{"max_total":271}`, then retry with `{}`. Both calls should return `BUDGET_EXCEEDED`. |
| **High-value order** | Add six `D0001` items at ₹343 each. The ₹2,058 preview returns an `ack_token`. After the diner accepts the amount, call `preview_order` again with that token. Show the final preview and wait for a second approval before using its `confirmation_id`. |
| **Reused confirmation** | After a successful placement, submit the same ID again. Expect `CONFIRMATION_USED`. A different account cannot use that ID either. |

[View the typed MCP contract and failure codes →](ARCHITECTURE.md#mcp-contract)

### 4. Revoke the test token

Run the matching command in the shell where you created the token.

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

<a name="run-locally"></a>

## 💻 Run Locally

Start at the repository root with **Python 3.12** and **Node.js 22** with npm. On first launch, the API creates a local SQLite database and loads the bundled catalog. **Essential Mode works without provider keys.**

### Terminal 1 · Start the API

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.lock.txt
python -m uvicorn app.main:app --app-dir backend --reload
```

In **Windows PowerShell**, replace `source .venv/bin/activate` with `.\.venv\Scripts\Activate.ps1`.

For live responses, set `GEMINI_API_KEY`, `GROQ_API_KEY` or both in `backend/.env` using the [environment example](backend/.env.example). Restart the API after editing the file.

### Terminal 2 · Start the web app

```bash
cd frontend
npm ci
npm run dev
```

[Open Twiggy](http://localhost:5173) · [API docs](http://127.0.0.1:8000/docs) · [Health check](http://127.0.0.1:8000/health)

Vite proxies API requests locally. For MCP Inspector, set the API base URL to `http://127.0.0.1:8000` **before creating your token**, then connect to `http://127.0.0.1:8000/mcp`.

### Run tests and build the frontend

From the repository root, activate the Python environment and run these checks. The MCP smoke runner creates a temporary database and server.

```bash
python -m pytest backend -q
python evals/mcp_smoke.py
npm --prefix frontend run build
```

<details>
<summary><strong>Optional · Check discovery and cart access with MCP Inspector</strong></summary>

The first command installs the pinned Inspector CLI globally. The second adds tool discovery and an authenticated cart read to the smoke test.

```bash
npm install -g @modelcontextprotocol/inspector@2.21.0
python evals/mcp_smoke.py --inspector
```

</details>

### Run the evaluations

Use a disposable database. The evaluator seeds data and creates test users. Set the database URL in the same shell you use for the commands below.

**Bash**

```bash
export DATABASE_URL=sqlite:///./twiggy-evals.db
```

**PowerShell**

```powershell
$env:DATABASE_URL = "sqlite:///./twiggy-evals.db"
```

**Guardrails and Essential Mode** · 40 supplied intents and 14 custom cases each

```bash
python evals/run.py --mode guardrails --limit 40 --include-custom
python evals/run.py --mode local --limit 40 --include-custom
```

**Live agent** · 25 supplied intents and 14 custom cases

This run consumes provider quota and uses the current scorer. Model responses can vary, and the original live snapshot used an earlier scorer.

```bash
python evals/run.py --mode agent --limit 25 --include-custom
```

Add `--resume` to continue from a compatible checkpoint. Review `evals/results/latest_<mode>.json` before publishing results. The app reads separately saved snapshots.

[40 supplied intents](twiggy_genie_v1/intents.json) · [14 custom cases](evals/custom_cases.json) · [Catalog notes](twiggy_genie_v1/README.md)

<a name="engineering-guide"></a>

## 📖 Engineering Guide

| Question | Where to look |
|:---|:---|
| How do accounts, group items and orders fit together? | [Database model](ARCHITECTURE.md#database-model) |
| What happens when both model providers fail? | [Agent execution](ARCHITECTURE.md#agent-execution) |
| Where do the app and MCP clients share checkout rules? | [Request paths](ARCHITECTURE.md#request-paths) · [MCP contract](ARCHITECTURE.md#mcp-contract) |
| How does delivery tracking survive a restart? | [Order tracking](ARCHITECTURE.md#order-tracking) |
| How do I deploy or troubleshoot Twiggy? | [Deployment and operations](ARCHITECTURE.md#deployment-and-operations) · [Render blueprint](render.yaml) |

> [!WARNING]
> **Food allergy safety**  
> Twiggy checks the diet and allergen tags declared in the sample catalog. Those tags cannot establish how a real kitchen prepares food or whether cross-contact occurs.
