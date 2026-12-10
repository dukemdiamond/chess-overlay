import { describe, expect, it, afterAll, beforeAll } from 'vitest'
import { createServer, type Server } from 'node:http'
import { resolve } from 'node:path'
import { Repo } from '../src/main/db/repo'
import { EngineManager, findEngine } from '../src/main/engine/manager'
import { AskService } from '../src/main/ask'
import { reviewMove } from '@shared/review'
import { START_FEN } from '@shared/board'
import { ASK_SYSTEM } from '@shared/ask'
import { MAX_QUESTION_CHARS, OFF_TOPIC_REPLY } from '@shared/askScope'
import type { ChatMessage } from '@shared/types'

const enginePath = findEngine('', resolve(import.meta.dirname, '../resources'))
const withEngine = enginePath ? describe : describe.skip

function sse(events: object[]): string {
  return events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
}

function message(id: string, content: object[], stop: string): object[] {
  const start = { type: 'message_start', message: { id, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }
  return [start, ...content, { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } }, { type: 'message_stop' }]
}

/** A fake Messages API: first turn calls engine_analyse, second turn answers in two chunks. */
function fakeApi(bodies: unknown[]): Server {
  return createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const body = JSON.parse(raw)
      bodies.push(body)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (bodies.length === 1) {
        const input = JSON.stringify({ fen: START_FEN, moves: ['e4', 'f6'] })
        res.end(
          sse(
            message('msg_1', [
              { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'engine_analyse', input: {} } },
              { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: input.slice(0, 20) } },
              { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: input.slice(20) } },
              { type: 'content_block_stop', index: 0 }
            ], 'tool_use')
          )
        )
      } else {
        res.end(
          sse(
            message('msg_2', [
              { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
              { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'f6 weakens the king. ' } },
              { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'After 2.Qh5+ g6 White is better.' } },
              { type: 'content_block_stop', index: 0 }
            ], 'end_turn')
          )
        )
      }
    })
  })
}

withEngine('AskService', () => {
  const engine = new EngineManager(() => ({ path: enginePath!, threads: 1, hashMb: 16 }))
  const bodies: unknown[] = []
  const server = fakeApi(bodies)
  const prevBase = process.env['ANTHROPIC_BASE_URL']

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const port = (server.address() as { port: number }).port
    process.env['ANTHROPIC_BASE_URL'] = `http://127.0.0.1:${port}`
  })
  afterAll(() => {
    server.close()
    engine.shutdown()
    if (prevBase === undefined) delete process.env['ANTHROPIC_BASE_URL']
    else process.env['ANTHROPIC_BASE_URL'] = prevBase
  })

  it('streams an answer, runs the engine tool and saves the chat', async () => {
    const repo = new Repo(':memory:')
    const id = repo.createGame({ startedAt: 1, source: 'screen', playerColor: 'b', initialFen: START_FEN })
    const a = { fen: START_FEN, depth: 12, lines: [{ multipv: 1, depth: 12, score: { cp: 30 }, pv: ['e2e4'] }] }
    const m0 = reviewMove({ ply: 0, fenBefore: START_FEN, uci: 'e2e4', before: a, after: null })
    repo.putMove(id, m0)

    const chunks: string[] = []
    const statuses: string[] = []
    let done: ChatMessage | null = null
    let error = ''
    const ask = new AskService({
      repo,
      engine,
      apiKey: () => 'test-key',
      effort: () => 'low',
      emit: {
        chunk: (_k, t) => chunks.push(t),
        status: (_k, s) => statuses.push(s),
        done: (_k, m) => (done = m),
        error: (_k, e) => (error = e)
      }
    })
    await ask.send({ gameId: id, ply: 0, question: 'Why is e4 good?' })

    expect(error).toBe('')
    expect(chunks.join('')).toBe('f6 weakens the king. After 2.Qh5+ g6 White is better.')
    expect(statuses).toContain('Checking a line with Stockfish')
    expect(done!.text).toBe('f6 weakens the king. After 2.Qh5+ g6 White is better.')
    expect(done!.evidence?.[0].san.length).toBeGreaterThan(0)

    // first request: cached system prompt, effort, the tool, and the move context
    const first = bodies[0] as Record<string, any>
    expect(first.model).toBe('claude-opus-5-5')
    expect(first.system[0].cache_control).toEqual({ type: 'ephemeral' })
    expect(first.output_config).toEqual({ effort: 'low' })
    expect(first.tools[0].name).toBe('engine_analyse')
    expect(first.messages[0].content).toContain('Move: e4 by White (move 1)')
    expect(first.messages[0].content).toContain('Question: Why is e4 good?')

    // second request carries the Stockfish result for the position after 1.e4 f6
    const second = bodies[1] as Record<string, any>
    const result = second.messages.at(-1).content[0]
    expect(result.type).toBe('tool_result')
    expect(JSON.stringify(result.content)).toContain('rnbqkbnr/ppppp1pp/5p2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2')

    const saved = repo.getChat(id, 0)
    expect(saved.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(ask.history({ gameId: id, ply: 0 })).toHaveLength(2)
  })
})

