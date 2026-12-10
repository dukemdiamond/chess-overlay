import { describe, expect, it } from 'vitest'
import { formatScore, gameAccuracy, moveAccuracy, whiteWin, winFor, winPercentFromCp } from '@shared/winprob'

describe('win%', () => {
  it('is 50 at equality and symmetric', () => {
    expect(winPercentFromCp(0)).toBeCloseTo(50)
    expect(winPercentFromCp(300) + winPercentFromCp(-300)).toBeCloseTo(100)
  })
  it('matches the lichess curve', () => {
    expect(winPercentFromCp(100)).toBeCloseTo(59.1, 1)
    expect(winPercentFromCp(-350)).toBeCloseTo(21.6, 1)
  })
  it('maps mate to 0 or 100 and flips for black', () => {
    expect(whiteWin({ mate: 3 })).toBe(100)
    expect(whiteWin({ mate: -1 })).toBe(0)
    expect(winFor({ cp: 100 }, 'b')).toBeCloseTo(40.9, 1)
  })
})

describe('accuracy', () => {
  it('gives ~100 for no loss and drops with loss', () => {
    expect(moveAccuracy(60, 60)).toBe(100)
    expect(moveAccuracy(60, 40)).toBeLessThan(50)
    expect(moveAccuracy(60, 0)).toBeGreaterThanOrEqual(0)
  })
  it('scores a clean game higher than a blundered one', () => {
    const clean = [50, 52, 51, 53, 52, 54, 53, 55, 54]
    const blunder = [50, 52, 51, 15, 16, 14, 15, 13, 14]
    expect(gameAccuracy(clean, 'w')!).toBeGreaterThan(90)
    expect(gameAccuracy(blunder, 'b')!).toBeGreaterThan(gameAccuracy(blunder, 'w')!)
  })
})

describe('formatScore', () => {
  it('formats pawns and mates', () => {
    expect(formatScore({ cp: 123 })).toBe('+1.2')
    expect(formatScore({ cp: -340 })).toBe('−3.4')
    expect(formatScore({ cp: 2 })).toBe('0.0')
    expect(formatScore({ mate: 3 })).toBe('M3')
    expect(formatScore({ mate: -2 })).toBe('-M2')
  })
})
