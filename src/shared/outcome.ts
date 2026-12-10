import type { GameSummary } from './types'

export type OutcomeTone = 'win' | 'loss' | 'draw' | 'none'

/** A game's result in words: Won, Lost or Draw when we know the player's side, else who won. */
export function outcome(g: Pick<GameSummary, 'result' | 'source' | 'playerColor'>): { text: string; tone: OutcomeTone } {
  if (g.result === '1/2-1/2') return { text: 'Draw', tone: 'draw' }
  if (g.result === '*') return { text: '', tone: 'none' }
  const whiteWon = g.result === '1-0'
  if (g.source === 'pgn-import') return { text: whiteWon ? 'White won' : 'Black won', tone: 'none' }
  return (g.playerColor === 'w') === whiteWon ? { text: 'Won', tone: 'win' } : { text: 'Lost', tone: 'loss' }
}
