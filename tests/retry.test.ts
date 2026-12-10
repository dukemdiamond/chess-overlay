import { describe, expect, it } from 'vitest'
import { judgeRetry, nextMatching } from '@shared/retry'

describe('judgeRetry', () => {
  it('accepts the engine move and near-equal moves', () => {
    expect(judgeRetry('w', { cp: 120 }, { cp: -300 }, true)).toBe('best')
    expect(judgeRetry('w', { cp: 120 }, { cp: 110 }, false)).toBe('best')
    expect(judgeRetry('w', { cp: 120 }, { cp: 80 }, false)).toBe('good')
    expect(judgeRetry('w', { cp: 120 }, { cp: -150 }, false)).toBe('worse')
  })

  it('reads scores from the mover side', () => {
    expect(judgeRetry('b', { cp: -200 }, { cp: -190 }, false)).toBe('best')
    expect(judgeRetry('b', { cp: -200 }, { cp: 100 }, false)).toBe('worse')
    expect(judgeRetry('b', { mate: -3 }, { mate: -2 }, false)).toBe('best')
  })
})

describe('nextMatching', () => {
  const moves = [
    { color: 'w' as const, grade: 'best' },
    { color: 'b' as const, grade: 'blunder' },
    { color: 'w' as const, grade: 'mistake' },
    { color: 'b' as const, grade: 'best' },
    { color: 'w' as const, grade: 'mistake' }
  ]
  it('finds the next move of that side and grade, wrapping around', () => {
    expect(nextMatching(moves, -1, 'w', ['mistake'])).toBe(2)
    expect(nextMatching(moves, 2, 'w', ['mistake'])).toBe(4)
    expect(nextMatching(moves, 4, 'w', ['mistake'])).toBe(2)
    expect(nextMatching(moves, 0, 'b', ['blunder'])).toBe(1)
    expect(nextMatching(moves, 0, 'b', ['great'])).toBe(-1)
  })
})
