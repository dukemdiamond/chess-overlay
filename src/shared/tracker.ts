import { Chess, type Move } from 'chess.js'
import { START_FEN, START_PLACEMENT, placementFromFen } from './board'
import type { Color } from './types'

export type TrackerEvent =
  /** A game starts from `fen`. `gap` is true when the start was not seen and moves are missing. */
  | { type: 'new-game'; fen: string; gap: boolean }
  | { type: 'move'; ply: number; uci: string; san: string; fenBefore: string; fenAfter: string }
  /** Moves from `toPly` on were taken back; the position is the one after `toPly` plies. */
  | { type: 'takeback'; toPly: number }
  /** The board shows a position that no short sequence of moves explains. */
  | { type: 'lost' }

export interface TrackerOptions {
  /** Identical readings needed before a position counts. */
  stableFrames?: number
  /** Identical readings needed before an unexplained position counts as losing track. */
  lostFrames?: number
  /**
   * How long an unexplained position must stay before losing track. Holding a dragged
   * piece still produces one, so this is generous.
   */
  lostMs?: number
  /** How many plies back a takeback may go. */
  takebackDepth?: number
  /** Identical readings needed before a move is accepted from a reading that is one square off. */
  nearFrames?: number
}

function uciOf(m: Move): string {
  return m.from + m.to + (m.promotion ?? '')
}

function after(fen: string, m: Move): string {
  const c = new Chess(fen)
  c.move({ from: m.from, to: m.to, promotion: m.promotion })
  return c.fen()
}

function legal(fen: string): Move[] {
  return new Chess(fen).moves({ verbose: true })
}

/** Unknown squares in a reading: one of our own windows covers them. */
const UNKNOWN = '?'

/** True if a position's placement agrees with a reading, which may have unknown squares. */
function fits(placement: string, reading: string): boolean {
  if (!reading.includes(UNKNOWN)) return placement === reading
  for (let i = 0; i < 64; i++) if (reading[i] !== UNKNOWN && reading[i] !== placement[i]) return false
  return true
}

/** The one move from `fen` that produces `placement`, or null if none or several do. */
function oneMove(fen: string, placement: string): Move | null {
  let found: Move | null = null
  for (const m of legal(fen)) {
    if (!fits(placementFromFen(after(fen, m)), placement)) continue
    if (found) return null
    found = m
  }
  return found
}

/** Two moves from `fen` that produce `placement`. Only tries first moves that touch a changed square. */
function twoMoves(fen: string, placement: string): [Move, Move] | null {
  const before = placementFromFen(fen)
  const changed = new Set<string>()
  for (let i = 0; i < 64; i++) {
    if (placement[i] !== UNKNOWN && before[i] !== placement[i]) changed.add('abcdefgh'[i % 8] + (8 - Math.floor(i / 8)))
  }
  for (const m1 of legal(fen)) {
    if (!changed.has(m1.from) && !changed.has(m1.to)) continue
    const mid = after(fen, m1)
    const m2 = oneMove(mid, placement)
    if (m2) return [m1, m2]
  }
  return null
}

function squareIndex(sq: string): number {
  return (8 - Number(sq[1])) * 8 + 'abcdefgh'.indexOf(sq[0])
}

function distance(a: string, b: string): number {
  let d = 0
  for (let i = 0; i < 64; i++) if (a[i] !== b[i] && a[i] !== UNKNOWN && b[i] !== UNKNOWN) d++
  return d
}

/**
 * The one legal move from `fen` that `placement` shows, allowing a single
 * misread square elsewhere on the board. A highlight, an arrow or a hover can
 * spoil one square for the rest of a game; without this the game is lost from
 * then on. The move's own squares must read exactly, and the reading must
 * differ from the position in at least two squares, so a piece being dragged
 * never counts.
 */
function nearMove(fen: string, placement: string): Move | null {
  if (distance(placementFromFen(fen), placement) < 2) return null
  let best: Move | null = null
  let bestD = 2
  let tie = false
  for (const m of legal(fen)) {
    const p = placementFromFen(after(fen, m))
    if (p[squareIndex(m.from)] !== placement[squareIndex(m.from)] || p[squareIndex(m.to)] !== placement[squareIndex(m.to)]) continue
    const d = distance(p, placement)
    if (d < bestD) {
      best = m
      bestD = d
      tie = false
    } else if (d === bestD) tie = true
  }
  return best && !tie ? best : null
}

/** Castling rights that the piece placement still allows. */
function castlingFrom(placement: string): string {
  const at = (sq: string) => placement[(8 - Number(sq[1])) * 8 + 'abcdefgh'.indexOf(sq[0])]
  let s = ''
  if (at('e1') === 'K') {
    if (at('h1') === 'R') s += 'K'
    if (at('a1') === 'R') s += 'Q'
  }
  if (at('e8') === 'k') {
    if (at('h8') === 'r') s += 'k'
    if (at('a8') === 'r') s += 'q'
  }
  return s || '-'
}

function unknownCount(placement: string): number {
  let n = 0
  for (const ch of placement) if (ch === UNKNOWN) n++
  return n
}

