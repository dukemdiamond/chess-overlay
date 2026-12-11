import { Chess } from 'chess.js'
import { parsePgn, buildPgn } from '../shared/pgn'
import { accuracies, reviewGame } from '../shared/review'
import { openingOfGame } from '../shared/openings'
import { moveKey, type Repo } from './db/repo'
import { terminationFromHeader, terminationFromPosition } from '../shared/gameInfo'
import type { EngineManager } from './engine/manager'
import type { GameResult, GameSummary, ReviewProgress } from '../shared/types'

/** Game pages on chess.com and Lichess, the links a game keeps. */
const GAME_URL = /^https:\/\/((www\.)?chess\.com\/game\/|lichess\.org\/[A-Za-z0-9]{8}(\/|$))/

interface ReviewJob {
  gameId: number
  initialFen: string
  ucis: string[]
  depth: number
  /**
   * A second, deeper pass over a live game that already has grades. It shows no
   * progress, writes nothing until it is done, then swaps all moves in at once,
   * so the game reads as one review. Other reviews go ahead of it.
   */
  silent: boolean
}

/** Thrown inside a silent review to make room for one the user is waiting on. */
class Preempted extends Error {}

/** Start time of a PGN game: UTCDate and UTCTime (chess.com adds them), else Date read as a local day. */
function pgnStart(headers: Record<string, string>): number {
  const day = (v: string | undefined) => (v && /^\d{4}\.\d{2}\.\d{2}$/.test(v) ? v.split('.').map(Number) : null)
  const utc = day(headers['UTCDate'])
  const time = /^(\d{2}):(\d{2}):(\d{2})$/.exec(headers['UTCTime'] ?? '')
  if (utc && time) return Date.UTC(utc[0], utc[1] - 1, utc[2], Number(time[1]), Number(time[2]), Number(time[3]))
  const d = day(headers['Date'])
  return d ? new Date(d[0], d[1] - 1, d[2]).getTime() : NaN
}

/**
 * Imports, reviews and exports games. Reviews run one at a time at background
 * priority, and a game is never in the queue twice.
 */
export class GameService {
  private jobs: ReviewJob[] = []
  private running = false
  private stopped = false
  private current: { job: ReviewJob; done: number; startedAt: number } | null = null
  /** Set when a review the user waits on is queued while a silent one runs. */
  private preempt = false
  /** Measured ms per reviewed move at each depth, for estimates before a review starts. */
  private msPerMove = new Map<number, number>()
  private progressListener: (p: ReviewProgress[]) => void = () => undefined

  constructor(
    private repo: Repo,
    private engine: EngineManager,
    private notify: () => void,
    private reviewDepth: () => number
  ) {}

