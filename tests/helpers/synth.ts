import { createImg, type Img } from '../../src/shared/vision/image'
import { placementFromFen } from '../../src/shared/board'

export type RGB = [number, number, number]

export const THEMES: Record<string, [RGB, RGB]> = {
  green: [[235, 236, 208], [119, 149, 86]],
  brown: [[240, 217, 181], [181, 136, 99]],
  blue: [[222, 227, 230], [140, 162, 173]],
  gray: [[224, 224, 224], [158, 158, 158]]
}

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function fillRect(img: Img, x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, Math.round(x))
  const y0 = Math.max(0, Math.round(y))
  const x1 = Math.min(img.width, Math.round(x + w))
  const y1 = Math.min(img.height, Math.round(y + h))
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const i = (yy * img.width + xx) * 4
      img.data[i] = c[0]
      img.data[i + 1] = c[1]
      img.data[i + 2] = c[2]
      img.data[i + 3] = 255
    }
  }
}

type Shape = (u: number, v: number) => boolean
const rect = (u0: number, v0: number, u1: number, v1: number): Shape => (u, v) => u >= u0 && u <= u1 && v >= v0 && v <= v1
const circle = (cu: number, cv: number, r: number): Shape => (u, v) => (u - cu) ** 2 + (v - cv) ** 2 <= r * r
const ellipse = (cu: number, cv: number, ru: number, rv: number): Shape => (u, v) => ((u - cu) / ru) ** 2 + ((v - cv) / rv) ** 2 <= 1
const any = (...s: Shape[]): Shape => (u, v) => s.some((f) => f(u, v))
const base = rect(0.25, 0.78, 0.75, 0.88)

const SHAPES: Record<string, Shape> = {
  p: any(base, circle(0.5, 0.42, 0.13), rect(0.38, 0.5, 0.62, 0.8)),
  n: any(base, rect(0.36, 0.4, 0.62, 0.8), rect(0.28, 0.26, 0.66, 0.44), rect(0.52, 0.16, 0.6, 0.28)),
  b: any(base, ellipse(0.5, 0.48, 0.14, 0.22), circle(0.5, 0.2, 0.05), rect(0.42, 0.6, 0.58, 0.8)),
  r: any(base, rect(0.3, 0.32, 0.7, 0.8), rect(0.3, 0.2, 0.4, 0.32), rect(0.45, 0.2, 0.55, 0.32), rect(0.6, 0.2, 0.7, 0.32)),
  q: any(base, circle(0.5, 0.52, 0.2), ...[0.3, 0.4, 0.5, 0.6, 0.7].map((u) => circle(u, 0.25, 0.05)), rect(0.34, 0.6, 0.66, 0.8)),
  k: any(base, rect(0.33, 0.4, 0.67, 0.8), rect(0.47, 0.1, 0.53, 0.4), rect(0.38, 0.18, 0.62, 0.24))
}

function drawPiece(img: Img, x: number, y: number, s: number, piece: string): void {
  const shape = SHAPES[piece.toLowerCase()]
  const white = piece === piece.toUpperCase()
  const fill: RGB = white ? [248, 248, 248] : [38, 36, 34]
  const line: RGB = white ? [26, 26, 26] : [86, 84, 82]
  const e = 1.6 / s
  for (let yy = Math.floor(y); yy < y + s; yy++) {
    for (let xx = Math.floor(x); xx < x + s; xx++) {
      const u = (xx - x + 0.5) / s
      const v = (yy - y + 0.5) / s
      if (!shape(u, v)) continue
      const edge = !shape(u + e, v) || !shape(u - e, v) || !shape(u, v + e) || !shape(u, v - e)
      fillRect(img, xx, yy, 1, 1, edge ? line : fill)
    }
  }
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t].map(Math.round) as RGB
}

export interface SynthOptions {
  width?: number
  height?: number
  board: { x: number; y: number; size: number }
  theme?: keyof typeof THEMES
  fen?: string
  bottom?: 'w' | 'b'
  highlight?: string[]
  badge?: string
  labels?: boolean
  seed?: number
}

function squareXY(sq: string, bottom: 'w' | 'b'): [number, number] {
  const file = sq.charCodeAt(0) - 97
  const rank = Number(sq[1]) - 1
  return bottom === 'w' ? [file, 7 - rank] : [7 - file, rank]
}

/** Renders a fake screenshot: a page with clutter and a board with simple piece glyphs. */
export function synthFrame(o: SynthOptions): Img {
  const W = o.width ?? 1600
  const H = o.height ?? 1000
  const img = createImg(W, H)
  const rand = rng(o.seed ?? 1)
  fillRect(img, 0, 0, W, H, [49, 46, 43])
  // Page clutter: panels, buttons, text-like stripes.
  for (let i = 0; i < 40; i++) {
    const w = 20 + rand() * 300
    const h = 6 + rand() * 60
    const c: RGB = [40 + rand() * 180, 40 + rand() * 180, 40 + rand() * 180].map(Math.round) as RGB
    fillRect(img, rand() * W, rand() * H, w, h, c)
  }
  const { x, y, size } = o.board
  const s = size / 8
  const [light, dark] = THEMES[o.theme ?? 'green']
  const bottom = o.bottom ?? 'w'
  const placement = placementFromFen(o.fen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')
  const hi = new Set((o.highlight ?? []).map((sq) => squareXY(sq, bottom).join(',')))
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const isLight = (r + c) % 2 === 0
      let col = isLight ? light : dark
      if (hi.has(`${c},${r}`)) col = mix(col, [255, 255, 51], 0.5)
      fillRect(img, x + c * s, y + r * s, s, s, col)
    }
  }
  if (o.labels ?? true) {
    for (let i = 0; i < 8; i++) {
      // Rank digits in the top-left of the left column, file letters bottom-right of the bottom row.
      fillRect(img, x + s * 0.06, y + i * s + s * 0.05, s * 0.1, s * 0.16, (i % 2 === 0 ? dark : light))
      fillRect(img, x + i * s + s * 0.82, y + 7 * s + s * 0.78, s * 0.12, s * 0.14, (i % 2 === 1 ? dark : light))
    }
  }
  for (let idx = 0; idx < 64; idx++) {
    const p = placement[idx]
    if (p === '.') continue
    const fr = Math.floor(idx / 8)
    const fc = idx % 8
    const r = bottom === 'w' ? fr : 7 - fr
    const c = bottom === 'w' ? fc : 7 - fc
    drawPiece(img, x + c * s, y + r * s, s, p)
  }
  if (o.badge) {
    const [c, r] = squareXY(o.badge, bottom)
    const br = s * 0.14
    const cx = x + (c + 1) * s - br * 0.4
    const cy = y + r * s + br * 0.4
    for (let yy = Math.floor(cy - br); yy < cy + br; yy++) {
      for (let xx = Math.floor(cx - br); xx < cx + br; xx++) {
        if ((xx - cx) ** 2 + (yy - cy) ** 2 <= br * br) fillRect(img, xx, yy, 1, 1, [202, 52, 49])
      }
    }
  }
  return img
}
