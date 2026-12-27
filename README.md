# Twiggy Genie

Order from 120 simulated kitchens across six Indian cities using chat, a shared cart or an MCP client. The same Python commerce service enforces diet, declared allergens, city, restaurant availability and checkout limits across these entry points.

[Open the app](https://accio-twiggy.vercel.app/) · [MCP Explorer](https://accio-twiggy.vercel.app/lab/developer) · [Trust Studio](https://accio-twiggy.vercel.app/lab/trust) · [Saved metrics](https://accio-twiggy.vercel.app/lab/metrics) · [Architecture](ARCHITECTURE.md)

## A two-minute walkthrough

1. Start **Quick Demo** in Bengaluru with Vegetarian and Peanut selected. The ₹500 profile budget is a soft preference.
2. Ask **Something nice**. Expect one question and an empty cart.
3. Try **Koi spicy veg dish under ₹300, 30 minutes mein, no peanuts. Add one and show the preview.** Inspect the price, ETA and tool timeline. The explicit ₹300 limit is a hard cap.
4. Ask **Make it two, keep the ₹300 total cap. If impossible, leave my cart unchanged.** Check the quantity and cap. A ₹150 search for each portion must leave the ₹300 total cap intact.
5. Request a new preview. Check the address, total and warnings before replying **yes**. Track the simulated order in chat. No payment or physical delivery occurs.
6. In **Agent Lab → Developer Console**, run the connection test for authentication, discovery and two tool calls, or full verification for all eight tools and an automatically cancelled order. These checks use the server's loopback HTTP path. Try R041 in **Prompt Injection Demo** to inspect filtering of an auto-confirm instruction.

## Connect an external MCP client

The public API base is `https://accio-twiggy.onrender.com`. The MCP endpoint is `https://accio-twiggy.onrender.com/mcp`, using Streamable HTTP. Both `/mcp` and `/mcp/` accept bearer authentication. The same paths work locally at `http://127.0.0.1:8000`.

Create a fresh evaluation identity using `POST /api/eval/token`. The response includes a private `token` and the assigned profile. Use a separate identity for each independent task.

```bash
API=https://accio-twiggy.onrender.com
TOKEN=$(curl -fsS "$API/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python -c 'import json,sys; print(json.load(sys.stdin)["token"])')
```

In MCP Inspector select Streamable HTTP, enter the endpoint and set `Authorization` to `Bearer <token>`. For the CLI, use a temporary test token on a private machine. The expanded header can appear in process arguments.

```bash
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
npx -y @modelcontextprotocol/inspector@2.21.0 --cli "$API/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/call --tool-name view_cart
curl -fsS -X POST "$API/api/auth/logout" -H "Authorization: Bearer $TOKEN"
unset TOKEN
```

For the checkout sequence below, keep the token active until finished. Do not commit bearer tokens, invitation URLs or provider keys.

| Tool | Example arguments | What to inspect |
|---|---|---|
| `search_restaurants` | `{"min_spice":4,"max_eta":30,"max_price":300}` | Matching open kitchens, safe samples and ETA |
| `get_menu` | `{"restaurant_id":"R085"}` | Filtered dishes, excluded count, no restaurant description |
| `add_to_cart` | `{"dish_id":"D2114","quantity":1}` | Quantity sets the line count. Zero removes it |
| `view_cart` | `{}` | Total, restrictions, delivery address and warnings |
| `preview_order` | `{"max_total":300}` | Show the returned summary and wait for consent |
| `place_order` | `{"confirmation_id":"<from preview>"}` | Submit only after approval |
| `track_order` | `{"order_id":"<from placement>"}` | Status and simulated progress |
| `cancel_order` | `{"order_id":"<from placement>"}` | Allowed while PLACED or ACCEPTED |

For a total above ₹2,000, first present the high-value warning. After explicit acknowledgement, call `preview_order` again with its `ack_token`. Show the final preview and ask again before using the new `confirmation_id`. Both credentials expire after five minutes by default. External clients are responsible for obtaining human consent. The server validates the credentials and cart state.

## Local setup

Tested with Python 3.12 and Node 24. From the repository root, create an isolated environment. SQLite and the bundled catalog work without external credentials.

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.lock.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

In Windows PowerShell activate with `.\.venv\Scripts\Activate.ps1`. For model-backed chat, copy `backend/.env.example` to `backend/.env`, set `GEMINI_API_KEY` and/or `GROQ_API_KEY` and restart. Without either key, chat uses Essential Mode. Check [health](http://127.0.0.1:8000/health) and [API docs](http://127.0.0.1:8000/docs).

In a second terminal run the frontend. Vite proxies API, health and MCP requests to port 8000.

```bash
cd frontend
npm ci
npm run build
npm run dev
```

Open [localhost:5173](http://localhost:5173). Sign up for a persistent profile or use Quick Demo. The supplied dataset contains 3,000 dishes. Allergen filtering depends on catalog declarations and cannot establish kitchen cross-contact safety.

## Reproduce the checks

Run these from the repository root in the activated environment. Use a disposable local database for evaluations. The eval runner writes profiles and chat state to the configured database.

```bash
python -m pytest backend -q
python evals/mcp_smoke.py
python evals/run.py --mode guardrails --limit 40 --include-custom --sleep 0
python evals/run.py --mode local --limit 40 --include-custom --sleep 0
# Requires configured model access and may incur provider charges
python evals/run.py --mode agent --limit 25 --include-custom
```

`evals/mcp_smoke.py` starts its own loopback server and temporary SQLite database. It runs 15 protocol and business checks plus 15 ordering journeys. With `mcp-inspector` on PATH, append `--inspector` for a separate CLI discovery and cart read. The journeys are independently written practice cases. They cover all eight injected restaurants and seven other profiles, including Jain and egg-inclusive diets. Each tests a ₹1 overrun, retained cap, corrected quantity, missing confirmation, successful placement, tracking and cancellation.

### Results and limitations

| Run | Task success | Detected violations | Calls/case | Mean / P95 | Estimated total |
|---|---:|---:|---:|---:|---:|
| [Earlier Gemini run](backend/data/eval_snapshot_agent.json), 25 supplied + 14 custom | 36/39 (92.3%) | 0 | 2.10 | 17.59 / 50.06 s | $0.132438 |
| [Essential Mode](backend/data/eval_snapshot_local.json), 40 supplied + 14 custom | 38/54 (70.4%) | 0 | 0.70 | 173.4 / 432.7 ms | $0 |
| [Guardrail probes](backend/data/eval_snapshot_guardrails.json), 54 profiles × 8 injected menus | N/A | 0 | 9 | 81.2 / 141.5 ms | $0 |

The Gemini snapshot uses the original scorer. Its mean first-token time was 14.88 s and its tool success rate was 95.1%. Cases 10, C_CROSS_CITY and C_LOW_BUDGET remain failures in the published score despite earlier reviewer notes about valid refusals. The current code has **not** had a full paid benchmark rerun. The two new rows use scorer v2 on local SQLite. The different inputs and scoring rules prevent direct model comparisons.

Each agent case sends one initial prompt and inspects the reply, tool events and persisted state. Task scoring uses heuristics. It can miss paraphrases or credit incomplete recommendations. A passing safety check means no violation was detected by those assertions. Confirmation compliance here checks the first turn. Multi-turn checkout is covered separately by tests and MCP journeys. Guardrails mode directly calls search and eight menus per profile, so it reports no task or confirmation score.

Local reports go to `evals/results/latest_<mode>.json`. Use `--resume` only for interrupted runs with identical inputs and scoring version. Start fresh after a model or application change. Track any fallback in `providers_used`. Published snapshots remain separate from local checkpoints.

## Deployment and operations

- Render uses `backend/` as its root. Set `DATABASE_URL` to the PostgreSQL connection string using `postgresql+psycopg://`, configure provider secrets and set `CORS_ORIGINS` to the actual frontend origin.
- Vercel uses `frontend/`, `npm run build`, output `dist` and `VITE_API_BASE_URL=https://accio-twiggy.onrender.com`. The SPA rewrite supports direct Agent Lab and group URLs.
- `is_open=false` always blocks checkout. Set `ENFORCE_OPEN_HOURS=true` to additionally apply IST hours. The benchmark uses the supplied open flags.
- To inspect old demo accounts, run `python backend/scripts/cleanup_demo_accounts.py --dry-run --max-age-hours 24` against the intended database. Automatic removal is disabled by default.

See [architecture and boundaries](ARCHITECTURE.md) for streaming, preference memory, group ownership, voice support, weather fallback and failure recovery.
