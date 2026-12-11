import { useMemo } from 'react'
import { GradeChip } from './GradeBadge'
import { MiniLine } from './MiniLine'
import { CopyButton } from './CopyButton'
import { SideTag } from './SideTag'
import { formatScore } from '@shared/winprob'
import { formatLine } from '@shared/board'
import { GRADE_COLOR, isBad } from '@shared/grading'
import { betterMoveReason } from '@shared/explain'
import type { Color, GradedMove } from '@shared/types'

export interface ExplainParts {
  /** "Better: X" when the move wasn't the best. */
  better?: boolean
  /** The animated line on a small board. */
  line?: boolean
  /** The one-sentence explanation. */
  text?: boolean
}

/** One graded move: who played it, the grade, the better move, the line and a short explanation. */
export function MoveExplain({
  move,
  orientation,
  idPrefix,
  player,
  show = {},
  eloCap = null,
  lineBoard
}: {
  move: GradedMove
  orientation: Color
  idPrefix: string
  player?: Color | null
  show?: ExplainParts
  /** The mode's Elo cap: suggest the capped engine's move, never the best one. */
  eloCap?: number | null
  /** Adds a switch that turns the animated board for the line on and off. The moves stay listed. */
  lineBoard?: { on: boolean; set: (on: boolean) => void }
}) {
  const { better = true, line: showLine = true, text = true } = show
  const bad = isBad(move.grade)
  const best = move.lines[0]
  // book and top moves have nothing better worth showing
  const showBetter = better && !['book', 'best', 'brilliant', 'great'].includes(move.grade) && move.bestUci && move.bestUci !== move.uci && best
  const line = bad
    ? { fen: move.fenAfter, uci: move.refutation?.uci ?? [], san: move.refutation?.san ?? [] }
    : { fen: move.fenBefore, uci: [move.uci, ...(move.refutation?.uci ?? [])], san: [move.san, ...(move.refutation?.san ?? [])] }
  const mate = move.san.endsWith('#')
  // Why the suggested move is better, e.g. "It develops the knight and controls the center."
  const capped = eloCap ? move.capped : undefined
  const why = useMemo(() => {
    if (capped) return betterMoveReason(move.fenBefore, { san: [capped.san], uci: [capped.uci] })
    return showBetter ? betterMoveReason(move.fenBefore, best, move.grade) : ''
  }, [move.fenBefore, move.grade, best, capped, showBetter])

  return (
    <div className="move-explain fade-in">
      <div className="mx-head">
        <SideTag color={move.color} player={player} />
        <span className="mx-san">{move.san}</span>
        <span className="mx-eval">
          {formatScore(move.evalBefore)} → {mate ? '#' : formatScore(move.evalAfter)}
        </span>
      </div>
      <GradeChip grade={move.grade} />
      {/* the board comes before the lines that come and go, so it stays put from move to move */}
      {showLine && line.uci.length ? (
        <div className="mx-line-box">
          {lineBoard?.on !== false ? (
            <MiniLine
              id={`${idPrefix}-mini`}
              fen={line.fen}
              uci={line.uci}
              orientation={orientation}
              firstColor={bad ? GRADE_COLOR[move.grade] : GRADE_COLOR.best}
            />
          ) : null}
          <div className="mx-line-row">
            <span className="mx-line">{formatLine(line.fen, line.san.slice(0, 8))}</span>
            <CopyButton text={formatLine(line.fen, line.san.slice(0, 8))} label="Copy these moves" />
            {lineBoard ? (
              <label className="mx-board-toggle">
                <span>Board</span>
                <button
                  role="switch"
                  aria-checked={lineBoard.on}
                  data-tip={lineBoard.on ? 'Hide the board that plays the line' : 'Play the line on a board'}
                  className={`st-switch small ${lineBoard.on ? 'on' : ''}`}
                  onClick={() => lineBoard.set(!lineBoard.on)}
                >
                  <span />
                </button>
              </label>
            ) : null}
          </div>
        </div>
      ) : null}
      {eloCap ? (
        better && move.capped ? (
          <div className="mx-better">
            Better at {move.capped.elo}: <strong>{move.capped.san}</strong>
            {why ? `. ${why}` : null}
          </div>
        ) : null
      ) : showBetter ? (
        <div className="mx-better">
          Better: <strong>{best.san[0]}</strong>
          {why ? `. ${why}` : null}
        </div>
      ) : null}
      {text && move.explanation ? <p className="mx-text">{move.explanation}</p> : null}
    </div>
  )
}
