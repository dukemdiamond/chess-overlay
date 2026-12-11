import { useEffect, useRef, useState } from 'react'
import { whyQuestion } from '@shared/ask'
import { formatScore } from '@shared/winprob'
import type { ChatMessage, GradedMove } from '@shared/types'

/** Questions and answers about one move, with a Why button and an input. */
export function AskBox({
  gameId,
  move,
  autoAsk = null,
  onAutoAsked,
  askKeys
}: {
  gameId: number | null
  move: GradedMove
  /** Panel only: ask "Why?" as soon as possible (the ⌘↵ shortcut). */
  /** Set to ask right away: the question, or none for the default "why". */
  autoAsk?: { question?: string } | null
  onAutoAsked?: () => void
  askKeys?: string[]
}) {
  const ply = move.ply
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [streaming, setStreaming] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [input, setInput] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const mine = (k: { gameId: number | null; ply: number }) => k.gameId === gameId && k.ply === ply

  useEffect(() => {
    setMessages([])
    setStreaming('')
    setStatus('')
    setError('')
    setBusy(false)
    let alive = true
    // merge: a question may already have been sent while the history was loading
    void window.api.invoke('ask:history', { gameId, ply }).then((h) => alive && setMessages((m) => [...h, ...m]))
    const offs = [
      window.api.on('ask:chunk', (e) => {
        if (!mine(e)) return
        setStatus('')
        setStreaming((s) => s + e.text)
      }),
      window.api.on('ask:status', (e) => mine(e) && setStatus(e.status)),
      window.api.on('ask:done', (e) => {
        if (!mine(e)) return
        setMessages((m) => [...m, e.message])
        setStreaming('')
        setStatus('')
        setBusy(false)
      }),
      window.api.on('ask:error', (e) => {
        if (!mine(e)) return
        setError(e.error)
        setStreaming('')
        setStatus('')
        setBusy(false)
      }),
      window.api.on('ask:cleared', (e) => {
        if (!mine(e)) return
        setMessages([])
        setStreaming('')
        setBusy(false)
      })
    ]
    return () => {
      alive = false
      offs.forEach((off) => off())
    }
  }, [gameId, ply])

  const send = (question: string) => {
    const q = question.trim()
    if (!q || busy) return
    setError('')
    setBusy(true)
    setMessages((m) => [...m, { role: 'user', text: q, at: Date.now() }])
    setInput('')
    void window.api.invoke('ask:send', { gameId, ply, question: q })
  }

  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    if (!autoAsk) return
    onAutoAsked?.()
    if (!busy) sendRef.current(autoAsk.question ?? whyQuestion(move))
  }, [autoAsk, busy, move, onAutoAsked])

  // braces matter: scrollIntoView returns a promise in current Chromium, and React would call it as a cleanup
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [messages.length, streaming])

  return (
    <div className="ask">
      {messages.length || streaming || busy || error ? (
        <div className="ask-log">
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="ask-q">
                {m.text}
              </div>
            ) : (
              <div key={i} className="ask-a">
                <p>{m.text}</p>
                {m.evidence?.length ? (
                  <details className="ask-evidence">
                    <summary>Lines checked</summary>
                    {m.evidence.map((l, j) => (
                      <div key={j}>
                        {l.san.slice(0, 8).join(' ')} <span className="dim">({formatScore(l.score)})</span>
                      </div>
                    ))}
                  </details>
                ) : null}
              </div>
            )
          )}
          {streaming ? (
            <div className="ask-a">
              <p>{streaming}</p>
            </div>
          ) : null}
          {busy && !streaming ? <div className="ask-status">{status || 'Thinking'}</div> : null}
          {error ? <div className="ask-error">{error}</div> : null}
          <div ref={end} />
        </div>
      ) : null}

      <form
        className="ask-input"
        onSubmit={(e) => {
          e.preventDefault()
          send(input)
        }}
      >
        <button
          type="button"
          className="ask-why"
          disabled={busy}
          onClick={() => send(whyQuestion(move))}
          data-tip={askKeys?.length ? `Ask why (${askKeys.join('')})` : 'Ask why'}
        >
          Why
        </button>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about this move" disabled={busy} />
        <button type="submit" className="ask-send" disabled={busy || !input.trim()} data-tip="Send">
          <svg width="14" height="14" viewBox="0 0 14 14">
            <path d="M7 12V2M7 2L2.5 6.5M7 2l4.5 4.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>
    </div>
  )
}
