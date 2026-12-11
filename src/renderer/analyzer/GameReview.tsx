import { useCallback, useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import { Board } from '../ui/Board'
import { EvalBar } from '../ui/EvalBar'
import { EvalGraph } from '../ui/EvalGraph'
import { MoveList } from '../ui/MoveList'
import { MoveExplain } from '../ui/MoveExplain'
import { GradeBadge } from '../ui/GradeBadge'
import { AskBox } from '../ui/AskBox'
import { PawnSpinner } from '../ui/PawnSpinner'
import { outcome } from '@shared/outcome'
import { GRADE_LABEL, isBad } from '@shared/grading'
import { judgeRetry, nextMatching, type RetryVerdict } from '@shared/retry'
import { formatLine, uciToMove } from '@shared/board'
import { GAME_RATING_MIN_MOVES, gameRating } from '@shared/gameRating'
import type { Analysis, Color, GameDetail, Grade, ReviewProgress } from '@shared/types'
import { BoardControls, EngineLines, ReviewSplash, ReviewStrip } from './ReviewParts'
import { useDragWidth } from './useDragWidth'
import { sides, type Side } from './players'

const SUMMARY_GRADES: Grade[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder']

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

function fmtAcc(a: number | null): string {
  return a === null ? '-' : a.toFixed(1)
}

function PlayerName({ side }: { side: Side }) {
  return (
    <span className="az-player">
      {side.name}
      {side.elo ? <span className="az-player-elo">{side.elo}</span> : null}
    </span>
  )
}

const Chevron = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    {dir === 'left' ? <path d="M9.8 3.2 5 8l4.8 4.8-1.1 1.1L2.8 8l5.9-5.9z" /> : <path d="M6.2 3.2 11 8l-4.8 4.8 1.1 1.1L13.2 8 7.3 2.1z" />}
  </svg>
)

type Retry = {
  ply: number
  fen: string
  lastMove: { from: string; to: string } | null
  verdict: RetryVerdict | 'checking' | 'same' | 'shown' | null
  san: string | null
}

/**
 * One game's review: board, eval graph, grade counts, move explanations, engine
 * lines and retrying mistakes. Esc goes back to the library.
 */
export function GameReview({
  gameId,
  me,
  reviews,
  position,
  onBack,
  onPrev,
  onNext,
  onDeleted
}: {
  gameId: number
  me: string
  reviews: ReviewProgress[]
  /** Where this game sits in the library list, for "3 of 24". */
  position: { index: number; total: number } | null
  onBack: () => void
  /** The newer game in the list, if any. */
  onPrev: (() => void) | null
  /** The older game in the list, if any. */
  onNext: (() => void) | null
  onDeleted: () => void
}) {
  const infoCol = useDragWidth('rooky.analyzer.infoWidth', 360, 280, 620, 'left')
  const [game, setGame] = useState<GameDetail | null>(null)
  const [missing, setMissing] = useState(false)
  const [ply, setPly] = useState(-1)
  const [explore, setExplore] = useState<{ fen: string; san: string[]; lastMove: { from: string; to: string } | null } | null>(null)
  const [exploreAnalysis, setExploreAnalysis] = useState<Analysis | null>(null)
  const [flipped, setFlipped] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [showLines, setShowLines] = useState(() => localStorage.getItem('az-lines') !== 'off')
  /** The small board that plays out the line under the move. */
  const [lineBoard, setLineBoard] = useState(() => localStorage.getItem('az-line-board') !== 'off')
  /** Trying to find a better move than a mistake. */
  const [retry, setRetry] = useState<Retry | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => localStorage.setItem('az-lines', showLines ? 'on' : 'off'), [showLines])
  useEffect(() => localStorage.setItem('az-line-board', lineBoard ? 'on' : 'off'), [lineBoard])

  const loadGame = useCallback(
    (keepPly: boolean) => {
      void window.api.invoke('games:get', gameId).then((g) => {
        setMissing(!g)
        setGame((prev) => {
          const prevLast = prev && prev.id === g?.id ? prev.moves.length - 1 : -1
          // Stay on the newest move while moves are still arriving, unless the user moved away.
          setPly((p) => (!keepPly || p === prevLast ? (g && g.moves.length ? g.moves.length - 1 : -1) : p))
          return g
        })
      })
    },
    [gameId]
  )

  useEffect(() => {
    setGame(null)
    setExplore(null)
    setRetry(null)
    setPlaying(false)
    loadGame(false)
    // Moves arrive while an import or a live game is being reviewed.
    return window.api.on('games:changed', () => loadGame(true))
  }, [loadGame])

  // A finished live game without names: look it up in the linked chess.com and Lichess accounts.
  // Main does this once per game; the list refreshes through games:changed when it finds them.
  const needsNames = Boolean(me && game && game.source === 'screen' && game.endedAt !== null && !(game.white && game.black))
  useEffect(() => {
    if (needsNames && game) void window.api.invoke('games:findPlayers', game.id).catch(() => undefined)
  }, [needsNames, game?.id])

  const moves = game?.moves ?? []
  const current = ply >= 0 ? moves[ply] : null
  const orientation = (flipped ? (game?.playerColor === 'w' ? 'b' : 'w') : game?.playerColor) ?? 'w'
  const baseFen = current ? current.fenAfter : (game?.initialFen ?? new Chess().fen())
  const fen = retry?.fen ?? explore?.fen ?? baseFen
  const review = game ? (reviews.find((r) => r.gameId === game.id) ?? null) : null

  const go = useCallback((p: number) => {
    setExplore(null)
    setRetry(null)
    setPly(p)
  }, [])

  // Autoplay steps forward once a second and stops at the end.
  useEffect(() => {
    if (!playing) return
    if (ply >= moves.length - 1) {
      setPlaying(false)
      return
    }
    const t = setTimeout(() => go(ply + 1), 1000)
    return () => clearTimeout(t)
  }, [playing, ply, moves.length, go])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea') || document.querySelector('.modal-back')) return
      if (e.key === 'ArrowLeft') {
        setExplore(null)
        setRetry(null)
        setPlaying(false)
        setPly((p) => Math.max(-1, p - 1))
      } else if (e.key === 'ArrowRight') {
        setExplore(null)
        setRetry(null)
        setPlaying(false)
        setPly((p) => Math.min(moves.length - 1, p + 1))
      } else if (e.key === 'Home') go(-1)
      else if (e.key === 'End') go(moves.length - 1)
      else if (e.key === 'f') setFlipped((f) => !f)
      else if (e.key === ' ') {
        e.preventDefault()
        setPlaying((p) => !p)
      } else if (e.key === 'Escape') {
        // leave a retry or a side line first, then the game
        if (retry) setRetry(null)
        else if (explore) setExplore(null)
        else onBack()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moves.length, go, retry, explore, onBack])

  useEffect(() => {
    if (!explore) {
      setExploreAnalysis(null)
      return
    }
    let cancelled = false
    void window.api
      .invoke('engine:analyse', explore.fen, { depth: 18, multipv: 3 })
      .then((a) => !cancelled && setExploreAnalysis(a))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [explore])

  const mate = useMemo(() => {
    try {
      return new Chess(fen).isCheckmate()
    } catch {
      return false
    }
  }, [fen])

  const header = (
    <div className="rv-bar drag">
      <button className="rv-back" onClick={onBack} data-tip="Back to all games (Esc)">
        <Chevron dir="left" />
        All games
      </button>
      <span className="rv-spacer" />
      {game ? (
        <div className="rv-tools">
          <button className="btn-ghost" onClick={() => setFlipped((f) => !f)} data-tip="Flip the board (F)">
            Flip
          </button>
          <button className="btn-ghost" onClick={() => void exportPgn()}>
            {copied ? 'Copied' : 'Copy PGN'}
          </button>
          <button className="btn-ghost danger" onClick={() => void removeGame()}>
            Delete
          </button>
        </div>
      ) : null}
      <div className="rv-step">
        <button className="rv-arrow" disabled={!onPrev} onClick={() => onPrev?.()} data-tip="Newer game" aria-label="Newer game">
          <Chevron dir="left" />
        </button>
        {position ? (
          <span className="rv-pos">
            {position.index + 1} of {position.total}
          </span>
        ) : null}
        <button className="rv-arrow" disabled={!onNext} onClick={() => onNext?.()} data-tip="Older game" aria-label="Older game">
          <Chevron dir="right" />
        </button>
      </div>
    </div>
  )

  if (!game) {
    return (
      <div className="rv">
        {header}
        {missing ? <div className="az-placeholder">This game was deleted.</div> : null}
      </div>
    )
  }

  const players = sides(game, me)
  const result = outcome(game)

  const tryMove = (from: string, to: string, piece: string): boolean => {
    if (!retry || retry.verdict === 'checking' || retry.verdict === 'best' || retry.verdict === 'good') return false
    const target = moves[retry.ply]
    const chess = new Chess(target.fenBefore)
    let m
    try {
      const promo = piece[1]?.toLowerCase() === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined
      m = chess.move({ from, to, promotion: promo })
    } catch {
      return false
    }
    const uci = m.from + m.to + (m.promotion ?? '')
    const after = chess.fen()
    const lastMove = { from: m.from, to: m.to }
    const settle = (verdict: RetryVerdict | 'same') => {
      setRetry((r) => (r && r.ply === target.ply ? { ...r, verdict, san: m.san } : r))
      // a wrong try goes back so you can try again
      if (verdict === 'worse' || verdict === 'same') {
        setTimeout(() => setRetry((r) => (r && r.ply === target.ply && r.fen === after ? { ...r, fen: target.fenBefore, lastMove: null } : r)), 900)
      }
    }
    setRetry({ ply: target.ply, fen: after, lastMove, verdict: 'checking', san: m.san })
    if (uci === target.uci) settle('same')
    else if (uci === target.bestUci || chess.isCheckmate()) settle('best')
    else {
      void window.api
        .invoke('engine:analyse', after, { depth: 16, multipv: 1 })
        .then((a) => settle(a.lines[0] ? judgeRetry(target.color, target.evalBefore, a.lines[0].score, false) : 'worse'))
        .catch(() => settle('worse'))
    }
    return true
  }

  const startRetry = () => {
    if (!current) return
    setExplore(null)
    setPlaying(false)
    setRetry({ ply: current.ply, fen: current.fenBefore, lastMove: null, verdict: null, san: null })
  }

  const showBest = () => {
    if (!retry) return
    const target = moves[retry.ply]
    if (!target.bestUci) return
    const c = new Chess(target.fenBefore)
    const m = c.move(uciToMove(target.bestUci))
    setRetry({ ...retry, fen: c.fen(), lastMove: { from: m.from, to: m.to }, verdict: 'shown', san: m.san })
  }

  const onMove = (from: string, to: string, piece: string): boolean => {
    if (retry) return tryMove(from, to, piece)
    const chess = new Chess(fen)
    try {
      const promo = piece[1]?.toLowerCase() === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined
      const m = chess.move({ from, to, promotion: promo })
      // Playing the game's next move just steps forward.
      const next = !explore ? moves[ply + 1] : null
      if (next && next.uci === m.from + m.to + (m.promotion ?? '')) {
        setPly(ply + 1)
        return true
      }
      setExplore((x) => ({ fen: chess.fen(), san: [...(x?.san ?? []), m.san], lastMove: { from: m.from, to: m.to } }))
      return true
    } catch {
      return false
    }
  }

  const evalScore = retry
    ? moves[retry.ply].evalBefore
    : explore
      ? (exploreAnalysis?.lines[0]?.score ?? null)
      : current
        ? current.evalAfter
        : (moves[0]?.evalBefore ?? null)
  const lastMove = retry ? retry.lastMove : explore ? explore.lastMove : current ? uciToMove(current.uci) : null
  const badge = !explore && !retry && current ? { square: current.uci.slice(2, 4), grade: current.grade } : null
  // the move the engine wanted, drawn on the board when the played one fell short
  const arrows =
    !explore && !retry && current && current.bestUci && current.bestUci !== current.uci && isBad(current.grade)
      ? [{ startSquare: current.bestUci.slice(0, 2), endSquare: current.bestUci.slice(2, 4), color: 'rgba(129, 182, 76, 0.85)' }]
      : []

  const jumpTo = (color: 'w' | 'b', grade: Grade) => {
    const i = nextMatching(moves, ply, color, [grade])
    if (i >= 0) go(i)
  }

  async function exportPgn() {
    if (!game) return
    const pgn = await window.api.invoke('games:exportPgn', game.id)
    await navigator.clipboard.writeText(pgn)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  async function removeGame() {
    if (!game || !confirm('Delete this game?')) return
    await window.api.invoke('games:delete', game.id)
    onDeleted()
  }

  return (
    <div className="rv" style={{ ['--info-w' as string]: `${infoCol.width}px` }}>
      {header}
      <header className="rv-head">
        <div className="az-game-title">
          <PlayerName side={players.w} />
          <span className="az-vs">vs</span>
          <PlayerName side={players.b} />
          {result.text ? <span className={`lib-pill ${result.tone}`}>{result.text}</span> : null}
        </div>
        <div className="az-meta">
          <span>{fmtDate(game.startedAt)}</span>
          {game.openingName ? <span>{game.openingName}</span> : null}
          {game.hasGaps ? <span>Some moves were missed while watching</span> : null}
          {game.url ? (
            <button className="az-link no-drag" onClick={() => void window.api.invoke('window:openUrl', game.url!)}>
              {/^https:\/\/lichess\.org\//.test(game.url) ? 'Open on Lichess' : 'Open on chess.com'}
            </button>
          ) : null}
        </div>
      </header>

      {review && moves.length ? <ReviewStrip review={review} /> : null}
      {!moves.length && (review || game.endedAt === null) ? (
        review || game.source !== 'screen' ? (
          <ReviewSplash review={review} />
        ) : (
          <div className="az-placeholder">No moves yet.</div>
        )
      ) : (
        <div className="az-body">
          <section className="az-boardcol">
            <div className="az-board-row">
              <EvalBar score={evalScore} bottom={orientation} mate={mate} />
              <Board
                id="az-board"
                fen={fen}
                orientation={orientation}
                lastMove={lastMove}
                badge={badge}
                arrows={arrows}
                draggable
                onMove={onMove}
              />
            </div>
            <BoardControls
              ply={ply}
              last={moves.length - 1}
              playing={playing}
              onGo={(p) => {
                setPlaying(false)
                go(p)
              }}
              onPlay={() => {
                if (!playing && ply >= moves.length - 1) go(-1)
                setPlaying((x) => !x)
              }}
            />
            {explore ? (
              <div className="az-explore">
                <div>
                  <strong>Exploring:</strong> {formatLine(baseFen, explore.san)}
                </div>
                <button className="btn" onClick={() => setExplore(null)}>
                  Back to game
                </button>
              </div>
            ) : null}
            <EvalGraph moves={moves} selected={ply} onSelect={go} />
          </section>

          <div
            className="az-divider az-divider-info"
            onPointerDown={infoCol.onPointerDown}
            onDoubleClick={infoCol.reset}
            title="Drag to resize. Double-click to reset."
          />

          <section className="az-sidecol">
            <div className="az-summary">
              <SummaryHead game={game} players={players} />
              <table className="counts">
                <tbody>
                  {SUMMARY_GRADES.map((gr) => {
                    const w = game.counts.w[gr] ?? 0
                    const b = game.counts.b[gr] ?? 0
                    if (!w && !b) return null
                    return (
                      <tr key={gr}>
                        <td className="num">
                          {w ? (
                            <button className="count-btn" onClick={() => jumpTo('w', gr)} data-tip={`Go to White's ${GRADE_LABEL[gr].toLowerCase()} moves`}>
                              {w}
                            </button>
                          ) : (
                            <span className="count-zero">0</span>
                          )}
                        </td>
                        <td>
                          <GradeBadge grade={gr} size={14} /> {GRADE_LABEL[gr]}
                        </td>
                        <td className="num">
                          {b ? (
                            <button className="count-btn" onClick={() => jumpTo('b', gr)} data-tip={`Go to Black's ${GRADE_LABEL[gr].toLowerCase()} moves`}>
                              {b}
                            </button>
                          ) : (
                            <span className="count-zero">0</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {retry ? (
              <RetryCard
                retry={retry}
                bestSan={moves[retry.ply].bestSan}
                playedSan={moves[retry.ply].san}
                onShow={showBest}
                onAgain={() => setRetry({ ...retry, fen: moves[retry.ply].fenBefore, lastMove: null, verdict: null, san: null })}
                onDone={() => setRetry(null)}
              />
            ) : current && !explore ? (
              <div className="az-explain">
                <MoveExplain move={current} orientation={orientation} idPrefix="az"
                  player={game.source === 'pgn-import' ? null : game.playerColor}
                  lineBoard={{ on: lineBoard, set: setLineBoard }}
                />
                {isBad(current.grade) && current.bestUci ? (
                  <button className="btn az-retry-btn" onClick={startRetry}>
                    Retry this move
                  </button>
                ) : null}
                <AskBox gameId={game.id} move={current} />
              </div>
            ) : null}
            <div className="az-lines-card">
              <div className="az-lines-head">
                <span>Engine</span>
                <button
                  role="switch"
                  aria-checked={showLines}
                  aria-label="Show engine lines"
                  className={`st-switch small ${showLines ? 'on' : ''}`}
                  onClick={() => setShowLines((x) => !x)}
                >
                  <span />
                </button>
              </div>
              {showLines && !retry ? (
                <EngineLines
                  fen={fen}
                  onPick={(line) => setExplore((x) => ({ fen: line.fen, san: [...(x?.san ?? []), ...line.san], lastMove: line.lastMove }))}
                />
              ) : null}
            </div>
            <MoveList moves={moves} selected={explore || retry ? -2 : ply} onSelect={go} />
          </section>
        </div>
      )}
    </div>
  )
}

/** Players, accuracy and game rating for both sides, laid out like the grade counts under it. */
function SummaryHead({ game, players }: { game: GameDetail; players: Record<Color, Side> }) {
  // book moves are free accuracy, so only moves out of the opening count toward the minimum
  const plies = { w: 0, b: 0 }
  for (const m of game.moves) if (m.grade !== 'book') plies[m.color]++
  const rating = {
    w: gameRating(game.accuracyWhite, plies.w),
    b: gameRating(game.accuracyBlack, plies.b)
  }
  const reviewed = game.accuracyWhite !== null || game.accuracyBlack !== null
  return (
    <div className="az-sum">
      <div className="az-sum-player">
        <span className="dot white" />
        <span className="az-sum-name">{players.w.name}</span>
      </div>
      <span />
      <div className="az-sum-player right">
        <span className="az-sum-name">{players.b.name}</span>
        <span className="dot black" />
      </div>

      <span className="acc-num">{fmtAcc(game.accuracyWhite)}</span>
      <span className="az-sum-label">Accuracy</span>
      <span className="acc-num right">{fmtAcc(game.accuracyBlack)}</span>

      <span className="az-sum-rating">{rating.w ?? '-'}</span>
      <span className="az-sum-label" data-tip="A rough rating for how well each side played this game, worked out from its accuracy">
        Game rating
      </span>
      <span className="az-sum-rating right">{rating.b ?? '-'}</span>

      {reviewed ? (
        <span className="az-sum-note">
          {rating.w === null || rating.b === null
            ? `Estimated from accuracy. Needs ${GAME_RATING_MIN_MOVES} moves per side after the opening.`
            : 'Estimated from accuracy. Not an official rating.'}
        </span>
      ) : null}
    </div>
  )
}

function RetryCard({
  retry,
  bestSan,
  playedSan,
  onShow,
  onAgain,
  onDone
}: {
  retry: { verdict: RetryVerdict | 'checking' | 'same' | 'shown' | null; san: string | null }
  bestSan: string | null
  playedSan: string
  onShow: () => void
  onAgain: () => void
  onDone: () => void
}) {
  const v = retry.verdict
  const text =
    v === null
      ? `Find a better move than ${playedSan}.`
      : v === 'checking'
        ? `Checking ${retry.san}`
        : v === 'same'
          ? `${playedSan} is the move from the game. Try another.`
          : v === 'worse'
            ? `${retry.san} isn't it. Try again.`
            : v === 'good'
              ? `${retry.san} works. The best was ${bestSan}.`
              : v === 'best'
                ? `${retry.san} is the best move.`
                : `The best move was ${bestSan}.`
  const solved = v === 'best' || v === 'good' || v === 'shown'
  return (
    <div className={`az-retry ${v === 'best' || v === 'good' ? 'right' : v === 'worse' || v === 'same' ? 'wrong' : ''}`}>
      <div className="az-retry-text">
        {v === 'checking' ? <PawnSpinner size={18} /> : null}
        <span>{text}</span>
      </div>
      <div className="az-retry-actions">
        {solved ? (
          <button className="btn" onClick={onAgain}>
            Try again
          </button>
        ) : (
          <button className="btn" onClick={onShow} disabled={!bestSan}>
            Show move
          </button>
        )}
        <button className="btn" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  )
}
