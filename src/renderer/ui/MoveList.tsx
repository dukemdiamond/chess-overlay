import { useEffect, useRef } from 'react'
import { GRADE_COLOR, GRADE_SYMBOL } from '@shared/grading'
import { fullmoveNumber } from '@shared/board'
import type { GradedMove } from '@shared/types'

/** Two-column move list with grade symbols. `selected` is a ply index, -1 for the start. */
export function MoveList({
  moves,
  selected,
  onSelect
}: {
  moves: GradedMove[]
  selected: number
  onSelect: (ply: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // scroll only the list itself; scrollIntoView would also scroll the page around it
    const box = ref.current
    const el = box?.querySelector<HTMLElement>('.mv.selected')
    if (!box || !el) return
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    if (top < box.scrollTop) box.scrollTop = top - 4
    else if (top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + el.offsetHeight - box.clientHeight + 4
  }, [selected])

  const rows: { num: number; w?: GradedMove; b?: GradedMove }[] = []
  for (const m of moves) {
    const num = fullmoveNumber(m.fenBefore)
    let row = rows[rows.length - 1]
    if (!row || row.num !== num || (m.color === 'w' && row.w)) {
      row = { num }
      rows.push(row)
    }
    row[m.color] = m
  }

  const cell = (m?: GradedMove) =>
    m ? (
      <button className={`mv ${m.ply === selected ? 'selected' : ''}`} onClick={() => onSelect(m.ply)}>
        <span className="mv-san">{m.san}</span>
        {['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder', 'book'].includes(m.grade) ? (
          <span className="mv-sym" style={{ color: GRADE_COLOR[m.grade] }}>
            {GRADE_SYMBOL[m.grade]}
          </span>
        ) : null}
      </button>
    ) : (
      <span className="mv empty" />
    )

  return (
    <div className="move-list" ref={ref}>
      {rows.map((r) => (
        <div className="mv-row" key={`${r.num}-${r.w?.ply ?? r.b?.ply}`}>
          <span className="mv-num">{r.num}.</span>
          {cell(r.w)}
          {r.b ? cell(r.b) : <span className="mv empty" />}
        </div>
      ))}
    </div>
  )
}