  /**
   * Imports every game in a PGN and queues it for review. With `player`, the side
   * that name played becomes the player's side. A game already saved (the same
   * `externalId`, or the same moves at about the same time) is returned instead
   * of added again.
   */
  importPgn(
    text: string,
    opts: {
      source?: Exclude<GameSummary['source'], 'screen'>
      player?: string
      externalId?: string
      startedAt?: number
      /** The site's time class, when the game comes from a linked account. */
      timeClass?: string
      /** How the game ended, in the site's words ("resignation"), when it says. */
      how?: string
    } = {}
  ): number[] {
    if (opts.externalId) {
      const existing = this.repo.gamesByExternalId([opts.externalId]).get(opts.externalId)
      if (existing !== undefined) return [existing]
    }
    const parsed = parsePgn(text)
    if (!parsed.length) throw new Error('No games found in the text.')
    const ids: number[] = []
    const me = opts.player?.toLowerCase()
    parsed.forEach((g, i) => {
      const started = opts.startedAt ?? pgnStart(g.headers) + i
      const startedAt = Number.isFinite(started) ? started : Date.now() - i
      const key = moveKey(g.ucis)
      // the site's id, time class and ending describe one game, not a pasted batch
      const single = parsed.length === 1
      const externalId = single ? (opts.externalId ?? null) : null
      const same = this.repo.findSameGame(g.initialFen, key, startedAt)
      const sameGame = same === null ? null : this.repo.getGame(same)
      // two different site ids are two games, however alike
      if (sameGame && !(externalId && sameGame.externalId && sameGame.externalId !== externalId)) {
        if (externalId && !sameGame.externalId) this.repo.updateGame(sameGame.id, { externalId })
        // an import cut off before its review finished (the app quit) gets reviewed now
        if (sameGame.source !== 'screen' && sameGame.analysisDepth === 0 && !this.isQueued(sameGame.id)) {
          this.enqueue({ gameId: sameGame.id, initialFen: g.initialFen, ucis: g.ucis, depth: this.reviewDepth(), silent: false })
        }
        ids.push(sameGame.id)
        return
      }
      const white = g.headers['White'] && g.headers['White'] !== '?' ? g.headers['White'] : null
      const black = g.headers['Black'] && g.headers['Black'] !== '?' ? g.headers['Black'] : null
      const elo = (v: string | undefined): number | null => (v && /^\d{1,4}$/.test(v) && Number(v) > 0 ? Number(v) : null)
      const link = g.headers['Link'] ?? g.headers['Site']
      const control = g.headers['TimeControl']
      const id = this.repo.createGame({
        startedAt,
        source: opts.source ?? 'pgn-import',
        playerColor: me && black?.toLowerCase() === me ? 'b' : 'w',
        initialFen: g.initialFen,
        white,
        black,
        whiteElo: elo(g.headers['WhiteElo']),
        blackElo: elo(g.headers['BlackElo']),
        // only chess.com and Lichess game pages: the Analyzer opens this link with window:openUrl
        url: link && GAME_URL.test(link) ? link : null,
        externalId,
        moveKey: key,
        timeControl: control && control !== '?' ? control : null,
        timeClass: single ? (opts.timeClass ?? null) : null,
        termination:
          (single ? opts.how : undefined) ||
          terminationFromHeader(g.headers['Termination']) ||
          terminationFromPosition(g.finalFen, g.result),
        finalFen: g.finalFen
      })
      this.repo.updateGame(id, { result: g.result, endedAt: Date.now() })
      ids.push(id)
      this.enqueue({ gameId: id, initialFen: g.initialFen, ucis: g.ucis, depth: this.reviewDepth(), silent: false })
    })
    this.notify()
    return ids
  }

  /**
   * Re-reviews a finished live game at full depth. The live grades stay on
   * screen until the deeper ones replace them all at once; no progress shows.
   */
  refine(gameId: number): void {
    const g = this.repo.getGame(gameId)
    if (!g || !g.moves.length) return
    this.enqueue({ gameId, initialFen: g.initialFen, ucis: g.moves.map((m) => m.uci), depth: this.reviewDepth(), silent: true })
  }

  /** True while the game is being reviewed or waits for review. */
  isQueued(gameId: number): boolean {
    return this.current?.job.gameId === gameId || this.jobs.some((j) => j.gameId === gameId)
  }

  /** Recomputes accuracy, opening and PGN from stored moves. */
  finalize(gameId: number, analysisDepth?: number): void {
    const g = this.repo.getGame(gameId)
    if (!g) return
    const acc = accuracies(g.moves)
    const opening = openingOfGame(g.moves.map((m) => m.fenAfter))
    const last = g.moves[g.moves.length - 1]
    this.repo.updateGame(gameId, {
      // a live game ends on the board; mate and stalemate show there
      termination: g.termination ?? (last ? terminationFromPosition(last.fenAfter, g.result) : null),
      accuracyWhite: acc.w,
      accuracyBlack: acc.b,
      openingEco: opening?.eco ?? null,
      openingName: opening?.name ?? null,
      analysisDepth,
      moveKey: moveKey(g.moves.map((m) => m.uci))
    })
    const updated = this.repo.getGame(gameId)!
    this.repo.updateGame(gameId, { pgn: buildPgn(updated, false) })
  }

  setResult(gameId: number, result: GameResult): void {
    this.repo.updateGame(gameId, { result })
    this.finalize(gameId)
    this.notify()
  }

