import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Analysis, EngineLine, Score } from '../../shared/types'

export interface SearchOptions {
  depth?: number
  movetime?: number
  multipv?: number
  /** Called with partial results as the search deepens. */
  onInfo?: (partial: Analysis) => void
}

interface Pending {
  fen: string
  lines: Map<number, EngineLine>
  depth: number
  onInfo?: (partial: Analysis) => void
  resolve: (a: Analysis) => void
  reject: (e: Error) => void
}

/** Parses one UCI "info" line. Returns null for lines without a usable score and PV. */
export function parseInfo(line: string, whiteToMove: boolean): EngineLine | null {
  const t = line.split(' ')
  if (t[0] !== 'info') return null
  let depth = 0
  let multipv = 1
  let score: Score | null = null
  let bound = false
  let pv: string[] = []
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case 'depth':
        depth = Number(t[++i])
        break
      case 'multipv':
        multipv = Number(t[++i])
        break
      case 'score': {
        const kind = t[++i]
        const v = Number(t[++i])
        score = kind === 'mate' ? { mate: v } : { cp: v }
        if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') {
          bound = true
          i++
        }
        break
      }
      case 'pv':
        pv = t.slice(i + 1)
        i = t.length
        break
    }
  }
  if (!score || bound || !pv.length || !depth) return null
  if (!whiteToMove) score = 'mate' in score ? { mate: -score.mate } : { cp: -score.cp }
  return { multipv, depth, score, pv }
}

/** One Stockfish process speaking UCI. Searches run one at a time. */
export class UciEngine {
  private proc: ChildProcessWithoutNullStreams | null = null
  private waiters: { match: (line: string) => boolean; resolve: () => void }[] = []
  private pending: Pending | null = null
  private multipv = 1
  name = ''

  constructor(private path: string) {}

  async start(options: Record<string, string | number> = {}): Promise<void> {
    this.proc = spawn(this.path, [], { stdio: 'pipe' })
    this.proc.on('error', (e) => this.fail(e))
    this.proc.on('exit', () => this.fail(new Error('engine exited')))
    const rl = createInterface({ input: this.proc.stdout })
    rl.on('line', (l) => this.onLine(l))
    this.send('uci')
    await this.waitFor((l) => l === 'uciok')
    for (const [k, v] of Object.entries(options)) this.send(`setoption name ${k} value ${v}`)
    await this.ready()
  }

  get running(): boolean {
    return this.proc !== null
  }

  async ready(): Promise<void> {
    this.send('isready')
    await this.waitFor((l) => l === 'readyok')
  }

  setOption(name: string, value: string | number): void {
    this.send(`setoption name ${name} value ${value}`)
  }

  /** Runs one search. Call `stop()` to end it early; the promise still resolves with what was found. */
  async search(fen: string, opts: SearchOptions): Promise<Analysis> {
    if (!this.proc) throw new Error('engine not started')
    if (this.pending) throw new Error('search already running')
    const multipv = opts.multipv ?? 1
    if (multipv !== this.multipv) {
      this.setOption('MultiPV', multipv)
      this.multipv = multipv
    }
    await this.ready()
    return new Promise<Analysis>((resolve, reject) => {
      this.pending = { fen, lines: new Map(), depth: 0, onInfo: opts.onInfo, resolve, reject }
      this.send(`position fen ${fen}`)
      const limits: string[] = []
      if (opts.depth) limits.push(`depth ${opts.depth}`)
      if (opts.movetime) limits.push(`movetime ${opts.movetime}`)
      this.send(`go ${limits.join(' ') || 'depth 18'}`)
    })
  }

  stop(): void {
    if (this.pending) this.send('stop')
  }

  quit(): void {
    if (!this.proc) return
    this.send('quit')
    const p = this.proc
    this.proc = null
    setTimeout(() => p.kill(), 500)
  }

  private send(cmd: string): void {
    this.proc?.stdin.write(cmd + '\n')
  }

  private waitFor(match: (line: string) => boolean): Promise<void> {
    return new Promise((resolve) => this.waiters.push({ match, resolve }))
  }

  private onLine(line: string): void {
    if (line.startsWith('id name ')) this.name = line.slice(8)
    for (const w of [...this.waiters]) {
      if (w.match(line)) {
        this.waiters.splice(this.waiters.indexOf(w), 1)
        w.resolve()
      }
    }
    const p = this.pending
    if (!p) return
    if (line.startsWith('info ')) {
      const whiteToMove = p.fen.split(' ')[1] !== 'b'
      const info = parseInfo(line, whiteToMove)
      if (!info) return
      p.lines.set(info.multipv, info)
      if (info.multipv === 1) p.depth = info.depth
      p.onInfo?.(this.snapshot(p))
    } else if (line.startsWith('bestmove')) {
      this.pending = null
      const result = this.snapshot(p)
      if (!result.lines.length) {
        const best = line.split(' ')[1]
        if (best && best !== '(none)') result.lines.push({ multipv: 1, depth: 0, score: { cp: 0 }, pv: [best] })
      }
      p.resolve(result)
    }
  }

  private snapshot(p: Pending): Analysis {
    const lines = [...p.lines.values()].sort((a, b) => a.multipv - b.multipv)
    return { fen: p.fen, depth: p.depth, lines }
  }

  private fail(e: Error): void {
    const p = this.pending
    this.pending = null
    this.proc = null
    p?.reject(e)
  }
}
