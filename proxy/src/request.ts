import { ASK_SYSTEM, ENGINE_TOOL, ENGINE_TOOL_NAME, MAX_TOOL_CALLS } from '../../src/shared/askPrompt'
import type { AskWireError, AskWireRequest, ToolCall, WireMessage } from '../../src/shared/askPrompt'
import { MAX_QUESTION_CHARS, OFF_TOPIC_REPLY, isChessQuestion } from '../../src/shared/askScope'

/**
 * Checks what the app sends and builds the request to the model. The app only sends
 * the conversation. The model, system prompt, tool, token limit and reasoning effort
 * are set here, so a modified app can't change them.
 */

export const MAX_BODY_BYTES = 32 * 1024
const MAX_USER_TURNS = 10
const MAX_MESSAGES = 40
const MAX_CONTEXT_CHARS = 8000
const MAX_TOOL_RESULT_CHARS = 2000
const MAX_ASSISTANT_CHARS = 6000

export type Parsed =
  | { ok: true; req: AskWireRequest; question: string | null; toolCallsThisQuestion: number }
  | { ok: false; status: number; error: AskWireError }

function bad(message: string): Parsed {
  return { ok: false, status: 400, error: { error: 'bad_request', message } }
}

function isString(v: unknown): v is string {
  return typeof v === 'string'
}

function cleanToolCalls(v: unknown): ToolCall[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_TOOL_CALLS) return null
  const out: ToolCall[] = []
  for (const c of v) {
    const fn = (c as { function?: { name?: unknown; arguments?: unknown } })?.function
    const id = (c as { id?: unknown })?.id
    if (!isString(id) || id.length > 100 || fn?.name !== ENGINE_TOOL_NAME || !isString(fn.arguments) || fn.arguments.length > 1000) return null
    out.push({ id, type: 'function', function: { name: ENGINE_TOOL_NAME, arguments: fn.arguments } })
  }
  return out
}

/** The user's own words in a user message. The first one also carries the move context. */
export function questionText(content: string): string {
  const i = content.lastIndexOf('\n\nQuestion: ')
  return i === -1 ? content : content.slice(i + '\n\nQuestion: '.length)
}

export function parseAskRequest(raw: string): Parsed {
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return bad('That conversation is too long. Clear it and ask again.')
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return bad('The request was not JSON.')
  }
  const msgs = (body as { messages?: unknown })?.messages
  if (!Array.isArray(msgs) || msgs.length === 0 || msgs.length > MAX_MESSAGES) return bad('The request has no messages, or too many.')

  const messages: WireMessage[] = []
  const pendingIds = new Set<string>()
  let userTurns = 0
  let toolCallsThisQuestion = 0
  for (const [i, m] of msgs.entries()) {
    const role = (m as { role?: unknown })?.role
    const content = (m as { content?: unknown })?.content
    if (role === 'user') {
      if (!isString(content) || !content.trim()) return bad('Empty question.')
      if (content.length > (i === 0 ? MAX_CONTEXT_CHARS : MAX_QUESTION_CHARS)) return bad('That message is too long.')
      if (pendingIds.size) return bad('An engine call has no result.')
      userTurns++
      toolCallsThisQuestion = 0
      messages.push({ role: 'user', content })
    } else if (role === 'assistant') {
      if (i === 0) return bad('The conversation must start with a question.')
      if (content !== null && content !== undefined && (!isString(content) || content.length > MAX_ASSISTANT_CHARS)) return bad('An answer in the history is too long.')
      const raw = (m as { tool_calls?: unknown }).tool_calls
      const calls = raw === undefined ? null : cleanToolCalls(raw)
      if (raw !== undefined && !calls) return bad('Only the engine tool can be called.')
      if (calls) {
        toolCallsThisQuestion += calls.length
        for (const c of calls) pendingIds.add(c.id)
        messages.push({ role: 'assistant', content: isString(content) ? content : null, tool_calls: calls })
      } else {
        messages.push({ role: 'assistant', content: isString(content) ? content : '' })
      }
    } else if (role === 'tool') {
      const id = (m as { tool_call_id?: unknown }).tool_call_id
      if (!isString(id) || !pendingIds.has(id)) return bad('An engine result does not match a call.')
      if (!isString(content) || content.length > MAX_TOOL_RESULT_CHARS) return bad('An engine result is too long.')
      pendingIds.delete(id)
      messages.push({ role: 'tool', tool_call_id: id, content })
    } else {
      return bad('Unknown message role.')
    }
  }
  if (userTurns > MAX_USER_TURNS) return bad('This conversation is long. Clear it to ask more.')
  if (toolCallsThisQuestion > MAX_TOOL_CALLS) return bad('Too many engine checks for one question.')
  const last = messages.at(-1)!
  if (last.role === 'assistant') return bad('The conversation must end with a question or an engine result.')
  if (pendingIds.size) return bad('An engine call has no result.')

  let question: string | null = null
  if (last.role === 'user') {
    question = questionText(last.content).trim()
    if (question.length > MAX_QUESTION_CHARS) return bad(`Keep the question under ${MAX_QUESTION_CHARS} characters.`)
    if (!isChessQuestion(question)) return { ok: false, status: 400, error: { error: 'off_topic', message: OFF_TOPIC_REPLY } }
  }
  const effort = (body as { effort?: unknown }).effort === 'medium' ? 'medium' : 'low'
  return { ok: true, req: { messages, effort }, question, toolCallsThisQuestion }
}

export interface ModelConfig {
  model: string
  maxTokens: number
  /** Sent as reasoning_effort when set. Leave empty for models without it. */
  reasoning: boolean
}

/** The OpenAI-style chat completions body sent to the model host. */
export function upstreamBody(p: Extract<Parsed, { ok: true }>, cfg: ModelConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {
    model: cfg.model,
    messages: [{ role: 'system', content: ASK_SYSTEM }, ...p.req.messages],
    tools: [ENGINE_TOOL],
    // after the last allowed engine check the model has to answer
    tool_choice: p.toolCallsThisQuestion >= MAX_TOOL_CALLS ? 'none' : 'auto',
    max_tokens: cfg.maxTokens,
    stream: true,
    stream_options: { include_usage: true }
  }
  // gpt-oss at low effort skips engine checks and guesses lines, so Fast runs at medium and Thorough at high
  if (cfg.reasoning) out['reasoning_effort'] = p.req.effort === 'medium' ? 'high' : 'medium'
  return out
}
