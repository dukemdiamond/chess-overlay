import { describe, expect, it, afterAll, beforeAll } from 'vitest'
import { createServer, type Server } from 'node:http'
import { resolve } from 'node:path'
import { Repo } from '../src/main/db/repo'
import { EngineManager, findEngine } from '../src/main/engine/manager'
import { AskService } from '../src/main/ask'
import { reviewMove } from '@shared/review'
import { START_FEN } from '@shared/board'
import { MAX_QUESTION_CHARS, OFF_TOPIC_REPLY } from '@shared/askScope'
import type { ChatMessage } from '@shared/types'

const enginePath = findEngine('', resolve(import.meta.dirname, '../resources'))
const withEngine = enginePath ? describe : describe.skip

function sse(chunks: object[]): string {
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
}

const delta = (d: object, finish: string | null = null) => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] })

/** A fake Ask server: register gives a token; the first chat turn calls engine_analyse, the second answers in two chunks. */
function fakeApi(bodies: unknown[]): Server {
  return createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      if (req.url === '/v1/register') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ token: 'fresh-token' }))
        return
      }
      const body = JSON.parse(raw)
      bodies.push(body)
      res.writeHead(200, { 'content-type': 'text/event-stream', 'x-rooky-left-today': '19' })
      if (bodies.length === 1) {
        const args = JSON.stringify({ fen: START_FEN, moves: ['e4', 'f6'] })
        res.end(
          sse([
            delta({ role: 'assistant', content: null, reasoning_content: 'thinking' }),
            delta({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'engine_analyse', arguments: args.slice(0, 20) } }] }),
            delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(20) } }] }),
            delta({}, 'tool_calls')
          ])
        )
      } else {
        res.end(
          sse([
            delta({ content: 'f6 weakens the king. ' }),
            delta({ content: 'After 2.Qh5+ g6 White is better.' }),
            delta({}, 'stop'),
            { choices: [], usage: { prompt_tokens: 900, completion_tokens: 80 } }
          ])
        )
      }
    })
  })
}

withEngine('AskService', () => {
  const engine = new EngineManager(() => ({ path: enginePath!, threads: 1, hashMb: 16 }))
  const bodies: unknown[] = []
  const server = fakeApi(bodies)
  let base = ''

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  afterAll(() => {
    server.close()
    engine.shutdown()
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
    let token: string | null = null
    const ask = new AskService({
      repo,
      engine,
      ai: { url: () => base, token: () => token, setToken: (t) => (token = t) },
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

    expect(token).toBe('fresh-token')

    // first request: just the conversation; the server adds the model, prompt and tool
    const first = bodies[0] as Record<string, any>
    expect(Object.keys(first).sort()).toEqual(['effort', 'messages'])
    expect(first.effort).toBe('low')
    expect(first.messages[0].content).toContain('Move: e4 by White (move 1)')
    expect(first.messages[0].content).toContain('Question: Why is e4 good?')

    // second request carries the tool call and the Stockfish result for the position after 1.e4 f6
    const second = bodies[1] as Record<string, any>
    expect(second.messages[1]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'call_1', function: { name: 'engine_analyse' } }] })
    const result = second.messages.at(-1)
    expect(result).toMatchObject({ role: 'tool', tool_call_id: 'call_1' })
    expect(result.content).toContain('rnbqkbnr/ppppp1pp/5p2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2')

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
      const auth = req.headers['authorization'] as string | undefined
      requests.push({ auth, body: raw ? JSON.parse(raw) : null })
      if (auth === 'Bearer stale-token') {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'auth', message: 'Your install token was not accepted.' }))
      } else if (req.url === '/v1/register') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ token: 'install-token' }))
      } else if (auth === 'Bearer spent-token') {
        res.writeHead(429, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'quota', message: "You've used today's free questions. More tomorrow." }))
      } else {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.end(sse([delta({ content: 'e4 takes the center.' }), delta({}, 'stop')]))
      }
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

  function setup(start: string | null = 'install-token') {
    const repo = new Repo(':memory:')
    const id = repo.createGame({ startedAt: 1, source: 'screen', playerColor: 'w', initialFen: START_FEN })
    const a = { fen: START_FEN, depth: 12, lines: [{ multipv: 1, depth: 12, score: { cp: 30 }, pv: ['e2e4'] }] }
    repo.putMove(id, reviewMove({ ply: 0, fenBefore: START_FEN, uci: 'e2e4', before: a, after: null }))
    let token: string | null = start
    const out = { chunks: [] as string[], done: [] as ChatMessage[], errors: [] as string[] }
    const ask = new AskService({
      repo,
      engine: {} as EngineManager,
      ai: { url: () => baseURL, token: () => token, setToken: (v) => (token = v) },
      effort: () => 'low',
      emit: {
        chunk: (_k, t) => out.chunks.push(t),
        status: () => {},
        done: (_k, m) => out.done.push(m),
        error: (_k, e) => out.errors.push(e)
      }
    })
    return { repo, id, ask, out, token: () => token }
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

  it('sends chess questions to the server with the install token', async () => {
    const { repo, id, ask, out } = setup()
    requests.length = 0
    await ask.send({ gameId: id, ply: 0, question: 'why not d4?' })
    expect(out.errors).toEqual([])
    expect(requests).toHaveLength(1)
    expect(requests[0].auth).toBe('Bearer install-token')
    expect(requests[0].body).not.toHaveProperty('system')
    expect(out.done[0].text).toBe('e4 takes the center.')
    expect(repo.getChat(id, 0).map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('registers again when the token is refused', async () => {
    const { id, ask, out, token } = setup('stale-token')
    requests.length = 0
    await ask.send({ gameId: id, ply: 0, question: 'why not d4?' })
    expect(out.errors).toEqual([])
    expect(requests.map((r) => r.auth)).toEqual(['Bearer stale-token', undefined, 'Bearer install-token'])
    expect(token()).toBe('install-token')
  })

  it("shows the server's message when the free questions run out", async () => {
    const { id, ask, out } = setup('spent-token')
    await ask.send({ gameId: id, ply: 0, question: 'why not d4?' })
    expect(out.errors).toEqual(["You've used today's free questions. More tomorrow."])
  })
})
