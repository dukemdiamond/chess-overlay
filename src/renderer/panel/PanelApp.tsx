import { useEffect, useRef, useState } from 'react'
import { MoveExplain } from '../ui/MoveExplain'
import { keysFor, useLive, useSelectedPly, useSettings } from '../ui/useLive'
import { moveNumber } from '@shared/board'
import { SideTag } from '../ui/SideTag'
import { ErrorBoundary } from '../ui/ErrorBoundary'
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
  const [pendingAsk, setPendingAsk] = useState<{ question?: string } | null>(null)
  useEffect(
    () =>
      window.api.on('ask:trigger', (req) => {
        setExpanded(true)
        setPendingAsk(req)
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
      <div className="panel-head" onDoubleClick={() => void window.api.invoke('window:resetPanel')} title="Drag to move. Double-click to put it back next to the board.">
        <button className="icon-btn" disabled={!move || ply <= 0} onClick={() => select(ply - 1)} title="Previous move">
          ‹
        </button>
        <span className="panel-title">
          {/* collapsed, the header is all that shows, so it names the move; open, the card below does */}
          {move && !expanded ? (
            <>
              <SideTag color={move.color} player={live.playerColor} />
              <span>
                {move.san} <span className="panel-sub">move {moveNumber(move.fenBefore)}</span>
              </span>
            </>
          ) : (
            'Move review'
          )}
        </span>
        <button
          className="icon-btn"
          disabled={!move || ply >= moves.length - 1}
          onClick={() => select(ply + 1)}
          title="Next move"
        >
          ›
        </button>
        <span className="bar-spacer" />
        {move && ply < moves.length - 1 ? (
          <button className="back-chip" onClick={() => select(moves.length - 1)} title="Back to the latest move">
            {moves.length - 1 - ply} back
          </button>
        ) : null}
        <button className="icon-btn" onClick={() => setExpanded((e) => !e)} title={expanded ? 'Collapse' : 'Expand'}>
          {expanded ? '–' : '+'}
        </button>
      </div>
      {expanded ? (
        <>
          <div className="panel-body" ref={scroller}>
            {move ? (
              <ErrorBoundary resetKey={`${live.gameId}-${move.ply}`}>
                <MoveExplain key={`${live.gameId}-${move.ply}`} move={move} orientation={live.playerColor} idPrefix="panel" player={live.playerColor} />
              </ErrorBoundary>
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
                onAutoAsked={() => setPendingAsk(null)}
                askKeys={keysFor(settings, 'askWhy')}
              />
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  )
}
