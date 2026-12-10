import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Chess } from 'chess.js'
import { describe, expect, it, vi } from 'vitest'
import { parseArchive } from '@shared/chesscom'
import { parsePgn } from '@shared/pgn'
import { START_FEN } from '@shared/board'
import { ChessComClient, PlayerLookup } from '../src/main/chesscom'
import { Repo, moveKey } from '../src/main/db/repo'
import { GameService } from '../src/main/games'
import type { EngineManager } from '../src/main/engine/manager'
import type { GradedMove, ReviewProgress } from '@shared/types'

/** Answers every position with its first legal move at the asked depth, after `delayMs`. */
function fakeEngine(delayMs = 1) {
  const calls: { fen: string; depth: number }[] = []
  const engine = {
    calls,
    async analyse(fen: string, opts: { depth?: number }) {
      const depth = opts.depth ?? 1
      calls.push({ fen, depth })
      await new Promise((r) => setTimeout(r, delayMs))
      const m = new Chess(fen).moves({ verbose: true })[0]
      return {
        fen,
        depth,
        lines: m ? [{ multipv: 1, depth, score: { cp: 0 }, pv: [m.from + m.to + (m.promotion ?? '')] }] : []
      }
    }
  }
  return engine
}

const GAME = '[Date "2026.12.10"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *'
const OTHER = '[Date "2026.12.10"]\n\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 *'

function setup(delayMs = 1) {
  const repo = new Repo(':memory:')
  const engine = fakeEngine(delayMs)
  let depth = 6
  let notified = 0
  const games = new GameService(repo, engine as unknown as EngineManager, () => notified++, () => depth)
  const progress: ReviewProgress[][] = []
  games.onProgress((p) => progress.push(p))
  return {
    repo,
    engine,
    games,
    progress,
    setDepth: (d: number) => (depth = d),
    notified: () => notified
  }
}

async function settled(games: GameService, id: number) {
  await vi.waitFor(() => expect(games.isQueued(id)).toBe(false), { timeout: 5000 })
}

describe('review queue', () => {
  it('imports the same PGN once, however often it is pasted', async () => {
    const { repo, games } = setup()
    const [a] = games.importPgn(GAME)
    const [b] = games.importPgn(GAME)
    expect(b).toBe(a)
    expect(repo.listGames()).toHaveLength(1)
    expect(games.progress().filter((p) => p.gameId === a)).toHaveLength(1)
    await settled(games, a)
    // pasted again after the review: still the same game, not reviewed again
    expect(games.importPgn(GAME)).toEqual([a])
    expect(games.isQueued(a)).toBe(false)
    games.stop()
  })

  it('keeps one copy when a paste holds the same game twice', () => {
    const { repo, games } = setup()
    const ids = games.importPgn(`${GAME}\n\n${GAME}\n\n${OTHER}`)
    expect(new Set(ids).size).toBe(2)
    expect(repo.listGames()).toHaveLength(2)
    games.stop()
  })

  it('never queues a game twice', async () => {
    const { games, engine } = setup()
    const [id] = games.importPgn(GAME)
    await settled(games, id)
    const before = engine.calls.length
    games.refine(id)
    games.refine(id)
    games.refine(id)
    await settled(games, id)
    // one deeper pass: each of the 11 positions analysed once
    expect(engine.calls.length - before).toBe(11)
    games.stop()
  })

  it('runs the deeper pass on a live game silently and swaps the moves in once', async () => {
    const { repo, games, progress, setDepth, notified } = setup()
    const [id] = games.importPgn(GAME)
    await settled(games, id)
    expect(repo.getGame(id)!.moves.every((m) => m.depth === 6)).toBe(true)
    progress.length = 0
    const n = notified()
    setDepth(9)
    games.refine(id)
    expect(games.progress()).toEqual([])
    // nothing changes on screen while it runs
    await vi.waitFor(() => expect(games.isQueued(id)).toBe(true))
    expect(repo.getGame(id)!.moves.every((m) => m.depth === 6)).toBe(true)
    await settled(games, id)
    expect(repo.getGame(id)!.moves.every((m) => m.depth === 9)).toBe(true)
    expect(repo.getGame(id)!.analysisDepth).toBe(9)
    expect(progress.every((p) => p.length === 0)).toBe(true)
    // one update when the moves land (and none per move)
    expect(notified() - n).toBe(1)
    games.stop()
  })

  it('lets an import go ahead of a silent pass, which then starts over', async () => {
    const { repo, games, setDepth } = setup(5)
    const [live] = games.importPgn(GAME)
    await settled(games, live)
    setDepth(9)
    games.refine(live)
    await vi.waitFor(() => expect(games.isQueued(live)).toBe(true))
    await new Promise((r) => setTimeout(r, 15))
    const [other] = games.importPgn(OTHER)
    // the import shows as the one under review, with nothing ahead of it
    expect(games.progress()).toEqual([expect.objectContaining({ gameId: other, ahead: 0 })])
    await settled(games, other)
    expect(games.isQueued(live)).toBe(true)
    await settled(games, live)
    expect(repo.getGame(live)!.moves.every((m) => m.depth === 9)).toBe(true)
    games.stop()
  })
})

