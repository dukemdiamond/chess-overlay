import { useEffect, useState, type ReactNode } from 'react'
import { acceleratorKeys, SHORTCUT_LABELS, DEFAULT_SHORTCUTS } from '@shared/settings'
import { GRADE_LABEL, GRADE_ORDER } from '@shared/grading'
import { GradeBadge } from '../ui/GradeBadge'
import { ConnectChessCom, ConnectLichess } from './ChessComView'
import type { Settings, ShortcutAction } from '@shared/types'
import { activeMode, addMode, allModes, deleteMode, ELO_CAPS, isBuiltin, renameMode, setEloCap, setViewOption, SIDE_FILTERS, VIEW_LABELS, type SideFilter, type ViewSwitch } from '@shared/modes'

type Section = 'general' | 'modes' | 'overlay' | 'engine' | 'keybinds' | 'ai' | 'chesscom' | 'lichess' | 'about'

const ICON: Record<string, ReactNode> = {
  gear: (
    <path
      fillRule="evenodd"
      d="M6.9 1.5h2.2l.3 1.8 1.2.5 1.5-1 1.5 1.5-1 1.5.5 1.2 1.8.3v2.2l-1.8.3-.5 1.2 1 1.5-1.5 1.5-1.5-1-1.2.5-.3 1.8H6.9l-.3-1.8-1.2-.5-1.5 1-1.5-1.5 1-1.5-.5-1.2-1.8-.3V6.9l1.8-.3.5-1.2-1-1.5 1.5-1.5 1.5 1 1.2-.5zM8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"
    />
  ),
  layers: <path d="M8 2 1.8 5.3 8 8.6l6.2-3.3zM3.3 7.6 1.8 8.4 8 11.7l6.2-3.3-1.5-.8L8 10.1zm0 3L1.8 11.4 8 14.7l6.2-3.3-1.5-.8L8 13.1z" />,
  bolt: <path d="M9.2 1.5 3.5 9h3.6l-.8 5.5L12.5 7H8.8z" />,
  keyboard: (
    <path d="M2.5 4h11A1.5 1.5 0 0 1 15 5.5v5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 10.5v-5A1.5 1.5 0 0 1 2.5 4zm1 2v1.3h1.3V6zm2.4 0v1.3h1.3V6zm2.4 0v1.3h1.3V6zm2.4 0v1.3H12V6zM4.5 8.7V10h7V8.7z" />
  ),
  sparkle: <path d="M8 1.5c.5 3.2 1.8 4.6 5 5-3.2.5-4.5 1.8-5 5-.5-3.2-1.8-4.5-5-5 3.2-.4 4.5-1.8 5-5zm4.6 8.6c.2 1.4.8 2 2.1 2.2-1.3.2-1.9.8-2.1 2.1-.2-1.3-.8-1.9-2.1-2.1 1.3-.2 1.9-.8 2.1-2.2z" />,
  info: <path d="M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zm-.8 5.6v4.6h1.6V7.1zM8 4.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z" />,
  login: <path d="M7 2.5h5.5A1.5 1.5 0 0 1 14 4v8a1.5 1.5 0 0 1-1.5 1.5H7V12h5.4V4H7zM6.2 4.9 9.3 8l-3.1 3.1-1.1-1.1 1.2-1.2H1.8V7.2h4.5L5.1 6z" />,
  panel: <path d="M3 2.5h10A1.5 1.5 0 0 1 14.5 4v8a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12V4A1.5 1.5 0 0 1 3 2.5zm6.5 1.6v7.8H13V4.1z" />,
  side: <path d="M1.5 8 5 4.5v2.4h6V4.5L14.5 8 11 11.5V9.1H5v2.4z" />,
  evalbar: <path d="M6 1.5h4A1.5 1.5 0 0 1 11.5 3v10a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 13V3A1.5 1.5 0 0 1 6 1.5zm0 1.6v4.6h4V3.1z" />,
  badge: <path d="M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zm2.9 4-3.6 3.8-1.6-1.6-1.1 1.1 2.7 2.7 4.7-4.9z" />,
  folder: <path d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3.2l1.5 1.6H13A1.5 1.5 0 0 1 14.5 5.6V12A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12z" />,
  cpu: <path d="M5 1.5h1.3v1.8h1.1V1.5h1.2v1.8h1.1V1.5H11v1.8h.5a1.2 1.2 0 0 1 1.2 1.2V5h1.8v1.3h-1.8v1.1h1.8v1.2h-1.8v1.1h1.8V11h-1.8v.5a1.2 1.2 0 0 1-1.2 1.2H11v1.8H9.7v-1.8H8.6v1.8H7.4v-1.8H6.3v1.8H5v-1.8h-.5a1.2 1.2 0 0 1-1.2-1.2V11H1.5V9.7h1.8V8.6H1.5V7.4h1.8V6.3H1.5V5h1.8v-.5a1.2 1.2 0 0 1 1.2-1.2H5zm.8 4.3v4.4h4.4V5.8z" />,
  clock: <path d="M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zm-.8 3v4.1l3.2 2 .8-1.3-2.4-1.5V4.5z" />,
  key: <path d="M10.5 1.5a4 4 0 1 1-1.4 7.8L8 10.4H6.5V12H5v1.5H1.5v-2.6l5.2-5.2a4 4 0 0 1 3.8-4.2zm.7 2.2a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2z" />,
  knight: (
    <path
      fillRule="evenodd"
      d="M5 12.6h7c.3-3.4-.4-7.3-3.2-9.2l-.4-1.6-1.2 1.2C5.6 3.4 4.4 4.6 3.5 6.6c-.3.6 0 1.3.7 1.4.7.1 1.4-.4 2.4-.6.3 1.2-1.2 2.4-1.6 5.2zM7.4 4.6a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2zM3.5 13.2h9v1.6h-9z"
    />
  ),
  pawn: <path d="M8 1.8a2.3 2.3 0 0 1 1.4 4.1c.9.4 1.4 1 1.4 1.6H5.2c0-.6.5-1.2 1.4-1.6A2.3 2.3 0 0 1 8 1.8zM6.4 8.6h3.2c0 1.6.6 2.8 1.6 3.6H4.8c1-.8 1.6-2 1.6-3.6zM3.5 13.2h9v1.6h-9z" />,
  eye: <path d="M2.2 2.9 3.3 1.8l10.5 10.5-1.1 1.1-2-2A7.2 7.2 0 0 1 8 12C4.6 12 2.2 9.6 1 8a10 10 0 0 1 2.6-2.8zm2.6 2.6A2.6 2.6 0 0 0 8.5 9.2zM8 4c3.4 0 5.8 2.4 7 4a10.6 10.6 0 0 1-1.9 2.2L11 8.1a3 3 0 0 0-3.1-3.1L6.6 3.7C7 3.6 7.5 4 8 4z" />,
  board: <path d="M2.5 2.5h11v11h-11zm1.4 1.4v2.75h2.75V3.9zm2.75 2.75v2.7h2.7v-2.7zm2.7 0h2.75V3.9H9.35zm0 2.7v2.75h2.75V9.35zm-2.7 2.75V9.35H3.9v2.75z" />,
  dial: <path d="M8 3a6.5 6.5 0 0 1 6.5 6.5c0 1.2-.3 2.3-.9 3.3H2.4a6.5 6.5 0 0 1 5.6-9.8zm2.8 2.8L7.4 9.1a.9.9 0 1 0 1.3 1.3z" />
}

