import type { Color } from './types'

/** Parsing for the chess.com published-data API (https://www.chess.com/news/view/published-data-api). */

export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily'
export const TIME_CLASSES: TimeClass[] = ['rapid', 'blitz', 'bullet', 'daily']
export const TIME_CLASS_LABEL: Record<TimeClass, string> = { rapid: 'Rapid', blitz: 'Blitz', bullet: 'Bullet', daily: 'Daily' }

export interface ChessComRating {
  timeClass: TimeClass
  rating: number
  best: number | null
  record: { win: number; loss: number; draw: number }
}

export interface ChessComOverview {
  username: string
  name: string | null
  avatar: string | null
  url: string
  joined: number | null
  /** Only the time classes the player has a rating in, in TIME_CLASSES order. */
  ratings: ChessComRating[]
}

export type ChessComOutcome = 'win' | 'loss' | 'draw'

export interface ChessComGame {
  /** chess.com's game id (uuid, or the URL when there is none). */
  id: string
  url: string
  endTime: number
  timeClass: TimeClass
  rated: boolean
  color: Color
  outcome: ChessComOutcome
  /** How it ended, in words: "checkmate", "resignation", "time" and so on. */
  how: string
  /** The player's rating after the game. */
  rating: number
  opponent: { username: string; rating: number }
  pgn: string
  /** Local game id once imported into the library. */
  gameId: number | null
}

export interface ChessComHistory {
  /** Newest first. */
  games: ChessComGame[]
  /** Rating after each rated game, oldest first. */
  series: Record<TimeClass, { t: number; rating: number }[]>
  /** Start of the period covered, ms. */
  since: number | null
}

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
