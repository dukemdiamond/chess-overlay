import type { Rect } from './types'

export const EVAL_BAR_WIDTH = 22
export const EVAL_BAR_GAP = 6
export const PANEL_WIDTH = 340
export const PANEL_WIDTHS = { small: 300, medium: 340, large: 400 } as const
export const PANEL_MIN_WIDTH = 260
export const PANEL_MAX_WIDTH = 640

/** The panel's width: the dragged width if there is one, else the size preset. */
export function panelWidthOf(s: { panelWidth?: number; panelSize: keyof typeof PANEL_WIDTHS }): number {
  const dragged = Number(s.panelWidth) || 0
  if (dragged > 0) return Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, dragged)))
  return PANEL_WIDTHS[s.panelSize] ?? PANEL_WIDTH
}

/** Mini board size inside the panel, so it grows with the panel. */
export function miniBoardOf(panelWidth: number): number {
  return Math.round(Math.min(420, Math.max(160, (panelWidth - 34) * 0.72)))
}
export const PANEL_GAP = 12
export const PANEL_MIN_HEIGHT = 520
/** The ask bar: an input row over a controls row. */
export const BAR_SIZE = { width: 740, height: 96 }
/** The bar grows up to this width when its row needs more room (a long mode name, a long status). */
export const BAR_MAX_WIDTH = 940
/** Extra height while the history list is open. */
export const BAR_HISTORY_HEIGHT = 340
export const BAR_TOP_OFFSET = 54

export interface OverlayLayout {
  overlay: Rect
  panel: Rect
  panelSide: 'left' | 'right' | 'overlap'
  /** The eval bar goes right of the board when the board touches the screen's left edge. */
  evalSide: 'left' | 'right'
}

/**
 * Places the overlay (eval bar + board) and the explanation panel around a board.
 * All rects are in screen DIP coordinates.
 */
export function computeLayout(
  board: Rect,
  workArea: Rect,
  side: 'auto' | 'left' | 'right' = 'auto',
  panelWidth: number = PANEL_WIDTH
): OverlayLayout {
  const PANEL_WIDTH = panelWidth
  const evalSide = board.x - EVAL_BAR_GAP - EVAL_BAR_WIDTH < workArea.x ? 'right' : 'left'
  const overlay: Rect = {
    x: Math.round(evalSide === 'left' ? board.x - EVAL_BAR_GAP - EVAL_BAR_WIDTH : board.x),
    y: Math.round(board.y),
    width: Math.round(board.width + EVAL_BAR_GAP + EVAL_BAR_WIDTH),
    height: Math.round(board.height)
  }

  const waRight = workArea.x + workArea.width
  const waBottom = workArea.y + workArea.height
  const rightX = overlay.x + overlay.width + PANEL_GAP
  const leftX = overlay.x - PANEL_GAP - PANEL_WIDTH
  const fitsRight = rightX + PANEL_WIDTH <= waRight
  const fitsLeft = leftX >= workArea.x

  let panelSide: OverlayLayout['panelSide']
  let x: number
  if ((side === 'right' || side === 'auto') && fitsRight) {
    panelSide = 'right'
    x = rightX
  } else if ((side === 'left' || side === 'auto') && fitsLeft) {
    panelSide = 'left'
    x = leftX
  } else if (side === 'left' && fitsRight) {
    panelSide = 'right'
    x = rightX
  } else if (side === 'right' && fitsLeft) {
    panelSide = 'left'
    x = leftX
  } else {
    panelSide = 'overlap'
    x = waRight - PANEL_WIDTH - 8
  }

  const height = Math.min(Math.max(board.height, PANEL_MIN_HEIGHT), workArea.height - 16)
  let y = board.y
  if (y + height > waBottom - 8) y = waBottom - 8 - height
  if (y < workArea.y + 8) y = workArea.y + 8

  return {
    overlay,
    panel: { x: Math.round(x), y: Math.round(y), width: PANEL_WIDTH, height: Math.round(height) },
    panelSide,
    evalSide
  }
}

/** Default bar position: top center of the display. */
export function defaultBarPosition(displayBounds: Rect): { x: number; y: number } {
  return {
    x: Math.round(displayBounds.x + (displayBounds.width - BAR_SIZE.width) / 2),
    y: Math.round(displayBounds.y + BAR_TOP_OFFSET)
  }
}

/** Converts a rect in captured-frame pixels to screen DIPs for a display. */
export function frameRectToScreen(
  rect: { x: number; y: number; size: number },
  frame: { width: number; height: number },
  displayBounds: Rect
): Rect {
  const sx = displayBounds.width / frame.width
  const sy = displayBounds.height / frame.height
  return {
    x: displayBounds.x + rect.x * sx,
    y: displayBounds.y + rect.y * sy,
    width: rect.size * sx,
    height: rect.size * sy
  }
}

/** Space kept between the bar and a board it was moved off. */
const BAR_CLEARANCE = 8

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * Where to move the bar so it doesn't cover the board, or null if it doesn't.
 * Anything under the bar can't be read off the screen, so a move made there would
 * be missed. Tries just above the board, then below, then beside it, and takes the
 * nearest spot that fits on the screen.
 */
export function barOffBoard(bar: Rect, board: Rect, workArea: Rect): { x: number; y: number } | null {
  if (!intersects(bar, board)) return null
  const fits = (r: Rect) =>
    r.x >= workArea.x && r.y >= workArea.y && r.x + r.width <= workArea.x + workArea.width && r.y + r.height <= workArea.y + workArea.height
  const clampX = (x: number) => Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - bar.width)
  const clampY = (y: number) => Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - bar.height)
  const spots = [
    { x: clampX(bar.x), y: board.y - bar.height - BAR_CLEARANCE },
    { x: clampX(bar.x), y: board.y + board.height + BAR_CLEARANCE },
    { x: board.x - bar.width - BAR_CLEARANCE - EVAL_BAR_WIDTH - EVAL_BAR_GAP, y: clampY(bar.y) },
    { x: board.x + board.width + BAR_CLEARANCE, y: clampY(bar.y) }
  ].filter((p) => fits({ ...p, width: bar.width, height: bar.height }) && !intersects({ ...p, width: bar.width, height: bar.height }, board))
  if (!spots.length) return null
  const d = (p: { x: number; y: number }) => Math.abs(p.x - bar.x) + Math.abs(p.y - bar.y)
  const best = spots.reduce((a, b) => (d(b) < d(a) ? b : a))
  return { x: Math.round(best.x), y: Math.round(best.y) }
}
