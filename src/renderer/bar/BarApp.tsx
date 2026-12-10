import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import logo from '../../../resources/icons/logo.png'
import { GradeBadge } from '../ui/GradeBadge'
import { SideTag } from '../ui/SideTag'
import { keysFor, latestShownPly, useLive, useSettings } from '../ui/useLive'
import { sideToMove } from '@shared/board'
import type { ShortcutAction, WatchState } from '@shared/types'
import { activeMode, eloCapOf, nextMode, setViewOption } from '@shared/modes'
import { BAR_HISTORY_HEIGHT, BAR_MAX_WIDTH, BAR_SIZE } from '@shared/layout'

const TIP_ROOM = 34
import { History } from './History'
import { Tactic } from './Tactic'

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

/**
 * Width the bar row needs with nothing cut off: every button at its natural size,
 * plus the status text up to a limit (it may still shorten with an ellipsis past that).
 */
function rowWidth(el: HTMLElement | null): number {
  if (!el) return 0
  const cs = getComputedStyle(el)
  const kids = [...el.children] as HTMLElement[]
  let need = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + (parseFloat(cs.columnGap) || 0) * (kids.length - 1)
  for (const k of kids) {
    if (k.classList.contains('bar-spacer')) continue
    const text = k.classList.contains('bar-status') ? k.querySelector<HTMLElement>('.bar-status-text') : null
    need += text ? k.offsetWidth - text.offsetWidth + Math.min(text.scrollWidth, 150) : k.offsetWidth
  }
  // the card's 1px border on each side
  return Math.ceil(need) + 2
}

