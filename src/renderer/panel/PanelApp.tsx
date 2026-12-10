import { useEffect, useRef, useState } from 'react'
import { MoveExplain } from '../ui/MoveExplain'
import { keysFor, latestOwnPly, useLive, useSelectedPly, useSettings } from '../ui/useLive'
import { activeMode, eloCapOf } from '@shared/modes'
import { SideTag } from '../ui/SideTag'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { AskBox } from '../ui/AskBox'

const SIZES = ['small', 'medium', 'large'] as const
const SIZE_LABEL = { small: 'Small', medium: 'Medium', large: 'Large' }
const MINI_BOARD = { small: 180, medium: 220, large: 280 }

/** Explanation panel next to the board. */
export function PanelApp() {
  const live = useLive()
  const settings = useSettings()
  const view = settings ? activeMode(settings).view : null
  const ply = useSelectedPly(live, view?.ownMovesOnly)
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

  if (!live || !settings || !view) return null
  const moves = live.moves
  const move = ply >= 0 ? moves[ply] : undefined
  const latest = view.ownMovesOnly ? latestOwnPly(live) : moves.length - 1
  const select = (p: number) => window.api.send('panel:select', { ply: p })
  const size = settings.panelSize ?? 'medium'
  const nextSize = SIZES[(SIZES.indexOf(size) + 1) % SIZES.length]

  return (
    <div className={`panel ${expanded ? '' : 'collapsed'}`} style={{ ['--mini' as string]: `${MINI_BOARD[size]}px` }}>
      <div className="panel-head" onDoubleClick={() => void window.api.invoke('window:resetPanel')}>
        <button className="icon-btn" disabled={!move || ply <= 0} onClick={() => select(ply - 1)} data-tip="Previous move">
          ‹
        </button>
        <span className="panel-title">
          {/* collapsed, the header is all that shows, so it names the move; open, the card below does */}
          {move && !expanded ? (
            <>
              <SideTag color={move.color} player={live.playerColor} />
              <span>{move.san}</span>
            </>
          ) : (
            'Move review'
          )}
        </span>
        <button className="icon-btn" disabled={!move || ply >= moves.length - 1} onClick={() => select(ply + 1)} data-tip="Next move">
          ›
        </button>
        <span className="bar-spacer" />
        {move && ply !== latest ? (
          <button className="back-chip" onClick={() => select(-1)} data-tip="Back to the latest move">
            Latest
          </button>
        ) : null}
        <button
          className="icon-btn size-btn"
          onClick={() => void window.api.invoke('settings:set', { panelSize: nextSize })}
          data-tip={`Size: ${SIZE_LABEL[size]}`}
        >
          {size === 'small' ? 'S' : size === 'medium' ? 'M' : 'L'}
        </button>
        <button className="icon-btn" onClick={() => setExpanded((e) => !e)} data-tip={expanded ? 'Collapse' : 'Expand'}>
          {expanded ? '–' : '+'}
        </button>
      </div>
      {expanded ? (
        <div className="panel-body" ref={scroller}>
          {move ? (
            <ErrorBoundary resetKey={`${live.gameId}-${move.ply}`}>
              <MoveExplain
                key={`${live.gameId}-${move.ply}`}
                move={move}
                orientation={live.playerColor}
                idPrefix="panel"
                player={live.playerColor}
                show={{ better: view.better, line: view.line, text: view.explanation }}
                eloCap={eloCapOf(settings)}
              />
            </ErrorBoundary>
          ) : (
            <p className="panel-hint">
              {live.watch === 'waiting-for-start' ? 'Start a new game so the overlay can learn this board.' : 'Moves show up here.'}
            </p>
          )}
          {move && view.ask ? (
            <AskBox
              gameId={live.gameId}
              move={move}
              autoAsk={pendingAsk}
              onAutoAsked={() => setPendingAsk(null)}
              askKeys={keysFor(settings, 'askWhy')}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
