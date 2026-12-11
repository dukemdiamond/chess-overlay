import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Chess } from 'chess.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { compareMoves, looseMatch, matchRecordedGame, parseArchive, resultOf, type RecordedGame } from '@shared/chesscom'
import { parsePgn } from '@shared/pgn'
import { START_FEN } from '@shared/board'
import { ChessComClient, PlayerLookup } from '../src/main/chesscom'
import { Repo } from '../src/main/db/repo'
import { GameService } from '../src/main/games'
import type { EngineManager } from '../src/main/engine/manager'
import type { GradedMove } from '@shared/types'

const archive = JSON.parse(readFileSync(join(__dirname, 'fixtures/chesscom-archive.json'), 'utf8'))
const games = parseArchive(archive, 'testplayer')
const byId = (id: string) => games.find((g) => g.id === id)!
const ucisOf = (id: string) => parsePgn(byId(id).pgn)[0].ucis
/** Seconds in the fixture, ms here. */
const T = 1_795_176_000_000

function recorded(ucis: string[], over: Partial<RecordedGame> = {}): RecordedGame {
  return { initialFen: START_FEN, ucis, startedAt: T - 15 * 60_000, endedAt: T + 20_000, ...over }
}

describe('compareMoves', () => {
  const a = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4', 'c3d4', 'c5b4']

  it('counts moves in common for the same game', () => {
    expect(compareMoves(a, a)).toBe(12)
  })

  it('allows the last two moves to be missing or different in longer games', () => {
    expect(compareMoves(a.slice(0, 10), a)).toBe(10)
    expect(compareMoves([...a.slice(0, 11), 'b1c3'], a)).toBe(11)
    expect(compareMoves(a, a.slice(0, 10))).toBe(10)
  })

  it('rejects games that differ earlier than that', () => {
    expect(compareMoves(a.slice(0, 9), a)).toBe(-1)
    expect(compareMoves(['d2d4', ...a.slice(1)], a)).toBe(-1)
  })

  it('needs short games to match exactly', () => {
    const fool = ['f2f3', 'e7e5', 'g2g4', 'd8h4']
    expect(compareMoves(fool, fool)).toBe(4)
    expect(compareMoves(fool.slice(0, 3), fool)).toBe(-1)
  })
})

describe('matchRecordedGame', () => {
  it('finds the game with the same moves and skips other variants', () => {
    const m = matchRecordedGame(recorded(ucisOf('uuid-1002')), games)
    expect(m?.id).toBe('uuid-1002')
    expect(m?.white).toEqual({ username: 'TestPlayer', rating: 1312 })
    expect(m?.black).toEqual({ username: 'RivalOne', rating: 1288 })
    expect(m?.url).toBe('https://www.chess.com/game/live/1002')
    // the chess960 copy of the same moves is not in the parsed archive
    expect(games.some((g) => g.id === 'uuid-1004')).toBe(false)
  })

  it('still matches when capture missed the last move or two', () => {
    const moves = ucisOf('uuid-1002')
    expect(matchRecordedGame(recorded(moves.slice(0, -1)), games)?.id).toBe('uuid-1002')
    expect(matchRecordedGame(recorded(moves.slice(0, -2)), games)?.id).toBe('uuid-1002')
    expect(matchRecordedGame(recorded(moves.slice(0, -3)), games)).toBeNull()
  })

  it('does not confuse games that share an opening', () => {
    const shared = ucisOf('uuid-1002').slice(0, 11)
    expect(matchRecordedGame(recorded(shared), games)).toBeNull()
    expect(matchRecordedGame(recorded(ucisOf('uuid-1001'), { startedAt: T - 2 * 3600_000, endedAt: T - 3600_000 }), games)?.id).toBe(
      'uuid-1001'
    )
  })

  it('needs the game to have ended around when the recording did', () => {
    const moves = ucisOf('uuid-1002')
    expect(matchRecordedGame(recorded(moves, { startedAt: T + 3600_000, endedAt: T + 2 * 3600_000 }), games)).toBeNull()
    expect(matchRecordedGame(recorded(moves, { startedAt: T - 5 * 3600_000, endedAt: T - 4 * 3600_000 }), games)).toBeNull()
  })

  it('matches a short game only exactly', () => {
    const fool = ucisOf('uuid-1003')
    const when = { startedAt: T, endedAt: T + 1_200_000 }
    expect(matchRecordedGame(recorded(fool, when), games)?.id).toBe('uuid-1003')
    expect(matchRecordedGame(recorded(fool.slice(0, 3), when), games)).toBeNull()
  })

  it('matches a recording that started mid-game', () => {
    const moves = ucisOf('uuid-1002')
    const c = new Chess()
    for (const u of moves.slice(0, 8)) c.move({ from: u.slice(0, 2), to: u.slice(2, 4) })
    expect(matchRecordedGame(recorded(moves.slice(8), { initialFen: c.fen() }), games)?.id).toBe('uuid-1002')
  })

  it('prefers the game that ended closest in time when two fit', () => {
    const copy = { ...byId('uuid-1002'), id: 'later', endTime: T + 25 * 60_000 }
    expect(matchRecordedGame(recorded(ucisOf('uuid-1002')), [copy, byId('uuid-1002')])?.id).toBe('uuid-1002')
  })

  it('gives the result from the player side', () => {
    expect(resultOf(byId('uuid-1002'))).toBe('1-0')
    expect(resultOf(byId('uuid-1003'))).toBe('0-1')
    expect(resultOf({ color: 'b', outcome: 'draw' })).toBe('1/2-1/2')
  })
})

