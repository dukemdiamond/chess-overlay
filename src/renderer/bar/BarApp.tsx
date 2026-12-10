import { useEffect, useRef, useState, type ReactNode } from 'react'
import rook from '../../../resources/icons/rook.png'
import { GradeBadge } from '../ui/GradeBadge'
import { SideTag } from '../ui/SideTag'
import { keysFor, useLive, useSettings } from '../ui/useLive'
import { sideToMove } from '@shared/board'
import type { ShortcutAction, WatchState } from '@shared/types'
import { History } from './History'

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

const ICONS: Record<string, ReactNode> = {
  panel: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
      <path d="M9.5 2.7v10.6" />
    </svg>
  ),
  eval: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="5.2" y="1.7" width="5.6" height="12.6" rx="1.4" />
      <path d="M5.2 9h5.6v4a1.3 1.3 0 0 1-1.3 1.3H6.5A1.3 1.3 0 0 1 5.2 13z" fill="currentColor" />
    </svg>
  ),
  badges: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <circle cx="8" cy="8" r="6.3" />
      <path d="m5.3 8.2 1.8 1.8 3.6-3.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  play: (
    <svg width="16" height="16" viewBox="0 0 16 16">
      <path d="M5 3.2v9.6l7.6-4.8z" fill="currentColor" />
    </svg>
  ),
  pause: (
    <svg width="16" height="16" viewBox="0 0 16 16">
      <rect x="4" y="3.2" width="2.8" height="9.6" rx="1" fill="currentColor" />
      <rect x="9.2" y="3.2" width="2.8" height="9.6" rx="1" fill="currentColor" />
    </svg>
  ),
  hide: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <path d="M1.8 8s2.3-4.3 6.2-4.3S14.2 8 14.2 8s-2.3 4.3-6.2 4.3S1.8 8 1.8 8z" />
      <circle cx="8" cy="8" r="1.9" />
      <path d="M2.5 13.5 13.5 2.5" />
    </svg>
  ),
  chevron: (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="m2.5 3.8 2.5 2.5 2.5-2.5" />
    </svg>
  ),
  send: (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11.5 2.5v4.2a2 2 0 0 1-2 2H2.8" />
      <path d="m5.5 5.8-2.8 2.9 2.8 2.8" />
    </svg>
  )
}

/** The bar at the top of the screen: ask box on top, status and toggles below, history underneath. */
export function BarApp() {
  const live = useLive()
  const settings = useSettings()
  const watch = live?.watch ?? 'paused'
  const last = live?.moves.at(-1)
  const paused = watch === 'paused'
  const [notice, setNotice] = useState('')
  const [question, setQuestion] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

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
  useEffect(() => window.api.on('bar:history', () => setHistoryOpen((o) => !o)), [])
  useEffect(() => void window.api.invoke('window:setBarExpanded', historyOpen), [historyOpen])

  const onStatus = () => {
    if (watch === 'needs-permission') void window.api.invoke('live:openScreenSettings')
    else if (watch === 'engine-missing') void window.api.invoke('window:openAnalyzer', { view: 'settings' })
    else if (watch === 'searching') void window.api.invoke('live:relocate')
  }
  const clickable = watch === 'needs-permission' || watch === 'engine-missing' || watch === 'searching'

  const submit = () => {
    const q = question.trim()
    if (!q) return
    void window.api.invoke('ask:question', q)
    setQuestion('')
  }

  const hint = (label: string, action: ShortcutAction) => {
    const keys = settings ? keysFor(settings, action).join('') : ''
    return keys ? `${label} (${keys})` : label
  }
  const toggle = (key: 'showPanel' | 'showEvalBar' | 'showBadges') => {
    if (settings) void window.api.invoke('settings:set', { [key]: !settings[key] })
  }

  return (
    <div className={`bar-card ${historyOpen ? 'open' : ''}`}>
      <form
        className="bar-ask"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <input
          ref={input}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuestion('')
              input.current?.blur()
            }
          }}
          placeholder={last ? `Ask about ${last.san}, or anything about this position` : 'Ask about the current move'}
          spellCheck={false}
        />
        <button className="bar-send" type="submit" disabled={!question.trim()} title="Ask">
          {ICONS.send}
        </button>
      </form>

      <div className="bar-row">
        <img className="bar-logo" src={rook} alt="" draggable={false} />
        <button className={`bar-status ${clickable ? 'link' : ''}`} onClick={onStatus} disabled={!clickable}>
          <span className={`dot dot-${watch}`} />
          <span>{notice || STATUS[watch]}</span>
        </button>
        {last ? (
          <span className="bar-move" key={last.ply}>
            <SideTag color={sideToMove(last.fenBefore)} player={live?.playerColor} />
            <span className="bar-san">{last.san}</span>
            <GradeBadge grade={last.grade} size={16} />
          </span>
        ) : null}
        <span className="bar-spacer" />
        <button className="bar-chip" onClick={() => void window.api.invoke('ask:why')} title="Ask why about the selected move">
          <span>Why</span>
          {settings ? <Keys keys={keysFor(settings, 'askWhy')} /> : null}
        </button>
        <span className="bar-icons">
          <button
            className={`bar-icon ${settings?.showPanel ? 'on' : ''}`}
            onClick={() => toggle('showPanel')}
            title={hint('Move panel', 'togglePanel')}
          >
            {ICONS.panel}
          </button>
          <button
            className={`bar-icon ${settings?.showEvalBar ? 'on' : ''}`}
            onClick={() => toggle('showEvalBar')}
            title={hint('Eval bar', 'toggleEvalBar')}
          >
            {ICONS.eval}
          </button>
          <button
            className={`bar-icon ${settings?.showBadges ? 'on' : ''}`}
            onClick={() => toggle('showBadges')}
            title={hint('Grade badges', 'toggleBadges')}
          >
            {ICONS.badges}
          </button>
          <button
            className="bar-icon"
            onClick={() => void window.api.invoke('live:toggle')}
            title={hint(paused ? 'Start watching' : 'Pause watching', 'toggleWatching')}
          >
            {paused ? ICONS.play : ICONS.pause}
          </button>
          <button
            className="bar-icon"
            onClick={() => void window.api.invoke('window:toggleVisibility')}
            title={hint('Hide everything', 'toggleVisibility')}
          >
            {ICONS.hide}
          </button>
        </span>
        <button
          className={`bar-history-btn ${historyOpen ? 'on' : ''}`}
          onClick={() => setHistoryOpen((o) => !o)}
          title={hint('History', 'toggleHistory')}
        >
          <span>History</span>
          {ICONS.chevron}
        </button>
      </div>

      {historyOpen && live ? <History live={live} /> : null}
    </div>
  )
}
