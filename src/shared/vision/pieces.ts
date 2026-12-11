import type { Img } from './image'

/** Pixels per square in the normalised board image. */
export const SQ = 32
/** Inner region read for each square, in pixels from the square edge. */
const INSET = 5
const CELLS = SQ - INSET * 2
const FG = 48
const PIECES = 'PNBRQKpnbrqk'

export interface SquareFeature {
  /** 1 where the pixel differs from the square's background. */
  mask: Uint8Array
  /** 1 where the pixel can be seen; 0 where one of our own windows covers it. */
  valid: Uint8Array
  /** Share of the square's pixels that can be seen. */
  validShare: number
  rgb: Uint8Array
  /** Foreground share of the visible pixels. */
  fgShare: number
  /** Average brightness of foreground pixels. */
  fgLuma: number
}

export interface Template {
  piece: string
  /** Share of samples where each pixel was foreground, 0-1. */
  prob: Float32Array
  rgb: Float32Array
}

export interface Templates {
  version: 1
  pieces: Template[]
}

export interface Reading {
  /** 64 chars in screen order (row 0 = top of the screen), '.' for empty, '?' where our own window hides the square. */
  screen: string
  /** Lowest per-square confidence, 0-1. */
  confidence: number
  /** Index of the least confident square. */
  weakest: number
  /**
   * How badly each label fits each square, screen order, 13 per square in SQUARE_LABELS
   * order ('.PNBRQKpnbrqk'): 0 for the best fit, 1 for clearly wrong. Hidden squares are all 0.
   */
  penalty: Float32Array
}

/** Labels in the order `penalty` lists them; the same as the tracker's SQUARE_LABELS. */
const LABELS = '.' + PIECES
/** A cost this much above the best fit makes a label clearly wrong (a penalty of 1). */
const CLEARLY_WRONG = 0.3

function patchMean(img: Img, x0: number, y0: number, s: number): [number, number, number] {
  let r = 0
  let g = 0
  let b = 0
  for (let y = y0; y < y0 + s; y++) {
    for (let x = x0; x < x0 + s; x++) {
      const i = (y * img.width + x) * 4
      r += img.data[i]
      g += img.data[i + 1]
      b += img.data[i + 2]
    }
  }
  const n = s * s
  return [r / n, g / n, b / n]
}

function dist3(a: ArrayLike<number>, b: ArrayLike<number>, ai = 0, bi = 0): number {
  return Math.abs(a[ai] - b[bi]) + Math.abs(a[ai + 1] - b[bi + 1]) + Math.abs(a[ai + 2] - b[bi + 2])
}

type RGB = [number, number, number]

function patchHidden(hidden: Uint8Array | undefined, width: number, x0: number, y0: number, s: number): boolean {
  if (!hidden) return false
  for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) if (hidden[y * width + x]) return true
  return false
}

/** Corner patches of a square, leaving out any our own windows cover. */
function cornerPatches(img: Img, sx: number, sy: number, hidden?: Uint8Array): RGB[] {
  const o = 3
  const s = 4
  const at: [number, number][] = [
    [sx + o, sy + o],
    [sx + SQ - o - s, sy + o],
    [sx + o, sy + SQ - o - s],
    [sx + SQ - o - s, sy + SQ - o - s]
  ]
  return at.filter(([x, y]) => !patchHidden(hidden, img.width, x, y, s)).map(([x, y]) => patchMean(img, x, y, s))
}

function medianRgb(cs: RGB[]): RGB {
  const ch = (k: number) => {
    const v = cs.map((c) => c[k]).sort((a, b) => a - b)
    return v[v.length >> 1]
  }
  return [ch(0), ch(1), ch(2)]
}

/**
 * Background color of a square from its corner patches. Coordinate labels can
 * cover up to two corners (in the opposite square color), so patches are grouped
 * and the group least like the opposite color wins ties.
 */
function background(patches: RGB[], opposite: RGB, own: RGB): RGB {
  if (!patches.length) return own
  const groups: RGB[][] = []
  for (const p of patches) {
    const g = groups.find((gr) => dist3(gr[0], p) <= 30)
    if (g) g.push(p)
    else groups.push([p])
  }
  groups.sort((a, b) => b.length - a.length || dist3(medianRgb(b), opposite) - dist3(medianRgb(a), opposite))
  return medianRgb(groups[0])
}

