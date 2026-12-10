import type { Color, GameSummary } from '@shared/types'

export interface Side {
  name: string
  elo: number | null
}

/**
 * Who played each side. Names come from the game (PGN headers, or chess.com
 * once a live game is matched there). Without them, a live game shows the
 * linked chess.com username, or "You", for the player and "Opponent" for the other.
 */
export function sides(g: GameSummary, me: string): Record<Color, Side> {
  const fallback = (c: Color): string => {
    if (g.source === 'pgn-import') return c === 'w' ? 'White' : 'Black'
    return c === g.playerColor ? me || 'You' : 'Opponent'
  }
  return {
    w: { name: g.white ?? fallback('w'), elo: g.whiteElo },
    b: { name: g.black ?? fallback('b'), elo: g.blackElo }
  }
}
