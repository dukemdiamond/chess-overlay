import { describe, expect, it } from 'vitest'
import {
  fullMoves,
  isBotName,
  mySide,
  placement,
  resultFor,
  scores,
  terminationFromHeader,
  terminationFromPosition,
  terminationLabel,
  timeInfo
} from '@shared/gameInfo'
import { START_FEN } from '@shared/board'
import { Repo } from '../src/main/db/repo'
import { GameService } from '../src/main/games'
import type { EngineManager } from '../src/main/engine/manager'

describe('timeInfo', () => {
  it('reads clock games and labels them the way chess.com does', () => {
    expect(timeInfo('300', null)).toEqual({ kind: 'blitz', label: '5 min' })
    expect(timeInfo('180+2', null)).toEqual({ kind: 'blitz', label: '3 | 2' })
    expect(timeInfo('600', null)).toEqual({ kind: 'rapid', label: '10 min' })
    expect(timeInfo('60', null)).toEqual({ kind: 'bullet', label: '1 min' })
    expect(timeInfo('30', null)).toEqual({ kind: 'bullet', label: '30 sec' })
    expect(timeInfo('5400+30', null)).toEqual({ kind: 'classical', label: '90 | 30' })
  })

  it('counts the increment over 40 moves when picking the class', () => {
    // 2+1 is bullet, 2+2 is not
    expect(timeInfo('120+1', null)?.kind).toBe('bullet')
    expect(timeInfo('120+2', null)?.kind).toBe('blitz')
  })

  it("trusts the site's time class over the estimate", () => {
    expect(timeInfo('480', 'rapid')).toEqual({ kind: 'rapid', label: '8 min' })
    expect(timeInfo('15', 'ultraBullet')?.kind).toBe('bullet')
  })

  it('reads daily and correspondence games', () => {
    expect(timeInfo('1/86400', 'daily')).toEqual({ kind: 'daily', label: '1 day' })
    expect(timeInfo('1/259200', null)).toEqual({ kind: 'daily', label: '3 days' })
    expect(timeInfo('-', 'correspondence')).toEqual({ kind: 'daily', label: 'Daily' })
  })

  it('falls back to the class name, and gives up when nothing is known', () => {
    expect(timeInfo(null, 'blitz')).toEqual({ kind: 'blitz', label: 'Blitz' })
    expect(timeInfo('?', null)).toBeNull()
    expect(timeInfo(null, null)).toBeNull()
    expect(timeInfo('0', null)).toBeNull()
  })
})

describe('results from the user’s side', () => {
  it('scores each side', () => {
    expect(scores('1-0')).toEqual({ w: '1', b: '0' })
    expect(scores('0-1')).toEqual({ w: '0', b: '1' })
    expect(scores('1/2-1/2')).toEqual({ w: '½', b: '½' })
    expect(scores('*')).toBeNull()
  })

  it('says win, loss or draw for the side played', () => {
    expect(resultFor('1-0', 'w')).toBe('win')
    expect(resultFor('1-0', 'b')).toBe('loss')
    expect(resultFor('0-1', 'b')).toBe('win')
    expect(resultFor('1/2-1/2', null)).toBe('draw')
    expect(resultFor('1-0', null)).toBeNull()
    expect(resultFor('*', 'w')).toBeNull()
  })

  it('knows the side of live and site games, and of a PGN only by the linked name', () => {
    const g = { source: 'pgn-import' as const, playerColor: 'w' as const, white: 'Alice', black: 'Bob' }
    expect(mySide(g, '')).toBeNull()
    expect(mySide(g, 'bob')).toBe('b')
    expect(mySide(g, 'carol')).toBeNull()
    expect(mySide({ ...g, source: 'chesscom', playerColor: 'b' }, '')).toBe('b')
  })
})