describe('duplicate games', () => {
  function screenGame(repo: Repo, ucis: string[], startedAt: number, over: { gaps?: boolean } = {}): number {
    const id = repo.createGame({ startedAt, source: 'screen', playerColor: 'w', initialFen: START_FEN, moveKey: moveKey(ucis) })
    const c = new Chess()
    ucis.forEach((u, ply) => {
      const fenBefore = c.fen()
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
      repo.putMove(id, {
        ply,
        san: m.san,
        uci: u,
        color: m.color,
        fenBefore,
        fenAfter: c.fen(),
        evalBefore: { cp: 0 },
        evalAfter: { cp: 0 },
        bestUci: u,
        bestSan: m.san,
        loss: 0,
        accuracy: 100,
        grade: 'best',
        lines: [],
        refutation: null,
        motifs: [],
        explanation: '',
        depth: 10
      } as GradedMove)
    })
    repo.updateGame(id, { endedAt: startedAt + 10 * 60_000, hasGaps: over.gaps ?? false })
    return id
  }
  const ucis = parsePgn(GAME)[0].ucis

  it('hides copies saved before, keeps the best one, and deletes copies with it', () => {
    const repo = new Repo(':memory:')
    const t = Date.UTC(2026, 11, 10, 12)
    const a = screenGame(repo, ucis, t, { gaps: true })
    const b = repo.createGame({ startedAt: t + 60_000, source: 'chesscom', playerColor: 'w', initialFen: START_FEN, moveKey: moveKey(ucis), externalId: 'x1' })
    // the same short line much later is another game
    const c = screenGame(repo, ucis, t + 5 * 3_600_000)
    expect(repo.listGames()).toHaveLength(3)
    expect(repo.markDuplicates()).toBe(1)
    expect(repo.listGames().map((g) => g.id).sort()).toEqual([b, c].sort())
    expect(repo.canonicalId(a)).toBe(b)
    expect(repo.getGame(a)).not.toBeNull()
    repo.deleteGame(b)
    expect(repo.getGame(a)).toBeNull()
    expect(repo.listGames().map((g) => g.id)).toEqual([c])
  })

  it('does not merge two chess.com games, however alike', () => {
    const repo = new Repo(':memory:')
    const t = Date.UTC(2026, 11, 10, 12)
    for (const ext of ['x1', 'x2']) {
      repo.createGame({ startedAt: t, source: 'chesscom', playerColor: 'w', initialFen: START_FEN, moveKey: moveKey(ucis), externalId: ext })
    }
    expect(repo.markDuplicates()).toBe(0)
    expect(repo.listGames()).toHaveLength(2)
  })
})

