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

/** What a square can hold, in the order a reading's `penalty` lists them. */
export const SQUARE_LABELS = '.PNBRQKpnbrqk'

/**
 * One reading of the board. `placement` is the best guess for each square (a8..h1, '?'
 * where one of our own windows hides it). `penalty`, when the reader gives it, says for
 * every square how badly each label fits: 64 x 13 numbers, square by square in
 * SQUARE_LABELS order, 0 for the best fit and 1 for clearly wrong. Without it each square
 * counts its guessed label as right and every other label as wrong.
 */
export interface BoardReading {
  placement: string
  penalty?: ArrayLike<number> | null
}

export interface TrackerOptions {
  /** Readings in a row that must agree on what happened before it counts. */
  stableFrames?: number
  /**
   * And for how long. A frame caught mid-animation can show a piece on two squares and
   * pass for a move; the real position stays put.
   */
  stableMs?: number
  /** Readings of the same position (give or take one flickering square) needed before an unexplained one counts as losing track. */
  lostFrames?: number
  /**
   * How long an unexplained position must stay before losing track. Holding a dragged
   * piece still produces one, so this is generous.
   */
  lostMs?: number
  /** How many plies back a takeback may go. */
  takebackDepth?: number
}

/*
 * How the tracker decides. Every reading, each position the game could be in now (the
 * current one, every legal next move, short runs of moves, takebacks, a new game) gets the
 * summed penalty of its pieces against the reading. The lowest wins if it fits well enough
 * and clearly beats the rest. Comparing whole legal positions means one shaky square, or a
 * piece the reader always gets a little wrong, can't hide a move: the other squares decide.
 *
 * Penalties are in "squares": a square that clearly reads as something else costs 1.
 */
/** The winner may disagree with the reading on about this many squares (misreads the board keeps making). */
const FIT_MAX = 3.5
/** And must beat every other position by this much. */
const MARGIN = 0.75
/** Above this, the best single move leaves something unexplained, so runs of moves are tried too. */
const LOOK_FURTHER = 1.5
/** An unexplained position must miss every candidate by this much before the game counts as lost. */
const LOST_MIN = 6
/** A square whose current piece fits worse than this has changed. */
const CHANGED = 0.5
/** The longest run of moves one reading may account for. */
const MAX_RUN = 3
/** Readings kept to compare runs of moves by the positions they pass through. */
const RECENT = 12
/** Positions kept at each step of a run search. */
const BEAM = 12
/** What each extra move costs an explanation, against how well its positions on the way fit. */
const STEP_COST = 0.5
/** Runs are only searched for when at most this many squares changed. */
const MAX_CHANGED = 16

const UNKNOWN = '?'
const N = SQUARE_LABELS.length
const LABEL_INDEX = new Int8Array(128).fill(-1)
for (let i = 0; i < N; i++) LABEL_INDEX[SQUARE_LABELS.charCodeAt(i)] = i

/** A reading as penalties, plus its best guess. */
interface Evidence {
  placement: string
  pen: Float32Array
}

function evidence(r: string | BoardReading): Evidence {
  const placement = typeof r === 'string' ? r : r.placement
  const given = typeof r === 'string' ? null : r.penalty
  const pen = new Float32Array(64 * N)
  if (given && given.length === 64 * N) {
    for (let i = 0; i < pen.length; i++) pen[i] = Math.max(0, Math.min(1, given[i]))
    // a hidden square says nothing
    for (let s = 0; s < 64; s++) if (placement[s] === UNKNOWN) pen.fill(0, s * N, s * N + N)
    return { placement, pen }
  }
  for (let s = 0; s < 64; s++) {
    const label = LABEL_INDEX[placement.charCodeAt(s)]
    if (label < 0) continue
    pen.fill(1, s * N, s * N + N)
    pen[s * N + label] = 0
  }
  return { placement, pen }
}

function score(ev: Evidence, placement: string): number {
  let total = 0
  for (let s = 0; s < 64; s++) total += ev.pen[s * N + LABEL_INDEX[placement.charCodeAt(s)]]
  return total
}

function uciOf(m: Move): string {
  return m.from + m.to + (m.promotion ?? '')
}

function squareIndex(sq: string): number {
  return (8 - Number(sq[1])) * 8 + 'abcdefgh'.indexOf(sq[0])
}

interface Next {
  move: Move
  fen: string
  placement: string
}

/** Legal moves from a position and where they lead, kept for the positions we visit. */
class Successors {
  private cache = new Map<string, Next[]>()

