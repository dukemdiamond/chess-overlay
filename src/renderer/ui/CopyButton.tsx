import { useState } from 'react'

/** Copies text through the main process, which works even when this window isn't focused. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      className="copy-btn"
      data-tip={done ? 'Copied' : label}
      onClick={() => {
        void window.api.invoke('app:copy', text)
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4">
        <rect x="4.5" y="4.5" width="7.5" height="7.5" rx="1.5" />
        <path d="M9.5 2.5V2A1 1 0 0 0 8.5 1h-6A1 1 0 0 0 1.5 2v6.5a1 1 0 0 0 1 1h.5" />
      </svg>
      <span>{done ? 'Copied' : 'Copy'}</span>
    </button>
  )
}
