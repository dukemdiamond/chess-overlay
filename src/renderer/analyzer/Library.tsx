import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { defaultPieces } from 'react-chessboard'
import { gameRating } from '@shared/gameRating'
import {
  fullMoves,
  isBotName,
  mySide,
  placement,
  resultFor,
  scores,
  terminationLabel,
  timeInfo,
  type TimeKind
} from '@shared/gameInfo'
import type { Color, GameSummary, ReviewProgress } from '@shared/types'
import { DARK, LIGHT } from '../ui/Board'
import { RookMark } from './RookMark'
import { sides, type Side } from './players'

const SOURCE: Record<GameSummary['source'], string> = { screen: 'Live', chesscom: 'Chess.com', lichess: 'Lichess', 'pgn-import': 'PGN' }

/** Where the game came from; a live game found on a site says which. */
function sourceLabel(g: GameSummary): string {
  if (g.source === 'screen' && g.url) return /^https:\/\/lichess\.org\//.test(g.url) ? 'Lichess' : 'Chess.com'
  return SOURCE[g.source]
}

export type LibraryView = 'full' | 'compact'
const VIEW_KEY = 'rooky.libraryView'

/** The list's layout, kept between launches. Compact unless the user picked full. */
function useLibraryView(): [LibraryView, (v: LibraryView) => void] {
  const [view, setView] = useState<LibraryView>(() => (localStorage.getItem(VIEW_KEY) === 'full' ? 'full' : 'compact'))
  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view])
  return [view, setView]
}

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

