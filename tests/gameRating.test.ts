import { describe, expect, it } from 'vitest'
import {
  GAME_RATING_MAX,
  GAME_RATING_MIN,
  GAME_RATING_MIN_MOVES,
  GAME_RATING_STEP,
  GAME_RATING_TABLE,
  gameRating,
  ratingCurve
} from '@shared/gameRating'

describe('game rating', () => {
  it('never goes down as accuracy goes up', () => {
    let prevCurve = -Infinity
    let prev = -Infinity
    for (let acc = 0; acc <= 100; acc += 0.1) {
      const c = ratingCurve(acc)
      const r = gameRating(acc, 40)!
      expect(c).toBeGreaterThanOrEqual(prevCurve)
      expect(r).toBeGreaterThanOrEqual(prev)
      prevCurve = c
      prev = r
    }
  })

  it('has a table that rises in both columns', () => {
    for (let i = 1; i < GAME_RATING_TABLE.length; i++) {
      expect(GAME_RATING_TABLE[i][0]).toBeGreaterThan(GAME_RATING_TABLE[i - 1][0])
      expect(GAME_RATING_TABLE[i][1]).toBeGreaterThan(GAME_RATING_TABLE[i - 1][1])
    }
  })

  it('stays between 100 and 3000 and lands on steps of 50', () => {
    for (const acc of [0, 10, 50, 71.9, 72, 80.3, 84.21, 90, 95, 99.9, 100, 150, -5]) {
      const r = gameRating(acc, 40)!
      expect(r).toBeGreaterThanOrEqual(GAME_RATING_MIN)
      expect(r).toBeLessThanOrEqual(GAME_RATING_MAX)
      expect(r % GAME_RATING_STEP).toBe(0)
    }
    expect(gameRating(0, 40)).toBe(100)
    expect(gameRating(100, 40)).toBe(3000)
  })

  it('puts typical accuracies near the ratings that play them', () => {
    // lichess-formula median accuracy per rating band (see gameRating.ts)
    expect(gameRating(81.8, 40)).toBe(1050)
    expect(gameRating(84.9, 40)).toBe(1600)
    expect(gameRating(87.5, 40)).toBe(2050)
    expect(gameRating(90.4, 40)).toBe(2450)
  })

  it('gives nothing without an accuracy or with too few moves', () => {
    expect(gameRating(null, 40)).toBeNull()
    expect(gameRating(Number.NaN, 40)).toBeNull()
    expect(gameRating(90, GAME_RATING_MIN_MOVES - 1)).toBeNull()
    expect(gameRating(90, GAME_RATING_MIN_MOVES)).not.toBeNull()
  })
})