const VIEW_ORDER: ViewSwitch[] = ['evalBar', 'badges', 'panel', 'better', 'line', 'explanation', 'ask']
const PANEL_PARTS = new Set<ViewSwitch>(['better', 'line', 'explanation', 'ask'])

const NAV: { id: Section; label: string; icon: string; tint: string; blurb: string }[] = [
  { id: 'general', label: 'General', icon: 'gear', tint: '#8e8e93', blurb: 'How the app starts.' },
  { id: 'modes', label: 'Modes', icon: 'dial', tint: '#c2410c', blurb: 'Choose what the overlay shows.' },
  { id: 'overlay', label: 'Overlay', icon: 'layers', tint: '#2c66aa', blurb: 'What you see around the board.' },
  { id: 'engine', label: 'Engine', icon: 'bolt', tint: '#3f9b4f', blurb: 'Stockfish grades every move.' },
  { id: 'keybinds', label: 'Keyboard Shortcuts', icon: 'keyboard', tint: '#6e5bd8', blurb: 'Click a shortcut, then press the new keys. They work in any app.' },
  { id: 'ai', label: 'AI', icon: 'sparkle', tint: '#d9772b', blurb: 'Ask Claude about any move.' },
  { id: 'chesscom', label: 'Chess.com', icon: 'pawn', tint: '#81b64c', blurb: 'Follow your rating and review your games.' },
  { id: 'lichess', label: 'Lichess', icon: 'knight', tint: '#4a4a4a', blurb: 'Follow your rating and review your games.' },
  { id: 'about', label: 'About', icon: 'info', tint: '#8e8e93', blurb: 'Open source under the MIT license.' }
]

