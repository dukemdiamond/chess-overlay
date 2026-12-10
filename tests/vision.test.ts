import { describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { readPng } from './helpers/png'
import { synthFrame, THEMES } from './helpers/synth'
import { findBoard } from '@shared/vision/detect'
import { cropResample, downscale, signature, signatureDiff, signatureMaxDiff } from '@shared/vision/image'
import {
  SQ,
  boardFeatures,
  bottomColor,
  deserializeTemplates,
  learnTemplates,
  looksLikeStart,
  readBoard,
  serializeTemplates,
  toPlacement
} from '@shared/vision/pieces'
import { placementFromFen } from '@shared/board'

const MID = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5'
const LATE = '6k1/1p3pp1/p1n1b2p/4P3/2B5/1P3N1P/P4PP1/3R2K1 b - - 0 26'

describe('findBoard', () => {
  const cases = [
    { board: { x: 210, y: 90, size: 800 }, theme: 'green' as const },
    { board: { x: 600, y: 300, size: 480 }, theme: 'brown' as const },
    { board: { x: 40, y: 40, size: 904 }, theme: 'blue' as const },
    { board: { x: 1000, y: 500, size: 336 }, theme: 'gray' as const }
  ]
  for (const [i, c] of cases.entries()) {
    it(`finds a ${c.board.size}px ${c.theme} board (case ${i + 1})`, () => {
      const frame = synthFrame({ ...c, fen: MID, highlight: ['e2', 'e4'], seed: i + 3 })
      const found = findBoard(frame)!
      expect(found).not.toBeNull()
      expect(Math.abs(found.x - c.board.x)).toBeLessThan(1.5)
      expect(Math.abs(found.y - c.board.y)).toBeLessThan(1.5)
      expect(Math.abs(found.size - c.board.size)).toBeLessThan(2)
    })
  }

  it('works on a downscaled frame', () => {
    const frame = synthFrame({ board: { x: 420, y: 180, size: 1280 }, width: 2560, height: 1640, fen: LATE, seed: 9 })
    const small = downscale(frame, 2)
    const found = findBoard(small)!
    expect(Math.abs(found.x * 2 - 420)).toBeLessThan(3)
    expect(Math.abs(found.size * 2 - 1280)).toBeLessThan(4)
  })

  it('returns null when there is no board', () => {
    const frame = synthFrame({ board: { x: 0, y: 0, size: 0 }, seed: 5 })
    expect(findBoard(frame)).toBeNull()
  })
})

function readFrame(frame: ReturnType<typeof synthFrame>) {
  const b = findBoard(frame)!
  const board = cropResample(frame, b.x, b.y, b.size, SQ * 8)
  return boardFeatures(board)
}

describe('piece reading', () => {
  for (const theme of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
    for (const bottom of ['w', 'b'] as const) {
      it(`learns from the start and reads positions (${theme}, ${bottom} at bottom)`, () => {
        const board = { x: 300, y: 120, size: 640 }
        const start = readFrame(synthFrame({ board, theme, bottom, seed: 2 }))
        expect(looksLikeStart(start)).toBe(true)
        expect(bottomColor(start)).toBe(bottom)
        const t = learnTemplates(start, bottom)

        for (const fen of [MID, LATE]) {
          const feats = readFrame(synthFrame({ board, theme, bottom, fen, highlight: ['c4', 'f7'], badge: 'f3', seed: 4 }))
          expect(looksLikeStart(feats)).toBe(false)
          const r = readBoard(feats, t)
          expect(toPlacement(r.screen, bottom)).toBe(placementFromFen(fen))
          expect(r.confidence).toBeGreaterThan(0.3)
        }
      })
    }
  }

  it('reads boards of a different size with the same templates', () => {
    const t = learnTemplates(readFrame(synthFrame({ board: { x: 300, y: 120, size: 640 }, seed: 2 })), 'w')
    const r = readBoard(readFrame(synthFrame({ board: { x: 100, y: 100, size: 440 }, fen: LATE, seed: 6 })), t)
    expect(toPlacement(r.screen, 'w')).toBe(placementFromFen(LATE))
  })

  it('round-trips templates through JSON', () => {
    const t = learnTemplates(readFrame(synthFrame({ board: { x: 300, y: 120, size: 640 }, seed: 2 })), 'w')
    const back = deserializeTemplates(JSON.parse(JSON.stringify(serializeTemplates(t))))!
    const r = readBoard(readFrame(synthFrame({ board: { x: 300, y: 120, size: 640 }, fen: MID, seed: 7 })), back)
    expect(toPlacement(r.screen, 'w')).toBe(placementFromFen(MID))
  })
})

describe('signature', () => {
  it('changes when one piece moves and not otherwise', () => {
    const board = { x: 300, y: 120, size: 640 }
    const a = synthFrame({ board, fen: MID, seed: 2 })
    const b = synthFrame({ board, fen: MID, seed: 2 })
    const c = synthFrame({ board, fen: MID.replace('2B1P3', '4P3'), seed: 2 })
    const sig = (f: typeof a) => signature(cropResample(f, board.x, board.y, board.size, 256))
    expect(signatureDiff(sig(a), sig(b))).toBe(0)
    expect(signatureMaxDiff(sig(a), sig(c))).toBeGreaterThan(20)
  })
})

describe('real render', () => {
  const fixture = (name: string) => readPng(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)))
  const read = (img: ReturnType<typeof fixture>) => {
    const b = findBoard(img)!
    expect(b).not.toBeNull()
    return { b, feats: boardFeatures(cropResample(img, b.x, b.y, b.size, SQ * 8)) }
  }

  it('finds the board next to the eval bar and reads a mid-game position', () => {
    const start = read(fixture('board-start.png'))
    // board spans roughly x 72..605, y 30..563 in the cropped fixture
    expect(Math.abs(start.b.x - 73)).toBeLessThan(4)
    expect(Math.abs(start.b.y - 30)).toBeLessThan(4)
    expect(Math.abs(start.b.size - 533)).toBeLessThan(6)
    expect(looksLikeStart(start.feats)).toBe(true)
    expect(bottomColor(start.feats)).toBe('w')
    const t = learnTemplates(start.feats, 'w')

    const mid = read(fixture('board-mid.png'))
    expect(looksLikeStart(mid.feats)).toBe(false)
    const r = readBoard(mid.feats, t)
    expect(toPlacement(r.screen, 'w')).toBe(placementFromFen('rn2kb1r/pp2qppp/2p2n2/4p1B1/2B1P3/1QN5/PPP2PPP/R3K2R b KQkq - 1 9'))
  })
})

