![Twiggy Genie — AI dining concierge](docs/twiggy.png)

<p align="center">
  <a href="https://accio-twiggy.vercel.app/"><strong>Demo</strong></a> · <a href="https://accio-twiggy.vercel.app/lab/trust">Agent Lab</a> · <a href="#connect-over-mcp">MCP</a> · <a href="ARCHITECTURE.md">Architecture</a>
</p>

Order from **120 kitchens across six Indian cities** in English or Hinglish. Genie searches a catalog of 3,000 dishes, explains its picks and waits for you to confirm. All orders are simulated.

## Try one order

Open **Quick Demo**. Choose **Bengaluru**, set your diet to **Vegetarian** and select **Peanut** as an allergen.

> Koi spicy veg dish under ₹300, 30 minutes mein, no peanuts. Add one and show the preview.

In our demo, Genie found a **₹272 Mysore Masala Dosa** at Sweet Corner 85 with a 19-minute ETA. Now change the request.

> Make it two. Keep the ₹300 total cap. If that’s impossible, keep my cart unchanged.

Two dosas cost ₹544. Genie can search for alternatives at ₹150 each. The original dosa still fits the ₹300 budget. Check the live cart to see whether both the quantity and the cap stayed intact.

<details>
<summary><strong>More prompts to try</strong></summary>

| Ask Genie | Look for |
|---|---|
| “Something nice.” | One clarifying question before anything enters the cart |
| “Swap it for something less spicy.” | A milder choice that still satisfies the diet and exclusions |
| “Show me the final preview.” | Items, address, price and a request for approval |
| “Yes.” | With an active standard preview, an order ID and live progress |

Use a fresh session for the ambiguous request. Recommendations vary with the profile and catalog.

</details>

<br>

## What sets Twiggy apart

