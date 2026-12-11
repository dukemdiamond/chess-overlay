# Ask: hosted, open-weight, no API key

Status: built. The server is `proxy/` (a Cloudflare Worker); the app's client is `src/main/ai.ts` and `src/main/ask.ts`. Deploy steps, model hosts and prices are in `proxy/README.md`.

Ask used to call Claude with the user's own Anthropic key. It now runs on an open-weight model through Rooky's server, so nobody needs a key and the cost per question is a fraction of a cent.

## How a question flows

1. On first use the app calls `POST /v1/register` and stores the returned install token with `safeStorage`.
2. The app runs the local scope check (`src/shared/askScope.ts`): off-topic questions are answered on the spot, with no request.
3. The app posts `{ messages, effort }` to `/v1/chat`. The first user message carries the move context (`moveContext` in `src/shared/ask.ts`) and the question.
4. The Worker checks the token, the per-IP limit, the request shape, the scope check again, the daily budget and the install's quota. Then it adds the system prompt (`ASK_SYSTEM` in `src/shared/askPrompt.ts`), the engine tool, the model, `max_tokens` and `reasoning_effort`, and streams the host's reply back.
5. If the model calls `engine_analyse`, the app runs Stockfish and posts the conversation again with the result. That request doesn't count as a new question. After four engine checks the Worker sets `tool_choice: "none"` so the model has to answer.
6. If the token is refused (for example after the token secret changes), the app registers again once and retries.

## What the server owns

| | Where |
|---|---|
| Model and host | `AI_MODEL`, `AI_BASE_URL`, `AI_API_KEY` in the Worker |
| System prompt and tool schema | `src/shared/askPrompt.ts`, bundled into the Worker |
| Output limit and reasoning effort | `MAX_TOKENS`, `AI_REASONING` |
| Free quota | `FREE_PER_DAY`, `FREE_PER_MONTH`, `MIN_GAP_MS` |
| Abuse limits | 5 registrations per IP per day, 30 requests per minute per IP, 32 KB bodies, 600-character questions, 10 user turns, only the engine tool |
| Spend cap | `DAILY_BUDGET_USD`, charged from the usage the host reports |

A modified app can only send its own text inside the move context. The prompt, model, limits and quota still apply.

## Next

1. Done: the Worker is deployed at `https://rooky-ai.rooky-ai.workers.dev` with gpt-oss-120b on DeepInfra. A first question cost about $0.0001. Answers use engine lines when the model calls the tool, but it still misreads positions (in one test it said a side was a pawn down after an even trade).
2. Save 50 real questions and compare gpt-oss-120b with gpt-oss-20b and one other host on them: correct moves, no invented lines, length. Switch only if the cheaper one holds up.
3. Read real token counts from the logs and set `PRICE_IN_PER_M`, `PRICE_OUT_PER_M` and the budget from them.
4. Paid tier later: accounts, Stripe Checkout, a higher quota and a stronger model for paying users. The quota object per install becomes one per account.
