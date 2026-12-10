import { describe, expect, it } from 'vitest'
import { gradeMove, isRecapture, isSacrifice, type GradeInput } from '@shared/grading'

const base: GradeInput = {
  mover: 'w',
  bestBefore: { cp: 0 },
  after: { cp: 0 },
  playedIsTop: false,
  isBook: false,
  isSacrifice: false,
  isRecapture: false,
  legalMoveCount: 30
}

describe('gradeMove', () => {
  it('grades the engine move as best', () => {
    expect(gradeMove({ ...base, playedIsTop: true }).grade).toBe('best')
  })
  it('grades by win% lost', () => {
    expect(gradeMove({ ...base, after: { cp: -5 } }).grade).toBe('excellent')
    expect(gradeMove({ ...base, after: { cp: -40 } }).grade).toBe('good')
    expect(gradeMove({ ...base, after: { cp: -100 } }).grade).toBe('inaccuracy')
    expect(gradeMove({ ...base, after: { cp: -200 } }).grade).toBe('mistake')
    expect(gradeMove({ ...base, after: { cp: -350 } }).grade).toBe('blunder')
  })
  it('works from black’s side', () => {
    expect(gradeMove({ ...base, mover: 'b', after: { cp: 350 } }).grade).toBe('blunder')
    expect(gradeMove({ ...base, mover: 'b', after: { cp: -350 } }).grade).toBe('excellent')
  })
  it('marks only moves as great but not recaptures', () => {
    const only = { ...base, playedIsTop: true, secondBefore: { cp: -300 } }
    expect(gradeMove(only).grade).toBe('great')
    expect(gradeMove({ ...only, isRecapture: true }).grade).toBe('best')
  })
  it('marks working sacrifices as brilliant', () => {
    expect(gradeMove({ ...base, playedIsTop: true, isSacrifice: true }).grade).toBe('brilliant')
    expect(gradeMove({ ...base, playedIsTop: true, isSacrifice: true, bestBefore: { cp: 900 }, after: { cp: 900 } }).grade).toBe('best')
  })
  it('handles book, forced and miss', () => {
    expect(gradeMove({ ...base, isBook: true, after: { cp: -20 } }).grade).toBe('book')
    expect(gradeMove({ ...base, legalMoveCount: 1, after: { cp: -500 } }).grade).toBe('best')
    const miss = { ...base, bestBefore: { cp: 400 }, after: { cp: 20 }, prevOpponentLoss: 30, winBeforeOpponentMove: 50 }
    expect(gradeMove(miss).grade).toBe('miss')
    expect(gradeMove({ ...miss, after: { cp: -300 } }).grade).toBe('blunder')
  })
  it('scores mates', () => {
    expect(gradeMove({ ...base, bestBefore: { mate: 2 }, after: { cp: -100 } }).grade).toBe('blunder')
    expect(gradeMove({ ...base, bestBefore: { mate: 2 }, after: { mate: 4 } }).grade).toBe('excellent')
  })
})

describe('isSacrifice', () => {
  it('flags Bxf7+ giving up a bishop for a pawn', () => {
    // Italian-style: bishop c4 takes f7 with check, king recaptures.
    const fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5'
    expect(isSacrifice(fen, 'c4f7')).toBe(true)
  })
  it('flags grabbing a pawn with a knight that gets lost', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'
    expect(isSacrifice(fen, 'f3e5')).toBe(true)
  })
  it('does not flag an even trade', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/3PP3/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 3'
    expect(isSacrifice(fen, 'f3e5')).toBe(false)
  })
  it('does not flag a quiet developing move', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
    expect(isSacrifice(fen, 'g1f3')).toBe(false)
  })
})

describe('isRecapture', () => {
  it('detects taking back on the same square', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4N3/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 3'
    expect(isRecapture({ to: 'e5', captured: 'p' }, 'c6e5', fen)).toBe(true)
    expect(isRecapture({ to: 'e5' }, 'c6e5', fen)).toBe(false)
  })
})
