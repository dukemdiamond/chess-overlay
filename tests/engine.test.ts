import { describe, expect, it, afterAll } from 'vitest'
import { resolve } from 'node:path'
import { parseInfo, UciEngine } from '../src/main/engine/uci'
import { EngineManager, findEngine } from '../src/main/engine/manager'
import { reviewGame, accuracies } from '@shared/review'
import { START_FEN } from '@shared/board'

describe('parseInfo', () => {
  it('reads depth, multipv, score and pv', () => {
    const l = parseInfo('info depth 20 seldepth 28 multipv 2 score cp 34 nodes 1 nps 1 time 5 pv e2e4 e7e5 g1f3', true)
    expect(l).toEqual({ multipv: 2, depth: 20, score: { cp: 34 }, pv: ['e2e4', 'e7e5', 'g1f3'] })
  })
  it('flips scores to White’s view when Black is to move', () => {
    expect(parseInfo('info depth 9 multipv 1 score mate 3 pv d8h4', false)?.score).toEqual({ mate: -3 })
    expect(parseInfo('info depth 9 multipv 1 score cp -50 pv d8h4', false)?.score).toEqual({ cp: 50 })
  })
  it('skips bound scores and lines without pv', () => {
    expect(parseInfo('info depth 12 multipv 1 score cp 20 lowerbound pv e2e4', true)).toBeNull()
    expect(parseInfo('info depth 12 currmove e2e4 currmovenumber 1', true)).toBeNull()
  })
})

const enginePath = findEngine('', resolve(__dirname, '../resources'))
const withEngine = enginePath ? describe : describe.skip

withEngine('stockfish', () => {
  const manager = new EngineManager(() => ({ path: enginePath!, threads: 2, hashMb: 64 }))
  afterAll(() => manager.shutdown())

  it('finds mate in one', async () => {
    const e = new UciEngine(enginePath!)
    await e.start({ Threads: 1 })
    const a = await e.search('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', { depth: 10, multipv: 2 })
    e.quit()
    expect(a.lines[0].pv[0]).toBe('a1a8')
    expect(a.lines[0].score).toEqual({ mate: 1 })
    expect(a.lines).toHaveLength(2)
  })

  it('caches and shares identical requests', async () => {
    const [a, b] = await Promise.all([
      manager.analyse(START_FEN, { depth: 10 }),
      manager.analyse(START_FEN, { depth: 10 })
    ])
    expect(a).toBe(b)
    expect(manager.cached(START_FEN, 3, 10)).toBe(a)
  })

  it('lets live work jump ahead of background work', async () => {
    const order: string[] = []
    const bg = manager.analyse('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', { depth: 22, priority: 'background' }).then(() => order.push('bg'))
    await new Promise((r) => setTimeout(r, 50))
    const live = manager.analyse('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', { movetime: 100, priority: 'live' }).then(() => order.push('live'))
    await Promise.all([bg, live])
    expect(order).toEqual(['live', 'bg'])
  })

  it('reviews a short game with a blunder', async () => {
    // 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#
    const moves = ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7']
    const graded = await reviewGame(START_FEN, moves, (fen) => manager.analyse(fen, { depth: 12 }))
    expect(graded).toHaveLength(7)
    expect(graded[5].san).toBe('Nf6')
    expect(graded[5].grade).toBe('blunder')
    expect(graded[5].motifs[0].kind).toBe('mate')
    expect(graded[5].explanation).toMatch(/^Allows mate in 1/)
    expect(graded[6].grade).toBe('best')
    expect(graded[0].grade).toBe('book')
    const acc = accuracies(graded)
    expect(acc.w!).toBeGreaterThan(acc.b!)
  })
})
