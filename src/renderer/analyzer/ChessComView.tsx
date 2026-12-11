import { useCallback, useEffect, useRef, useState } from 'react'
import { useSettings } from '../ui/useLive'
import { RatingChart } from './RatingChart'
import { TIME_CLASS_LABEL, validUsername as validChessCom, type TimeClass } from '@shared/chesscom'
import { SPEED_LABEL, validUsername as validLichess, type LichessSpeed } from '@shared/lichess'
import type { AccountGame, AccountHistory, AccountOverview } from '@shared/account'

/** What differs between the chess.com and Lichess screens. */
interface Platform<T extends string> {
  /** The site's name in running text. */
  site: string
  setting: 'chesscomUsername' | 'lichessUsername'
  usernameRule: string
  validUsername: (name: string) => boolean
  timeLabel: Record<T, string>
  overview: (username: string) => Promise<AccountOverview<T>>
  history: (username: string, months: number) => Promise<AccountHistory<T>>
  importGames: (username: string, ids: string[]) => Promise<number[]>
}

const CHESSCOM: Platform<TimeClass> = {
  site: 'chess.com',
  setting: 'chesscomUsername',
  usernameRule: 'Usernames are 3 to 25 letters, digits, - or _.',
  validUsername: validChessCom,
  timeLabel: TIME_CLASS_LABEL,
  overview: (u) => window.api.invoke('chesscom:overview', u),
  history: (u, months) => window.api.invoke('chesscom:history', u, months),
  importGames: (u, ids) => window.api.invoke('chesscom:import', u, ids)
}

const LICHESS: Platform<LichessSpeed> = {
  site: 'Lichess',
  setting: 'lichessUsername',
  usernameRule: 'Usernames are 2 to 30 letters, digits, - or _.',
  validUsername: validLichess,
  timeLabel: SPEED_LABEL,
  overview: (u) => window.api.invoke('lichess:overview', u),
  history: (u, months) => window.api.invoke('lichess:history', u, months),
  importGames: (u, ids) => window.api.invoke('lichess:import', u, ids)
}

const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const fmtMonth = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
const OUTCOME = { win: 'Won', loss: 'Lost', draw: 'Draw' } as const
const PAGE_SIZE = 20
const MONTH_CHOICES = [3, 6, 12]
/** Months added by "Load older months". Past months are cached, so only the new ones are fetched. */
const MONTH_STEP = 3

