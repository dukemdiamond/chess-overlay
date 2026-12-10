# Ask without an API key: plan

Status: proposal. The in-app scope check (step 1 below) is built. The proxy, quotas and billing are not.

Today Ask calls Anthropic straight from the app with the user's own key (`src/main/ask.ts`), on `claude-opus-5-5`, with a cached system prompt and Stockfish as a tool. This plan covers giving every user Ask without a key, keeping it on chess, and keeping the cost per user low.

Prices are Anthropic first-party rates as of November 2026, from the `claude-api` skill. Check the [pricing page](https://platform.claude.com/docs/en/about-claude/pricing) again before setting prices.

## 1. Architecture

```
app (Electron main) ──HTTPS + install token──> proxy ──API key──> Anthropic Messages API
       │                                          │
   Stockfish tool runs locally              quota + rate limit store
```

The proxy holds the only Anthropic key. It speaks the Messages API, so the app keeps using the SDK and its tool loop. It changes the base URL and sends an install token instead of a key. The seam exists: `AskDeps.proxy` in `src/main/ask.ts`. The engine tool still runs on the user's machine, and the app sends the result back as a normal `tool_result`.

The proxy ignores whatever the client sends for `model`, `system`, `max_tokens`, `tools`, `output_config` and `thinking`. It sets its own values. See section 5.

### Hosting options

| | Cloudflare Worker + Durable Objects | Vercel Function + Upstash Redis | Small Node server (Fly.io / Railway) + Postgres |
|---|---|---|---|
| Per-install counters | One Durable Object per install: consistent counts, no race on the last free question | Redis `INCR` with TTL, plus the `@upstash/ratelimit` library | SQL row per install per month |
| Streaming the response | Pass the SSE body through. Billed on CPU time, so waiting on the model costs almost nothing | Works. Check how your plan bills time spent waiting on a stream | Works, no limits |
| Per-IP limits | Built-in rate limiting rules, plus Turnstile for the register step | Vercel firewall rules or Upstash | You build it |
| Ops work | Low | Low | Highest: deploys, scaling, uptime |
| Fit | Best fit: cheap at idle, counters are easy to get right | Good if the site already runs on Vercel | Only if you need long-running jobs later |

Recommendation: a Cloudflare Worker with a Durable Object per install and the Workers rate-limiting binding for per-IP limits.

## 2. Identifying users without accounts

1. On first launch the app makes a random install ID and calls `POST /register`.
2. The proxy checks per-IP limits (and optionally a Turnstile check in a small window), then returns a signed token (HMAC over install ID and issue date). The app stores it with `safeStorage`.
3. Every Ask request sends `Authorization: Bearer <token>`. The proxy checks the signature and charges that install's quota.
4. Later, sign-in (email link or Sign in with Apple/Google) attaches installs to an account. Paid plans hang off the account, not the install.

Desktop apps have no strong device attestation on macOS or Windows, so assume the token can be copied and the app can be modified. Quotas and spend caps do the real work.

| Risk | Mitigation |
|---|---|
| Reinstall to reset the free quota | Limit new registrations per IP (for example 3 per day). Free quota also counted per IP /24 at a looser cap |
| Token copied into a script | Per-install rate limit (for example 1 request per 3 s, 10 questions per day), per-IP rate limit, token revocation list |
| Modified client sends its own prompt | Proxy sets system prompt, model, tools and limits (section 5) |
| Huge requests | Reject bodies over 32 KB, questions over 600 characters, more than 10 turns of history, more than 4 tool calls per question |
| Long answers | `max_tokens` set by the proxy (1,500 on the free tier, thinking included) |
| A bug or attack runs up the bill | Daily spend cap in the proxy (stop free traffic above $X per day), plus a spend limit on the Anthropic workspace in the Console |

Count one question per user turn with new text. Tool-loop follow-ups (a request whose last message holds only `tool_result` blocks) don't count against the quota, but count toward the 4-call cap.

## 3. Cost per question

Assumptions (estimates; confirm with `usage` fields once the proxy logs them):

- Fixed prefix (tool definition + system prompt): about 650 tokens. This part is cached.
- Move context (two FENs, game so far, engine lines) and question: about 620 tokens. This changes on every question.
- Answer: 250 tokens. Thinking adds about 300 output tokens at low effort.
- An engine check adds a second request.

| Model | Input / output per MTok | Cache read | No cache | Prefix cached | Cached + thinking | Cached + thinking + 1 engine check |
|---|---|---|---|---|---|---|
| Haiku 5.5 (`claude-haiku-5-5`) | $0.10 / $0.50 | $0.01 | $0.00025 | $0.00019 | $0.00034 | $0.00050 |
| Sonnet 5.5 (`claude-sonnet-5-5`) | $2 / $10 | $0.10 | $0.0050 | $0.0038 | $0.0068 | $0.0099 |
| Opus 5.5 (`claude-opus-5-5`, today's BYOK model) | $4 / $20 | $0.20 | $0.010 | $0.0076 | $0.014 | $0.020 |

Takeaways:

- Haiku is about 20 times cheaper than Sonnet per question.
- Output is most of the cost. Thinking roughly doubles it, so the biggest saving levers are thinking, effort and `max_tokens`.
- Caching the prefix saves about 25%. The prefix is short, so the saving is small. It is larger on follow-ups, where the earlier turns can also be read from cache (add top-level automatic `cache_control` so the tool loop and follow-ups reuse the move context).
- The cacheable minimum on these models is 512 tokens and the prefix is about 650. If the prompt gets shorter, caching silently stops. Check that `cache_read_input_tokens` is above zero.
- Every user shares one prefix through the proxy, so steady traffic keeps the 5-minute cache warm. Writes cost 1.25x and happen only after a gap of more than 5 minutes.

### Monthly cost at 20 free questions per user

Assumes every user uses all 20 questions, so this is an upper bound.

| Users | Questions / month | Haiku 5.5 (cached + thinking) | Haiku 5.5 with engine checks | Sonnet 5.5 (cached + thinking) | Sonnet 5.5 with engine checks |
|---|---|---|---|---|---|
| 1,000 | 20,000 | $7 | $10 | $136 | $197 |
| 10,000 | 200,000 | $69 | $101 | $1,361 | $1,972 |

On Haiku, even 100 free questions a month costs at most about $0.05 per user. Legitimate users are cheap. The cost risk comes from abuse, which is why section 2 matters more than the free-tier size.

## 4. Free tier, then paid

| Tier | Model | Limit | Price | Worst-case model cost |
|---|---|---|---|---|
| Free | Haiku 5.5, effort `low` | 10 questions per day, 100 per month | $0 | about $0.05 per user per month |
| Pro (subscription) | Sonnet 5.5, effort `low` | 300 questions per month, then Haiku for the rest of the month | $5 / month | about $3 if every question runs an engine check |
| Credit pack | Sonnet 5.5 | 250 questions, no expiry | $5 one-time | about $2.50 |

- Use Stripe Checkout (hosted page) for both. A Stripe webhook (`checkout.session.completed`, `customer.subscription.*`) sets the plan on the account in the proxy store. Paid plans need sign-in, so step 4 of section 2 comes before billing.
- Stripe's fixed per-charge fee takes a large share of small charges, so don't sell anything under $5.
- Keep the BYOK path. Users with their own key skip the proxy and quotas and can keep Opus 5.5.
- Haiku 5.5 has no server-side refusal fallback. A refusal shows as "No answer for this one." That already happens in `ask.ts`.

## 5. The chess-only harness

| Layer | Where | What it does |
|---|---|---|
| Local pre-filter | App: `src/shared/askScope.ts`, called in `AskService.send` | Blocks code requests, prompt injection, essays, math homework and general trivia with no API call. Anything unclear goes through. Questions over 600 characters are rejected |
| Same pre-filter | Proxy | Runs the same function on the latest user text. A modified app can skip the local check, so the proxy can't rely on it |
| System prompt | Proxy (today: `ASK_SYSTEM` in `src/shared/ask.ts`) | Scoped to this move, position, engine lines and game. Off-topic: one short sentence, then a suggested chess question. Answers only from given engine lines or the `engine_analyse` tool |
| Refusal text | `OFF_TOPIC_REPLY` | "I only answer chess questions. Ask me about this move, the position or the engine lines." |
| Output limits | Proxy | `max_tokens` 1,500 free / 3,000 paid, effort `low`, at most 4 tool calls per question |
| Request shape | Proxy | Only the `engine_analyse` tool with its fixed schema. `tool_result` content must look like engine output. First user turn must start with the move context. Size and turn caps from section 2 |

The proxy owns everything a modified client could change. The worst a modified client can do is send its own text inside the move context. The server-side system prompt still applies, the answer is capped by `max_tokens`, and the question counts against the quota. That bounds one abusive request to about $0.002 on Haiku (32 KB in, 1,500 tokens out).

A stricter option for later: the app sends structured fields (FEN, SAN moves, engine lines, question), and the proxy validates them with chess.js and builds the prompt itself. This removes free text from the context. It means moving `moveContext` to the server.

## 6. Recommended path

1. **Done in the app:** local scope check, tighter system prompt, 600-character cap, `proxy` seam in `AskDeps`. BYOK keeps working.
2. **Proxy MVP:** Cloudflare Worker with register, token, per-install and per-IP limits, daily spend cap, fixed system prompt, Haiku 5.5, 10 questions per day. Wire `proxy` in `src/main/index.ts` and use it when the user has no key. Log `usage` per request to check the numbers in section 3.
3. **Tune:** check cache hits and real token counts, try thinking at effort `low` vs disabled on Haiku on 50 saved questions, and adjust limits.
4. **Paid:** sign-in, Stripe Checkout for Pro and credit packs, Sonnet 5.5 for paid users.
