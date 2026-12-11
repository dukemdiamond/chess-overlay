import { useEffect, useMemo, useRef } from 'react'
import { outcome } from '@shared/outcome'
import { gameRating } from '@shared/gameRating'
import type { Color, GameSummary, ReviewProgress } from '@shared/types'
import { RookMark } from './RookMark'
import { sides } from './players'

const SOURCE: Record<GameSummary['source'], string> = { screen: 'Live', chesscom: 'Chess.com', lichess: 'Lichess', 'pgn-import': 'PGN' }

function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/** "Today", "Yesterday", a weekday within the last week, else the date. */
export function dayLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms)
  const start = (t: number) => {
    const x = new Date(t)
    return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  }
  const days = Math.round((start(now) - start(ms)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days > 1 && days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' })
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** Lowercase text a search matches against: both players and the opening. */
export function searchText(g: GameSummary, me: string): string {
  const s = sides(g, me)
  return [s.w.name, s.b.name, g.openingName ?? '', g.openingEco ?? '', SOURCE[g.source]].join(' ').toLowerCase()
}

/** Games matching every word of the query, newest first (the order they come in). */
export function filterGames(games: GameSummary[], query: string, me: string): GameSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return games
  return games.filter((g) => {
    const text = searchText(g, me)
    return words.every((w) => text.includes(w))
  })
}

/** Moves each side played after the opening, which the game rating needs. */
function pliesOutOfBook(g: GameSummary): Record<Color, number> {
  const count = (c: Color) =>
    Object.entries(g.counts[c]).reduce((n, [grade, k]) => (grade === 'book' ? n : n + (k ?? 0)), 0)
  return { w: count('w'), b: count('b') }
}

function Pair({ w, b, mine, fmt }: { w: number | null; b: number | null; mine: Color | null; fmt: (n: number) => string }) {
  if (w === null && b === null) return <span className="lib-dim">-</span>
  return (
    <span className="lib-pair">
      <span className={mine === 'b' ? 'lib-dim' : ''}>{w === null ? '-' : fmt(w)}</span>
      <span className="lib-sep">/</span>
      <span className={mine === 'w' ? 'lib-dim' : ''}>{b === null ? '-' : fmt(b)}</span>
    </span>
  )
}

function Status({ g, review }: { g: GameSummary; review: ReviewProgress | undefined }) {
  if (review) {
    if (review.ahead > 0) return <span className="lib-status">Waiting for review</span>
    const pct = review.total ? Math.floor((review.done / review.total) * 100) : 0
    return (
      <span className="lib-status">
        <span>Reviewing {pct}%</span>
        <span className="lib-track">
          <span style={{ width: `${pct}%` }} />
        </span>
      </span>
    )
  }
  if (g.endedAt === null) return <span className="lib-status live">Playing now</span>
  return <span className="lib-status">Not reviewed</span>
}

function Row({
  g,
  me,
  review,
  active,
  onOpen
}: {
  g: GameSummary
  me: string
  review: ReviewProgress | undefined
  active: boolean
  onOpen: () => void
}) {
  const s = sides(g, me)
  const o = outcome(g)
  const mine = g.source === 'pgn-import' ? null : g.playerColor
  const reviewed = !review && g.endedAt !== null && (g.accuracyWhite !== null || g.accuracyBlack !== null)
  const plies = pliesOutOfBook(g)
  const rating = { w: gameRating(g.accuracyWhite, plies.w), b: gameRating(g.accuracyBlack, plies.b) }
  return (
    <button className={`lib-row ${active ? 'active' : ''}`} data-id={g.id} onClick={onOpen}>
      <span className="lib-game">
        <span className="lib-players">
          <span className={`lib-name ${mine === 'w' ? 'me' : ''}`}>
            <span className="dot white" />
            {s.w.name}
            {s.w.elo ? <span className="lib-elo">{s.w.elo}</span> : null}
          </span>
          <span className="lib-vs">vs</span>
          <span className={`lib-name ${mine === 'b' ? 'me' : ''}`}>
            <span className="dot black" />
            {s.b.name}
            {s.b.elo ? <span className="lib-elo">{s.b.elo}</span> : null}
          </span>
        </span>
        {/* the opening is known once moves are reviewed; the space is kept so rows line up */}
        <span className="lib-opening">{g.openingName ?? '\u00a0'}</span>
      </span>
      <span className="lib-result">{o.text ? <span className={`lib-pill ${o.tone}`}>{o.text}</span> : null}</span>
      {reviewed ? (
        <>
          <span className="lib-num">
            <Pair w={g.accuracyWhite} b={g.accuracyBlack} mine={mine} fmt={(n) => n.toFixed(1)} />
          </span>
          <span className="lib-num">
            <Pair w={rating.w} b={rating.b} mine={mine} fmt={String} />
          </span>
        </>
      ) : (
        <span className="lib-wide">
          <Status g={g} review={review} />
        </span>
      )}
      <span className="lib-source">{SOURCE[g.source]}</span>
      <span className="lib-time">
        {g.source === 'pgn-import' ? '' : new Date(g.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
      </span>
    </button>
  )
}

/** Every saved game, grouped by day, with search. Arrow keys move, Enter opens. */
export function Library({
  games,
  shown,
  me,
  reviews,
  query,
  onQuery,
  cursor,
  onCursor,
  onOpen,
  onImport,
  onStartSession
}: {
  games: GameSummary[]
  /** `games` after the search. */
  shown: GameSummary[]
  me: string
  reviews: ReviewProgress[]
  query: string
  onQuery: (q: string) => void
  cursor: number | null
  onCursor: (id: number) => void
  onOpen: (id: number) => void
  onImport: () => void
  onStartSession: () => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const groups = useMemo(() => {
    const out: { key: string; label: string; games: GameSummary[] }[] = []
    for (const g of shown) {
      const key = dayKey(g.startedAt)
      const last = out[out.length - 1]
      if (last && last.key === key) last.games.push(g)
      else out.push({ key, label: dayLabel(g.startedAt), games: [g] })
    }
    return out
  }, [shown])

  // keep the selected row in view as the arrow keys move it
  useEffect(() => {
    if (cursor === null) return
    listRef.current?.querySelector(`[data-id="${cursor}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea')
      if ((typing && typing !== searchRef.current) || document.querySelector('.modal-back')) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (!shown.length) return
        const i = shown.findIndex((g) => g.id === cursor)
        const next = i < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))
        onCursor(shown[next].id)
      } else if (e.key === 'Enter') {
        const g = shown.find((x) => x.id === cursor) ?? shown[0]
        if (g) onOpen(g.id)
      } else if (e.key === 'Escape' && typing) {
        onQuery('')
        searchRef.current?.blur()
      } else if (e.key === '/' && !typing) {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shown, cursor, onCursor, onOpen, onQuery])

  if (!games.length) {
    return (
      <div className="lib-empty drag">
        <RookMark size={48} className="az-blank-mark" faceColor="var(--bg)" />
        <h2>No games yet</h2>
        <p>Games you play while Rooky watches the board show up here. You can also import a PGN.</p>
        <div className="lib-empty-actions">
          <button className="btn primary" onClick={onStartSession}>
            Start a session
          </button>
          <button className="btn" onClick={onImport}>
            Import PGN
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="lib">
      <header className="lib-head drag">
        <div className="lib-title">
          <h1>Games</h1>
          <span className="lib-count">{games.length === 1 ? '1 game' : `${games.length} games`}</span>
        </div>
        <label className="lib-search">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3.5 3.5" />
          </svg>
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search players or openings"
            spellCheck={false}
          />
        </label>
        <button className="btn" onClick={onImport}>
          Import PGN
        </button>
      </header>

      <div className="lib-body" ref={listRef}>
        <div className="lib-cols" aria-hidden="true">
          <span>Game</span>
          <span>Result</span>
          <span className="lib-num">Accuracy</span>
          <span className="lib-num" data-tip="A rough rating for how well each side played, worked out from accuracy">
            Game rating
          </span>
          <span>Source</span>
          <span />
        </div>
        {shown.length === 0 ? <p className="lib-none">No games match “{query.trim()}”.</p> : null}
        {groups.map((group) => (
          <section key={group.key} className="lib-day">
            <h2>{group.label}</h2>
            {group.games.map((g) => (
              <Row
                key={g.id}
                g={g}
                me={me}
                review={reviews.find((r) => r.gameId === g.id)}
                active={g.id === cursor}
                onOpen={() => onOpen(g.id)}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
