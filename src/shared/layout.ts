import type { Rect } from './types'

export const EVAL_BAR_WIDTH = 22
export const EVAL_BAR_GAP = 6
export const PANEL_WIDTH = 340
export const PANEL_WIDTHS = { small: 300, medium: 340, large: 400 } as const
export const PANEL_GAP = 12
export const PANEL_MIN_HEIGHT = 520
/** The ask bar: an input row over a controls row. */
export const BAR_SIZE = { width: 620, height: 96 }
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

/** Default bar position: top centre of the display. */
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
