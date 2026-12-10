/** What the overlay shows. A mode is a named set of these switches. */
export interface ModeView {
  evalBar: boolean
  badges: boolean
  /** Grade only the player's own moves: badges, the bar and the panel skip the opponent's. */
  ownMovesOnly: boolean
  panel: boolean
  better: boolean
  line: boolean
  explanation: boolean
  ask: boolean
}

export interface Mode {
  id: string
  name: string
  view: ModeView
  /**
   * Suggest moves a player of this rating would find, from Stockfish playing at
   * that strength, instead of the engine's best. Null shows the best move.
   */
  eloCap?: number | null
}

/** Ratings offered for the Elo cap. Stockfish can play from 1320 to 3190. */
export const ELO_CAPS = [1400, 1600, 1800, 2000, 2200, 2500] as const
export const ELO_MIN = 1320
export const ELO_MAX = 3190

export function eloCapOf(s: ModeSettings): number | null {
  const cap = activeMode(s).eloCap
  return typeof cap === 'number' && cap >= ELO_MIN && cap <= ELO_MAX ? Math.round(cap) : null
}

export const VIEW_LABELS: Record<keyof ModeView, { title: string; sub: string }> = {
  evalBar: { title: 'Eval bar', sub: 'Next to the board.' },
  badges: { title: 'Grade badges', sub: 'On the board after each move.' },
  ownMovesOnly: { title: 'Only grade my moves', sub: "Skip the opponent's moves." },
  panel: { title: 'Move panel', sub: 'The card next to the board.' },
  better: { title: 'Better move', sub: "When a move wasn't the best." },
  line: { title: 'Line', sub: 'The moves played out on a small board.' },
  explanation: { title: 'Explanation', sub: 'One sentence about the move.' },
  ask: { title: 'Ask', sub: 'Why button and question box.' }
}

const ALL: ModeView = {
  evalBar: true,
  badges: true,
  ownMovesOnly: false,
  panel: true,
  better: true,
  line: true,
  explanation: true,
  ask: true
}

export const BUILTIN_MODES: Mode[] = [
  { id: 'all', name: 'All', view: ALL },
  // think for yourself: no eval bar, only your own moves graded, then see what was better and why
  { id: 'learn', name: 'Learn', view: { ...ALL, evalBar: false, ownMovesOnly: true } }
]

export interface ModeSettings {
  modeId: string
  customModes: Mode[]
}

export function allModes(s: ModeSettings): Mode[] {
  return [...BUILTIN_MODES, ...s.customModes]
}

export function activeMode(s: ModeSettings): Mode {
  return allModes(s).find((m) => m.id === s.modeId) ?? BUILTIN_MODES[0]
}

export function isBuiltin(id: string): boolean {
  return BUILTIN_MODES.some((m) => m.id === id)
}

function nextName(s: ModeSettings): string {
  const taken = new Set(allModes(s).map((m) => m.name))
  for (let i = 1; ; i++) {
    const name = i === 1 ? 'Custom' : `Custom ${i}`
    if (!taken.has(name)) return name
  }
}

function newId(): string {
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/**
 * Changes one switch of the active mode. A built-in mode never changes: the
 * change goes into a new custom mode copied from it, which becomes active.
 */
export function setViewOption(s: ModeSettings, key: keyof ModeView, value: boolean): ModeSettings {
  const mode = activeMode(s)
  if (isBuiltin(mode.id)) {
    const copy: Mode = { id: newId(), name: nextName(s), view: { ...mode.view, [key]: value } }
    return { modeId: copy.id, customModes: [...s.customModes, copy] }
  }
  return {
    modeId: mode.id,
    customModes: s.customModes.map((m) => (m.id === mode.id ? { ...m, view: { ...m.view, [key]: value } } : m))
  }
}

/** Sets the active mode's Elo cap; a built-in mode is copied first, as with switches. */
export function setEloCap(s: ModeSettings, cap: number | null): ModeSettings {
  const mode = activeMode(s)
  if (isBuiltin(mode.id)) {
    const copy: Mode = { id: newId(), name: nextName(s), view: { ...mode.view }, eloCap: cap }
    return { modeId: copy.id, customModes: [...s.customModes, copy] }
  }
  return { modeId: mode.id, customModes: s.customModes.map((m) => (m.id === mode.id ? { ...m, eloCap: cap } : m)) }
}

/** A new custom mode copied from the active one, made active. */
export function addMode(s: ModeSettings): ModeSettings {
  const copy: Mode = { id: newId(), name: nextName(s), view: { ...activeMode(s).view }, eloCap: activeMode(s).eloCap ?? null }
  return { modeId: copy.id, customModes: [...s.customModes, copy] }
}

export function renameMode(s: ModeSettings, id: string, name: string): ModeSettings {
  const clean = name.trim().slice(0, 24)
  if (!clean || isBuiltin(id)) return s
  return { ...s, customModes: s.customModes.map((m) => (m.id === id ? { ...m, name: clean } : m)) }
}

export function deleteMode(s: ModeSettings, id: string): ModeSettings {
  if (isBuiltin(id)) return s
  return { modeId: s.modeId === id ? 'all' : s.modeId, customModes: s.customModes.filter((m) => m.id !== id) }
}

/** The mode after the active one, for the bar's mode button. */
export function nextMode(s: ModeSettings): string {
  const modes = allModes(s)
  const i = modes.findIndex((m) => m.id === activeMode(s).id)
  return modes[(i + 1) % modes.length].id
}

/** Fills in switches missing from saved modes (added in a later version). */
export function cleanModes(list: unknown): Mode[] {
  if (!Array.isArray(list)) return []
  return list
    .filter((m): m is Mode => Boolean(m) && typeof m.id === 'string' && typeof m.name === 'string' && !isBuiltin(m.id))
    .map((m) => ({
      id: m.id,
      name: m.name,
      view: { ...ALL, ...(m.view ?? {}) },
      eloCap: typeof m.eloCap === 'number' && m.eloCap >= ELO_MIN && m.eloCap <= ELO_MAX ? m.eloCap : null
    }))
}

/**
 * Settings from before modes had three switches. If any was off, keep that
 * as a custom mode so nothing the user turned off comes back.
 */
export function fromOldSwitches(old: { showPanel?: boolean; showEvalBar?: boolean; showBadges?: boolean }): ModeSettings | null {
  const off = old.showPanel === false || old.showEvalBar === false || old.showBadges === false
  if (!off) return null
  const mode: Mode = {
    id: 'm-old',
    name: 'Custom',
    view: { ...ALL, panel: old.showPanel !== false, evalBar: old.showEvalBar !== false, badges: old.showBadges !== false }
  }
  return { modeId: mode.id, customModes: [mode] }
}
