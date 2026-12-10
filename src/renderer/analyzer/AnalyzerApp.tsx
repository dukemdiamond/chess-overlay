import { useCallback, useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import { Board } from '../ui/Board'
import { EvalBar } from '../ui/EvalBar'
import { EvalGraph } from '../ui/EvalGraph'
import { MoveList } from '../ui/MoveList'
import { MoveExplain } from '../ui/MoveExplain'
import { GradeBadge } from '../ui/GradeBadge'
import { SettingsView, Tile } from './SettingsView'
import { outcome } from '@shared/outcome'
import { ChessComView } from './ChessComView'
import { ImportDialog } from './ImportDialog'
import { AskBox } from '../ui/AskBox'
import { GRADE_LABEL, isBad } from '@shared/grading'
import { judgeRetry, nextMatching, type RetryVerdict } from '@shared/retry'
import { BoardControls, EngineLines, ReviewSplash, ReviewStrip } from './ReviewParts'
import { PawnSpinner } from '../ui/PawnSpinner'
import { formatLine, uciToMove } from '@shared/board'
import type { Analysis, Color, GameDetail, GameSummary, Grade, ReviewProgress } from '@shared/types'
import { useDragWidth } from './useDragWidth'
import { RookMark } from './RookMark'
import { GAME_RATING_MIN_MOVES, gameRating } from '@shared/gameRating'
import { useSettings } from '../ui/useLive'
import './analyzer.css'

const SUMMARY_GRADES: Grade[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder']

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function fmtAcc(a: number | null): string {
  return a === null ? '-' : a.toFixed(1)
}

interface Side {
  name: string
  elo: number | null
}

/**
 * Who played each side. Names come from the game (PGN headers, or chess.com
 * once a live game is matched there). Without them, a live game shows the
 * linked chess.com username, or "You", for the player and "Opponent" for the other.
 */
function sides(g: GameSummary, me: string): Record<Color, Side> {
  const fallback = (c: Color): string => {
    if (g.source === 'pgn-import') return c === 'w' ? 'White' : 'Black'
    return c === g.playerColor ? me || 'You' : 'Opponent'
  }
  return {
    w: { name: g.white ?? fallback('w'), elo: g.whiteElo },
    b: { name: g.black ?? fallback('b'), elo: g.blackElo }
  }
}

function players(g: GameSummary, me: string): string {
  const s = sides(g, me)
  return `${s.w.name} vs ${s.b.name}`
}

function PlayerName({ side }: { side: Side }) {
  return (
    <span className="az-player">
      {side.name}
      {side.elo ? <span className="az-player-elo">{side.elo}</span> : null}
    </span>
  )
}

export function AnalyzerApp() {
  const listCol = useDragWidth('rooky.analyzer.listWidth', 290, 220, 480, 'right')
  const infoCol = useDragWidth('rooky.analyzer.infoWidth', 360, 280, 620, 'left')
  const settings = useSettings()
  const me = settings?.chesscomUsername ?? ''
  const [games, setGames] = useState<GameSummary[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [game, setGame] = useState<GameDetail | null>(null)
  const [ply, setPly] = useState(-1)
  const [view, setView] = useState<'game' | 'settings' | 'chesscom'>('game')
  const [importing, setImporting] = useState(false)
  const [explore, setExplore] = useState<{ fen: string; san: string[]; lastMove: { from: string; to: string } | null } | null>(null)
  const [exploreAnalysis, setExploreAnalysis] = useState<Analysis | null>(null)
  const [flipped, setFlipped] = useState(false)
  const [reviews, setReviews] = useState<ReviewProgress[]>([])
  const [playing, setPlaying] = useState(false)
  const [showLines, setShowLines] = useState(() => localStorage.getItem('az-lines') !== 'off')
  /** Trying to find a better move than a mistake. */
  const [retry, setRetry] = useState<{
    ply: number
    fen: string
    lastMove: { from: string; to: string } | null
    verdict: RetryVerdict | 'checking' | 'same' | 'shown' | null
    san: string | null
  } | null>(null)

  useEffect(() => {
    void window.api.invoke('games:progress').then(setReviews)
    return window.api.on('games:review', setReviews)
  }, [])
  useEffect(() => localStorage.setItem('az-lines', showLines ? 'on' : 'off'), [showLines])

  const refreshList = useCallback(() => {
    void window.api.invoke('games:list').then(setGames)
  }, [])

  useEffect(() => {
    refreshList()
    const offChanged = window.api.on('games:changed', () => refreshList())
    const offOpen = window.api.on('analyzer:open', (p) => {
      if (p.view) setView(p.view)
      else if (p.gameId) {
        setView('game')
        setSelectedId(p.gameId)
      }
    })
    return () => {
      offChanged()
      offOpen()
    }
  }, [refreshList])

  useEffect(() => {
    if (selectedId === null && games.length) setSelectedId(games[0].id)
  }, [games, selectedId])

  const loadGame = useCallback((id: number, keepPly: boolean) => {
    void window.api.invoke('games:get', id).then((g) => {
      setGame((prev) => {
        const prevLast = prev && prev.id === g?.id ? prev.moves.length - 1 : -1
        // Stay on the newest move while moves are still arriving, unless the user moved away.
        setPly((p) => (!keepPly || p === prevLast ? (g && g.moves.length ? g.moves.length - 1 : -1) : p))
        return g
      })
    })
  }, [])

  useEffect(() => {
    if (selectedId === null) {
      setGame(null)
      return
    }
    setExplore(null)
    setRetry(null)
    setPlaying(false)
    loadGame(selectedId, false)
  }, [selectedId, loadGame])

  // Moves arrive while an import or a live game is being reviewed.
  useEffect(() => {
    const off = window.api.on('games:changed', () => {
      if (selectedId !== null) loadGame(selectedId, true)
    })
    return off
  }, [selectedId, loadGame])

  // A finished live game without names: look it up in the linked chess.com account.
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
      if (view !== 'game' || (e.target as HTMLElement).closest('input, textarea')) return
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
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moves.length, view, go])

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
  const mate = useMemo(() => {
    try {
      return new Chess(fen).isCheckmate()
    } catch {
      return false
    }
  }, [fen])

  const exportPgn = async () => {
    if (!game) return
    const pgn = await window.api.invoke('games:exportPgn', game.id)
    await navigator.clipboard.writeText(pgn)
  }

  const removeGame = async () => {
    if (!game || !confirm('Delete this game?')) return
    await window.api.invoke('games:delete', game.id)
    setSelectedId(null)
    refreshList()
  }

  if (view === 'settings') return <SettingsView onClose={() => setView('game')} />

  return (
    <div className="az" style={{ ['--list-w' as string]: `${listCol.width}px`, ['--info-w' as string]: `${infoCol.width}px` }}>
      <div
        className="az-divider az-divider-list"
        onPointerDown={listCol.onPointerDown}
        onDoubleClick={listCol.reset}
        title="Drag to resize. Double-click to reset."
      />
      <aside className="az-side">
        <nav className="az-nav drag">
          <div className="az-brand" aria-label="Rooky">
            <RookMark size={17} className="az-brand-mark" />
            <span className="az-brand-name">Rooky</span>
          </div>
          <button
            className="az-back no-drag"
            onClick={() => void window.api.invoke('window:closeAnalyzer')}
            title="Close the Analyzer and bring back the bar and panel"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M9.8 3.2 5 8l4.8 4.8-1.1 1.1L2.8 8l5.9-5.9z" />
            </svg>
            Back to live game
          </button>
          <button className={`az-nav-item no-drag ${view === 'game' ? 'active' : ''}`} onClick={() => setView('game')}>
            <Tile icon="board" tint="#2c66aa" size={26} />
            <span>Games</span>
          </button>
          <button className={`az-nav-item no-drag ${view === 'chesscom' ? 'active' : ''}`} onClick={() => setView('chesscom')}>
            <Tile icon="pawn" tint="#81b64c" size={26} />
            <span>Chess.com</span>
          </button>
          <button className="az-nav-item no-drag" onClick={() => setView('settings')}>
            <Tile icon="gear" tint="#8e8e93" size={26} />
            <span>Settings</span>
          </button>
        </nav>
        <div className="az-side-head">
          <span className="az-title">Your games</span>
          <button className="btn-ghost no-drag" onClick={() => setImporting(true)}>
            Import PGN
          </button>
        </div>
        <div className="az-list">
          {games.length === 0 ? (
            <p className="az-empty">
              No games yet. Play a game with the overlay running, or import a PGN.
            </p>
          ) : null}
          {games.map((g) => (
            <button
              key={g.id}
              className={`az-item ${g.id === selectedId && view === 'game' ? 'active' : ''}`}
              onClick={() => {
                setView('game')
                setSelectedId(g.id)
              }}
            >
              <div className="az-item-top">
                <span className={`dot ${g.playerColor === 'w' ? 'white' : 'black'}`} />
                <span className="az-item-name">{players(g, me)}</span>
                <span className={`az-item-result ${outcome(g).tone}`}>{outcome(g).text}</span>
              </div>
              <div className="az-item-sub">
                <span>{fmtDate(g.startedAt)}</span>
                <span>
                  {(() => {
                    const r = reviews.find((x) => x.gameId === g.id)
                    if (r) return r.ahead > 0 ? 'Waiting' : `Reviewing ${r.total ? Math.floor((r.done / r.total) * 100) : 0}%`
                    if (g.endedAt === null) return 'Live'
                    return g.accuracyWhite === null && g.accuracyBlack === null ? 'Not reviewed' : `${fmtAcc(g.accuracyWhite)} / ${fmtAcc(g.accuracyBlack)}`
                  })()}
                </span>
                <span className="az-item-counts">
                  {(['blunder', 'mistake', 'inaccuracy'] as Grade[]).map((gr) => {
                    const n = (g.counts[g.playerColor][gr] ?? 0)
                    return n ? (
                      <span key={gr} className="count">
                        <GradeBadge grade={gr} size={12} /> {n}
                      </span>
                    ) : null
                  })}
                </span>
              </div>
            </button>
          ))}
        </div>
      </aside>

      <main className="az-main">
        {view === 'chesscom' ? (
          <ChessComView
            onOpenGame={(id) => {
              setView('game')
              setSelectedId(id)
            }}
            onOpenSettings={() => setView('settings')}
          />
        ) : !game ? (
          <div className="az-placeholder az-blank drag">
            <RookMark size={44} className="az-blank-mark" faceColor="var(--bg)" />
            {games.length ? (
              <span>Select a game.</span>
            ) : (
              <>
                <strong>No games yet</strong>
                <span>Play a game with the overlay running, or import a PGN.</span>
              </>
            )}
          </div>
        ) : (
          <>
            <header className="az-top drag">
              <div>
                <div className="az-game-title">
                  <PlayerName side={sides(game, me).w} />
                  <span className="az-vs">vs</span>
                  <PlayerName side={sides(game, me).b} />
                  <span className={`az-outcome ${outcome(game).tone}`}>{outcome(game).text}</span>
                </div>
                <div className="muted small az-meta">
                  <span>{fmtDate(game.startedAt)}</span>
                  {game.url ? (
                    <button className="az-link no-drag" onClick={() => void window.api.invoke('window:openUrl', game.url!)}>
                      Open on chess.com
                    </button>
                  ) : null}
                  {game.openingName ? <span>{game.openingName}</span> : null}
                  {game.hasGaps ? <span>Some moves were missed while watching</span> : null}
                </div>
              </div>
              <div className="az-actions no-drag">
                <button className="btn" onClick={() => setFlipped((f) => !f)}>
                  Flip
                </button>
                <button className="btn" onClick={() => void exportPgn()}>
                  Copy PGN
                </button>
                <button className="btn danger" onClick={() => void removeGame()}>
                  Delete
                </button>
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
                  <SummaryHead game={game} players={sides(game, me)} />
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
                    <MoveExplain move={current} orientation={orientation} idPrefix="az" player={game.source === 'pgn-import' ? null : game.playerColor} />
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
                      onPick={(line) =>
                        setExplore((x) => ({ fen: line.fen, san: [...(x?.san ?? []), ...line.san], lastMove: line.lastMove }))
                      }
                    />
                  ) : null}
                </div>
                <MoveList moves={moves} selected={explore || retry ? -2 : ply} onSelect={go} />
              </section>
            </div>
            )}
          </>
        )}
      </main>
      {importing ? (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImported={(ids) => {
            setImporting(false)
            refreshList()
            if (ids[0]) setSelectedId(ids[0])
          }}
        />
      ) : null}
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
      <span
        className="az-sum-label"
        data-tip="A rough rating for how well each side played this game, worked out from its accuracy"
      >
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
