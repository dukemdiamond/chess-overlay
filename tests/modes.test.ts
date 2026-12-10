import { describe, expect, it } from 'vitest'
import {
  activeMode,
  addMode,
  allModes,
  cleanModes,
  deleteMode,
  fromOldSwitches,
  nextMode,
  eloCapOf,
  renameMode,
  setEloCap,
  setViewOption,
  type ModeSettings
} from '@shared/modes'

const start: ModeSettings = { modeId: 'all', customModes: [] }

describe('modes', () => {
  it('has All and Learn built in', () => {
    expect(allModes(start).map((m) => m.name)).toEqual(['All', 'Learn'])
    const learn = activeMode({ ...start, modeId: 'learn' }).view
    expect(learn.evalBar).toBe(false)
    expect(learn.ownMovesOnly).toBe(true)
    expect(learn.better).toBe(true)
  })

  it('falls back to All for an unknown mode', () => {
    expect(activeMode({ ...start, modeId: 'gone' }).id).toBe('all')
  })

  it('copies a built-in mode instead of changing it', () => {
    const s = setViewOption(start, 'evalBar', false)
    expect(s.customModes).toHaveLength(1)
    expect(activeMode(s).name).toBe('Custom')
    expect(activeMode(s).view.evalBar).toBe(false)
    expect(activeMode(start).view.evalBar).toBe(true)
  })

  it('changes a custom mode in place', () => {
    const s = setViewOption(setViewOption(start, 'evalBar', false), 'line', false)
    expect(s.customModes).toHaveLength(1)
    expect(activeMode(s).view).toMatchObject({ evalBar: false, line: false })
  })

  it('names new modes Custom, Custom 2, ...', () => {
    const a = addMode(start)
    const b = addMode(a)
    expect(b.customModes.map((m) => m.name)).toEqual(['Custom', 'Custom 2'])
  })

  it('renames custom modes only', () => {
    const s = addMode(start)
    const id = s.customModes[0].id
    expect(activeMode(renameMode(s, id, '  Blitz  ')).name).toBe('Blitz')
    expect(renameMode(s, id, '   ')).toBe(s)
    expect(renameMode(s, 'all', 'Mine')).toBe(s)
  })

  it('goes back to All after deleting the active mode', () => {
    const s = addMode(start)
    const d = deleteMode(s, s.customModes[0].id)
    expect(d).toEqual(start)
    expect(deleteMode(s, 'learn')).toBe(s)
  })

  it('cycles through every mode', () => {
    const s = addMode(start)
    expect(nextMode({ ...s, modeId: 'all' })).toBe('learn')
    expect(nextMode({ ...s, modeId: 'learn' })).toBe(s.customModes[0].id)
    expect(nextMode(s)).toBe('all')
  })

  it('fills in switches missing from saved modes', () => {
    const [m] = cleanModes([{ id: 'x', name: 'Old', view: { evalBar: false } }, { id: 'all', name: 'All' }, null])
    expect(m.view.evalBar).toBe(false)
    expect(m.view.ask).toBe(true)
    expect(cleanModes('nope')).toEqual([])
  })

  it('keeps old switches that were turned off', () => {
    expect(fromOldSwitches({ showPanel: true, showEvalBar: true })).toBeNull()
    const s = fromOldSwitches({ showEvalBar: false })!
    expect(activeMode(s).view).toMatchObject({ evalBar: false, panel: true, badges: true })
  })

  it('sets an Elo cap on a copy of a built-in mode, and on a custom mode in place', () => {
    expect(eloCapOf(start)).toBeNull()
    const a = setEloCap(start, 1600)
    expect(a.customModes).toHaveLength(1)
    expect(eloCapOf(a)).toBe(1600)
    const b = setEloCap(a, null)
    expect(b.customModes).toHaveLength(1)
    expect(eloCapOf(b)).toBeNull()
  })

  it('drops an Elo cap Stockfish cannot play at', () => {
    const [m] = cleanModes([{ id: 'x', name: 'X', view: {}, eloCap: 800 }])
    expect(m.eloCap).toBeNull()
    const [n] = cleanModes([{ id: 'y', name: 'Y', view: {}, eloCap: 1800 }])
    expect(n.eloCap).toBe(1800)
  })
})
