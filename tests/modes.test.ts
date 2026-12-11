import { describe, expect, it } from 'vitest'
import {
  activeMode,
  addMode,
  allModes,
  cleanModes,
  deleteMode,
  editMode,
  fromOldSwitches,
  nextMode,
  eloCapOf,
  renameMode,
  setEloCap,
  setViewOption,
  showsMove,
  type ModeSettings
} from '@shared/modes'

const start: ModeSettings = { modeId: 'all', customModes: [] }

describe('modes', () => {
  it('has All, Learn, White and Black built in', () => {
    expect(allModes(start).map((m) => m.name)).toEqual(['All', 'Learn', 'White', 'Black'])
    const learn = activeMode({ ...start, modeId: 'learn' }).view
    expect(learn.evalBar).toBe(false)
    expect(learn.side).toBe('mine')
    expect(learn.better).toBe(true)
    expect(activeMode({ ...start, modeId: 'white' }).view.side).toBe('white')
    expect(activeMode({ ...start, modeId: 'black' }).view.side).toBe('black')
  })

  it('shows moves by side', () => {
    expect(showsMove({ side: 'both' }, 'b', 'w')).toBe(true)
    expect(showsMove({ side: 'mine' }, 'w', 'w')).toBe(true)
    expect(showsMove({ side: 'mine' }, 'b', 'w')).toBe(false)
    expect(showsMove({ side: 'white' }, 'w', 'b')).toBe(true)
    expect(showsMove({ side: 'white' }, 'b', 'b')).toBe(false)
    expect(showsMove({ side: 'black' }, 'b', 'w')).toBe(true)
    expect(showsMove({ side: 'black' }, 'w', 'w')).toBe(false)
  })

  it('turns the old "only my moves" switch into the side choice', () => {
    const [mine, both, kept] = cleanModes([
      { id: 'a', name: 'A', view: { ownMovesOnly: true } },
      { id: 'b', name: 'B', view: { ownMovesOnly: false } },
      { id: 'c', name: 'C', view: { side: 'black', ownMovesOnly: true } }
    ])
    expect(mine.view.side).toBe('mine')
    expect(both.view.side).toBe('both')
    expect(kept.view.side).toBe('black')
    expect('ownMovesOnly' in mine.view).toBe(false)
  })

  it('copies a built-in mode when its side changes', () => {
    const s = setViewOption(start, 'side', 'black')
    expect(activeMode(s).view.side).toBe('black')
    expect(activeMode(start).view.side).toBe('both')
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
    expect(deleteMode(s, 'white')).toBe(s)
  })

  it('cycles through every mode', () => {
    const s = addMode(start)
    expect(nextMode({ ...s, modeId: 'all' })).toBe('learn')
    expect(nextMode({ ...s, modeId: 'learn' })).toBe('white')
    expect(nextMode({ ...s, modeId: 'black' })).toBe(s.customModes[0].id)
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

describe('editMode', () => {
  it('edits a mode that is not active without switching to it', () => {
    const s = { modeId: 'all', customModes: [] }
    const made = editMode(s, 'learn', (m) => setViewOption(m, 'badges', false))
    expect(made.next.modeId).toBe('all')
    expect(made.id).not.toBe('learn')
    const copy = made.next.customModes.find((m) => m.id === made.id)!
    expect(copy.view.badges).toBe(false)
    expect(copy.view.evalBar).toBe(false)

    const again = editMode(made.next, made.id, (m) => setEloCap(m, 1400))
    expect(again.id).toBe(made.id)
    expect(again.next.modeId).toBe('all')
    expect(again.next.customModes[0].eloCap).toBe(1400)
  })
})
