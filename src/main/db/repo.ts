import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { MIGRATIONS } from './schema'
import type { ChatMessage, Color, GameDetail, GameResult, GameSummary, Grade, GradedMove } from '../../shared/types'

interface GameRow {
  id: number
  started_at: number
  ended_at: number | null
  source: string
  player_color: string
  result: string
  initial_fen: string
  pgn: string
  white: string | null
  black: string | null
  opening_eco: string | null
  opening_name: string | null
  accuracy_white: number | null
  accuracy_black: number | null
  analysis_depth: number
  has_gaps: number
  external_id: string | null
  white_elo: number | null
  black_elo: number | null
  url: string | null
  players_checked_at: number | null
  move_key: string | null
  duplicate_of: number | null
  time_control: string | null
  time_class: string | null
  termination: string | null
  final_fen: string | null
  move_count?: number
  /** Last position: final_fen, else the last stored move's, else the start. */
  end_fen?: string
}

/** Computed columns every game summary reads, next to `g.*`. */
const SUMMARY_COLUMNS = `(SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id) AS move_count,
  COALESCE(g.final_fen, (SELECT fen_after FROM moves m WHERE m.game_id = g.id ORDER BY m.ply DESC LIMIT 1), g.initial_fen) AS end_fen`

interface MoveRow {
  ply: number
  san: string
  uci: string
  color: string
  fen_before: string
  fen_after: string
  eval_before: string
  eval_after: string
  best_uci: string | null
  best_san: string | null
  loss: number
  accuracy: number
  grade: string
  lines_json: string
  refutation_json: string | null
  motifs_json: string
  explanation: string
  depth: number
}

export interface NewGame {
  startedAt: number
  source: GameSummary['source']
  playerColor: Color
  initialFen: string
  white?: string | null
  black?: string | null
  /** Id of the game on the site it came from. */
  externalId?: string | null
  whiteElo?: number | null
  blackElo?: number | null
  url?: string | null
  /** The game's UCI moves joined by spaces. */
  moveKey?: string | null
  /** PGN TimeControl value: "300", "180+2", "1/86400". */
  timeControl?: string | null
  /** The site's time class: "blitz", "rapid", "correspondence". */
  timeClass?: string | null
  /** How the game ended, in words: "resignation", "checkmate". */
  termination?: string | null
  /** Position after the last move, for games imported with all their moves. */
  finalFen?: string | null
}

export interface GameUpdate {
  endedAt?: number | null
  result?: GameResult
  pgn?: string
  openingEco?: string | null
  openingName?: string | null
  accuracyWhite?: number | null
  accuracyBlack?: number | null
  analysisDepth?: number
  hasGaps?: boolean
  playerColor?: Color
  white?: string | null
  black?: string | null
  whiteElo?: number | null
  blackElo?: number | null
  url?: string | null
  /** When a live game was last looked up on chess.com, ms. */
  playersCheckedAt?: number | null
  externalId?: string | null
  moveKey?: string | null
  /** Set on a second copy of a game: the copy is hidden and deleted with the game it points to. */
  duplicateOf?: number | null
  timeControl?: string | null
  timeClass?: string | null
  termination?: string | null
}

/**
 * How far apart two saves of the same moves may start and still count as one game.
 * Long games are almost never played move for move twice; short ones can be
 * (a quick trap, an abort), so they also have to be close in time.
 */
export function sameGameWindowMs(plies: number): number {
  return plies >= 20 ? 3 * 24 * 3_600_000 : 30 * 60_000
}

/** The UCI moves of a game as one string, or null when there are none. */
export function moveKey(ucis: string[]): string | null {
  return ucis.length ? ucis.join(' ') : null
}

interface DupRow {
  id: number
  initial_fen: string
  move_key: string
  started_at: number
  external_id: string | null
  has_gaps: number
  analysis_depth: number
}

/** Which of two copies of a game to keep: the one linked to chess.com, then a complete one, then the deeper review, then the older. */
function better(a: DupRow, b: DupRow): number {
  return (
    Number(b.external_id !== null) - Number(a.external_id !== null) ||
    a.has_gaps - b.has_gaps ||
    b.analysis_depth - a.analysis_depth ||
    a.id - b.id
  )
}

