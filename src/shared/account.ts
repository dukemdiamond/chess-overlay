import type { Color } from './types'

/**
 * A linked account on a chess site (chess.com or Lichess), in one shape so the
 * Analyzer and the live-game lookup treat both the same. `T` is the site's time controls.
 */

export interface AccountRating<T extends string = string> {
  timeClass: T
  rating: number
  /** Highest rating, when the site gives it. */
  best: number | null
  /** Wins, losses and draws in this time class, when the site gives them (chess.com). */
  record?: { win: number; loss: number; draw: number }
  /** Rated games in this time class, when the site gives a count instead of a record (Lichess). */
  games?: number
  /** The site marks the rating as provisional (Lichess). */
  provisional?: boolean
}

export interface AccountOverview<T extends string = string> {
  username: string
  name: string | null
  avatar: string | null
  url: string
  joined: number | null
  /** Only the time classes the player has a rating in, in the site's order. */
  ratings: AccountRating<T>[]
}

export type AccountOutcome = 'win' | 'loss' | 'draw'

export interface AccountGame<T extends string = string> {
  /** The site's game id; unique across sites (Lichess ids carry a "lichess:" prefix). */
  id: string
  url: string
  endTime: number
  /** When the game started, if the site says (Lichess). */
  startTime?: number
  timeClass: T
  rated: boolean
  color: Color
  outcome: AccountOutcome
  /** How it ended, in words: "checkmate", "resignation", "time" and so on. Empty when the site doesn't say. */
  how: string
  /** The player's rating after the game. */
  rating: number
  opponent: { username: string; rating: number }
  /** Both players as the site spells them, with their ratings. */
  white: { username: string; rating: number }
  black: { username: string; rating: number }
  pgn: string
  /** Local game id once imported into the library. */
  gameId: number | null
}

export interface AccountHistory<T extends string = string> {
  /** Newest first. */
  games: AccountGame<T>[]
  /** Rating after each rated game, oldest first. */
  series: Record<T, { t: number; rating: number }[]>
  /** Start of the period covered, ms. */
  since: number | null
  /** The account has games from before `since`. */
  hasOlder: boolean
}
