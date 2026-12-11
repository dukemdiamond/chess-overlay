import {
  looseMatch,
  MATCH_AFTER_MS,
  MATCH_BEFORE_MS,
  matchRecordedGame,
  parseArchive,
  parseProfile,
  ratingSeries,
  resultOf,
  validUsername,
  type ChessComGame,
  type ChessComHistory,
  type ChessComOverview
} from '../shared/chesscom'
import { buildPgn } from '../shared/pgn'
import type { AccountGame } from '../shared/account'
import type { GameResult } from '../shared/types'
import type { Repo } from './db/repo'

const BASE = 'https://api.chess.com/pub/player'
/** chess.com and Lichess ask API clients to identify themselves. No personal details go in here. */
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

  /** `fresh` skips a cached answer that may be out of date. */
  private get(url: string, final = false, fresh = false): Promise<unknown> {
    const hit = this.cache.get(url)
    if (hit && (hit.final || (!fresh && Date.now() - hit.at < FRESH_MS))) return Promise.resolve(hit.data)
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

  /**
   * Games from the monthly archive holding `at` (UTC). With `fresh`, the
   * current month is fetched again even if a recent copy is cached.
   */
  async month(username: string, at: number, fresh = false): Promise<ChessComGame[]> {
    const u = this.user(username)
    const d = new Date(at)
    const ym = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    // a month is final a day after it ends, once late games have had time to show up
    const final = Date.now() > Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 2)
    return parseArchive(await this.get(`${BASE}/${u}/games/${ym}`, final, fresh && !final), u)
  }

  /** Games from the last `months` monthly archives, newest first, plus rating history. */
  async history(username: string, months = 6): Promise<ChessComHistory> {
    const u = this.user(username)
    const index = (await this.get(`${BASE}/${u}/games/archives`)) as { archives?: string[] }
    const all = index.archives ?? []
    const urls = all.slice(-Math.max(1, months))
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
      since: first ? Date.UTC(Number(first[1]), Number(first[2]) - 1, 1) : null,
      hasOlder: all.length > urls.length
    }
  }
}

/** Waits between lookups after a live game ends: chess.com can take a little while to list it. */
export const LOOKUP_BACKOFF_MS = [5_000, 10_000, 20_000, 40_000]

/** How far back the startup check tries live games that never linked. */
const RETRY_UNLINKED_MS = 30 * 24 * 60 * 60_000

/** A site PlayerLookup checks for finished live games: chess.com, Lichess. */
export interface LookupSource {
  /** The linked username, or empty when none is linked. */
  username: () => string
  /** The account's games that could be one recorded between `startedAt` and `endedAt`. */
  candidates: (username: string, startedAt: number, endedAt: number, fresh: boolean) => Promise<AccountGame[]>
}

/** chess.com candidates: the monthly archive the game ended in, and the one it started in if different. */
function chessComLookup(client: ChessComClient, username: () => string): LookupSource {
  return {
    username,
    async candidates(user, startedAt, end, fresh) {
      const games = await client.month(user, end, fresh)
      // a game that started late on the last day of a month can end in the next one
      if (new Date(startedAt).getUTCMonth() === new Date(end).getUTCMonth()) return games
      return [...games, ...(await client.month(user, startedAt, fresh))]
    }
  }
}

/**
 * Finds live games in the linked accounts (chess.com, then Lichess once added
 * with `addSource`) and copies the players' names, ratings and the game link onto them.
 */
export class PlayerLookup {
  private busy = new Set<number>()
  private sources: LookupSource[]

  constructor(
    client: ChessComClient,
    private repo: Repo,
    username: () => string,
    private notify: () => void,
    private wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
  ) {
    this.sources = [chessComLookup(client, username)]
  }

  /** Imports a site's game into the library and returns its id; set once the importer exists. */
  private importer: ((game: AccountGame, username: string) => number | null) | null = null