function readSquare(board: Img, row: number, col: number, bg: RGB, hidden?: Uint8Array): SquareFeature {
  const sx = col * SQ
  const sy = row * SQ
  const mask = new Uint8Array(CELLS * CELLS)
  const valid = new Uint8Array(CELLS * CELLS)
  const rgb = new Uint8Array(CELLS * CELLS * 3)
  let fg = 0
  let seen = 0
  let luma = 0
  for (let y = 0; y < CELLS; y++) {
    for (let x = 0; x < CELLS; x++) {
      const p = (sy + INSET + y) * board.width + sx + INSET + x
      const i = p * 4
      const k = y * CELLS + x
      if (hidden?.[p]) continue
      valid[k] = 1
      seen++
      rgb[k * 3] = board.data[i]
      rgb[k * 3 + 1] = board.data[i + 1]
      rgb[k * 3 + 2] = board.data[i + 2]
      if (dist3(board.data, bg, i, 0) > FG) {
        mask[k] = 1
        fg++
        luma += board.data[i] * 0.299 + board.data[i + 1] * 0.587 + board.data[i + 2] * 0.114
      }
    }
  }
  return { mask, valid, validShare: seen / mask.length, rgb, fgShare: seen ? fg / seen : 0, fgLuma: fg ? luma / fg : 0 }
}

/** The two square colors (screen top-left first), from the corner patches. */
function parityColors(patches: RGB[][]): RGB[] {
  return [0, 1].map((par) =>
    medianRgb(patches.filter((ps, i) => ps.length && ((i >> 3) + (i & 7)) % 2 === par).map((ps) => medianRgb(ps)))
  )
}

/** The two square colors of a normalised board image, for checking it's still the same board. */
export function boardColors(board: Img, hidden?: Uint8Array): RGB[] {
  const patches: RGB[][] = []
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) patches.push(cornerPatches(board, c * SQ, r * SQ, hidden))
  return parityColors(patches)
}

/** True if two boards' square colors match. */
export function sameColors(a: RGB[], b: RGB[]): boolean {
  return dist3(a[0], b[0]) < 45 && dist3(a[1], b[1]) < 45 && dist3(a[0], a[1]) > 40
}

/**
 * Reads all 64 squares of a normalised board image (8·SQ pixels wide), in screen
 * order. `hidden` (one byte per pixel) marks pixels covered by our own windows.
 */
export function boardFeatures(board: Img, hidden?: Uint8Array): SquareFeature[] {
  const patches: RGB[][] = []
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) patches.push(cornerPatches(board, c * SQ, r * SQ, hidden))
  // The two board colors, from squares of each parity (screen top-left is always light).
  const parity = parityColors(patches)
  const out: SquareFeature[] = []
  for (let i = 0; i < 64; i++) {
    const par = ((i >> 3) + (i & 7)) % 2
    out.push(readSquare(board, i >> 3, i & 7, background(patches[i], parity[1 - par], parity[par]), hidden))
  }
  return out
}

/** Squares with less than this share visible are not read at all. */
const MIN_VISIBLE = 0.6

const EMPTY_MAX = 0.04
const OCCUPIED_MIN = 0.08

/**
 * True if the board shows the starting position (either orientation): the two
 * rows at each edge are occupied and the middle four are empty.
 */
export function looksLikeStart(features: SquareFeature[]): boolean {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (features[r * 8 + c].validShare < MIN_VISIBLE) continue
      const f = features[r * 8 + c].fgShare
      if (r <= 1 || r >= 6) {
        if (f < OCCUPIED_MIN) return false
      } else if (f > EMPTY_MAX) return false
    }
  }
  return true
}

/** Which color sits at the bottom, judged by piece brightness in a starting position. */
export function bottomColor(features: SquareFeature[]): 'w' | 'b' {
  const avg = (rows: number[]) => {
    let s = 0
    let n = 0
    for (const r of rows) {
      for (let c = 0; c < 8; c++) {
        const f = features[r * 8 + c]
        if (f.validShare < MIN_VISIBLE) continue
        s += f.fgLuma
        n++
      }
    }
    return n ? s / n : 0
  }
  return avg([6, 7]) >= avg([0, 1]) ? 'w' : 'b'
}

/** Start-position piece letter for a screen square, given the bottom color. */
function startPiece(row: number, col: number, bottom: 'w' | 'b'): string {
  const back = 'rnbqkbnr'
  const rank = bottom === 'w' ? 7 - row : row // 0 = rank 1
  const file = bottom === 'w' ? col : 7 - col
  if (rank === 0) return back[file].toUpperCase()
  if (rank === 1) return 'P'
  if (rank === 6) return 'p'
  if (rank === 7) return back[file]
  return '.'
}