export function Tile({ icon, tint, size = 24 }: { icon: string; tint: string; size?: number }) {
  return (
    <span className="st-tile" style={{ background: tint, width: size, height: size, borderRadius: size * 0.27 }}>
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 16 16" fill="#fff">
        {ICON[icon]}
      </svg>
    </span>
  )
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`st-switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  )
}

function Row({
  icon,
  tint,
  title,
  sub,
  className = '',
  children
}: {
  icon?: string
  tint?: string
  title: string
  sub?: ReactNode
  className?: string
  children?: ReactNode
}) {
  return (
    <div className={`st-row ${className}`}>
      {icon ? <Tile icon={icon} tint={tint ?? '#8e8e93'} size={28} /> : null}
      <div className="st-row-text">
        <div className="st-row-title">{title}</div>
        {sub ? <div className="st-row-sub">{sub}</div> : null}
      </div>
      <div className="st-row-control">{children}</div>
    </div>
  )
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="st-group">
      {title ? <h4>{title}</h4> : null}
      <div className="st-card">{children}</div>
    </section>
  )
}

function Keys({ accel }: { accel: string }) {
  return (
    <span className="keys">
      {acceleratorKeys(accel, window.api.platform).map((k, i) => (
        <span key={i} className="keycap">
          {k}
        </span>
      ))}
    </span>
  )
}

function toAccelerator(e: KeyboardEvent): string | null {
  const key = e.key
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(key)) return null
  const parts: string[] = []
  if (e.metaKey || e.ctrlKey) parts.push('CommandOrControl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  const map: Record<string, string> = {
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    Enter: 'Enter',
    ' ': 'Space',
    Escape: 'Escape'
  }
  // with ⌥ held, e.key is the composed character (⌥P is π), so read the physical key instead
  const fromCode = /^Key([A-Z])$/.exec(e.code)?.[1] ?? /^Digit(\d)$/.exec(e.code)?.[1]
  const k = map[key] ?? fromCode ?? (key.length === 1 ? key.toUpperCase() : key)
  if (!parts.length) return null
  parts.push(k === '|' ? '\\' : k)
  return parts.join('+')
}

function ModesSection({ s, save }: { s: Settings; save: (patch: Partial<Settings>) => Promise<void> | void }) {
  const mode = activeMode(s)
  const builtin = isBuiltin(mode.id)
  return (
    <>
      <Group title="Mode">
        {allModes(s).map((m) => (
          <div key={m.id} className={`st-row st-mode ${m.id === mode.id ? 'on' : ''}`} onClick={() => void save({ modeId: m.id })}>
            <span className="st-radio" />
            <div className="st-row-text">
              {isBuiltin(m.id) ? (
                <div className="st-row-title">{m.name}</div>
              ) : (
                <input
                  className="st-mode-name"
                  defaultValue={m.name}
                  maxLength={24}
                  aria-label="Mode name"
                  onClick={(e) => e.stopPropagation()}
                  onFocus={() => void save({ modeId: m.id })}
                  onBlur={(e) => void save(renameMode(s, m.id, e.target.value))}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              )}
              {m.id === 'all' ? <div className="st-row-sub">Everything on.</div> : null}
              {m.id === 'learn' ? <div className="st-row-sub">No eval bar. Only your moves are graded.</div> : null}
            </div>
            {isBuiltin(m.id) ? null : (
              <button
                className="btn st-mode-delete"
                onClick={(e) => {
                  e.stopPropagation()
                  void save(deleteMode(s, m.id))
                }}
              >
                Delete
              </button>
            )}
          </div>
        ))}
        <div className="st-row">
          <button className="btn" onClick={() => void save(addMode(s))}>
            New mode
          </button>
        </div>
      </Group>
      <Group title={`What ${mode.name} shows`}>
        {VIEW_ORDER.map((key) => (
          <Row key={key} className={PANEL_PARTS.has(key) && !mode.view.panel ? 'st-dim' : ''} title={VIEW_LABELS[key].title} sub={VIEW_LABELS[key].sub}>
            <Switch label={VIEW_LABELS[key].title} on={mode.view[key]} onChange={(v) => void save(setViewOption(s, key, v))} />
          </Row>
        ))}
        <Row title={VIEW_LABELS.side.title} sub={VIEW_LABELS.side.sub}>
          <select aria-label={VIEW_LABELS.side.title} value={mode.view.side} onChange={(e) => void save(setViewOption(s, 'side', e.target.value as SideFilter))}>
            {SIDE_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </Row>
        <Row title="Elo cap" sub={mode.eloCap ? `Suggests what Stockfish playing at ${mode.eloCap} would play, not the engine's best move.` : "Suggest moves a player at this rating would find. Grades don't change."}>
          <select
            aria-label="Elo cap"
            value={mode.eloCap ?? ''}
            onChange={(e) => void save(setEloCap(s, e.target.value ? Number(e.target.value) : null))}
          >
            <option value="">Off</option>
            {ELO_CAPS.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      {builtin ? <p className="st-note">Changing anything here makes a new mode, so {mode.name} stays as it is.</p> : null}
    </>
  )
}