  of(fen: string): Next[] {
    let out = this.cache.get(fen)
    if (out) return out
    const chess = new Chess(fen)
    out = chess.moves({ verbose: true }).map((move) => {
      chess.move(move)
      const next = chess.fen()
      chess.undo()
      return { move, fen: next, placement: placementFromFen(next) }
    })
    if (this.cache.size > 2000) this.cache.clear()
    this.cache.set(fen, out)
    return out
  }
}

/** Castling rights that the piece placement still allows. */
function castlingFrom(placement: string): string {
  const at = (sq: string) => placement[squareIndex(sq)]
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

/** A position the game could be in now, and how to get there from the recorded game. */
interface Candidate {
  placement: string
  score: number
  /** Plies of the recorded game kept before `moves` are played; -1 changes nothing. */
  keep: number
  /** How much has to have happened: moves played, plus one for a takeback. */
  steps: number
  /** For a run of moves, the positions it passes through on the way. */
  path?: string[]
  moves: Move[]
  /** A fresh game from the start position. */
  start?: boolean
  /** A game joined in progress, from this position. */
  from?: string
}

/**
 * The best candidate if it fits the reading well enough and clearly beats every other
 * position. A simpler explanation (fewer moves) wins a tie, and a longer one has to fit
 * clearly better than every simpler one. The same position reached two ways counts once,
 * by the explanation listed first.
 */
function choose(cands: Candidate[], tieBreak?: (c: Candidate) => number): Candidate | null {
  let best: Candidate | null = null
  for (const c of cands) if (!best || c.score < best.score || (c.score === best.score && c.steps < best.steps)) best = c
  if (!best || best.score > FIT_MAX) return null
  for (const c of cands) {
    if (c.placement === best.placement || c.steps > best.steps) continue
    // which piece a pawn became shows only on its square: the better fit wins, however slightly
    if (c.score > best.score && promotesDifferently(c, best)) continue
    if (c.score - best.score < MARGIN) return null
  }
  if (!tieBreak) return best
  // explanations that end in the same position (a4 Nc6, or a3 Nc6 a4): the one whose positions
  // on the way show up in the readings wins, and the shorter one when the readings can't tell
  let pick = best
  let pickCost = tieBreak(best) + STEP_COST * best.steps
  for (const c of cands) {
    if (c.placement !== best.placement || c === best) continue
    const cost = tieBreak(c) + STEP_COST * c.steps
    if (cost < pickCost || (cost === pickCost && c.steps < pick.steps)) {
      pick = c
      pickCost = cost
    }
  }
  return pick
}

/** The same moves, except that a pawn promotes to a different piece. */
function promotesDifferently(a: Candidate, b: Candidate): boolean {
  if (!a.moves.some((m) => m.promotion) || !b.moves.some((m) => m.promotion)) return false
  // the moves may come in another order, so compare where they end: one back-rank square apart
  let diff = -1
  for (let s = 0; s < 64; s++) {
    if (a.placement[s] === b.placement[s]) continue
    if (diff >= 0) return false
    diff = s
  }
  if (diff < 0 || (diff >= 8 && diff < 56)) return false
  const x = a.placement[diff]
  const y = b.placement[diff]
  return ('NBRQ'.includes(x) && 'NBRQ'.includes(y)) || ('nbrq'.includes(x) && 'nbrq'.includes(y))
}

/** Squares two readings disagree on, leaving out hidden ones. */
function differing(a: string, b: string): number {
  let n = 0
  for (let s = 0; s < 64; s++) if (a[s] !== b[s] && a[s] !== UNKNOWN && b[s] !== UNKNOWN) n++
  return n
}

/** True if the reading matches `placement` moved by one or two squares in some direction. */
function misaligned(ev: Evidence, placement: string): boolean {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (!dx && !dy) continue
      let total = 0
      let seen = 0
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const sr = r + dy
          const sc = c + dx
          // squares the shift brings in from off the board say nothing
          if (sr < 0 || sr > 7 || sc < 0 || sc > 7) continue
          const s = r * 8 + c
          total += ev.pen[s * N + LABEL_INDEX[placement.charCodeAt(sr * 8 + sc)]]
          seen++
        }
      }
      if (seen >= 32 && total <= FIT_MAX) return true
    }
  }
  return false
}

/**
 * Turns a stream of board readings into game events. A decision only counts once the
 * same one comes out of several readings in a row, which filters out frames caught
 * mid-animation.
 */
