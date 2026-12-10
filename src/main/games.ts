import { Chess } from 'chess.js'
import { parsePgn, buildPgn } from '../shared/pgn'
import { accuracies, reviewGame } from '../shared/review'
import { openingOfGame } from '../shared/openings'
import type { Repo } from './db/repo'
import type { EngineManager } from './engine/manager'
import type { GameResult } from '../shared/types'

interface ReviewJob {
  gameId: number
  initialFen: string
  ucis: string[]
  depth: number
}

/** Imports, reviews and exports games. Reviews run one at a time at background priority. */
export class GameService {
  private jobs: ReviewJob[] = []
  private running = false
  private stopped = false

  constructor(
    private repo: Repo,
    private engine: EngineManager,
    private notify: () => void,
    private reviewDepth: () => number
  ) {}

  /**
   * Imports every game in a PGN and queues it for review. With `player`, the side
   * that name played becomes the player's side; with `externalId`, a game already
   * imported is returned instead of added again.
   */
  importPgn(
    text: string,
    opts: { source?: 'pgn-import' | 'chesscom'; player?: string; externalId?: string; startedAt?: number } = {}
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
      const date = g.headers['Date']?.replace(/\./g, '-')
      const started = opts.startedAt ?? (date && !date.includes('?') ? Date.parse(date) + i : NaN)
      const white = g.headers['White'] && g.headers['White'] !== '?' ? g.headers['White'] : null
      const black = g.headers['Black'] && g.headers['Black'] !== '?' ? g.headers['Black'] : null
      const id = this.repo.createGame({
        startedAt: Number.isFinite(started) ? started : Date.now() - i,
        source: opts.source ?? 'pgn-import',
        playerColor: me && black?.toLowerCase() === me ? 'b' : 'w',
        initialFen: g.initialFen,
        white,
        black,
        externalId: parsed.length === 1 ? (opts.externalId ?? null) : null
      })
      this.repo.updateGame(id, { result: g.result, endedAt: Date.now() })
      ids.push(id)
      this.enqueue({ gameId: id, initialFen: g.initialFen, ucis: g.ucis, depth: this.reviewDepth() })
    })
    this.notify()
    return ids
  }

  /** Re-reviews a finished game at full depth and replaces its moves. */
  refine(gameId: number): void {
    const g = this.repo.getGame(gameId)
    if (!g || !g.moves.length) return
    this.enqueue({ gameId, initialFen: g.initialFen, ucis: g.moves.map((m) => m.uci), depth: this.reviewDepth() })
  }

  /** Recomputes accuracy, opening and PGN from stored moves. */
  finalize(gameId: number, analysisDepth?: number): void {
    const g = this.repo.getGame(gameId)
    if (!g) return
    const acc = accuracies(g.moves)
    const opening = openingOfGame(g.moves.map((m) => m.fenAfter))
    this.repo.updateGame(gameId, {
      accuracyWhite: acc.w,
      accuracyBlack: acc.b,
      openingEco: opening?.eco ?? null,
      openingName: opening?.name ?? null,
      analysisDepth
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

  /** Stops after the current engine call; used on quit. */
  stop(): void {
    this.stopped = true
    this.jobs = []
  }

  private enqueue(job: ReviewJob): void {
    if (this.stopped) return
    this.jobs = this.jobs.filter((j) => j.gameId !== job.gameId)
    this.jobs.push(job)
    void this.run()
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.jobs.length) {
        const job = this.jobs.shift()!
        if (!this.repo.getGame(job.gameId)) continue
        try {
          new Chess(job.initialFen)
          const moves = await reviewGame(
            job.initialFen,
            job.ucis,
            (fen) => this.engine.analyse(fen, { depth: job.depth, multipv: 3, priority: 'background' }),
            (move) => {
              if (this.stopped || !this.repo.getGame(job.gameId)) throw new Error('deleted')
              this.repo.putMove(job.gameId, move)
              this.notify()
            }
          )
          this.repo.replaceMoves(job.gameId, moves)
          this.finalize(job.gameId, job.depth)
          this.notify()
        } catch (e) {
          if (this.stopped) return
          if ((e as Error).message !== 'deleted') console.error('review failed', e)
        }
      }
    } finally {
      this.running = false
    }
  }
}