/** All database access. Synchronous, backed by the built-in node:sqlite module. */
export class Repo {
  private db: DatabaseSync
  readonly userId: number

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.migrate()
    this.userId = this.ensureLocalUser()
    this.markDuplicates()
  }

  close(): void {
    this.db.close()
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
    const row = this.db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined
    let version = row?.version ?? 0
    if (!row) this.db.prepare('INSERT INTO schema_version (version) VALUES (0)').run()
    while (version < MIGRATIONS.length) {
      this.db.exec('BEGIN')
      try {
        this.db.exec(MIGRATIONS[version])
        version++
        this.db.prepare('UPDATE schema_version SET version = ?').run(version)
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
    }
  }

  private ensureLocalUser(): number {
    const row = this.db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get() as { id: number } | undefined
    if (row) return row.id
    const r = this.db.prepare('INSERT INTO users (name, created_at) VALUES (?, ?)').run('local', Date.now())
    return Number(r.lastInsertRowid)
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  createGame(g: NewGame): number {
    const r = this.db
      .prepare(
        `INSERT INTO games (user_id, started_at, source, player_color, initial_fen, white, black, external_id, white_elo, black_elo, url, move_key,
           time_control, time_class, termination, final_fen)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        this.userId,
        g.startedAt,
        g.source,
        g.playerColor,
        g.initialFen,
        g.white ?? null,
        g.black ?? null,
        g.externalId ?? null,
        g.whiteElo ?? null,
        g.blackElo ?? null,
        g.url ?? null,
        g.moveKey ?? null,
        g.timeControl ?? null,
        g.timeClass ?? null,
        g.termination ?? null,
        g.finalFen ?? null
      )
    return Number(r.lastInsertRowid)
  }

  /**
   * A saved game with these moves from this position that started within
   * `sameGameWindowMs` of `startedAt`, or null. Hidden copies are skipped.
   */
  findSameGame(initialFen: string, key: string | null, startedAt: number): number | null {
    if (!key) return null
    const window = sameGameWindowMs(key.split(' ').length)
    const row = this.db
      .prepare(
        `SELECT id FROM games WHERE user_id = ? AND move_key = ? AND initial_fen = ? AND duplicate_of IS NULL
           AND ABS(started_at - ?) <= ? ORDER BY ABS(started_at - ?) LIMIT 1`
      )
      .get(this.userId, key, initialFen, startedAt, window, startedAt) as { id: number } | undefined
    return row?.id ?? null
  }

  /**
   * Hides second copies of a game (same moves, close in time) saved before
   * imports checked for them. Returns how many were hidden.
   */
  markDuplicates(): number {
    const rows = this.db
      .prepare(
        `SELECT id, initial_fen, move_key, started_at, external_id, has_gaps, analysis_depth FROM games
         WHERE user_id = ? AND move_key IS NOT NULL AND duplicate_of IS NULL`
      )
      .all(this.userId) as unknown as DupRow[]
    const groups = new Map<string, DupRow[]>()
    for (const r of rows) {
      const k = `${r.initial_fen}|${r.move_key}`
      groups.set(k, [...(groups.get(k) ?? []), r])
    }
    const mark = this.db.prepare('UPDATE games SET duplicate_of = ? WHERE id = ?')
    let n = 0
    for (const group of groups.values()) {
      if (group.length < 2) continue
      const window = sameGameWindowMs(group[0].move_key.split(' ').length)
      const kept: DupRow[] = []
      for (const r of group.sort(better)) {
        const twin = kept.find((k) => Math.abs(k.started_at - r.started_at) <= window)
        if (twin && !(twin.external_id && r.external_id)) {
          mark.run(twin.id, r.id)
          n++
        } else kept.push(r)
      }
    }
    return n
  }

  /** The game shown for `id`: itself, or the game it is a hidden copy of. */
  canonicalId(id: number): number {
    let cur = id
    for (let i = 0; i < 5; i++) {
      const r = this.db.prepare('SELECT duplicate_of FROM games WHERE id = ?').get(cur) as { duplicate_of: number | null } | undefined
      if (!r || r.duplicate_of === null) return cur
      cur = r.duplicate_of
    }
    return cur
  }

  /** Finished live games not linked to chess.com yet that overlap [from, to], for matching against chess.com games. */
  /** Live games linked to a site game that have no time control yet. */
  linkedWithoutTimeClass(): number[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM games WHERE user_id = ? AND source = 'screen' AND external_id IS NOT NULL AND time_class IS NULL
           AND duplicate_of IS NULL AND ended_at IS NOT NULL`
      )
      .all(this.userId) as { id: number }[]
    return rows.map((r) => r.id)
  }

  unlinkedLiveGames(from: number, to: number): number[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM games WHERE user_id = ? AND source = 'screen' AND external_id IS NULL AND duplicate_of IS NULL
           AND ended_at IS NOT NULL AND started_at <= ? AND ended_at >= ?`
      )
      .all(this.userId, to, from) as { id: number }[]
    return rows.map((r) => r.id)
  }

  /** Local ids of games already imported, keyed by their external id. */
  gamesByExternalId(ids: string[]): Map<string, number> {
    const out = new Map<string, number>()
    if (!ids.length) return out
    const stmt = this.db.prepare('SELECT id, external_id FROM games WHERE user_id = ? AND external_id = ?')
    for (const ext of ids) {
      const row = stmt.get(this.userId, ext) as { id: number; external_id: string } | undefined
      if (row) out.set(row.external_id, row.id)
    }
    return out
  }

  updateGame(id: number, u: GameUpdate): void {
    const cols: Record<keyof GameUpdate, string> = {
      endedAt: 'ended_at',
      result: 'result',
      pgn: 'pgn',
      openingEco: 'opening_eco',
      openingName: 'opening_name',
      accuracyWhite: 'accuracy_white',
      accuracyBlack: 'accuracy_black',
      analysisDepth: 'analysis_depth',
      hasGaps: 'has_gaps',
      playerColor: 'player_color',
      white: 'white',
      black: 'black',
      whiteElo: 'white_elo',
      blackElo: 'black_elo',
      url: 'url',
      playersCheckedAt: 'players_checked_at',
      externalId: 'external_id',
      moveKey: 'move_key',
      duplicateOf: 'duplicate_of',
      timeControl: 'time_control',
      timeClass: 'time_class',
      termination: 'termination'
    }
    const sets: string[] = []
    const vals: (string | number | null)[] = []
    for (const [k, v] of Object.entries(u) as [keyof GameUpdate, unknown][]) {
      if (v === undefined) continue
      sets.push(`${cols[k]} = ?`)
      vals.push(typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number | null))
    }
    if (!sets.length) return
    this.db.prepare(`UPDATE games SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id)
  }

  putMove(gameId: number, m: GradedMove): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO moves (game_id, ply, san, uci, color, fen_before, fen_after, eval_before, eval_after,
          best_uci, best_san, loss, accuracy, grade, lines_json, refutation_json, motifs_json, explanation, depth)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        gameId,
        m.ply,
        m.san,
        m.uci,
        m.color,
        m.fenBefore,
        m.fenAfter,
        JSON.stringify(m.evalBefore),
        JSON.stringify(m.evalAfter),
        m.bestUci,
        m.bestSan,
        m.loss,
        m.accuracy,
        m.grade,
        JSON.stringify(m.lines),
        m.refutation ? JSON.stringify(m.refutation) : null,
        JSON.stringify(m.motifs),
        m.explanation,
        m.depth
      )
  }

  replaceMoves(gameId: number, moves: GradedMove[]): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM moves WHERE game_id = ?').run(gameId)
      for (const m of moves) this.putMove(gameId, m)
    })
  }

  /** Removes moves from `fromPly` on (takebacks). */
  truncateMoves(gameId: number, fromPly: number): void {
    this.db.prepare('DELETE FROM moves WHERE game_id = ? AND ply >= ?').run(gameId, fromPly)
    this.db.prepare('DELETE FROM chats WHERE game_id = ? AND ply >= ?').run(gameId, fromPly)
  }

  getMoves(gameId: number): GradedMove[] {
    const rows = this.db.prepare('SELECT * FROM moves WHERE game_id = ? ORDER BY ply').all(gameId) as unknown as MoveRow[]
    return rows.map((r) => ({
      ply: r.ply,
      san: r.san,
      uci: r.uci,
      color: r.color as Color,
      fenBefore: r.fen_before,
      fenAfter: r.fen_after,
      evalBefore: JSON.parse(r.eval_before),
      evalAfter: JSON.parse(r.eval_after),
      bestUci: r.best_uci,
      bestSan: r.best_san,
      loss: r.loss,
      accuracy: r.accuracy,
      grade: r.grade as Grade,
      lines: JSON.parse(r.lines_json),
      refutation: r.refutation_json ? JSON.parse(r.refutation_json) : null,
      motifs: JSON.parse(r.motifs_json),
      explanation: r.explanation,
      depth: r.depth
    }))
  }

  private counts(gameIds: number[]): Map<number, GameSummary['counts']> {
    const out = new Map<number, GameSummary['counts']>()
    if (!gameIds.length) return out
    const rows = this.db
      .prepare(
        `SELECT game_id, color, grade, COUNT(*) AS n FROM moves
         WHERE game_id IN (${gameIds.map(() => '?').join(',')}) GROUP BY game_id, color, grade`
      )
      .all(...gameIds) as { game_id: number; color: Color; grade: Grade; n: number }[]
    for (const r of rows) {
      const c = out.get(r.game_id) ?? { w: {}, b: {} }
      c[r.color][r.grade] = r.n
      out.set(r.game_id, c)
    }
    return out
  }

  private summary(r: GameRow, counts: GameSummary['counts'] | undefined): GameSummary {
    return {
      id: r.id,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      source: r.source as GameSummary['source'],
      playerColor: r.player_color as Color,
      result: r.result as GameResult,
      white: r.white,
      black: r.black,
      whiteElo: r.white_elo ?? null,
      blackElo: r.black_elo ?? null,
      url: r.url ?? null,
      openingEco: r.opening_eco,
      openingName: r.opening_name,
      accuracyWhite: r.accuracy_white,
      accuracyBlack: r.accuracy_black,
      analysisDepth: r.analysis_depth,
      hasGaps: Boolean(r.has_gaps),
      externalId: r.external_id ?? null,
      moveCount: r.move_count ?? 0,
      plies: Math.max(r.move_count ?? 0, r.move_key ? r.move_key.split(' ').length : 0),
      timeControl: r.time_control ?? null,
      timeClass: r.time_class ?? null,
      termination: r.termination ?? null,
      finalFen: r.end_fen ?? r.final_fen ?? r.initial_fen,
      counts: counts ?? { w: {}, b: {} }
    }
  }

  listGames(): GameSummary[] {
    const rows = this.db
      .prepare(
        `SELECT g.*, ${SUMMARY_COLUMNS}
         FROM games g WHERE g.user_id = ? AND g.duplicate_of IS NULL ORDER BY g.started_at DESC`
      )
      .all(this.userId) as unknown as GameRow[]
    const counts = this.counts(rows.map((r) => r.id))
    return rows.map((r) => this.summary(r, counts.get(r.id)))
  }

  getGame(id: number): GameDetail | null {
    const r = this.db
      .prepare(
        `SELECT g.*, ${SUMMARY_COLUMNS} FROM games g WHERE g.id = ?`
      )
      .get(id) as unknown as GameRow | undefined
    if (!r) return null
    return {
      ...this.summary(r, this.counts([id]).get(id)),
      initialFen: r.initial_fen,
      pgn: r.pgn,
      moves: this.getMoves(id)
    }
  }

  /** When this game was last looked up on chess.com, or null. */
  playersCheckedAt(id: number): number | null {
    const r = this.db.prepare('SELECT players_checked_at FROM games WHERE id = ?').get(id) as
      | { players_checked_at: number | null }
      | undefined
    return r?.players_checked_at ?? null
  }

  deleteGame(id: number): void {
    this.db.prepare('DELETE FROM games WHERE id = ?').run(id)
  }

  /** Deletes screen games that ended up with no moves (a board seen but never played on). */
  deleteEmptyGame(id: number): boolean {
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM moves WHERE game_id = ?').get(id) as { n: number }).n
    if (n > 0) return false
    this.deleteGame(id)
    return true
  }

  getChat(gameId: number, ply: number): ChatMessage[] {
    const r = this.db.prepare('SELECT messages_json FROM chats WHERE game_id = ? AND ply = ?').get(gameId, ply) as
      | { messages_json: string }
      | undefined
    return r ? JSON.parse(r.messages_json) : []
  }

  saveChat(gameId: number, ply: number, messages: ChatMessage[]): void {
    this.db
      .prepare('INSERT OR REPLACE INTO chats (game_id, ply, messages_json, updated_at) VALUES (?, ?, ?, ?)')
      .run(gameId, ply, JSON.stringify(messages), Date.now())
  }

  clearChat(gameId: number, ply: number): void {
    this.db.prepare('DELETE FROM chats WHERE game_id = ? AND ply = ?').run(gameId, ply)
  }
}
