import { describe, expect, it } from 'vitest'
import { parseArchive, parseProfile, ratingSeries, validUsername } from '@shared/chesscom'
import { ChessComClient, USER_AGENT } from '../src/main/chesscom'
import { Repo } from '../src/main/db/repo'
import { GameService } from '../src/main/games'
import type { EngineManager } from '../src/main/engine/manager'

const PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.11.02"]
[White "SomeoneElse"]
[Black "TestPlayer"]
[Result "1-0"]
[TimeControl "600"]

1. e4 {[%clk 0:09:58.1]} 1... e5 {[%clk 0:09:57.2]} 2. Qh5 {[%clk 0:09:50]} 2... Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`

const PGN_BLACK_WINS = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.11.03"]
[White "SomeoneElse"]
[Black "TestPlayer"]
[Result "0-1"]

1. f3 e5 2. g4 Qh4# 0-1`

function game(over: Record<string, unknown>) {
  return {
    url: 'https://www.chess.com/game/live/1',
    uuid: 'u1',
    pgn: PGN_BLACK_WINS,
    end_time: 1_762_000_000,
    rated: true,
    rules: 'chess',
    time_class: 'rapid',
    white: { username: 'SomeoneElse', rating: 1210, result: 'checkmated' },
    black: { username: 'TestPlayer', rating: 1234, result: 'win' },
    ...over
  }
}

describe('chess.com parsing', () => {
  it('reads ratings in a fixed order and skips missing time classes', () => {
    const o = parseProfile(
      { username: 'testplayer', name: 'Test', avatar: 'https://images.chesscomfiles.com/a.png', url: 'https://www.chess.com/member/testplayer', joined: 1_600_000_000 },
      {
        chess_blitz: { last: { rating: 1100 }, best: { rating: 1180 }, record: { win: 10, loss: 8, draw: 1 } },
        chess_rapid: { last: { rating: 1234 }, record: { win: 3, loss: 2, draw: 0 } },
        tactics: { highest: { rating: 2000 } }
      }
    )
    expect(o.ratings.map((r) => r.timeClass)).toEqual(['rapid', 'blitz'])
    expect(o.ratings[0]).toEqual({ timeClass: 'rapid', rating: 1234, best: null, record: { win: 3, loss: 2, draw: 0 } })
    expect(o.joined).toBe(1_600_000_000_000)
  })

  it('reads games from the player side, whatever the username case', () => {
    const games = parseArchive(
      {
        games: [
          game({}),
          game({ uuid: 'u2', white: { username: 'TestPlayer', rating: 1240, result: 'agreed' }, black: { username: 'X', rating: 1300, result: 'agreed' } }),
          game({ uuid: 'u3', white: { username: 'testplayer', rating: 1230, result: 'timeout' }, black: { username: 'Y', rating: 1250, result: 'win' } }),
          game({ uuid: 'u4', rules: 'chess960' }),
          game({ uuid: 'u5', white: { username: 'A', result: 'win' }, black: { username: 'B', result: 'resigned' } })
        ]
      },
      'TESTPLAYER'
    )
    expect(games.map((g) => [g.id, g.color, g.outcome, g.how])).toEqual([
      ['u1', 'b', 'win', 'checkmate'],
      ['u2', 'w', 'draw', 'agreement'],
      ['u3', 'w', 'loss', 'time']
    ])
    expect(games[0].opponent).toEqual({ username: 'SomeoneElse', rating: 1210 })
    expect(games[0].endTime).toBe(1_762_000_000_000)
  })

  it('builds a rating series from rated games only, oldest first', () => {
    const games = parseArchive(
      {
        games: [
          game({ uuid: 'a', end_time: 30, black: { username: 'TestPlayer', rating: 1250, result: 'win' } }),
          game({ uuid: 'b', end_time: 10, black: { username: 'TestPlayer', rating: 1200, result: 'win' } }),
          game({ uuid: 'c', end_time: 20, rated: false, black: { username: 'TestPlayer', rating: 999, result: 'win' } })
        ]
      },
      'testplayer'
    )
    expect(ratingSeries(games).rapid).toEqual([
      { t: 10_000, rating: 1200 },
      { t: 30_000, rating: 1250 }
    ])
  })

  it('checks usernames', () => {
    expect(validUsername('hikaru')).toBe(true)
    expect(validUsername('a b')).toBe(false)
    expect(validUsername('ab')).toBe(false)
  })
})

