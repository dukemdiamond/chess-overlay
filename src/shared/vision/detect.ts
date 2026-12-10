import type { Img } from './image'

export interface BoardRect {
  x: number
  y: number
  size: number
  /** 0-1: share of the 14 inner grid lines that were found. */
  confidence: number
}

const EDGE = 36
/** Smallest gap, in pixels, that a line may have and still count as one line. */
const GAP = 3

interface Line {
  /** Column (vertical lines) or row (horizontal lines). */
  pos: number
  start: number
  end: number
}

function colorDiff(d: Img['data'], i: number, j: number): number {
  return Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2])
}

/**
 * Long straight colour edges. For vertical lines, each column x is scanned for the
 * longest run of rows where the colour changes between x and x+1, allowing gaps of
 * up to `gap` pixels.
 *
 * A real edge wanders by a pixel along its length (antialiasing, scaling, a
 * highlighted square's border), so a row also counts when the edge sits one pixel
 * to either side. Without that, one wobble splits a line into two short ones.
 */
export function findLines(img: Img, vertical: boolean, minLen: number, gap = GAP): Line[] {
  const { width: w, height: h, data } = img
  const outer = vertical ? w - 1 : h - 1
  const inner = vertical ? h : w
  const step = vertical ? 4 : w * 4
  // edge[a * inner + b]: colour changes between a and a+1 at b
  const edge = new Uint8Array(outer * inner)
  for (let a = 0; a < outer; a++) {
    for (let b = 0; b < inner; b++) {
      const i = vertical ? (b * w + a) * 4 : (a * w + b) * 4
      if (colorDiff(data, i, i + step) > EDGE) edge[a * inner + b] = 1
    }
  }
  const raw: (Line & { hits: number })[] = []
  for (let a = 0; a < outer; a++) {
    let bestLen = 0
    let bestStart = 0
    let runStart = -1
    let lastHit = -1
    let hits = 0
    let runHits = 0
    let bestHits = 0
    for (let b = 0; b < inner; b++) {
      const here = edge[a * inner + b] === 1
      const near = here || (a > 0 && edge[(a - 1) * inner + b] === 1) || (a + 1 < outer && edge[(a + 1) * inner + b] === 1)
      if (!near) continue
      if (runStart < 0 || b - lastHit > gap + 1) {
        runStart = b
        runHits = 0
      }
      lastHit = b
      if (here) runHits++
      const len = b - runStart + 1
      if (len > bestLen) {
        bestLen = len
        bestStart = runStart
        bestHits = runHits
      }
    }
    hits = bestHits
    if (bestLen >= minLen && hits > 0) raw.push({ pos: a, start: bestStart, end: bestStart + bestLen, hits })
  }
  // One edge now shows up in two or three neighbouring columns: merge them, placing
  // the line where the edge pixels themselves are.
  const merged: Line[] = []
  let group: (Line & { hits: number })[] = []
  const flush = (): void => {
    if (!group.length) return
    const longest = group.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a))
    const total = group.reduce((s, l) => s + l.hits, 0)
    const pos = group.reduce((s, l) => s + l.pos * l.hits, 0) / total
    merged.push({ pos, start: longest.start, end: longest.end })
    group = []
  }
  for (const l of raw) {
    const prev = group[group.length - 1]
    if (prev && l.pos - prev.pos <= 1) group.push(l)
    else {
      flush()
      group.push(l)
    }
  }
  flush()
  return merged
}

interface Fit {
  origin: number
  step: number
  matched: number
  start: number
  end: number
}

/**
 * Finds the best set of 7 evenly spaced lines. Each line is tried as the
 * reference for the board's extent; its peers are lines that lie within that
 * extent. Lines partly under something (our own bar, a popup) are shorter but
 * still inside it, so they count.
 */
