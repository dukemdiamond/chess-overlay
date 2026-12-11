import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { gamePgn, parseGame, parseGames, parseUser, ratingSeries, resultOfGame, speedOf, validUsername } from '@shared/lichess'
import { parsePgn } from '@shared/pgn'
import { START_FEN } from '@shared/board'
import { USER_AGENT, PlayerLookup, ChessComClient } from '../src/main/chesscom'
import { LichessClient, lichessLookup } from '../src/main/lichess'
import { Repo, moveKey } from '../src/main/db/repo'
import { GameService } from '../src/main/games'
import type { EngineManager } from '../src/main/engine/manager'
import type { GradedMove } from '@shared/types'

/** 2026-11-25 19:54:01 UTC */
const T = Date.UTC(2026, 10, 25, 19, 54, 1)
const MOVES = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5 exd5 Nxd5 Qb3 Na5 Qa4+ c6'

/** One line of the games export, shaped like Lichess sends it. */
function line(over: Record<string, unknown> = {}) {
  return {
    id: 'AbCd1234',
    rated: true,
    variant: 'standard',
    speed: 'blitz',
    perf: 'blitz',
    createdAt: T,
    lastMoveAt: T + 290_000,
    status: 'resign',
    source: 'pool',
    players: {
      white: { user: { name: 'SomeoneElse', id: 'someoneelse' }, rating: 1500, ratingDiff: -6 },
      black: { user: { name: 'TestPlayer', id: 'testplayer' }, rating: 1480, ratingDiff: 6, provisional: true }
    },
    winner: 'black',
    moves: MOVES,
    clock: { initial: 180, increment: 2, totalTime: 260 },
    ...over
  }
}

const headers = (pgn: string) => parsePgn(pgn)[0].headers

