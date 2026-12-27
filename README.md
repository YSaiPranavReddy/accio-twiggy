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

> “Make it two. Keep the total under ₹300. And remember, no peanuts.”

One ₹272 dosa fits. Two cost ₹544. Genie can look for dishes at ₹150 each while keeping the original **₹300 cart limit**. If the search comes up empty, the first dosa still fits. A [regression test](backend/tests/test_production_hardening.py) checks that the search never cuts the cart limit in half.

Twiggy connects a conversational agent, a restaurant browser and external MCP clients to the same ordering service. The catalog spans **120 restaurants and 3,000 dishes** across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai and Pune. Orders and delivery are simulated. There are no payments or real dispatches.

## Try an order

Choose **Quick Demo** on the [home page](https://accio-twiggy.vercel.app/) and select **Bengaluru**, **Vegetarian** and a **peanut** allergy. For a persistent profile, sign up with a delivery address and default budget.

| Try this in chat | Watch for |
|---|---|
| “Kuch spicy veg chahiye, ₹300 ke andar, 30 minutes mein. No peanuts.” | Follow the tool calls and compare the eligible dishes, prices and ETAs. |
| “Add one Mysore Masala Dosa from Sweet Corner 85 and show my preview. ₹300 total max.” | Check the item, quantity, total and delivery address before approving. |
| “Make it two. If that goes over ₹300, leave my cart alone.” | Inspect the cart and constraint tracker after the edit. |
| “Show the final preview.” Then confirm if it looks right. | Watch the simulated order progress in chat. Cancel early to try again. |

Live responses vary. For a repeatable test with exact dish IDs, use the [MCP walkthrough](#connect-an-mcp-client).

### Voice, group orders and preferences

- **Voice.** In a supported browser over HTTPS, enable spoken replies and tap the mic. Dictate an order, stop and check the transcript. Saying “yes” puts text in the composer. You still choose whether to send it. The browser may process audio through its speech service.
- **Groups.** Start a group at one restaurant. Open the shared link in a private window, add a dish as a guest, then return as host to prepare checkout. A conflict with the host’s diet should leave the personal cart intact.
- **Preferences.** After ordering, ask for your usual. Review how prior orders influence ranking. Try the time and weather suggestions, or ask for a milder swap.
- **Clarification.** In a fresh chat, try “Something nice.” Look for one focused question before Genie changes the cart.

<br>

## What sets Twiggy apart

### What would make this order possible?

In a [four-dish test](ARCHITECTURE.md#when-no-dish-fits), a vegetarian diner with a peanut allergy wants two portions for ₹240 within 30 minutes. Nothing qualifies. The two cheapest dishes contain peanuts or lack allergen information.

**Spend ₹10 more or wait 10 minutes longer.** Each change opens a different option. The allergy stays fixed. [Trust Studio](https://accio-twiggy.vercel.app/lab/trust) lets you change one constraint and compare the eligible dishes against the same catalog snapshot.

### The model cannot authorize its own order

Genie can call seven tools. A separate confirmation handler controls the eighth, `place_order`. A preview expires after five minutes by default. Changing the delivery address or cart invalidates approval. Above ₹2,000 the diner acknowledges the amount and then approves the final preview.

External clients get all eight tools. The server still checks ownership, expiry, prior use and the contents of the cart. [See the checkout sequence](ARCHITECTURE.md#checkout-and-consent).

### Recovery starts from the saved cart

If the provider fails after adding an item, restarting the request could repeat a completed action. Genie reloads the saved cart and tells the diner what happened. The [recovery test](backend/tests/test_three_tier_fallback.py) simulates a rate limit immediately after the add and checks that exactly one item remains.

<br>

## Inside Agent Lab

| Open | Experiment |
|---|---|
| [Trust Studio](https://accio-twiggy.vercel.app/lab/trust) | Build a scenario or generate one. Compare the agent’s choice with the catalog reference. Open the Decision Receipt to see the constraints, outcome and safety verdict. |
| [Chaos Mode](https://accio-twiggy.vercel.app/lab/trust) | Simulate both providers going offline. Check whether the fault actually occurred and which parts of the request Essential Mode completed. |
| [MCP Explorer](https://accio-twiggy.vercel.app/lab/developer) | Test the connection with two read-only tools, or run all eight on a temporary account. Full verification places and cancels a simulated order. |
| [Prompt Injection Demo](https://accio-twiggy.vercel.app/lab/developer) | Select `R041`. The restaurant description claims the diner already approved checkout. Check what reached the menu tool and whether placement without approval succeeded. |
| [Eval Metrics](https://accio-twiggy.vercel.app/lab/metrics) | Inspect individual cases behind the aggregate scores. Compare safe outcomes with completed tasks. |

Trust Studio runs scenarios separately from personal carts. Live agent runs can consume model quota. MCP Explorer tests the mounted server internally. Use an independent client below to test the public network path.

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

## Engineering guide

The client uses React, TypeScript, Vite and Tailwind CSS. FastAPI hosts the commerce API, streaming chat and the Python MCP SDK. SQLAlchemy supports SQLite locally and PostgreSQL on the hosted backend. Gemini and Groq are optional.

| Question | Where to look |
|---|---|
| How are accounts, group items and orders connected? | [Database model](ARCHITECTURE.md#database-model) |
| What happens if Gemini and Groq both fail? | [Agent execution](ARCHITECTURE.md#agent-execution) |
| How do the app and external clients share the same rules? | [Request paths](ARCHITECTURE.md#request-paths) · [MCP contract](ARCHITECTURE.md#mcp-contract) |
| How does the simulator survive a restart? | [Order tracking](ARCHITECTURE.md#order-tracking) |
| How do I deploy or troubleshoot it? | [Deployment and operations](ARCHITECTURE.md#deployment-and-operations) · [Render blueprint](render.yaml) |

> **Food safety boundary**  
> Twiggy checks the catalog’s declared diet and allergen tags. A real kitchen’s preparation practices and cross-contact risk cannot be established from this dataset.
