import { describe, expect, it, afterAll, vi } from 'vitest'
import { resolve } from 'node:path'
import { Repo } from '../src/main/db/repo'
import { EngineManager, findEngine } from '../src/main/engine/manager'
import { GameService } from '../src/main/games'
import type { ReviewProgress } from '@shared/types'

const enginePath = findEngine('', resolve(import.meta.dirname, '../resources'))
const withEngine = enginePath ? describe : describe.skip

withEngine('review progress', () => {
  const engine = new EngineManager(() => ({ path: enginePath!, threads: 2, hashMb: 64 }))
  afterAll(() => engine.shutdown())

  it('counts moves, queues later games behind, and clears when done', async () => {
    const repo = new Repo(':memory:')
    const games = new GameService(repo, engine, () => undefined, () => 6)
    const seen: ReviewProgress[][] = []
    games.onProgress((p) => seen.push(p))
    const [a] = games.importPgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *')
    const [b] = games.importPgn('1. d4 d5 2. c4 *')

    const first = games.progress()
    expect(first.map((p) => [p.gameId, p.total])).toEqual([
      [a, 6],
      [b, 3]
    ])
    expect(first[1].ahead).toBe(1)
    expect(first[1].etaMs).toBeGreaterThan(first[0].etaMs)

    await vi.waitFor(() => expect(games.progress()).toEqual([]), { timeout: 20000 })
    expect(seen.some((p) => p[0]?.gameId === a && p[0].done > 0)).toBe(true)
    expect(seen.at(-1)).toEqual([])
    games.stop()
  })
})
