import { Chess } from 'chess.js'
import { parsePgn } from './pgn'
import type { Color, GameResult } from './types'
import type { AccountGame, AccountHistory, AccountOutcome, AccountOverview, AccountRating } from './account'

/** Parsing for the chess.com published-data API (https://www.chess.com/news/view/published-data-api). */

export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily'
export const TIME_CLASSES: TimeClass[] = ['rapid', 'blitz', 'bullet', 'daily']
export const TIME_CLASS_LABEL: Record<TimeClass, string> = { rapid: 'Rapid', blitz: 'Blitz', bullet: 'Bullet', daily: 'Daily' }

export type ChessComRating = AccountRating<TimeClass>
export type ChessComOverview = AccountOverview<TimeClass>
export type ChessComOutcome = AccountOutcome
export type ChessComGame = AccountGame<TimeClass>
export type ChessComHistory = AccountHistory<TimeClass>

type Json = any

const DRAW_CODES = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'])
const HOW: Record<string, string> = {
  checkmated: 'checkmate',
  resigned: 'resignation',
  timeout: 'time',
  abandoned: 'abandonment',
  agreed: 'agreement',
  repetition: 'repetition',
  stalemate: 'stalemate',
  insufficient: 'insufficient material',
  '50move': '50-move rule',
  timevsinsufficient: 'time vs insufficient material'
}

export function parseProfile(profile: Json, stats: Json): ChessComOverview {
  const ratings: ChessComRating[] = []
  for (const tc of TIME_CLASSES) {
    const s = stats?.[`chess_${tc}`]
    if (typeof s?.last?.rating !== 'number') continue
    ratings.push({
      timeClass: tc,
      rating: s.last.rating,
      best: typeof s.best?.rating === 'number' ? s.best.rating : null,
      record: { win: s.record?.win ?? 0, loss: s.record?.loss ?? 0, draw: s.record?.draw ?? 0 }
    })
  }
  return {
    username: String(profile?.username ?? ''),
    name: profile?.name ? String(profile.name) : null,
    avatar: profile?.avatar ? String(profile.avatar) : null,
    url: String(profile?.url ?? ''),
    joined: typeof profile?.joined === 'number' ? profile.joined * 1000 : null,
    ratings
  }
}

/** Standard-chess games from one monthly archive, from `username`'s side. Others are skipped. */
export function parseArchive(archive: Json, username: string): ChessComGame[] {
  const me = username.toLowerCase()
  const out: ChessComGame[] = []
  for (const g of archive?.games ?? []) {
    if (g?.rules !== 'chess' || !TIME_CLASSES.includes(g.time_class) || typeof g.pgn !== 'string') continue
    const white = g.white ?? {}
    const black = g.black ?? {}
    const color: Color | null =
      String(white.username ?? '').toLowerCase() === me ? 'w' : String(black.username ?? '').toLowerCase() === me ? 'b' : null
    if (!color) continue
    const mine = color === 'w' ? white : black
    const theirs = color === 'w' ? black : white
    const outcome: ChessComOutcome = mine.result === 'win' ? 'win' : DRAW_CODES.has(mine.result) ? 'draw' : 'loss'
    const code = outcome === 'win' ? theirs.result : mine.result
    out.push({
      id: String(g.uuid ?? g.url),
      url: String(g.url ?? ''),
      endTime: Number(g.end_time ?? 0) * 1000,
      timeClass: g.time_class,
      rated: Boolean(g.rated),
      color,
      outcome,
      how: HOW[code] ?? String(code ?? ''),
      rating: Number(mine.rating ?? 0),
      opponent: { username: String(theirs.username ?? '?'), rating: Number(theirs.rating ?? 0) },
      white: { username: String(white.username ?? '?'), rating: Number(white.rating ?? 0) },
      black: { username: String(black.username ?? '?'), rating: Number(black.rating ?? 0) },
      pgn: g.pgn,
      gameId: null
    })
  }
  return out
}

/** Rating after each rated game, per time class, oldest first. */
export function ratingSeries(games: ChessComGame[]): ChessComHistory['series'] {
  const series: ChessComHistory['series'] = { rapid: [], blitz: [], bullet: [], daily: [] }
  for (const g of [...games].sort((a, b) => a.endTime - b.endTime)) {
    if (g.rated && g.rating > 0) series[g.timeClass].push({ t: g.endTime, rating: g.rating })
  }
  return series
}

/** chess.com usernames: 3 to 25 letters, digits, - and _. */
export function validUsername(name: string): boolean {
  return /^[A-Za-z0-9_-]{3,25}$/.test(name)
}

/** The game's result in PGN form, from the player's side and outcome. */
export function resultOf(g: Pick<AccountGame, 'color' | 'outcome'>): GameResult {
  if (g.outcome === 'draw') return '1/2-1/2'
  const whiteWon = (g.outcome === 'win') === (g.color === 'w')
  return whiteWon ? '1-0' : '0-1'
}

/** A game the overlay recorded from the screen. */
export interface RecordedGame {
  initialFen: string
  ucis: string[]
  startedAt: number
  endedAt: number | null
}

/** How many moves at the end of a game may differ: capture can miss the last move or two. */
export const MATCH_TAIL = 2
/** Below this many matching moves, the whole game has to match exactly. */
const MATCH_SHORT = 10
/** A site's game must end within this window around the recorded one. */
export const MATCH_BEFORE_MS = 2 * 60_000
export const MATCH_AFTER_MS = 30 * 60_000

/** Position part of a FEN: placement, side to move, castling, en passant. */
function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

/**
 * How many moves of `recorded` agree with `candidate`, or -1 when the two are
 * not the same game. Both are UCI lists from the same position. Up to
 * MATCH_TAIL moves at the end of either may be missing or different; short
 * games must match exactly.
 */
