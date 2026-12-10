import { GradeChip } from './GradeBadge'
import { MiniLine } from './MiniLine'
import { formatScore } from '@shared/winprob'
import { formatLine, numberedSan } from '@shared/board'
import { GRADE_COLOR, isBad } from '@shared/grading'
import type { Color, GradedMove } from '@shared/types'

/** Header, best move, animated line and explanation for one graded move. */
export function MoveExplain({ move, orientation, idPrefix }: { move: GradedMove; orientation: Color; idPrefix: string }) {
  const bad = isBad(move.grade)
  const best = move.lines[0]
  const showBest = move.bestUci && move.bestUci !== move.uci && best
  const line = bad
    ? { fen: move.fenAfter, uci: move.refutation?.uci ?? [] }
    : { fen: move.fenBefore, uci: [move.uci, ...(move.refutation?.uci ?? [])] }

  return (
    <div className="move-explain fade-in">
      <div className="mx-head">
        <span className="mx-san">{numberedSan(move.fenBefore, move.san)}</span>
        <GradeChip grade={move.grade} />
        <span className="mx-eval">
          {formatScore(move.evalBefore)} → {move.san.endsWith('#') ? '#' : formatScore(move.evalAfter)}
        </span>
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
    </div>
  )
}