describe('Lichess games', () => {
  it('turns an export line into a game and a PGN with the usual headers', () => {
    const g = parseGame(line(), 'TestPlayer')!
    expect(g).toMatchObject({
      id: 'lichess:AbCd1234',
      url: 'https://lichess.org/AbCd1234',
      startTime: T,
      endTime: T + 290_000,
      timeClass: 'blitz',
      rated: true,
      color: 'b',
      outcome: 'win',
      how: 'resignation',
      // rating after the game
      rating: 1486,
      opponent: { username: 'SomeoneElse', rating: 1500 },
      white: { username: 'SomeoneElse', rating: 1500 },
      black: { username: 'TestPlayer', rating: 1480 },
      gameId: null
    })
    const h = headers(g.pgn)
    expect(h).toMatchObject({
      Event: 'Rated Blitz game',
      Site: 'https://lichess.org/AbCd1234',
      Date: '2026.11.25',
      UTCDate: '2026.11.25',
      UTCTime: '19:54:01',
      White: 'SomeoneElse',
      Black: 'TestPlayer',
      WhiteElo: '1500',
      BlackElo: '1480',
      Result: '0-1',
      TimeControl: '180+2'
    })
    const parsed = parsePgn(g.pgn)[0]
    expect(parsed.ucis).toHaveLength(22)
    expect(parsed.ucis.slice(0, 3)).toEqual(['e2e4', 'e7e5', 'g1f3'])
    expect(parsed.result).toBe('0-1')
  })

  it('matches the player by account id or name, in any case, and skips games they are not in', () => {
    expect(parseGame(line(), 'testplayer')?.color).toBe('b')
    expect(parseGame(line(), 'SOMEONEELSE')?.color).toBe('w')
    expect(parseGame(line(), 'SOMEONEELSE')?.outcome).toBe('loss')
    expect(parseGame(line(), 'nobody')).toBeNull()
  })

  it('maps speeds and skips variants, unfinished games and games without moves', () => {
    expect(['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'].map(speedOf)).toEqual([
      'ultraBullet',
      'bullet',
      'blitz',
      'rapid',
      'classical',
      'correspondence'
    ])
    expect(speedOf('chess960')).toBeNull()
    expect(speedOf(undefined)).toBeNull()
    expect(parseGame(line({ speed: 'rapid', clock: { initial: 600, increment: 0 } }), 'testplayer')?.timeClass).toBe('rapid')
    expect(parseGame(line({ variant: 'chess960' }), 'testplayer')).toBeNull()
    expect(parseGame(line({ variant: 'atomic' }), 'testplayer')).toBeNull()
    expect(parseGame(line({ status: 'aborted', winner: undefined }), 'testplayer')).toBeNull()
    expect(parseGame(line({ status: 'started', winner: undefined }), 'testplayer')).toBeNull()
    expect(parseGame(line({ moves: '' }), 'testplayer')).toBeNull()
  })

  it('reads results: a winner, else a draw for finished games', () => {
    expect(resultOfGame(line({ winner: 'white', status: 'mate' }))).toBe('1-0')
    expect(resultOfGame(line({ winner: 'black', status: 'outoftime' }))).toBe('0-1')
    for (const status of ['draw', 'stalemate', 'outoftime', 'insufficientMaterialClaim', 'timeout']) {
      expect(resultOfGame(line({ winner: undefined, status }))).toBe('1/2-1/2')
    }
    expect(resultOfGame(line({ winner: undefined, status: 'aborted' }))).toBeNull()
    expect(resultOfGame(line({ winner: undefined, status: 'noStart' }))).toBeNull()
  })

  it('says how a game ended, and nothing for a plain draw', () => {
    const how = (over: Record<string, unknown>) => parseGame(line(over), 'testplayer')!
    expect([how({ status: 'mate' }).how, how({ status: 'mate' }).outcome]).toEqual(['checkmate', 'win'])
    expect(how({ status: 'outoftime', winner: 'white' })).toMatchObject({ how: 'time', outcome: 'loss' })
    expect(how({ status: 'outoftime', winner: undefined })).toMatchObject({ how: 'time vs insufficient material', outcome: 'draw' })
    expect(how({ status: 'stalemate', winner: undefined })).toMatchObject({ how: 'stalemate', outcome: 'draw' })
    expect(how({ status: 'draw', winner: undefined })).toMatchObject({ how: '', outcome: 'draw' })
    expect(headers(how({ status: 'draw', winner: undefined }).pgn).Result).toBe('1/2-1/2')
  })

  it('handles missing ratings, anonymous players and the computer', () => {
    const g = parseGame(
      line({
        rated: false,
        players: { white: {}, black: { user: { name: 'TestPlayer', id: 'testplayer' } } }
      }),
      'testplayer'
    )!
    expect(g.rating).toBe(0)
    expect(g.opponent).toEqual({ username: 'Anonymous', rating: 0 })
    const h = headers(g.pgn)
    expect([h.Event, h.White, h.WhiteElo, h.BlackElo]).toEqual(['Casual Blitz game', 'Anonymous', '?', '?'])

    const ai = parseGame(
      line({ players: { white: { user: { name: 'TestPlayer', id: 'testplayer' }, rating: 1500 }, black: { aiLevel: 3 } }, winner: 'white' }),
      'testplayer'
    )!
    expect(ai.opponent.username).toBe('Lichess AI level 3')
    expect(headers(ai.pgn).Black).toBe('Lichess AI level 3')
  })

  it('numbers moves from a set-up position with Black to move', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const pgn = gamePgn(line({ variant: 'fromPosition', initialFen: fen, moves: 'e5 Nf3 Nc6' }))!
    expect(pgn).toContain('1... e5 2. Nf3 Nc6 0-1')
    const parsed = parsePgn(pgn)[0]
    expect(parsed.initialFen).toBe(fen)
    expect(parsed.ucis).toEqual(['e7e5', 'g1f3', 'b8c6'])
  })

  it('reads an ndjson export, skipping blank and broken lines', () => {
    const text = [JSON.stringify(line()), '', 'not json', JSON.stringify(line({ id: 'Zz9Yy8Xx', variant: 'crazyhouse' })), JSON.stringify(line({ id: 'Qq1Ww2Ee', createdAt: T - 1e6, lastMoveAt: T - 9e5 }))].join('\n')
    expect(parseGames(text, 'testplayer').map((g) => g.id)).toEqual(['lichess:AbCd1234', 'lichess:Qq1Ww2Ee'])
  })

  it('charts rated games by rating after the game, oldest first', () => {
    const games = [
      parseGame(line({ id: 'A0000001', lastMoveAt: T + 2000 }), 'testplayer')!,
      parseGame(line({ id: 'A0000002', lastMoveAt: T + 1000 }), 'testplayer')!,
      parseGame(line({ id: 'A0000003', rated: false }), 'testplayer')!
    ]
    expect(ratingSeries(games).blitz).toEqual([
      { t: T + 1000, rating: 1486 },
      { t: T + 2000, rating: 1486 }
    ])
    expect(ratingSeries(games).rapid).toEqual([])
  })
})

