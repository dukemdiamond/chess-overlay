import { Chess } from 'chess.js'
import { GameTracker, type TrackerEvent } from '../shared/tracker'
import { frameRectToScreen } from '../shared/layout'
import { prevInfo, reviewMove, terminalResult } from '../shared/review'
import { START_FEN } from '../shared/board'
import type { CaptureReport } from '../shared/ipc'
import type { BoardLocation, Color, GameResult, GradedMove, LiveState, Rect, Score, WatchState } from '../shared/types'
import type { Repo } from './db/repo'
import type { AnalyseOptions, EngineManager } from './engine/manager'
import type { GameService } from './games'

/** A game being recorded. `fens`/`ucis` mirror the tracker until the game is finished. */
interface Run {
  id: number
  fens: string[]
  ucis: string[]
  moves: GradedMove[]
  finished: boolean
}

export interface LiveDeps {
  repo: Repo
  engine: EngineManager
  games: GameService
  movetime: () => number
  /** The active mode's Elo cap, or null. */
  eloCap: () => number | null
  /** The move Stockfish at `elo` would play from `fen`. */
  cappedMove: (fen: string, elo: number) => Promise<string | null>
  /** Display the capture runs on. */
  display: () => { id: number; bounds: Rect }
  emit: {
    state: (s: LiveState) => void
    move: (gameId: number, move: GradedMove) => void
    eval: (fen: string, score: Score, depth: number) => void
    board: (b: BoardLocation | null) => void
    gamesChanged: () => void
    /** A game ended in checkmate and its review is saved. */
    mate?: (gameId: number) => void
    /** A game with `plies` moves ended and was saved; the bar offers its review. */
    ended?: (gameId: number, plies: number) => void
  }
  /**
   * The result if a linked chess.com or Lichess account already lists this open
   * game as over: resignations, timeouts and agreed draws leave the board as it was.
   */
  endedOnSite?: (gameId: number, rec: { initialFen: string; ucis: string[]; startedAt: number }) => Promise<GameResult | null>
  /** When to ask, counted from the last move; QUIET_CHECKS_MS unless a test shortens it. */
  quietChecksMs?: number[]
  /** How long a reading must hold before it counts; STABLE_MS unless a test feeds readings instantly. */
  stableMs?: number
}

/** How long a reading must hold before the tracker acts on it (capture reads about every 100 ms). */
const STABLE_MS = 180
/** How long the board may be missing before the overlay hides. */
const BOARD_GRACE_MS = 4000
/** After the last move, when to ask the linked sites whether the game is over. */
export const QUIET_CHECKS_MS = [8_000, 20_000, 45_000, 90_000, 180_000, 300_000, 600_000]

/**
 * Turns capture reports into recorded, graded games. Grading searches ahead: the
 * position on the board is analysed as soon as it appears, so when a move is
 * played its "before" analysis is usually done already.
 */
export class LiveService {
  private tracker: GameTracker
  private run: Run | null = null
  /** The game that just ended, still shown until the next one starts. */
  private lastRun: Run | null = null
  /** Ended games not yet finished, with their result if known. */
  private unfinished = new Map<number, GameResult | undefined>()
  /** Games that ended in checkmate, until they are finished. */
  private mated = new Set<number>()
  /** Moves played but not graded yet. */
  private backlog = 0
  private chain: Promise<void> = Promise.resolve()
  private watch: WatchState = 'paused'
  private board: BoardLocation | null = null
  private boardSeenAt = 0
  private bottom: Color = 'w'
  private eval: Score | null = null
  private lastEvalAt = 0
  private quiet: ReturnType<typeof setTimeout> | null = null

  constructor(private deps: LiveDeps) {
    this.tracker = new GameTracker({ stableMs: deps.stableMs ?? STABLE_MS })
  }

  get watching(): boolean {
    return this.watch !== 'paused'
  }

  state(): LiveState {
    const shown = this.run ?? this.lastRun
    return {
      watch: this.watch,
      board: this.board,
      gameId: shown?.id ?? null,
      playerColor: this.bottom,
      fen: this.tracker.fen ?? shown?.fens.at(-1) ?? START_FEN,
      eval: this.eval,
      moves: shown?.moves ?? []
    }
  }

  setWatch(w: WatchState): void {
    if (w === this.watch) return
    this.watch = w
    if (w === 'paused' || w === 'needs-permission' || w === 'engine-missing') this.setBoard(null)
    this.push()
  }

  /** Stops watching and closes the current game. */
  pause(): void {
    this.endRun()
    this.lastRun = null
    this.tracker.reset()
    this.setWatch('paused')
  }

  /** Forget the board so the next frame searches again. */
  relocate(): void {
    this.setBoard(null)
    if (this.watching) this.setWatch('searching')
  }

