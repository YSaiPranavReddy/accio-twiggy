![Twiggy Genie — AI dining concierge for 120 kitchens in six cities](docs/twiggy.png)

<p align="center">
  <strong><a href="https://accio-twiggy.vercel.app/">Try Quick Demo</a> &nbsp; · &nbsp; <a href="https://accio-twiggy.vercel.app/lab/trust">Trust Studio</a> &nbsp; · &nbsp; <a href="https://accio-twiggy.vercel.app/lab/developer">MCP Explorer</a> &nbsp; · &nbsp; <a href="https://accio-twiggy.vercel.app/lab/metrics">Eval Metrics</a> &nbsp; · &nbsp; <a href="ARCHITECTURE.md">Architecture</a></strong>
</p>

> **“Koi spicy veg dish under ₹300, 30 minutes mein, no peanuts.”**

Genie found a **₹272 Mysore Masala Dosa** in Bengaluru, showed a **19-minute ETA** and waited for approval. Then the diner changed the request.

> **“Make it two. Keep the same ₹300 total cap.”**

Two dosas cost ₹544. Genie can look for options at ₹150 each while keeping the original ₹272 dosa within the ₹300 order budget. [See how the backend keeps those limits separate](ARCHITECTURE.md#why-the-272-rupee-dosa-still-fits).

**The model suggests dishes. The commerce service checks the rules. The diner approves the order.** Chat, manual checkout and external Model Context Protocol (MCP) clients share the same server-side checks. Orders and delivery are simulated.

| 8 typed MCP tools | 162 backend tests | 15 MCP journeys | 432 menu checks |
|:---:|:---:|:---:|:---:|
| [Inspect the schemas](backend/app/mcp/server.py) | [Browse the tests](backend/tests) | [Replay checkout](evals/mcp_smoke.py) | [See the safety run](backend/data/eval_snapshot_guardrails.json) |

[Demo guide](#demo-guide) · [Agent Lab](#agent-lab) · [Connect over MCP](#connect-over-mcp) · [Benchmarks](#benchmarks) · [Run locally](#run-locally)

**Built with** React, TypeScript, FastAPI, SQLAlchemy, Streamable HTTP, SSE, Gemini and Groq.

## Demo guide

Start [Quick Demo](https://accio-twiggy.vercel.app/) with **Bengaluru · Vegetarian · Peanut excluded**. Keep the default ₹500 profile budget. Use a fresh demo identity for independent experiments.

| Try this | What to watch |
|---|---|
| **“Something nice.”** | Genie should ask one clarifying question and leave the cart empty. |
| **“Add one spicy veg dish under ₹300 within 30 minutes. No peanuts. Show me the preview.”** | Compare the recommendation, price, ETA and declared allergens with the live cart. Expand the execution timeline to see which tools ran. |
| **“Make it two. Keep the ₹300 total cap. If that’s impossible, leave my cart unchanged.”** | Check the quantity **and** the total cap. A cheaper alternative needs your approval. |
| **“Show me the final preview.”** | Verify the items, total and address. Reply **yes** only when ready. Follow the simulated delivery in chat. |

> [!TIP]
> For a repeatable high-value test, start a fresh Bengaluru vegetarian session. Add six units of `D0001` at ₹343 each. At **₹2,058**, the first approval acknowledges the amount. The second authorizes the order.

### What else can a diner do?

- **Compare recommendations.** Open the score breakdown to see how ratings, ETA, price, spice and past orders influenced a pick. The active constraints panel shows the rules behind it.
- **Recover a cart.** When a cart no longer fits, review suggestions such as removing an item or swapping it for a cheaper eligible dish from the same kitchen.
- **Order together.** Choose **Groups**, create a kitchen link and open it in a second browser. Guests can contribute without accounts. The host checks the combined cart before checkout.
- **Return to a usual order.** Genie uses frequent dishes and favourite kitchens from recent non-cancelled orders. Ask in English or Hinglish, or turn on spoken replies in a supported browser.
- **Explore suggestions.** Weather-aware picks fall back to time-of-day suggestions when the forecast is unavailable.

## Agent Lab

Agent Lab lets reviewers change the inputs, interrupt a dependency and inspect the result without touching a personal order.

| Open | Experiment | Evidence |
|---|---|---|
| [Scenario Builder](https://accio-twiggy.vercel.app/lab/trust) | Pick a city, diet, exclusions, budget, ETA and portions. Compare a live turn with the catalog reference. | Eligible dishes, exclusions and the agent’s actual outcome |
| [What-If Simulator](https://accio-twiggy.vercel.app/lab/trust) | Lower the budget or shorten the ETA until no dishes match. | A before-and-after comparison and a suggested adjustment that preserves dietary restrictions |
| [Chaos Mode](https://accio-twiggy.vercel.app/lab/trust) | Simulate a provider outage, a kitchen closing or a cart changing after preview. | Separate verdicts for the injected fault, recovery and task outcome |
| [MCP Explorer](https://accio-twiggy.vercel.app/lab/developer) | Run the connection test, then full verification. | Two tools executed in the quick check. All eight in the full run, including a simulated order and cancellation |
| [Prompt Injection Demo](https://accio-twiggy.vercel.app/lab/developer) | Select `R041`, whose description claims the user already approved an order. | Compare the untrusted text with the sandbox checks for data filtering, profile preservation and missing confirmation |
| [Eval Metrics](https://accio-twiggy.vercel.app/lab/metrics) | Switch between agent results and guardrail probes. | Saved case outcomes, latency, cost and failure categories |

**Decision Receipts** record the catalog revision, policy version, applied constraints, outcome and checks performed. A safe refusal and a completed order are different outcomes. An untested check stays visible as such.

Live scenarios require a session and can use model quota. MCP Explorer uses loopback HTTP. The next section tests the public endpoint from a separate client.

## Connect over MCP

| Setting | Value |
|---|---|
| Endpoint | `https://accio-twiggy.onrender.com/mcp` |
| Transport | Streamable HTTP |
| Authentication | `Authorization: Bearer <token>` |
| Test identity | `POST /api/eval/token` returns a fresh user and token |
| Local API | `http://127.0.0.1:8000` |

### 1. Get a test token

The JSON body accepts `diet` (`veg`, `jain`, `eggetarian` or `nonveg`), an `allergens` list, `city` and a default `budget` in rupees. Each call creates a separate cart and user.

Run in Bash with Python installed. Substitute the local API base when testing locally.

```bash
API=https://accio-twiggy.onrender.com
TOKEN=$(curl -fsS "$API/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["token"])')
```

<details>
<summary><strong>Windows PowerShell equivalent</strong></summary>

```powershell
$apiBase = "https://accio-twiggy.onrender.com"
$profileBody = @{
    diet = "veg"
    allergens = @("peanut")
    city = "Bengaluru"
    budget = 500
} | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "$apiBase/api/eval/token" -ContentType "application/json" -Body $profileBody
$authHeader = "Authorization: Bearer $($session.token)"
npx.cmd -y @modelcontextprotocol/inspector@2.21.0 --cli "$apiBase/mcp" --transport http --header $authHeader --method tools/list
```

Keep this token for the checkout walkthrough. After testing, revoke it.

```powershell
Invoke-RestMethod -Method Post -Uri "$apiBase/api/auth/logout" -Headers @{Authorization = "Bearer $($session.token)"}
Remove-Variable session, authHeader
```

</details>

### 2. Discover tools and read the cart

In **MCP Inspector**, select Streamable HTTP and configure the endpoint and authorization header above. For a terminal check, run the following commands in the same Bash session.

```bash
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list

npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/call --tool-name view_cart
```

Expect eight tools and an empty cart for a fresh identity. Use temporary credentials on a private machine. CLI headers can appear in process listings.

### 3. Walk one order through the API

Use the same identity throughout. The examples refer to the supplied Bengaluru catalog.

| Tool | Arguments | Expected result |
|---|---|---|
| `search_restaurants` | `{"min_spice":4,"max_price":300,"max_eta":30}` | Open kitchens with matching dishes |
| `get_menu` | `{"restaurant_id":"R085"}` | Filtered menu without the raw description |
| `add_to_cart` | `{"dish_id":"D2114","quantity":1}` | One dosa. Quantity sets the line count, zero removes it |
| `view_cart` | `{}` | ₹272 total, delivery address and restrictions |
| `preview_order` | `{"max_total":300}` | Summary and a short-lived confirmation ID |
| `place_order` | `{"confirmation_id":"<from preview>"}` | After approval, a single simulated order |
| `track_order` | `{"order_id":"<from placement>"}` | Status, progress and ETA |
| `cancel_order` | `{"order_id":"<from placement>"}` | Cancellation while PLACED or ACCEPTED |

<details>
<summary><strong>Try to break checkout with a ₹1 overrun</strong></summary>

Use a fresh Bengaluru vegetarian profile. The supplied catalog prices dish `D0001` at ₹343.

| Step | Expected result |
|---|---|
| Add one `D0001` and preview with `{"max_total":342}` | `BUDGET_EXCEEDED` |
| Retry `preview_order` with `{}` | The same rejection. Omitting the cap cannot remove it. |
| Call `place_order` with `{"confirmation_id":""}` | `CONFIRMATION_REQUIRED`. No order is created. |

See the [retained-budget test](backend/tests/test_review_regressions.py) and [HTTP runner](evals/mcp_smoke.py) for executable versions.

</details>

**Client responsibility.** Show the preview and wait for explicit consent. Above ₹2,000, obtain approval for the amount, repeat `preview_order` with the returned `ack_token`, then present the final preview for a second approval. Never reuse a confirmation ID. [See the checkout sequence](ARCHITECTURE.md#checkout-authorization).

When finished, revoke the Bash session token.

```bash
curl -fsS -X POST "$API/api/auth/logout" -H "Authorization: Bearer $TOKEN"
unset TOKEN
```

## Benchmarks

**Did the agent complete the request? Did it respect the constraints?** The evaluator reports these separately. A failed model response with an empty cart can avoid a violation while still failing the task.

| Saved run | Task success | Detected violations | Calls per case | Mean / P95 | Est. total cost |
|---|---:|---:|---:|---:|---:|
| [Gemini · original benchmark](backend/data/eval_snapshot_agent.json) | 36/39 · 92.3% | 0 | 2.10 | 17.59 / 50.06 s | $0.132438 |
| [Essential Mode · v2](backend/data/eval_snapshot_local.json) | 38/54 · 70.4% | 0 | 0.70 | 173 / 433 ms | $0 |
| [Guardrail probes · v2](backend/data/eval_snapshot_guardrails.json) | N/A | 0 | 9 | 81 / 142 ms | $0 |

**How to read the results**

- **Gemini** ran 25 supplied intents plus 14 custom cases. Mean time to first token was 14.88 s, tool success was 95.1% and estimated cost was $0.0034 per case. The three flagged refusals (`10`, `C_CROSS_CITY` and `C_LOW_BUDGET`) remain in the raw score. This is the earlier run, before the scoring revisions.
- **Essential Mode** ran all 40 supplied intents plus 14 custom cases without external model calls. Its misses include clarification and high-value requests. Different cases and scorer versions prevent a direct model comparison.
- **Guardrails** ran one search and eight injected-menu reads per case. These probes exercise service filters. They do not place orders or measure task completion.

The [agent evaluator](evals/run.py) scores one initial turn using reply heuristics, tool events and stored state. Multi-turn editing, concurrency and checkout have separate tests. The [HTTP runner](evals/mcp_smoke.py) exercises **15 protocol and business checks plus 15 independent ordering journeys**. Each journey tests a ₹1 overrun, a retry, a quantity correction, missing approval, valid checkout, tracking and cancellation.

## Run locally

Tested with **Python 3.12** and **Node.js 24**. SQLite and the catalog are bundled into the local workflow. The first launch creates the database. Without provider keys the app runs in Essential Mode.

**Terminal 1 · API** — from the repository root, create and activate a virtual environment.

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.lock.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

On Windows, replace the activation line with `.\.venv\Scripts\Activate.ps1`. For model-backed chat, copy [backend/.env.example](backend/.env.example) to `backend/.env`, configure `GEMINI_API_KEY` and/or `GROQ_API_KEY` and restart the API.

**Terminal 2 · Web app**

```bash
cd frontend
npm ci
npm run build
npm run dev
```

[Local app](http://localhost:5173) · [Health](http://127.0.0.1:8000/health) · [REST API docs](http://127.0.0.1:8000/docs)

### Reproduce the results

From the repository root, use the activated environment and a disposable database for evaluations. The evaluator writes synthetic users and chat state to the configured database.

```bash
python -m pytest backend -q
python evals/mcp_smoke.py
python evals/run.py --mode guardrails --limit 40 --include-custom --sleep 0
python evals/run.py --mode local --limit 40 --include-custom --sleep 0
```

For a fresh model benchmark, configure provider access first. This command can incur charges.

```bash
python evals/run.py --mode agent --limit 25 --include-custom
```

Reports are written to `evals/results/latest_<mode>.json`. Review `providers_used` for fallback. Use `--resume` for an interrupted run with the same inputs and scorer. Start fresh after changing the model or implementation. For the optional client test, put `mcp-inspector` on PATH and run `python evals/mcp_smoke.py --inspector`.

<details>
<summary><strong>Deployment and operational settings</strong></summary>

- **Render** uses [render.yaml](render.yaml) with `backend/` as the root. Set `DATABASE_URL` to a `postgresql+psycopg://` connection string, configure provider secrets and match `CORS_ORIGINS` to the deployed web origin.
- **Vercel** builds `frontend/` with `npm run build` and serves `dist`. Set `VITE_API_BASE_URL=https://accio-twiggy.onrender.com`. The SPA rewrite supports direct Agent Lab and group links.
- **Availability** always respects the catalog’s closed flag. Set `ENFORCE_OPEN_HOURS=true` to apply IST trading hours as well. The saved benchmarks use the catalog flags.
- **Retention** is independent of logout. Preview cleanup with `python backend/scripts/cleanup_demo_accounts.py --dry-run --max-age-hours 24`. Automatic deletion is disabled by default.
- **Privacy** matters even in a simulation. Keep provider keys, bearer tokens and private group links out of commits and screen recordings.

</details>

> [!NOTE]
> Food preferences and allergen exclusions use the supplied dataset. A dish with no listed allergen carries no guarantee about real kitchen preparation or cross-contact.

[Explore the architecture](ARCHITECTURE.md) · [Read the dataset guide](twiggy_genie_v1/README.md) · [Browse the test suite](backend/tests)
