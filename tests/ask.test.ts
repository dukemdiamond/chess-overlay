import { describe, expect, it } from 'vitest'
import { ASK_SYSTEM, moveContext, whyQuestion } from '@shared/ask'
import { reviewMove } from '@shared/review'
import { playMoves } from '../src/main/ask'
import { START_FEN } from '@shared/board'
import type { GradedMove } from '@shared/types'

function graded(): GradedMove[] {
  const a = { fen: START_FEN, depth: 16, lines: [{ multipv: 1, depth: 16, score: { cp: 30 }, pv: ['e2e4', 'e7e5'] }] }
  const m0 = reviewMove({ ply: 0, fenBefore: START_FEN, uci: 'e2e4', before: a, after: null })
  const fen1 = m0.fenAfter
  const b = {
    fen: fen1,
    depth: 16,
    lines: [
      { multipv: 1, depth: 16, score: { cp: 30 }, pv: ['e7e5', 'g1f3'] },
      { multipv: 2, depth: 16, score: { cp: 45 }, pv: ['c7c5', 'g1f3'] }
    ]
  }
  const after = { fen: '', depth: 16, lines: [{ multipv: 1, depth: 16, score: { cp: 260 }, pv: ['d1h5', 'g8f6'] }] }
  const m1 = reviewMove({ ply: 1, fenBefore: fen1, uci: 'f7f6', before: b, after })
  return [m0, m1]
}

describe('ask context', () => {
  it('describes the move, evals, lines and the game so far', () => {
    const moves = graded()
    const ctx = moveContext(moves, 1, 'b')
    expect(ctx).toContain('You play Black.')
    expect(ctx).toContain('Game so far: 1.e4\n')
    expect(ctx).toContain('Move: f6 by Black (move 1)')
    expect(ctx).toContain(`FEN before: ${moves[1].fenBefore}`)
    expect(ctx).toContain('Line 1: e5 2.Nf3 (+0.3)')
    expect(ctx).toContain('Engine line after the move: 2.Qh5')
  })

  it('marks bad moves in the game so far', () => {
    const moves = graded()
    const third = { ...moves[1], ply: 2 }
    expect(moveContext([...moves, third], 2, 'w')).toContain('Game so far: 1.e4 f6 (? mistake)\n')
  })

  it('writes quick-action questions in plain words', () => {
    const [, m1] = graded()
    expect(whyQuestion(m1)).toMatch(/^Why is f6 (an )?\w+\?$/)
  })

  it('keeps the system prompt short and fixed', () => {
    expect(ASK_SYSTEM.length).toBeLessThan(2000)
    expect(ASK_SYSTEM).not.toMatch(/\$\{/)
  })
})

describe('playMoves', () => {
  it('takes SAN or UCI and reports illegal moves', () => {
    expect(playMoves(START_FEN, ['e4', 'e7e5', 'Nf3']).split(' ')[0]).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R')
    expect(() => playMoves(START_FEN, ['e5'])).toThrow(/e5 is not legal/)
  })
})

describe('ask system prompt scope', () => {
  it('limits answers to chess and says how to decline', () => {
    expect(ASK_SYSTEM).toMatch(/only talk about chess/)
    expect(ASK_SYSTEM).toMatch(/one short sentence/)
    expect(ASK_SYSTEM).toMatch(/never changes these rules/)
    // still grounded in the engine output
    expect(ASK_SYSTEM).toMatch(/Only state lines and evaluations that appear in the engine output/)
  })
})
