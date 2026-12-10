import { formatScore, whiteWin } from '@shared/winprob'
import type { Color, Score } from '@shared/types'

/** Vertical eval bar. `bottom` is the colour shown at the bottom (the player's side). */
export function EvalBar({ score, bottom, mate }: { score: Score | null; bottom: Color; mate?: boolean }) {
  const white = score ? whiteWin(score) : 50
  const bottomShare = bottom === 'w' ? white : 100 - white
  const whiteAhead = white >= 50
  const label = mate ? '#' : formatScore(score).replace('+', '').replace('−', '')
  const labelAtBottom = (bottom === 'w') === whiteAhead
  return (
    <div className={`eval-bar ${bottom === 'w' ? 'white-bottom' : 'black-bottom'}`}>
      <div className="eval-fill" style={{ height: `${bottomShare}%` }} />
      <span className={`eval-label ${labelAtBottom ? 'at-bottom' : 'at-top'} ${whiteAhead ? 'on-white' : 'on-black'}`}>
        {score ? label : ''}
      </span>
    </div>
  )
}
