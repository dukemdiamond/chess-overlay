import type { AskWireError, AskWireRequest, ToolCall } from '../shared/askPrompt'

/**
 * Client for Rooky's Ask server (proxy/). The server runs an open-weight model and
 * owns the prompt and limits; the app sends the conversation and streams the answer.
 */

/** The deployed proxy. ROOKY_AI_URL overrides it (for `wrangler dev` or a staging Worker). */
export const DEFAULT_AI_URL = 'https://rooky-ai.rooky-ai.workers.dev'

export function aiUrl(): string {
  return (process.env['ROOKY_AI_URL'] ?? DEFAULT_AI_URL).replace(/\/$/, '')
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly code: AskWireError['error'] | 'network' | 'setup'
  ) {
    super(message)
  }
}

export interface ChatResult {
  text: string
  toolCalls: ToolCall[]
  finish: string | null
  /** Free questions left today, when the server says. */
  leftToday: number | null
}

async function errorFrom(res: Response): Promise<AiError> {
  try {
    const body = (await res.json()) as Partial<AskWireError>
    if (body.error && body.message) return new AiError(body.message, body.error)
  } catch {
    // not our JSON
  }
  return new AiError(`The Ask server returned an error (${res.status}).`, 'upstream')
}

async function post(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, method: 'POST' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new AiError('Could not reach the Ask server. Check your connection.', 'network')
  }
}

export async function register(base: string, signal?: AbortSignal): Promise<string> {
  if (!base) throw new AiError('Ask is not connected to a server yet.', 'setup')
  const res = await post(`${base}/v1/register`, { signal })
  if (!res.ok) throw await errorFrom(res)
  const { token } = (await res.json()) as { token?: string }
  if (!token) throw new AiError('The Ask server sent no token.', 'upstream')
  return token
}

/**
 * Sends one turn and streams the reply. Text arrives through onText; tool calls are
 * collected from their streamed fragments and returned at the end.
 */
export async function streamChat(
  base: string,
  token: string,
  body: AskWireRequest,
  signal: AbortSignal,
  on: { text: (t: string) => void; toolStart: () => void }
): Promise<ChatResult> {
  if (!base) throw new AiError('Ask is not connected to a server yet.', 'setup')
  const res = await post(`${base}/v1/chat`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal
  })
  if (!res.ok || !res.body) throw await errorFrom(res)
  const left = res.headers.get('x-rooky-left-today')
  const out: ChatResult = { text: '', toolCalls: [], finish: null, leftToday: left === null ? null : Number(left) }
  const calls: { id: string; name: string; args: string }[] = []

  const handle = (data: string): void => {
    if (data === '[DONE]') return
    let chunk: { choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[] }
    try {
      chunk = JSON.parse(data)
    } catch {
      return
    }
    const choice = chunk.choices?.[0]
    if (!choice) return
    const d = choice.delta
    if (d?.content) {
      out.text += d.content
      on.text(d.content)
    }
    for (const tc of d?.tool_calls ?? []) {
      const i = tc.index ?? calls.length
      if (!calls[i]) {
        calls[i] = { id: '', name: '', args: '' }
        on.toolStart()
      }
      const c = calls[i]!
      if (tc.id) c.id = tc.id
      if (tc.function?.name) c.name += tc.function.name
      if (tc.function?.arguments) c.args += tc.function.arguments
    }
    if (choice.finish_reason) out.finish = choice.finish_reason
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += value
    let nl: number
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line.startsWith('data:')) handle(line.slice(5).trim())
    }
  }
  if (buf.trim().startsWith('data:')) handle(buf.trim().slice(5).trim())

  out.toolCalls = calls
    .filter((c) => c && c.name)
    .map((c, i) => ({ id: c.id || `call_${i}`, type: 'function' as const, function: { name: c.name, arguments: c.args || '{}' } }))
  return out
}