/** Connects a username on a site; used on that site's screen and in Settings. */
function ConnectAccount<T extends string>({
  platform,
  onConnected,
  initial = ''
}: {
  platform: Platform<T>
  onConnected?: (name: string) => void
  initial?: string
}) {
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connect = async () => {
    const u = name.trim()
    if (!platform.validUsername(u)) return setError(platform.usernameRule)
    setBusy(true)
    setError('')
    try {
      const o = await platform.overview(u)
      await window.api.invoke('settings:set', { [platform.setting]: o.username || u })
      onConnected?.(o.username || u)
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="cc-connect">
      <form
        className="cc-connect-row"
        onSubmit={(e) => {
          e.preventDefault()
          void connect()
        }}
      >
        <input className="st-input" placeholder={`${platform.site} username`} value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
        <button className="btn primary" disabled={busy || !name.trim()} type="submit">
          {busy ? 'Checking' : 'Connect'}
        </button>
      </form>
      {error ? <p className="error">{error}</p> : null}
    </div>
  )
}

export function ConnectChessCom(props: { onConnected?: (name: string) => void; initial?: string }) {
  return <ConnectAccount platform={CHESSCOM} {...props} />
}

export function ConnectLichess(props: { onConnected?: (name: string) => void; initial?: string }) {
  return <ConnectAccount platform={LICHESS} {...props} />
}

/** Electron wraps errors from main as "Error invoking remote method 'x': Error: message". */
function cleanError(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

interface ViewProps {
  onOpenGame: (id: number) => void
  onOpenSettings: () => void
}

/** The linked chess.com account: ratings, rating history and recent games, with import. */
export function ChessComView(props: ViewProps) {
  return <AccountView platform={CHESSCOM} {...props} />
}

/** The linked Lichess account, the same way. */
export function LichessView(props: ViewProps) {
  return <AccountView platform={LICHESS} {...props} />
}

function AccountView<T extends string>({ platform, onOpenGame, onOpenSettings }: ViewProps & { platform: Platform<T> }) {
  const settings = useSettings()
  const username = settings?.[platform.setting] ?? ''
  const label = platform.timeLabel
  const [months, setMonths] = useState(6)
  const [overview, setOverview] = useState<AccountOverview<T> | null>(null)
  const [history, setHistory] = useState<AccountHistory<T> | null>(null)
  /** The time class whose rating history the chart shows. */
  const [tc, setTc] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [importing, setImporting] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(0)
  /** Number of games listed before "Load older months", to jump to the first older one. */
  const olderFrom = useRef<number | null>(null)

  const load = useCallback(async () => {
    if (!username) return
    setLoading(true)
    setError('')
    try {
      const o = await platform.overview(username)
      setOverview(o)
      const h = await platform.history(username, months)
      setHistory(h)
      if (olderFrom.current !== null) {
        const from = olderFrom.current
        olderFrom.current = null
        setPage(Math.floor(from / PAGE_SIZE))
      }
      setTc((cur) => {
        if (cur && o.ratings.some((r) => r.timeClass === cur)) return cur
        // the time class played most in this period
        const counts = new Map<T, number>()
        for (const g of h.games) counts.set(g.timeClass, (counts.get(g.timeClass) ?? 0) + 1)
        return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? o.ratings[0]?.timeClass ?? null
      })
    } catch (e) {
      olderFrom.current = null
      setError(cleanError(e))
    } finally {
      setLoading(false)
    }
  }, [platform, username, months])

  useEffect(() => void load(), [load])
  useEffect(() => setPage(0), [username])

  const importGames = async (list: AccountGame<T>[], open: boolean) => {
    const todo = list.filter((g) => g.gameId === null)
    if (!todo.length) {
      if (open && list[0]?.gameId !== null) onOpenGame(list[0].gameId as number)
      return
    }
    setImporting((s) => new Set([...s, ...todo.map((g) => g.id)]))
    try {
      const ids = await platform.importGames(username, todo.map((g) => g.id))
      const byId = new Map(todo.map((g, i) => [g.id, ids[i]]))
      setHistory((h) => (h ? { ...h, games: h.games.map((g) => (byId.has(g.id) ? { ...g, gameId: byId.get(g.id)! } : g)) } : h))
      if (open && ids[0] !== undefined) onOpenGame(ids[0])
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setImporting((s) => new Set([...s].filter((id) => !todo.some((g) => g.id === id))))
    }
  }

  if (!settings) return null

  if (!username) {
    return (
      <div className="cc">
        <div className="cc-empty drag">
          <h2>Connect your {platform.site} account</h2>
          <p className="muted">
            See your rating over time and review your games. No login needed.
          </p>
          <div className="no-drag">
            <ConnectAccount platform={platform} />
          </div>
        </div>
      </div>
    )
  }

  const series = tc && history ? history.series[tc] : []
  const shown = history?.games ?? []
  const periodStart = history?.since ? fmtMonth(history.since) : null
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const pageGames = shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)
  const loadOlder = () => {
    olderFrom.current = shown.length
    setMonths((m) => m + MONTH_STEP)
  }

  return (
    <div className="cc">
      <header className="cc-head drag">
        {overview?.avatar ? <img className="cc-avatar" src={overview.avatar} alt="" /> : <span className="cc-avatar blank" />}
        <div className="cc-who">
          <div className="cc-name">{overview?.username || username}</div>
          <div className="muted small">
            {[overview?.name, overview?.joined ? `Joined ${fmtMonth(overview.joined)}` : null].filter(Boolean).join(', ')}
          </div>
        </div>
        <span className="cc-spacer" />
        <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
          {[...new Set([...MONTH_CHOICES, months])]
            .sort((a, b) => a - b)
            .map((m) => (
              <option key={m} value={m}>
                Last {m} months
              </option>
            ))}
        </select>
        <button className="btn" onClick={() => void load()} disabled={loading}>
          {loading ? 'Loading' : 'Refresh'}
        </button>
        {overview?.url ? (
          <button className="btn-ghost" onClick={() => void window.api.invoke('window:openUrl', overview.url)}>
            Profile
          </button>
        ) : null}
        <button className="btn-ghost" onClick={onOpenSettings}>
          Change
        </button>
      </header>

      <div className="cc-body">
        {error ? <p className="error">{error}</p> : null}

        {overview ? (
          <div className="cc-cards">
            {overview.ratings.map((r) => {
              const s = history?.series[r.timeClass] ?? []
              const delta = s.length > 1 ? s[s.length - 1].rating - s[0].rating : null
              return (
                <button key={r.timeClass} className={`cc-card ${tc === r.timeClass ? 'on' : ''}`} onClick={() => setTc(r.timeClass)}>
                  <span className="cc-card-label">{label[r.timeClass]}</span>
                  <span className="cc-card-rating" title={r.provisional ? 'Provisional rating' : undefined}>
                    {r.rating}
                    {r.provisional ? '?' : ''}
                  </span>
                  <span className="cc-card-sub">
                    {delta === null ? (
                      'No rated games in this period'
                    ) : (
                      <span className={delta > 0 ? 'up' : delta < 0 ? 'down' : ''}>
                        {delta > 0 ? '▲' : delta < 0 ? '▼' : ''} {delta > 0 ? '+' : ''}
                        {delta} since {periodStart}
                      </span>
                    )}
                  </span>
                  <span className="cc-card-sub">
                    {r.record
                      ? `Best ${r.best ?? '-'}, ${r.record.win}W ${r.record.loss}L ${r.record.draw}D`
                      : `${(r.games ?? 0).toLocaleString()} rated ${r.games === 1 ? 'game' : 'games'}`}
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}

        {tc && history ? (
          <section className="cc-section">
            <h3>
              {label[tc]} rating{periodStart ? ` since ${periodStart}` : ''}
            </h3>
            <RatingChart points={series} label={label[tc]} />
          </section>
        ) : null}

        {history ? (
          <section className="cc-section">
            <div className="cc-section-head">
              <h3>Games</h3>
              <span className="cc-spacer" />
              <button className="btn" disabled={!shown.some((g) => g.gameId === null)} onClick={() => void importGames(shown.slice(0, 10), false)}>
                Analyze last 10
              </button>
            </div>
            {shown.length === 0 ? (
              <p className="muted">No games in this period.</p>
            ) : (
              <table className="cc-games">
                <tbody>
                  {pageGames.map((g) => (
                    <tr key={g.id}>
                      <td className="muted">{fmtDate(g.endTime)}</td>
                      <td className="muted">{label[g.timeClass]}</td>
                      <td>
                        <span className={`cc-side ${g.color === 'w' ? 'white' : 'black'}`} title={g.color === 'w' ? 'You played White' : 'You played Black'} />
                        {g.opponent.username} <span className="muted">({g.opponent.rating})</span>
                      </td>
                      <td>
                        <span className={`cc-outcome ${g.outcome}`}>{OUTCOME[g.outcome]}</span>
                        {g.how ? <span className="muted"> by {g.how}</span> : null}
                      </td>
                      <td className="cc-num">{g.rating}</td>
                      <td className="cc-action">
                        {g.gameId !== null ? (
                          <button className="btn-ghost" onClick={() => onOpenGame(g.gameId as number)}>
                            Open
                          </button>
                        ) : (
                          <button className="btn" disabled={importing.has(g.id)} onClick={() => void importGames([g], true)}>
                            {importing.has(g.id) ? 'Adding' : 'Analyze'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {shown.length > PAGE_SIZE || history.hasOlder ? (
              <div className="cc-pager">
                <span className="muted small">
                  {shown.length
                    ? `${current * PAGE_SIZE + 1} to ${current * PAGE_SIZE + pageGames.length} of ${shown.length}`
                    : null}
                </span>
                <span className="cc-spacer" />
                {history.hasOlder && current === pages - 1 ? (
                  <button className="btn-ghost" disabled={loading} onClick={loadOlder}>
                    {loading ? 'Loading' : 'Load older months'}
                  </button>
                ) : null}
                {pages > 1 ? (
                  <div className="cc-pages">
                    <button className="btn" disabled={current === 0} onClick={() => setPage(current - 1)} aria-label="Newer games">
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M9.8 3.2 5 8l4.8 4.8-1.1 1.1L2.8 8l5.9-5.9z" />
                      </svg>
                      Newer
                    </button>
                    <span className="cc-page-num">
                      Page {current + 1} of {pages}
                    </span>
                    <button className="btn" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} aria-label="Older games">
                      Older
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M6.2 3.2 11 8l-4.8 4.8 1.1 1.1L13.2 8 7.3 2.1z" />
                      </svg>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : loading ? (
          <p className="muted">Loading games from {platform.site}</p>
        ) : null}
      </div>
    </div>
  )
}
