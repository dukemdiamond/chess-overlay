import { formatLine, loadChess, PIECE_NAME, sideToMove } from './board'
import { formatScore } from './winprob'
import type { Grade, Motif, SanLine } from './types'

function pieceOn(fen: string, sq: string): string {
  const p = loadChess(fen).get(sq as never) as { type: keyof typeof PIECE_NAME } | undefined
  return p ? PIECE_NAME[p.type] : 'piece'
}

export function materialPhrase(points: number): string {
  const p = Math.round(points)
  if (p <= 1) return 'a pawn'
  if (p === 2) return 'two pawns'
  if (p === 3) return 'a piece'
  if (p === 4) return 'a piece and a pawn'
  if (p === 5) return 'a rook'
  if (p === 6) return 'a rook and a pawn'
  if (p === 8) return 'a rook and a piece'
  if (p === 9) return 'the queen'
  return `${p} points of material`
}

function lineText(motif: Motif, maxMoves = 3): string {
  return formatLine(motif.fen, motif.line, maxMoves)
}

/** Sentence for a motif found in `fen` (the position the motif's line starts from). */
function motifSentence(motif: Motif, framing: 'allows' | 'plays'): string {
  const fen = motif.fen
  const [a, b, c] = motif.squares
  const first = motif.line[0] ?? ''
  const lead = framing === 'allows' ? 'Allows' : ''
  switch (motif.kind) {
    case 'mate': {
      const n = motif.value ?? 1
      const start = motif.line.length ? `, starting with ${lineText(motif, 1)}` : ''
      return framing === 'allows' ? `Allows mate in ${n}${start}.` : `Forces mate in ${n}${start}.`
    }
    case 'fork': {
      const afterFen = fenAfterFirst(motif)
      const targets = `the ${pieceOn(afterFen, b)} on ${b} and the ${pieceOn(afterFen, c)} on ${c}`
      return framing === 'allows'
        ? `Allows a fork. ${lineText(motif, 1)} hits ${targets}.`
        : `Forks ${targets}.`
    }
    case 'pin': {
      const afterFen = fenAfterFirst(motif)
      const pinned = `the ${pieceOn(afterFen, b)} on ${b}`
      const target = pieceOn(afterFen, c)
      return framing === 'allows'
        ? `${lead} ${lineText(motif, 1)}, pinning ${pinned} to the ${target}.`
        : `Pins ${pinned} to the ${target}.`
    }
    case 'skewer': {
      const afterFen = fenAfterFirst(motif)
      const front = `${pieceOn(afterFen, b)} on ${b}`
      const back = pieceOn(afterFen, c)
      return framing === 'allows'
        ? `${lead} ${lineText(motif, 1)}, skewering the ${front} and the ${back} behind it.`
        : `Skewers the ${front} and the ${back} behind it.`
    }
    case 'discovered': {
      const afterFen = fenAfterFirst(motif)
      const slider = pieceOn(afterFen, a)
      const target = pieceOn(afterFen, b)
      return framing === 'allows'
        ? `Allows a discovered attack. ${lineText(motif, 1)} opens the ${slider} on ${a} against the ${target} on ${b}.`
        : `Opens the ${slider} on ${a} against the ${target} on ${b}.`
    }
    case 'hanging': {
      const piece = pieceOn(fen, a)
      return framing === 'allows'
        ? `Leaves the ${piece} on ${a} loose. ${lineText(motif, 1)} wins it.`
        : `Wins the ${piece} on ${a}, which was loose.`
    }
    case 'material': {
      const what = materialPhrase(motif.value ?? 1)
      return framing === 'allows'
        ? `Loses ${what} after ${lineText(motif, 3)}.`
        : `Wins ${what}: ${lineText(motif, 3)}.`
    }
    case 'none':
      return first ? `${framing === 'allows' ? 'The engine continues' : 'The idea is'} ${lineText(motif, 3)}.` : ''
  }
}

function fenAfterFirst(motif: Motif): string {
  if (!motif.line.length) return motif.fen
  try {
    const chess = loadChess(motif.fen)
    chess.move(motif.line[0])
    return chess.fen()
  } catch {
    return motif.fen
  }
}

/** Picks the most telling motif: hanging/material repeat what a fork or pin already says. */
function lead(motifs: Motif[]): Motif | undefined {
  return motifs[0]
}

export interface ExplainInput {
  grade: Grade
  san: string
  /** Motifs in the refutation (bad moves) or in the played line (good moves). */
  motifs: Motif[]
  /** Motifs in the best line, used for misses and when no tactic explains a bad move. */
  bestMotifs?: Motif[]
  best: SanLine | null
  openingName?: string | null
  /** Win% the second-best move would have kept (for "Great"). */
  secondBestLoss?: number
}

/** One to three plain sentences explaining a graded move. No LLM. */
export function explainMove(input: ExplainInput): string {
  const { grade, motifs, best } = input
  if (input.san.endsWith('#')) return 'Checkmate.'
  const top = lead(motifs)
  const bestText = best ? `${best.san[0]} (${formatScore(best.score)})` : null

  switch (grade) {
    case 'book':
      return input.openingName ? `Book move. ${input.openingName}.` : 'Book move.'
    case 'brilliant': {
      const follow = top && top.kind !== 'none' ? ` ${motifSentence(top, 'plays')}` : ''
      return `A sacrifice that works.${follow}`.trim()
    }
    case 'great': {
      const extra = input.secondBestLoss !== undefined ? ` Every other move gives away about ${Math.round(input.secondBestLoss)}% of the winning chances.` : ''
      return `The only good move here.${extra}`
    }
    case 'best':
    case 'excellent':
    case 'good': {
      const prefix = grade === 'best' ? "The engine's top choice." : best ? `Close to the best move. ${bestText} was slightly better.` : 'Close to the best move.'
      if (top && top.kind !== 'none' && top.kind !== 'material') return `${prefix} ${motifSentence(top, 'plays')}`
      if (top?.kind === 'material') return `${prefix} ${motifSentence(top, 'plays')}`
      return prefix
    }
    case 'miss': {
      const bm = input.bestMotifs?.[0]
      const why = bm && bm.kind !== 'none' ? ` ${motifSentence(bm, 'plays')}` : ''
      return best ? `Misses ${best.san[0]}.${why}`.trim() : 'Misses the chance to punish the last move.'
    }
    case 'inaccuracy':
    case 'mistake':
    case 'blunder': {
      if (top && top.kind !== 'none') {
        const s = motifSentence(top, 'allows')
        return best ? `${s} Best was ${bestText}.` : s
      }
      if (best) {
        const bm = input.bestMotifs?.[0]
        const why = bm && bm.kind !== 'none' ? ` ${motifSentence(bm, 'plays')}` : ''
        return `No immediate tactic. The engine prefers ${bestText}.${why}`
      }
      return 'No immediate tactic, but the engine rates this lower.'
    }
  }
}

/** Header line text like "+1.2 → −3.4". */
export function evalChange(before: string, after: string): string {
  return `${before} → ${after}`
}

export { sideToMove }
