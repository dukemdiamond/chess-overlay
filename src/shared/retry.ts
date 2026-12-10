import { winFor } from './winprob'
import type { Color, Score } from './types'

export type RetryVerdict = 'best' | 'good' | 'worse'

/**
 * Judges a move tried in place of a mistake. `best` is the engine's score
 * before the mistake, `tried` the score after the new move, both White POV.
 * A move within 4% win chance of the best counts as finding it.
 */
export function judgeRetry(mover: Color, best: Score, tried: Score, isBestMove: boolean): RetryVerdict {
  if (isBestMove) return 'best'
  const lost = winFor(best, mover) - winFor(tried, mover)
  if (lost <= 1) return 'best'
  return lost <= 4 ? 'good' : 'worse'
}

/** Next move after `from` (wrapping around) by `color` with one of `grades`, or -1. */
export function nextMatching<T extends { color: Color; grade: string }>(
  moves: T[],
  from: number,
  color: Color,
  grades: readonly string[]
): number {
  for (let k = 1; k <= moves.length; k++) {
    const i = (from + k + moves.length) % moves.length
    if (moves[i].color === color && grades.includes(moves[i].grade)) return i
  }
  return -1
}