describe('Lichess profile', () => {
  it('lists ratings for speeds with rated games, in order, and marks provisional ones', () => {
    const o = parseUser({
      id: 'testplayer',
      username: 'TestPlayer',
      createdAt: 1_544_100_290_814,
      url: 'https://lichess.org/@/TestPlayer',
      profile: { realName: 'Test Player' },
      perfs: {
        bullet: { games: 12, rating: 1400, rd: 80, prog: 3 },
        blitz: { games: 300, rating: 1500, rd: 60, prog: 5 },
        rapid: { games: 0, rating: 1500, rd: 500, prog: 0, prov: true },
        classical: { games: 2, rating: 1620, rd: 200, prog: 0, prov: true },
        chess960: { games: 9, rating: 1300 }
      }
    })
    expect(o).toMatchObject({ username: 'TestPlayer', name: 'Test Player', avatar: null, url: 'https://lichess.org/@/TestPlayer', joined: 1_544_100_290_814 })
    expect(o.ratings).toEqual([
      { timeClass: 'blitz', rating: 1500, best: null, games: 300, provisional: false },
      { timeClass: 'bullet', rating: 1400, best: null, games: 12, provisional: false },
      { timeClass: 'classical', rating: 1620, best: null, games: 2, provisional: true }
    ])
  })

  it('checks usernames', () => {
    expect(['ab', 'Test_Player-2', 'a'.repeat(30)].every(validUsername)).toBe(true)
    expect(['a', '_lead', 'has space', 'a'.repeat(31), 'x/y'].some(validUsername)).toBe(false)
  })
})

/** Records requests and answers from a table of url prefix to [status, body]. */
function fakeFetch(answers: [string, number, string][]) {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fn = async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, headers: init.headers })
    const a = answers.find(([prefix]) => url.startsWith(prefix))
    const [, status, body] = a ?? ['', 404, '']
    return { ok: status >= 200 && status < 300, status, text: async () => body }
  }
  return { fn, calls }
}

describe('LichessClient', () => {
  const user = JSON.stringify({ username: 'TestPlayer', createdAt: 0, perfs: { blitz: { games: 5, rating: 1500 } } })

  it('sends a generic User-Agent and asks for ndjson games', async () => {
    const now = Date.UTC(2026, 11, 10)
    const f = fakeFetch([
      ['https://lichess.org/api/user/', 200, user],
      ['https://lichess.org/api/games/user/', 200, JSON.stringify(line()) + '\n']
    ])
    const client = new LichessClient(f.fn, () => now)
    const h = await client.history('TestPlayer', 6)
    expect(f.calls.every((c) => c.headers['User-Agent'] === USER_AGENT)).toBe(true)
    expect(f.calls[0].url).toBe('https://lichess.org/api/user/testplayer')
    const games = new URL(f.calls[1].url)
    expect(games.pathname).toBe('/api/games/user/testplayer')
    expect(f.calls[1].headers.Accept).toBe('application/x-ndjson')
    expect(Object.fromEntries(games.searchParams)).toEqual({ since: String(Date.UTC(2026, 6, 1)), max: '300', moves: 'true' })
    expect(h.games.map((g) => g.id)).toEqual(['lichess:AbCd1234'])
    expect(h.since).toBe(Date.UTC(2026, 6, 1))
    // the account is older than the period
    expect(h.hasOlder).toBe(true)
    // a second look within a few minutes is served from the cache
    await client.history('TestPlayer', 6)
    expect(f.calls).toHaveLength(2)
  })

  it('says when there is no such player, and waits a minute after a 429', async () => {
    let now = 1_000_000
    const f = fakeFetch([
      ['https://lichess.org/api/user/ghost', 404, ''],
      ['https://lichess.org/api/user/busy', 429, '']
    ])
    const client = new LichessClient(f.fn, () => now)
    await expect(client.overview('ghost')).rejects.toThrow('No Lichess player with that username.')
    await expect(client.overview('busy')).rejects.toThrow('rate limiting')
    const sent = f.calls.length
    await expect(client.overview('ghost')).rejects.toThrow('rate limiting')
    expect(f.calls).toHaveLength(sent)
    now += 61_000
    await expect(client.overview('ghost')).rejects.toThrow('No Lichess player')
    expect(f.calls).toHaveLength(sent + 1)
    await expect(client.overview('no spaces')).rejects.toThrow('not a valid Lichess username')
  })
})