  onReport(r: CaptureReport): void {
    if (!this.watching || this.watch === 'needs-permission' || this.watch === 'engine-missing') return
    const now = Date.now()
    if (!r.board) {
      if (this.board && now - this.boardSeenAt > BOARD_GRACE_MS) this.setBoard(null)
      if (!this.board) this.setWatch('searching')
      return
    }
    this.boardSeenAt = now
    const display = this.deps.display()
    const rect = frameRectToScreen(r.board, { width: r.frameWidth, height: r.frameHeight }, display.bounds)
    if (r.bottom) this.bottom = r.bottom
    const prev = this.board?.rect
    const moved =
      !prev || Math.abs(prev.x - rect.x) > 2 || Math.abs(prev.y - rect.y) > 2 || Math.abs(prev.width - rect.width) > 2
    if (moved || this.board?.bottom !== this.bottom) {
      this.setBoard({ rect, displayId: display.id, bottom: this.bottom })
    }

    if (!r.hasTemplates) {
      this.setWatch('waiting-for-start')
      return
    }
    this.setWatch('watching')
    // every reading goes to the tracker, however unsure: it weighs each square, so one
    // doubtful square can't hide a move, and a garbled frame fits no position and is ignored
    if (!r.placement) return
    for (const ev of this.tracker.push({ placement: r.placement, penalty: r.penalty })) this.handle(ev)
  }

  /** Closes the current game; used on quit. Resolves once pending grading is saved. */
  async close(timeoutMs = 2500): Promise<void> {
    this.endRun()
    await Promise.race([this.chain, new Promise((r) => setTimeout(r, timeoutMs))])
    // Grading still queued is dropped; finish games with the moves saved so far.
    this.mated.clear()
    for (const id of [...this.unfinished.keys()]) this.finish(id, false)
  }

  private setBoard(b: BoardLocation | null): void {
    this.board = b
    this.deps.emit.board(b)
    this.push()
  }

  private push(): void {
    this.deps.emit.state(this.state())
  }

  private handle(ev: TrackerEvent): void {
    switch (ev.type) {
      case 'new-game':
        this.startRun(ev.fen, ev.gap)
        break
      case 'move':
        this.onMove(ev)
        break
      case 'takeback':
        this.onTakeback(ev.toPly)
        break
      case 'lost':
        this.endRun()
        this.push()
        break
    }
  }

  private startRun(fen: string, gap: boolean): void {
    this.endRun()
    const id = this.deps.repo.createGame({
      startedAt: Date.now(),
      source: 'screen',
      playerColor: this.bottom,
      initialFen: fen
    })
    if (gap) this.deps.repo.updateGame(id, { hasGaps: true })
    this.run = { id, fens: [fen], ucis: [], moves: [], finished: false }
    this.lastRun = null
    this.eval = null
    this.analyseCurrent(fen)
    this.deps.emit.gamesChanged()
    this.push()
  }

  private endRun(result?: GameResult): void {
    const run = this.run
    if (!run || run.finished) return
    this.stopQuiet()
    run.finished = true
    this.run = null
    this.lastRun = run
    this.unfinished.set(run.id, result)
    // finish after the moves still being graded are saved
    const plies = run.ucis.length
    this.chain = this.chain.then(() => {
      if (this.finish(run.id, true)) this.deps.emit.ended?.(run.id, plies)
    })
  }

  /** Marks a game ended and fills in accuracy, opening and PGN. Runs once per game. False if nothing was saved. */
  private finish(id: number, refine: boolean): boolean {
    if (!this.unfinished.has(id)) return false
    const result = this.unfinished.get(id)
    this.unfinished.delete(id)
    const { repo, games } = this.deps
    if (repo.deleteEmptyGame(id)) {
      this.mated.delete(id)
      if (this.lastRun?.id === id) this.lastRun = null
      this.deps.emit.gamesChanged()
      this.push()
      return false
    }
    repo.updateGame(id, { endedAt: Date.now(), ...(result ? { result } : {}) })
    games.finalize(id, 0)
    if (refine) games.refine(id)
    this.deps.emit.gamesChanged()
    if (this.mated.delete(id)) this.deps.emit.mate?.(id)
    return true
  }

  private onMove(ev: Extract<TrackerEvent, { type: 'move' }>): void {
    const run = this.run
    if (!run) return
    run.fens.length = ev.ply + 1
    run.ucis.length = ev.ply
    run.fens.push(ev.fenAfter)
    run.ucis.push(ev.uci)
    const terminal = terminalResult(new Chess(ev.fenAfter))
    if (!terminal) this.analyseCurrent(ev.fenAfter)
    this.push()
    this.backlog++
    this.chain = this.chain.then(() =>
      this.grade(run, ev)
        .catch((e) => console.error('live grading failed', e))
        .finally(() => this.backlog--)
    )
    if (terminal) {
      if (new Chess(ev.fenAfter).isCheckmate()) this.mated.add(run.id)
      this.endRun(terminal)
    } else {
      this.listenQuiet(run, 0)
    }
  }

