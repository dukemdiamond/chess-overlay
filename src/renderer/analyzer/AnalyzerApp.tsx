import { useCallback, useEffect, useMemo, useState } from 'react'
import { SettingsView, Tile } from './SettingsView'
import { ChessComView, LichessView } from './ChessComView'
import { ImportDialog } from './ImportDialog'
import { Library, filterGames } from './Library'
import { GameReview } from './GameReview'
import type { GameSummary, ReviewProgress } from '@shared/types'
import { RookMark } from './RookMark'
import { useSettings } from '../ui/useLive'
import './analyzer.css'

type View = 'games' | 'chesscom' | 'lichess' | 'settings'

const startSession = () => void window.api.invoke('window:closeAnalyzer')

export function AnalyzerApp() {
  const settings = useSettings()
  const me = settings?.chesscomUsername || settings?.lichessUsername || ''
  const [games, setGames] = useState<GameSummary[]>([])
  const [view, setView] = useState<View>('games')
  /** The game under review; null shows the library. */
  const [openId, setOpenId] = useState<number | null>(null)
  /** The library row the arrow keys are on. */
  const [cursor, setCursor] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [importing, setImporting] = useState(false)
  const [reviews, setReviews] = useState<ReviewProgress[]>([])

  useEffect(() => {
    void window.api.invoke('games:progress').then(setReviews)
    return window.api.on('games:review', setReviews)
  }, [])

  const refreshList = useCallback(() => {
    void window.api.invoke('games:list').then(setGames)
  }, [])

  const openGame = useCallback((id: number) => {
    setView('games')
    setOpenId(id)
    setCursor(id)
  }, [])

  useEffect(() => {
    refreshList()
    const offChanged = window.api.on('games:changed', () => refreshList())
    const offOpen = window.api.on('analyzer:open', (p) => {
      if (p.view) setView(p.view)
      else if (p.gameId) openGame(p.gameId)
    })
    return () => {
      offChanged()
      offOpen()
    }
  }, [refreshList, openGame])

  const shown = useMemo(() => filterGames(games, query, me), [games, query, me])

  // the arrow keys start from the newest game
  useEffect(() => {
    if (cursor === null || !shown.some((g) => g.id === cursor)) setCursor(shown[0]?.id ?? null)
  }, [shown, cursor])

  // prev and next follow the library order, search included, so they step through what was listed
  const steps = useMemo(() => {
    const list = shown.some((g) => g.id === openId) ? shown : games
    const i = list.findIndex((g) => g.id === openId)
    if (i < 0) return { position: null, prev: null, next: null }
    return {
      position: { index: i, total: list.length },
      prev: i > 0 ? list[i - 1].id : null,
      next: i < list.length - 1 ? list[i + 1].id : null
    }
  }, [shown, games, openId])

  const back = useCallback(() => setOpenId(null), [])

  return (
    <div className="az">
      <aside className="az-side drag">
        <div className="az-brand" aria-label="Rooky">
          <RookMark size={17} className="az-brand-mark" />
          <span className="az-brand-name">Rooky</span>
        </div>
        <div className="az-session no-drag">
          <button className="az-start" onClick={startSession}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M5 3.2v9.6L12.6 8z" />
            </svg>
            Start a session
          </button>
        </div>
        <nav className="az-nav no-drag">
          <button
            className={`az-nav-item ${view === 'games' ? 'active' : ''}`}
            onClick={() => {
              setView('games')
              setOpenId(null)
            }}
          >
            <Tile icon="board" tint="#2c66aa" size={24} />
            <span>Games</span>
            {games.length ? <span className="az-nav-count">{games.length}</span> : null}
          </button>
          <button className={`az-nav-item ${view === 'chesscom' ? 'active' : ''}`} onClick={() => setView('chesscom')}>
            <Tile icon="pawn" tint="#81b64c" size={24} />
            <span>Chess.com</span>
          </button>
          <button className={`az-nav-item ${view === 'lichess' ? 'active' : ''}`} onClick={() => setView('lichess')}>
            <Tile icon="knight" tint="#4a4a4a" size={24} />
            <span>Lichess</span>
          </button>
          <button className={`az-nav-item ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')}>
            <Tile icon="gear" tint="#8e8e93" size={24} />
            <span>Settings</span>
          </button>
        </nav>
      </aside>

      <main className="az-main">
        {view === 'settings' ? (
          <SettingsView />
        ) : view === 'chesscom' ? (
          <ChessComView onOpenGame={openGame} onOpenSettings={() => setView('settings')} />
        ) : view === 'lichess' ? (
          <LichessView onOpenGame={openGame} onOpenSettings={() => setView('settings')} />
        ) : openId !== null ? (
          <GameReview
            key={openId}
            gameId={openId}
            me={me}
            reviews={reviews}
            position={steps.position}
            onBack={back}
            onPrev={steps.prev !== null ? () => openGame(steps.prev!) : null}
            onNext={steps.next !== null ? () => openGame(steps.next!) : null}
            onDeleted={() => {
              // land on the game that took its place in the list
              setCursor(steps.next ?? steps.prev)
              setOpenId(null)
              refreshList()
            }}
          />
        ) : (
          <Library
            games={games}
            shown={shown}
            me={me}
            reviews={reviews}
            query={query}
            onQuery={setQuery}
            cursor={cursor}
            onCursor={setCursor}
            onOpen={openGame}
            onImport={() => setImporting(true)}
            onStartSession={startSession}
          />
        )}
      </main>
      {importing ? (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImported={(ids) => {
            setImporting(false)
            refreshList()
            if (ids[0]) openGame(ids[0])
          }}
        />
      ) : null}
    </div>
  )
}
