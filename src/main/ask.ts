import { z } from 'zod'
import { Chess } from 'chess.js'
import { moveContext } from '../shared/ask'
import { ENGINE_TOOL_NAME, MAX_TOOL_CALLS, type WireMessage } from '../shared/askPrompt'
import { MAX_QUESTION_CHARS, OFF_TOPIC_REPLY, isChessQuestion } from '../shared/askScope'
import { formatLine, uciLineToSan } from '../shared/board'
import { formatScore } from '../shared/winprob'
import { AiError, register, streamChat } from './ai'
import type { AskKey, AskRequest } from '../shared/ipc'
import type { ChatMessage, SanLine } from '../shared/types'
import type { Repo } from './db/repo'
import type { EngineManager } from './engine/manager'

export interface AskDeps {
  repo: Repo
  engine: EngineManager
  /** Rooky's Ask server and this install's token for it. */
  ai: {
    url: () => string
    token: () => string | null
    setToken: (token: string | null) => void
  }
  effort: () => 'low' | 'medium'
  emit: {
    chunk: (key: AskKey, text: string) => void
    status: (key: AskKey, status: string) => void
    done: (key: AskKey, message: ChatMessage) => void
    error: (key: AskKey, error: string) => void
  }
}

const EngineArgs = z.object({
  fen: z.string(),
  moves: z.array(z.string()).max(20).optional(),
  depth: z.number().int().min(8).max(22).optional()
})

/** Applies moves (SAN or UCI) to a FEN. Throws with a readable message on a bad move. */
export function playMoves(fen: string, moves: string[]): string {
  const chess = new Chess(fen)
  for (const mv of moves) {
    const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(mv)
    try {
      chess.move(uci ? { from: mv.slice(0, 2), to: mv.slice(2, 4), promotion: mv[4] } : mv)
    } catch {
      throw new Error(`${mv} is not legal in ${chess.fen()}`)
    }
  }
  return chess.fen()
}

function errorText(e: unknown): string {
  if (e instanceof AiError) return e.message
  return (e as Error)?.message ?? String(e)
}

/** Answers questions about a move with an open-weight model on Rooky's server, using Stockfish as a tool. */
export class AskService {
  private inflight = new Map<string, AbortController>()

  constructor(private deps: AskDeps) {}

  history(key: AskKey): ChatMessage[] {
    return key.gameId === null ? [] : this.deps.repo.getChat(key.gameId, key.ply)
  }

  clear(key: AskKey): void {
    this.inflight.get(id(key))?.abort()
    this.inflight.delete(id(key))
    if (key.gameId !== null) this.deps.repo.clearChat(key.gameId, key.ply)
  }

