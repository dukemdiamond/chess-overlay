import { useEffect, useState } from 'react'

export function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (ids: number[]) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const ids = await window.api.invoke('games:importPgn', text)
      onImported(ids)
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Import PGN</h2>
        <p className="muted small">Paste one or more games.</p>
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'[Event "Casual game"]\n\n1. e4 e5 2. Nf3 Nc6 ...'}
          spellCheck={false}
        />
        {error ? <p className="error">{error}</p> : null}
        <div className="modal-actions">
          <label className="btn">
            Open file
            <input
              type="file"
              accept=".pgn,text/plain"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) setText(await f.text())
              }}
            />
          </label>
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!text.trim() || busy} onClick={() => void submit()}>
            {busy ? 'Importing' : 'Import'}
          </button>
        </div>
      </div>
    </div>
  )
}