/** Game 1002 as the screen might have read it: Bc4 and Nf3 caught in the other order. */
function swapped(): string[] {
  const m = ucisOf('uuid-1002')
  return [m[0], m[1], m[4], m[3], m[2], ...m.slice(5)]
}

describe('looseMatch', () => {
  it('finds the game when the recording got a move or two wrong', () => {
    const rec = recorded(swapped())
    expect(matchRecordedGame(rec, games)).toBeNull()
    expect(looseMatch(rec, games)?.id).toBe('uuid-1002')
  })

  it('does not link on a shared opening alone', () => {
    // the first 11 moves of 1002 are also the first 11 of 1001
    expect(looseMatch(recorded(ucisOf('uuid-1002').slice(0, 11)), games)).toBeNull()
  })

  it('needs the game to have ended around when the recording did', () => {
    expect(looseMatch(recorded(swapped(), { startedAt: T + 3600_000, endedAt: T + 2 * 3600_000 }), games)).toBeNull()
  })
})

describe('PlayerLookup', () => {
  // a minute after the fixture game: its month is the current one
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T + 60_000)
  })
  afterAll(() => vi.useRealTimers())
  const engine = { analyse: () => new Promise(() => {}) } as unknown as EngineManager
  const month = 'https://api.chess.com/pub/player/testplayer/games/2026/11'

  /** A finished live game holding the moves of fixture game 1002, minus the last one. */
  function liveGame(repo: Repo, ucis = ucisOf('uuid-1002').slice(0, -1)): number {
    const id = repo.createGame({ startedAt: T - 15 * 60_000, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    const c = new Chess()
    ucis.forEach((u, ply) => {
        const fenBefore = c.fen()
        const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4) })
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
    repo.updateGame(id, { endedAt: T + 20_000 })
    return id
  }

  it('finds a game still open on screen that the site lists as over, and links it', async () => {
    const repo = new Repo(':memory:')
    const id = liveGame(repo)
    repo.updateGame(id, { endedAt: null })
    let listed = false
    const fetchFn = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ games: listed ? archive.games : archive.games.filter((g: { uuid: string }) => g.uuid !== 'uuid-1002') })
    })
    const lookup = new PlayerLookup(new ChessComClient(fetchFn), repo, () => 'TestPlayer', () => {})
    const rec = { initialFen: START_FEN, ucis: ucisOf('uuid-1002').slice(0, -1), startedAt: T - 15 * 60_000 }
    // still being played: not in the archive yet
    expect(await lookup.endedOnSite(id, rec)).toBeNull()
    listed = true
    expect(await lookup.endedOnSite(id, rec)).toBe(resultOf(byId('uuid-1002')))
    expect(repo.getGame(id)!.externalId).toBe('uuid-1002')
    // the lookup after the game closes has nothing left to do
    expect(await lookup.afterGame(id, [])).toBe(true)
  })

  it('retries with backoff until the game shows up, then stores names, ratings and link', async () => {
    const repo = new Repo(':memory:')
    const id = liveGame(repo)
    let calls = 0
    const fetchFn = async (url: string) => {
      expect(url).toBe(month)
      calls++
      // the archive lags: the game is listed from the third request on
      const listed = calls >= 3 ? archive.games : archive.games.filter((g: { uuid: string }) => g.uuid !== 'uuid-1002')
      return { ok: true, status: 200, json: async () => ({ games: listed }) }
    }
    const waits: number[] = []
    let notified = 0
    const lookup = new PlayerLookup(
      new ChessComClient(fetchFn),
      repo,
      () => 'TestPlayer',
      () => notified++,
      async (ms) => void waits.push(ms)
    )
    expect(await lookup.afterGame(id, [10, 20, 40, 80])).toBe(true)
    expect(waits).toEqual([10, 20])
    const g = repo.getGame(id)!
    expect([g.white, g.black, g.whiteElo, g.blackElo]).toEqual(['TestPlayer', 'RivalOne', 1312, 1288])
    expect(g.url).toBe('https://www.chess.com/game/live/1002')
    expect(g.externalId).toBe('uuid-1002')
    expect(g.pgn).toContain('[White "TestPlayer"]')
    expect(notified).toBe(1)
    // opened later in the Analyzer: already checked, so no request
    expect(await lookup.ifNeeded(id)).toBe(false)
    expect(calls).toBe(3)
  })

  it('gives up after the last retry and marks the game checked', async () => {
    const repo = new Repo(':memory:')
    const id = liveGame(repo)
    let calls = 0
    const fetchFn = async () => {
      calls++
      return { ok: true, status: 200, json: async () => ({ games: [] }) }
    }
    const lookup = new PlayerLookup(new ChessComClient(fetchFn), repo, () => 'testplayer', () => {}, async () => {})
    expect(await lookup.afterGame(id, [1, 1])).toBe(false)
    expect(calls).toBe(3)
    expect(repo.getGame(id)!.white).toBeNull()
    expect(repo.playersCheckedAt(id)).not.toBeNull()
  })

  it('does nothing without a linked username', async () => {
    const repo = new Repo(':memory:')
    const id = liveGame(repo)
    let calls = 0
    const lookup = new PlayerLookup(
      new ChessComClient(async () => (calls++, { ok: true, status: 200, json: async () => archive })),
      repo,
      () => '',
      () => {}
    )
    expect(await lookup.afterGame(id)).toBe(false)
    expect(await lookup.ifNeeded(id)).toBe(false)
    expect(calls).toBe(0)
  })

  it('links a recording with a slipped move by itself, using the site moves', async () => {
    const repo = new Repo(':memory:')
    const service = new GameService(repo, engine, () => {}, () => 12)
    const id = liveGame(repo, swapped())
    const lookup = new PlayerLookup(
      new ChessComClient(async () => ({ ok: true, status: 200, json: async () => archive })),
      repo,
      () => 'testplayer',
      () => {},
      async () => {}
    ).setImporter((g, username) => service.importPgn(g.pgn, { source: 'chesscom', player: username, externalId: g.id, timeClass: g.timeClass })[0] ?? null)
    expect(await lookup.afterGame(id, [])).toBe(true)
    // the recording hides behind the imported game, which has the real moves and time control
    const shown = repo.getGame(repo.canonicalId(id))!
    expect(shown.id).not.toBe(id)
    expect(shown.externalId).toBe('uuid-1002')
    expect(shown.timeClass).toBe('rapid')
    expect(shown.source).toBe('chesscom')
    expect(shown.finalFen).toBe(parsePgn(byId('uuid-1002').pgn)[0].finalFen)
    expect(repo.listGames().map((g) => g.id)).toEqual([shown.id])
  })

  it('fills in the time control for a game linked before it was kept', async () => {
    const repo = new Repo(':memory:')
    const id = liveGame(repo)
    repo.updateGame(id, { externalId: 'uuid-1002', white: 'TestPlayer', black: 'RivalOne', playersCheckedAt: T })
    const lookup = new PlayerLookup(
      new ChessComClient(async () => ({ ok: true, status: 200, json: async () => archive })),
      repo,
      () => 'testplayer',
      () => {},
      async () => {}
    )
    expect(repo.getGame(id)!.timeClass).toBeNull()
    expect(await lookup.backfill(T + 60_000)).toBe(1)
    expect(repo.getGame(id)!.timeClass).toBe('rapid')
  })

  it('does not take a chess.com id another saved game already has', async () => {
    const repo = new Repo(':memory:')
    const service = new GameService(repo, engine, () => {}, () => 12)
    const [imported] = service.importPgn(byId('uuid-1002').pgn, { source: 'chesscom', player: 'testplayer', externalId: 'uuid-1002' })
    const id = liveGame(repo)
    const lookup = new PlayerLookup(
      new ChessComClient(async () => ({ ok: true, status: 200, json: async () => archive })),
      repo,
      () => 'testplayer',
      () => {},
      async () => {}
    )
    expect(await lookup.ifNeeded(id)).toBe(true)
    expect(repo.getGame(id)!.white).toBe('TestPlayer')
    expect(repo.getGame(id)!.externalId).toBeNull()
    expect(repo.gamesByExternalId(['uuid-1002']).get('uuid-1002')).toBe(imported)
    // the recording is a second copy of the imported game: the list shows that one only
    expect(repo.listGames().map((g) => g.id)).toEqual([imported])
    expect(repo.canonicalId(id)).toBe(imported)
  })
})

describe('importing PGN headers', () => {
  it('keeps ratings and the chess.com link', () => {
    const repo = new Repo(':memory:')
    const service = new GameService(repo, { analyse: () => new Promise(() => {}) } as unknown as EngineManager, () => {}, () => 12)
    const [id] = service.importPgn(byId('uuid-1002').pgn)
    const g = repo.getGame(id)!
    expect([g.whiteElo, g.blackElo, g.url]).toEqual([1312, 1288, 'https://www.chess.com/game/live/1002'])
  })
})
