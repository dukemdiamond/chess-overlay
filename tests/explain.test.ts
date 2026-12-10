import { describe, expect, it } from 'vitest'
import { explainMove } from '@shared/explain'
import type { Grade, Motif } from '@shared/types'

const FEN = '6k1/5ppp/8/8/8/8/5PPP/2R3K1 w - - 0 30'
const mate: Motif = { kind: 'mate', by: 'w', squares: ['c1', 'c8'], fen: FEN, line: ['Rc8#'], value: 1 }
const material: Motif = { kind: 'material', by: 'b', squares: [], fen: FEN, line: ['Rc8+', 'Kxc8'], value: 5 }

describe('explainMove', () => {
  it('writes short sentences with no move numbers and no talk of the engine', () => {
    const grades: Grade[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder']
    for (const grade of grades) {
      for (const motifs of [[], [mate], [material]]) {
        const text = explainMove({ grade, san: 'Rc6', motifs, bestMotifs: motifs, best: null })
        expect(text).not.toMatch(/engine|\d+\.\s?[KQRBNa-h]|\.\.\./i)
        expect(text.split('. ').length).toBeLessThanOrEqual(2)
      }
    }
  })

  it('says what the tactic is in plain words', () => {
    expect(explainMove({ grade: 'best', san: 'Rc6', motifs: [mate], best: null })).toBe('Best move. Mate in 1.')
    expect(explainMove({ grade: 'blunder', san: 'Rc6', motifs: [{ ...mate, by: 'b' }], best: null })).toBe('Allows mate in 1.')
    expect(explainMove({ grade: 'mistake', san: 'Rc6', motifs: [material], best: null })).toBe('Loses a rook.')
    expect(explainMove({ grade: 'miss', san: 'Rc6', motifs: [], bestMotifs: [mate], best: null })).toBe('Missed mate in 1.')
    expect(explainMove({ grade: 'inaccuracy', san: 'Rc6', motifs: [], best: null })).toBe('A bit worse than the best move.')
  })
})
