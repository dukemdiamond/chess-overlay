import {
  parseArchive,
  parseProfile,
  ratingSeries,
  validUsername,
  type ChessComGame,
  type ChessComHistory,
  type ChessComOverview
} from '../shared/chesscom'

const BASE = 'https://api.chess.com/pub/player'
/** chess.com asks API clients to identify themselves. No personal details go in here. */
export const USER_AGENT = 'chess-overlay (github.com/dukemdiamond/chess-overlay)'
const FRESH_MS = 5 * 60_000

type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/**
 * Reads a player's public profile, ratings and games from chess.com.
 * Requests go one at a time, as the API asks; answers are cached, and past months forever.
 */
export class ChessComClient {
  private cache = new Map<string, { at: number; data: unknown; final: boolean }>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private fetchFn: Fetch = fetch as unknown as Fetch) {}

  private get(url: string, final = false): Promise<unknown> {
    const hit = this.cache.get(url)
    if (hit && (hit.final || Date.now() - hit.at < FRESH_MS)) return Promise.resolve(hit.data)
    const run = this.queue.then(async () => {
      let res
      try {
        res = await this.fetchFn(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } })
      } catch {
        throw new Error("Couldn't reach chess.com. Check your connection.")
      }
      if (res.status === 404) throw new Error('No chess.com player with that username.')
      if (res.status === 429) throw new Error('chess.com is rate limiting requests. Try again in a minute.')
      if (!res.ok) throw new Error(`chess.com answered with an error (${res.status}).`)
      const data = await res.json()
      this.cache.set(url, { at: Date.now(), data, final })
      return data
    })
    // keep the queue going after a failure
    this.queue = run.catch(() => undefined)
    return run
  }

  private user(username: string): string {
    const u = username.trim().toLowerCase()
    if (!validUsername(u)) throw new Error('That is not a valid chess.com username.')
    return u
  }

  async overview(username: string): Promise<ChessComOverview> {
    const u = this.user(username)
    const profile = await this.get(`${BASE}/${u}`)
    const stats = await this.get(`${BASE}/${u}/stats`)
    return parseProfile(profile, stats)
  }

  /** Games from the last `months` monthly archives, newest first, plus rating history. */
  async history(username: string, months = 6): Promise<ChessComHistory> {
    const u = this.user(username)
    const index = (await this.get(`${BASE}/${u}/games/archives`)) as { archives?: string[] }
    const urls = (index.archives ?? []).slice(-Math.max(1, months))
    const now = new Date()
    const thisMonth = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`
    const games: ChessComGame[] = []
    for (const url of urls) {
      // finished months never change
      const archive = await this.get(url, !url.endsWith(thisMonth))
      games.push(...parseArchive(archive, u))
    }
    games.sort((a, b) => b.endTime - a.endTime)
    const first = urls[0] ? /(\d{4})\/(\d{2})$/.exec(urls[0]) : null
    return {
      games,
      series: ratingSeries(games),
      since: first ? Date.UTC(Number(first[1]), Number(first[2]) - 1, 1) : null
    }
  }
}