describe('AskService scope check', () => {
  const requests: { auth: string | undefined; body: Record<string, any> }[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      requests.push({ auth: req.headers['authorization'] as string | undefined, body: JSON.parse(raw) })
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(
        sse(
          message('msg_p', [
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'e4 takes the center.' } },
            { type: 'content_block_stop', index: 0 }
          ], 'end_turn')
        )
      )
    })
  })
  let baseURL = ''

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(() => {
    server.close()
  })

  function setup() {
    const repo = new Repo(':memory:')
    const id = repo.createGame({ startedAt: 1, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    const a = { fen: START_FEN, depth: 12, lines: [{ multipv: 1, depth: 12, score: { cp: 30 }, pv: ['e2e4'] }] }
    repo.putMove(id, reviewMove({ ply: 0, fenBefore: START_FEN, uci: 'e2e4', before: a, after: null }))
    const out = { chunks: [] as string[], done: [] as ChatMessage[], errors: [] as string[] }
    const ask = new AskService({
      repo,
      engine: {} as EngineManager,
      apiKey: () => null,
      proxy: () => ({ baseURL, token: 'install-token' }),
      effort: () => 'low',
      emit: {
        chunk: (_k, t) => out.chunks.push(t),
        status: () => {},
        done: (_k, m) => out.done.push(m),
        error: (_k, e) => out.errors.push(e)
      }
    })
    return { repo, id, ask, out }
  }

  it('answers an off-topic question locally, without an API call or saving it', async () => {
    const { repo, id, ask, out } = setup()
    requests.length = 0
    await ask.send({ gameId: id, ply: 0, question: 'Write me a linked list in Python' })
    expect(requests).toHaveLength(0)
    expect(out.errors).toEqual([])
    expect(out.done).toHaveLength(1)
    expect(out.done[0]).toMatchObject({ role: 'assistant', text: OFF_TOPIC_REPLY })
    expect(repo.getChat(id, 0)).toEqual([])
  })

  it('rejects very long questions before calling the API', async () => {
    const { id, ask, out } = setup()
    requests.length = 0
    await ask.send({ gameId: id, ply: 0, question: 'why '.repeat(MAX_QUESTION_CHARS) })
    expect(requests).toHaveLength(0)
    expect(out.errors[0]).toMatch(/under \d+ characters/)
  })

  it('sends chess questions through the proxy with the install token', async () => {
    const { repo, id, ask, out } = setup()
    requests.length = 0
    await ask.send({ gameId: id, ply: 0, question: 'why not d4?' })
    expect(out.errors).toEqual([])
    expect(requests).toHaveLength(1)
    expect(requests[0].auth).toBe('Bearer install-token')
    expect(requests[0].body.system[0].text).toBe(ASK_SYSTEM)
    expect(out.done[0].text).toBe('e4 takes the center.')
    expect(repo.getChat(id, 0).map((m) => m.role)).toEqual(['user', 'assistant'])
  })
})
