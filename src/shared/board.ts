import { Chess, type Square, type PieceSymbol, type Color as ChessColor } from 'chess.js'
import type { Color } from './types'

export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 }

export const PIECE_NAME: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king'
}

export const FILES = 'abcdefgh'

export interface Placed {
  type: PieceSymbol
  color: ChessColor
}

export function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w'
}

export function sqToXY(sq: string): [number, number] {
  return [FILES.indexOf(sq[0]), Number(sq[1]) - 1]
}

export function xyToSq(x: number, y: number): Square {
  return `${FILES[x]}${y + 1}` as Square
}

function onBoard(x: number, y: number): boolean {
  return x >= 0 && x < 8 && y >= 0 && y < 8
}

/** Loads a FEN without legality checks (positions mid-exchange may be odd). */
export function loadChess(fen: string): Chess {
  return new Chess(fen, { skipValidation: true })
}

export function pieceAt(chess: Chess, sq: string): Placed | undefined {
  return chess.get(sq as Square) ?? undefined
}

const KNIGHT: [number, number][] = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2]
]
const KING: [number, number][] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1]
]
export const ROOK_DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
]
export const BISHOP_DIRS: [number, number][] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1]
]

export function slidingDirs(type: PieceSymbol): [number, number][] {
  if (type === 'r') return ROOK_DIRS
  if (type === 'b') return BISHOP_DIRS
  if (type === 'q') return [...ROOK_DIRS, ...BISHOP_DIRS]
  return []
}

/** Squares attacked by the piece on `sq` (sliders stop at the first piece). */
export function attacksFrom(chess: Chess, sq: string): Square[] {
  const p = pieceAt(chess, sq)
  if (!p) return []
  const [x, y] = sqToXY(sq)
  const out: Square[] = []
  if (p.type === 'p') {
    const dy = p.color === 'w' ? 1 : -1
    for (const dx of [-1, 1]) if (onBoard(x + dx, y + dy)) out.push(xyToSq(x + dx, y + dy))
    return out
  }
  if (p.type === 'n' || p.type === 'k') {
    for (const [dx, dy] of p.type === 'n' ? KNIGHT : KING) {
      if (onBoard(x + dx, y + dy)) out.push(xyToSq(x + dx, y + dy))
    }
    return out
  }
  for (const [dx, dy] of slidingDirs(p.type)) {
    let cx = x + dx
    let cy = y + dy
    while (onBoard(cx, cy)) {
      const s = xyToSq(cx, cy)
      out.push(s)
      if (chess.get(s)) break
      cx += dx
      cy += dy
    }
  }
  return out
}

/** First two pieces met along a ray from `sq` in direction (dx, dy). */
export function rayPieces(
  chess: Chess,
  sq: string,
  dx: number,
  dy: number
): { sq: Square; piece: Placed }[] {
  const [x, y] = sqToXY(sq)
  const found: { sq: Square; piece: Placed }[] = []
  let cx = x + dx
  let cy = y + dy
  while (onBoard(cx, cy) && found.length < 2) {
    const s = xyToSq(cx, cy)
    const piece = chess.get(s)
    if (piece) found.push({ sq: s, piece })
    cx += dx
    cy += dy
  }
  return found
}

export function isDefended(chess: Chess, sq: string, by: Color): boolean {
  return chess.attackers(sq as Square, by).length > 0
}

/**
 * Static exchange evaluation: net material `side` wins by starting a capture
 * sequence on `target`. Uses least-valuable attacker first and re-reads attackers
 * after each capture, so x-rays are included. Returns 0 if `side` cannot capture.
 */
export function see(fen: string, target: string, side: Color): number {
  const chess = loadChess(fen)
  const victim = pieceAt(chess, target)
  if (!victim || victim.color === side) return 0
  const values: number[] = [VALUE[victim.type]]
  let turn: Color = side
  for (let i = 0; i < 32; i++) {
    const attackers = chess.attackers(target as Square, turn)
    if (!attackers.length) break
    let best: Square = attackers[0]
    let bestVal = Infinity
    for (const a of attackers) {
      const v = VALUE[chess.get(a)!.type]
      if (v < bestVal) {
        bestVal = v
        best = a
      }
    }
    const mover = chess.get(best)!
    chess.remove(best)
    chess.remove(target as Square)
    chess.put(mover, target as Square)
    values.push(bestVal)
    turn = opposite(turn)
  }
  if (values.length === 1) return 0
  // values[i] is what gets captured at step i; the last entry is the final capturer, never taken.
  const captures = values.length - 1
  let score = 0
  for (let i = captures - 1; i >= 1; i--) score = Math.max(0, values[i] - score)
  return values[0] - score
}

/** Material total for a colour (king excluded). */
export function material(chess: Chess, color: Color): number {
  let total = 0
  for (const row of chess.board()) {
    for (const p of row) if (p && p.color === color && p.type !== 'k') total += VALUE[p.type]
  }
  return total
}

/** Material balance from `color`'s point of view. */
export function materialBalance(chess: Chess, color: Color): number {
  return material(chess, color) - material(chess, opposite(color))
}

/** Squares of `color`'s pieces that the opponent wins material on (SEE > 0), with the gain. */
export function hangingPieces(fen: string, color: Color, minValue = 1): { sq: Square; gain: number }[] {
  const chess = loadChess(fen)
  const out: { sq: Square; gain: number }[] = []
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color !== color || p.type === 'k' || VALUE[p.type] < minValue) continue
      const gain = see(fen, p.square, opposite(color))
      if (gain > 0) out.push({ sq: p.square, gain })
    }
  }
  return out.sort((a, b) => b.gain - a.gain)
}

export function uciToMove(uci: string): { from: Square; to: Square; promotion?: PieceSymbol } {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: (uci[4] as PieceSymbol | undefined) || undefined
  }
}

/** Plays UCI moves from a FEN and returns SAN; stops at the first illegal move. */
export function uciLineToSan(fen: string, uci: string[]): string[] {
  const chess = new Chess(fen)
  const out: string[] = []
  for (const u of uci) {
    try {
      out.push(chess.move(uciToMove(u)).san)
    } catch {
      break
    }
  }
  return out
}

export function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w'
}

export function fullmoveNumber(fen: string): number {
  return Number(fen.split(' ')[5] ?? 1) || 1
}

/** "23...Bxf3 24.gxf3 Qg5+" from a FEN and SAN moves. */
export function formatLine(fen: string, san: string[], maxMoves = san.length): string {
  let num = fullmoveNumber(fen)
  let turn = sideToMove(fen)
  const parts: string[] = []
  san.slice(0, maxMoves).forEach((m, i) => {
    if (turn === 'w') parts.push(`${num}.${m}`)
    else parts.push(i === 0 ? `${num}...${m}` : m)
    if (turn === 'b') num++
    turn = opposite(turn)
  })
  return parts.join(' ')
}

/** SAN with a move number, e.g. "23. Nf3" or "23... Nf6". */
export function numberedSan(fenBefore: string, san: string): string {
  const n = fullmoveNumber(fenBefore)
  return sideToMove(fenBefore) === 'w' ? `${n}. ${san}` : `${n}... ${san}`
}

/** EPD key (placement, side, castling, en passant) for position lookups. */
export function epd(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** 64-char placement (a8..h1) from a FEN. */
export function placementFromFen(fen: string): string {
  const rows = fen.split(' ')[0].split('/')
  let out = ''
  for (const row of rows) {
    for (const ch of row) out += /\d/.test(ch) ? '.'.repeat(Number(ch)) : ch
  }
  return out
}

export const START_PLACEMENT = placementFromFen(START_FEN)
