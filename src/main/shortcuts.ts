import { globalShortcut } from 'electron'
import type { ShortcutAction } from '../shared/types'

export type ShortcutHandlers = Record<ShortcutAction, () => void>

/** Registers global shortcuts; returns the accelerators that could not be registered. */
export function registerShortcuts(
  map: Record<ShortcutAction, string>,
  handlers: ShortcutHandlers,
  only?: ShortcutAction[]
): string[] {
  globalShortcut.unregisterAll()
  const failed: string[] = []
  for (const action of Object.keys(map) as ShortcutAction[]) {
    if (only && !only.includes(action)) continue
    const accel = map[action]
    if (!accel) continue
    try {
      if (!globalShortcut.register(accel, handlers[action])) failed.push(accel)
    } catch {
      failed.push(accel)
    }
  }
  return failed
}
