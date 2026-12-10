import { loadChess, PIECE_NAME, sideToMove } from './board'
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

/** The first `n` moves of a motif's line, plain SAN with no move numbers. */
function moves(motif: Motif, n = 1): string {
  return motif.line.slice(0, n).join(' ')
}

/** Sentence for a motif found in `fen` (the position the motif's line starts from). */
function motifSentence(motif: Motif, framing: 'allows' | 'plays'): string {
  const fen = motif.fen
  const [a, b, c] = motif.squares
  const first = moves(motif)
  const allows = framing === 'allows'
  switch (motif.kind) {
    case 'mate': {
      const n = motif.value ?? 1
      return allows ? `Allows mate in ${n}.` : `Mate in ${n}.`
    }
    case 'fork': {
      const after = fenAfterFirst(motif)
      const targets = `the ${pieceOn(after, b)} and the ${pieceOn(after, c)}`
      return allows ? `Allows ${first}, which forks ${targets}.` : `Forks ${targets}.`
    }
    case 'pin': {
      const after = fenAfterFirst(motif)
      const pinned = `the ${pieceOn(after, b)}`
      return allows ? `Allows ${first}, which pins ${pinned}.` : `Pins ${pinned} to the ${pieceOn(after, c)}.`
    }
    case 'skewer': {
      const after = fenAfterFirst(motif)
      const front = `the ${pieceOn(after, b)}`
      return allows ? `Allows ${first}, which skewers ${front}.` : `Skewers ${front}.`
    }
    case 'discovered': {
      const target = `the ${pieceOn(fenAfterFirst(motif), b)}`
      return allows ? `Allows ${first}, a discovered attack on ${target}.` : `Discovered attack on ${target}.`
    }
    case 'hanging': {
      const piece = pieceOn(fen, a)
      return allows ? `Hangs the ${piece} on ${a}.` : `Wins the ${piece} on ${a}.`
    }
    case 'material': {
      const what = materialPhrase(motif.value ?? 1)
      return allows ? `Loses ${what}.` : `Wins ${what}.`
    }
    case 'none':
      return ''
  }
}

/** "Missed ..." phrase for the tactic the best move had. */
function missedSentence(motif: Motif | undefined): string {
  switch (motif?.kind) {
    case 'mate':
      return `Missed mate in ${motif.value ?? 1}.`
    case 'material':
    case 'hanging':
      return `Missed a chance to win ${motif.kind === 'material' ? materialPhrase(motif.value ?? 1) : `the ${pieceOn(motif.fen, motif.squares[0])}`}.`
    case 'fork':
    case 'pin':
    case 'skewer':
      return `Missed a ${motif.kind}.`
    case 'discovered':
      return 'Missed a discovered attack.'
    default:
      return 'Missed a chance.'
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

/**
 * One or two short sentences about a graded move. No LLM. The better move is
 * shown on its own line, so it isn't repeated here.
 */
export function explainMove(input: ExplainInput): string {
  const { grade, motifs } = input
  if (input.san.endsWith('#')) return 'Checkmate.'
  const top = lead(motifs)
  const tactic = top && top.kind !== 'none' ? motifSentence(top, grade === 'inaccuracy' || grade === 'mistake' || grade === 'blunder' ? 'allows' : 'plays') : ''
  const join = (a: string) => [a, tactic].filter(Boolean).join(' ')

  switch (grade) {
    case 'book':
      return input.openingName ? `Book move. ${input.openingName}.` : 'Book move.'
    case 'brilliant':
      return join('A sacrifice that works.')
    case 'great':
      return join('The only good move.')
    case 'best':
      return join('Best move.')
    case 'excellent':
      return join('Almost the best move.')
    case 'good':
      return join('A fine move, not the best.')
    case 'miss':
      return missedSentence(input.bestMotifs?.[0])
    case 'inaccuracy':
      return tactic || 'A bit worse than the best move.'
    case 'mistake':
      return tactic || 'Makes the position clearly worse.'
    case 'blunder':
      return tactic || 'A big mistake.'
  }
}

/** Header line text like "+1.2 → −3.4". */
export function evalChange(before: string, after: string): string {
  return `${before} → ${after}`
}

export { sideToMove }
