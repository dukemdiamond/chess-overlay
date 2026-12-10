import type { Color } from '@shared/types'

/**
 * Who played a move. With `player` set it says You or Opponent; otherwise White or Black.
 * The chip is filled with the piece colour so it reads at a glance.
 */
export function SideTag({ color, player }: { color: Color; player?: Color | null }) {
  const text = player ? (color === player ? 'You' : 'Opponent') : color === 'w' ? 'White' : 'Black'
  return (
    <span className={`side-tag side-${color}`} title={color === 'w' ? 'White' : 'Black'}>
      {text}
    </span>
  )
}
