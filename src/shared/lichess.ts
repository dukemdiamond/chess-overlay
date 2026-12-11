import type { AccountGame, AccountHistory, AccountOutcome, AccountOverview, AccountRating } from './account'
import type { Color, GameResult } from './types'

/** Parsing for the Lichess public API (https://lichess.org/api). */

export type LichessSpeed = 'ultraBullet' | 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence'
/** Order of the rating cards and chart choices. */
export const SPEEDS: LichessSpeed[] = ['rapid', 'blitz', 'bullet', 'classical', 'correspondence', 'ultraBullet']
export const SPEED_LABEL: Record<LichessSpeed, string> = {
  ultraBullet: 'UltraBullet',
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  correspondence: 'Correspondence'
}

export type LichessRating = AccountRating<LichessSpeed>
export type LichessOverview = AccountOverview<LichessSpeed>
export type LichessGame = AccountGame<LichessSpeed>
export type LichessHistory = AccountHistory<LichessSpeed>

/** Prefix on Lichess game ids stored as a game's external id, so they never clash with chess.com ids. */
export const ID_PREFIX = 'lichess:'
export const SITE = 'https://lichess.org'

type Json = any

/** Lichess usernames: 2 to 30 letters, digits, - and _, starting with a letter or digit. */
export function validUsername(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/.test(name)
}

/** A Lichess speed, or null for anything else. */
export function speedOf(speed: unknown): LichessSpeed | null {
  return SPEEDS.includes(speed as LichessSpeed) ? (speed as LichessSpeed) : null
}

/** Statuses of games that ended with a result. Others (aborted, never started, still going) are skipped. */
const FINISHED = new Set(['mate', 'resign', 'stalemate', 'timeout', 'draw', 'outoftime', 'cheat', 'insufficientMaterialClaim', 'variantEnd'])

/** The game's result in PGN form, or null when it never finished. No winner on a finished game is a draw. */
export function resultOfGame(g: Json): GameResult | null {
  if (!FINISHED.has(g?.status)) return null
  if (g.winner === 'white') return '1-0'
  if (g.winner === 'black') return '0-1'
  return '1/2-1/2'
}

/** How the game ended, in words. Empty when Lichess doesn't say more than "draw". */
export function howOf(g: Json): string {
  const won = g?.winner === 'white' || g?.winner === 'black'
  switch (g?.status) {
    case 'mate':
      return 'checkmate'
    case 'resign':
      return 'resignation'
    case 'stalemate':
      return 'stalemate'
    case 'outoftime':
      return won ? 'time' : 'time vs insufficient material'
    case 'timeout':
      return 'abandonment'
    case 'insufficientMaterialClaim':
      return 'insufficient material'
    default:
      return ''
  }
}

/** A player's display name: the account name, the computer's level, or "Anonymous". */
function nameOf(p: Json): string {
  if (p?.user?.name) return String(p.user.name)
  if (typeof p?.aiLevel === 'number') return `Lichess AI level ${p.aiLevel}`
  return 'Anonymous'
}

function ratingOf(p: Json): number | null {
  return typeof p?.rating === 'number' && p.rating > 0 ? p.rating : null
}

const two = (n: number) => String(n).padStart(2, '0')
const pgnDate = (d: Date) => `${d.getUTCFullYear()}.${two(d.getUTCMonth() + 1)}.${two(d.getUTCDate())}`
const pgnTime = (d: Date) => `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`
const quote = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** PGN TimeControl: "180+2" for clock games, "-" for correspondence. */
function timeControl(g: Json): string {
  const c = g?.clock
  if (typeof c?.initial === 'number') return `${c.initial}+${typeof c.increment === 'number' ? c.increment : 0}`
  return '-'
}

/**
 * A PGN for one game from the games export, built from its fields: players,
 * ratings before the game, date, result, link and the moves. Null when the
 * game has no moves or no result.
 */
