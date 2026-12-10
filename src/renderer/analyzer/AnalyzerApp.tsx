import { useCallback, useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import { Board } from '../ui/Board'
import { EvalBar } from '../ui/EvalBar'
import { EvalGraph } from '../ui/EvalGraph'
import { MoveList } from '../ui/MoveList'
import { MoveExplain } from '../ui/MoveExplain'
import { GradeBadge } from '../ui/GradeBadge'
import { SettingsView } from './SettingsView'
import { ChessComView } from './ChessComView'
import { ImportDialog } from './ImportDialog'
import { AskBox } from '../ui/AskBox'
import { GRADE_LABEL } from '@shared/grading'
import { formatLine, uciLineToSan, uciToMove } from '@shared/board'
import { formatScore } from '@shared/winprob'
import type { Analysis, GameDetail, GameSummary, Grade } from '@shared/types'
import './analyzer.css'

const SUMMARY_GRADES: Grade[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder']

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function fmtAcc(a: number | null): string {
  return a === null ? '-' : a.toFixed(1)
}

function players(g: GameSummary): string {
  const w = g.white ?? (g.playerColor === 'w' ? 'You' : 'Opponent')
  const b = g.black ?? (g.playerColor === 'b' ? 'You' : 'Opponent')
  return `${w} vs ${b}`
}

export function AnalyzerApp() {
  const [games, setGames] = useState<GameSummary[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [game, setGame] = useState<GameDetail | null>(null)
  const [ply, setPly] = useState(-1)
  const [view, setView] = useState<'game' | 'settings' | 'chesscom'>('game')
  const [importing, setImporting] = useState(false)
  const [explore, setExplore] = useState<{ fen: string; san: string[]; lastMove: { from: string; to: string } | null } | null>(null)
  const [exploreAnalysis, setExploreAnalysis] = useState<Analysis | null>(null)
  const [flipped, setFlipped] = useState(false)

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
    loadGame(selectedId, false)
  }, [selectedId, loadGame])

  // Moves arrive while an import or a live game is being reviewed.
  useEffect(() => {
    const off = window.api.on('games:changed', () => {
      if (selectedId !== null) loadGame(selectedId, true)
    })
    return off
  }, [selectedId, loadGame])

  const moves = game?.moves ?? []
  const current = ply >= 0 ? moves[ply] : null
  const orientation = (flipped ? (game?.playerColor === 'w' ? 'b' : 'w') : game?.playerColor) ?? 'w'
  const baseFen = current ? current.fenAfter : (game?.initialFen ?? new Chess().fen())
  const fen = explore?.fen ?? baseFen

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (view !== 'game' || (e.target as HTMLElement).closest('input, textarea')) return
      if (e.key === 'ArrowLeft') {
        setExplore(null)
        setPly((p) => Math.max(-1, p - 1))
      } else if (e.key === 'ArrowRight') {
        setExplore(null)
        setPly((p) => Math.min(moves.length - 1, p + 1))
      } else if (e.key === 'Home') setPly(-1)
      else if (e.key === 'End') setPly(moves.length - 1)
      else if (e.key === 'f') setFlipped((f) => !f)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moves.length, view])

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

  const onMove = (from: string, to: string, piece: string): boolean => {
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

  const evalScore = explore ? (exploreAnalysis?.lines[0]?.score ?? null) : current ? current.evalAfter : (moves[0]?.evalBefore ?? null)
  const lastMove = explore ? explore.lastMove : current ? uciToMove(current.uci) : null
  const badge = !explore && current ? { square: current.uci.slice(2, 4), grade: current.grade } : null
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
    <div className="az">
      <aside className="az-side">
        <div className="az-side-head drag">
          <span className="az-title">Games</span>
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
                <span className="az-item-name">{players(g)}</span>
                <span className="az-item-result">{g.result}</span>
              </div>
              <div className="az-item-sub">
                <span>{fmtDate(g.startedAt)}</span>
                <span>
                  {g.accuracyWhite === null && g.accuracyBlack === null ? 'Analysing' : `${fmtAcc(g.accuracyWhite)} / ${fmtAcc(g.accuracyBlack)}`}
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
        <div className="az-side-foot">
          <button className={`btn-ghost ${view === 'chesscom' ? 'active' : ''}`} onClick={() => setView('chesscom')}>
            Chess.com
          </button>
          <button className="btn-ghost" onClick={() => setView('settings')}>
            Settings
          </button>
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
          <div className="az-placeholder drag">Select a game.</div>
        ) : (
          <>
            <header className="az-top drag">
              <div>
                <div className="az-game-title">
                  {players(game)} <span className="muted">{game.result === '*' ? '' : game.result}</span>
                </div>
                <div className="muted small az-meta">
                  <span>{fmtDate(game.startedAt)}</span>
                  {game.openingName ? <span>{game.openingName}</span> : null}
                  {game.hasGaps ? <span>Some moves were missed while watching</span> : null}
                  <span>{game.analysisDepth ? `Depth ${game.analysisDepth}` : 'Quick analysis'}</span>
                </div>
              </div>
              <div className="az-actions no-drag">
                <select
                  value={game.result}
                  onChange={(e) =>
                    void window.api.invoke('games:setResult', game.id, e.target.value as GameDetail['result']).then(() => loadGame(game.id, true))
                  }
                >
                  <option value="*">Result unknown</option>
                  <option value="1-0">1-0</option>
                  <option value="0-1">0-1</option>
                  <option value="1/2-1/2">½-½</option>
                </select>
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

            <div className="az-body">
              <section className="az-boardcol">
                <div className="az-board-row">
                  <EvalBar score={evalScore} bottom={orientation} mate={mate} />
                  <Board id="az-board" fen={fen} orientation={orientation} lastMove={lastMove} badge={badge} draggable onMove={onMove} />
                </div>
                {explore ? (
                  <div className="az-explore">
                    <div>
                      <strong>Exploring:</strong> {formatLine(baseFen, explore.san)}
                    </div>
                    <div className="muted">
                      {exploreAnalysis
                        ? exploreAnalysis.lines.map((l, i) => (
                            <div key={i}>
                              <span className="az-score">{formatScore(l.score)}</span> {formatLine(fen, uciLineToSan(fen, l.pv), 5)}
                            </div>
                          ))
                        : 'Analysing'}
                    </div>
                    <button className="btn" onClick={() => setExplore(null)}>
                      Back to game
                    </button>
                  </div>
                ) : null}
                <EvalGraph
                  moves={moves}
                  selected={ply}
                  onSelect={(p) => {
                    setExplore(null)
                    setPly(p)
                  }}
                />
              </section>

              <section className="az-sidecol">
                <div className="az-summary">
                  <div className="acc">
                    <div>
                      <span className="acc-num">{fmtAcc(game.accuracyWhite)}</span>
                      <span className="muted small">White accuracy</span>
                    </div>
                    <div>
                      <span className="acc-num">{fmtAcc(game.accuracyBlack)}</span>
                      <span className="muted small">Black accuracy</span>
                    </div>
                  </div>
                  <table className="counts">
                    <tbody>
                      {SUMMARY_GRADES.map((gr) => {
                        const w = game.counts.w[gr] ?? 0
                        const b = game.counts.b[gr] ?? 0
                        if (!w && !b) return null
                        return (
                          <tr key={gr}>
                            <td className="num">{w}</td>
                            <td>
                              <GradeBadge grade={gr} size={14} /> {GRADE_LABEL[gr]}
                            </td>
                            <td className="num">{b}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <MoveList
                  moves={moves}
                  selected={explore ? -2 : ply}
                  onSelect={(p) => {
                    setExplore(null)
                    setPly(p)
                  }}
                />
                {current && !explore ? (
                  <div className="az-explain">
                    <MoveExplain move={current} orientation={orientation} idPrefix="az" player={game.source === 'pgn-import' ? null : game.playerColor} />
                    <AskBox gameId={game.id} move={current} />
                  </div>
                ) : null}
              </section>
            </div>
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
