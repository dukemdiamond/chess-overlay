/** Grading thresholds, in win% points. Tune here only. */
export const GRADING = {
  excellent: 2,
  good: 5,
  inaccuracy: 10,
  mistake: 20,
  /** Only-move gap between best and second-best line for "Great". */
  greatGap: 10,
  brilliantMaxWinBefore: 90,
  brilliantMinWinAfter: 50,
  /** Material (pawns) given up beyond what was captured to count as a sacrifice. */
  sacrificeMin: 2,
  bookMaxLoss: 10,
  missOpponentLoss: 10,
  missTolerance: 5
} as const