export function SettingsView() {
  const [section, setSection] = useState<Section>('general')
  const [s, setS] = useState<Settings | null>(null)
  const [engine, setEngine] = useState<{ available: boolean; name: string; path: string | null } | null>(null)
  const [version, setVersion] = useState('')
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [keyError, setKeyError] = useState<string | null>(null)

  useEffect(() => {
    void window.api.invoke('settings:get').then(setS)
    void window.api.invoke('engine:status').then(setEngine)
    void window.api.invoke('app:info').then((i) => setVersion(i.version))
    return window.api.on('settings:changed', setS)
  }, [])

  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      if (e.key === 'Escape') return setRecording(null)
      const accel = toAccelerator(e)
      if (!accel || !s) return
      void save({ shortcuts: { ...s.shortcuts, [recording]: accel } })
      setRecording(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, s])

  const save = async (patch: Partial<Settings>) => {
    const next = await window.api.invoke('settings:set', patch)
    setS(next)
    if ('enginePath' in patch || 'engineThreads' in patch || 'engineHashMb' in patch) {
      setEngine(await window.api.invoke('engine:status'))
    }
  }

  if (!s) return null
  const current = NAV.find((n) => n.id === section)!
  const num = (value: number, min: number, max: number, step: number, apply: (n: number) => Partial<Settings>, fallback: number) => (
    <input
      type="number"
      className="st-input st-num"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => void save(apply(Number(e.target.value) || fallback))}
    />
  )

  return (
    <div className="st">
      <header className="lib-head drag">
        <div className="lib-title">
          <h1>Settings</h1>
        </div>
      </header>
      <div className="st-split">
        <nav className="st-nav">
          {NAV.map((n) => (
            <button key={n.id} className={`st-nav-item ${section === n.id ? 'active' : ''}`} onClick={() => setSection(n.id)}>
              <Tile icon={n.icon} tint={n.tint} size={22} />
              <span>{n.label}</span>
            </button>
          ))}
        </nav>

        <div className="st-body">
          <div className="st-content">
            <header className="st-header">
              <div className="st-header-text">
                <h2>{current.label}</h2>
                <p>{current.blurb}</p>
              </div>
              {section === 'keybinds' ? (
                <button className="btn" onClick={() => void save({ shortcuts: { ...DEFAULT_SHORTCUTS } })}>
                  Reset to defaults
                </button>
              ) : null}
            </header>

            {section === 'general' ? (
              <Group>
                <Row icon="login" tint="#3f9b4f" title="Open at login" sub="Start when you log in.">
                  <Switch label="Open at login" on={s.launchAtLogin} onChange={(v) => void save({ launchAtLogin: v })} />
                </Row>
                <Row icon="pawn" tint="#2c66aa" title="Offer a review" sub="When a game ends, the bar shows a Review game button.">
                  <Switch label="Offer a review" on={s.openReviewAfterMate} onChange={(v) => void save({ openReviewAfterMate: v })} />
                </Row>
                {window.api.platform === 'darwin' ? (
                  <Row icon="eye" tint="#5b5f6b" title="Incognito" sub={`Take Rooky out of the Dock and the app switcher. Open it again from the rook in the menu bar or with ${acceleratorKeys(s.shortcuts.openAnalyzer, window.api.platform).join('')}.`}>
                    <Switch label="Incognito" on={s.incognito} onChange={(v) => void save({ incognito: v })} />
                  </Row>
                ) : null}
              </Group>
            ) : null}

            {section === 'modes' ? <ModesSection s={s} save={save} /> : null}

            {section === 'overlay' ? (
              <>
                <Group title="Panel">
                  <Row icon="panel" tint="#2c66aa" title="Panel size" sub="Or drag either side edge of the panel to any width.">
                    <select
                      value={s.panelWidth > 0 ? 'custom' : s.panelSize}
                      onChange={(e) => {
                        if (e.target.value !== 'custom') void save({ panelSize: e.target.value as Settings['panelSize'], panelWidth: 0 })
                      }}
                    >
                      {s.panelWidth > 0 ? <option value="custom">Dragged ({s.panelWidth} pt)</option> : null}
                      <option value="small">Small</option>
                      <option value="medium">Medium</option>
                      <option value="large">Large</option>
                    </select>
                  </Row>
                  <Row icon="side" tint="#2c66aa" title="Panel side" sub="Until you drag it somewhere else.">
                    <select value={s.panelSide} onChange={(e) => void save({ panelSide: e.target.value as Settings['panelSide'] })}>
                      <option value="auto">Right if there is room</option>
                      <option value="right">Right</option>
                      <option value="left">Left</option>
                    </select>
                  </Row>
                </Group>
                <Group title="Badges for">
                  <div className="st-grades">
                    {GRADE_ORDER.map((g) => {
                      const on = s.badgeGrades.includes(g)
                      return (
                        <button
                          key={g}
                          className={`st-grade ${on ? 'on' : ''}`}
                          onClick={() =>
                            void save({ badgeGrades: on ? s.badgeGrades.filter((x) => x !== g) : [...s.badgeGrades, g] })
                          }
                        >
                          <GradeBadge grade={g} size={16} />
                          <span>{GRADE_LABEL[g]}</span>
                        </button>
                      )
                    })}
                  </div>
                </Group>
              </>
            ) : null}

            {section === 'engine' ? (
              <>
                <Group>
                  <Row
                    icon="bolt"
                    tint={engine?.available ? '#3f9b4f' : '#ca3431'}
                    title={engine?.available ? engine.name : 'Stockfish not found'}
                    sub={engine?.available ? engine.path : 'Install it with brew install stockfish, or set the path below.'}
                  >
                    <span className={`st-status ${engine?.available ? 'ok' : 'bad'}`}>{engine?.available ? 'Ready' : 'Missing'}</span>
                  </Row>
                  <Row icon="folder" tint="#8e8e93" title="Path to the binary" sub="Leave empty to find it automatically.">
                    <input
                      type="text"
                      className="st-input st-path"
                      placeholder="Found automatically"
                      defaultValue={s.enginePath}
                      onBlur={(e) => void save({ enginePath: e.target.value.trim() })}
                    />
                  </Row>
                </Group>
                <Group title="Performance">
                  <Row icon="cpu" tint="#4b4b52" title="Threads" sub="CPU cores Stockfish may use.">
                    {num(s.engineThreads, 1, 64, 1, (n) => ({ engineThreads: n }), 1)}
                  </Row>
                  <Row icon="cpu" tint="#4b4b52" title="Hash" sub="Memory for the search, in MB.">
                    {num(s.engineHashMb, 16, 4096, 16, (n) => ({ engineHashMb: n }), 64)}
                  </Row>
                  <Row icon="clock" tint="#2c66aa" title="Time per move while watching" sub="Milliseconds. Longer is more accurate.">
                    {num(s.liveMovetimeMs, 100, 5000, 50, (n) => ({ liveMovetimeMs: n }), 600)}
                  </Row>
                  <Row icon="dial" tint="#2c66aa" title="Review depth" sub="For the full review after a game.">
                    {num(s.refineDepth, 10, 30, 1, (n) => ({ refineDepth: n }), 16)}
                  </Row>
                </Group>
              </>
            ) : null}

            {section === 'keybinds' ? (
              <Group>
                {(Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).map((a) => (
                  <Row key={a} title={SHORTCUT_LABELS[a]}>
                    <button className={`key-btn ${recording === a ? 'recording' : ''}`} onClick={() => setRecording(a)}>
                      {recording === a ? 'Press keys' : <Keys accel={s.shortcuts[a]} />}
                    </button>
                  </Row>
                ))}
              </Group>
            ) : null}

            {section === 'ai' ? (
              <Group>
                <Row icon="key" tint="#d9772b" title="Anthropic API key" sub={s.hasApiKey ? 'Saved, encrypted.' : 'Needed for Ask. Stored encrypted.'}>
                  <span className="key-entry">
                    <input
                      type="password"
                      className="st-input"
                      placeholder={s.hasApiKey ? 'Replace key' : 'sk-ant-'}
                      value={keyInput}
                      onChange={(e) => setKeyInput(e.target.value)}
                    />
                    <button
                      className="btn primary"
                      disabled={!keyInput.trim()}
                      onClick={async () => {
                        try {
                          setS(await window.api.invoke('settings:setApiKey', keyInput.trim()))
                          setKeyInput('')
                          setKeyError(null)
                        } catch (e) {
                          setKeyError((e as Error).message)
                        }
                      }}
                    >
                      Save
                    </button>
                    {s.hasApiKey ? (
                      <button className="btn" onClick={async () => setS(await window.api.invoke('settings:setApiKey', null))}>
                        Remove
                      </button>
                    ) : null}
                  </span>
                </Row>
                {keyError ? <p className="error st-note">{keyError}</p> : null}
                <Row icon="dial" tint="#d9772b" title="Answer depth" sub="Thorough is slower.">
                  <select value={s.askEffort} onChange={(e) => void save({ askEffort: e.target.value as Settings['askEffort'] })}>
                    <option value="low">Fast</option>
                    <option value="medium">Thorough</option>
                  </select>
                </Row>
              </Group>
            ) : null}

            {section === 'chesscom' ? (
              <Group>
                <Row
                  icon="pawn"
                  tint="#81b64c"
                  title={s.chesscomUsername ? `Connected as ${s.chesscomUsername}` : 'Not connected'}
                  sub="Reads your public profile and games. No login."
                >
                  {s.chesscomUsername ? (
                    <button className="btn" onClick={() => void save({ chesscomUsername: '' })}>
                      Disconnect
                    </button>
                  ) : null}
                </Row>
                {!s.chesscomUsername ? (
                  <div className="st-row">
                    <ConnectChessCom />
                  </div>
                ) : null}
              </Group>
            ) : null}

            {section === 'lichess' ? (
              <Group>
                <Row
                  icon="knight"
                  tint="#4a4a4a"
                  title={s.lichessUsername ? `Connected as ${s.lichessUsername}` : 'Not connected'}
                  sub="Reads your public profile and games. No login."
                >
                  {s.lichessUsername ? (
                    <button className="btn" onClick={() => void save({ lichessUsername: '' })}>
                      Disconnect
                    </button>
                  ) : null}
                </Row>
                {!s.lichessUsername ? (
                  <div className="st-row">
                    <ConnectLichess />
                  </div>
                ) : null}
              </Group>
            ) : null}

            {section === 'about' ? (
              <Group>
                <Row title="Rooky" sub={version ? `Version ${version}` : undefined} />
                <Row title="Source" sub="github.com/dukemdiamond/rooky" />
                <Row
                  title="Credits"
                  sub="Stockfish (GPL-3) runs as a separate program. Opening names come from the Lichess chess-openings dataset (CC0)."
                />
              </Group>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