/** Paints a solid box over part of a frame, like our own bar lying across the board. */
function cover(img: ReturnType<typeof synthFrame>, x: number, y: number, w: number, h: number, c = [43, 43, 47]): void {
  for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(img.height, y + h); yy++) {
    for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(img.width, x + w); xx++) {
      const i = (yy * img.width + xx) * 4
      img.data[i] = c[0]
      img.data[i + 1] = c[1]
      img.data[i + 2] = c[2]
    }
  }
}

/** Blends white over a square's border, like the hover outline chess.com draws while dragging. */
function outline(img: ReturnType<typeof synthFrame>, x: number, y: number, s: number): void {
  const w = s * 0.05
  const blend = (x0: number, y0: number, ww: number, hh: number) => {
    for (let yy = Math.floor(y0); yy < y0 + hh; yy++) {
      for (let xx = Math.floor(x0); xx < x0 + ww; xx++) {
        const i = (yy * img.width + xx) * 4
        for (let k = 0; k < 3; k++) img.data[i + k] = img.data[i + k] * 0.35 + 255 * 0.65
      }
    }
  }
  blend(x, y, s, w)
  blend(x, y + s - w, s, w)
  blend(x, y, w, s)
  blend(x + s - w, y, w, s)
}

describe('board partly covered', () => {
  const board = { x: 300, y: 160, size: 640 }
  const s = board.size / 8

  it('finds the board when a bar covers the top of most files', () => {
    for (const depth of [0.3, 1.3]) {
      const frame = synthFrame({ board, fen: MID, seed: 11 })
      cover(frame, board.x + s * 1.2, board.y - 60, s * 6.4, 60 + s * depth)
      const found = findBoard(frame)!
      expect(found).not.toBeNull()
      expect(Math.abs(found.x - board.x)).toBeLessThan(1.5)
      expect(Math.abs(found.y - board.y)).toBeLessThan(1.5)
      expect(Math.abs(found.size - board.size)).toBeLessThan(2)
    }
  })

  it('finds the board with a hover outline on one square', () => {
    const frame = synthFrame({ board, fen: MID, seed: 12 })
    outline(frame, board.x + 3 * s, board.y + 4 * s, s)
    const found = findBoard(frame)!
    expect(found).not.toBeNull()
    expect(Math.abs(found.x - board.x)).toBeLessThan(1.5)
    expect(Math.abs(found.y - board.y)).toBeLessThan(1.5)
  })

  it('leaves hidden squares unread and reads the rest', () => {
    const B = SQ * 8
    const t = learnTemplates(readFrame(synthFrame({ board, seed: 2 })), 'w')
    const frame = synthFrame({ board, fen: MID, seed: 13 })
    // our bar lies over the top rank from the c-file across
    cover(frame, board.x + s * 2, board.y - 40, s * 6, 40 + s * 0.8)
    const hidden = new Uint8Array(B * B)
    for (let y = 0; y < SQ * 0.8; y++) hidden.fill(1, y * B + SQ * 2, y * B + B)
    const feats = boardFeatures(cropResample(frame, board.x, board.y, board.size, B), hidden)
    const r = readBoard(feats, t)
    const want = placementFromFen(MID)
    expect(r.screen.slice(0, 2)).toBe(want.slice(0, 2))
    expect(r.screen.slice(2, 8)).toBe('??????')
    expect(r.screen.slice(8)).toBe(want.slice(8))
  })

  it('learns pieces it could not see at the start from the other colour', () => {
    const B = SQ * 8
    const frame = synthFrame({ board, seed: 2 })
    // the whole black back rank is under our bar at the start
    const hidden = new Uint8Array(B * B)
    hidden.fill(1, 0, SQ * B)
    const t = learnTemplates(boardFeatures(cropResample(frame, board.x, board.y, board.size, B), hidden), 'w')
    // later the bar has moved and the black pieces are in view
    const r = readBoard(readFrame(synthFrame({ board, fen: MID, seed: 14 })), t)
    const got = toPlacement(r.screen, 'w')
    const want = placementFromFen(MID)
    // borrowed shapes are close but not exact: this glyph set's bishop and pawn are
    // nearly the same, so allow one square, but every knight and the queen must read
    const wrong = [...want].filter((c, i) => got[i] !== c).length
    expect(wrong).toBeLessThanOrEqual(1)
    for (let i = 0; i < 64; i++) if ('nq'.includes(want[i])) expect(got[i]).toBe(want[i])
  })
})
