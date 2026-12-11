import { DurableObject } from 'cloudflare:workers'
import { costMicroUsd, take, utcDay, type MeterState, type Rule, type TakeResult } from './limits'
import { parseAskRequest, upstreamBody } from './request'
import { issueToken, newInstallId, verifyToken } from './token'
import { usageTap } from './usage'
import type { AskWireError } from '../../src/shared/askPrompt'

export interface Env {
  METER: DurableObjectNamespace<Meter>
  IP_LIMIT: RateLimit
  TOKEN_SECRET: string
  AI_API_KEY: string
  /** OpenAI-compatible base URL, without /chat/completions. */
  AI_BASE_URL: string
  AI_MODEL: string
  /** "true" to send reasoning_effort (gpt-oss and other reasoning models). */
  AI_REASONING: string
  MAX_TOKENS: string
  FREE_PER_DAY: string
  FREE_PER_MONTH: string
  MIN_GAP_MS: string
  REGISTER_PER_IP_DAY: string
  DAILY_BUDGET_USD: string
  PRICE_IN_PER_M: string
  PRICE_OUT_PER_M: string
}

const DAY_MS = 24 * 60 * 60 * 1000

/** One counter per name: `install:<id>`, `register:<ip>`, `spend:<day>`. */
export class Meter extends DurableObject<Env> {
  async take(now: number, rule: Rule): Promise<TakeResult> {
    const r = take(await this.ctx.storage.get<MeterState>('meter'), now, rule)
    await this.ctx.storage.put('meter', r.state)
    return r.result
  }

  async spent(): Promise<number> {
    return (await this.ctx.storage.get<number>('micro')) ?? 0
  }

  async addSpend(micro: number): Promise<number> {
    const total = (await this.spent()) + micro
    await this.ctx.storage.put('micro', total)
    // a day's spend counter is only needed for a few days
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 3 * DAY_MS)
    return total
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function fail(status: number, error: AskWireError, retryAfter?: number): Response {
  return json(status, error, retryAfter ? { 'retry-after': String(retryAfter) } : {})
}

function num(v: string | undefined, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) && v !== '' && v !== undefined ? n : fallback
}

function meter(env: Env, name: string): DurableObjectStub<Meter> {
  return env.METER.get(env.METER.idFromName(name))
}

const QUOTA_TEXT: Record<'slow' | 'day' | 'month', AskWireError> = {
  slow: { error: 'slow', message: 'One question at a time. Try again in a few seconds.' },
  day: { error: 'quota', message: "You've used today's free questions. More tomorrow." },
  month: { error: 'quota', message: "You've used this month's free questions." }
}

async function register(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown'
  if (!(await env.IP_LIMIT.limit({ key: `register:${ip}` })).success) return fail(429, QUOTA_TEXT.slow, 60)
  const r = await meter(env, `register:${ip}`).take(Date.now(), { perDay: num(env.REGISTER_PER_IP_DAY, 5) })
  if (!r.ok) return fail(429, { error: 'quota', message: 'Too many new installs from this network today.' }, r.retryAfter)
  const id = newInstallId()
  return json(200, { token: await issueToken(id, env.TOKEN_SECRET) })
}

async function chat(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  const id = auth.startsWith('Bearer ') ? await verifyToken(auth.slice(7), env.TOKEN_SECRET) : null
  if (!id) return fail(401, { error: 'auth', message: 'Your install token was not accepted.' })
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown'
  if (!(await env.IP_LIMIT.limit({ key: `chat:${ip}` })).success) return fail(429, QUOTA_TEXT.slow, 60)

  const parsed = parseAskRequest(await req.text())
  if (!parsed.ok) return fail(parsed.status, parsed.error)

  const now = Date.now()
  const budget = meter(env, `spend:${utcDay(now)}`)
  if ((await budget.spent()) >= num(env.DAILY_BUDGET_USD, 5) * 1_000_000) {
    return fail(503, { error: 'busy', message: 'Ask is at its limit for today. Try again tomorrow.' })
  }

  // Only a new question counts. Engine results sent back for the same question don't.
  let left: number | null = null
  if (parsed.question !== null) {
    const r = await meter(env, `install:${id}`).take(now, {
      perDay: num(env.FREE_PER_DAY, 20),
      perMonth: num(env.FREE_PER_MONTH, 300),
      minGapMs: num(env.MIN_GAP_MS, 3000)
    })
    if (!r.ok) return fail(429, QUOTA_TEXT[r.reason], r.retryAfter)
    left = r.leftDay
  }

  const maxTokens = num(env.MAX_TOKENS, 1500)
  const upstream = await fetch(`${env.AI_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AI_API_KEY}` },
    body: JSON.stringify(upstreamBody(parsed, { model: env.AI_MODEL, maxTokens, reasoning: env.AI_REASONING === 'true' })),
    signal: req.signal
  }).catch((e: unknown) => e as Error)
  if (upstream instanceof Error || !upstream.ok || !upstream.body) {
    const detail = upstream instanceof Error ? upstream.message : `${upstream.status} ${(await upstream.text()).slice(0, 500)}`
    console.error('model host error', detail)
    return fail(502, { error: 'upstream', message: "The model didn't answer. Try again." })
  }

  // Charge the day's budget with what the host reports, or a worst case if it reports nothing.
  const tap = usageTap()
  const priceIn = num(env.PRICE_IN_PER_M, 0.1)
  const priceOut = num(env.PRICE_OUT_PER_M, 0.5)
  const worst = { prompt_tokens: 4000, completion_tokens: maxTokens }
  ctx.waitUntil(
    Promise.race([tap.usage, new Promise<null>((r) => setTimeout(() => r(null), 20_000))]).then((u) =>
      budget.addSpend(costMicroUsd(u ?? worst, priceIn, priceOut))
    )
  )
  const headers: Record<string, string> = { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }
  if (left !== null) headers['x-rooky-left-today'] = String(left)
  return new Response(upstream.body.pipeThrough(tap.stream), { status: 200, headers })
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const { pathname } = new URL(req.url)
    if (req.method === 'GET' && pathname === '/health') return json(200, { ok: true })
    if (req.method === 'POST' && pathname === '/v1/register') return register(req, env)
    if (req.method === 'POST' && pathname === '/v1/chat') return chat(req, env, ctx)
    return json(404, { error: 'not_found' })
  }
} satisfies ExportedHandler<Env>
