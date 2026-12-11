import { describe, expect, it } from 'vitest'
import { run } from './helpers/noisy'

/*
 * Random games read through the kinds of trouble seen in real logs, with per-square
 * penalties like the board reader gives. Every move must come out, in order, with no
 * extra moves and the game never lost.
 */

describe('tracking through noisy readings', () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8]

  it('gets every move when single squares flicker and some are always misread', () => {
    for (const seed of seeds) {
      const { want, got, events } = run(seed, { flicker: 0.5, fast: 0, slip: 0, stuck: 3 })
      expect(got, `seed ${seed}`).toEqual(want)
      expect(events.filter((e) => e.type === 'lost' || e.type === 'takeback'), `seed ${seed}`).toEqual([])
    }
  })

  it('gets every move when moves come too fast to see each position', () => {
    for (const seed of seeds) {
      const { want, got } = run(seed + 100, { flicker: 0.2, fast: 0.35, slip: 0, stuck: 1 })
      expect(got, `seed ${seed}`).toEqual(want)
    }
  })

  // games that once went wrong: a piece moving twice in a burst (a3 then a4, Qa3 then Qxh3),
  // three quick moves in either order, a promotion inside a burst
  it('gets bursts of quick moves in the right order', () => {
    for (const seed of [108, 2001, 2013, 2017, 2026, 50381]) {
      const { want, got } = run(seed, { flicker: 0.2, fast: 0.35, slip: 0, stuck: 1 })
      expect(got, `seed ${seed}`).toEqual(want)
    }
  })

  it('keeps the game when the board is read out of line for a few seconds', () => {
    for (const seed of seeds) {
      const { want, got, events } = run(seed + 200, { flicker: 0.2, fast: 0, slip: 0.15, stuck: 1 })
      expect(got, `seed ${seed}`).toEqual(want)
      expect(events.filter((e) => e.type === 'lost'), `seed ${seed}`).toEqual([])
    }
  })
})