describe('ChessComClient', () => {
  function fakeFetch(routes: Record<string, unknown>, calls: { url: string; ua: string }[]) {
    return async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, ua: init.headers['User-Agent'] })
      if (!(url in routes)) return { ok: false, status: 404, json: async () => ({}) }
      return { ok: true, status: 200, json: async () => routes[url] }
    }
  }
  const base = 'https://api.chess.com/pub/player/testplayer'

  it('sends a generic user agent, lowercases the name and caches answers', async () => {
    const calls: { url: string; ua: string }[] = []
    const client = new ChessComClient(fakeFetch({ [base]: { username: 'TestPlayer' }, [`${base}/stats`]: {} }, calls))
    const o = await client.overview(' TestPlayer ')
    await client.overview('testplayer')
    expect(o.username).toBe('TestPlayer')
    expect(calls.map((c) => c.url)).toEqual([base, `${base}/stats`])
    expect(calls.every((c) => c.ua === USER_AGENT)).toBe(true)
    expect(USER_AGENT).not.toMatch(/@/)
  })

  it('says plainly when the player does not exist', async () => {
    const client = new ChessComClient(fakeFetch({}, []))
    await expect(client.overview('nobodyhere')).rejects.toThrow('No chess.com player with that username.')
    await expect(client.overview('no spaces')).rejects.toThrow('not a valid chess.com username')
  })

  it('reads only the last N monthly archives, newest game first', async () => {
    const months = ['2026/08', '2026/09', '2026/10', '2026/11'].map((m) => `${base}/games/${m}`)
    const routes: Record<string, unknown> = { [`${base}/games/archives`]: { archives: months } }
    months.forEach((m, i) => (routes[m] = { games: [game({ uuid: `g${i}`, end_time: 100 + i })] }))
    const calls: { url: string; ua: string }[] = []
    const h = await new ChessComClient(fakeFetch(routes, calls)).history('testplayer', 2)
    expect(calls.map((c) => c.url)).toEqual([`${base}/games/archives`, months[2], months[3]])
    expect(h.games.map((g) => g.id)).toEqual(['g3', 'g2'])
    expect(h.since).toBe(Date.UTC(2026, 9, 1))
  })
})

describe('importing chess.com games', () => {
  const engine = { analyse: () => new Promise(() => {}) } as unknown as EngineManager

  it('takes the side from the username and imports each game once', () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, engine, () => {}, () => 12)
    const [a] = games.importPgn(PGN_BLACK_WINS, { source: 'chesscom', player: 'testplayer', externalId: 'u1', startedAt: 5000 })
    const [b] = games.importPgn(PGN_BLACK_WINS, { source: 'chesscom', player: 'testplayer', externalId: 'u1' })
    expect(b).toBe(a)
    const g = repo.getGame(a)!
    expect([g.source, g.playerColor, g.startedAt, g.externalId, g.result]).toEqual(['chesscom', 'b', 5000, 'u1', '0-1'])
    expect(repo.listGames()).toHaveLength(1)
    expect(repo.gamesByExternalId(['u1', 'nope'])).toEqual(new Map([['u1', a]]))
  })

  it('reads chess.com PGN with clock comments', () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, engine, () => {}, () => 12)
    const [id] = games.importPgn(PGN, { source: 'chesscom', player: 'someoneelse' })
    expect(repo.getGame(id)!.playerColor).toBe('w')
  })
})