export function compareMoves(recorded: string[], candidate: string[]): number {
  let common = 0
  while (common < recorded.length && common < candidate.length && recorded[common] === candidate[common]) common++
  if (common === 0) return -1
  const tail = common >= MATCH_SHORT ? MATCH_TAIL : 0
  if (recorded.length - common > tail || candidate.length - common > tail) return -1
  return common
}

/** UCI moves of a site's game from the position `fromFen` on, or null if that position never came up. */
function candidateMoves(pgn: string, fromFen: string): string[] | null {
  let parsed
  try {
    parsed = parsePgn(pgn)[0]
  } catch {
    return null
  }
  if (!parsed) return null
  const target = positionKey(fromFen)
  if (positionKey(parsed.initialFen) === target) return parsed.ucis
  // The recording may start mid-game (it began with a gap): find that position.
  const chess = new Chess(parsed.initialFen)
  for (let i = 0; i < parsed.ucis.length; i++) {
    const u = parsed.ucis[i]
    chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
    if (positionKey(chess.fen()) === target) return parsed.ucis.slice(i + 1)
  }
  return null
}

/**
 * The site game (chess.com or Lichess) that a recorded game was, from a list
 * of candidates (a chess.com monthly archive, or Lichess games from around
 * then). Moves must agree as `compareMoves` says and the game must have ended
 * near when the recording did. When several fit, the one with the most moves
 * in common wins, then the one that ended closest in time.
 */
export function matchRecordedGame<G extends Pick<AccountGame, 'endTime' | 'pgn'>>(rec: RecordedGame, candidates: G[]): G | null {
  if (!rec.ucis.length) return null
  const end = rec.endedAt ?? rec.startedAt
  let best: { game: G; common: number; gap: number } | null = null
  for (const g of candidates) {
    if (g.endTime && (g.endTime < rec.startedAt - MATCH_BEFORE_MS || g.endTime > end + MATCH_AFTER_MS)) continue
    const moves = candidateMoves(g.pgn, rec.initialFen)
    if (!moves) continue
    const common = compareMoves(rec.ucis, moves)
    if (common < 0) continue
    const gap = Math.abs(g.endTime - end)
    if (!best || common > best.common || (common === best.common && gap < best.gap)) best = { game: g, common, gap }
  }
  return best?.game ?? null
}

/** Placement and side to move: the same position whatever the castling and en passant rights say. */
function boardKey(fen: string): string {
  return fen.split(' ').slice(0, 2).join(' ')
}

/** Every position after each move, from `fen`. Stops at the first move that doesn't play. */
function positionsAfter(fen: string, ucis: string[]): string[] {
  const out: string[] = []
  try {
    const chess = new Chess(fen)
    for (const u of ucis) {
      chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
      out.push(boardKey(chess.fen()))
    }
  } catch {
    // an illegal move ends the list
  }
  return out
}

export interface Overlap {
  /** Positions of the recording that also come up in the site's game. */
  matched: number
  /** Out of this many. */
  of: number
  /** Moves in the site's game. */
  siteLength: number
  /** True when the moves agree as `compareMoves` asks, so the recording can keep its own moves. */
  exact: boolean
}

/**
 * How much of a recorded game shows up in a site's game. Counts positions, not moves in
 * order, so a move the screen reading missed or got wrong only costs the positions around it.
 */
export function overlapWith(rec: RecordedGame, pgn: string): Overlap | null {
  let parsed
  try {
    parsed = parsePgn(pgn)[0]
  } catch {
    return null
  }
  if (!parsed) return null
  const mine = positionsAfter(rec.initialFen, rec.ucis)
  if (!mine.length) return null
  const site = new Set([boardKey(parsed.initialFen), ...positionsAfter(parsed.initialFen, parsed.ucis)])
  const matched = mine.filter((p) => site.has(p)).length
  const moves = candidateMoves(pgn, rec.initialFen)
  return { matched, of: mine.length, siteLength: parsed.ucis.length, exact: moves !== null && compareMoves(rec.ucis, moves) >= 0 }
}

/** A loose match needs this share of the recording's positions in the site's game... */
const LOOSE_SHARE = 0.8
/** ...and at least this many, so a shared opening alone can't do it... */
const LOOSE_MIN = 8
/** ...and cover this share of the site's game, so a recording of its first moves can't be some other game... */
const LOOSE_COVER = 0.6
/** ...and must beat every other game that ended near then by this share. */
const LOOSE_LEAD = 0.15

/**
 * When no site game matches move for move (the screen reading slipped somewhere), the one
 * game near that time that most of the recording's positions come up in, if it clearly
 * stands out. Linking it should take the site's moves, which are the real ones.
 */
export function looseMatch<G extends Pick<AccountGame, 'endTime' | 'pgn'>>(rec: RecordedGame, candidates: G[]): G | null {
  const end = rec.endedAt ?? rec.startedAt
  const scored: { game: G; share: number; matched: number }[] = []
  for (const g of candidates) {
    if (g.endTime && (g.endTime < rec.startedAt - MATCH_BEFORE_MS || g.endTime > end + MATCH_AFTER_MS)) continue
    const o = overlapWith(rec, g.pgn)
    if (o && o.matched >= LOOSE_COVER * o.siteLength) scored.push({ game: g, share: o.matched / o.of, matched: o.matched })
  }
  scored.sort((a, b) => b.share - a.share)
  const [best, next] = scored
  if (!best || best.share < LOOSE_SHARE || best.matched < LOOSE_MIN) return null
  if (next && best.share - next.share < LOOSE_LEAD) return null
  return best.game
}