export class GameTracker {
  /** fens[i] is the position after i plies. Empty until a game starts. */
  fens: string[] = []
  ucis: string[] = []
  private decision: string | null = null
  private decisionCount = 0
  private decisionSince = 0
  private seen: string | null = null
  private seenCount = 0
  private seenSince = 0
  private seenTally = new Map<string, number>()
  /** Positions we could be in when the side to move is unknown. */
  private floating: string[] = []
  private next = new Successors()
  /** The last run search, kept while the same reading repeats. */
  private runCache: { key: string; runs: { placement: string; moves: Move[]; path: string[] }[] } | null = null
  /** Readings since the last decision, to tell runs of moves apart by the positions they pass through. */
  private recent: Evidence[] = []
  private readonly stableFrames: number
  private readonly stableMs: number
  private readonly lostFrames: number
  private readonly lostMs: number
  private readonly takebackDepth: number

  constructor(opts: TrackerOptions = {}) {
    this.stableFrames = opts.stableFrames ?? 2
    this.stableMs = opts.stableMs ?? 0
    this.lostFrames = opts.lostFrames ?? 6
    this.lostMs = opts.lostMs ?? 2500
    this.takebackDepth = opts.takebackDepth ?? 8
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
    this.decision = null
    this.decisionCount = 0
    this.seen = null
    this.seenCount = 0
    this.floating = []
  }

  push(reading: string | BoardReading, now = Date.now()): TrackerEvent[] {
    const ev = evidence(reading)
    // one square flickering doesn't make it a different position
    if (this.seen !== null && differing(ev.placement, this.seen) <= 1) this.seenCount++
    else {
      this.seen = ev.placement
      this.seenCount = 1
      this.seenSince = now
      this.seenTally.clear()
    }
    this.seenTally.set(ev.placement, (this.seenTally.get(ev.placement) ?? 0) + 1)

    const best = this.decide(ev)
    const key = best ? best.placement : null
    if (key !== null && key === this.decision) this.decisionCount++
    else {
      this.decision = key
      this.decisionCount = 1
      this.decisionSince = now
    }
    if (best) return this.decisionCount >= this.stableFrames && now - this.decisionSince >= this.stableMs ? this.apply(best) : []
    if (this.seenCount >= this.lostFrames && now - this.seenSince >= this.lostMs && this.unexplained(ev)) {
      // start again from the reading seen most often, not one with a flicker in it
      let most = ev.placement
      for (const [p, n] of this.seenTally) if (n > (this.seenTally.get(most) ?? 0)) most = p
      return this.lose(most)
    }
    return []
  }

  /** The position the reading points to, or null if none fits well and clearly. */
  private decide(ev: Evidence): Candidate | null {
    if (this.recent.at(-1)?.placement !== ev.placement) {
      this.recent.push(ev)
      if (this.recent.length > RECENT) this.recent.shift()
    }
    const cands = this.candidates(ev)
    let pick = choose(cands)
    // more than one move may have gone by between readings
    if (this.started && !this.floating.length && (!pick || pick.score >= LOOK_FURTHER)) {
      cands.push(...this.runs(ev))
      // two runs can end in the same position (Qc7 b4 Qxa7, or Qd7 b4 Qxa7): the one whose
      // positions on the way were seen in the readings since the last move wins
      pick = choose(cands, (c) => (c.path ?? []).reduce((sum, p) => sum + Math.min(...this.recent.map((e) => score(e, p))), 0))
    }
    return pick
  }

  private candidates(ev: Evidence): Candidate[] {
    const out: Candidate[] = []
    const add = (placement: string, c: Omit<Candidate, 'placement' | 'score' | 'steps'>) =>
      out.push({ placement, score: score(ev, placement), steps: c.moves.length + (c.keep >= 0 && c.keep < this.ply ? 1 : 0), ...c })
    const startOk = unknownCount(ev.placement) <= 8

    if (this.floating.length) {
      for (const fen of this.floating) {
        add(placementFromFen(fen), { keep: -1, moves: [] })
        for (const n of this.next.of(fen)) add(n.placement, { keep: 0, moves: [n.move], from: fen })
      }
      if (startOk) add(START_PLACEMENT, { keep: 0, moves: [], start: true })
      return out
    }
    if (!this.started) {
      if (startOk) add(START_PLACEMENT, { keep: 0, moves: [], start: true })
      return out
    }

    // simplest explanations first, so they win when two give the same position
    const ply = this.ply
    add(placementFromFen(this.fen!), { keep: ply, moves: [] })
    for (const n of this.next.of(this.fen!)) add(n.placement, { keep: ply, moves: [n.move] })
    // the start position again, well into a game, is a new game rather than a takeback
    if (startOk && ply >= 3) add(START_PLACEMENT, { keep: 0, moves: [], start: true })
    for (let k = ply - 1; k >= Math.max(0, ply - this.takebackDepth); k--) add(placementFromFen(this.fens[k]), { keep: k, moves: [] })
    for (let k = ply - 1; k >= Math.max(0, ply - 4); k--) {
      for (const n of this.next.of(this.fens[k])) add(n.placement, { keep: k, moves: [n.move] })
    }
    return out
  }

