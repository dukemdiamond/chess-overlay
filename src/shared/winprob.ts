import type { Color, GameResult, Score } from './types'

/** Lichess win% model: centipawns (White POV) to White's winning chances, 0-100. */
export function winPercentFromCp(cp: number): number {
  const clamped = Math.max(-1000, Math.min(1000, cp))
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1)
}

/** White's winning chances for a White-POV score. */
export function whiteWin(score: Score): number {
  if ('mate' in score) return score.mate > 0 ? 100 : score.mate < 0 ? 0 : 50
  return winPercentFromCp(score.cp)
}

/** Winning chances for `color`. */
export function winFor(score: Score, color: Color): number {
  const w = whiteWin(score)
  return color === 'w' ? w : 100 - w
}

/** Lichess per-move accuracy from win% lost by the mover. */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  const diff = Math.max(0, winBefore - winAfter)
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411 + 1
  return Math.max(0, Math.min(100, raw))
}

function stdDev(xs: number[]): number {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length
  const v = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length
  return Math.sqrt(v)
}

/**
 * Lichess game accuracy for one side.
 * `whiteWins` holds White's win% for the start position and after every ply.
 */
export function gameAccuracy(whiteWins: number[], color: Color): number | null {
  if (whiteWins.length < 2) return null
  const plies = whiteWins.length - 1
  const windowSize = Math.max(2, Math.min(8, Math.floor(plies / 10)))
  const windows: number[][] = []
  const head = whiteWins.slice(0, windowSize)
  for (let i = 0; i < Math.min(windowSize, whiteWins.length) - 2; i++) windows.push(head)
  for (let i = 0; i + windowSize <= whiteWins.length; i++) windows.push(whiteWins.slice(i, i + windowSize))
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdDev(w))))

  const accs: number[] = []
  const ws: number[] = []
  for (let ply = 0; ply < plies; ply++) {
    const mover: Color = ply % 2 === 0 ? 'w' : 'b'
    if (mover !== color) continue
    const before = mover === 'w' ? whiteWins[ply] : 100 - whiteWins[ply]
    const after = mover === 'w' ? whiteWins[ply + 1] : 100 - whiteWins[ply + 1]
    accs.push(moveAccuracy(before, after))
    ws.push(weights[Math.min(ply, weights.length - 1)] ?? 1)
  }
  if (!accs.length) return null
  const weighted = accs.reduce((a, acc, i) => a + acc * ws[i], 0) / ws.reduce((a, b) => a + b, 0)
  const harmonic = accs.length / accs.reduce((a, acc) => a + 1 / Math.max(acc, 1e-3), 0)
  return (weighted + harmonic) / 2
}

/** Game accuracy where the first mover may be Black (game started from a FEN). */
export function gameAccuracyFrom(whiteWins: number[], color: Color, firstMover: Color): number | null {
  if (firstMover === 'w') return gameAccuracy(whiteWins, color)
  // Pad one neutral ply so ply parity matches White-first indexing.
  return gameAccuracy([whiteWins[0], ...whiteWins], color)
}

export function formatScore(score: Score | null, decimals = 1): string {
  if (!score) return '-'
  if ('mate' in score) {
    if (score.mate === 0) return '#'
    return score.mate > 0 ? `M${score.mate}` : `-M${-score.mate}`
  }
  const v = score.cp / 100
  if (Math.abs(v) < 0.05) return '0.0'
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(decimals)}`
}

/**
 * Score for a finished position (White POV). Checkmate is stored as mate ±1 so the
 * sign says who won; callers show "#" when they know the position is mate.
 */
export function terminalScore(result: GameResult): Score {
  if (result === '1-0') return { mate: 1 }
  if (result === '0-1') return { mate: -1 }
  return { cp: 0 }
}