export function fenFromPlacement(placement: string, turn: Color): string | null {
  if (placement.includes(UNKNOWN)) return null
  const rows: string[] = []
  for (let r = 0; r < 8; r++) {
    let row = ''
    let empty = 0
    for (const ch of placement.slice(r * 8, r * 8 + 8)) {
      if (ch === '.') empty++
      else {
        if (empty) row += empty
        empty = 0
        row += ch
      }
    }
    if (empty) row += empty
    rows.push(row)
  }
  const fen = `${rows.join('/')} ${turn} ${castlingFrom(placement)} - 0 1`
  try {
    const c = new Chess(fen)
    // the side that just moved cannot be in check
    const flipped = fen.replace(` ${turn} `, ` ${turn === 'w' ? 'b' : 'w'} `)
    if (new Chess(flipped).inCheck()) return null
    return c.fen()
  } catch {
    return null
  }
}

/**
 * Turns a stream of board readings into game events. Readings are 64-char
 * placements (a8..h1). A reading only counts after it repeats, which filters out
 * frames caught mid-animation.
 */
export class GameTracker {
  /** fens[i] is the position after i plies. Empty until a game starts. */
  fens: string[] = []
  ucis: string[] = []
  private pending: string | null = null
  private pendingCount = 0
  private pendingSince = 0
  private current: string | null = null
  /** Positions we could be in when the side to move is unknown. */
  private floating: string[] = []
  private readonly stableFrames: number
  private readonly lostFrames: number
  private readonly lostMs: number
  private readonly takebackDepth: number
  private readonly nearFrames: number

  constructor(opts: TrackerOptions = {}) {
    this.stableFrames = opts.stableFrames ?? 2
    this.lostFrames = opts.lostFrames ?? 6
    this.lostMs = opts.lostMs ?? 2500
    this.takebackDepth = opts.takebackDepth ?? 8
    this.nearFrames = opts.nearFrames ?? 3
  }

  get started(): boolean {
    return this.fens.length > 0
  }

  get ply(): number {
    return this.fens.length - 1
  }

  get fen(): string | null {
    return this.fens[this.fens.length - 1] ?? null
  }

  reset(): void {
    this.fens = []
    this.ucis = []
    this.pending = null
    this.pendingCount = 0
    this.current = null
    this.floating = []
  }

  push(placement: string, now = Date.now()): TrackerEvent[] {
    if (placement === this.pending) this.pendingCount++
    else {
      this.pending = placement
      this.pendingCount = 1
      this.pendingSince = now
    }
    if (placement === this.current) return []
    if (this.pendingCount < this.stableFrames) return []

    const events = this.apply(placement)
    if (events) {
      this.current = placement
      return events
    }
    if (this.pendingCount >= this.nearFrames && this.started && !this.floating.length) {
      const m = nearMove(this.fen!, placement)
      if (m) {
        this.current = placement
        return [this.addMove(m)]
      }
    }
    if (this.pendingCount >= this.lostFrames && now - this.pendingSince >= this.lostMs) {
      this.current = placement
      return this.lose(placement)
    }
    return []
  }

  private apply(placement: string): TrackerEvent[] | null {
    if (fits(START_PLACEMENT, placement) && unknownCount(placement) <= 8 && (!this.started || this.ply >= 3 || this.floating.length)) {
      return this.startAt(START_FEN, false)
    }
    if (this.floating.length) return this.resolveFloating(placement)
    if (!this.started) return null
    // nothing changed where we can see: the same position, partly hidden
    if (placement.includes(UNKNOWN) && fits(placementFromFen(this.fen!), placement)) return []

    const fen = this.fen!
    const m = oneMove(fen, placement)
    if (m) return [this.addMove(m)]

    const minPly = Math.max(0, this.ply - this.takebackDepth)
    for (let k = this.ply - 1; k >= minPly; k--) {
      if (fits(placementFromFen(this.fens[k]), placement)) return [this.takeback(k)]
    }

    const two = twoMoves(fen, placement)
    if (two) return two.map((x) => this.addMove(x))

    for (let k = this.ply - 1; k >= Math.max(0, this.ply - 4); k--) {
      const mk = oneMove(this.fens[k], placement)
      if (mk) {
        const tb = this.takeback(k)
        return [tb, this.addMove(mk)]
      }
    }
    return null
  }

  private startAt(fen: string, gap: boolean): TrackerEvent[] {
    this.fens = [fen]
    this.ucis = []
    this.floating = []
    return [{ type: 'new-game', fen, gap }]
  }

  private addMove(m: Move): TrackerEvent {
    const fenBefore = this.fen!
    const fenAfter = after(fenBefore, m)
    const ply = this.ply
    this.fens.push(fenAfter)
    this.ucis.push(uciOf(m))
    return { type: 'move', ply, uci: uciOf(m), san: m.san, fenBefore, fenAfter }
  }

  private takeback(k: number): TrackerEvent {
    this.fens.length = k + 1
    this.ucis.length = k
    return { type: 'takeback', toPly: k }
  }

  /** Unknown position: remember both sides-to-move and wait for a move to tell which. */
  private lose(placement: string): TrackerEvent[] {
    this.fens = []
    this.ucis = []
    this.floating = (['w', 'b'] as const).map((t) => fenFromPlacement(placement, t)).filter((f): f is string => !!f)
    return [{ type: 'lost' }]
  }

  private resolveFloating(placement: string): TrackerEvent[] | null {
    const matches: { fen: string; m: Move }[] = []
    for (const fen of this.floating) {
      const m = oneMove(fen, placement)
      if (m) matches.push({ fen, m })
    }
    if (matches.length === 1) {
      const { fen, m } = matches[0]
      return [...this.startAt(fen, true), this.addMove(m)]
    }
    return null
  }
}
