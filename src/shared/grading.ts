import { Chess } from 'chess.js'
import { hangingPieces, loadChess, opposite, uciToMove, VALUE, pieceAt } from './board'
import { GRADING } from './grading.config'
import { moveAccuracy, winFor } from './winprob'
import type { Color, Grade, Score } from './types'

export interface GradeInput {
  mover: Color
  /** Eval of the best line before the move (White POV). */
  bestBefore: Score
  /** Eval after the played move (White POV). */
  after: Score
  /** Eval of the second-best line before the move, if the engine gave one. */
  secondBefore?: Score
  playedIsTop: boolean
  isBook: boolean
  isSacrifice: boolean
  isRecapture: boolean
  legalMoveCount: number
  /** The move checkmates. */
  deliversMate?: boolean
  /** Win% the opponent lost with their previous move. */
  prevOpponentLoss?: number
  /** Mover's win% before the opponent's previous move. */
  winBeforeOpponentMove?: number
}

export interface GradeResult {
  grade: Grade
  loss: number
  accuracy: number
  winBefore: number
  winAfter: number
}

export function gradeMove(input: GradeInput): GradeResult {
  const winBefore = winFor(input.bestBefore, input.mover)
  const winAfter = winFor(input.after, input.mover)
  const loss = input.playedIsTop ? 0 : Math.max(0, winBefore - winAfter)
  const accuracy = moveAccuracy(winBefore, input.playedIsTop ? winBefore : winAfter)
  const result = (grade: Grade): GradeResult => ({ grade, loss, accuracy, winBefore, winAfter })
  const g = GRADING

  if (input.legalMoveCount === 1 || input.deliversMate) return result('best')
  if (input.isBook && loss < g.bookMaxLoss) return result('book')

  if (input.playedIsTop || loss < g.excellent) {
    if (
      input.isSacrifice &&
      winBefore < g.brilliantMaxWinBefore &&
      winAfter >= g.brilliantMinWinAfter
    ) {
      return result('brilliant')
    }
    if (input.playedIsTop && input.secondBefore && !input.isRecapture) {
      const gap = winBefore - winFor(input.secondBefore, input.mover)
      if (gap >= g.greatGap) return result('great')
    }
    return result(input.playedIsTop ? 'best' : 'excellent')
  }

  if (loss < g.good) return result('good')

  if (
    loss >= g.inaccuracy &&
    input.prevOpponentLoss !== undefined &&
    input.prevOpponentLoss >= g.missOpponentLoss &&
    input.winBeforeOpponentMove !== undefined &&
    winAfter >= input.winBeforeOpponentMove - g.missTolerance
  ) {
    return result('miss')
  }

  if (loss < g.inaccuracy) return result('inaccuracy')
  if (loss < g.mistake) return result('mistake')
  return result('blunder')
}

/**
 * True if the move leaves a piece (knight or better) that the opponent can win,
 * the piece wasn't already loose before the move, and the material given up is
 * at least `GRADING.sacrificeMin` more than what the move captured.
 */
export function isSacrifice(fenBefore: string, uci: string): boolean {
  const chess = new Chess(fenBefore)
  const mover = chess.turn()
  const { from, to } = uciToMove(uci)
  const captured = pieceAt(chess, to)
  let capturedValue = captured ? VALUE[captured.type] : 0
  let fenAfter: string
  try {
    const m = chess.move(uciToMove(uci))
    if (m.isEnPassant()) capturedValue = 1
    fenAfter = chess.fen()
  } catch {
    return false
  }
  if (chess.isCheckmate()) return false

  const loseBefore = new Map(
    hangingPieces(flipTurn(fenBefore), mover, 3).map((h) => [h.sq as string, h.gain])
  )
  for (const h of hangingPieces(fenAfter, mover, 3)) {
    const prior = h.sq === to ? loseBefore.get(from) : loseBefore.get(h.sq)
    if (prior !== undefined && prior >= h.gain) continue
    if (h.gain - capturedValue >= GRADING.sacrificeMin) return true
  }
  return false
}

/** True when the move captures on the square where the opponent just captured. */
export function isRecapture(lastMove: { to: string; captured?: string } | null, uci: string, fenBefore: string): boolean {
  if (!lastMove?.captured) return false
  const { to } = uciToMove(uci)
  if (to !== lastMove.to) return false
  return Boolean(pieceAt(loadChess(fenBefore), to))
}

function flipTurn(fen: string): string {
  const parts = fen.split(' ')
  parts[1] = parts[1] === 'w' ? 'b' : 'w'
  parts[3] = '-'
  return parts.join(' ')
}

export const GRADE_ORDER: Grade[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder'
]

export const GRADE_LABEL: Record<Grade, string> = {
  brilliant: 'Brilliant',
  great: 'Great',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  book: 'Book',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  miss: 'Miss',
  blunder: 'Blunder'
}

export const GRADE_SYMBOL: Record<Grade, string> = {
  brilliant: '!!',
  great: '!',
  best: '★',
  excellent: '✓',
  good: '✓',
  book: '≡',
  inaccuracy: '?!',
  mistake: '?',
  miss: '×',
  blunder: '??'
}

export const GRADE_COLOR: Record<Grade, string> = {
  brilliant: '#1baca6',
  great: '#5c8bb0',
  best: '#81b64c',
  excellent: '#81b64c',
  good: '#95b776',
  book: '#a88865',
  inaccuracy: '#f7c631',
  mistake: '#e58f2a',
  miss: '#ee6b55',
  blunder: '#ca3431'
}

/** NAG codes for PGN export. */
export const GRADE_NAG: Partial<Record<Grade, string>> = {
  brilliant: '$3',
  great: '$1',
  inaccuracy: '$6',
  mistake: '$2',
  miss: '$2',
  blunder: '$4'
}

export function isBad(grade: Grade): boolean {
  return grade === 'inaccuracy' || grade === 'mistake' || grade === 'miss' || grade === 'blunder'
}

export { opposite }
