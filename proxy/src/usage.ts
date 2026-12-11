/** Token counts from the last `usage` object in an OpenAI-style SSE stream. */
export interface Usage {
  prompt_tokens: number
  completion_tokens: number
}

/**
 * Passes the stream through unchanged and reads the usage the host sends at the end
 * (requested with stream_options.include_usage). `usage` resolves when the stream
 * finishes, or with null if it never reported one.
 */
export function usageTap(): { stream: TransformStream<Uint8Array, Uint8Array>; usage: Promise<Usage | null> } {
  const decoder = new TextDecoder()
  let buf = ''
  let found: Usage | null = null
  let resolve!: (u: Usage | null) => void
  const usage = new Promise<Usage | null>((r) => (resolve = r))
  const scan = (line: string): void => {
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data.includes('"usage"')) return
    try {
      const u = (JSON.parse(data) as { usage?: Partial<Usage> | null }).usage
      if (u && typeof u.prompt_tokens === 'number' && typeof u.completion_tokens === 'number') {
        found = { prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens }
      }
    } catch {
      // not JSON; ignore
    }
  }
  const stream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      ctl.enqueue(chunk)
      buf += decoder.decode(chunk, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) !== -1) {
        scan(buf.slice(0, nl))
        buf = buf.slice(nl + 1)
      }
    },
    flush() {
      scan(buf)
      resolve(found)
    }
  })
  return { stream, usage }
}
