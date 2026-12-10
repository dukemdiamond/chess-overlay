import { useEffect, useState } from 'react'
import { MiniLine } from '../ui/MiniLine'
import { Board } from '../ui/Board'
import { formatLine } from '@shared/board'
import type { TacticResult } from '@shared/tactic'
import type { Color } from '@shared/types'

const SIDE = { w: 'White', b: 'Black' }

/**
 * Tactic trainer under the bar. It looks at the current position and says
 * whether the side to move has a tactic, then gives hints one at a time so you
 * can work it out yourself: the kind of tactic, the piece that starts it, and
 * finally the move and the line to calculate.
 */
export function Tactic({ fen, orientation }: { fen: string; orientation: Color }) {
  const [result, setResult] = useState<TacticResult | null>(null)
  const [error, setError] = useState(false)
  const [step, setStep] = useState(0)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let stale = false
    setResult(null)
    setError(false)
    setStep(0)
    window.api
      .invoke('tactic:find')
      .then((r) => !stale && (r ? setResult(r) : setError(true)))
      .catch(() => !stale && setError(true))
    return () => {
      stale = true
    }
  }, [fen, tries])

  // the hint lights up the piece to move, here and on the real board
  const hintSquare = result && step === 1 && result.uci.length ? result.uci[0].slice(0, 2) : null
  useEffect(() => {
    if (!hintSquare) return
    void window.api.invoke('hint:show', hintSquare)
    return () => void window.api.invoke('hint:clear')
  }, [hintSquare])

  return (
    <div className="history tactic fade-in">
      <div className="history-tabs">
        <span className="tactic-title">{result ? `${SIDE[result.side]} to move` : 'Tactic'}</span>
        <span className="bar-spacer" />
        <button className="history-link" onClick={() => setTries((t) => t + 1)}>
          Look again
        </button>
      </div>
      <div className="tactic-body">
        <div className="tactic-board">
          {result && step >= 2 && result.uci.length ? (
            <MiniLine id="tactic" fen={result.fen} uci={result.uci} orientation={orientation} firstColor="#81b64c" />
          ) : (
            <Board id="tactic-still" fen={fen} orientation={orientation} showNotation={false} hint={hintSquare} />
          )}
        </div>
        <div className="tactic-text">
          {error ? (
            <p className="tactic-clue">Stockfish isn't available, so Rooky can't look for tactics right now.</p>
          ) : !result ? (
            <p className="tactic-wait">Looking for a tactic…</p>
          ) : (
            <>
              <p className="tactic-clue">{result.clue}</p>
              {step >= 1 && result.piece ? (
                <p className="tactic-hint">{result.found ? `It starts with ${result.piece}.` : `Move ${result.piece}.`}</p>
              ) : null}
              {step >= 2 ? (
                <div className="tactic-answer">
                  <p>
                    <b>{result.move}</b>
                    {result.result ? ` ${result.result}.` : result.found ? '' : ' is the best move.'}
                  </p>
                  {result.line.length > 1 ? <p className="tactic-line">{formatLine(result.fen, result.line)}</p> : null}
                  <p className="tactic-note">Click the board to pause. Arrow keys step through the line.</p>
                </div>
              ) : null}
              <div className="tactic-steps">
                {step === 0 && result.piece ? (
                  <button className="tactic-btn" onClick={() => setStep(1)}>
                    Hint
                  </button>
                ) : null}
                {step < 2 && result.line.length ? (
                  <button className="tactic-btn primary" onClick={() => setStep(2)}>
                    {result.found ? 'Show the answer' : 'Show the best move'}
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
