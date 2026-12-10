import { describe, expect, it } from 'vitest'
import { readTactic } from '../src/shared/tactic'
import type { Analysis, Score } from '../src/shared/types'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

function analysis(fen: string, pv: string[], score: Score): Analysis {
  return { fen, depth: 20, lines: [{ multipv: 1, depth: 20, score, pv }] }
}

describe('readTactic', () => {
  it('finds a knight fork and says what it wins', () => {
    const fen = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1'
    const t = readTactic(fen, analysis(fen, ['b5c7', 'e8d7', 'c7a8'], { cp: 500 }))
    expect(t.found).toBe(true)
    expect(t.kind).toBe('fork')
    expect(t.move).toBe('Nc7+')
    expect(t.piece).toBe('the knight on b5')
    expect(t.line).toEqual(['Nc7+', 'Kd7', 'Nxa8'])
    expect(t.result).toBe('wins a rook')
  })

  it('finds a mate and gives its length', () => {
    const fen = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'
    const t = readTactic(fen, analysis(fen, ['a1a8'], { mate: 1 }))
    expect(t.found).toBe(true)
    expect(t.kind).toBe('mate')
    expect(t.clue).toBe('White has a forced mate in 1.')
    expect(t.result).toBe('mates in 1')
    expect(t.move).toBe('Ra8#')
  })

  it('calls a quiet opening position quiet', () => {
    const t = readTactic(START, analysis(START, ['e2e4', 'e7e5', 'g1f3'], { cp: 30 }))
    expect(t.found).toBe(false)
    expect(t.kind).toBe('none')
    expect(t.move).toBe('e4')
  })

  it('reads the side to move from the position', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const t = readTactic(fen, analysis(fen, ['e7e5'], { cp: 30 }))
    expect(t.side).toBe('b')
  })

  it('handles a position with no lines', () => {
    const t = readTactic(START, { fen: START, depth: 0, lines: [] })
    expect(t.found).toBe(false)
    expect(t.line).toEqual([])
  })
})