export function fitGrid(lines: Line[]): Fit | null {
  let best: Fit | null = null
  for (const ref of lines) {
    const len = ref.end - ref.start
    const p = len / 8
    if (p < 6) continue
    // a line may run up to half a square past the reference (into the page) or be
    // much shorter (partly covered)
    const tolExt = Math.max(4, p * 0.5)
    const peers = lines.filter((l) => l.start >= ref.start - tolExt && l.end <= ref.end + tolExt && l.end - l.start >= len * 0.55)
    if (peers.length < 6) continue
    const tol = Math.max(1.5, p * 0.08)
    for (let k = 1; k <= 7; k++) {
      const origin = ref.pos - k * p
      const hits: { j: number; pos: number }[] = []
      for (let j = 1; j <= 7; j++) {
        const want = origin + j * p
        let near: Line | null = null
        for (const l of peers) if (Math.abs(l.pos - want) <= tol && (!near || Math.abs(l.pos - want) < Math.abs(near.pos - want))) near = l
        if (near) hits.push({ j, pos: near.pos })
      }
      if (hits.length < 6) continue
      // Least squares: pos = origin + j * step
      const n = hits.length
      const sj = hits.reduce((s, h) => s + h.j, 0)
      const sp = hits.reduce((s, h) => s + h.pos, 0)
      const sjj = hits.reduce((s, h) => s + h.j * h.j, 0)
      const sjp = hits.reduce((s, h) => s + h.j * h.pos, 0)
      const step = (n * sjp - sj * sp) / (n * sjj - sj * sj)
      const o = (sp - step * sj) / n
      // a rough extent; findBoard checks the neighbouring placements as well
      const ext = peers.filter((l) => hits.some((h) => h.pos === l.pos))
      const start = median(ext.map((l) => l.start))
      const end = median(ext.map((l) => l.end))
      const fit: Fit = { origin: o, step, matched: n, start, end }
      const score = n * 1000 + step
      const bestScore = best ? best.matched * 1000 + best.step : -1
      if (score > bestScore) best = fit
    }
  }
  return best
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * The board's edge on one axis. Line positions fix it up to a whole number of
 * squares; `guess` (the other axis' line extents) picks which multiple. A line at
 * `pos` is the edge between pixels pos and pos+1, so inner line j sits at
 * origin + j*step - 1.
 */
function placeOrigin(lines: Line[], fitOrigin: number, step: number, guess: number, shift = 0): { origin: number; matched: number } {
  const n = Math.round((guess - (fitOrigin + 1)) / step) + shift
  const rough = fitOrigin + 1 + n * step
  const tol = Math.max(1.5, step * 0.08)
  const ests: number[] = []
  for (let j = 1; j <= 7; j++) {
    const want = rough + j * step - 1
    let near: Line | null = null
    for (const l of lines) {
      if (Math.abs(l.pos - want) <= tol && (!near || Math.abs(l.pos - want) < Math.abs(near.pos - want))) near = l
    }
    if (near) ests.push(near.pos + 1 - j * step)
  }
  if (!ests.length) return { origin: rough, matched: 0 }
  return { origin: ests.reduce((a, b) => a + b, 0) / ests.length, matched: ests.length }
}

/**
 * Locates an axis-aligned 8×8 board in an image by its grid lines.
 * Returns the board in image coordinates, or null if none is found.
 */
export function findBoard(img: Img, minBoard = 96): BoardRect | null {
  const minLen = Math.floor(minBoard * 0.9)
  // Short gaps first. If an axis fails, something may lie across its lines (an
  // arrow, a dragged piece, a highlighted square), so allow gaps of about a square
  // there. Large gaps are not the default because they also join lines to page
  // edges nearby, which makes them too long.
  const wide = Math.max(GAP, Math.round(minBoard / 8))
  const axis = (vertical: boolean): { lines: Line[]; fit: Fit } | null => {
    for (const gap of [GAP, wide]) {
      const lines = findLines(img, vertical, minLen, gap)
      const fit = fitGrid(lines)
      if (fit) return { lines, fit }
    }
    return null
  }
  const va = axis(true)
  const ha = va && axis(false)
  if (!va || !ha) return null
  const { lines: vLines, fit: v } = va
  const { lines: hLines, fit: h } = ha

  const sizeV = v.step * 8
  const sizeH = h.step * 8
  if (Math.abs(sizeV - sizeH) > Math.max(4, sizeV * 0.04)) return null
  const step = (v.step + h.step) / 2
  // Inner vertical lines span the board's height and horizontal ones its width,
  // so each axis' extents say roughly where the other axis starts.
  const near = (lines: Line[], f: Fit) => lines.filter((l) => l.start >= f.start - step * 2 && l.end <= f.end + step * 2)
  const vNear = near(vLines, v)
  const hNear = near(hLines, h)
  const size = step * 8
  // The extents can be a square out when something covers the board's edge, and
  // the board's outer border can look like a grid line. So try the neighbouring
  // placements too and keep the one that looks most like a checkerboard.
  let best: { x: number; y: number; matched: number; score: number } | null = null
  for (const sx of [0, -1, 1]) {
    const rx = placeOrigin(vNear, v.origin, step, h.start, sx)
    if (rx.matched < 6) continue
    for (const sy of [0, -1, 1]) {
      const ry = placeOrigin(hNear, h.origin, step, v.start, sy)
      if (ry.matched < 6) continue
      const x = rx.origin
      const y = ry.origin
      if (x < -2 || y < -2 || x + size > img.width + 2 || y + size > img.height + 2) continue
      const score = checkerScore(img, x, y, step)
      if (!best || score > best.score) best = { x, y, matched: rx.matched + ry.matched, score }
    }
  }
  if (!best || best.score < 24) return null
  return { x: best.x, y: best.y, size, confidence: best.matched / 14 }
}

/** Mean colour of a small patch, or null if it falls outside the image. */
function patch(img: Img, cx: number, cy: number, r: number): [number, number, number] | null {
  const x0 = Math.round(cx - r)
  const y0 = Math.round(cy - r)
  const x1 = Math.round(cx + r)
  const y1 = Math.round(cy + r)
  if (x0 < 0 || y0 < 0 || x1 >= img.width || y1 >= img.height) return null
  let rr = 0
  let g = 0
  let b = 0
  let n = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * img.width + x) * 4
      rr += img.data[i]
      g += img.data[i + 1]
      b += img.data[i + 2]
      n++
    }
  }
  return [rr / n, g / n, b / n]
}

