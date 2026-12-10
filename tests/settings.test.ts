import { describe, expect, it } from 'vitest'
import { DEFAULT_SHORTCUTS, SHORTCUT_LABELS, acceleratorKeys, defaultSettings } from '../src/shared/settings'

describe('settings defaults', () => {
  it('gives every shortcut its own keys and a label', () => {
    const accels = Object.values(DEFAULT_SHORTCUTS)
    expect(new Set(accels).size).toBe(accels.length)
    expect(Object.keys(SHORTCUT_LABELS).sort()).toEqual(Object.keys(DEFAULT_SHORTCUTS).sort())
  })

  it('leaves editor and Finder keys alone for the toggles', () => {
    for (const taken of ['CommandOrControl+Shift+P', 'CommandOrControl+Shift+E', 'CommandOrControl+Shift+G']) {
      expect(Object.values(DEFAULT_SHORTCUTS)).not.toContain(taken)
    }
  })

  it('starts in the All mode with a medium panel', () => {
    const s = defaultSettings(4)
    expect([s.modeId, s.customModes, s.panelSize]).toEqual(['all', [], 'medium'])
  })

  it('renders key caps per platform', () => {
    expect(acceleratorKeys('CommandOrControl+Alt+P', 'darwin')).toEqual(['⌘', '⌥', 'P'])
    expect(acceleratorKeys('CommandOrControl+Alt+P', 'win32')).toEqual(['Ctrl', 'Alt', 'P'])
  })
})