export function gamePgn(g: Json): string | null {
  const result = resultOfGame(g)
  const sans = typeof g?.moves === 'string' ? g.moves.trim().split(/\s+/).filter(Boolean) : []
  if (!result || !sans.length || typeof g?.id !== 'string') return null
  const created = new Date(Number(g.createdAt ?? g.lastMoveAt ?? 0))
  const speed = speedOf(g.speed)
  const white = g.players?.white
  const black = g.players?.black
  const headers: [string, string][] = [
    ['Event', `${g.rated ? 'Rated' : 'Casual'} ${speed ? SPEED_LABEL[speed] : ''} game`.replace(/\s+/g, ' ')],
    ['Site', `${SITE}/${g.id}`],
    ['Date', pgnDate(created)],
    ['White', nameOf(white)],
    ['Black', nameOf(black)],
    ['Result', result],
    ['UTCDate', pgnDate(created)],
    ['UTCTime', pgnTime(created)],
    ['WhiteElo', String(ratingOf(white) ?? '?')],
    ['BlackElo', String(ratingOf(black) ?? '?')],
    ['TimeControl', timeControl(g)]
  ]
  const fen = typeof g.initialFen === 'string' && g.variant === 'fromPosition' ? g.initialFen : null
  if (fen) headers.push(['SetUp', '1'], ['FEN', fen])
  // move numbers follow the start position: a FEN with Black to move starts at "N..."
  const parts = fen ? fen.split(' ') : []
  let black_ = parts[1] === 'b'
  let num = Number(parts[5]) || 1
  const text: string[] = []
  sans.forEach((san: string, i: number) => {
    if (!black_) text.push(`${num}.`)
    else if (i === 0) text.push(`${num}...`)
    text.push(san)
    if (black_) num++
    black_ = !black_
  })
  text.push(result)
  return `${headers.map(([k, v]) => `[${k} "${quote(v)}"]`).join('\n')}\n\n${text.join(' ')}\n`
}

/**
 * One game from the games export (a parsed ndjson line), from `username`'s side.
 * Null for variants, unfinished games, games without moves, and games the
 * player is not in.
 */
export function parseGame(g: Json, username: string): LichessGame | null {
  if (g?.variant !== 'standard' && g?.variant !== 'fromPosition') return null
  const timeClass = speedOf(g.speed)
  if (!timeClass) return null
  const pgn = gamePgn(g)
  if (!pgn) return null
  const me = username.toLowerCase()
  const white = g.players?.white ?? {}
  const black = g.players?.black ?? {}
  const isMe = (p: Json) => String(p?.user?.id ?? '').toLowerCase() === me || String(p?.user?.name ?? '').toLowerCase() === me
  const color: Color | null = isMe(white) ? 'w' : isMe(black) ? 'b' : null
  if (!color) return null
  const mine = color === 'w' ? white : black
  const theirs = color === 'w' ? black : white
  const outcome: AccountOutcome = !g.winner ? 'draw' : (g.winner === 'white') === (color === 'w') ? 'win' : 'loss'
  const side = (p: Json) => ({ username: nameOf(p), rating: ratingOf(p) ?? 0 })
  const before = ratingOf(mine)
  return {
    id: ID_PREFIX + g.id,
    url: `${SITE}/${g.id}`,
    endTime: Number(g.lastMoveAt ?? g.createdAt ?? 0),
    startTime: Number(g.createdAt ?? g.lastMoveAt ?? 0),
    timeClass,
    rated: Boolean(g.rated),
    color,
    outcome,
    how: howOf(g),
    // Lichess gives the rating before the game and the change; the list and chart show it after
    rating: before === null ? 0 : before + (typeof mine.ratingDiff === 'number' ? mine.ratingDiff : 0),
    opponent: side(theirs),
    white: side(white),
    black: side(black),
    pgn,
    gameId: null
  }
}

/** Games from an ndjson games export, newest first as Lichess sends them. Lines that don't parse are skipped. */
export function parseGames(ndjson: string, username: string): LichessGame[] {
  const out: LichessGame[] = []
  for (const line of ndjson.split('\n')) {
    if (!line.trim()) continue
    let g: Json
    try {
      g = JSON.parse(line)
    } catch {
      continue
    }
    const parsed = parseGame(g, username)
    if (parsed) out.push(parsed)
  }
  return out
}

/** The profile from /api/user/{username}: ratings in the speeds the player has rated games in. */
export function parseUser(u: Json): LichessOverview {
  const ratings: LichessRating[] = []
  for (const s of SPEEDS) {
    const p = u?.perfs?.[s]
    if (typeof p?.rating !== 'number' || !(Number(p.games) > 0)) continue
    ratings.push({ timeClass: s, rating: p.rating, best: null, games: Number(p.games), provisional: Boolean(p.prov) })
  }
  const profile = u?.profile ?? {}
  const real = profile.realName ?? [profile.firstName, profile.lastName].filter(Boolean).join(' ')
  const username = String(u?.username ?? '')
  return {
    username,
    name: real ? String(real) : null,
    avatar: null,
    url: typeof u?.url === 'string' ? u.url : username ? `${SITE}/@/${username}` : '',
    joined: typeof u?.createdAt === 'number' ? u.createdAt : null,
    ratings
  }
}

/** Rating after each rated game, per speed, oldest first. */
export function ratingSeries(games: LichessGame[]): LichessHistory['series'] {
  const series = Object.fromEntries(SPEEDS.map((s) => [s, []])) as unknown as LichessHistory['series']
  for (const g of [...games].sort((a, b) => a.endTime - b.endTime)) {
    if (g.rated && g.rating > 0) series[g.timeClass].push({ t: g.endTime, rating: g.rating })
  }
  return series
}
