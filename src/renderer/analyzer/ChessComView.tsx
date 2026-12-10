import { useCallback, useEffect, useState } from 'react'
import { useSettings } from '../ui/useLive'
import { RatingChart } from './RatingChart'
import {
  TIME_CLASS_LABEL,
  validUsername,
  type ChessComGame,
  type ChessComHistory,
  type ChessComOverview,
  type TimeClass
} from '@shared/chesscom'

const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const fmtMonth = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
const OUTCOME = { win: 'Won', loss: 'Lost', draw: 'Draw' } as const

/** Connects a chess.com username; used here and in Settings. */
export function ConnectChessCom({ onConnected, initial = '' }: { onConnected?: (name: string) => void; initial?: string }) {
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connect = async () => {
    const u = name.trim()
    if (!validUsername(u)) return setError('Usernames are 3 to 25 letters, digits, - or _.')
    setBusy(true)
    setError('')
    try {
      const o = await window.api.invoke('chesscom:overview', u)
      await window.api.invoke('settings:set', { chesscomUsername: o.username || u })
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
        <input className="st-input" placeholder="chess.com username" value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
        <button className="btn primary" disabled={busy || !name.trim()} type="submit">
          {busy ? 'Checking' : 'Connect'}
        </button>
      </form>
      {error ? <p className="error">{error}</p> : null}
    </div>
  )
}

/** Electron wraps errors from main as "Error invoking remote method 'x': Error: message". */
function cleanError(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** The linked chess.com account: ratings, rating history and recent games, with import. */
export function ChessComView({ onOpenGame, onOpenSettings }: { onOpenGame: (id: number) => void; onOpenSettings: () => void }) {
  const settings = useSettings()
  const username = settings?.chesscomUsername ?? ''
  const [months, setMonths] = useState(6)
  const [overview, setOverview] = useState<ChessComOverview | null>(null)
  const [history, setHistory] = useState<ChessComHistory | null>(null)
  const [tc, setTc] = useState<TimeClass | null>(null)
  const [onlyTc, setOnlyTc] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [importing, setImporting] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    if (!username) return
    setLoading(true)
    setError('')
    try {
      const o = await window.api.invoke('chesscom:overview', username)
      setOverview(o)
      const h = await window.api.invoke('chesscom:history', username, months)
      setHistory(h)
      setTc((cur) => {
        if (cur && o.ratings.some((r) => r.timeClass === cur)) return cur
        // the time class played most in this period
        const counts = new Map<TimeClass, number>()
        for (const g of h.games) counts.set(g.timeClass, (counts.get(g.timeClass) ?? 0) + 1)
        return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? o.ratings[0]?.timeClass ?? null
      })
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setLoading(false)
    }
  }, [username, months])

  useEffect(() => void load(), [load])

  const importGames = async (list: ChessComGame[], open: boolean) => {
    const todo = list.filter((g) => g.gameId === null)
    if (!todo.length) {
      if (open && list[0]?.gameId !== null) onOpenGame(list[0].gameId as number)
      return
    }
    setImporting((s) => new Set([...s, ...todo.map((g) => g.id)]))
    try {
      const ids = await window.api.invoke('chesscom:import', username, todo.map((g) => g.id))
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
          <h2>Connect your chess.com account</h2>
          <p className="muted">
            See your ratings over time and your recent games, and send any game to the Analyzer for a full review. Only your public profile and games are read.
          </p>
          <div className="no-drag">
            <ConnectChessCom />
          </div>
        </div>
      </div>
    )
  }

  const series = tc && history ? history.series[tc] : []
  const shown = (history?.games ?? []).filter((g) => !onlyTc || !tc || g.timeClass === tc)
  const periodStart = history?.since ? fmtMonth(history.since) : null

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
          <option value={3}>Last 3 months</option>
          <option value={6}>Last 6 months</option>
          <option value={12}>Last 12 months</option>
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
                  <span className="cc-card-label">{TIME_CLASS_LABEL[r.timeClass]}</span>
                  <span className="cc-card-rating">{r.rating}</span>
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
                    Best {r.best ?? '-'}, {r.record.win}W {r.record.loss}L {r.record.draw}D
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}

        {tc && history ? (
          <section className="cc-section">
            <h3>
              {TIME_CLASS_LABEL[tc]} rating{periodStart ? ` since ${periodStart}` : ''}
            </h3>
            <RatingChart points={series} label={TIME_CLASS_LABEL[tc]} />
          </section>
        ) : null}

        {history ? (
          <section className="cc-section">
            <div className="cc-section-head">
              <h3>Recent games</h3>
              <span className="cc-spacer" />
              {tc ? (
                <label className="cc-check">
                  <input type="checkbox" checked={onlyTc} onChange={(e) => setOnlyTc(e.target.checked)} />
                  Only {TIME_CLASS_LABEL[tc].toLowerCase()}
                </label>
              ) : null}
              <button className="btn" disabled={!shown.some((g) => g.gameId === null)} onClick={() => void importGames(shown.slice(0, 10), false)}>
                Analyze last 10
              </button>
            </div>
            {shown.length === 0 ? (
              <p className="muted">No games in this period.</p>
            ) : (
              <table className="cc-games">
                <tbody>
                  {shown.slice(0, 100).map((g) => (
                    <tr key={g.id}>
                      <td className="muted">{fmtDate(g.endTime)}</td>
                      <td className="muted">{TIME_CLASS_LABEL[g.timeClass]}</td>
                      <td>
                        <span className={`cc-side ${g.color === 'w' ? 'white' : 'black'}`} title={g.color === 'w' ? 'You played White' : 'You played Black'} />
                        {g.opponent.username} <span className="muted">({g.opponent.rating})</span>
                      </td>
                      <td>
                        <span className={`cc-outcome ${g.outcome}`}>{OUTCOME[g.outcome]}</span>
                        <span className="muted"> by {g.how}</span>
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
          </section>
        ) : loading ? (
          <p className="muted">Loading games from chess.com</p>
        ) : null}
      </div>
    </div>
  )
}