/** Lowercase text a search matches against: both players, the opening, the source and the time control ("blitz"). */
export function searchText(g: GameSummary, me: string): string {
  const s = sides(g, me)
  const tc = timeInfo(g.timeControl, g.timeClass)
  return [s.w.name, s.b.name, g.openingName ?? '', g.openingEco ?? '', SOURCE[g.source], tc?.kind ?? ''].join(' ').toLowerCase()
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

/** White's number over Black's; the user's side stays bright, the other is dimmed. */
function Stack({ w, b, mine, fmt }: { w: number | null; b: number | null; mine: Color | null; fmt: (n: number) => string }) {
  if (w === null && b === null) return <span className="lib-dim">-</span>
  return (
    <span className="lib-stack">
      <span className={mine === 'b' ? 'lib-dim' : ''}>{w === null ? '-' : fmt(w)}</span>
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

const TIME_NAME: Record<TimeKind | 'bot' | 'screen', string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  daily: 'Daily',
  bot: 'Against a computer',
  screen: "Time control unknown. It fills in once the game is found on your linked chess.com or Lichess account. Games against chess.com's computer opponents aren't listed there."
}

/** Small icons for each time control, drawn on a 16-unit grid in currentColor. */
const TIME_ICON: Record<TimeKind | 'bot' | 'screen', ReactNode> = {
  bullet: (
    <g transform="rotate(45 8 8)">
      <path d="M4.6 9.8V7.4c0-2.6 1.4-4.6 3.4-5.9 2 1.3 3.4 3.3 3.4 5.9v2.4z" />
      <rect x="4.6" y="10.6" width="6.8" height="4" rx="0.7" />
    </g>
  ),
  blitz: <path d="M9.6 0.8 2.8 9.2h4.4L6 15.2l7.2-8.8H8.7z" />,
  rapid: (
    <>
      <rect x="6.3" y="0.8" width="3.4" height="1.8" rx="0.6" />
      <path d="M8 3.4a5.9 5.9 0 1 0 0 11.8A5.9 5.9 0 0 0 8 3.4zm0 1.7a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4z" />
      <path d="M7.2 5.9h1.6v3.6H7.2z" />
    </>
  ),
  classical: (
    <path d="M3.5 1h9v1.6h-.9c0 2.1-1.2 3.7-2.5 5.4 1.3 1.7 2.5 3.3 2.5 5.4h.9V15h-9v-1.6h.9c0-2.1 1.2-3.7 2.5-5.4C5.6 6.3 4.4 4.7 4.4 2.6h-.9z" />
  ),
  daily: (
    <>
      <circle cx="8" cy="8" r="3.2" />
      <path
        d="M8 0.8v2.1M8 13.1v2.1M0.8 8h2.1M13.1 8h2.1M2.9 2.9l1.5 1.5M11.6 11.6l1.5 1.5M2.9 13.1l1.5-1.5M11.6 4.4l1.5-1.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </>
  ),
  screen: <path d="M2.5 2h11A1.5 1.5 0 0 1 15 3.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 10.5v-7A1.5 1.5 0 0 1 2.5 2zm.2 1.7v6.6h10.6V3.7zM5 13.4h6V15H5z" />,
  bot: (
    <>
      <rect x="7.2" y="0.8" width="1.6" height="2.6" rx="0.6" />
      <path d="M4.5 3.6h7a2.5 2.5 0 0 1 2.5 2.5v5.4a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 11.5V6.1a2.5 2.5 0 0 1 2.5-2.5zm1.3 3.2a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4zm4.4 0a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4zM5.6 10.6v1.3h4.8v-1.3z" />
    </>
  )
}

/** The time control as an icon over its label ("5 min"), or the computer icon for a game against one. Empty when unknown. */
function TimeControl({ g }: { g: GameSummary }) {
  const tc = timeInfo(g.timeControl, g.timeClass)
  const bot = isBotName(g.white) || isBotName(g.black)
  const kind = bot ? 'bot' : (tc?.kind ?? (g.source === 'screen' ? 'screen' : undefined))
  if (!kind) return <span className="lib-tc" />
  return (
    <span className="lib-tc" data-tip={bot && tc ? `${TIME_NAME.bot}, ${TIME_NAME[tc.kind].toLowerCase()}` : TIME_NAME[kind]}>
      <svg className={`lib-tc-icon ${kind}`} viewBox="0 0 16 16" aria-hidden="true">
        {TIME_ICON[kind]}
      </svg>
      <span>{tc?.label ?? (kind === 'screen' ? 'Unknown' : 'Bot')}</span>
    </span>
  )
}

function Player({ color, side, mine }: { color: Color; side: Side; mine: boolean }) {
  return (
    <span className={`lib-name ${mine ? 'me' : ''}`}>
      <span className={`dot ${color === 'w' ? 'white' : 'black'}`} />
      <span className="lib-who">{side.name}</span>
      {side.elo ? <span className="lib-elo">({side.elo})</span> : null}
    </span>
  )
}

const MARK: Record<'win' | 'loss' | 'draw', { glyph: string; label: string }> = {
  win: { glyph: '+', label: 'Won' },
  loss: { glyph: '−', label: 'Lost' },
  draw: { glyph: '=', label: 'Draw' }
}

/** Each side's score stacked, then a green plus, red minus or gray equals for the user's result. */
function Result({ g, mine }: { g: GameSummary; mine: Color | null }) {
  const sc = scores(g.result)
  if (!sc) {
    // a game recorded from the screen that ended without mate: resigned, flagged or left
    if (g.endedAt === null) return <span className="lib-res" />
    return (
      <span className="lib-res">
        <span className="lib-stack lib-scores" aria-hidden="true" />
        <span className="lib-mark unknown" role="img" aria-label="Result unknown" data-tip="Result unknown. Link your chess.com or Lichess account to fill it in.">
          ?
        </span>
      </span>
    )
  }
  const verdict = resultFor(g.result, mine)
  return (
    <span className="lib-res">
      <span className="lib-stack lib-scores">
        <span>{sc.w}</span>
        <span>{sc.b}</span>
      </span>
      {verdict ? (
        <span className={`lib-mark ${verdict}`} role="img" aria-label={MARK[verdict].label} data-tip={MARK[verdict].label}>
          {MARK[verdict].glyph}
        </span>
      ) : null}
    </span>
  )
}

/** Hidden piece drawings the thumbnails point at, so each board is a few <use> tags instead of whole SVGs. */
const PieceSprite = memo(function PieceSprite() {
  return (
    <svg className="lib-sprite" aria-hidden="true">
      <defs>
        {Object.entries(defaultPieces).map(([code, draw]) => (
          <symbol key={code} id={`lib-piece-${code}`} viewBox="0 0 45 45">
            {(draw() as { props: { children: ReactNode } }).props.children}
          </symbol>
        ))}
      </defs>
    </svg>
  )
})

const CHECKER = `repeating-conic-gradient(${DARK} 0 25%, ${LIGHT} 0 50%) 0 0 / 25% 25%`

/** The final position, small and static. Its pieces are drawn once the row scrolls near view. */
const Thumb = memo(function Thumb({ fen, flip }: { fen: string; flip: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (near || !el) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true)
          io.disconnect()
        }
      },
      { root: el.closest('.lib-body'), rootMargin: '400px 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  const pieces = useMemo(() => (near ? placement(fen) : []), [near, fen])
  return (
    <span ref={ref} className="lib-thumb" style={{ background: CHECKER }}>
      {near ? (
        <svg viewBox="0 0 8 8" aria-hidden="true">
          {pieces.map((p) => (
            <use
              key={`${p.file}${p.rank}`}
              href={`#lib-piece-${p.code}`}
              x={flip ? 7 - p.file : p.file}
              y={flip ? p.rank : 7 - p.rank}
              width="1"
              height="1"
            />
          ))}
        </svg>
      ) : null}
    </span>
  )
})

function Row({
  g,
  me,
  view,
  review,
  active,
  onOpen
}: {
  g: GameSummary
  me: string
  view: LibraryView
  review: ReviewProgress | undefined
  active: boolean
  onOpen: () => void
}) {
  const s = sides(g, me)
  const mine = mySide(g, me)
  const reviewed = !review && g.endedAt !== null && (g.accuracyWhite !== null || g.accuracyBlack !== null)
  const plies = pliesOutOfBook(g)
  const rating = { w: gameRating(g.accuracyWhite, plies.w), b: gameRating(g.accuracyBlack, plies.b) }
  const moves = fullMoves(g.plies)
  const ending = terminationLabel(g.termination)
  const full = view === 'full'
  return (
    <button className={`lib-row ${active ? 'active' : ''}`} data-id={g.id} onClick={onOpen}>
      {full ? <Thumb fen={g.finalFen} flip={mine === 'b'} /> : null}
      <TimeControl g={g} />
      <span className="lib-players">
        <Player color="w" side={s.w} mine={mine === 'w'} />
        <Player color="b" side={s.b} mine={mine === 'b'} />
      </span>
      {/* the opening is known once moves are reviewed */}
      {full ? null : <span className="lib-opening">{g.openingName ?? ''}</span>}
      <Result g={g} mine={mine} />
      {reviewed ? (
        <>
          <span className="lib-num">
            <Stack w={g.accuracyWhite} b={g.accuracyBlack} mine={mine} fmt={(n) => n.toFixed(1)} />
          </span>
          <span className="lib-num">
            <Stack w={rating.w} b={rating.b} mine={mine} fmt={String} />
          </span>
        </>
      ) : (
        <span className="lib-wide">
          <Status g={g} review={review} />
        </span>
      )}
      {full ? null : <span className="lib-num lib-moves">{moves || ''}</span>}
      <span className="lib-when">
        {g.source === 'pgn-import' ? null : (
          <span className="lib-time">{new Date(g.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
        )}
        <span className="lib-src">{sourceLabel(g)}</span>
      </span>
      {full ? (
        <span className="lib-foot">
          {g.openingName ? (
            <span className="lib-foot-opening">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.5 3.2C3.5 2.3 5.8 2.4 7.3 3.6v10.1c-1.5-1-3.8-1.1-5.8-.3zM14.5 3.2c-2-.9-4.3-.8-5.8.4v10.1c1.5-1 3.8-1.1 5.8-.3z" />
              </svg>
              <span>{g.openingName}</span>
            </span>
          ) : null}
          {moves ? <span>{moves === 1 ? '1 move' : `${moves} moves`}</span> : null}
          {ending ? <span>{ending}</span> : null}
        </span>
      ) : null}
    </button>
  )
}

const VIEW_ICON: Record<LibraryView, ReactNode> = {
  full: (
    <>
      <rect x="2" y="2" width="5" height="5" rx="1" />
      <rect x="9" y="2" width="5" height="5" rx="1" />
      <rect x="2" y="9" width="5" height="5" rx="1" />
      <rect x="9" y="9" width="5" height="5" rx="1" />
    </>
  ),
  compact: (
    <>
      <rect x="2" y="3" width="12" height="1.8" rx="0.9" />
      <rect x="2" y="7.1" width="12" height="1.8" rx="0.9" />
      <rect x="2" y="11.2" width="12" height="1.8" rx="0.9" />
    </>
  )
}

function ViewToggle({ view, onView }: { view: LibraryView; onView: (v: LibraryView) => void }) {
  return (
    <div className="lib-views" role="group" aria-label="Layout">
      {(['full', 'compact'] as const).map((v) => {
        const label = v === 'full' ? 'Full view' : 'Compact view'
        return (
          <button
            key={v}
            className={view === v ? 'active' : ''}
            aria-label={label}
            aria-pressed={view === v}
            data-tip={label}
            onClick={() => onView(v)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              {VIEW_ICON[v]}
            </svg>
          </button>
        )
      })}
    </div>
  )
}

/** Every saved game, grouped by day, with search and a full or compact layout. Arrow keys move, Enter opens. */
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
  const [view, setView] = useLibraryView()
  const full = view === 'full'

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

  // keep the selected row in view as the arrow keys move it, and after switching layouts
  useEffect(() => {
    if (cursor === null) return
    listRef.current?.querySelector(`[data-id="${cursor}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [cursor, view])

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
    <div className={`lib ${view}`}>
      {full ? <PieceSprite /> : null}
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
        <ViewToggle view={view} onView={setView} />
        <button className="btn" onClick={onImport}>
          Import PGN
        </button>
      </header>

      <div className="lib-body" ref={listRef}>
        <div className="lib-cols" aria-hidden="true">
          {full ? <span /> : null}
          <span />
          <span className="lib-col-players">Players</span>
          {full ? null : <span className="lib-opening">Opening</span>}
          <span className="lib-col-res">Result</span>
          <span className="lib-num">Accuracy</span>
          <span className="lib-num" data-tip="A rough rating for how well each side played, worked out from accuracy">
            Game rating
          </span>
          {full ? null : <span className="lib-num">Moves</span>}
          <span className="lib-num">Played</span>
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
                view={view}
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