  setImporter(fn: (game: AccountGame, username: string) => number | null): this {
    this.importer = fn
    return this
  }

  /** Another site to check after the ones already added. */
  addSource(source: LookupSource): this {
    this.sources.push(source)
    return this
  }

  private linked(): boolean {
    return this.sources.some((s) => s.username())
  }

  /** Right after a live game ends. Tries again with backoff while the archive catches up. */
  async afterGame(gameId: number, backoff: number[] = LOOKUP_BACKOFF_MS): Promise<boolean> {
    if (!this.linked() || this.busy.has(gameId)) return false
    // already found while the game was open
    if (this.repo.getGame(gameId)?.externalId) return true
    this.busy.add(gameId)
    try {
      for (let i = 0; ; i++) {
        const r = await this.attempt(gameId, true)
        if (r === 'found' || r === 'gone' || i >= backoff.length) return r === 'found'
        await this.wait(backoff[i])
      }
    } finally {
      this.busy.delete(gameId)
    }
  }

  /**
   * For a live game still open: whether a linked site already lists it as over,
   * which is how resignations, timeouts and agreed draws are seen (the board
   * alone can't show them). Links the game and returns its result, or null.
   */
  async endedOnSite(gameId: number, rec: { initialFen: string; ucis: string[]; startedAt: number }): Promise<GameResult | null> {
    if (!this.linked() || this.busy.has(gameId) || !rec.ucis.length) return null
    this.busy.add(gameId)
    try {
      for (const source of this.sources.filter((s) => s.username())) {
        const now = Date.now()
        let candidates: AccountGame[]
        try {
          candidates = await source.candidates(source.username(), rec.startedAt, now, true)
        } catch {
          continue
        }
        const match = matchRecordedGame({ ...rec, endedAt: now }, candidates)
        if (!match) continue
        this.repo.updateGame(gameId, { playersCheckedAt: Date.now() })
        this.link(gameId, match)
        this.notify()
        return resultOf(match)
      }
      return null
    } finally {
      this.busy.delete(gameId)
    }
  }

  /** For a live game opened in the Analyzer: one lookup, only if it never had one. */
  async ifNeeded(gameId: number): Promise<boolean> {
    if (!this.linked() || this.busy.has(gameId)) return false
    const g = this.repo.getGame(gameId)
    if (!g || g.source !== 'screen' || g.endedAt === null) return false
    // linked before the time control was kept: look it up once more to fill it in
    const noTimeControl = Boolean(g.externalId && !g.timeClass)
    if (!noTimeControl && (this.repo.playersCheckedAt(gameId) !== null || (g.white && g.black))) return false
    this.busy.add(gameId)
    try {
      return (await this.attempt(gameId, false)) === 'found'
    } finally {
      this.busy.delete(gameId)
    }
  }

  /**
   * Checks each linked site in turn. 'none' means every linked site was read and
   * had no such game; 'error' means one could not be read and none had it.
   */
  private async attempt(gameId: number, fresh: boolean): Promise<'found' | 'none' | 'error' | 'gone'> {
    const g = this.repo.getGame(gameId)
    if (!g || g.source !== 'screen' || !g.moves.length) return 'gone'
    const linked = this.sources.filter((s) => s.username())
    if (!linked.length) return 'gone'
    const end = g.endedAt ?? g.startedAt
    const rec = { initialFen: g.initialFen, ucis: g.moves.map((m) => m.uci), startedAt: g.startedAt, endedAt: g.endedAt }
    let failed = false
    for (const source of linked) {
      let candidates: AccountGame[]
      try {
        candidates = await source.candidates(source.username(), g.startedAt, end, fresh)
      } catch {
        failed = true
        continue
      }
      const match = matchRecordedGame(rec, candidates)
      if (match) {
        this.repo.updateGame(gameId, { playersCheckedAt: Date.now() })
        this.link(gameId, match)
        this.notify()
        return 'found'
      }
      // the screen reading slipped somewhere: take the site's game if it clearly is this one
      const loose = looseMatch(rec, candidates)
      if (loose && this.replaceWith(gameId, loose, source.username())) {
        this.notify()
        return 'found'
      }
    }
    if (failed) return 'error'
    this.repo.updateGame(gameId, { playersCheckedAt: Date.now() })
    return 'none'
  }

