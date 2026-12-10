import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { UciEngine } from './uci'
import type { Analysis } from '../../shared/types'

export type Priority = 'live' | 'interactive' | 'background'
const RANK: Record<Priority, number> = { live: 0, interactive: 1, background: 2 }

export interface AnalyseOptions {
  depth?: number
  movetime?: number
  multipv?: number
  priority?: Priority
  onInfo?: (partial: Analysis) => void
}

interface Job {
  fen: string
  depth?: number
  movetime?: number
  multipv: number
  priority: Priority
  key: string
  onInfo: ((a: Analysis) => void)[]
  resolve: ((a: Analysis) => void)[]
  reject: ((e: Error) => void)[]
}

export interface EngineConfig {
  path: string
  threads: number
  hashMb: number
}

/** Finds a Stockfish binary: explicit path, bundled resources, then PATH and common install dirs. */
export function findEngine(explicit: string, resourcesDir: string): string | null {
  const exe = process.platform === 'win32' ? '.exe' : ''
  const candidates = [
    explicit,
    join(resourcesDir, 'stockfish', `${process.platform}-${process.arch}`, `stockfish${exe}`),
    ...(process.env['PATH'] ?? '').split(delimiter).map((d) => join(d, `stockfish${exe}`)),
    '/opt/homebrew/bin/stockfish',
    '/usr/local/bin/stockfish',
    '/usr/games/stockfish',
    '/usr/bin/stockfish'
  ]
  return candidates.find((c) => c && existsSync(c)) ?? null
}

/**
 * Runs analysis requests on one Stockfish process. Higher priority work stops lower
 * priority work, which is re-queued. Results are cached per FEN and MultiPV.
 */
export class EngineManager {
  private engine: UciEngine | null = null
  private starting: Promise<boolean> | null = null
  private queue: Job[] = []
  private current: Job | null = null
  private preempted = false
  private cache = new Map<string, Analysis>()
  private cacheOrder: string[] = []
  private readonly cacheLimit = 4000
  private config: EngineConfig | null = null

  constructor(private getConfig: () => EngineConfig | null) {}

  /** Starts the engine if needed. Resolves false when no binary is available. */
  ensureStarted(): Promise<boolean> {
    if (this.engine?.running) return Promise.resolve(true)
    if (this.starting) return this.starting
    this.starting = (async () => {
      const cfg = this.getConfig()
      if (!cfg) return false
      const engine = new UciEngine(cfg.path)
      try {
        await engine.start({ Threads: cfg.threads, Hash: cfg.hashMb })
      } catch {
        return false
      }
      this.engine = engine
      this.config = cfg
      return true
    })().finally(() => (this.starting = null))
    return this.starting
  }

  get available(): boolean {
    return Boolean(this.engine?.running)
  }

  get engineName(): string {
    return this.engine?.name ?? ''
  }

  /** Applies new thread/hash settings, restarting the engine if the binary changed. */
  async reconfigure(): Promise<boolean> {
    const cfg = this.getConfig()
    if (!cfg) {
      this.shutdown()
      return false
    }
    if (this.engine?.running && this.config?.path === cfg.path) {
      if (!this.current) {
        this.engine.setOption('Threads', cfg.threads)
        this.engine.setOption('Hash', cfg.hashMb)
        this.config = cfg
      }
      return true
    }
    this.shutdown()
    return this.ensureStarted()
  }

  cached(fen: string, multipv = 3, minDepth = 1): Analysis | null {
    const hit = this.cache.get(`${fen}|${multipv}`)
    return hit && hit.depth >= minDepth ? hit : null
  }

  analyse(fen: string, opts: AnalyseOptions = {}): Promise<Analysis> {
    const multipv = opts.multipv ?? 3
    const priority = opts.priority ?? 'interactive'
    const key = `${fen}|${multipv}`
    const hit = this.cache.get(key)
    const wantDepth = opts.depth ?? 12
    if (hit && hit.depth >= wantDepth) return Promise.resolve(hit)

    return new Promise<Analysis>((resolve, reject) => {
      const same = [this.current, ...this.queue].find(
        (j) => j && j.key === key && (j.depth ?? 0) >= (opts.depth ?? 0) && (j.movetime ?? 0) >= (opts.movetime ?? 0)
      )
      if (same) {
        same.resolve.push(resolve)
        same.reject.push(reject)
        if (opts.onInfo) same.onInfo.push(opts.onInfo)
        if (RANK[priority] < RANK[same.priority]) {
          same.priority = priority
          this.sortQueue()
        }
        return
      }
      const job: Job = {
        fen,
        depth: opts.depth,
        movetime: opts.movetime,
        multipv,
        priority,
        key,
        onInfo: opts.onInfo ? [opts.onInfo] : [],
        resolve: [resolve],
        reject: [reject]
      }
      this.queue.push(job)
      this.sortQueue()
      if (this.current && RANK[priority] < RANK[this.current.priority]) {
        this.preempted = true
        this.engine?.stop()
      }
      void this.pump()
    })
  }

  /** Drops queued (not running) jobs of a priority, e.g. stale live positions. */
  dropQueued(priority: Priority, keep?: (fen: string) => boolean): void {
    const dropped = this.queue.filter((j) => j.priority === priority && !keep?.(j.fen))
    this.queue = this.queue.filter((j) => !dropped.includes(j))
    for (const j of dropped) j.reject.forEach((r) => r(new Error('cancelled')))
  }

  shutdown(): void {
    this.engine?.quit()
    this.engine = null
    this.current = null
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => RANK[a.priority] - RANK[b.priority])
  }

  private async pump(): Promise<void> {
    if (this.current) return
    const job = this.queue.shift()
    if (!job) return
    this.current = job
    try {
      const ok = await this.ensureStarted()
      if (!ok || !this.engine) throw new Error('Stockfish not found')
      const result = await this.engine.search(job.fen, {
        depth: job.depth,
        movetime: job.movetime,
        multipv: job.multipv,
        onInfo: (a) => job.onInfo.forEach((f) => f(a))
      })
      if (this.preempted) {
        this.preempted = false
        this.remember(job.key, result)
        this.queue.push(job)
        this.sortQueue()
      } else {
        this.remember(job.key, result)
        job.resolve.forEach((r) => r(result))
      }
    } catch (e) {
      this.preempted = false
      job.reject.forEach((r) => r(e as Error))
    } finally {
      this.current = null
      void this.pump()
    }
  }

  private remember(key: string, a: Analysis): void {
    const prev = this.cache.get(key)
    if (prev && prev.depth > a.depth) return
    if (!prev) this.cacheOrder.push(key)
    this.cache.set(key, a)
    while (this.cacheOrder.length > this.cacheLimit) this.cache.delete(this.cacheOrder.shift()!)
  }
}