/** The bar at the top of the screen: ask box on top, status and toggles below, history underneath. */
export function BarApp() {
  const live = useLive()
  const settings = useSettings()
  const watch = live?.watch ?? 'paused'
  const view = settings ? activeMode(settings).view : null
  const last = live ? live.moves[view ? latestShownPly(live, view) : live.moves.length - 1] : undefined
  const paused = watch === 'paused'
  const [notice, setNotice] = useState('')
  const [question, setQuestion] = useState('')
  // one dropdown at a time under the bar: history or the tactic trainer
  const [drop, setDrop] = useState<'history' | 'tactic' | null>(null)
  const historyOpen = drop !== null
  const toggleDrop = (d: 'history' | 'tactic') => setDrop((o) => (o === d ? null : d))
  // hover labels hang below the bar, so the window grows a little while the pointer is on the controls
  const [tipRoom, setTipRoom] = useState(false)
  const tipTimer = useRef<number | undefined>(undefined)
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
  useEffect(() => window.api.on('bar:history', () => toggleDrop('history')), [])

  // a game that just ended, offered for review until it's opened, dismissed, or the next game gets going
  const [review, setReview] = useState<number | null>(null)
  useEffect(() => window.api.on('bar:review', ({ gameId }) => setReview(gameId)), [])
  const nextGameStarted = review !== null && live?.gameId != null && live.gameId !== review && live.moves.length > 0
  useEffect(() => {
    if (nextGameStarted) setReview(null)
  }, [nextGameStarted])
  // Hint: lights up the piece to move on the real board, until the position changes
  const [hintFen, setHintFen] = useState<string | null>(null)
  const [hintBusy, setHintBusy] = useState(false)
  const hintOn = hintFen !== null && live?.fen === hintFen
  const flash = (text: string) => {
    setNotice(text)
    window.setTimeout(() => setNotice(''), 3000)
  }
  const hintClick = async () => {
    if (hintOn) {
      setHintFen(null)
      void window.api.invoke('hint:clear')
      return
    }
    if (!live?.board) return flash('No board to give a hint on')
    setHintBusy(true)
    const fen = live.fen
    const r = await window.api.invoke('hint:show').catch(() => null)
    setHintBusy(false)
    if (r) setHintFen(fen)
    else flash("Couldn't find a hint for this position")
  }
  const openReview = () => {
    if (review === null) return
    void window.api.invoke('window:openAnalyzer', { gameId: review })
    setReview(null)
  }
  const cardHeight = BAR_SIZE.height + (historyOpen ? BAR_HISTORY_HEIGHT : 0)
  const row = useRef<HTMLDivElement>(null)
  const [barWidth, setBarWidth] = useState(BAR_SIZE.width)
  // The row's buttons never shrink, so the bar widens to fit them rather than cut off History.
  useLayoutEffect(() => {
    const need = rowWidth(row.current)
    if (!need) return
    const w = Math.min(BAR_MAX_WIDTH, Math.max(BAR_SIZE.width, need))
    if (w !== barWidth) setBarWidth(w)
  })
  const [, setFontsReady] = useState(false)
  useEffect(() => void document.fonts.ready.then(() => setFontsReady(true)), [])
  useEffect(
    () => void window.api.invoke('window:setBarHeight', cardHeight + (tipRoom && !historyOpen ? TIP_ROOM : 0), barWidth),
    [cardHeight, tipRoom, historyOpen, barWidth]
  )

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
  const toggle = (key: 'panel' | 'evalBar' | 'badges') => {
    if (settings && view) void window.api.invoke('settings:set', setViewOption(settings, key, !view[key]))
  }

  return (
    <div className={`bar-card ${historyOpen ? 'open' : ''}`} style={{ height: cardHeight }}>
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
          placeholder={last ? `Ask about ${last.san}` : 'Ask about the current move'}
          spellCheck={false}
        />
        <button className="bar-send" type="submit" disabled={!question.trim()} data-tip="Ask">
          {ICONS.send}
        </button>
      </form>

      <div
        ref={row}
        className="bar-row"
        onMouseEnter={() => {
          clearTimeout(tipTimer.current)
          setTipRoom(true)
        }}
        onMouseLeave={() => {
          tipTimer.current = window.setTimeout(() => setTipRoom(false), 250)
        }}
      >
        <button
          className="bar-logo"
          onClick={() => void window.api.invoke('window:openAnalyzer')}
          data-tip={hint('Open Analyzer', 'openAnalyzer')}
          aria-label="Open Analyzer"
        >
          <img src={logo} alt="" draggable={false} />
        </button>
        <button className={`bar-status ${clickable ? 'link' : ''}`} onClick={onStatus} disabled={!clickable}>
          <span className={`dot dot-${watch}`} />
          <span className="bar-status-text">{notice || STATUS[watch]}</span>
        </button>
        {review !== null && !nextGameStarted ? (
          <span className="bar-review">
            <button className="bar-review-btn" onClick={openReview} data-tip="Open this game in the Analyzer">
              Review game
            </button>
            <button className="bar-review-x" onClick={() => setReview(null)} aria-label="Dismiss" data-tip="Not now">
              ×
            </button>
          </span>
        ) : last ? (
          <span className="bar-move" key={last.ply}>
            <SideTag color={sideToMove(last.fenBefore)} player={live?.playerColor} />
            <span className="bar-san">{last.san}</span>
            <GradeBadge grade={last.grade} size={16} />
          </span>
        ) : null}
        <span className="bar-spacer" />
        {settings ? (
          <button
            className="bar-mode"
            onClick={() => void window.api.invoke('settings:set', { modeId: nextMode(settings) })}
            data-tip={eloCapOf(settings) ? `Switch mode. Moves suggested at ${eloCapOf(settings)}` : 'Switch mode'}
          >
            {activeMode(settings).name}
            {eloCapOf(settings) ? <span className="bar-mode-cap">{eloCapOf(settings)}</span> : null}
          </button>
        ) : null}
        <button className="bar-chip" onClick={() => void window.api.invoke('ask:why')} data-tip={hint('Ask why', 'askWhy')}>
          <span>Why</span>
          {settings ? <Keys keys={keysFor(settings, 'askWhy')} /> : null}
        </button>
        <button
          className={`bar-chip bar-tactic ${hintOn ? 'on' : ''}`}
          onClick={() => void hintClick()}
          disabled={hintBusy}
          data-tip={hintOn ? 'Hide the hint' : 'Light up the piece to move'}
        >
          <span>{hintBusy ? 'Hint…' : 'Hint'}</span>
        </button>
        <button
          className={`bar-chip bar-tactic ${drop === 'tactic' ? 'on' : ''}`}
          onClick={() => toggleDrop('tactic')}
          data-tip="Is there a tactic here? Hints first, then the answer"
        >
          <span>Tactic</span>
        </button>
        <span className="bar-icons">
          <button
            className={`bar-icon ${view?.panel ? 'on' : ''}`}
            onClick={() => toggle('panel')}
            data-tip={hint('Panel', 'togglePanel')}
          >
            {ICONS.panel}
          </button>
          <button
            className={`bar-icon ${view?.evalBar ? 'on' : ''}`}
            onClick={() => toggle('evalBar')}
            data-tip={hint('Eval bar', 'toggleEvalBar')}
          >
            {ICONS.eval}
          </button>
          <button
            className={`bar-icon ${view?.badges ? 'on' : ''}`}
            onClick={() => toggle('badges')}
            data-tip={hint('Grade badges', 'toggleBadges')}
          >
            {ICONS.badges}
          </button>
          <button
            className="bar-icon"
            onClick={() => void window.api.invoke('live:toggle')}
            data-tip={hint(paused ? 'Start watching' : 'Pause watching', 'toggleWatching')}
          >
            {paused ? ICONS.play : ICONS.pause}
          </button>
          <button
            className="bar-icon"
            onClick={() => void window.api.invoke('window:toggleVisibility')}
            data-tip={hint('Hide', 'toggleVisibility')}
          >
            {ICONS.hide}
          </button>
        </span>
        <button
          className={`bar-history-btn ${drop === 'history' ? 'on' : ''}`}
          onClick={() => toggleDrop('history')}
          data-tip={hint('History', 'toggleHistory')}
        >
          <span>History</span>
          {ICONS.chevron}
        </button>
      </div>

      {drop === 'history' && live ? <History live={live} /> : null}
      {drop === 'tactic' && live ? <Tactic fen={live.fen} orientation={live.playerColor} /> : null}
    </div>
  )
}