  /**
   * At startup: linked live games that never got a time control, and recent ones that never
   * linked (the screen reading may have slipped, which the loose match allows for), are
   * looked up once more.
   */
  async backfill(now = Date.now()): Promise<number> {
    let n = 0
    for (const id of this.repo.linkedWithoutTimeClass()) {
      if (await this.ifNeeded(id)) n++
    }
    if (!this.linked()) return n
    for (const id of this.repo.unlinkedLiveGames(now - RETRY_UNLINKED_MS, now)) {
      if (this.busy.has(id)) continue
      this.busy.add(id)
      try {
        if ((await this.attempt(id, false)) === 'found') n++
      } finally {
        this.busy.delete(id)
      }
    }
    return n
  }

  /** Imports the site's game and hides the recording behind it. */
  private replaceWith(gameId: number, match: AccountGame, username: string): boolean {
    if (!this.importer) return false
    const id = this.importer(match, username)
    if (id === null || id === gameId) return false
    this.repo.updateGame(gameId, { playersCheckedAt: Date.now(), duplicateOf: this.repo.canonicalId(id) })
    return true
  }

  /**
   * Links finished live games to the site games they were, from a list the
   * Chess.com or Lichess screen just fetched, so those games show as saved and
   * are not imported a second time. Returns how many were linked.
   */
  linkRecorded(candidates: AccountGame[]): number {
    const ends = candidates.map((c) => c.endTime).filter((t) => t > 0)
    if (!ends.length) return 0
    // a match ends within [started - MATCH_BEFORE, ended + MATCH_AFTER] of the recording
    const ids = this.repo.unlinkedLiveGames(Math.min(...ends) - MATCH_AFTER_MS, Math.max(...ends) + MATCH_BEFORE_MS)
    let n = 0
    for (const id of ids) {
      const g = this.repo.getGame(id)
      if (!g || !g.moves.length) continue
      const match = matchRecordedGame(
        { initialFen: g.initialFen, ucis: g.moves.map((m) => m.uci), startedAt: g.startedAt, endedAt: g.endedAt },
        candidates
      )
      if (!match) continue
      this.repo.updateGame(id, { playersCheckedAt: Date.now() })
      this.link(id, match)
      n++
    }
    if (n) this.notify()
    return n
  }

  /** Copies names, ratings, link and site id from the matching site game onto a live game. */
  private link(gameId: number, match: AccountGame): void {
    const g = this.repo.getGame(gameId)
    if (!g) return
    // the site's id lets the Chess.com or Lichess screen open this game instead of importing it again
    const taken = this.repo.gamesByExternalId([match.id]).get(match.id)
    const twin = taken !== undefined && taken !== gameId
    this.repo.updateGame(gameId, {
      white: match.white.username,
      black: match.black.username,
      whiteElo: match.white.rating || null,
      blackElo: match.black.rating || null,
      url: match.url || null,
      playerColor: match.color,
      // already imported from the site: this recording is a second copy, so it hides behind that one
      ...(twin ? { duplicateOf: this.repo.canonicalId(taken) } : { externalId: match.id }),
      ...(g.result === '*' ? { result: resultOf(match) } : {}),
      timeClass: match.timeClass,
      timeControl: /\[TimeControl "([^"?]+)"\]/.exec(match.pgn)?.[1] ?? undefined,
      termination: match.how || undefined
    })
    const updated = this.repo.getGame(gameId)
    if (updated) this.repo.updateGame(gameId, { pgn: buildPgn(updated, false) })
  }
}
