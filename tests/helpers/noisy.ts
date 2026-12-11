import { Chess } from 'chess.js'
import { GameTracker, SQUARE_LABELS, type BoardReading, type TrackerEvent } from '../../src/shared/tracker'
import { START_FEN, placementFromFen } from '../../src/shared/board'

/** Random games played into the tracker through noisy readings; see tracker-noise.test.ts. */

export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const N = SQUARE_LABELS.length
const squareIndex = (sq: string) => (8 - Number(sq[1])) * 8 + 'abcdefgh'.indexOf(sq[0])
const isWhite = (ch: string) => ch !== '.' && ch === ch.toUpperCase()

/**
 * A reading of `placement`. Each square's own piece fits best; another piece of the same
 * color fits a bit worse, and an empty square or the other color clearly worse. `misread`
 * squares show another piece of the same color as their best guess, the true one close
 * behind, like a bishop the reader takes for a pawn.
 */
function reading(placement: string, rand: () => number, misread: Set<number>): BoardReading {
  const pen = new Float32Array(64 * N)
  let shown = ''
  for (let s = 0; s < 64; s++) {
    const truth = placement[s]
    for (let k = 0; k < N; k++) {
      const label = SQUARE_LABELS[k]
      let p = 1
      if (label === truth) p = 0
      else if (truth !== '.' && label !== '.' && isWhite(truth) === isWhite(label)) p = 0.5 + rand() * 0.5
      pen[s * N + k] = p
    }
    let best = truth
    if (truth !== '.' && misread.has(s)) {
      const same = [...SQUARE_LABELS].filter((l) => l !== '.' && l !== truth && isWhite(l) === isWhite(truth) && l.toLowerCase() !== 'k')
      best = same[Math.floor(rand() * same.length)]
      pen[s * N + SQUARE_LABELS.indexOf(best)] = 0
      pen[s * N + SQUARE_LABELS.indexOf(truth)] = 0.15 + rand() * 0.25
    }
    shown += best
  }
  return { placement: shown, penalty: pen }
}

/** A frame caught while a piece slides: it shows on both squares, or on neither. */
function midMove(before: string, after: string, rand: () => number): string {
  const out = [...after]
  for (let s = 0; s < 64; s++) {
    if (before[s] === after[s]) continue
    if (rand() < 0.5) out[s] = before[s] !== '.' ? before[s] : after[s]
    else out[s] = '.'
  }
  return out.join('')
}

/** The board read one file out of line: every square shows its neighbor. */
function shifted(placement: string): string {
  let out = ''
  for (let r = 0; r < 8; r++) out += placement.slice(r * 8 + 1, r * 8 + 8) + '.'
  return out
}

function randomGame(rand: () => number, plies: number): string[] {
  const c = new Chess()
  const sans: string[] = []
  while (sans.length < plies && !c.isGameOver()) {
    const moves = c.moves()
    // prefer captures and checks now and then, so games reach messy positions
    const sharp = moves.filter((m) => m.includes('x') || m.includes('+'))
    const pool = sharp.length && rand() < 0.3 ? sharp : moves
    const m = pool[Math.floor(rand() * pool.length)]
    c.move(m)
    sans.push(m)
  }
  return sans
}

export function run(seed: number, opts: { flicker: number; fast: number; slip: number; stuck: number }): { want: string[]; got: string[]; events: TrackerEvent[] } {
  const rand = rng(seed)
  const want = randomGame(rand, 50)
  const tracker = new GameTracker({ stableMs: 180 })
  const events: TrackerEvent[] = []
  let t = 1_000_000
  const feed = (r: BoardReading | string, times: number) => {
    for (let i = 0; i < times; i++) {
      const ev = tracker.push(r, t)
      events.push(...ev)
      t += 100
    }
  }
  // squares the reader keeps getting wrong for the whole game
  const stuck = new Set<number>()
  while (stuck.size < opts.stuck) stuck.add(Math.floor(rand() * 64))

  const c = new Chess()
  let before = placementFromFen(START_FEN)
  feed(reading(before, rand, stuck), 5)
  let fastInARow = 0
  for (const san of want) {
    const m = c.move(san)
    // which piece a pawn becomes is only in the picture: a square always misread can't tell
    if (m.promotion) stuck.delete(squareIndex(m.to))
    const after = placementFromFen(c.fen())
    // the move slides into place
    feed(midMove(before, after, rand), 1)
    // a premove or a fast reply: the position is gone before it holds (at most two in a row)
    const fast = fastInARow < 2 && rand() < opts.fast
    fastInARow = fast ? fastInARow + 1 : 0
    const hold = fast ? 1 : 3 + Math.floor(rand() * 8)
    for (let i = 0; i < hold; i++) {
      const flick = new Set(stuck)
      if (rand() < opts.flicker) flick.add(Math.floor(rand() * 64))
      feed(reading(after, rand, flick), 1)
    }
    if (!fast && rand() < opts.slip) {
      feed(shifted(after), 30)
      feed(reading(after, rand, stuck), 3)
    }
    before = after
  }
  feed(reading(before, rand, stuck), 10)

  const got: string[] = []
  for (const e of events) {
    if (e.type === 'move') got.push(e.san)
    if (e.type === 'takeback') got.length = e.toPly
  }
  return { want, got, events }
}

