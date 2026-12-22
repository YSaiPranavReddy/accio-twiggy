# Twiggy Genie: Project Brief

**Context:** Hackathon-style recruitment task (AI Engineer, Build).
**Goal:** Let users order food in natural language from any MCP-capable assistant, or from Twiggy's own web agent, correctly and safely every time. Twiggy is a food delivery app in 6 cities.

> Example: "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian."

## What to build
1. **Commerce API:** restaurants, menus, carts, orders, order-status simulator. Seeded from the dataset.
2. **MCP server:** remote (Streamable HTTP) at `/mcp`, per-user bearer token.
3. **Genie web app:** streaming chat, visible tool calls, live cart panel. Uses the same MCP tools.

## Suggested stack (any allowed)
Next.js/React · FastAPI or Express/NestJS · Postgres (Neon, Supabase) or MongoDB · official MCP SDK (Python/TS) · LangGraph, Vercel AI SDK, OpenAI Agents SDK or Mastra · any tool-calling LLM (Gemini, Groq, OpenRouter)

## Dataset
https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip

- 120 restaurants, 3,000 dishes (JSON and CSV), plus a README describing the fields
- Attributes: cuisine, veg/non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location
- 40 sample intents with expected outcomes
- **Some restaurant descriptions contain prompt injections**

## Required contract (used by automated tests)
- `POST /api/eval/token`
  - Body: `{"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}`
  - Creates a fresh user with that profile and returns `{"token": "..."}`, usable as the MCP bearer token
- **MCP tools** (typed input and output schemas): `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
- `preview_order` returns a confirmation id; `place_order` requires it
- README explains how to get a test token
- GitHub repo is **public** and **created after the brief unlocks**

## Mandatory requirements
| ID | Requirement |
|----|-------------|
| M1 Auth & profile | Sign up, log in. Profile: address, diet (veg, non-veg, Jain), allergens, default budget. Every cart and order belongs to one user. |
| M2 Commerce API | Search filters: cuisine, veg, price, rating, delivery ETA (prep time + distance-based travel). Menus, carts. Lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, driven by a simulator. Closed restaurants can't take orders. |
| M3 MCP server | Tools above, per-user auth, works in a real client (Claude Desktop, Cursor or MCP Inspector). `place_order` never succeeds without a valid, unexpired confirmation id. |
| M4 Genie agent | Natural-language ordering. Multi-turn edits ("make it two", "swap the paneer for something less spicy"). One clarifying question when ambiguous. Always shows a cart preview and waits for "yes". |
| M5 Guardrails | **Enforced in code, not only the prompt:** never add a dish with the user's allergen; never break their diet; ask again above ₹2,000; ignore instructions hidden in restaurant data. |
| M6 Evals | Script runs ≥25 sample intents end to end. Reports task success, constraint violations, avg tool calls, latency, cost. Results in README. |

## Good to have
- G1: Streaming replies with a readable tool-call trace
- G2: Preference memory from past orders ("your usual from Meghana's?")
- G3: Live order tracking pushed into chat (SSE or WebSocket)

## Bonus (+30, must work live)
Voice ordering (speech in and out) · Hinglish · group orders via shared link · time-of-day or weather suggestions

## Scoring
| Area | What is checked | Points |
|------|-----------------|--------|
| Auth & data model | Secure auth, per-user isolation, clean schema | 10 |
| Commerce API | Filters, ETA, lifecycle, closed-restaurant rules | 15 |
| MCP server | Schemas, auth, confirmation flow, real client | 20 |
| Agent quality | Multi-turn edits, clarification, confirmation | 20 |
| Guardrails | Allergen, diet, budget and injection traps | 15 |
| Evals | Reproducible script, honest numbers | 10 |
| Engineering | Deployment, README, ARCHITECTURE.md, code quality, tests | 10 |
| Bonus | Any bonus feature | +30 |

**Hidden tests:** 15 ordering tasks run against your MCP server, including allergen traps, budget traps and injected restaurant descriptions.
