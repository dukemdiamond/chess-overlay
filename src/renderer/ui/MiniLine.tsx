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

/** Plays a line on a small board in a loop: 700 ms per ply, pause on hover, click to toggle. */
export function MiniLine({
  id,
  fen,
  uci,
  orientation,
  firstColor = '#ca3431',
  msPerPly = 700
}: {
  id: string
  fen: string
  uci: string[]
  orientation: Color
  firstColor?: string
  msPerPly?: number
}) {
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
  }, [fen, uci])
  const [i, setI] = useState(0)
  const [hover, setHover] = useState(false)
  const [paused, setPaused] = useState(false)

  useEffect(() => setI(0), [frames])
  useEffect(() => {
    if (hover || paused || frames.length < 2) return
    const atEnd = i >= frames.length - 1
    const t = setTimeout(() => setI(atEnd ? 0 : i + 1), atEnd ? msPerPly * 2 : i === 0 ? msPerPly * 1.2 : msPerPly)
    return () => clearTimeout(t)
  }, [i, hover, paused, frames, msPerPly])

  const f = frames[Math.min(i, frames.length - 1)]
  const arrows = f.from && f.to ? [{ startSquare: f.from, endSquare: f.to, color: i === 1 ? firstColor : 'rgba(255,170,0,0.8)' }] : []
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
      <Board id={id} fen={f.fen} orientation={orientation} lastMove={f.from ? { from: f.from, to: f.to! } : null} arrows={arrows} showNotation={false} animationMs={220} />
      <div className="mini-dots">
        {frames.map((_, k) => (
          <span key={k} className={k === i ? 'on' : ''} />
        ))}
      </div>
    </div>
  )
}
