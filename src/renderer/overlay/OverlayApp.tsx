import { useEffect, useState } from 'react'
import { EvalBar } from '../ui/EvalBar'
import { GradeBadge } from '../ui/GradeBadge'
import { useLive, useSettings } from '../ui/useLive'
import { EVAL_BAR_GAP, EVAL_BAR_WIDTH } from '@shared/layout'
import type { Color } from '@shared/types'
import { activeMode, showsMove } from '@shared/modes'

function useWindowSize(): { w: number; h: number } {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return size
}

/** Top-left of a square inside the board, in board pixels. */
function squareOrigin(sq: string, bottom: Color, size: number): { x: number; y: number } {
  const file = sq.charCodeAt(0) - 97
  const rank = Number(sq[1]) - 1
  const col = bottom === 'w' ? file : 7 - file
  const row = bottom === 'w' ? 7 - rank : rank
  return { x: (col * size) / 8, y: (row * size) / 8 }
}

/** Where the badge goes: on the top-right corner of the square, kept inside the window. */
function badgePosition(sq: string, bottom: Color, h: number, badge: number): { x: number; y: number } {
  const o = squareOrigin(sq, bottom, h)
  const inset = badge * 0.15
  return { x: Math.min(o.x + h / 8 - badge / 2 - inset, h - badge), y: Math.max(o.y - badge / 2 + inset, 0) }
}

/** Tells main where the badge is, so screen capture can ignore it. */
function BadgeReport({ at }: { at: { x: number; y: number; size: number } | null }) {
  const key = at ? `${Math.round(at.x)},${Math.round(at.y)},${at.size}` : ''
  useEffect(() => {
    window.api.send('overlay:badge', at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return null
}

/** Tells main where the hint highlight is, so screen capture ignores that square. */
function HintReport({ at }: { at: { x: number; y: number; size: number } | null }) {
  const key = at ? `${Math.round(at.x)},${Math.round(at.y)},${Math.round(at.size)}` : ''
  useEffect(() => {
    window.api.send('overlay:hintMask', at)
  }, [key])
  return null
}

/** Click-through layer over the board: eval bar to the left, badge on the last move, a hint square on request. */
export function OverlayApp() {
  const live = useLive()
  const settings = useSettings()
  const { h } = useWindowSize()
  const [evalSide, setEvalSide] = useState<'left' | 'right'>('left')
  useEffect(() => window.api.on('overlay:layout', (l) => setEvalSide(l.evalSide)), [])
  const [hint, setHint] = useState<{ fen: string; square: string } | null>(null)
  useEffect(() => window.api.on('overlay:hint', (h) => setHint(h)), [])
  if (!live) return null

  const bottom = live.playerColor
  const last = live.moves.at(-1)
  const view = settings ? activeMode(settings).view : null
  const showBadge =
    view?.badges !== false &&
    last &&
    last.fenAfter === live.fen &&
    (!view || showsMove(view, last.color, live.playerColor)) &&
    (settings?.badgeGrades ?? []).includes(last.grade)
  const sq = h / 8
  const badge = Math.max(16, Math.min(28, Math.round(sq * 0.28)))
  const dim = live.watch !== 'watching'
  const boardLeft = evalSide === 'left' ? EVAL_BAR_WIDTH + EVAL_BAR_GAP : 0
  const badgeAt = showBadge ? badgePosition(last.uci.slice(2, 4), bottom, h, badge) : null
  // the hint lasts until the position changes
  const hintOn = hint && live.board && hint.fen.split(' ')[0] === live.fen.split(' ')[0]
  const hintAt = hintOn ? squareOrigin(hint.square, bottom, h) : null

  return (
    <div className="overlay-root">
      {view?.evalBar !== false ? (
        <div
          className={`overlay-eval ${dim ? 'dim' : ''}`}
          style={{ width: EVAL_BAR_WIDTH, height: h, ...(evalSide === 'left' ? { left: 0 } : { left: h + EVAL_BAR_GAP }) }}
        >
          <EvalBar score={live.eval} bottom={bottom} />
        </div>
      ) : null}
      <div className="overlay-board" style={{ left: evalSide === 'left' ? EVAL_BAR_WIDTH + EVAL_BAR_GAP : 0, width: h, height: h }}>
        {showBadge && badgeAt ? (
          <span key={`${live.gameId}-${last.ply}`} className="overlay-badge" style={{ left: badgeAt.x, top: badgeAt.y }}>
            <GradeBadge grade={last.grade} size={badge} />
          </span>
        ) : null}
        {hintAt ? <span key={`${hint?.fen}-${hint?.square}`} className="overlay-hint" style={{ left: hintAt.x, top: hintAt.y, width: sq, height: sq }} /> : null}
        <BadgeReport at={badgeAt ? { x: badgeAt.x + boardLeft, y: badgeAt.y, size: badge } : null} />
        <HintReport at={hintAt ? { x: hintAt.x + boardLeft, y: hintAt.y, size: sq } : null} />
      </div>
    </div>
  )
}