  /**
   * Runs of two or three moves from the current position. Every move has to touch a square
   * a recent reading shows as changed, which keeps the search small.
   */
  private runs(ev: Evidence): Candidate[] {
    const root = this.fen!
    const rootPlacement = placementFromFen(root)
    // a piece can move and come back between two readings (Nc5 e4 Na6), so the squares that
    // changed in any reading since the last move count, not just the ones changed now
    const changed = new Set<number>()
    for (const e of this.recent) {
      const here: number[] = []
      for (let s = 0; s < 64; s++) if (e.pen[s * N + LABEL_INDEX[rootPlacement.charCodeAt(s)]] >= CHANGED) here.push(s)
      // skip garbled frames, they change far more squares than a few moves can
      if (here.length <= MAX_CHANGED) for (const s of here) changed.add(s)
    }
    const key = `${root}|${this.recent.map((e) => e.placement).join('|')}`
    if (this.runCache?.key !== key) {
      const found: { placement: string; moves: Move[]; path: string[] }[] = []
      // a garbled frame changes far more squares than a few moves can: don't search for it
      if (changed.size >= 3 && changed.size <= MAX_CHANGED) {
        const touches = (m: Move) => changed.has(squareIndex(m.from)) || changed.has(squareIndex(m.to))
        // level by level, keeping the positions that fit the reading best
        // how well a position on the way shows up in the readings since the last move
        const seen = (p: string) => Math.min(...this.recent.map((e) => score(e, p)))
        type Node = { fen: string; moves: Move[]; path: string[]; seen: number; rank: number }
        let level: Node[] = [{ fen: root, moves: [], path: [], seen: 0, rank: 0 }]
        for (let depth = 1; depth <= MAX_RUN && level.length; depth++) {
          const deeper: Node[] = []
          for (const node of level) {
            for (const n of this.next.of(node.fen)) {
              if (!touches(n.move)) continue
              const run = [...node.moves, n.move]
              if (depth >= 2) found.push({ placement: n.placement, moves: run, path: node.path })
              const onWay = node.seen + seen(n.placement)
              deeper.push({ fen: n.fen, moves: run, path: [...node.path, n.placement], seen: onWay, rank: score(ev, n.placement) + onWay })
            }
          }
          // keep the ones that fit the reading now and the readings on the way best
          level = deeper.sort((a, b) => a.rank - b.rank).slice(0, BEAM)
        }
      }
      this.runCache = { key, runs: found }
    }
    return this.runCache.runs.map((r) => ({ placement: r.placement, score: score(ev, r.placement), keep: this.ply, moves: r.moves, steps: r.moves.length, path: r.path }))
  }

  /**
   * The reading is a real position, far from anything the game could be in. Not when it is
   * the current position one or two squares off: that is the board being read out of line
   * for a moment (the page moved), and the game goes on once it lines up again.
   */
  private unexplained(ev: Evidence): boolean {
    if (!fenFromPlacement(ev.placement, 'w') && !fenFromPlacement(ev.placement, 'b')) return false
    if (!this.candidates(ev).every((c) => c.score >= LOST_MIN)) return false
    return !(this.started && misaligned(ev, placementFromFen(this.fen!)))
  }

  private apply(c: Candidate): TrackerEvent[] {
    this.recent = []
    if (c.start) return this.startAt(START_FEN, false)
    if (c.from) return [...this.startAt(c.from, true), ...c.moves.map((m) => this.addMove(m))]
    if (c.keep < 0) return []
    const events: TrackerEvent[] = []
    if (c.keep < this.ply) events.push(this.takeback(c.keep))
    for (const m of c.moves) events.push(this.addMove(m))
    return events
  }

  private startAt(fen: string, gap: boolean): TrackerEvent[] {
    this.fens = [fen]
    this.ucis = []
    this.floating = []
    return [{ type: 'new-game', fen, gap }]
  }

  private addMove(m: Move): TrackerEvent {
    const fenBefore = this.fen!
    const c = new Chess(fenBefore)
    c.move({ from: m.from, to: m.to, promotion: m.promotion })
    const fenAfter = c.fen()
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
    this.decision = null
    this.decisionCount = 0
    this.floating = (['w', 'b'] as const).map((t) => fenFromPlacement(placement, t)).filter((f): f is string => !!f)
    return [{ type: 'lost' }]
  }
}
