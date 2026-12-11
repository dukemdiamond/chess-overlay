import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GameTracker, type TrackerEvent } from '@shared/tracker'

/*
 * Real games, as the board reader saw them, cut from live.log: every reading's time,
 * confidence and placement. These are the games the old tracker lost moves in. Most
 * readings here had a confidence under 0.2, several squares misread the same way for
 * whole stretches, frames caught mid-animation, and in one game the board was read a
 * file out of line for six seconds.
 *
 * Each reading is fed again every 100 ms until the next one, as capture resends an
 * unchanged frame, with the same 180 ms hold the app uses.
 */

function replay(name: string): TrackerEvent[] {
  const rows = readFileSync(resolve(import.meta.dirname, 'fixtures/live', name), 'utf8')
    .trim()
    .split('\n')
    .map((l) => {
      const [time, , placement] = l.split(' ')
      return { t: Date.parse(time), placement: placement === 'null' ? null : placement }
    })
  const tracker = new GameTracker({ stableMs: 180 })
  const events: TrackerEvent[] = []
  rows.forEach((r, i) => {
    if (!r.placement) return
    const next = rows[i + 1]?.t ?? r.t + 1000
    const times = Math.max(1, Math.min(30, Math.round((next - r.t) / 100)))
    for (let k = 0; k < times; k++) events.push(...tracker.push(r.placement, r.t + k * 100))
  })
  return events
}

/** The moves of the first game in the events, with takebacks applied. */
function firstGame(events: TrackerEvent[]): string[] {
  const start = events.findIndex((e) => e.type === 'new-game')
  const sans: string[] = []
  for (const e of events.slice(start + 1)) {
    if (e.type === 'new-game' || e.type === 'lost') break
    if (e.type === 'move') sans.push(e.san)
    if (e.type === 'takeback') sans.length = e.toPly
  }
  return sans
}

const split = (s: string) => s.trim().split(/\s+/)

describe('tracking real games from the log', () => {
  it('follows the Opera Game though nearly every reading had a confidence under 0.2', () => {
    const ev = replay('opera-game.log')
    expect(firstGame(ev)).toEqual(
      split(`e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5
        Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#`)
    )
  })

  it('keeps one game going while the board is read a file out of line', () => {
    const ev = replay('grid-slip.log')
    expect(ev.filter((e) => e.type === 'lost')).toEqual([])
    expect(firstGame(ev)).toEqual(
      split(`e4 e5 Nf3 Bc5 Nxe5 Qf6 d4 Qxe5 dxe5 Ne7 c3 Nbc6 b4 a6 bxc5 Rf8 a4 b5 axb5 Nf5
        bxc6 d5 cxd6 Rb8 dxc7 f6 cxb8=Q Kf7 Bc4+ Ke7 Qc7+ Ke8 Qdd8#`)
    )
    // and no move is guessed from a frame caught mid-animation and then taken back
    expect(ev.filter((e) => e.type === 'takeback')).toEqual([])
  })

  it('follows a quick game to mate', () => {
    expect(firstGame(replay('quick-mate.log'))).toEqual(
      split(`e4 e5 Nf3 Nf6 Nxe5 Bc5 d4 Bb6 Nc3 d5 exd5 c6 Bg5 O-O Bc4 cxd5 Nxd5 Be6 Bxf6 g6
        Bxd8 Rxd8 Ne7+ Kh8 Qf3 Bxd4 Qf6#`)
    )
  })

  it('keeps up with a bot moving every second while the reader mixes up bishops, rooks and pawns', () => {
    const ev = replay('fast-bot.log')
    expect(ev.filter((e) => e.type === 'lost')).toEqual([])
    const sans = firstGame(ev)
    expect(sans.slice(0, 7)).toEqual(split('e4 c5 Nf3 e6 c3 Nf6 e5'))
    expect(sans.length).toBeGreaterThanOrEqual(28)
  })
})
