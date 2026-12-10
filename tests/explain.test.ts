import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { betterMoveReason, explainMove } from '@shared/explain'
import { detectMotifs } from '@shared/motifs'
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
    expect(explainMove({ grade: 'best', san: 'Rc6', motifs: [mate], best: null })).toBe('Mate in 1.')
    expect(explainMove({ grade: 'blunder', san: 'Rc6', motifs: [{ ...mate, by: 'b' }], best: null })).toBe('Allows mate in 1.')
    expect(explainMove({ grade: 'mistake', san: 'Rc6', motifs: [material], best: null })).toBe('Loses a rook.')
    expect(explainMove({ grade: 'miss', san: 'Rc6', motifs: [], bestMotifs: [mate], best: null })).toBe('Missed mate in 1.')
    expect(explainMove({ grade: 'inaccuracy', san: 'Rc6', motifs: [], best: null })).toBe('A bit worse than the best move.')
  })

  it('gives the reason for a quiet good move instead of a stock phrase', () => {
    const start = new Chess().fen()
    // review.ts passes motifs that start from the position before the move.
    const motifs = detectMotifs(start, ['g1f3', 'd7d5'], { by: 'w' })
    expect(motifs[0].kind).toBe('none')
    expect(explainMove({ grade: 'best', san: 'Nf3', motifs, best: null })).toBe('Develops the knight and controls the centre.')
    expect(explainMove({ grade: 'good', san: 'Nf3', motifs, best: null })).toBe('Develops the knight and controls the centre.')
    expect(explainMove({ grade: 'great', san: 'Nf3', motifs, best: null })).toBe('The only good move. Develops the knight and controls the centre.')
    // Passing the position directly works too.
    expect(explainMove({ grade: 'excellent', san: 'Nf3', motifs: [], best: null, fenBefore: start })).toBe('Develops the knight and controls the centre.')
  })

  it('falls back to the stock phrase when no reason holds', () => {
    // A knight going back home: nothing a coach would praise.
    const c = new Chess()
    for (const m of ['Nf3', 'Nf6']) c.move(m)
    const fen = c.fen()
    const motifs = detectMotifs(fen, ['f3g1'], { by: 'w' })
    expect(explainMove({ grade: 'good', san: 'Ng1', motifs, best: null })).toBe('A fine move, not the best.')
    expect(explainMove({ grade: 'best', san: 'Ng1', motifs, best: null })).toBe('Best move.')
  })

  it('keeps tactics first and leaves bad moves alone', () => {
    const c = new Chess()
    for (const m of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6']) c.move(m)
    const fen = c.fen()
    const motifs = detectMotifs(fen, ['h5f7'], { by: 'w', score: { mate: 1 } })
    expect(explainMove({ grade: 'best', san: 'Qxf7#', motifs, best: null })).toBe('Checkmate.')
    expect(explainMove({ grade: 'inaccuracy', san: 'Nf3', motifs: detectMotifs(new Chess().fen(), ['g1f3'], { by: 'w' }), best: null })).toBe(
      'A bit worse than the best move.'
    )
  })

  it('calls a recapture a recapture, not a win of material', () => {
    const c = new Chess()
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4']) c.move(m)
    const fen = c.fen()
    const motifs = detectMotifs(fen, ['f3d4', 'g8f6'], { by: 'w' })
    expect(motifs[0].kind).toBe('hanging')
    // without the recapture flag the line reads as a win of material
    expect(explainMove({ grade: 'best', san: 'Nxd4', motifs, best: null })).toBe('Wins the pawn on d4.')
    const said = explainMove({ grade: 'best', san: 'Nxd4', motifs, best: null, fenBefore: fen, recapture: true })
    expect(said).not.toMatch(/^Wins/)
    expect(said).toMatch(/^Recaptures/)
    expect(explainMove({ grade: 'best', san: 'Nxd4', motifs, best: null, recapture: true })).toBe('Recaptures the pawn and centralises the knight.')
  })
})

describe('betterMoveReason', () => {
  const start = new Chess().fen()
  it('says why the better move was better', () => {
    expect(betterMoveReason(start, { san: ['Nf3'], uci: ['g1f3'] })).toBe('It develops the knight and controls the centre.')
    expect(betterMoveReason(start, { san: ['h3'], uci: ['h2h3'] })).toBe('')
  })
  it('names a tactic the better move plays itself', () => {
    const fen = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1'
    expect(betterMoveReason(fen, { san: ['Nc7+', 'Ke7', 'Nxa8'], uci: ['d5c7', 'e8e7', 'c7a8'], score: { cp: 500 } })).toBe(
      'It forks the king and the rook.'
    )
    expect(betterMoveReason('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', { san: ['Ra8#'], uci: ['a1a8'], score: { mate: 1 } })).toBe('It is checkmate.')
  })
  it('adds nothing for a miss whose tactic the explanation already names', () => {
    const fen = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1'
    expect(betterMoveReason(fen, { san: ['Nc7+', 'Ke7', 'Nxa8'], uci: ['d5c7', 'e8e7', 'c7a8'], score: { cp: 500 } }, 'miss')).toBe('')
  })
})
