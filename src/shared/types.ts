import type { Mode } from './modes'
export type Color = 'w' | 'b'

/** Engine score from White's point of view. */
export type Score = { cp: number } | { mate: number }

export interface EngineLine {
  multipv: number
  depth: number
  /** White's point of view. */
  score: Score
  /** Moves in UCI notation, starting from the analysed position. */
  pv: string[]
}

export interface Analysis {
  fen: string
  depth: number
  lines: EngineLine[]
}

export type Grade =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder'

export type MotifKind =
  | 'mate'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovered'
  | 'hanging'
  | 'material'
  | 'none'

export interface Motif {
  kind: MotifKind
  /** Side that benefits from the motif. */
  by: Color
  /** Squares involved, attacker first. */
  squares: string[]
  /** Position the motif's line starts from. */
  fen: string
  /** Moves in SAN that show the motif, starting from `fen`. */
  line: string[]
  /** Extra numbers: mate distance, material swing in pawns. */
  value?: number
}

export interface SanLine {
  san: string[]
  uci: string[]
  score: Score
}

export interface GradedMove {
  ply: number
  san: string
  uci: string
  color: Color
  fenBefore: string
  fenAfter: string
  evalBefore: Score
  evalAfter: Score
  bestUci: string | null
  bestSan: string | null
  /** Win% lost by the mover, 0-100. */
  loss: number
  /** Per-move accuracy, 0-100. */
  accuracy: number
  grade: Grade
  /** Top engine lines before the move. */
  lines: SanLine[]
  /** Line after the played move, starting with the opponent's reply. */
  refutation: SanLine | null
  motifs: Motif[]
  explanation: string
  depth: number
  /**
   * Live only, under a mode with an Elo cap: the move Stockfish playing at that
   * rating chose instead. Not saved; the Analyzer shows the engine's best.
   */
  capped?: { elo: number; uci: string; san: string }
}

/** A game being reviewed by the engine, or waiting its turn. */
export interface ReviewProgress {
  gameId: number
  /** Moves reviewed so far. */
  done: number
  total: number
  /** Estimated time until this game's review is done, including games ahead of it. */
  etaMs: number
  /** Games still ahead of this one in the queue. */
  ahead: number
}

export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*'

export interface GameSummary {
  id: number
  startedAt: number
  endedAt: number | null
  /** screen: watched live. pgn-import: pasted or opened PGN. chesscom, lichess: imported from the linked account on that site. */
  source: 'screen' | 'pgn-import' | 'chesscom' | 'lichess'
  playerColor: Color
  result: GameResult
  white: string | null
  black: string | null
  /** Ratings at the time of the game, when the source gave them (chess.com, PGN headers). */
  whiteElo: number | null
  blackElo: number | null
  /** The game's page on the site it was played on, if known. */
  url: string | null
  openingEco: string | null
  openingName: string | null
  accuracyWhite: number | null
  accuracyBlack: number | null
  analysisDepth: number
  hasGaps: boolean
  externalId: string | null
  /** Moves stored so far, half-moves; grows while a review runs. */
  moveCount: number
  /** Half-moves in the whole game, known for imports before their review. */
  plies: number
  /** PGN TimeControl value ("300", "180+2", "1/86400", "-"), when the source gave one. */
  timeControl: string | null
  /** The site's time class ("blitz", "rapid", "correspondence"), when the game came from or was matched to a site. */
  timeClass: string | null
  /** How the game ended, lowercase words: "resignation", "checkmate", "time". Null when unknown. */
  termination: string | null
  /** The last position: after the final move, or the start when there are no moves. */
  finalFen: string
  counts: Record<'w' | 'b', Partial<Record<Grade, number>>>
}

export interface GameDetail extends GameSummary {
  initialFen: string
  pgn: string
  moves: GradedMove[]
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
  /** Engine lines the answer relied on, shown under it. */
  evidence?: SanLine[]
  at: number
}

export type WatchState =
  | 'needs-permission'
  | 'engine-missing'
  | 'searching'
  | 'waiting-for-start'
  | 'watching'
  | 'paused'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface BoardLocation {
  /** Board rectangle in screen DIP coordinates. */
  rect: Rect
  /** Display the board is on. */
  displayId: number
  /** Which color is at the bottom of the board. */
  bottom: Color
}

export interface LiveState {
  watch: WatchState
  board: BoardLocation | null
  gameId: number | null
  playerColor: Color
  /** Current position. */
  fen: string
  /** Current eval, White's point of view. */
  eval: Score | null
  moves: GradedMove[]
}

export interface Settings {
  enginePath: string
  engineThreads: number
  engineHashMb: number
  liveMovetimeMs: number
  refineDepth: number
  badgeGrades: Grade[]
  panelSide: 'auto' | 'left' | 'right'
  /** Active mode: 'all', 'learn' or a custom mode's id. */
  modeId: string
  customModes: Mode[]
  panelSize: 'small' | 'medium' | 'large'
  /** Width the user dragged the panel to, in points; 0 means use panelSize. */
  panelWidth: number
  launchAtLogin: boolean
  /** When a game ends, the bar offers to review it. (Name kept from when it opened the Analyzer after mate.) */
  openReviewAfterMate: boolean
  askEffort: 'low' | 'medium'
  /** Linked chess.com account, or empty. */
  chesscomUsername: string
  /** Linked Lichess account, or empty. */
  lichessUsername: string
  shortcuts: Record<ShortcutAction, string>
  /** Hide Rooky from the Dock and the app switcher; it stays in the menu bar. macOS only. */
  incognito: boolean
}

export type ShortcutAction =
  | 'toggleVisibility'
  | 'askWhy'
  | 'toggleWatching'
  | 'relocate'
  | 'openAnalyzer'
  | 'prevMove'
  | 'nextMove'
  | 'scrollUp'
  | 'scrollDown'
  | 'clearChat'
  | 'togglePanel'
  | 'toggleEvalBar'
  | 'toggleBadges'
  | 'toggleHistory'
