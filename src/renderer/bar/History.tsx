import { useEffect, useState } from 'react'
import { MoveList } from '../ui/MoveList'
import { useSelectedPly } from '../ui/useLive'
import type { GameSummary, LiveState } from '@shared/types'

type Tab = 'game' | 'past'

function outcome(g: GameSummary): { text: string; tone: 'win' | 'loss' | 'draw' | 'none' } {
  if (g.result === '1/2-1/2') return { text: 'Draw', tone: 'draw' }
  if (g.result === '*') return { text: 'Unfinished', tone: 'none' }
  const whiteWon = g.result === '1-0'
  if (g.source === 'pgn-import') return { text: whiteWon ? 'White won' : 'Black won', tone: 'none' }
  return (g.playerColor === 'w') === whiteWon ? { text: 'Won', tone: 'win' } : { text: 'Lost', tone: 'loss' }
}

function when(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return `Today ${time}`
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}`
}

function title(g: GameSummary): string {
  if (g.white || g.black) return `${g.white ?? 'White'} vs ${g.black ?? 'Black'}`
  return g.playerColor === 'w' ? 'You as White' : 'You as Black'
}

/** History list under the bar: moves of the current game, or past games. */
export function History({ live }: { live: LiveState }) {
  const [tab, setTab] = useState<Tab>(live.moves.length ? 'game' : 'past')
  const [games, setGames] = useState<GameSummary[] | null>(null)
  const ply = useSelectedPly(live)

  useEffect(() => {
    const load = () => void window.api.invoke('games:list').then(setGames)
    load()
    return window.api.on('games:changed', load)
  }, [])

  return (
    <div className="history fade-in">
      <div className="history-tabs">
        <button className={tab === 'game' ? 'on' : ''} onClick={() => setTab('game')}>
          This game
        </button>
        <button className={tab === 'past' ? 'on' : ''} onClick={() => setTab('past')}>
          Past games
        </button>
        <span className="bar-spacer" />
        <button className="history-link" onClick={() => void window.api.invoke('window:openAnalyzer')}>
          Open Analyzer
        </button>
      </div>
      <div className="history-body">
        {tab === 'game' ? (
          live.moves.length ? (
            <MoveList moves={live.moves} selected={ply} onSelect={(p) => window.api.send('panel:select', { ply: p })} />
          ) : (
            <p className="history-empty">No moves yet. They show up here as the game goes on.</p>
          )
        ) : games === null ? null : games.length ? (
          <ul className="history-games">
            {games.slice(0, 50).map((g) => {
              const o = outcome(g)
              const acc = g.playerColor === 'w' ? g.accuracyWhite : g.accuracyBlack
              return (
                <li key={g.id}>
                  <button onClick={() => void window.api.invoke('window:openAnalyzer', { gameId: g.id })}>
                    <span className={`history-result ${o.tone}`}>{o.text}</span>
                    <span className="history-title">
                      <span>{title(g)}</span>
                      <span className="history-sub">
                        {g.openingName ?? `${Math.ceil(g.moveCount / 2)} moves`}
                      </span>
                    </span>
                    <span className="history-acc">{acc === null ? '' : `${acc.toFixed(1)}%`}</span>
                    <span className="history-when">{when(g.startedAt)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="history-empty">Games you play or import are saved here.</p>
        )}
      </div>
    </div>
  )
}
