import { describe, expect, it } from 'vitest'
import { formatLine, hangingPieces, placementFromFen, see, uciLineToSan, START_FEN } from '@shared/board'

describe('see', () => {
  it('counts a pawn winning a defended knight', () => {
    expect(see('4k3/8/3p4/4N3/3P4/8/8/4K3 b - - 0 1', 'e5', 'b')).toBe(2)
  })
  it('counts an undefended piece as fully lost', () => {
    expect(see('4k3/8/8/3q4/8/5N2/8/4K3 b - - 0 1', 'f3', 'b')).toBe(3)
  })
  it('is negative when the capturer gets recaptured for more', () => {
    expect(see('4k3/8/8/3q4/8/5N2/6P1/4K3 b - - 0 1', 'f3', 'b')).toBe(-6)
  })
  it('includes x-ray attackers behind the first one', () => {
    // Rook e1 behind rook e2 both hit e7; black defends with one rook only.
    expect(see('4r1k1/4n3/8/8/8/8/4R3/4R1K1 w - - 0 1', 'e7', 'w')).toBe(3)
  })
  it('finds loose pieces', () => {
    const h = hangingPieces('4k3/8/8/3q4/8/5N2/8/4K3 w - - 0 1', 'w')
    expect(h).toEqual([{ sq: 'f3', gain: 3 }])
  })
})

describe('notation helpers', () => {
  it('converts UCI to SAN and formats lines', () => {
    const san = uciLineToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3'])
    expect(san).toEqual(['e4', 'e5', 'Nf3'])
    expect(formatLine(START_FEN, san)).toBe('1.e4 e5 2.Nf3')
    expect(formatLine('4k3/8/8/3q4/8/5N2/8/4K3 b - - 0 23', ['Qxf3'])).toBe('23...Qxf3')
  })
  it('expands FEN placement to 64 chars', () => {
    const p = placementFromFen(START_FEN)
    expect(p).toHaveLength(64)
    expect(p.slice(0, 8)).toBe('rnbqkbnr')
    expect(p.slice(16, 48)).toBe('.'.repeat(32))
  })
})
