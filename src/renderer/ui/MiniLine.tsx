import { useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import { Board } from './Board'
import { uciToMove } from '@shared/board'
import type { Color } from '@shared/types'

interface Frame {
  fen: string
  from?: string
  to?: string
}

/** Plays a line on a small board in a loop: 0.9 s per ply, pause on hover, click to toggle. */
export function MiniLine({
  id,
  fen,
  uci,
  orientation,
  firstColor = '#ca3431',
  msPerPly = 900
}: {
  id: string
  fen: string
  uci: string[]
  orientation: Color
  firstColor?: string
  msPerPly?: number
}) {
  // keyed on the moves' text: callers build a new array each render, and a new
  // array must not restart the line (the panel re-renders on every eval update)
  const key = `${fen}|${uci.slice(0, 8).join(' ')}`
  const frames = useMemo<Frame[]>(() => {
    const chess = new Chess(fen)
    const out: Frame[] = [{ fen }]
    for (const u of uci.slice(0, 8)) {
      try {
        const m = chess.move(uciToMove(u))
        out.push({ fen: chess.fen(), from: m.from, to: m.to })
      } catch {
        break
      }
    }
    return out
  }, [key])
  // the frame index belongs to one line; a new line starts at its first frame on the same render
  const [pos, setPos] = useState({ key, i: 0 })
  const i = pos.key === key ? pos.i : 0
  const setI = (next: number | ((v: number) => number)) =>
    setPos((p) => {
      const cur = p.key === key ? p.i : 0
      return { key, i: typeof next === 'function' ? next(cur) : next }
    })
  const [hover, setHover] = useState(false)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (hover || paused || frames.length < 2) return
    const atEnd = i >= frames.length - 1
    const t = setTimeout(() => setI(atEnd ? 0 : i + 1), atEnd ? msPerPly * 2 : i === 0 ? msPerPly * 1.2 : msPerPly)
    return () => clearTimeout(t)
  }, [i, hover, paused, frames, msPerPly])

  const f = frames[Math.min(i, frames.length - 1)]
  // stable props, so an unrelated re-render doesn't redraw the board
  const arrows = useMemo(
    () => (f.from && f.to ? [{ startSquare: f.from, endSquare: f.to, color: i === 1 ? firstColor : 'rgba(255,170,0,0.8)' }] : []),
    [f, i, firstColor]
  )
  const lastMove = useMemo(() => (f.from && f.to ? { from: f.from, to: f.to } : null), [f])
  return (
    <div
      className="mini-line"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => setPaused((p) => !p)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') setI((v) => Math.min(frames.length - 1, v + 1))
        if (e.key === 'ArrowLeft') setI((v) => Math.max(0, v - 1))
      }}
      tabIndex={0}
    >
      <Board id={id} fen={f.fen} orientation={orientation} lastMove={lastMove} arrows={arrows} showNotation={false} animationMs={220} />
      <div className="mini-progress">
        <span style={{ width: `${frames.length > 1 ? (i / (frames.length - 1)) * 100 : 0}%` }} />
      </div>
    </div>
  )
}
