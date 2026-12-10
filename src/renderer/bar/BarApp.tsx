import { useEffect, useState } from 'react'
import { GradeBadge } from '../ui/GradeBadge'
import { keysFor, useLive, useSettings } from '../ui/useLive'
import { SideTag } from '../ui/SideTag'
import { sideToMove } from '@shared/board'
import type { WatchState } from '@shared/types'

const STATUS: Record<WatchState, string> = {
  'needs-permission': 'Allow screen access',
  'engine-missing': 'Stockfish not found',
  searching: 'Looking for a board',
  'waiting-for-start': 'Start a new game',
  watching: 'Watching',
  paused: 'Paused'
}

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="keys">
      {keys.map((k, i) => (
        <span key={i} className="kbd">
          {k}
        </span>
      ))}
    </span>
  )
}

/** The pill at the top of the screen. */
export function BarApp() {
  const live = useLive()
  const settings = useSettings()
  const watch = live?.watch ?? 'paused'
  const last = live?.moves.at(-1)
  const paused = watch === 'paused'
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let timer: number | undefined
    const off = window.api.on('bar:notice', ({ text }) => {
      setNotice(text)
      clearTimeout(timer)
      timer = window.setTimeout(() => setNotice(''), 3000)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [])

  const onStatus = () => {
    if (watch === 'needs-permission') void window.api.invoke('live:openScreenSettings')
    else if (watch === 'engine-missing') void window.api.invoke('window:openAnalyzer', { view: 'settings' })
    else if (watch === 'searching') void window.api.invoke('live:relocate')
  }
  const clickable = watch === 'needs-permission' || watch === 'engine-missing' || watch === 'searching'

  return (
    <div className="pill">
      <button className={`pill-status ${clickable ? 'link' : ''}`} onClick={onStatus} disabled={!clickable}>
        <span className={`dot dot-${watch}`} />
        <span>{notice || STATUS[watch]}</span>
      </button>
      {last ? (
        <span className="pill-move" key={last.ply}>
          <SideTag color={sideToMove(last.fenBefore)} player={live?.playerColor} />
          {last.san}
          <GradeBadge grade={last.grade} size={16} />
        </span>
      ) : null}
      <span className="pill-spacer" />
      <button className="pill-btn accent" onClick={() => void window.api.invoke('ask:why')} title="Ask why">
        <span>✦ Ask</span>
        <Keys keys={keysFor(settings, 'askWhy')} />
      </button>
      <button className="pill-btn" onClick={() => void window.api.invoke('window:toggleVisibility')} title="Hide">
        <span>Hide</span>
        <Keys keys={keysFor(settings, 'toggleVisibility')} />
      </button>
      <button
        className="pill-icon"
        onClick={() => void window.api.invoke('live:toggle')}
        title={paused ? 'Start watching' : 'Pause watching'}
      >
        {paused ? (
          <svg width="12" height="12" viewBox="0 0 12 12">
            <path d="M3 1.5v9l7.5-4.5z" fill="currentColor" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10">
            <rect width="10" height="10" rx="2" fill="currentColor" />
          </svg>
        )}
      </button>
    </div>
  )
}