  exportPgn(gameId: number): string {
    const g = this.repo.getGame(gameId)
    if (!g) throw new Error('Game not found')
    return buildPgn(g, true)
  }

  onProgress(listener: (p: ReviewProgress[]) => void): void {
    this.progressListener = listener
  }

  /**
   * The game under review and the games waiting, with time estimates. Silent
   * passes are left out: they give way as soon as another review is queued.
   */
  progress(): ReviewProgress[] {
    const out: ReviewProgress[] = []
    let eta = 0
    if (this.current && !this.current.job.silent) {
      const { job, done, startedAt } = this.current
      const per = this.estimate(job.depth, done, Date.now() - startedAt)
      eta = Math.max(0, job.ucis.length - done) * per
      out.push({ gameId: job.gameId, done, total: job.ucis.length, etaMs: eta, ahead: 0 })
    }
    for (const job of this.jobs) {
      if (job.silent) continue
      eta += job.ucis.length * this.estimate(job.depth, 0, 0)
      out.push({ gameId: job.gameId, done: 0, total: job.ucis.length, etaMs: eta, ahead: out.length })
    }
    return out
  }

  /**
   * Ms per move: the pace of the review so far once a few moves are in, the
   * pace of earlier reviews at this depth before that.
   */
  private estimate(depth: number, done: number, elapsed: number): number {
    const known = this.msPerMove.get(depth) ?? 40 * depth
    if (done < 3) return known
    const pace = elapsed / done
    return done < 10 ? (pace + known) / 2 : pace
  }

  private emitProgress(): void {
    this.progressListener(this.progress())
  }

  /** Stops after the current engine call; used on quit. */
  stop(): void {
    this.stopped = true
    this.jobs = []
  }

  /**
   * Queues a review unless the game already has one running or waiting. Reviews
   * the user is waiting on go ahead of silent passes, and stop a silent pass
   * that is running; it starts over later.
   */
  private enqueue(job: ReviewJob): void {
    if (this.stopped || this.isQueued(job.gameId)) return
    if (job.silent) this.jobs.push(job)
    else {
      const firstSilent = this.jobs.findIndex((j) => j.silent)
      this.jobs.splice(firstSilent < 0 ? this.jobs.length : firstSilent, 0, job)
      if (this.current?.job.silent) this.preempt = true
    }
    this.emitProgress()
    void this.run()
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.jobs.length) {
        const job = this.jobs.shift()!
        if (!this.repo.getGame(job.gameId)) continue
        this.current = { job, done: 0, startedAt: Date.now() }
        this.preempt = false
        this.emitProgress()
        try {
          new Chess(job.initialFen)
          const moves = await reviewGame(
            job.initialFen,
            job.ucis,
            (fen) => this.engine.analyse(fen, { depth: job.depth, multipv: 3, priority: 'background' }),
            (move) => {
              if (this.stopped || !this.repo.getGame(job.gameId)) throw new Error('deleted')
              if (this.current) this.current.done++
              if (job.silent) {
                if (this.preempt) throw new Preempted()
                return
              }
              this.repo.putMove(job.gameId, move)
              this.notify()
              this.emitProgress()
            }
          )
          // a silent pass only lands on the moves it was started from
          const stored = this.repo.getGame(job.gameId)
          if (job.silent && (!stored || stored.moves.map((m) => m.uci).join(' ') !== job.ucis.join(' '))) {
            this.current = null
            continue
          }
          if (moves.length && this.current) {
            const pace = (Date.now() - this.current.startedAt) / moves.length
            const old = this.msPerMove.get(job.depth)
            this.msPerMove.set(job.depth, old === undefined ? pace : old * 0.5 + pace * 0.5)
          }
          this.repo.replaceMoves(job.gameId, moves)
          this.finalize(job.gameId, job.depth)
          this.notify()
        } catch (e) {
          if (this.stopped) return
          if (e instanceof Preempted) this.jobs.push(job)
          else if ((e as Error).message !== 'deleted') console.error('review failed', e)
        }
        this.current = null
      }
    } finally {
      this.running = false
      this.current = null
      this.emitProgress()
    }
  }
}
