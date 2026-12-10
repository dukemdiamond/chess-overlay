import { GRADE_COLOR, GRADE_LABEL, GRADE_SYMBOL } from '@shared/grading'
import type { Grade } from '@shared/types'

export function GradeBadge({ grade, size = 20, title }: { grade: Grade; size?: number; title?: string }) {
  return (
    <span
      className="grade-badge"
      title={title ?? GRADE_LABEL[grade]}
      style={{
        width: size,
        height: size,
        background: GRADE_COLOR[grade],
        fontSize: Math.max(9, Math.round(size * 0.5))
      }}
    >
      {GRADE_SYMBOL[grade]}
    </span>
  )
}

export function GradeChip({ grade }: { grade: Grade }) {
  return (
    <span className="grade-chip" style={{ color: GRADE_COLOR[grade] }}>
      <GradeBadge grade={grade} size={16} />
      {GRADE_LABEL[grade]}
    </span>
  )
}