  /** Asks the linked sites whether the game ended without a move, once the board has been still a while. */
  private listenQuiet(run: Run, step: number): void {
    this.stopQuiet()
    const ask = this.deps.endedOnSite
    const checks = this.deps.quietChecksMs ?? QUIET_CHECKS_MS
    if (!ask || step >= checks.length) return
    const plies = run.ucis.length
    const delay = checks[step] - (step ? checks[step - 1] : 0)
    this.quiet = setTimeout(() => {
      this.quiet = null
      const still = () => this.run === run && run.ucis.length === plies
      if (!still()) return
      const rec = { initialFen: run.fens[0], ucis: [...run.ucis], startedAt: this.deps.repo.getGame(run.id)?.startedAt ?? 0 }
      ask(run.id, rec)
        .then((result) => {
          if (!still()) return
          if (result) this.endRun(result)
          else this.listenQuiet(run, step + 1)
        })
        .catch(() => still() && this.listenQuiet(run, step + 1))
    }, delay)
  }

  private stopQuiet(): void {
    if (this.quiet) clearTimeout(this.quiet)
    this.quiet = null
  }

  private onTakeback(toPly: number): void {
    const run = this.run
    if (!run) return
    run.fens.length = toPly + 1
    run.ucis.length = toPly
    run.moves.length = Math.min(run.moves.length, toPly)
    this.deps.repo.truncateMoves(run.id, toPly)
    this.listenQuiet(run, 0)
    this.analyseCurrent(run.fens[toPly])
    this.deps.emit.gamesChanged()
    this.push()
  }

  private opts(onInfo?: AnalyseOptions['onInfo']): AnalyseOptions {
    // When moves come faster than the engine searches, search shorter to catch up.
    const movetime = this.backlog > 1 ? Math.min(this.deps.movetime(), 200) : this.deps.movetime()
    return { movetime, multipv: 3, priority: 'live', onInfo }
  }

  /** Starts the search-ahead for the position now on the board and streams its eval. */
  private analyseCurrent(fen: string): void {
    const onInfo: AnalyseOptions['onInfo'] = (a) => {
      if (fen !== this.tracker.fen || !a.lines[0]) return
      const now = Date.now()
      if (now - this.lastEvalAt < 200) return
      this.lastEvalAt = now
      this.eval = a.lines[0].score
      this.deps.emit.eval(fen, a.lines[0].score, a.depth)
    }
    this.deps.engine
      .analyse(fen, this.opts(onInfo))
      .then((a) => {
        if (fen !== this.tracker.fen || !a.lines[0]) return
        this.eval = a.lines[0].score
        this.deps.emit.eval(fen, a.lines[0].score, a.depth)
      })
      .catch(() => undefined)
  }

  /** True while `ev` is still part of the run (not taken back). */
  private current(run: Run, ev: { ply: number; uci: string; fenBefore: string }): boolean {
    return run.ucis[ev.ply] === ev.uci && run.fens[ev.ply] === ev.fenBefore
  }

  private async grade(run: Run, ev: Extract<TrackerEvent, { type: 'move' }>): Promise<void> {
    if (!this.current(run, ev)) return
    const { engine, repo } = this.deps
    const before = await engine.analyse(ev.fenBefore, this.opts())
    if (!this.current(run, ev)) return
    const terminal = terminalResult(new Chess(ev.fenAfter))
    // The played move's own line is good enough when it is one of the top lines.
    const known = before.lines.some((l) => l.pv[0] === ev.uci)
    const after = terminal || known ? null : await engine.analyse(ev.fenAfter, this.opts())
    if (!this.current(run, ev)) return
    const prev = run.moves[ev.ply - 1]
    const move = reviewMove({
      ply: ev.ply,
      fenBefore: ev.fenBefore,
      uci: ev.uci,
      before,
      after,
      prev: prev ? prevInfo(prev) : undefined
    })
    if (!repo.getGame(run.id)) return
    run.moves[ev.ply] = move
    repo.putMove(run.id, move)
    this.deps.emit.move(run.id, move)
    if (run === this.run || run === this.lastRun) this.push()
    this.deps.emit.gamesChanged()
    void this.suggestCapped(run, ev, move)
  }

  /** Under an Elo cap, finds the move a player at that rating would play, when the played one wasn't the best. */
  private async suggestCapped(run: Run, ev: Extract<TrackerEvent, { type: 'move' }>, move: GradedMove): Promise<void> {
    const elo = this.deps.eloCap()
    if (!elo || ['book', 'best', 'brilliant', 'great'].includes(move.grade) || new Chess(ev.fenAfter).isGameOver()) return
    const uci = await this.deps.cappedMove(ev.fenBefore, elo)
    if (!uci || uci === move.uci || run.moves[ev.ply] !== move || !this.current(run, ev)) return
    let san: string
    try {
      san = new Chess(ev.fenBefore).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san
    } catch {
      return
    }
    const next = { ...move, capped: { elo, uci, san } }
    run.moves[ev.ply] = next
    this.deps.emit.move(run.id, next)
    if (run === this.run || run === this.lastRun) this.push()
  }
}
