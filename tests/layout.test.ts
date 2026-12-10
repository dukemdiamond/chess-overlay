import { describe, expect, it } from 'vitest'
import { computeLayout, frameRectToScreen, PANEL_WIDTH, PANEL_WIDTHS } from '@shared/layout'

const wa = { x: 0, y: 25, width: 1512, height: 920 }

describe('computeLayout', () => {
  it('puts the eval bar left of the board and the panel on the right', () => {
    const l = computeLayout({ x: 300, y: 120, width: 640, height: 640 }, wa)
    expect(l.overlay).toEqual({ x: 272, y: 120, width: 668, height: 640 })
    expect(l.panelSide).toBe('right')
    expect(l.panel.x).toBe(952)
    expect(l.panel.width).toBe(PANEL_WIDTH)
    expect(l.panel.height).toBe(640)
  })

  it('uses the chosen panel width', () => {
    const l = computeLayout({ x: 300, y: 120, width: 640, height: 640 }, wa, 'auto', PANEL_WIDTHS.large)
    expect(l.panel.width).toBe(400)
    expect(l.panelSide).toBe('right')
  })

  it('moves the panel left when the right side is full', () => {
    const l = computeLayout({ x: 820, y: 120, width: 640, height: 640 }, wa)
    expect(l.panelSide).toBe('left')
    expect(l.panel.x + l.panel.width).toBeLessThanOrEqual(l.overlay.x)
  })

  it('overlaps the screen edge when neither side fits', () => {
    const l = computeLayout({ x: 200, y: 60, width: 1100, height: 860 }, wa)
    expect(l.panelSide).toBe('overlap')
    expect(l.panel.x + l.panel.width).toBeLessThanOrEqual(wa.width)
  })

  it('moves the eval bar right of a board at the left screen edge', () => {
    const l = computeLayout({ x: 4, y: 120, width: 640, height: 640 }, wa)
    expect(l.evalSide).toBe('right')
    expect(l.overlay.x).toBe(4)
    expect(l.panel.x).toBeGreaterThanOrEqual(l.overlay.x + l.overlay.width)
  })

  it('keeps a small board panel tall enough and on screen', () => {
    const l = computeLayout({ x: 100, y: 700, width: 300, height: 300 }, wa)
    expect(l.panel.height).toBe(520)
    expect(l.panel.y + l.panel.height).toBeLessThanOrEqual(wa.y + wa.height)
  })
})

describe('frameRectToScreen', () => {
  it('scales from captured pixels to display points', () => {
    const r = frameRectToScreen(
      { x: 600, y: 240, size: 1280 },
      { width: 3024, height: 1964 },
      { x: 0, y: 0, width: 1512, height: 982 }
    )
    expect(r).toEqual({ x: 300, y: 120, width: 640, height: 640 })
  })
})
