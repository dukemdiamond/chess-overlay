# Rooky Ask server

A Cloudflare Worker that answers Ask questions with an open-weight model. The app sends the conversation; the Worker adds the system prompt, the engine tool, the model and the limits, then streams the model's answer back. Stockfish still runs on the user's machine: when the model asks for an engine check, the app runs it and sends the result in the next request.

```
app ──token──> Worker ──API key──> model host (DeepInfra, Groq, Workers AI, ...)
                 │
     Durable Objects: per-install quota, per-IP sign-ups, daily spend
```

## Endpoints

| | |
|---|---|
| `POST /v1/register` | Returns `{ token }` for a new install. At most 5 per IP per day |
| `POST /v1/chat` | `Authorization: Bearer <token>`, body `{ messages, effort }` in OpenAI chat format without a system message. Streams OpenAI-style SSE. Errors are JSON `{ error, message }` |
| `GET /health` | `{ ok: true }` |

Limits (all in `wrangler.toml`):

- 20 questions per install per day and 300 per month, at least 3 s apart. Engine results sent back for the same question don't count.
- At most 4 engine checks per question. After the fourth, the model must answer.
- 30 requests per minute per IP.
- A daily budget (`DAILY_BUDGET_USD`, $5 by default). Once the day's spend reaches it, Ask returns "at its limit for today" until midnight UTC.
- Bodies over 32 KB, questions over 600 characters, other tools, other roles and off-topic questions are rejected before they reach the model.

## Choosing a model host

Any host with an OpenAI-compatible `/chat/completions` endpoint and function calling works. Set `AI_BASE_URL` and `AI_MODEL` in `wrangler.toml` and the host's key as the `AI_API_KEY` secret.

Prices below are dollars per million input / output tokens, from third-party listings in December 2026. They move often and the listings disagree, so check the host's own pricing page before you pick.

| Host | `AI_BASE_URL` | `AI_MODEL` | Price (in / out) | Notes |
|---|---|---|---|---|
| DeepInfra (default) | `https://api.deepinfra.com/v1/openai` | `openai/gpt-oss-120b` | about $0.04-0.05 / $0.17-0.45 | Cheapest host for gpt-oss-120b in most listings |
| DeepInfra | same | `openai/gpt-oss-20b` | about $0.03 / $0.14 | Cheaper, weaker. Try it against 120b on saved questions first |
| Groq | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` | $0.15 / $0.60, possibly raised in December | Fastest answers |
| Cloudflare Workers AI | `https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1` | `@cf/openai/gpt-oss-120b` | about $0.35 / $0.75, with 10,000 free neurons a day | Same account as the Worker. Cloudflare documents gpt-oss through its Responses endpoint; test tool calls on chat completions before switching |

gpt-oss is a reasoning model. `AI_REASONING = "true"` sends `reasoning_effort`: medium for Fast, high for Thorough. At low, gpt-oss-120b skipped engine checks and guessed lines in testing. Set it to `"false"` for models that don't take that field.

Rough cost per question on gpt-oss-120b at DeepInfra: about 1,300 input and 600 output tokens (reasoning included), so $0.0002 to $0.0004, and about 1.6 times that when the model runs an engine check. At 20 questions a day for 1,000 daily users, that is $4 to $8 a day. Measure the real numbers in the Worker logs once it runs.

Set `PRICE_IN_PER_M` and `PRICE_OUT_PER_M` to the host's prices, rounded up. The daily budget uses them with the token counts the host reports at the end of each answer.

## Setup

You need a Cloudflare account (the free plan works) and an account with the model host.

1. Get a key from the model host. For DeepInfra: sign up at deepinfra.com, add a payment method, and create an API key under Dashboard → API keys. Set a monthly spending limit there as a second safety net.
2. Install and sign in to Cloudflare:
   ```sh
   cd proxy
   npm install
   npx wrangler login
   ```
3. Set the two secrets. The token secret signs install tokens; changing it later logs every install out once, and they register again on their own.
   ```sh
   openssl rand -base64 32 | npx wrangler secret put TOKEN_SECRET
   npx wrangler secret put AI_API_KEY
   ```
4. Deploy:
   ```sh
   npx wrangler deploy
   ```
   It prints the URL, for example `https://rooky-ai.<your-subdomain>.workers.dev`.
5. Check it:
   ```sh
   curl https://rooky-ai.<your-subdomain>.workers.dev/health
   ```
6. Put the URL in `DEFAULT_AI_URL` in `src/main/ai.ts` and rebuild the app. (Rooky's own Worker is `https://rooky-ai.rooky-ai.workers.dev`.) To try a Worker without rebuilding, start the app with `ROOKY_AI_URL=<url>`.

## Running locally

Create `proxy/.dev.vars` (it is gitignored):

```
TOKEN_SECRET=anything
AI_API_KEY=<your host key>
```

Then `npx wrangler dev` serves the Worker on `http://localhost:8787`, with local Durable Objects. Start the app with `ROOKY_AI_URL=http://localhost:8787` to use it.

## Watching it

- `npx wrangler tail` streams live logs. Host errors are logged as `model host error` with the status and the first 500 characters of the reply.
- Workers Logs (enabled in `wrangler.toml`) keeps them in the dashboard.

## Scaling

- Workers run in every Cloudflare location and scale with traffic. There are no servers to size. Workers bill CPU time, and waiting on the model's stream uses almost none.
- Each install has its own Durable Object, so quota checks never queue behind each other. The daily spend counter is a single object, which handles hundreds of requests a second. Past that, split it into a few shards (for example `spend:<day>:<n>`) and add them up.
- The model host's rate limit is the first ceiling you will hit. Ask the host for higher limits before a launch, and keep a second host ready: switching is a change to two variables and one secret.
