import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { MoveExplain } from '../ui/MoveExplain'
import { keysFor, latestShownPly, useLive, useSelectedPly, useSettings } from '../ui/useLive'
import { activeMode, eloCapOf } from '@shared/modes'
import { SideTag } from '../ui/SideTag'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { AskBox } from '../ui/AskBox'
import { miniBoardOf } from '@shared/layout'

const SIZES = ['small', 'medium', 'large'] as const
const SIZE_LABEL = { small: 'Small', medium: 'Medium', large: 'Large' }

/** Grab strip on a side edge; dragging it changes the panel's width. */
function EdgeHandle({ edge }: { edge: 'left' | 'right' }) {
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const startX = e.screenX
    const startWidth = window.innerWidth
    let width = startWidth
    let frame = 0
    const send = (done: boolean) => void window.api.invoke('window:resizePanel', { width, edge, done })
    const move = (ev: PointerEvent) => {
      width = startWidth + (edge === 'right' ? ev.screenX - startX : startX - ev.screenX)
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0
          send(false)
        })
    }
    const up = () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      send(true)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  return <div className={`panel-edge ${edge}`} onPointerDown={onPointerDown} />
}

function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return width
}

/** Explanation panel next to the board. */
export function PanelApp() {
  const live = useLive()
  const settings = useSettings()
  const view = settings ? activeMode(settings).view : null
  const ply = useSelectedPly(live, view)
  const [expanded, setExpanded] = useState(true)
  const scroller = useRef<HTMLDivElement>(null)
  const width = useWindowWidth()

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
  const latest = latestShownPly(live, view)
  const select = (p: number) => window.api.send('panel:select', { ply: p })
  const size = settings.panelSize ?? 'medium'
  const custom = (settings.panelWidth ?? 0) > 0
  const nextSize = custom ? 'small' : SIZES[(SIZES.indexOf(size) + 1) % SIZES.length]

  return (
    <div className={`panel ${expanded ? '' : 'collapsed'}`} style={{ ['--mini' as string]: `${miniBoardOf(width)}px` }}>
      <EdgeHandle edge="left" />
      <EdgeHandle edge="right" />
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
          onClick={() => void window.api.invoke('settings:set', { panelSize: nextSize, panelWidth: 0 })}
          data-tip={custom ? `Width: ${width}. Drag an edge to change it, or click for ${SIZE_LABEL[nextSize]}` : `Size: ${SIZE_LABEL[size]}. Drag an edge for any width`}
        >
          {custom ? '↔' : size === 'small' ? 'S' : size === 'medium' ? 'M' : 'L'}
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
              {live.watch === 'waiting-for-start'
                ? 'Start a new game so the overlay can learn this board.'
                : view.side === 'white'
                  ? "White's moves show up here."
                  : view.side === 'black'
                    ? "Black's moves show up here."
                    : view.side === 'mine'
                      ? 'Your moves show up here.'
                      : 'Moves show up here.'}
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
