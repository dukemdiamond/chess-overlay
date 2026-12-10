import { Chess } from 'chess.js'
import { opposite, uciLineToSan, uciToMove } from './board'
import { explainMove } from './explain'
import { gradeMove, isBad, isRecapture, isSacrifice } from './grading'
import { detectMotifs } from './motifs'
import { isBookPosition, openingAt } from './openings'
import { gameAccuracyFrom, terminalScore, whiteWin, winFor } from './winprob'
import type { Analysis, Color, EngineLine, GradedMove, SanLine, Score } from './types'

export interface PrevMoveInfo {
  /** Win% the previous mover lost. */
  loss: number
  /** Win% of the side now to move, before the previous move. */
  winBeforeForNextMover: number
  to: string
  captured?: string
}

export interface ReviewInput {
  ply: number
  fenBefore: string
  uci: string
  /** MultiPV analysis of `fenBefore`. */
  before: Analysis
  /** Analysis of the position after the move, if one was run. */
  after: Analysis | null
  prev?: PrevMoveInfo
}

function toSanLine(fen: string, line: Pick<EngineLine, 'pv' | 'score'>): SanLine {
  const san = uciLineToSan(fen, line.pv)
  return { san, uci: line.pv.slice(0, san.length), score: line.score }
}

/** Result of the game if `fen` is a finished position. */
export function terminalResult(chess: Chess): '1-0' | '0-1' | '1/2-1/2' | null {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? '0-1' : '1-0'
  if (chess.isDraw() || chess.isStalemate()) return '1/2-1/2'
  return null
}

/** Grades one move from engine analysis of the positions before and after it. */
export function reviewMove(input: ReviewInput): GradedMove {
  const { fenBefore, uci, before, after, ply } = input
  const chess = new Chess(fenBefore)
  const mover = chess.turn() as Color
  const legalMoveCount = chess.moves().length
  const played = chess.move(uciToMove(uci))
  const fenAfter = chess.fen()
  const terminal = terminalResult(chess)

  const top = before.lines[0]
  const playedLine = before.lines.find((l) => l.pv[0] === uci)
  const playedIsTop = top?.pv[0] === uci
  const bestBefore: Score = top?.score ?? { cp: 0 }

  let afterScore: Score
  if (terminal) afterScore = terminalScore(terminal)
  else if (playedIsTop) afterScore = bestBefore
  else if (after?.lines[0]) afterScore = after.lines[0].score
  else if (playedLine) afterScore = playedLine.score
  else afterScore = bestBefore

  const isBook = ply < 40 && isBookPosition(fenAfter)
  const recapture = isRecapture(input.prev ? { to: input.prev.to, captured: input.prev.captured } : null, uci, fenBefore)
  const base = {
    mover,
    bestBefore,
    after: afterScore,
    secondBefore: before.lines[1]?.score,
    playedIsTop,
    isBook,
    isSacrifice: false,
    isRecapture: recapture,
    legalMoveCount,
    deliversMate: chess.isCheckmate(),
    prevOpponentLoss: input.prev?.loss,
    winBeforeOpponentMove: input.prev?.winBeforeForNextMover
  }
  let graded = gradeMove(base)
  if ((graded.grade === 'best' || graded.grade === 'excellent' || graded.grade === 'great') && !terminal) {
    if (isSacrifice(fenBefore, uci)) graded = gradeMove({ ...base, isSacrifice: true })
  }

  const lines = before.lines.map((l) => toSanLine(fenBefore, l))
  let refutation: SanLine | null = null
  if (!terminal) {
    if (after?.lines[0] && !playedIsTop) refutation = toSanLine(fenAfter, after.lines[0])
    else if (playedLine) refutation = toSanLine(fenAfter, { pv: playedLine.pv.slice(1), score: playedLine.score })
    else if (after?.lines[0]) refutation = toSanLine(fenAfter, after.lines[0])
  }

  const bad = isBad(graded.grade)
  const motifs = bad
    ? refutation
      ? detectMotifs(fenAfter, refutation.uci, { by: opposite(mover), score: refutation.score })
      : []
    : detectMotifs(fenBefore, [uci, ...(refutation?.uci ?? [])], { by: mover, score: afterScore })
  const bestMotifs =
    (bad || graded.grade === 'miss') && top && !playedIsTop
      ? detectMotifs(fenBefore, top.pv, { by: mover, score: top.score })
      : undefined

  const best = top ? lines[0] : null
  const secondBestLoss = before.lines[1] ? graded.winBefore - winFor(before.lines[1].score, mover) : undefined
  const explanation = explainMove({
    grade: graded.grade,
    san: played.san,
    motifs,
    bestMotifs,
    best: playedIsTop ? null : best,
    openingName: openingAt(fenAfter)?.name ?? null,
    secondBestLoss,
    fenBefore,
    recapture
  })

  return {
    ply,
    san: played.san,
    uci,
    color: mover,
    fenBefore,
    fenAfter,
    evalBefore: bestBefore,
    evalAfter: afterScore,
    bestUci: top?.pv[0] ?? null,
    bestSan: best?.san[0] ?? null,
    loss: graded.loss,
    accuracy: graded.accuracy,
    grade: graded.grade,
    lines,
    refutation,
    motifs,
    explanation,
    depth: Math.min(before.depth, after?.depth ?? before.depth)
  }
}

/** Info about a graded move that the next move's grading needs. */
export function prevInfo(move: GradedMove): PrevMoveInfo {
  const winBeforeForMover = winFor(move.evalBefore, move.color)
  const captured = new Chess(move.fenBefore).get(move.uci.slice(2, 4) as never)
  return {
    loss: move.loss,
    winBeforeForNextMover: 100 - winBeforeForMover,
    to: move.uci.slice(2, 4),
    captured: captured ? captured.type : undefined
  }
}

export type Analyse = (fen: string) => Promise<Analysis>

/**
 * Reviews a whole game. `analyse` must return MultiPV analysis; each position is
 * analysed once and reused as the "after" of the previous move.
 */
export async function reviewGame(
  initialFen: string,
  ucis: string[],
  analyse: Analyse,
  onMove?: (move: GradedMove, index: number) => void
): Promise<GradedMove[]> {
  const chess = new Chess(initialFen)
  const fens = [chess.fen()]
  for (const u of ucis) {
    chess.move(uciToMove(u))
    fens.push(chess.fen())
  }
  const analyses: (Analysis | null)[] = []
  const get = async (i: number): Promise<Analysis | null> => {
    if (analyses[i] !== undefined) return analyses[i]
    const c = new Chess(fens[i])
    analyses[i] = terminalResult(c) ? null : await analyse(fens[i])
    return analyses[i]
  }
  const out: GradedMove[] = []
  for (let i = 0; i < ucis.length; i++) {
    const before = await get(i)
    if (!before) break
    const after = await get(i + 1)
    const move = reviewMove({
      ply: i,
      fenBefore: fens[i],
      uci: ucis[i],
      before,
      after,
      prev: out.length ? prevInfo(out[out.length - 1]) : undefined
    })
    out.push(move)
    onMove?.(move, i)
  }
  return out
}

/** Accuracy for both sides from graded moves. */
export function accuracies(moves: GradedMove[]): { w: number | null; b: number | null } {
  if (!moves.length) return { w: null, b: null }
  const wins = [whiteWin(moves[0].evalBefore), ...moves.map((m) => whiteWin(m.evalAfter))]
  const first = moves[0].color
  return { w: gameAccuracyFrom(wins, 'w', first), b: gameAccuracyFrom(wins, 'b', first) }
}
