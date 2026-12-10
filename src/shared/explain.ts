import { Chess } from 'chess.js'
import { loadChess, PIECE_NAME, sideToMove, VALUE } from './board'
import { detectMotifs } from './motifs'
import { moveReasons, reasonSentence } from './reasons'
import type { Grade, Motif, SanLine, Score } from './types'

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
  /** Position before the move. When missing, it's read from the motifs, which start there for good moves. */
  fenBefore?: string
  /** The move takes back a piece the opponent just captured. */
  recapture?: boolean
}

const WHOLE_LINE = new Set<Motif['kind']>(['mate', 'material', 'none'])

/** Position before the move and the engine's continuation after it, read from the motifs of a good move. */
function playedContext(input: ExplainInput): { fen: string; line: string[] } | null {
  // Mate, material and none motifs always start from the position before the move;
  // a fork or pin may start a few plies later, so look at those last.
  const ordered = [...input.motifs].sort((a, b) => Number(!WHOLE_LINE.has(a.kind)) - Number(!WHOLE_LINE.has(b.kind)))
  const fromMotif = ordered.find((m) => m.line[0] === input.san && canPlay(m.fen, input.san))
  if (input.fenBefore) {
    const line = fromMotif && fromMotif.fen === input.fenBefore ? fromMotif.line.slice(1) : []
    return { fen: input.fenBefore, line }
  }
  return fromMotif ? { fen: fromMotif.fen, line: fromMotif.line.slice(1) } : null
}

function canPlay(fen: string, san: string): boolean {
  try {
    new Chess(fen).move(san)
    return true
  } catch {
    return false
  }
}

/** Positional reasons for the played move as one sentence, or ''. */
function reasonsFor(input: ExplainInput): string {
  const ctx = playedContext(input)
  if (!ctx) return ''
  return reasonSentence(moveReasons(ctx.fen, input.san, { line: ctx.line, recapture: input.recapture }))
}

/**
 * One or two short sentences about a graded move. No LLM. The better move is
 * shown on its own line, so it isn't repeated here.
 */
export function explainMove(input: ExplainInput): string {
  const { grade, motifs } = input
  if (input.san.endsWith('#')) return 'Checkmate.'
  const top = lead(motifs)
  const bad = grade === 'inaccuracy' || grade === 'mistake' || grade === 'blunder'
  // Taking back a piece shows up as "wins a knight" in the line; say what it is instead.
  const plainRecapture = !bad && input.recapture && (top?.kind === 'hanging' || top?.kind === 'material') && (top.value ?? 0) <= recapturedValue(input)
  const tactic = top && top.kind !== 'none' && !plainRecapture ? motifSentence(top, bad ? 'allows' : 'plays') : ''
  const join = (a: string) => [a, tactic].filter(Boolean).join(' ')
  // A quiet move gets the reason it's good instead of a stock phrase.
  const why = () => (tactic || bad || grade === 'book' || grade === 'miss' ? '' : reasonsFor(input))
  // the badge already names the grade, so the sentence says only why
  const quiet = (stock: string) => tactic || why() || stock

  switch (grade) {
    case 'book':
      return input.openingName ? `Book move. ${input.openingName}.` : 'Book move.'
    case 'brilliant':
      return [join('A sacrifice that works.'), why()].filter(Boolean).join(' ')
    case 'great':
      return [join('The only good move.'), why()].filter(Boolean).join(' ')
    case 'best':
      return quiet('Best move.')
    case 'excellent':
      return quiet('Almost the best move.')
    case 'good':
      return quiet('A fine move, not the best.')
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

function recapturedValue(input: ExplainInput): number {
  const ctx = playedContext(input)
  if (!ctx) return 0
  try {
    const m = new Chess(ctx.fen).move(input.san)
    return m.captured ? VALUE[m.captured] : 0
  } catch {
    return 0
  }
}

/** Lowercase clause for a motif that the first move of a line plays itself. */
function motifClause(motif: Motif): string {
  const sentence = motifSentence(motif, 'plays')
  if (motif.kind === 'discovered') return `uncovers an attack on ${sentence.replace(/^Discovered attack on /, '').replace(/\.$/, '')}`
  return sentence[0].toLowerCase() + sentence.slice(1).replace(/\.$/, '')
}

/**
 * Why a better move was better, as a sentence starting "It ...", or ''.
 * For a "miss", the explanation already names the tactic, so this only adds a
 * reason when there was no tactic to name.
 */
export function betterMoveReason(
  fenBefore: string,
  line: { san: string[]; uci: string[]; score?: Score },
  grade?: Grade
): string {
  const san = line.san[0]
  if (!san) return ''
  if (san.endsWith('#')) return 'It is checkmate.'
  const by = sideToMove(fenBefore)
  let motifs: Motif[] = []
  try {
    motifs = detectMotifs(fenBefore, line.uci, { by, score: line.score })
  } catch {
    motifs = []
  }
  const top = motifs[0]
  const tactical = top && top.kind !== 'none'
  if (grade === 'miss' && tactical) return ''
  if (top?.kind === 'mate') return `It forces mate in ${top.value ?? 1}.`
  const onFirstMove = motifs.find((m) => m.kind !== 'none' && m.kind !== 'material' && m.fen === fenBefore && m.line[0] === san)
  if (onFirstMove) return `It ${motifClause(onFirstMove)}.`
  if (top?.kind === 'material') return `It wins ${materialPhrase(top.value ?? 1)}.`
  const why = reasonSentence(moveReasons(fenBefore, san, { line: line.san.slice(1) }))
  return why ? `It ${why[0].toLowerCase()}${why.slice(1)}` : ''
}

/** Header line text like "+1.2 → −3.4". */
export function evalChange(before: string, after: string): string {
  return `${before} → ${after}`
}

export { sideToMove }
