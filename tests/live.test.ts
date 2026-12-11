import { describe, expect, it, afterAll, vi } from 'vitest'
import { resolve } from 'node:path'
import { Chess } from 'chess.js'
import { Repo } from '../src/main/db/repo'
import { CappedEngine } from '../src/main/engine/capped'
import { EngineManager, findEngine } from '../src/main/engine/manager'
import { GameService } from '../src/main/games'
import { LiveService } from '../src/main/live'
import { START_FEN, START_PLACEMENT, placementFromFen } from '@shared/board'
import type { CaptureReport } from '@shared/ipc'
import type { BoardLocation, GradedMove, LiveState } from '@shared/types'

const enginePath = findEngine('', resolve(import.meta.dirname, '../resources'))
const withEngine = enginePath ? describe : describe.skip

function report(placement: string | null, extra: Partial<CaptureReport> = {}): CaptureReport {
  return {
    board: { x: 400, y: 200, size: 1200 },
    frameWidth: 3200,
    frameHeight: 2000,
    placement,
    confidence: 0.9,
    penalty: null,
    bottom: 'w',
    hasTemplates: true,
    ...extra
  }
}

withEngine('LiveService', () => {
  const engine = new EngineManager(() => ({ path: enginePath!, threads: 2, hashMb: 64 }))
  afterAll(() => engine.shutdown())

  const capped = new CappedEngine(() => ({ path: enginePath!, threads: 1, hashMb: 16 }))
  afterAll(() => capped.shutdown())

  function setup(eloCap: number | null = null, extra: Partial<ConstructorParameters<typeof LiveService>[0]> = {}) {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, engine, () => undefined, () => 6)
    const states: LiveState[] = []
    const moves: GradedMove[] = []
    const boards: (BoardLocation | null)[] = []
    const mates: number[] = []
    const live = new LiveService({
      repo,
      engine,
      games,
      movetime: () => 60,
      eloCap: () => eloCap,
      cappedMove: (fen, elo) => capped.pick(fen, elo),
      display: () => ({ id: 7, bounds: { x: 0, y: 0, width: 1600, height: 1000 } }),
      emit: {
        state: (s) => states.push(s),
        move: (_id, m) => moves.push(m),
        eval: () => undefined,
        board: (b) => boards.push(b),
        gamesChanged: () => undefined,
        mate: (id) => mates.push(id)
      },
      // readings arrive back to back here, so nothing has to hold for a while
      stableMs: 0,
      ...extra
    })
    const feed = (p: string) => {
      live.onReport(report(p))
      live.onReport(report(p))
    }
    const play = (sans: string[], from = START_FEN) => {
      const c = new Chess(from)
      for (const s of sans) {
        c.move(s)
        feed(placementFromFen(c.fen()))
      }
    }
    return { repo, games, live, states, moves, boards, mates, feed, play }
  }

  it('maps the board to screen coordinates and waits for templates', () => {
    const { live, boards, states } = setup()
    live.setWatch('searching')
    live.onReport(report(null, { hasTemplates: false }))
    expect(boards.at(-1)).toEqual({ rect: { x: 200, y: 100, width: 600, height: 600 }, displayId: 7, bottom: 'w' })
    expect(states.at(-1)?.watch).toBe('waiting-for-start')
  })

  it('records and grades a game, then closes it at mate', async () => {
    const { repo, games, live, moves, feed, play } = setup()
    live.setWatch('searching')
    feed(START_PLACEMENT)
    const id = live.state().gameId!
    expect(id).toBeGreaterThan(0)
    play(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'])
    await live.close()
    games.stop()

    expect(moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'])
    const nf6 = moves[5]
    expect(['mistake', 'blunder']).toContain(nf6.grade)
    expect(nf6.bestSan).not.toBe('Nf6')
    expect(moves[6].grade).toBe('best')
    expect(moves[6].explanation).toBe('Checkmate.')

    const g = repo.getGame(id)!
    expect(g.result).toBe('1-0')
    expect(g.endedAt).not.toBeNull()
    expect(g.moves.length).toBe(7)
    expect(g.accuracyWhite).not.toBeNull()
    expect(g.source).toBe('screen')
    // the finished game stays on screen until the next one starts
    expect(live.state().gameId).toBe(id)
    expect(live.state().moves).toHaveLength(7)
  })

  it('under an Elo cap, suggests the move Stockfish at that rating plays', async () => {
    const { live, games, moves, feed, play } = setup(1400)
    live.setWatch('searching')
    feed(START_PLACEMENT)
    play(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6'])
    await vi.waitFor(() => expect(moves.find((m) => m.san === 'Nf6' && m.capped)).toBeTruthy(), { timeout: 15000 })
    const nf6 = moves.find((m) => m.san === 'Nf6' && m.capped)!
    expect(nf6.capped!.elo).toBe(1400)
    expect(nf6.capped!.uci).not.toBe(nf6.uci)
    expect(nf6.capped!.san).toMatch(/^[A-Za-z]/)
    await live.close()
    games.stop()
  })

  it('ends a game the linked site lists as over, such as a resignation', async () => {
    const asked: string[][] = []
    const { live, games, feed, play, repo } = setup(null, {
      quietChecksMs: [30, 60],
      // the site lists the game only once it is over
      endedOnSite: async (_id, rec) => {
        asked.push(rec.ucis)
        return rec.ucis.length === 4 ? '0-1' : null
      }
    })
    live.setWatch('searching')
    feed(START_PLACEMENT)
    const id = live.state().gameId!
    play(['e4', 'e5'])
    await vi.waitFor(() => expect(asked.length).toBe(2), { timeout: 5000 })
    expect(repo.getGame(id)!.endedAt).toBeNull()
    play(['Nf3', 'Nc6'], 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2')
    await vi.waitFor(() => expect(asked.at(-1)?.length).toBe(4), { timeout: 5000 })
    await vi.waitFor(() => expect(repo.getGame(id)!.endedAt).not.toBeNull(), { timeout: 10000 })
    expect(repo.getGame(id)!.result).toBe('0-1')
    expect(asked.at(-1)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6'])
    await live.close()
    games.stop()
  })

  it('reports a checkmate once the game is saved, but not other endings', async () => {
    const { live, games, mates, feed, play, repo } = setup()
    live.setWatch('searching')
    feed(START_PLACEMENT)
    const id = live.state().gameId!
    play(['f3', 'e5', 'g4', 'Qh4#'])
    await vi.waitFor(() => expect(mates).toEqual([id]), { timeout: 10000 })
    expect(repo.getGame(id)!.endedAt).not.toBeNull()

    // a game that just stops is not a mate
    feed(START_PLACEMENT)
    play(['e4', 'e5'])
    await live.close()
    games.stop()
    expect(mates).toEqual([id])
  })

  it('drops taken-back moves and deletes games with no moves', async () => {
    const { repo, games, live, feed, play } = setup()
    live.setWatch('searching')
    feed(START_PLACEMENT)
    const first = live.state().gameId!
    play(['d4', 'd5', 'c4'])
    // take back c4, then play Nf3 instead
    const afterD5 = 'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2'
    feed(placementFromFen(afterD5))
    play(['Nf3'], afterD5)
    feed(START_PLACEMENT)
    const second = live.state().gameId!
    expect(second).not.toBe(first)
    live.pause()
    await live.close()
    games.stop()

    const g = repo.getGame(first)!
    expect(g.moves.map((m) => m.san)).toEqual(['d4', 'd5', 'Nf3'])
    expect(repo.getGame(second)).toBeNull()
    expect(live.state().watch).toBe('paused')
  })

  it('finishes the game on quit even while grading is behind', async () => {
    const { repo, games, live, moves, feed, play } = setup()
    live.setWatch('searching')
    feed(START_PLACEMENT)
    const id = live.state().gameId!
    play(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7'])
    while (!moves.length) await new Promise((r) => setTimeout(r, 10))
    await live.close(1)
    games.stop()
    const g = repo.getGame(id)!
    expect(g.endedAt).not.toBeNull()
    expect(g.moves.length).toBeLessThanOrEqual(10)
  })
})
