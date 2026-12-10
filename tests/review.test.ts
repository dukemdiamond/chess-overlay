import { describe, expect, it } from 'vitest'
import { reviewMove, accuracies } from '@shared/review'
import { openingAt, isBookPosition } from '@shared/openings'
import { Chess } from 'chess.js'

describe('reviewMove', () => {
  const fenBefore = '4k3/8/8/3q4/8/8/3N4/Q3K3 w - - 0 1'
  const before = {
    fen: fenBefore,
    depth: 18,
    lines: [
      { multipv: 1, depth: 18, score: { cp: 0 }, pv: ['d2f1', 'd5e4'] },
      { multipv: 2, depth: 18, score: { cp: -20 }, pv: ['e1e2', 'd5e6'] }
    ]
  }

  it('grades a hung knight as a blunder and explains it', () => {
    const after = { fen: '', depth: 18, lines: [{ multipv: 1, depth: 18, score: { cp: -350 }, pv: ['d5f3', 'a1a4'] }] }
    const m = reviewMove({ ply: 0, fenBefore, uci: 'd2f3', before, after })
    expect(m.san).toBe('Nf3')
    expect(m.grade).toBe('blunder')
    expect(m.bestSan).toBe('Nf1')
    expect(m.refutation?.san[0]).toBe('Qxf3')
    expect(m.motifs[0].kind).toBe('hanging')
    expect(m.explanation).toBe('Leaves the knight on f3 loose. 1...Qxf3 wins it. Best was Nf1 (0.0).')
  })

  it('grades the engine move as best without a second search', () => {
    const m = reviewMove({ ply: 0, fenBefore, uci: 'd2f1', before, after: null })
    expect(m.grade).toBe('best')
    expect(m.evalAfter).toEqual({ cp: 0 })
    expect(m.explanation.startsWith("The engine's top choice.")).toBe(true)
  })

  it('treats checkmate as a finished position', () => {
    const fen = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'
    const b = { fen, depth: 10, lines: [{ multipv: 1, depth: 10, score: { mate: 1 }, pv: ['a1a8'] }] }
    const m = reviewMove({ ply: 0, fenBefore: fen, uci: 'a1a8', before: b, after: null })
    expect(m.grade).toBe('best')
    expect(m.evalAfter).toEqual({ mate: 1 })
    expect(m.refutation).toBeNull()
  })

  it('computes accuracy for both sides', () => {
    const after = { fen: '', depth: 18, lines: [{ multipv: 1, depth: 18, score: { cp: -350 }, pv: ['d5f3'] }] }
    const m = reviewMove({ ply: 0, fenBefore, uci: 'd2f3', before, after })
    const acc = accuracies([m])
    expect(acc.w!).toBeLessThan(60)
  })
})

describe('openings', () => {
  it('names the Ruy Lopez and knows book positions', () => {
    const c = new Chess()
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']) c.move(m)
    expect(openingAt(c.fen())?.name).toMatch(/Ruy Lopez/)
    expect(isBookPosition(c.fen())).toBe(true)
    c.move('Ke7')
    expect(isBookPosition(c.fen())).toBe(false)
  })
})
