import Anthropic from '@anthropic-ai/sdk'
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { Chess } from 'chess.js'
import { ASK_MODEL, ASK_SYSTEM, moveContext } from '../shared/ask'
import { MAX_QUESTION_CHARS, OFF_TOPIC_REPLY, isChessQuestion } from '../shared/askScope'
import { formatLine, uciLineToSan } from '../shared/board'
import { formatScore } from '../shared/winprob'
import type { AskKey, AskRequest } from '../shared/ipc'
import type { ChatMessage, SanLine } from '../shared/types'
import type { Repo } from './db/repo'
import type { EngineManager } from './engine/manager'

export interface AskDeps {
  repo: Repo
  engine: EngineManager
  apiKey: () => string | null
  /**
   * Seam for a hosted proxy (not built yet). When this returns a value, requests go to
   * that base URL with the install token instead of to Anthropic with the user's key.
   * The proxy speaks the Messages API and sets the model, system prompt and limits itself.
   */
  proxy?: () => { baseURL: string; token: string } | null
  effort: () => 'low' | 'medium'
  emit: {
    chunk: (key: AskKey, text: string) => void
    status: (key: AskKey, status: string) => void
    done: (key: AskKey, message: ChatMessage) => void
    error: (key: AskKey, error: string) => void
  }
}

const MAX_TOOL_CALLS = 4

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
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was rejected. Check it in Settings → AI.'
  if (e instanceof Anthropic.RateLimitError) return 'Rate limited by the API. Try again in a moment.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach the API. Check your connection.'
  if (e instanceof Anthropic.APIError) return `The API returned an error (${e.status ?? 'unknown'}).`
  const msg = (e as Error)?.message ?? String(e)
  if (/api key|apiKey|credentials|authentication/i.test(msg)) return 'Add an Anthropic API key in Settings → AI.'
  return msg
}

/** Answers questions about a move with Claude, using Stockfish as a tool. */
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
      // Answered locally, with no API call. Not saved, so it never reaches the model as history.
      emit.done(key, { role: 'assistant', text: OFF_TOPIC_REPLY, at: Date.now() })
      return
    }

    const context = moveContext(game.moves, req.ply, game.playerColor)
    const turns = [...past, question]
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = turns.map((m, i) => ({
      role: m.role,
      content: i === 0 ? `${context}\n\nQuestion: ${m.text}` : m.text
    }))

    const controller = new AbortController()
    this.inflight.set(id(key), controller)
    const evidence: SanLine[] = []
    let text = ''
    try {
      const client = this.client()
      const tool = this.engineTool(key, evidence)
      let runner = client.beta.messages.toolRunner(
        {
          model: ASK_MODEL,
          max_tokens: 4000,
          system: [{ type: 'text', text: ASK_SYSTEM, cache_control: { type: 'ephemeral' } }],
          output_config: { effort: this.deps.effort() },
          tools: [tool],
          messages,
          max_iterations: MAX_TOOL_CALLS + 1,
          stream: true
        },
        { signal: controller.signal }
      )
      for (let attempt = 0; ; attempt++) {
        try {
          for await (const stream of runner) {
            for await (const event of stream) {
              if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
                emit.status(key, 'Checking a line with Stockfish')
              } else if (event.type === 'content_block_start' && event.content_block.type === 'text' && text) {
                // a new text block after a tool call starts a new paragraph
                text += '\n\n'
                emit.chunk(key, '\n\n')
              } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
                text += event.delta.text
                emit.chunk(key, event.delta.text)
              }
            }
            const message = await stream.finalMessage()
            attempt = 0
            if (message.stop_reason === 'refusal') {
              if (!text) text = 'No answer for this one.'
              break
            }
            if (message.stop_reason === 'max_tokens' && message.content.some((b) => b.type === 'tool_use')) break
          }
          break
        } catch (e) {
          if (controller.signal.aborted) return
          if (e instanceof Anthropic.APIError || attempt >= 2) throw e
          runner = client.beta.messages.toolRunner({ ...runner.params }, { signal: controller.signal })
        }
      }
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

  private client(): Anthropic {
    const proxy = this.deps.proxy?.()
    if (proxy) return new Anthropic({ baseURL: proxy.baseURL, apiKey: null, authToken: proxy.token })
    const apiKey = this.deps.apiKey()
    return apiKey ? new Anthropic({ apiKey }) : new Anthropic()
  }

  private engineTool(key: AskKey, evidence: SanLine[]) {
    return betaZodTool({
      name: 'engine_analyse',
      description:
        'Runs Stockfish on a position and returns its top three lines with evaluations from White\'s point of view, in pawns. ' +
        'Give the FEN, and optionally moves to play from it first (SAN or UCI), to check a hypothetical.',
      inputSchema: z.object({
        fen: z.string().describe('Starting position in FEN'),
        moves: z.array(z.string()).max(20).optional().describe('Moves to play from the FEN before analysing'),
        depth: z.number().int().min(8).max(22).optional().describe('Search depth, default 16')
      }),
      eager_input_streaming: true,
      run: async ({ fen, moves, depth }) => {
        let target: string
        try {
          target = playMoves(fen, moves ?? [])
        } catch (e) {
          return `Error: ${(e as Error).message}`
        }
        const chess = new Chess(target)
        if (chess.isCheckmate()) return 'The position is checkmate.'
        if (chess.isStalemate()) return 'The position is stalemate.'
        this.deps.emit.status(key, 'Checking a line with Stockfish')
        const a = await this.deps.engine.analyse(target, { depth: depth ?? 16, multipv: 3, priority: 'interactive' })
        const lines = a.lines.map((l) => {
          const san = uciLineToSan(target, l.pv)
          return { san, uci: l.pv.slice(0, san.length), score: l.score }
        })
        if (lines[0]) evidence.push(lines[0])
        return [`Position: ${target}`, `Depth ${a.depth}.`, ...lines.map((l, i) => `${i + 1}. ${formatLine(target, l.san, 10)} (${formatScore(l.score)})`)].join('\n')
      }
    })
  }
}

function id(key: AskKey): string {
  return `${key.gameId}:${key.ply}`
}
