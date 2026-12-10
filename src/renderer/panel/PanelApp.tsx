import { useEffect, useRef, useState } from 'react'
import { MoveExplain } from '../ui/MoveExplain'
import { keysFor, useLive, useSelectedPly, useSettings } from '../ui/useLive'
import { numberedSan } from '@shared/board'
import { AskBox } from '../ui/AskBox'

/** Explanation panel next to the board. */
export function PanelApp() {
  const live = useLive()
  const settings = useSettings()
  const ply = useSelectedPly(live)
  const [expanded, setExpanded] = useState(true)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(
    () =>
      window.api.on('panel:scroll', ({ direction }) =>
        scroller.current?.scrollBy({ top: direction === 'up' ? -120 : 120, behavior: 'smooth' })
      ),
    []
  )
  // ⌘↵ may arrive while collapsed, before the Ask box exists; hold it until the box mounts
  const [pendingAsk, setPendingAsk] = useState(false)
  useEffect(
    () =>
      window.api.on('ask:trigger', () => {
        setExpanded(true)
        setPendingAsk(true)
      }),
    []
  )
  useEffect(() => void window.api.invoke('window:setPanelExpanded', expanded), [expanded])

  if (!live) return null
  const moves = live.moves
  const move = ply >= 0 ? moves[ply] : undefined
  const select = (p: number) => window.api.send('panel:select', { ply: p })

  return (
    <div className={`panel ${expanded ? '' : 'collapsed'}`}>
      <div className="panel-head">
        <button className="icon-btn" disabled={!move || ply <= 0} onClick={() => select(ply - 1)} title="Previous move">
          ‹
        </button>
        <span className="panel-title">
          {move ? numberedSan(move.fenBefore, move.san) : 'Move review'}
          {move && ply < moves.length - 1 ? <span className="panel-sub"> · {moves.length - 1 - ply} back</span> : null}
        </span>
        <button
          className="icon-btn"
          disabled={!move || ply >= moves.length - 1}
          onClick={() => select(ply + 1)}
          title="Next move"
        >
          ›
        </button>
        <span className="pill-spacer" />
        <button className="icon-btn" onClick={() => setExpanded((e) => !e)} title={expanded ? 'Collapse' : 'Expand'}>
          {expanded ? '–' : '+'}
        </button>
      </div>
      {expanded ? (
        <>
          <div className="panel-body" ref={scroller}>
            {move ? (
              <MoveExplain key={`${live.gameId}-${move.ply}`} move={move} orientation={live.playerColor} idPrefix="panel" />
            ) : (
              <p className="panel-hint">
                {live.watch === 'waiting-for-start'
                  ? 'Start a new game. The overlay learns what this board’s pieces look like from the starting position.'
                  : 'Moves show up here as they are played.'}
              </p>
            )}
            {move ? (
              <AskBox
                gameId={live.gameId}
                move={move}
                autoAsk={pendingAsk}
                onAutoAsked={() => setPendingAsk(false)}
                askKeys={keysFor(settings, 'askWhy')}
              />
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  )
}