/** Answers every position with its first legal move. */
const engine = {
  async analyse(fen: string, opts: { depth?: number }) {
    const depth = opts.depth ?? 1
    const m = new Chess(fen).moves({ verbose: true })[0]
    return { fen, depth, lines: m ? [{ multipv: 1, depth, score: { cp: 0 }, pv: [m.from + m.to + (m.promotion ?? '')] }] : [] }
  }
} as unknown as EngineManager

describe('Lichess imports and dedupe', () => {
  const game = parseGame(line(), 'testplayer')!
  const ucis = parsePgn(game.pgn)[0].ucis
  const importIt = (games: GameService) =>
    games.importPgn(game.pgn, { source: 'lichess', player: 'testplayer', externalId: game.id, startedAt: game.startTime })

  /** A finished live game with these moves, recorded from the screen while the game was played. */
  function live(repo: Repo, list: string[]): number {
    const id = repo.createGame({ startedAt: T + 5_000, source: 'screen', playerColor: 'b', initialFen: START_FEN })
    const c = new Chess()
    list.forEach((u, ply) => {
      const fenBefore = c.fen()
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
      repo.putMove(id, { ply, san: m.san, uci: u, color: m.color, fenBefore, fenAfter: c.fen(), evalBefore: { cp: 0 }, evalAfter: { cp: 0 }, bestUci: u, bestSan: m.san, loss: 0, accuracy: 100, grade: 'best', lines: [], refutation: null, motifs: [], explanation: '', depth: 10 } as GradedMove)
    })
    repo.updateGame(id, { endedAt: T + 295_000, moveKey: moveKey(list) })
    return id
  }

  it('imports a game once, with its source, players, ratings and link', () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, engine, () => {}, () => 4)
    const [a] = importIt(games)
    const [b] = importIt(games)
    expect(b).toBe(a)
    const g = repo.getGame(a)!
    expect([g.source, g.playerColor, g.startedAt, g.externalId, g.result, g.url]).toEqual(['lichess', 'b', T, 'lichess:AbCd1234', '0-1', 'https://lichess.org/AbCd1234'])
    expect([g.white, g.black, g.whiteElo, g.blackElo]).toEqual(['SomeoneElse', 'TestPlayer', 1500, 1480])
    expect(repo.listGames()).toHaveLength(1)
    games.stop()
  })

  it('imports onto a live game with the same moves instead of adding a second copy', () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, engine, () => {}, () => 4)
    const id = live(repo, ucis)
    expect(importIt(games)).toEqual([id])
    expect(repo.getGame(id)!.externalId).toBe('lichess:AbCd1234')
    expect(repo.listGames()).toHaveLength(1)
    games.stop()
  })

  it('links a live game to its Lichess game, so the Lichess screen opens it', async () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, engine, () => {}, () => 4)
    // capture missed the last move
    const id = live(repo, ucis.slice(0, -1))
    const noChessCom = new ChessComClient(async () => {
      throw new Error('no network in tests')
    })
    const f = fakeFetch([['https://lichess.org/api/games/user/testplayer', 200, JSON.stringify(line()) + '\n']])
    const lookup = new PlayerLookup(noChessCom, repo, () => '', () => {}).addSource(lichessLookup(new LichessClient(f.fn), () => 'TestPlayer'))
    expect(await lookup.afterGame(id, [])).toBe(true)
    const g = repo.getGame(id)!
    expect([g.white, g.black, g.whiteElo, g.blackElo, g.url, g.externalId, g.result]).toEqual([
      'SomeoneElse',
      'TestPlayer',
      1500,
      1480,
      'https://lichess.org/AbCd1234',
      'lichess:AbCd1234',
      '0-1'
    ])
    const q = new URL(f.calls[0].url).searchParams
    expect(Number(q.get('since'))).toBeLessThan(T)
    expect(Number(q.get('until'))).toBeGreaterThan(T + 295_000)
    // importing it later opens the live game
    expect(importIt(games)).toEqual([id])
    expect(repo.listGames()).toHaveLength(1)
    // already linked: linkRecorded finds nothing more to do
    expect(lookup.linkRecorded([game])).toBe(0)
    games.stop()
  })
})