/** Learns one template per piece from a board showing the starting position. */
export function learnTemplates(features: SquareFeature[], bottom: 'w' | 'b'): Templates {
  const groups = new Map<string, SquareFeature[]>()
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = startPiece(r, c, bottom)
      if (p === '.') continue
      const list = groups.get(p) ?? []
      list.push(features[r * 8 + c])
      groups.set(p, list)
    }
  }
  const pieces: Template[] = []
  // share of each piece's pixels the samples could see, on average
  const seenShare = new Map<string, number>()
  for (const piece of PIECES) {
    const samples = groups.get(piece) ?? []
    const prob = new Float32Array(CELLS * CELLS)
    const rgb = new Float32Array(CELLS * CELLS * 3)
    const count = new Float32Array(CELLS * CELLS)
    // how many samples could see each pixel
    const seen = new Float32Array(CELLS * CELLS)
    for (const s of samples) {
      for (let k = 0; k < prob.length; k++) {
        if (!s.valid[k]) continue
        seen[k] += 1
        if (!s.mask[k]) continue
        prob[k] += 1
        count[k] += 1
        rgb[k * 3] += s.rgb[k * 3]
        rgb[k * 3 + 1] += s.rgb[k * 3 + 1]
        rgb[k * 3 + 2] += s.rgb[k * 3 + 2]
      }
    }
    for (let k = 0; k < prob.length; k++) {
      if (count[k]) {
        rgb[k * 3] /= count[k]
        rgb[k * 3 + 1] /= count[k]
        rgb[k * 3 + 2] /= count[k]
      }
      prob[k] /= Math.max(1, seen[k])
    }
    pieces.push({ piece, prob, rgb })
    seenShare.set(piece, seen.reduce((a, b) => a + b, 0) / seen.length / Math.max(1, samples.length))
  }
  // A piece our own window hid during the whole start position has nothing to
  // learn from. Borrow the shape of the same piece in the other color, and
  // recolor it the way the two colors' pawns differ (fill to fill, outline to
  // outline).
  for (const t of pieces) {
    if ((seenShare.get(t.piece) ?? 0) >= 0.5) continue
    const white = t.piece === t.piece.toUpperCase()
    const twin = pieces.find((x) => x.piece === swapCase(t.piece))
    const pawn = pieces.find((x) => x.piece === (white ? 'P' : 'p'))
    const twinPawn = pieces.find((x) => x.piece === (white ? 'p' : 'P'))
    if (!twin || !pawn || !twinPawn) continue
    if ((seenShare.get(twin.piece) ?? 0) < 0.5 || (seenShare.get(pawn.piece) ?? 0) < 0.5 || (seenShare.get(twinPawn.piece) ?? 0) < 0.5) continue
    const pairs: [number, number][] = []
    for (let k = 0; k < pawn.prob.length; k++) if (pawn.prob[k] >= 0.5 && twinPawn.prob[k] >= 0.5) pairs.push([k, k])
    if (!pairs.length) continue
    t.prob.set(twin.prob)
    for (let k = 0; k < t.prob.length; k++) {
      // the twin pawn pixel closest in color stands in for this one
      let bestK = pairs[0][0]
      let bestD = Infinity
      for (const [pk] of pairs) {
        const d = dist3(twin.rgb, twinPawn.rgb, k * 3, pk * 3)
        if (d < bestD) {
          bestD = d
          bestK = pk
        }
      }
      t.rgb[k * 3] = pawn.rgb[bestK * 3]
      t.rgb[k * 3 + 1] = pawn.rgb[bestK * 3 + 1]
      t.rgb[k * 3 + 2] = pawn.rgb[bestK * 3 + 2]
    }
  }
  return { version: 1, pieces }
}

function swapCase(p: string): string {
  return p === p.toUpperCase() ? p.toLowerCase() : p.toUpperCase()
}


export function cost(f: SquareFeature, t: Template): number {
  let total = 0
  let n = 0
  for (let k = 0; k < f.mask.length; k++) {
    if (!f.valid[k]) continue
    n++
    const p = t.prob[k]
    if (f.mask[k]) {
      const cd = Math.min(1, dist3(f.rgb, t.rgb, k * 3, k * 3) / 160)
      total += 1 - p + p * cd
    } else total += p
  }
  return n ? total / n : 1
}

