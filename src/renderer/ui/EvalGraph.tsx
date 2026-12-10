import { GRADE_COLOR, isBad } from '@shared/grading'
import { whiteWin } from '@shared/winprob'
import type { GradedMove } from '@shared/types'

/** White win% across the game. Click to jump to a move. */
export function EvalGraph({
  moves,
  selected,
  onSelect,
  height = 84
}: {
  moves: GradedMove[]
  selected: number
  onSelect: (ply: number) => void
  height?: number
}) {
  const width = 600
  if (!moves.length) return <div className="eval-graph empty" style={{ height }} />
  const pts = [whiteWin(moves[0].evalBefore), ...moves.map((m) => whiteWin(m.evalAfter))]
  const step = width / Math.max(1, pts.length - 1)
  const y = (w: number) => height - (w / 100) * height
  const path = pts.map((w, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${y(w).toFixed(1)}`).join(' ')
  const area = `${path} L${width},${height} L0,${height} Z`
  const sx = (ply: number) => (ply + 1) * step

  return (
    <svg
      className="eval-graph"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{ height }}
      onClick={(e) => {
        const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
        const x = ((e.clientX - rect.left) / rect.width) * width
        onSelect(Math.max(-1, Math.min(moves.length - 1, Math.round(x / step) - 1)))
      }}
    >
      <rect x="0" y="0" width={width} height={height} className="eg-bg" />
      <path d={area} className="eg-area" />
      <line x1="0" x2={width} y1={height / 2} y2={height / 2} className="eg-mid" />
      {moves.map((m) =>
        isBad(m.grade) && m.grade !== 'inaccuracy' ? (
          <circle key={m.ply} cx={sx(m.ply)} cy={y(whiteWin(m.evalAfter))} r={3.2} fill={GRADE_COLOR[m.grade]} />
        ) : null
      )}
      {selected >= -1 ? <line x1={sx(selected)} x2={sx(selected)} y1={0} y2={height} className="eg-cursor" /> : null}
    </svg>
  )
}
