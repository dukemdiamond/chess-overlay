import { describe, expect, it } from 'vitest'
import { detectMotifs } from '@shared/motifs'

describe('detectMotifs', () => {
  it('finds a knight fork of king and rook', () => {
    const m = detectMotifs('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', ['d5c7', 'e8e7', 'c7a8'], { by: 'w' })
    expect(m[0].kind).toBe('fork')
    expect(m[0].squares).toEqual(['c7', 'e8', 'a8'])
  })
  it('finds a loose piece', () => {
    const m = detectMotifs('4k3/8/8/3q4/8/5N2/8/4K3 b - - 0 1', ['d5f3'], { by: 'b' })
    expect(m.map((x) => x.kind)).toEqual(['hanging', 'material'])
    expect(m[0].squares).toEqual(['f3'])
  })
  it('finds an absolute pin', () => {
    const m = detectMotifs('4k3/8/2n5/8/8/3B4/8/4K3 w - - 0 1', ['d3b5', 'e8f7', 'b5c6'], { by: 'w' })
    expect(m[0].kind).toBe('pin')
    expect(m[0].squares).toEqual(['b5', 'c6', 'e8'])
  })
  it('finds a discovered attack', () => {
    const m = detectMotifs('4q1k1/8/8/8/4B3/8/8/K3R3 w - - 0 1', ['e4h7', 'g8h7', 'e1e8'], { by: 'w' })
    expect(m[0].kind).toBe('discovered')
    expect(m[0].squares.slice(0, 2)).toEqual(['e1', 'e8'])
  })
  it('reports mate from the score', () => {
    const m = detectMotifs('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', ['a1a8'], { by: 'w', score: { mate: 1 } })
    expect(m[0]).toMatchObject({ kind: 'mate', value: 1, line: ['Ra8#'] })
  })
  it('returns none for a quiet line', () => {
    const m = detectMotifs('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', ['e2e4', 'e7e5'], { by: 'w' })
    expect(m[0].kind).toBe('none')
  })
})