describe('how a game ended', () => {
  it("reads chess.com's and Lichess's Termination headers", () => {
    expect(terminationFromHeader('Hikaru won by resignation')).toBe('resignation')
    expect(terminationFromHeader('Hikaru won by checkmate')).toBe('checkmate')
    expect(terminationFromHeader('Hikaru won on time')).toBe('time')
    expect(terminationFromHeader('Game drawn by repetition')).toBe('repetition')
    expect(terminationFromHeader('Game drawn by timeout vs insufficient material')).toBe('time vs insufficient material')
    expect(terminationFromHeader('Game drawn by insufficient material')).toBe('insufficient material')
    expect(terminationFromHeader('Hikaru won - game abandoned')).toBe('abandonment')
    expect(terminationFromHeader('Time forfeit')).toBe('time')
    expect(terminationFromHeader('Normal')).toBeNull()
    expect(terminationFromHeader(undefined)).toBeNull()
  })

  it('sees mate and stalemate on the board', () => {
    const mated = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'
    expect(terminationFromPosition(mated, '0-1')).toBe('checkmate')
    expect(terminationFromPosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', '1/2-1/2')).toBe('stalemate')
    expect(terminationFromPosition(START_FEN, '1-0')).toBeNull()
    expect(terminationFromPosition(mated, '*')).toBeNull()
    expect(terminationFromPosition('not a fen', '1-0')).toBeNull()
  })

  it('capitalizes for display', () => {
    expect(terminationLabel('resignation')).toBe('Resignation')
    expect(terminationLabel(null)).toBeNull()
  })
})

describe('list helpers', () => {
  it('counts full moves', () => {
    expect(fullMoves(0)).toBe(0)
    expect(fullMoves(1)).toBe(1)
    expect(fullMoves(2)).toBe(1)
    expect(fullMoves(29)).toBe(15)
  })

  it('spots computer opponents', () => {
    expect(isBotName('Lichess AI level 3')).toBe(true)
    expect(isBotName('hikaru')).toBe(false)
    expect(isBotName(null)).toBe(false)
  })

  it('places pieces from a FEN', () => {
    const start = placement(START_FEN)
    expect(start).toHaveLength(32)
    expect(start).toContainEqual({ file: 0, rank: 0, code: 'wR' })
    expect(start).toContainEqual({ file: 4, rank: 7, code: 'bK' })
    expect(placement('8/8/8/8/8/8/8/4K2k w - - 0 1')).toEqual([
      { file: 4, rank: 0, code: 'wK' },
      { file: 7, rank: 0, code: 'bK' }
    ])
    expect(placement('')).toEqual([])
  })
})

const CHESSCOM_PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[White "alice"]
[Black "bob"]
[Result "0-1"]
[WhiteElo "1200"]
[BlackElo "1250"]
[TimeControl "180+2"]
[Termination "bob won by checkmate"]

1. f3 e5 2. g4 Qh4# 0-1`

describe('imported games in the list', () => {
  const service = () => {
    const repo = new Repo(':memory:')
    const engine = { analyse: () => new Promise(() => undefined) } as unknown as EngineManager
    return { repo, games: new GameService(repo, engine, () => undefined, () => 12) }
  }

  it('keep the time control, how it ended, the last position and the length before review', () => {
    const { repo, games } = service()
    const [id] = games.importPgn(CHESSCOM_PGN, { source: 'chesscom', player: 'bob', timeClass: 'blitz' })
    const g = repo.listGames().find((x) => x.id === id)!
    expect(g.timeControl).toBe('180+2')
    expect(g.timeClass).toBe('blitz')
    expect(g.termination).toBe('checkmate')
    expect(g.finalFen).toBe('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')
    expect(g.moveCount).toBe(0)
    expect(g.plies).toBe(4)
    games.stop()
  })

  it("prefer the site's word for the ending", () => {
    const { repo, games } = service()
    const [id] = games.importPgn(CHESSCOM_PGN.replace('bob won by checkmate', ''), { how: 'resignation' })
    expect(repo.getGame(id)!.termination).toBe('resignation')
    games.stop()
  })

  it('show the start position for a live game with no moves yet', () => {
    const repo = new Repo(':memory:')
    repo.createGame({ startedAt: 1, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    const [g] = repo.listGames()
    expect(g.finalFen).toBe(START_FEN)
    expect(g.timeControl).toBeNull()
    expect(g.termination).toBeNull()
  })
})
