import type { ChessComHistory, ChessComOverview } from './chesscom'
import type { LichessHistory, LichessOverview } from './lichess'
import type { TacticResult } from './tactic'
import type {
  ReviewProgress,
  Analysis,
  ChatMessage,
  GameDetail,
  GameSummary,
  GradedMove,
  LiveState,
  Score,
  Settings
} from './types'

export interface AskRequest {
  gameId: number | null
  ply: number
  question: string
}

export interface AskKey {
  gameId: number | null
  ply: number
}

/** Messages the capture window sends to main after reading a frame. */
export interface CaptureReport {
  /** Board rectangle in captured-frame pixels, or null if no board was found. */
  board: { x: number; y: number; size: number } | null
  frameWidth: number
  frameHeight: number
  /** 64 chars, a8..h1 order, FEN piece letters or '.', already oriented to the standard view. */
  placement: string | null
  /** Lowest per-square confidence in the placement, 0-1. */
  confidence: number
  /**
   * How badly each label fits each square, a8..h1, 13 per square in SQUARE_LABELS order
   * (see shared/tracker): 0 for the best fit, 1 for clearly wrong. Null without a placement.
   */
  penalty: Float32Array | null
  /** Color at the bottom of the board, once known. */
  bottom: 'w' | 'b' | null
  /** True when the app has piece templates for this board. */
  hasTemplates: boolean
}

export interface CaptureCommand {
  type: 'start' | 'stop' | 'relocate' | 'mask'
  /** Saved piece templates (start). */
  templates?: unknown
  /** Size of the captured display in DIPs (start). */
  display?: { width: number; height: number }
  /** Dev only: play these image data URLs instead of capturing the screen (start). */
  fakeFrames?: { urls: string[]; intervalMs: number }
  /** Our own windows and the grade badge, display-relative DIPs (mask). Blanked out while searching for a board and left out when reading pieces. */
  rects?: { x: number; y: number; width: number; height: number }[]
}

/** Request/response channels: renderer calls window.api.invoke(channel, ...args). */
export interface InvokeMap {
  'settings:get': { args: []; result: Settings }
  'settings:set': { args: [Partial<Settings>]; result: Settings }
  'app:info': { args: []; result: { version: string } }
  'app:copy': { args: [string]; result: void }
  'chesscom:overview': { args: [string]; result: ChessComOverview }
  /** Games from the last N months, newest first, with the ids of those already imported. */
  'chesscom:history': { args: [string, number]; result: ChessComHistory }
  /** Imports chess.com games by id (from the last history call); returns local game ids in the same order. */
  'chesscom:import': { args: [string, string[]]; result: number[] }
  'lichess:overview': { args: [string]; result: LichessOverview }
  /** Games from the last N months, newest first, with the ids of those already imported. */
  'lichess:history': { args: [string, number]; result: LichessHistory }
  /** Imports Lichess games by id (from the last history call); returns local game ids in the same order. */
  'lichess:import': { args: [string, string[]]; result: number[] }
  'window:openUrl': { args: [string]; result: void }
  'live:get': { args: []; result: LiveState }
  'live:toggle': { args: []; result: void }
  'live:relocate': { args: []; result: void }
  'live:openScreenSettings': { args: []; result: void }
  'games:list': { args: []; result: GameSummary[] }
  'games:progress': { args: []; result: ReviewProgress[] }
  'games:get': { args: [number]; result: GameDetail | null }
  'games:importPgn': { args: [string]; result: number[] }
  'games:delete': { args: [number]; result: void }
  'games:setResult': { args: [number, GameDetail['result']]; result: void }
  'games:exportPgn': { args: [number]; result: string }
  /** Looks a finished live game up in the linked chess.com account, once per game. True if names were found. */
  'games:findPlayers': { args: [number]; result: boolean }
  'engine:analyse': { args: [string, { depth?: number; multipv?: number }]; result: Analysis }
  'engine:status': { args: []; result: { available: boolean; name: string; path: string | null } }
  /** Same as the Ask shortcut: open the panel and ask "Why?" about the selected move. */
  'ask:why': { args: []; result: void }
  /** Looks for a tactic in the current live position. */
  'tactic:find': { args: []; result: TacticResult | null }
  /**
   * Lights up a square on the real board: the given one, or the square of the piece
   * Stockfish would move (at the mode's Elo cap, if set). Null clears it.
   */
  'hint:show': { args: [square?: string | null]; result: { square: string; san: string } | null }
  'hint:clear': { args: []; result: void }
  /** Opens the panel and asks this question about the selected move. */
  'ask:question': { args: [string]; result: void }
  'ask:send': { args: [AskRequest]; result: void }
  'ask:history': { args: [AskKey]; result: ChatMessage[] }
  'ask:clear': { args: [AskKey]; result: void }
  'window:openAnalyzer': { args: [{ gameId?: number; view?: 'settings' | 'chesscom' }?]; result: void }
  'window:toggleVisibility': { args: []; result: void }
  'window:closeAnalyzer': { args: []; result: void }
  'window:setPanelExpanded': { args: [boolean]; result: void }
  'window:resetPanel': { args: []; result: void }
  'window:resizePanel': { args: [{ width: number; edge: 'left' | 'right'; done: boolean }]; result: void }
  /** Size of the bar window: the card plus room for history or hover labels, and the width its row needs. */
  'window:setBarHeight': { args: [height: number, width?: number]; result: void }
}

