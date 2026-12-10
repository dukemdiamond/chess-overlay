import data from './data/openings.json'
import { epd } from './board'

const BOOK = data as unknown as Record<string, [string, string] | null>

export interface Opening {
  eco: string
  name: string
}

/** True if the position after a move is in the opening book. */
export function isBookPosition(fen: string): boolean {
  return epd(fen) in BOOK
}

/** Name of the position, if it is a named opening position. */
export function openingAt(fen: string): Opening | null {
  const hit = BOOK[epd(fen)]
  return hit ? { eco: hit[0], name: hit[1] } : null
}

/** Most specific named opening reached in a game, given its positions in order. */
export function openingOfGame(fens: string[]): Opening | null {
  let last: Opening | null = null
  for (const f of fens) {
    if (!isBookPosition(f)) break
    last = openingAt(f) ?? last
  }
  return last
}
