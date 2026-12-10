import { GradeChip } from './GradeBadge'
import { MiniLine } from './MiniLine'
import { SideTag } from './SideTag'
import { formatScore } from '@shared/winprob'
import { formatLine, moveNumber } from '@shared/board'
import { GRADE_COLOR, isBad } from '@shared/grading'
import type { Color, GradedMove } from '@shared/types'

/**
 * Header, best move, animated line, explanation and the best next move for one
 * graded move. `player` is the side the user plays, when known.
 */
export function MoveExplain({
  move,
  orientation,
  idPrefix,
  player
}: {
  move: GradedMove
  orientation: Color
  idPrefix: string
  player?: Color | null
}) {
  const bad = isBad(move.grade)
  const best = move.lines[0]
  const showBest = move.bestUci && move.bestUci !== move.uci && best
  const line = bad
    ? { fen: move.fenAfter, uci: move.refutation?.uci ?? [] }
    : { fen: move.fenBefore, uci: [move.uci, ...(move.refutation?.uci ?? [])] }
  const mate = move.san.endsWith('#')
  const next = !mate && move.refutation?.san.length ? move.refutation : null
  const nextColor: Color = move.color === 'w' ? 'b' : 'w'
  const nextLabel = player ? (nextColor === player ? 'Your best move now' : 'Their best reply') : `Best for ${nextColor === 'w' ? 'White' : 'Black'} now`

  return (
    <div className="move-explain fade-in">
      <div className="mx-head">
        <SideTag color={move.color} player={player} />
        <span className="mx-san">{move.san}</span>
        <span className="mx-num">move {moveNumber(move.fenBefore)}</span>
        <span className="mx-eval">
          {formatScore(move.evalBefore)} → {mate ? '#' : formatScore(move.evalAfter)}
        </span>
      </div>
      <div className="mx-grade">
        <GradeChip grade={move.grade} />
      </div>
      {showBest ? (
        <div className="mx-best">
          Best was <strong>{best.san[0]}</strong> ({formatScore(best.score)})
          <span className="mx-line"> {formatLine(move.fenBefore, best.san, 4)}</span>
        </div>
      ) : null}
      {line.uci.length ? (
        <MiniLine
          id={`${idPrefix}-mini-${move.ply}`}
          fen={line.fen}
          uci={line.uci}
          orientation={orientation}
          firstColor={bad ? GRADE_COLOR[move.grade] : GRADE_COLOR.best}
        />
      ) : null}
      <p className="mx-text">{move.explanation}</p>
      {next ? (
        <div className="mx-next">
          <span className="mx-next-label">{nextLabel}</span>
          <strong>{next.san[0]}</strong> ({formatScore(next.score)})
          <span className="mx-line"> {formatLine(move.fenAfter, next.san, 4)}</span>
        </div>
      ) : null}
    </div>
  )
}