/** Events main pushes to renderers: window.api.on(channel, handler). */
export interface EventMap {
  'live:state': LiveState
  'settings:changed': Settings
  'live:move': { gameId: number | null; move: GradedMove }
  'live:eval': { fen: string; eval: Score; depth: number }
  'live:select': { ply: number }
  'games:changed': void
  /** Reviews running or waiting, sent as they move along. */
  'games:review': ReviewProgress[]
  'ask:chunk': AskKey & { text: string }
  'ask:status': AskKey & { status: string }
  'ask:done': AskKey & { message: ChatMessage }
  'ask:error': AskKey & { error: string }
  'ask:cleared': AskKey
  /** Ask about the selected move; no question means the default "why" question. */
  'ask:trigger': { question?: string }
  /** Toggle the history list in the bar. */
  'bar:history': void
  /** Short message the bar shows for a few seconds. */
  'bar:notice': { text: string }
  /** A game ended: the bar offers to review it. Null takes the offer away. */
  'bar:review': { gameId: number | null }
  'panel:scroll': { direction: 'up' | 'down' }
  'analyzer:open': { gameId?: number; view?: 'settings' | 'chesscom' }
  'capture:command': CaptureCommand
  /** Which side of the board the overlay draws the eval bar on. */
  'overlay:layout': { evalSide: 'left' | 'right' }
  /** The hint square to light up while the board shows `fen`, or null. */
  'overlay:hint': { fen: string; square: string } | null
}

/** One-way messages from renderers to main. */
export interface SendMap {
  'capture:report': CaptureReport
  'capture:error': string
  /** Piece templates learned from a starting position, to be saved. */
  'capture:templates': unknown
  'panel:select': { ply: number }
  /** Where the overlay draws the grade badge, in overlay-window DIPs, or null. Capture ignores it. */
  'overlay:badge': { x: number; y: number; size: number } | null
  /** Where the hint highlight is drawn, in overlay-window DIPs, so capture ignores it. */
  'overlay:hintMask': { x: number; y: number; size: number } | null
}

export type InvokeChannel = keyof InvokeMap
export type EventChannel = keyof EventMap
export type SendChannel = keyof SendMap

export interface Api {
  invoke<C extends InvokeChannel>(channel: C, ...args: InvokeMap[C]['args']): Promise<InvokeMap[C]['result']>
  on<C extends EventChannel>(channel: C, handler: (payload: EventMap[C]) => void): () => void
  send<C extends SendChannel>(channel: C, payload: SendMap[C]): void
  platform: NodeJS.Platform
}

export const INVOKE_CHANNELS: InvokeChannel[] = [
  'settings:get',
  'settings:set',
  'app:info',
  'app:copy',
  'chesscom:overview',
  'chesscom:history',
  'chesscom:import',
  'lichess:overview',
  'lichess:history',
  'lichess:import',
  'window:openUrl',
  'live:get',
  'live:toggle',
  'live:relocate',
  'live:openScreenSettings',
  'games:list',
  'games:progress',
  'games:get',
  'games:importPgn',
  'games:delete',
  'games:setResult',
  'games:exportPgn',
  'games:findPlayers',
  'engine:analyse',
  'engine:status',
  'tactic:find',
  'hint:show',
  'hint:clear',
  'ask:why',
  'ask:question',
  'ask:send',
  'ask:history',
  'ask:clear',
  'window:openAnalyzer',
  'window:toggleVisibility',
  'window:closeAnalyzer',
  'window:setPanelExpanded',
  'window:resetPanel',
  'window:resizePanel',
  'window:setBarHeight'
]

export const EVENT_CHANNELS: EventChannel[] = [
  'live:state',
  'settings:changed',
  'live:move',
  'live:eval',
  'live:select',
  'games:changed',
  'games:review',
  'ask:chunk',
  'ask:status',
  'ask:done',
  'ask:error',
  'ask:cleared',
  'ask:trigger',
  'bar:history',
  'bar:notice',
  'bar:review',
  'panel:scroll',
  'analyzer:open',
  'capture:command',
  'overlay:layout',
  'overlay:hint'
]

export const SEND_CHANNELS: SendChannel[] = ['capture:report', 'capture:error', 'capture:templates', 'panel:select', 'overlay:badge', 'overlay:hintMask']
