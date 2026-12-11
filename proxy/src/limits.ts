/** Counters kept in one Durable Object per key (an install, an IP, a day of spend). */

export interface MeterState {
  day: string
  dayCount: number
  month: string
  monthCount: number
  lastAt: number
}

export interface Rule {
  perDay?: number
  perMonth?: number
  /** Least time between two counted requests. */
  minGapMs?: number
}

export type TakeResult =
  | { ok: true; leftDay: number | null; leftMonth: number | null }
  | { ok: false; reason: 'slow' | 'day' | 'month'; retryAfter: number }

export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

function secondsUntilNextDay(now: number): number {
  const d = new Date(now)
  return Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now) / 1000)
}

function secondsUntilNextMonth(now: number): number {
  const d = new Date(now)
  return Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - now) / 1000)
}

/** Counts one request against the rule if it fits. Pure: returns the next state. */
export function take(prev: MeterState | undefined, now: number, rule: Rule): { state: MeterState; result: TakeResult } {
  const day = utcDay(now)
  const month = day.slice(0, 7)
  const s: MeterState = prev ? { ...prev } : { day, dayCount: 0, month, monthCount: 0, lastAt: 0 }
  if (s.day !== day) {
    s.day = day
    s.dayCount = 0
  }
  if (s.month !== month) {
    s.month = month
    s.monthCount = 0
  }
  if (rule.minGapMs && now - s.lastAt < rule.minGapMs) {
    return { state: s, result: { ok: false, reason: 'slow', retryAfter: Math.ceil((s.lastAt + rule.minGapMs - now) / 1000) } }
  }
  if (rule.perDay !== undefined && s.dayCount >= rule.perDay) {
    return { state: s, result: { ok: false, reason: 'day', retryAfter: secondsUntilNextDay(now) } }
  }
  if (rule.perMonth !== undefined && s.monthCount >= rule.perMonth) {
    return { state: s, result: { ok: false, reason: 'month', retryAfter: secondsUntilNextMonth(now) } }
  }
  s.dayCount++
  s.monthCount++
  s.lastAt = now
  return {
    state: s,
    result: {
      ok: true,
      leftDay: rule.perDay === undefined ? null : rule.perDay - s.dayCount,
      leftMonth: rule.perMonth === undefined ? null : rule.perMonth - s.monthCount
    }
  }
}

/** Cost in millionths of a dollar. Prices are dollars per million tokens. */
export function costMicroUsd(usage: { prompt_tokens: number; completion_tokens: number }, priceIn: number, priceOut: number): number {
  return usage.prompt_tokens * priceIn + usage.completion_tokens * priceOut
}
