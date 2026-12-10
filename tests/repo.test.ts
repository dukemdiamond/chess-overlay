import { describe, expect, it } from 'vitest'
import { Repo } from '../src/main/db/repo'
import { reviewMove } from '@shared/review'
import { parsePgn, buildPgn, splitPgn } from '@shared/pgn'
import { START_FEN } from '@shared/board'

function sampleMove(ply = 0) {
  const fenBefore = '4k3/8/8/3q4/8/8/3N4/Q3K3 w - - 0 1'
  const before = { fen: fenBefore, depth: 18, lines: [{ multipv: 1, depth: 18, score: { cp: 0 }, pv: ['d2f1'] }] }
  const after = { fen: '', depth: 18, lines: [{ multipv: 1, depth: 18, score: { cp: -350 }, pv: ['d5f3'] }] }
  return { ...reviewMove({ ply: 0, fenBefore, uci: 'd2f3', before, after }), ply }
}

describe('Repo', () => {
  it('migrates, creates a local user and stores a game', () => {
    const repo = new Repo(':memory:')
    expect(repo.userId).toBe(1)
    const id = repo.createGame({ startedAt: 1000, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    repo.putMove(id, sampleMove(0))
    repo.putMove(id, sampleMove(1))
    repo.updateGame(id, { result: '0-1', accuracyWhite: 40, hasGaps: true })
    const g = repo.getGame(id)!
    expect(g.moves).toHaveLength(2)
    expect(g.moves[0].motifs[0].kind).toBe('hanging')
    expect(g.result).toBe('0-1')
    expect(g.hasGaps).toBe(true)
    const list = repo.listGames()
    expect(list[0].counts.w.blunder).toBe(2)
    expect(list[0].moveCount).toBe(2)
  })

  it('truncates for takebacks and keeps chats per move', () => {
    const repo = new Repo(':memory:')
    const id = repo.createGame({ startedAt: 1, source: 'screen', playerColor: 'b', initialFen: START_FEN })
    for (let i = 0; i < 4; i++) repo.putMove(id, sampleMove(i))
    repo.saveChat(id, 3, [{ role: 'user', text: 'why?', at: 1 }])
    repo.truncateMoves(id, 2)
    expect(repo.getMoves(id)).toHaveLength(2)
    expect(repo.getChat(id, 3)).toEqual([])
    repo.saveChat(id, 1, [{ role: 'user', text: 'why?', at: 1 }])
    expect(repo.getChat(id, 1)).toHaveLength(1)
  })

  it('deletes games with no moves and cascades', () => {
    const repo = new Repo(':memory:')
    const empty = repo.createGame({ startedAt: 1, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    expect(repo.deleteEmptyGame(empty)).toBe(true)
    const full = repo.createGame({ startedAt: 2, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    repo.putMove(full, sampleMove(0))
    expect(repo.deleteEmptyGame(full)).toBe(false)
    repo.deleteGame(full)
    expect(repo.listGames()).toEqual([])
  })
})

describe('pgn', () => {
  const two = `[Event "a"]
[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0

[Event "b"]
[SetUp "1"]
[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]

1. e4 Kd7 *`

  it('splits and parses several games, including FEN starts', () => {
    expect(splitPgn(two)).toHaveLength(2)
    const games = parsePgn(two)
    expect(games[0].ucis).toEqual(['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7'])
    expect(games[0].result).toBe('1-0')
    expect(games[1].initialFen).toBe('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')
    expect(games[1].ucis).toEqual(['e2e4', 'e8d7'])
  })

  it('reports which game is invalid', () => {
    expect(() => parsePgn('1. e4 e5\n\n[Event "x"]\n\n1. e4 Ke3')).toThrow(/Game 2/)
  })

  it('exports annotated PGN that parses back', () => {
    const m = sampleMove(0)
    const pgn = buildPgn({ initialFen: m.fenBefore, moves: [m], result: '0-1', startedAt: 0, white: 'me', black: null, openingName: null })
    expect(pgn).toContain('Nf3 $4')
    expect(pgn).toContain('Leaves the knight on f3 loose')
    expect(parsePgn(pgn)[0].ucis).toEqual(['d2f3'])
  })
})
