import { useEffect, useState } from 'react'
import { Chess } from 'chess.js'
import { PawnSpinner } from '../ui/PawnSpinner'
import { aboutTime } from '../ui/reviewTime'
import { uciLineToSan, uciToMove } from '@shared/board'
import { formatScore } from '@shared/winprob'
import type { Analysis, ReviewProgress } from '@shared/types'

function progressText(r: ReviewProgress): string {
  if (r.ahead > 0) return `Waiting for ${r.ahead === 1 ? '1 game' : `${r.ahead} games`} ahead · ${aboutTime(r.etaMs)}`
  return `Move ${Math.min(r.done + 1, r.total)} of ${r.total} · ${aboutTime(r.etaMs)} left`
}

/** Thin bar under the game header while the engine reviews the game. */
export function ReviewStrip({ review }: { review: ReviewProgress }) {
  const pct = review.total ? (review.done / review.total) * 100 : 0
  return (
    <div className="az-review" role="status">
      <div className="az-review-text">
        <strong>Reviewing</strong>
        <span className="muted">{progressText(review)}</span>
      </div>
      <div className="az-review-track">
        <div className="az-review-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/** Shown in place of the board until the first moves of a review are in. */
export function ReviewSplash({ review }: { review: ReviewProgress | null }) {
  return (
    <div className="az-splash" role="status">
      <PawnSpinner size={64} />
      <h3>{review && review.ahead > 0 ? 'In line for review' : 'Reviewing the game'}</h3>
      <p className="muted">{review ? progressText(review) : 'Starting the engine'}</p>
      {review ? (
        <div className="az-review-track wide">
          <div className="az-review-fill" style={{ width: `${review.total ? (review.done / review.total) * 100 : 0}%` }} />
        </div>
      ) : null}
    </div>
  )
}

const ICON = {
  first: <path d="M3 3h1.6v10H3zM13 3v10L6 8z" />,
  prev: <path d="M11 3v10L4 8z" />,
  next: <path d="M5 3v10l7-5z" />,
  last: <path d="M11.4 3H13v10h-1.6zM3 3v10l7-5z" />,
  play: <path d="M5 3v10l8-5z" />,
  pause: <path d="M4 3h3v10H4zm5 0h3v10H9z" />
}

function Icon({ d }: { d: React.ReactNode }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      {d}
    </svg>
  )
}

/** Start, back, play, forward, end. */
export function BoardControls({
  ply,
  last,
  playing,
  onGo,
  onPlay
}: {
  ply: number
  last: number
  playing: boolean
  onGo: (ply: number) => void
  onPlay: () => void
}) {
  return (
    <div className="az-controls">
      <button className="az-ctl" onClick={() => onGo(-1)} disabled={ply < 0} data-tip="Start">
        <Icon d={ICON.first} />
      </button>
      <button className="az-ctl" onClick={() => onGo(Math.max(-1, ply - 1))} disabled={ply < 0} data-tip="Back (←)">
        <Icon d={ICON.prev} />
      </button>
      <button className="az-ctl wide" onClick={onPlay} disabled={last < 0} data-tip={playing ? 'Pause (space)' : 'Play (space)'}>
        <Icon d={playing ? ICON.pause : ICON.play} />
      </button>
      <button className="az-ctl" onClick={() => onGo(Math.min(last, ply + 1))} disabled={ply >= last} data-tip="Forward (→)">
        <Icon d={ICON.next} />
      </button>
      <button className="az-ctl" onClick={() => onGo(last)} disabled={ply >= last} data-tip="End">
        <Icon d={ICON.last} />
      </button>
    </div>
  )
}

const cache = new Map<string, Analysis>()

export interface PickedLine {
  fen: string
  san: string[]
  lastMove: { from: string; to: string } | null
}

/** Plays the first `n` moves of a UCI line from `fen`. */
export function playLine(fen: string, uci: string[], n: number): PickedLine {
  const c = new Chess(fen)
  const san: string[] = []
  let lastMove: PickedLine['lastMove'] = null
  for (const u of uci.slice(0, n)) {
    const m = c.move(uciToMove(u))
    san.push(m.san)
    lastMove = { from: m.from, to: m.to }
  }
  return { fen: c.fen(), san, lastMove }
}

/** The engine's top three lines for a position. Click a move to look at it on the board. */
export function EngineLines({ fen, onPick }: { fen: string; onPick: (line: PickedLine) => void }) {
  const [analysis, setAnalysis] = useState<Analysis | null>(cache.get(fen) ?? null)
  const over = (() => {
    try {
      return new Chess(fen).isGameOver()
    } catch {
      return true
    }
  })()

  useEffect(() => {
    const hit = cache.get(fen)
    setAnalysis(hit ?? null)
    if (hit || over) return
    let cancelled = false
    const t = setTimeout(() => {
      void window.api
        .invoke('engine:analyse', fen, { depth: 16, multipv: 3 })
        .then((a) => {
          if (cache.size > 300) cache.clear()
          cache.set(fen, a)
          if (!cancelled) setAnalysis(a)
        })
        .catch(() => undefined)
    }, 120)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [fen, over])

  if (over) return <div className="az-lines"><div className="muted az-line-wait">Game over</div></div>
  return (
    <div className="az-lines">
      {analysis ? (
        <>
          {analysis.lines.map((l, i) => {
            const sans = uciLineToSan(fen, l.pv).slice(0, 8)
            return (
              <div key={i} className="az-line">
                <span className="az-line-score">{formatScore(l.score)}</span>
                <span className="az-line-moves">
                  {sans.map((s, k) => (
                    <button key={k} className="az-line-move" onClick={() => onPick(playLine(fen, l.pv, k + 1))}>
                      {s}
                    </button>
                  ))}
                </span>
              </div>
            )
          })}
          <div className="az-line-depth muted">Depth {analysis.depth}</div>
        </>
      ) : (
        <div className="muted az-line-wait">Thinking</div>
      )}
    </div>
  )
}
