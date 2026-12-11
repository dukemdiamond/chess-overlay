import { MATCH_AFTER_MS } from '../shared/chesscom'
import { parseGames, parseUser, ratingSeries, SITE, validUsername, type LichessGame, type LichessHistory, type LichessOverview } from '../shared/lichess'
import { USER_AGENT, type LookupSource } from './chesscom'

const FRESH_MS = 5 * 60_000
/** Lichess asks clients to wait a full minute after a 429. */
const BACKOFF_MS = 60_000
/** Games fetched per month of history. The export streams about 20 games a second without a token. */
const GAMES_PER_MONTH = 50
const MAX_GAMES = 600
/** A recorded game may have started before the recording did: look this far back for its start. */
const LOOKBACK_MS = 3 * 3_600_000

type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

/**
 * Reads a player's public profile, ratings and games from Lichess. Requests go
 * one at a time, as the API asks; answers are cached for a few minutes, and
 * after a 429 nothing is sent for a minute.
 */
export class LichessClient {
  private cache = new Map<string, { at: number; data: string }>()
  private queue: Promise<unknown> = Promise.resolve()
  private blockedUntil = 0

  constructor(
    private fetchFn: Fetch = fetch as unknown as Fetch,
    private now: () => number = Date.now
  ) {}

  /** `fresh` skips a cached answer. */
  private get(url: string, accept: string, fresh = false): Promise<string> {
    const hit = this.cache.get(url)
    if (hit && !fresh && this.now() - hit.at < FRESH_MS) return Promise.resolve(hit.data)
    const run = this.queue.then(async () => {
      if (this.now() < this.blockedUntil) throw new Error('Lichess is rate limiting requests. Try again in a minute.')
      let res
      try {
        res = await this.fetchFn(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept } })
      } catch {
        throw new Error("Couldn't reach Lichess. Check your connection.")
      }
      if (res.status === 404) throw new Error('No Lichess player with that username.')
      if (res.status === 429) {
        this.blockedUntil = this.now() + BACKOFF_MS
        throw new Error('Lichess is rate limiting requests. Try again in a minute.')
      }
      if (!res.ok) throw new Error(`Lichess answered with an error (${res.status}).`)
      const data = await res.text()
      this.cache.set(url, { at: this.now(), data })
      return data
    })
    // keep the queue going after a failure
    this.queue = run.catch(() => undefined)
    return run
  }

  private user(username: string): string {
    const u = username.trim().toLowerCase()
    if (!validUsername(u)) throw new Error('That is not a valid Lichess username.')
    return u
  }

  private async profile(u: string): Promise<unknown> {
    let data: { disabled?: boolean } & Record<string, unknown>
    try {
      data = JSON.parse(await this.get(`${SITE}/api/user/${u}`, 'application/json'))
    } catch (e) {
      if (e instanceof SyntaxError) throw new Error('Lichess sent a profile Rooky could not read.')
      throw e
    }
    if (data?.disabled) throw new Error('That Lichess account is closed.')
    return data
  }

  async overview(username: string): Promise<LichessOverview> {
    return parseUser(await this.profile(this.user(username)))
  }

  /**
   * Standard games created in [since, until], newest first. Lichess sends at
   * most `max` games of any kind; `sent` is how many it sent before variants
   * and unfinished games were dropped.
   */
  private async games(u: string, q: { since: number; until?: number; max: number }, fresh = false): Promise<{ games: LichessGame[]; sent: number }> {
    const params = new URLSearchParams({ since: String(q.since), max: String(q.max), moves: 'true' })
    if (q.until !== undefined) params.set('until', String(q.until))
    const text = await this.get(`${SITE}/api/games/user/${u}?${params}`, 'application/x-ndjson', fresh)
    return { games: parseGames(text, u), sent: text.split('\n').filter((l) => l.trim()).length }
  }

  /**
   * Games from the start of the month `months - 1` months ago (UTC) until now,
   * newest first, plus rating history. Busy accounts are cut off at
   * GAMES_PER_MONTH per month; the period then starts at the oldest game fetched.
   */
  async history(username: string, months = 6): Promise<LichessHistory> {
    const u = this.user(username)
    const m = Math.max(1, months)
    const d = new Date(this.now())
    const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (m - 1), 1)
    const max = Math.min(MAX_GAMES, GAMES_PER_MONTH * m)
    const profile = (await this.profile(u)) as { createdAt?: number }
    const { games, sent } = await this.games(u, { since: monthStart, max })
    const cut = sent >= max
    const oldest = games[games.length - 1]
    const since = cut && oldest ? (oldest.startTime ?? oldest.endTime) : monthStart
    return {
      games,
      series: ratingSeries(games),
      since,
      hasOlder: cut || (typeof profile.createdAt === 'number' && profile.createdAt < monthStart)
    }
  }

  /** Games that could be a game recorded between `startedAt` and `endedAt`. */
  async around(username: string, startedAt: number, endedAt: number, fresh = false): Promise<LichessGame[]> {
    const q = { since: startedAt - LOOKBACK_MS, until: endedAt + MATCH_AFTER_MS, max: 30 }
    return (await this.games(this.user(username), q, fresh)).games
  }
}

/** Lets PlayerLookup check the linked Lichess account for finished live games. */
export function lichessLookup(client: LichessClient, username: () => string): LookupSource {
  return {
    username,
    candidates: (user, startedAt, endedAt, fresh) => client.around(user, startedAt, endedAt, fresh)
  }
}