/**
 * How many of the 64 cells at (x, y) look like squares of a checkerboard: each
 * cell's corner colour is close to its parity's colour, and the two colours differ.
 * Corners are used because pieces rarely reach them.
 */
export function checkerScore(img: Img, x: number, y: number, step: number): number {
  const r = Math.max(1, step * 0.04)
  const inset = step * 0.12
  const cells: ([number, number, number] | null)[] = []
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const cx = x + col * step
      const cy = y + row * step
      const cs = [
        patch(img, cx + inset, cy + inset, r),
        patch(img, cx + step - inset, cy + inset, r),
        patch(img, cx + inset, cy + step - inset, r),
        patch(img, cx + step - inset, cy + step - inset, r)
      ].filter((c): c is [number, number, number] => !!c)
      if (cs.length < 3) {
        cells.push(null)
        continue
      }
      // the two corners that agree best stand for the cell
      let pick = cs[0]
      let bestD = Infinity
      for (let a = 0; a < cs.length; a++) {
        for (let b = a + 1; b < cs.length; b++) {
          const d = dist(cs[a], cs[b])
          if (d < bestD) {
            bestD = d
            pick = [(cs[a][0] + cs[b][0]) / 2, (cs[a][1] + cs[b][1]) / 2, (cs[a][2] + cs[b][2]) / 2]
          }
        }
      }
      cells.push(bestD < 30 ? pick : null)
    }
  }
  const parity = [0, 1].map((par) => {
    const cs = cells.filter((c, i): c is [number, number, number] => !!c && ((i >> 3) + (i & 7)) % 2 === par)
    if (!cs.length) return null
    const m = (k: number) => cs.map((c) => c[k]).sort((a, b) => a - b)[cs.length >> 1]
    return [m(0), m(1), m(2)] as [number, number, number]
  })
  if (!parity[0] || !parity[1] || dist(parity[0], parity[1]) < 40) return 0
  let score = 0
  cells.forEach((c, i) => {
    if (!c) return
    const par = ((i >> 3) + (i & 7)) % 2
    if (dist(c, parity[par]!) < 30 && dist(c, parity[1 - par]!) > 40) score++
  })
  return score
}

function dist(a: ArrayLike<number>, b: ArrayLike<number>): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
}