  async send(req: AskRequest): Promise<void> {
    const key: AskKey = { gameId: req.gameId, ply: req.ply }
    const { repo, emit } = this.deps
    if (this.inflight.has(id(key))) return
    const game = req.gameId === null ? null : repo.getGame(req.gameId)
    if (!game || !game.moves[req.ply]) {
      emit.error(key, 'That move is not graded yet.')
      return
    }
    const past = this.history(key)
    const question: ChatMessage = { role: 'user', text: req.question.trim(), at: Date.now() }
    if (!question.text) return
    if (question.text.length > MAX_QUESTION_CHARS) {
      emit.error(key, `Keep the question under ${MAX_QUESTION_CHARS} characters.`)
      return
    }
    if (!isChessQuestion(question.text)) {
      // Answered locally, with no request. Not saved, so it never reaches the model as history.
      emit.done(key, { role: 'assistant', text: OFF_TOPIC_REPLY, at: Date.now() })
      return
    }

    const context = moveContext(game.moves, req.ply, game.playerColor)
    const turns = [...past, question]
    const messages: WireMessage[] = turns.map((m, i) =>
      m.role === 'user' ? { role: 'user', content: i === 0 ? `${context}\n\nQuestion: ${m.text}` : m.text } : { role: 'assistant', content: m.text }
    )

    const controller = new AbortController()
    this.inflight.set(id(key), controller)
    const evidence: SanLine[] = []
    let text = ''
    try {
      for (let round = 0; round <= MAX_TOOL_CALLS; round++) {
        let started = false
        const r = await this.chat({ messages, effort: this.deps.effort() }, controller.signal, {
          text: (t) => {
            if (!started && text) {
              // text after an engine check starts a new paragraph
              text += '\n\n'
              emit.chunk(key, '\n\n')
            }
            started = true
            text += t
            emit.chunk(key, t)
          },
          toolStart: () => emit.status(key, 'Checking a line with Stockfish')
        })
        if (r.finish === 'content_filter' && !text) text = 'No answer for this one.'
        if (!r.toolCalls.length) break
        messages.push({ role: 'assistant', content: r.text || null, tool_calls: r.toolCalls })
        for (const call of r.toolCalls) {
          const result = call.function.name === ENGINE_TOOL_NAME ? await this.runEngine(key, call.function.arguments, evidence) : `Error: unknown tool ${call.function.name}`
          messages.push({ role: 'tool', tool_call_id: call.id, content: result.slice(0, 2000) })
        }
      }
      if (!text.trim()) text = 'No answer for this one.'
      const answer: ChatMessage = { role: 'assistant', text: text.trim(), evidence: evidence.slice(0, 4), at: Date.now() }
      if (req.gameId !== null && repo.getGame(req.gameId)) repo.saveChat(req.gameId, req.ply, [...turns, answer])
      emit.done(key, answer)
    } catch (e) {
      if (controller.signal.aborted) return
      emit.error(key, errorText(e))
    } finally {
      this.inflight.delete(id(key))
    }
  }

  /** One request to the server. Registers on first use, and once more if the token is refused. */
  private async chat(body: Parameters<typeof streamChat>[2], signal: AbortSignal, on: Parameters<typeof streamChat>[4]) {
    const { ai } = this.deps
    const base = ai.url()
    for (let attempt = 0; ; attempt++) {
      let token = ai.token()
      if (!token) {
        token = await register(base, signal)
        ai.setToken(token)
      }
      try {
        return await streamChat(base, token, body, signal, on)
      } catch (e) {
        if (e instanceof AiError && e.code === 'auth' && attempt === 0) {
          ai.setToken(null)
          continue
        }
        throw e
      }
    }
  }

  private async runEngine(key: AskKey, rawArgs: string, evidence: SanLine[]): Promise<string> {
    let args: z.infer<typeof EngineArgs>
    try {
      args = EngineArgs.parse(JSON.parse(rawArgs))
    } catch {
      return 'Error: the arguments must be JSON with a FEN, optional moves (at most 20) and optional depth 8 to 22.'
    }
    let target: string
    try {
      target = playMoves(args.fen, args.moves ?? [])
    } catch (e) {
      return `Error: ${(e as Error).message}`
    }
    const chess = new Chess(target)
    if (chess.isCheckmate()) return 'The position is checkmate.'
    if (chess.isStalemate()) return 'The position is stalemate.'
    this.deps.emit.status(key, 'Checking a line with Stockfish')
    const a = await this.deps.engine.analyse(target, { depth: args.depth ?? 16, multipv: 3, priority: 'interactive' })
    const lines = a.lines.map((l) => {
      const san = uciLineToSan(target, l.pv)
      return { san, uci: l.pv.slice(0, san.length), score: l.score }
    })
    if (lines[0]) evidence.push(lines[0])
    return [`Position: ${target}`, `Depth ${a.depth}.`, ...lines.map((l, i) => `${i + 1}. ${formatLine(target, l.san, 10)} (${formatScore(l.score)})`)].join('\n')
  }
}

function id(key: AskKey): string {
  return `${key.gameId}:${key.ply}`
}