describe('chess.com games recorded live', () => {
  const archive = JSON.parse(readFileSync(join(__dirname, 'fixtures/chesscom-archive.json'), 'utf8'))
  const cc = parseArchive(archive, 'testplayer')
  const game = cc.find((g) => g.id === 'uuid-1002')!
  const gameUcis = parsePgn(game.pgn)[0].ucis

  function live(repo: Repo, ucisList: string[]): number {
    const id = repo.createGame({ startedAt: game.endTime - 15 * 60_000, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    const c = new Chess()
    ucisList.forEach((u, ply) => {
      const fenBefore = c.fen()
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
      repo.putMove(id, {
        ply,
        san: m.san,
        uci: u,
        color: m.color,
        fenBefore,
        fenAfter: c.fen(),
        evalBefore: { cp: 0 },
        evalAfter: { cp: 0 },
        bestUci: u,
        bestSan: m.san,
        loss: 0,
        accuracy: 100,
        grade: 'best',
        lines: [],
        refutation: null,
        motifs: [],
        explanation: '',
        depth: 10
      } as GradedMove)
    })
    repo.updateGame(id, { endedAt: game.endTime + 20_000, moveKey: moveKey(ucisList) })
    return id
  }

  const noFetch = new ChessComClient(async () => {
    throw new Error('no network in tests')
  })

  it('links a live game to its chess.com game, so importing it opens the live game', () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, fakeEngine() as unknown as EngineManager, () => {}, () => 6)
    // capture missed the last move
    const id = live(repo, gameUcis.slice(0, -1))
    const lookup = new PlayerLookup(noFetch, repo, () => 'testplayer', () => {})
    expect(lookup.linkRecorded(cc)).toBe(1)
    expect(repo.getGame(id)!.externalId).toBe('uuid-1002')
    expect(repo.getGame(id)!.white).toBe('TestPlayer')
    expect(games.importPgn(game.pgn, { source: 'chesscom', player: 'testplayer', externalId: game.id, startedAt: game.endTime })).toEqual([id])
    expect(repo.listGames()).toHaveLength(1)
    // nothing left to link
    expect(lookup.linkRecorded(cc)).toBe(0)
    games.stop()
  })

  it('imports onto a live game with the same moves even before it is linked', () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, fakeEngine() as unknown as EngineManager, () => {}, () => 6)
    const id = live(repo, gameUcis)
    expect(games.importPgn(game.pgn, { source: 'chesscom', player: 'testplayer', externalId: game.id, startedAt: game.endTime })).toEqual([id])
    expect(repo.getGame(id)!.externalId).toBe('uuid-1002')
    expect(repo.listGames()).toHaveLength(1)
    // the live game keeps its grades: no second review
    expect(games.isQueued(id)).toBe(false)
    games.stop()
  })

  it('hides a live game behind the same game imported from chess.com first', async () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, { analyse: () => new Promise(() => {}) } as unknown as EngineManager, () => {}, () => 6)
    const [imported] = games.importPgn(game.pgn, { source: 'chesscom', player: 'testplayer', externalId: game.id, startedAt: game.endTime })
    const id = live(repo, gameUcis.slice(0, -1))
    const lookup = new PlayerLookup(noFetch, repo, () => 'testplayer', () => {})
    expect(lookup.linkRecorded(cc)).toBe(1)
    expect(repo.listGames().map((g) => g.id)).toEqual([imported])
    expect(repo.canonicalId(id)).toBe(imported)
    games.stop()
  })
})

describe('PGN dates', () => {
  it('reads Date as a local day and prefers UTCDate with UTCTime', () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, { analyse: () => new Promise(() => {}) } as unknown as EngineManager, () => {}, () => 6)
    const [a] = games.importPgn('[Date "2026.12.10"]\n\n1. e4 e5 *')
    expect(new Date(repo.getGame(a)!.startedAt).getDate()).toBe(10)
    const [b] = games.importPgn('[Date "2026.12.10"]\n[UTCDate "2026.12.10"]\n[UTCTime "18:30:05"]\n\n1. d4 d5 *')
    expect(repo.getGame(b)!.startedAt).toBe(Date.UTC(2026, 11, 10, 18, 30, 5))
    games.stop()
  })
})
