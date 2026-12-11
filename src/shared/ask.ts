import { formatLine, fullmoveNumber } from './board'
import { GRADE_LABEL } from './grading'
import { formatScore } from './winprob'
import type { Color, GradedMove, SanLine } from './types'

export { ASK_SYSTEM } from './askPrompt'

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

/** The question behind the Why button and the ⌘↵ shortcut. */
export function whyQuestion(move: GradedMove): string {
  return `Why is ${move.san} ${GRADE_LABEL[move.grade].toLowerCase()}?`
}
