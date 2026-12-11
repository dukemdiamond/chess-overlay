import { Chess } from 'chess.js'
import type { Color, GameResult, GameSummary } from './types'

/** Facts about a finished game shown in the Analyzer's games list: time control, how it ended, the final position. */

export type TimeKind = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'daily'

export interface TimeInfo {
  kind: TimeKind
  /** "5 min", "3 | 2", "30 sec", "1 day". */
  label: string
}

/** The site's own time classes (chess.com and Lichess) in Rooky's terms. */
const SITE_CLASS: Record<string, TimeKind> = {
  ultraBullet: 'bullet',
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  classical: 'classical',
  daily: 'daily',
  correspondence: 'daily'
}

/** chess.com's way: "5 min", "3 | 2" (minutes and seconds added per move), "30 sec". */
function clockLabel(base: number, inc: number): string {
  const amount = base % 60 === 0 ? String(base / 60) : base < 60 ? `${base}s` : (base / 60).toFixed(1)
  if (inc) return `${amount} | ${inc}`
  return base < 60 ? `${base} sec` : `${amount} min`
}

/**
 * Time control from a PGN TimeControl value ("300", "180+2", "1/86400", "-")
 * and the site's time class when known. Without a class, the expected length
 * (base + 40 x increment) decides: under 3 minutes is bullet, under 10 blitz,
 * under 25 rapid. Null when neither says anything.
 */
export function timeInfo(control: string | null, siteClass: string | null): TimeInfo | null {
  const tc = control?.trim() ?? ''
  const known = siteClass ? SITE_CLASS[siteClass] : undefined
  const daily = /^1\/(\d+)$/.exec(tc)
  if (daily) {
    const days = Math.max(1, Math.round(Number(daily[1]) / 86_400))
    return { kind: 'daily', label: days === 1 ? '1 day' : `${days} days` }
  }
  const clock = /^(\d+)(?:\+(\d+))?$/.exec(tc)
  if (clock && Number(clock[1]) > 0) {
    const base = Number(clock[1])
    const inc = Number(clock[2] ?? 0)
    const est = base + 40 * inc
    const kind: TimeKind = known ?? (est < 180 ? 'bullet' : est < 600 ? 'blitz' : est < 1500 ? 'rapid' : 'classical')
    return { kind, label: clockLabel(base, inc) }
  }
  if (tc === '-' || known === 'daily') return { kind: 'daily', label: 'Daily' }
  if (known) return { kind: known, label: known[0].toUpperCase() + known.slice(1) }
  return null
}

/** A game against a computer, by the name the site gives it. */
export function isBotName(name: string | null): boolean {
  return Boolean(name && /^lichess ai level \d+$/i.test(name.trim()))
}

/** How a game ended, from a PGN Termination header: chess.com's "X won by resignation", Lichess's "Time forfeit". */
export function terminationFromHeader(text: string | undefined): string | null {
  const t = (text ?? '').toLowerCase()
  if (!t) return null
  const rules: [RegExp, string][] = [
    [/checkmate/, 'checkmate'],
    [/resign/, 'resignation'],
    [/time ?vs\.? insufficient|timeout vs insufficient/, 'time vs insufficient material'],
    [/on time|time forfeit|timeout/, 'time'],
    [/abandon/, 'abandonment'],
    [/agreement|agreed/, 'agreement'],
    [/repetition/, 'repetition'],
    [/stalemate/, 'stalemate'],
    [/insufficient/, 'insufficient material'],
    [/50.move/, '50-move rule']
  ]
  for (const [re, how] of rules) if (re.test(t)) return how
  return null
}

/** How a game ended when the final position shows it: checkmate, stalemate or insufficient material. Null otherwise. */
export function terminationFromPosition(fen: string, result: GameResult): string | null {
  if (result === '*') return null
  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return null
  }
  if (result !== '1/2-1/2' && chess.isCheckmate()) return 'checkmate'
  if (result === '1/2-1/2' && chess.isStalemate()) return 'stalemate'
  if (result === '1/2-1/2' && chess.isInsufficientMaterial()) return 'insufficient material'
  return null
}

/** "resignation" -> "Resignation". */
export function terminationLabel(how: string | null): string | null {
  return how ? how[0].toUpperCase() + how.slice(1) : null
}

/** Full moves in a game of `plies` half-moves: 1. e4 e5 2. Nf3 is 2 moves. */
export function fullMoves(plies: number): number {
  return Math.ceil(Math.max(0, plies) / 2)
}

/** Each side's score: "1" and "0", "½" each for a draw, null while the game has no result. */
export function scores(result: GameResult): Record<Color, string> | null {
  if (result === '1-0') return { w: '1', b: '0' }
  if (result === '0-1') return { w: '0', b: '1' }
  if (result === '1/2-1/2') return { w: '½', b: '½' }
  return null
}

/**
 * The side the user played, or null. Live and site games know it; a pasted PGN
 * counts only when one player's name is the user's linked account.
 */
export function mySide(g: Pick<GameSummary, 'source' | 'playerColor' | 'white' | 'black'>, me: string): Color | null {
  if (g.source !== 'pgn-import') return g.playerColor
  const name = me.trim().toLowerCase()
  if (!name) return null
  if (g.white?.toLowerCase() === name) return 'w'
  if (g.black?.toLowerCase() === name) return 'b'
  return null
}

/** Win, loss or draw from the user's side; a draw is a draw either way. Null when the game has no result or the side is unknown. */
export function resultFor(result: GameResult, side: Color | null): 'win' | 'loss' | 'draw' | null {
  if (result === '1/2-1/2') return 'draw'
  if (result === '*' || !side) return null
  return (result === '1-0') === (side === 'w') ? 'win' : 'loss'
}

export interface PlacedPiece {
  /** 0 = a file. */
  file: number
  /** 0 = first rank. */
  rank: number
  /** react-chessboard's piece code: "wK", "bP". */
  code: string
}

/** Pieces on the board from a FEN's placement field. Malformed ranks are skipped, never thrown on. */
export function placement(fen: string): PlacedPiece[] {
  const rows = (fen.split(' ')[0] ?? '').split('/')
  const out: PlacedPiece[] = []
  rows.slice(0, 8).forEach((row, i) => {
    const rank = 7 - i
    let file = 0
    for (const ch of row) {
      if (/[1-8]/.test(ch)) file += Number(ch)
      else if (/[pnbrqkPNBRQK]/.test(ch) && file < 8) {
        const white = ch === ch.toUpperCase()
        out.push({ file, rank, code: `${white ? 'w' : 'b'}${ch.toUpperCase()}` })
        file++
      } else return
    }
  })
  return out
}
