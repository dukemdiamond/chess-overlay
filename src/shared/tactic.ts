import { loadChess, PIECE_NAME, sideToMove, uciToMove } from './board'
import { materialPhrase } from './explain'
import { detectMotifs } from './motifs'
import type { Analysis, Color, MotifKind, Score } from './types'

/** What the Tactic button found in a position, from the side to move's view. */
export interface TacticResult {
  fen: string
  side: Color
  found: boolean
  kind: MotifKind
  /** First hint: what kind of tactic, without the move. */
  clue: string
  /** Second hint: the piece that starts it, e.g. "the knight on f3". */
  piece: string
  /** The answer: the first move in SAN. */
  move: string
  /** The line to calculate, in SAN, from `fen`. */
  line: string[]
  uci: string[]
  /** What the line gets, e.g. "wins a rook" or "mates in 3". */
  result: string
  /** The best line's score, White's point of view. */
  score: Score | null
}

const CLUE: Record<MotifKind, string> = {
  mate: 'There is a forced mate.',
  fork: 'One piece can attack two things at once.',
  pin: 'A piece is pinned, or can be.',
  skewer: 'A valuable piece stands in front of another on the same line.',
  discovered: 'Moving one piece uncovers an attack by another.',
  hanging: 'Something is left undefended.',
  material: 'A forcing line wins material.',
  none: 'No tactic here. The best move is a quiet one.'
}

const SIDE = { w: 'White', b: 'Black' }

function sanLine(fen: string, uci: string[], max = 8): string[] {
  const chess = loadChess(fen)
  const out: string[] = []
  for (const u of uci.slice(0, max)) {
    try {
      out.push(chess.move(uciToMove(u)).san)
    } catch {
      break
    }
  }
  return out
}

/**
 * Reads a tactic out of an engine analysis of `fen`. A tactic is a best line
 * that mates or wins material by force through a fork, pin, skewer, discovered
 * attack or an undefended piece. Anything else counts as a quiet position.
 */
export function readTactic(fen: string, analysis: Analysis): TacticResult {
  const side = sideToMove(fen)
  const best = analysis.lines.find((l) => l.multipv === 1) ?? analysis.lines[0]
  const empty: TacticResult = {
    fen,
    side,
    found: false,
    kind: 'none',
    clue: 'There are no legal moves here.',
    piece: '',
    move: '',
    line: [],
    uci: [],
    result: '',
    score: best?.score ?? null
  }
  if (!best || !best.pv.length) return empty

  const uci = best.pv.slice(0, 8)
  const line = sanLine(fen, uci)
  if (!line.length) return empty
  const from = uci[0].slice(0, 2)
  const placed = loadChess(fen).get(from as never) as { type: keyof typeof PIECE_NAME } | undefined
  const piece = placed ? `the ${PIECE_NAME[placed.type]} on ${from}` : ''

  const motifs = detectMotifs(fen, uci, { by: side, score: best.score })
  const top = motifs[0]
  const kind = top?.kind ?? 'none'
  const found = kind !== 'none'
  const gain = motifs.find((m) => m.kind === 'material')?.value
  let result = ''
  if (kind === 'mate') result = `mates in ${top.value}`
  else if (found && gain) result = `wins ${materialPhrase(gain)}`
  const clue = kind === 'mate' ? `${SIDE[side]} has a forced mate in ${top.value}.` : CLUE[kind]
  return { fen, side, found, kind, clue, piece, move: line[0], line, uci, result, score: best.score }
}
