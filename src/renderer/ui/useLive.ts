import { useEffect, useState } from 'react'
import { acceleratorKeys } from '@shared/settings'
import type { LiveState, Settings, ShortcutAction } from '@shared/types'
import { showsMove, type ModeView } from '@shared/modes'

/** Live state from main, kept current by live:state and live:eval events. */
export function useLive(): LiveState | null {
  const [state, setState] = useState<LiveState | null>(null)
  useEffect(() => {
    let alive = true
    void window.api.invoke('live:get').then((s) => alive && setState(s))
    const offState = window.api.on('live:state', (s) => setState(s))
    const offEval = window.api.on('live:eval', (e) =>
      setState((s) => (s && s.fen === e.fen ? { ...s, eval: e.eval } : s))
    )
    return () => {
      alive = false
      offState()
      offEval()
    }
  }, [])
  return state
}

export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null)
  useEffect(() => {
    let alive = true
    void window.api.invoke('settings:get').then((s) => alive && setSettings(s))
    const off = window.api.on('settings:changed', setSettings)
    return () => {
      alive = false
      off()
    }
  }, [])
  return settings
}

/** Key-cap labels for a shortcut, e.g. ['⌘', '↵']. */
export function keysFor(settings: Settings | null, action: ShortcutAction): string[] {
  if (!settings) return []
  return acceleratorKeys(settings.shortcuts[action], window.api.platform)
}

/**
 * The move the panel and overlay focus on. Follows the latest move until the
 * user picks another with the prev/next shortcuts or the panel.
 */
export function useSelectedPly(state: LiveState | null, view?: Pick<ModeView, 'side'> | null): number {
  const count = state?.moves.length ?? 0
  const [picked, setPicked] = useState<number | null>(null)
  const gameId = state?.gameId ?? null
  useEffect(() => setPicked(null), [gameId])
  useEffect(() => window.api.on('live:select', ({ ply }) => setPicked(ply < 0 ? null : ply)), [])
  if (picked !== null && picked < count) return picked
  return state && view ? latestShownPly(state, view) : count - 1
}

/**
 * Index of the latest move the mode shows (say, White's latest in a White-only
 * mode), or -1 if it shows none yet.
 */
export function latestShownPly(state: LiveState, view: Pick<ModeView, 'side'>): number {
  for (let i = state.moves.length - 1; i >= 0; i--) if (showsMove(view, state.moves[i].color, state.playerColor)) return i
  return -1
}
