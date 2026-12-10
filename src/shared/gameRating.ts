/**
 * Game rating: a rough rating for how well one side played one game, worked out
 * from that side's accuracy. It is like chess.com's "Game Rating" in Game
 * Review, but it is not that number and not anyone's real rating.
 *
 * How the mapping was chosen:
 * - chess.com does not publish its formula. Its help article says Game Rating
 *   compares "the quality of your moves to what is expected from a player at
 *   your rating level" (support.chess.com/en/articles/10773754). Lichess
 *   estimates no rating from accuracy or ACPL.
 * - Our accuracy is the lichess formula (see winprob.ts). The best public data
 *   for that formula is the median game accuracy per rating band in 981k games
 *   from the September 2025 lichess open database
 *   (trychessgoat.com/improve/good-accuracy-by-rating). Medians run from about
 *   78% at 500-599 to 91% at 2400-2499 and 2600+, rising 0.5-0.8 points per
 *   100 rating points.
 * - The table below runs through those medians (blitz and rapid averaged) and
 *   is extended in a straight line past the ends of the data, under 78% and
 *   over 91%. Ratings between table points are interpolated linearly.
 *
 * Average centipawn loss is left out on purpose. Published fits of rating
 * against ACPL explain little of the spread (R² of 0.05 to 0.07 in Coulombe's
 * lichess sample), and ACPL comes from the same evaluations as accuracy.
 *
 * One game's accuracy is a noisy signal: half the games in a band fall within
 * about 10 points of accuracy. So the result is rounded to the nearest 50,
 * kept between 100 and 3000, and not given for sides with very few moves.
 */

/** [accuracy %, rating] points, both increasing. */
export const GAME_RATING_TABLE: readonly (readonly [number, number])[] = [
  [72, 100],
  [76, 400],
  [78.5, 600],
  [80, 850],
  [82, 1050],
  [83.5, 1300],
  [84.5, 1500],
  [85.5, 1700],
  [86.5, 1900],
  [88, 2100],
  [89.5, 2350],
  [91, 2550],
  [93, 2800],
  [95, 3000]
]

export const GAME_RATING_MIN = 100
export const GAME_RATING_MAX = 3000
export const GAME_RATING_STEP = 50
/** Sides with fewer moves than this get no game rating. Callers leave out book moves, which are free accuracy. */
export const GAME_RATING_MIN_MOVES = 10

/** Rating for a game accuracy (0-100), before rounding. */
export function ratingCurve(accuracy: number): number {
  const t = GAME_RATING_TABLE
  if (accuracy <= t[0][0]) return t[0][1]
  for (let i = 1; i < t.length; i++) {
    const [a1, r1] = t[i]
    if (accuracy <= a1) {
      const [a0, r0] = t[i - 1]
      return r0 + ((accuracy - a0) / (a1 - a0)) * (r1 - r0)
    }
  }
  return t[t.length - 1][1]
}

/**
 * Game rating for one side, or null when there is no accuracy or the side
 * made fewer than GAME_RATING_MIN_MOVES moves (`moves` should not count book moves).
 */
export function gameRating(accuracy: number | null, moves: number): number | null {
  if (accuracy === null || !Number.isFinite(accuracy) || moves < GAME_RATING_MIN_MOVES) return null
  const r = Math.round(ratingCurve(accuracy) / GAME_RATING_STEP) * GAME_RATING_STEP
  return Math.min(GAME_RATING_MAX, Math.max(GAME_RATING_MIN, r))
}