/** Classifies every square. `screen` is in screen order; use `toPlacement` to orient it. */
export function readBoard(features: SquareFeature[], templates: Templates): Reading {
  let screen = ''
  let confidence = 1
  let weakest = 0
  const L = LABELS.length
  const penalty = new Float32Array(64 * L)
  const costs = new Float64Array(L)
  features.forEach((f, idx) => {
    if (f.validShare < MIN_VISIBLE) {
      screen += '?'
      return
    }
    // what every label would cost here; an empty square costs its foreground share
    costs.fill(1)
    costs[0] = f.fgShare
    for (const t of templates.pieces) costs[LABELS.indexOf(t.piece)] = cost(f, t)
    let label: string
    if (f.fgShare < EMPTY_MAX) {
      label = '.'
      const c = 1 - f.fgShare / EMPTY_MAX / 2
      if (c < confidence) {
        confidence = c
        weakest = idx
      }
    } else {
      let best = '.'
      let bestCost = f.fgShare
      let second = Infinity
      for (const t of templates.pieces) {
        const c = costs[LABELS.indexOf(t.piece)]
        if (c < bestCost) {
          second = bestCost
          bestCost = c
          best = t.piece
        } else if (c < second) second = c
      }
      label = best
      const margin = second === Infinity ? 1 : (second - bestCost) / Math.max(second, 1e-6)
      const c = Math.max(0, Math.min(1, margin * 2.5)) * (bestCost < 0.3 ? 1 : Math.max(0, 1 - (bestCost - 0.3) * 3))
      if (c < confidence) {
        confidence = c
        weakest = idx
      }
    }
    screen += label
    // the chosen label is the reference: an almost empty square is empty even if a piece costs less
    const ref = label === '.' ? Math.min(costs[0], ...Array.from(costs.subarray(1))) : costs[LABELS.indexOf(label)]
    for (let k = 0; k < L; k++) {
      const p = LABELS[k] === label ? 0 : Math.max(0, Math.min(1, (costs[k] - ref) / CLEARLY_WRONG))
      penalty[idx * L + k] = p
    }
  })
  return { screen, confidence, weakest, penalty }
}

/** Converts a screen-order reading to standard a8..h1 order. */
export function toPlacement(screen: string, bottom: 'w' | 'b'): string {
  return bottom === 'w' ? screen : screen.split('').reverse().join('')
}

/** Puts a reading's penalties in a8..h1 order, like `toPlacement`. */
export function orientPenalty(penalty: Float32Array, bottom: 'w' | 'b'): Float32Array {
  if (bottom === 'w') return penalty
  const L = LABELS.length
  const out = new Float32Array(penalty.length)
  for (let s = 0; s < 64; s++) out.set(penalty.subarray(s * L, s * L + L), (63 - s) * L)
  return out
}

/** Serialises templates for settings storage. */
export function serializeTemplates(t: Templates): { piece: string; prob: number[]; rgb: number[] }[] {
  return t.pieces.map((p) => ({ piece: p.piece, prob: Array.from(p.prob, (v) => Math.round(v * 100) / 100), rgb: Array.from(p.rgb, Math.round) }))
}

export function deserializeTemplates(raw: unknown): Templates | null {
  if (!Array.isArray(raw) || raw.length !== 12) return null
  try {
    return {
      version: 1,
      pieces: raw.map((p: { piece: string; prob: number[]; rgb: number[] }) => ({
        piece: p.piece,
        prob: Float32Array.from(p.prob),
        rgb: Float32Array.from(p.rgb)
      }))
    }
  } catch {
    return null
  }
}

/**
 * Guesses the bottom color from a read board when the start position wasn't seen:
 * kings first, then which half holds more of each side's pawns.
 */
export function guessBottom(screen: string): 'w' | 'b' {
  const half = (i: number) => (i >= 32 ? 1 : -1)
  const wk = screen.indexOf('K')
  const bk = screen.indexOf('k')
  if (wk >= 0 && bk >= 0 && half(wk) !== half(bk)) return half(wk) > 0 ? 'w' : 'b'
  let score = 0
  for (let i = 0; i < 64; i++) {
    if (screen[i] === 'P') score += half(i)
    else if (screen[i] === 'p') score -= half(i)
  }
  return score >= 0 ? 'w' : 'b'
}
