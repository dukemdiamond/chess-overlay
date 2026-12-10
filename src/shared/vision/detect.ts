import type { Img } from './image'

export interface BoardRect {
  x: number
  y: number
  size: number
  /** 0-1: share of the 14 inner grid lines that were found. */
  confidence: number
}

const EDGE = 36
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
 * longest run of pixels where the colour changes between x and x+1, allowing gaps.
 */
export function findLines(img: Img, vertical: boolean, minLen: number): Line[] {
  const { width: w, height: h, data } = img
  const outer = vertical ? w - 1 : h - 1
  const inner = vertical ? h : w
  const lines: Line[] = []
  for (let a = 0; a < outer; a++) {
    let bestLen = 0
    let bestStart = 0
    let runStart = -1
    let lastHit = -1
    for (let b = 0; b < inner; b++) {
      const i = vertical ? (b * w + a) * 4 : (a * w + b) * 4
      const j = vertical ? i + 4 : i + w * 4
      if (colorDiff(data, i, j) > EDGE) {
        if (runStart < 0 || b - lastHit > GAP + 1) runStart = b
        lastHit = b
        const len = b - runStart + 1
        if (len > bestLen) {
          bestLen = len
          bestStart = runStart
        }
      }
    }
    if (bestLen >= minLen) lines.push({ pos: a, start: bestStart, end: bestStart + bestLen })
  }
  // Blurred edges show up in neighbouring columns: keep the longest of each cluster.
  const merged: Line[] = []
  for (const l of lines) {
    const prev = merged[merged.length - 1]
    if (prev && l.pos - prev.pos <= 1 && Math.abs(l.start - prev.start) <= 4) {
      if (l.end - l.start > prev.end - prev.start) merged[merged.length - 1] = { ...l, pos: (l.pos + prev.pos) / 2 }
      else prev.pos = (l.pos + prev.pos) / 2
    } else merged.push({ ...l })
  }
  return merged
}

interface Fit {
  origin: number
  step: number
  matched: number
  start: number
  end: number
}

/** Finds the best set of 7 evenly spaced lines with matching extent. */
export function fitGrid(lines: Line[]): Fit | null {
  let best: Fit | null = null
  for (const ref of lines) {
    const len = ref.end - ref.start
    const p = len / 8
    if (p < 6) continue
    const tolExt = Math.max(4, p * 0.25)
    const peers = lines.filter((l) => Math.abs(l.start - ref.start) <= tolExt && Math.abs(l.end - ref.end) <= tolExt)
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
 * Refines a board origin from line positions. A line at `pos` is the edge between
 * pixels pos and pos+1, so inner line j sits at origin + j*step - 1.
 */
function refineOrigin(lines: Line[], origin: number, step: number, start: number, end: number): { origin: number; matched: number } {
  const tolExt = Math.max(4, step * 2)
  const tol = Math.max(1.5, step * 0.08)
  const ests: number[] = []
  for (let j = 1; j <= 7; j++) {
    const want = origin + j * step - 1
    let near: Line | null = null
    for (const l of lines) {
      if (Math.abs(l.start - start) > tolExt || Math.abs(l.end - end) > tolExt) continue
      if (Math.abs(l.pos - want) <= tol && (!near || Math.abs(l.pos - want) < Math.abs(near.pos - want))) near = l
    }
    if (near) ests.push(near.pos + 1 - j * step)
  }
  if (!ests.length) return { origin, matched: 0 }
  return { origin: ests.reduce((a, b) => a + b, 0) / ests.length, matched: ests.length }
}

/**
 * Locates an axis-aligned 8×8 board in an image by its grid lines.
 * Returns the board in image coordinates, or null if none is found.
 */
export function findBoard(img: Img, minBoard = 96): BoardRect | null {
  const minLen = Math.floor(minBoard * 0.9)
  const vLines = findLines(img, true, minLen)
  const hLines = findLines(img, false, minLen)
  const v = fitGrid(vLines)
  const h = fitGrid(hLines)
  if (!v || !h) return null

  const sizeV = v.step * 8
  const sizeH = h.step * 8
  if (Math.abs(sizeV - sizeH) > Math.max(4, sizeV * 0.04)) return null
  const step = (v.step + h.step) / 2
  // Inner vertical lines span exactly the board's height and horizontal ones its width,
  // so the extents give the origin; the line positions then refine it.
  const rx = refineOrigin(vLines, h.start, step, v.start, v.end)
  const ry = refineOrigin(hLines, v.start, step, h.start, h.end)
  if (rx.matched < 6 || ry.matched < 6) return null
  const size = step * 8
  const x = rx.origin
  const y = ry.origin
  if (x < -2 || y < -2 || x + size > img.width + 2 || y + size > img.height + 2) return null
  return { x, y, size, confidence: (rx.matched + ry.matched) / 14 }
}
