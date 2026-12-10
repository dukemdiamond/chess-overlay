import { useEffect, useState } from 'react'
import { acceleratorKeys, SHORTCUT_LABELS, DEFAULT_SHORTCUTS } from '@shared/settings'
import { GRADE_LABEL, GRADE_ORDER } from '@shared/grading'
import { GradeBadge } from '../ui/GradeBadge'
import type { Settings, ShortcutAction } from '@shared/types'

type Section = 'general' | 'engine' | 'keybinds' | 'ai' | 'about'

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
  const k = map[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  if (!parts.length) return null
  parts.push(k === '|' ? '\\' : k)
  return parts.join('+')
}

export function SettingsView({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState<Section>('general')
  const [s, setS] = useState<Settings | null>(null)
  const [engine, setEngine] = useState<{ available: boolean; name: string; path: string | null } | null>(null)
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [keyError, setKeyError] = useState<string | null>(null)

  useEffect(() => {
    void window.api.invoke('settings:get').then(setS)
    void window.api.invoke('engine:status').then(setEngine)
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
  const nav: [Section, string][] = [
    ['general', 'General'],
    ['engine', 'Engine'],
    ['keybinds', 'Keybinds'],
    ['ai', 'AI'],
    ['about', 'About']
  ]

  return (
    <div className="settings">
      <nav className="settings-nav drag">
        <div className="settings-title">Settings</div>
        {nav.map(([id, label]) => (
          <button key={id} className={`no-drag ${section === id ? 'active' : ''}`} onClick={() => setSection(id)}>
            {label}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button className="no-drag" onClick={onClose}>
          Back to games
        </button>
      </nav>
      <div className="settings-body">
        {section === 'general' ? (
          <>
            <h3>Overlay</h3>
            <label className="row">
              <span>Show the eval bar next to the board</span>
              <input type="checkbox" checked={s.showEvalBar} onChange={(e) => void save({ showEvalBar: e.target.checked })} />
            </label>
            <label className="row">
              <span>Panel position</span>
              <select value={s.panelSide} onChange={(e) => void save({ panelSide: e.target.value as Settings['panelSide'] })}>
                <option value="auto">Right if there is room</option>
                <option value="right">Right</option>
                <option value="left">Left</option>
              </select>
            </label>
            <label className="row">
              <span>Open at login</span>
              <input type="checkbox" checked={s.launchAtLogin} onChange={(e) => void save({ launchAtLogin: e.target.checked })} />
            </label>
            <h3>Badges on the board</h3>
            <div className="grade-toggles">
              {GRADE_ORDER.map((g) => (
                <label key={g} className="grade-toggle">
                  <input
                    type="checkbox"
                    checked={s.badgeGrades.includes(g)}
                    onChange={(e) =>
                      void save({
                        badgeGrades: e.target.checked ? [...s.badgeGrades, g] : s.badgeGrades.filter((x) => x !== g)
                      })
                    }
                  />
                  <GradeBadge grade={g} size={16} /> {GRADE_LABEL[g]}
                </label>
              ))}
            </div>
          </>
        ) : null}

        {section === 'engine' ? (
          <>
            <h3>Stockfish</h3>
            <p className={engine?.available ? 'ok' : 'error'}>
              {engine?.available ? `${engine.name} · ${engine.path}` : 'Stockfish not found. Install it (brew install stockfish) or set the path below.'}
            </p>
            <label className="row">
              <span>Path to the binary</span>
              <input
                type="text"
                placeholder="Found automatically"
                defaultValue={s.enginePath}
                onBlur={(e) => void save({ enginePath: e.target.value.trim() })}
              />
            </label>
            <label className="row">
              <span>Threads</span>
              <input type="number" min={1} max={64} value={s.engineThreads} onChange={(e) => void save({ engineThreads: Number(e.target.value) || 1 })} />
            </label>
            <label className="row">
              <span>Hash (MB)</span>
              <input type="number" min={16} max={4096} step={16} value={s.engineHashMb} onChange={(e) => void save({ engineHashMb: Number(e.target.value) || 64 })} />
            </label>
            <label className="row">
              <span>Time per move while watching (ms)</span>
              <input type="number" min={100} max={5000} step={50} value={s.liveMovetimeMs} onChange={(e) => void save({ liveMovetimeMs: Number(e.target.value) || 600 })} />
            </label>
            <label className="row">
              <span>Depth for the full review after a game</span>
              <input type="number" min={10} max={30} value={s.refineDepth} onChange={(e) => void save({ refineDepth: Number(e.target.value) || 16 })} />
            </label>
          </>
        ) : null}

        {section === 'keybinds' ? (
          <>
            <h3>Keybinds</h3>
            <p className="muted small">Click a shortcut, then press the new keys. Esc cancels.</p>
            {(Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).map((a) => (
              <div key={a} className="row">
                <span>{SHORTCUT_LABELS[a]}</span>
                <button className={`key-btn ${recording === a ? 'recording' : ''}`} onClick={() => setRecording(a)}>
                  {recording === a ? 'Press keys…' : <Keys accel={s.shortcuts[a]} />}
                </button>
              </div>
            ))}
            <button className="btn" onClick={() => void save({ shortcuts: { ...DEFAULT_SHORTCUTS } })}>
              Reset to defaults
            </button>
          </>
        ) : null}

        {section === 'ai' ? (
          <>
            <h3>Ask why</h3>
            <p className="muted small">
              Questions about moves are answered by Claude, which can run Stockfish to check its claims. Add an Anthropic API key to turn it on. The key is stored encrypted on this computer.
            </p>
            <div className="row">
              <span>{s.hasApiKey ? 'API key saved' : 'No API key'}</span>
              <span className="key-entry">
                <input type="password" placeholder="sk-ant-…" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />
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
            </div>
            {keyError ? <p className="error">{keyError}</p> : null}
            <label className="row">
              <span>Answer depth</span>
              <select value={s.askEffort} onChange={(e) => void save({ askEffort: e.target.value as Settings['askEffort'] })}>
                <option value="low">Fast</option>
                <option value="medium">Thorough</option>
              </select>
            </label>
          </>
        ) : null}

        {section === 'about' ? (
          <>
            <h3>chess-overlay</h3>
            <p className="muted">
              Open source under the MIT licence. Uses Stockfish (GPL-3), which runs as a separate program. Opening names come from the lichess chess-openings dataset (CC0).
            </p>
          </>
        ) : null}
      </div>
    </div>
  )
}