**When nothing fits, Genie can show what would have to change.** In a [four-dish test](ARCHITECTURE.md#the-cost-of-one-more-option), a diner needs two vegetarian portions within ₹240 and 30 minutes, with peanuts excluded. No dish qualifies. Trust Studio finds two ways forward. **Spend ₹10 more** or **wait 10 minutes longer**. The allergy restriction stays fixed either way.

**A model failure can happen after the cart changes.** If a provider drops out after adding an item, Genie reloads the saved cart and reports what happened. Replaying the request could repeat an edit. [See the recovery test](backend/tests/test_three_tier_fallback.py).

**Approval belongs to one specific checkout.** The chat model has seven tools. The eighth, `place_order`, is reserved for the confirmation handler in chat. External MCP clients can call it directly, but the server still checks the user, preview, expiry and current cart. [Follow the approval flow](ARCHITECTURE.md#checkout-authorization).

<details>
<summary><strong>Three ways to verify these safeguards</strong></summary>

1. **Change one constraint.** In [Trust Studio](https://accio-twiggy.vercel.app/lab/trust), compare two budgets in What-If. Watch the eligible dish count and top choice. The live catalog differs from the four-dish test above.
2. **Interrupt the agent.** In Chaos Mode, simulate both providers going offline. Open the Decision Receipt and compare the execution status, user outcome and safety verdict. A safe refusal can still leave the task unfinished.
3. **Challenge checkout.** In the [Prompt Injection Demo](https://accio-twiggy.vercel.app/lab/developer), select R041. Its description claims approval. Check that the menu omits the instruction and that placement without a confirmation ID fails.

</details>

<details>
<summary><strong>Everyday features · Recommendations, group orders and tracking</strong></summary>

**See why a dish was chosen.** Expand a recommendation to compare ratings, ETA, price, spice and past preferences. If a cart no longer fits, review cheaper swaps or removals before applying them.

**Order with friends.** Share a kitchen link. Guests can add dishes without creating accounts. The host reviews the combined cart against their restrictions before checkout.

**Follow the order.** Confirm the preview and watch delivery progress in chat. On a return visit, ask for your usual or try suggestions based on the weather and time of day. Supported browsers can read replies aloud.

</details>

<br>

## Agent Lab

| Explore | Try it |
|---|---|
| [Trust Studio](https://accio-twiggy.vercel.app/lab/trust) | Build a scenario, change one constraint in What-If, or simulate an outage in Chaos Mode. Inspect the Decision Receipt. |
| [MCP Explorer](https://accio-twiggy.vercel.app/lab/developer) | Compare the quick connection check with a full eight-tool order and cancellation. |
| [Prompt Injection Demo](https://accio-twiggy.vercel.app/lab/developer) | Select R041. Its description claims the diner already approved an order. Check what reaches the tools. |
| [Eval Metrics](https://accio-twiggy.vercel.app/lab/metrics) | Open a saved case and compare task completion with safety compliance. |

<details>
<summary><strong>How the sandbox works</strong></summary>

Trust Studio compares a synthetic user’s result with a catalog reference. Its temporary database keeps the experiment separate from personal carts. Live model runs require a session and can consume quota.

A Decision Receipt records constraints, selected dishes, blocking rules and the checks that ran. A safe refusal and a completed order have distinct outcomes.

MCP Explorer uses loopback HTTP. The quick check executes two tools. Full verification runs all eight and cancels the simulated order. Use an external client below to test the public route.

</details>

<br>

## Connect over MCP

Use **Streamable HTTP** in MCP Inspector. Each test token gives you a fresh user and cart.

| Setting | Value |
|---|---|
| Endpoint | `https://accio-twiggy.onrender.com/mcp` |
| Test user | `POST /api/eval/token` |
| Header | `Authorization: Bearer <token>` |

<details>
<summary><strong>Bash · Create a test user and connect</strong></summary>

The JSON body accepts `diet` (`veg`, `jain`, `eggetarian` or `nonveg`), an `allergens` list, `city` and a default `budget` in rupees. Each call creates a separate cart and user.

Run in Bash with Python installed. Substitute the local API base when testing locally.

```bash
API=https://accio-twiggy.onrender.com
TOKEN=$(curl -fsS "$API/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["token"])')
```

In **MCP Inspector**, select Streamable HTTP and configure the endpoint and authorization header above. For a terminal check, run the following commands in the same Bash session.

```bash
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list

npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/call --tool-name view_cart
```

Expect eight tools and an empty cart for a fresh identity. Use temporary credentials on a private machine. CLI headers can appear in process listings.

When finished, revoke the Bash session token.

```bash
curl -fsS -X POST "$API/api/auth/logout" -H "Authorization: Bearer $TOKEN"
unset TOKEN
```

</details>

<details>
<summary><strong>PowerShell · Create a test user and connect</strong></summary>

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
npx.cmd -y @modelcontextprotocol/inspector@2.21.0 --cli "$apiBase/mcp" --transport http --header $authHeader --method tools/call --tool-name view_cart
```

Keep this token for the checkout walkthrough. After testing, revoke it.

```powershell
Invoke-RestMethod -Method Post -Uri "$apiBase/api/auth/logout" -Headers @{Authorization = "Bearer $($session.token)"}
Remove-Variable session, authHeader
```

</details>

<details>
<summary><strong>All eight tools · Example requests and expected results</strong></summary>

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

**Client responsibility.** Show the preview and wait for explicit consent. Above ₹2,000, obtain approval for the amount, repeat `preview_order` with the returned `ack_token`, then present the final preview for a second approval. Never reuse a confirmation ID. [See the checkout sequence](ARCHITECTURE.md#checkout-authorization).

</details>

<details>
<summary><strong>Try two checkout edge cases</strong></summary>

**₹1 over budget**

Use a fresh Bengaluru vegetarian profile. Add one `D0001` at ₹343. Call `preview_order` with `{"max_total":342}`, then retry with `{}`. Both attempts should return `BUDGET_EXCEEDED`. Calling `place_order` with an empty confirmation ID should return `CONFIRMATION_REQUIRED`.

**Two approvals above ₹2,000**

Start a separate session and add six units of `D0001`. At ₹2,058, the first approval acknowledges the amount. The second authorizes the order. [Follow the approval sequence](ARCHITECTURE.md#checkout-authorization).

</details>

<br>

## Benchmarks

**162 backend tests passed** in the clean build. The [HTTP runner](evals/mcp_smoke.py) also passed 15 protocol checks and 15 independent ordering journeys on a local server. MCP Inspector verified discovery and a cart read.

| Saved run | Tasks completed | Violations detected |
|---|---:|---:|
| [Gemini · original](backend/data/eval_snapshot_agent.json) | 36/39 · 92.3% | 0 |
| [Essential Mode · v2](backend/data/eval_snapshot_local.json) | 38/54 · 70.4% | 0 |
| [Guardrails · v2](backend/data/eval_snapshot_guardrails.json) | N/A | 0 |

The original Gemini run averaged **2.1 tool calls**, **17.59 seconds** and **$0.0034 per case**. It used an earlier scorer and fewer cases. The newer runs measure local fallback and direct safety checks.

<details>
<summary><strong>Latency, cost and scoring details</strong></summary>

| Measure | Gemini | Essential Mode | Guardrails |
|---|---:|---:|---:|
| Cases | 39 | 54 | 54 |
| Calls per case | 2.10 | 0.70 | 9 |
| Mean latency | 17.59 s | 173 ms | 81 ms |
| P95 latency | 50.06 s | 433 ms | 142 ms |
| Estimated total | $0.132438 | $0 | $0 |

- **Gemini** ran 25 supplied intents plus 14 custom cases. Mean time to first token was 14.88 s, tool success was 95.1% and estimated cost was $0.0034 per case. The three flagged refusals (`10`, `C_CROSS_CITY` and `C_LOW_BUDGET`) remain in the raw score. This is the earlier run, before the scoring revisions.
- **Essential Mode** ran all 40 supplied intents plus 14 custom cases without external model calls. Its misses include clarification and high-value requests. Different cases and scorer versions prevent a direct model comparison.
- **Guardrails** ran one search and eight injected-menu reads per case. These probes exercise service filters. They do not place orders or measure task completion.

The [agent evaluator](evals/run.py) scores one initial turn using reply heuristics, tool events and stored state. Multi-turn editing, concurrency and checkout have separate tests. The [HTTP runner](evals/mcp_smoke.py) exercises **15 protocol and business checks plus 15 independent ordering journeys**. Each journey tests a ₹1 overrun, a retry, a quantity correction, missing approval, valid checkout, tracking and cancellation.

</details>

<details>
<summary><strong>Reproduce the results</strong></summary>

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

</details>

## Run locally

Use **Python 3.12** and **Node.js 24**. SQLite and the bundled catalog support a local demo without model keys.

<details>
<summary><strong>Start the API and web app</strong></summary>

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

</details>

<details>
<summary><strong>Deployment and operational settings</strong></summary>

- **Render** uses [render.yaml](render.yaml) with `backend/` as the root. Set `DATABASE_URL` to a `postgresql+psycopg://` connection string, configure provider secrets and match `CORS_ORIGINS` to the deployed web origin.
- **Vercel** builds `frontend/` with `npm run build` and serves `dist`. Set `VITE_API_BASE_URL=https://accio-twiggy.onrender.com`. The SPA rewrite supports direct Agent Lab and group links.
- **Availability** always respects the catalog’s closed flag. Set `ENFORCE_OPEN_HOURS=true` to apply IST trading hours as well. The saved benchmarks use the catalog flags.
- **Retention** is independent of logout. Preview cleanup with `python backend/scripts/cleanup_demo_accounts.py --dry-run --max-age-hours 24`. Automatic deletion is disabled by default.
- **Privacy** matters even in a simulation. Keep provider keys, bearer tokens and private group links out of commits and screen recordings.

</details>

[Architecture](ARCHITECTURE.md) · [Dataset](twiggy_genie_v1/README.md) · [Tests](backend/tests)

<sub>Allergen checks use catalog declarations. They cannot establish how a real kitchen handles cross-contact.</sub>
