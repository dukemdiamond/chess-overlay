import { formatLine, fullmoveNumber } from './board'
import { GRADE_LABEL } from './grading'
import { formatScore } from './winprob'
import type { Color, GradedMove, SanLine } from './types'

export const ASK_MODEL = 'claude-opus-5-5'

/** Fixed system prompt. It never changes between requests so it can be cached. */
export const ASK_SYSTEM = `You explain chess moves to a player reviewing their own games. Each question is about one move. The message gives the position before and after it, the engine's evaluation and lines, and the moves that led there.

How to answer:
- Name the piece and the square, and give the line that shows the point, in standard algebraic notation with move numbers.
- One idea per sentence. Three sentences at most unless the user asks for more.
- Give an evaluation in pawns at most once.
- Only state lines and evaluations that appear in the engine output you were given or that the engine_analyse tool returned. To check a different move or a "what if", call engine_analyse instead of guessing.
- When the engine's reason isn't clear from the lines, say "the engine prefers" instead of inventing a reason.
- Don't narrate your tool use, and don't open with praise or filler. No exclamation marks, no emoji, no headings, no bullet points, no em dashes.
- Put move numbers only before White's moves ("6.exd6 Bxd6"). Never write "..." before a Black move; say "Black plays Nf6" instead.

Bad: "Great question! This move is actually quite interesting, as it showcases a key strategic concept. It's important to note that the knight plays a crucial role here."
Good: "Nf3 drops the e5 pawn. Black takes with Nxe5, and after 6.Nxe5 Qxe5 Black is a pawn up with a centralized queen."`

const MARK: Partial<Record<GradedMove['grade'], string>> = {
  brilliant: '!!',
  great: '!',
  inaccuracy: '?!',
  mistake: '?',
  miss: '×',
  blunder: '??'
}

function lineText(fen: string, l: SanLine, max = 8): string {
  return `${formatLine(fen, l.san, max)} (${formatScore(l.score)})`
}

/**
 * The context block sent with the first question about a move: the move, its grade,
 * evals, engine lines, and the moves before it.
 */
export function moveContext(moves: GradedMove[], ply: number, playerColor: Color): string {
  const m = moves[ply]
  if (!m) throw new Error('No move at that ply')
  const out: string[] = []
  out.push(`You play ${playerColor === 'w' ? 'White' : 'Black'}.`)
  const before = moves.slice(0, ply)
  if (before.length) {
    const marked = before.map((x) => {
      const num = x.color === 'w' ? `${fullmoveNumber(x.fenBefore)}.` : ''
      const sym = MARK[x.grade]
      return num + x.san + (sym ? ` (${sym} ${GRADE_LABEL[x.grade].toLowerCase()})` : '')
    })
    out.push(`Game so far: ${marked.join(' ')}`)
  }
  out.push(`Move: ${m.san} by ${m.color === 'w' ? 'White' : 'Black'} (move ${fullmoveNumber(m.fenBefore)}), graded ${GRADE_LABEL[m.grade]}.`)
  out.push(`FEN before: ${m.fenBefore}`)
  out.push(`FEN after: ${m.fenAfter}`)
  out.push(`Eval before: ${formatScore(m.evalBefore)}. Eval after: ${formatScore(m.evalAfter)} (White's point of view, in pawns).`)
  if (m.lines.length) {
    out.push('Engine top lines before the move:')
    m.lines.forEach((l, i) => out.push(`Line ${i + 1}: ${lineText(m.fenBefore, l)}`))
  }
  if (m.refutation?.san.length) out.push(`Engine line after the move: ${lineText(m.fenAfter, m.refutation)}`)
  const motifs = m.motifs.filter((x) => x.kind !== 'none')
  if (motifs.length) out.push(`Detected: ${motifs.map((x) => `${x.kind} (${x.line.join(' ')})`).join('; ')}`)
  out.push(`Short explanation already shown to the player: ${m.explanation}`)
  return out.join('\n')
}

/** Questions behind the panel's quick actions. */
export function quickQuestion(action: 'why' | 'best' | 'plan' | 'recap', move: GradedMove): string {
  switch (action) {
    case 'why':
      return `Why is ${move.san} ${GRADE_LABEL[move.grade].toLowerCase()}?`
    case 'best':
      return move.bestSan && move.bestSan !== move.san
        ? `Why is ${move.bestSan} better than ${move.san}?`
        : `What makes ${move.san} the best move here?`
    case 'plan':
      return `What should ${move.color === 'w' ? 'Black' : 'White'} aim for after ${move.san}?`
    case 'recap':
      return 'Recap the game up to this move: where did it turn, and why?'
  }
}
