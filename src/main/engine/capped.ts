import { UciEngine } from './uci'
import type { EngineConfig } from './manager'

/**
 * A second, small Stockfish that plays at a set rating (UCI_LimitStrength), for
 * modes with an Elo cap. It answers "what would a player at this rating play
 * here?" so the panel can suggest that instead of the engine's best move. Starts
 * on first use; one search at a time.
 */
export class CappedEngine {
  private engine: UciEngine | null = null
  private path = ''
  private elo = 0
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private getConfig: () => EngineConfig | null) {}

  /** The move Stockfish at `elo` plays from `fen`, as UCI, or null if it can't run. */
  pick(fen: string, elo: number): Promise<string | null> {
    const run = this.chain.then(() => this.search(fen, elo)).catch(() => null)
    this.chain = run
    return run
  }

  private async search(fen: string, elo: number): Promise<string | null> {
    const cfg = this.getConfig()
    if (!cfg) return null
    if (!this.engine?.running || this.path !== cfg.path) {
      this.engine?.quit()
      const engine = new UciEngine(cfg.path)
      await engine.start({ Threads: 1, Hash: 16, UCI_LimitStrength: 'true', UCI_Elo: elo })
      this.engine = engine
      this.path = cfg.path
      this.elo = elo
    }
    if (elo !== this.elo) {
      this.engine.setOption('UCI_Elo', elo)
      this.elo = elo
    }
    const a = await this.engine.search(fen, { movetime: 400, multipv: 1 })
    return a.lines[0]?.pv[0] ?? null
  }

  shutdown(): void {
    this.engine?.quit()
    this.engine = null
  }
}
