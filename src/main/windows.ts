import { BrowserWindow, powerMonitor, screen, type BrowserWindowConstructorOptions } from 'electron'
import { preloadPath, rendererUrl } from './paths'
import { BAR_HISTORY_HEIGHT, BAR_MAX_WIDTH, BAR_SIZE, PANEL_MAX_WIDTH, PANEL_MIN_HEIGHT, PANEL_MIN_WIDTH, PANEL_WIDTH, barOffBoard, computeLayout, defaultBarPosition, panelWidthOf } from '../shared/layout'
import { activeMode } from '../shared/modes'
import type { EventChannel, EventMap } from '../shared/ipc'
import type { BoardLocation, Settings } from '../shared/types'
import type { SettingsStore } from './settings-store'

type Page = 'bar' | 'overlay' | 'panel' | 'analyzer' | 'capture'

const floating: BrowserWindowConstructorOptions = {
  frame: false,
  transparent: true,
  resizable: false,
  movable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  skipTaskbar: true,
  hasShadow: false,
  show: false,
  backgroundColor: '#00000000',
  // an NSPanel floats over full-screen apps without hiding the Dock icon
  ...(process.platform === 'darwin' ? { type: 'panel' } : {})
}

function load(win: BrowserWindow, page: Page): void {
  const target = rendererUrl(page)
  if (target.url) void win.loadURL(target.url)
  else if (target.file) void win.loadFile(target.file)
}

function webPreferences(extra: BrowserWindowConstructorOptions['webPreferences'] = {}) {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    ...extra
  }
}

/** The bar follows you to every desktop. */
function pinOnTop(win: BrowserWindow): void {
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
}

/**
 * The eval bar and panel stay on the desktop where the board was found, so
 * switching desktops leaves them behind. They can still sit over a full-screen
 * browser.
 */
function pinToBoard(win: BrowserWindow): void {
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(false, { visibleOnFullScreen: true, skipTransformProcessType: true })
}

/**
 * Reloads a window whose page crashed or hung. A crashed transparent window
 * draws nothing and lets clicks through, so it looks like it vanished.
 */
function recoverOnCrash(win: BrowserWindow, page: Page): void {
  let lastReload = 0
  const reload = (why: string) => {
    if (win.isDestroyed() || Date.now() - lastReload < 3000) return
    lastReload = Date.now()
    console.warn(`[windows] reloading ${page}: ${why}`)
    load(win, page)
  }
  win.webContents.on('render-process-gone', (_e, d) => reload(d.reason))
  win.on('unresponsive', () => reload('unresponsive'))
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) setTimeout(() => reload(desc), 1000)
  })
}

/** Makes a transparent window draw again; macOS sometimes leaves it blank after sleep or a display change. */
function repaint(win: BrowserWindow): void {
  if (win.isDestroyed() || !win.isVisible()) return
  const b = win.getBounds()
  win.setBounds({ ...b, height: b.height + 1 })
  win.setBounds(b)
}

/**
 * Shows a floating window without focusing it. A transparent window shown again
 * can come back blank on macOS, so ask for a fresh paint once it is up.
 */
function reveal(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isVisible()) return
  win.showInactive()
  for (const ms of [60, 300]) {
    setTimeout(() => {
      if (!win.isDestroyed() && win.isVisible()) win.webContents.invalidate()
    }, ms)
  }
}

/** Moves a rect so at least its top 44 px stay on some display. */
function clampToDisplays(pos: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
  const d = screen.getDisplayMatching({ x: Math.round(pos.x), y: Math.round(pos.y), width, height }).workArea
  return {
    x: Math.min(Math.max(pos.x, d.x - width + 80), d.x + d.width - 80),
    y: Math.min(Math.max(pos.y, d.y), d.y + d.height - 44)
  }
}

/** Owns every window and keeps the overlay surfaces placed around the board. */
export class WindowManager {
  bar!: BrowserWindow
  overlay!: BrowserWindow
  panel!: BrowserWindow
  capture!: BrowserWindow
  analyzer: BrowserWindow | null = null

  private hidden = false
  private board: BoardLocation | null = null
  private panelExpanded = true
  private panelShown = false
  private draggingPanel = false
  /** Width while the user drags a panel edge; saved to settings when they let go. */
  private resizeWidth: number | null = null
  /** Last position we gave the panel, to tell our own moves from the user's. */
  private lastPanelPos: { x: number; y: number } | null = null
  private panelHeight = PANEL_MIN_HEIGHT
  private analyzerFocused = false
  /** Called when the Analyzer comes up, and when it closes or is minimized. */
  onAnalyzer: (up: boolean) => void = () => undefined
  private evalSide: 'left' | 'right' = 'left'

  constructor(private settings: SettingsStore) {}

  createAll(): void {
    this.capture = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      webPreferences: webPreferences({ backgroundThrottling: false })
    })
    load(this.capture, 'capture')

    const display = screen.getPrimaryDisplay()
    const saved = this.settings.getBarPosition()
    const barPos = saved ? clampToDisplays(saved, BAR_SIZE.width, BAR_SIZE.height) : defaultBarPosition(display.bounds)
    this.bar = new BrowserWindow({
      ...floating,
      ...BAR_SIZE,
      ...barPos,
      movable: true,
      focusable: true,
      webPreferences: webPreferences()
    })
    pinOnTop(this.bar)
    load(this.bar, 'bar')
    recoverOnCrash(this.bar, 'bar')
    this.bar.once('ready-to-show', () => this.bar.showInactive())
    this.bar.on('moved', () => {
      const [x, y] = this.bar.getPosition()
      this.settings.setBarPosition({ x, y })
    })

    this.overlay = new BrowserWindow({
      ...floating,
      focusable: false,
      width: 400,
      height: 400,
      webPreferences: webPreferences()
    })
    this.overlay.setIgnoreMouseEvents(true)
    pinToBoard(this.overlay)
    load(this.overlay, 'overlay')
    this.overlay.webContents.on('did-finish-load', () => this.overlay.webContents.send('overlay:layout', { evalSide: this.evalSide }))
    recoverOnCrash(this.overlay, 'overlay')

    this.panel = new BrowserWindow({
      ...floating,
      movable: true,
      focusable: true,
      width: PANEL_WIDTH,
      height: 520,
      webPreferences: webPreferences()
    })
    pinToBoard(this.panel)
    load(this.panel, 'panel')
    recoverOnCrash(this.panel, 'panel')
    // Dragging the header moves the panel; remember where the user put it.
    this.panel.on('will-move', () => (this.draggingPanel = true))
    this.panel.on('moved', () => {
      this.draggingPanel = false
      const [x, y] = this.panel.getPosition()
      if (this.lastPanelPos && Math.abs(this.lastPanelPos.x - x) < 2 && Math.abs(this.lastPanelPos.y - y) < 2) return
      this.lastPanelPos = { x, y }
      this.settings.setPanelPosition({ x, y })
    })

    recoverOnCrash(this.capture, 'capture')

    const redraw = () => {
      for (const w of [this.bar, this.overlay, this.panel]) repaint(w)
      this.place()
    }
    screen.on('display-metrics-changed', redraw)
    screen.on('display-removed', redraw)
    screen.on('display-added', redraw)
    powerMonitor.on('resume', () => setTimeout(redraw, 500))
    powerMonitor.on('unlock-screen', () => setTimeout(redraw, 500))
  }

  openAnalyzer(payload: EventMap['analyzer:open'] = {}): void {
    if (this.analyzer && !this.analyzer.isDestroyed()) {
      if (this.analyzer.isMinimized()) this.analyzer.restore()
      this.analyzer.show()
      this.analyzer.focus()
      this.analyzer.webContents.send('analyzer:open', payload)
      return
    }
    this.analyzer = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 960,
      minHeight: 640,
      show: false,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 16 },
      webPreferences: webPreferences()
    })
    load(this.analyzer, 'analyzer')
    this.analyzer.once('ready-to-show', () => {
      this.analyzer?.show()
      this.analyzer?.webContents.send('analyzer:open', payload)
    })
    // The bar, panel and eval bar step aside while the Analyzer is open, and come
    // back when it closes or is minimized.
    const update = () => {
      const a = this.analyzer
      this.setAnalyzerUp(Boolean(a && !a.isDestroyed() && a.isVisible() && !a.isMinimized()))
    }
    for (const e of ['show', 'hide', 'minimize', 'restore', 'focus'] as const) this.analyzer.on(e as 'show', update)
    this.analyzer.on('closed', () => {
      this.analyzer = null
      this.setAnalyzerUp(false)
    })
  }

  /** True while the Analyzer is on screen (open and not minimized). */
  get analyzerUp(): boolean {
    return this.analyzerFocused
  }

  private setAnalyzerUp(up: boolean): void {
    const changed = up !== this.analyzerFocused
    this.analyzerFocused = up
    this.place()
    if (changed) this.onAnalyzer(up)
  }

  setBoard(board: BoardLocation | null): void {
    const found = !this.board && board
    this.board = board
    // A board found again may be on another desktop: show the panel there, not where it was.
    if (found && this.panel.isVisible()) this.panel.hide()
    this.place()
  }

  /**
   * Grows the bar downwards (history list, hover labels) or shrinks it back, and
   * widens it when its row needs more room. Width changes keep the bar's center.
   */
  setBarHeight(height: number, width?: number): void {
    const h = Math.round(Math.min(Math.max(Number(height) || 0, BAR_SIZE.height), BAR_SIZE.height + BAR_HISTORY_HEIGHT + 40))
    const b = this.bar.getBounds()
    const w = Math.round(Math.min(Math.max(Number(width) || BAR_SIZE.width, BAR_SIZE.width), BAR_MAX_WIDTH))
    const x = w === b.width ? b.x : Math.round(b.x + (b.width - w) / 2)
    this.bar.setBounds({ x, y: b.y, width: w, height: h })
  }

  /** Closes the Analyzer; the bar and panel come back. */
  closeAnalyzer(): void {
    if (this.analyzer && !this.analyzer.isDestroyed()) this.analyzer.close()
  }

  /** Brings everything back if the overlay was hidden. */
  showAll(): void {
    if (this.hidden) this.toggleVisibility()
  }

  setPanelExpanded(expanded: boolean): void {
    this.panelExpanded = expanded
    this.place()
  }

  toggleVisibility(): boolean {
    this.hidden = !this.hidden
    if (this.hidden) {
      this.bar.hide()
      this.overlay.hide()
      this.panel.hide()
    } else {
      this.bar.showInactive()
      this.place()
    }
    return !this.hidden
  }

  get visible(): boolean {
    return !this.hidden
  }

  /**
   * Drag on one of the panel's side edges. The other edge stays put when the user
   * has placed the panel; next to the board, the layout keeps it beside the board.
   */
  resizePanel(width: number, edge: 'left' | 'right', done: boolean): void {
    const w = Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Number(width) || PANEL_WIDTH)))
    const saved = this.settings.getPanelPosition()
    if (saved && !this.panel.isDestroyed()) {
      const b = this.panel.getBounds()
      const x = edge === 'left' ? b.x + b.width - w : b.x
      this.lastPanelPos = { x, y: b.y }
      this.panel.setBounds({ x, y: b.y, width: w, height: b.height })
      if (done && x !== saved.x) this.settings.setPanelPosition({ x, y: b.y })
    }
    this.resizeWidth = done ? null : w
    if (done) this.settings.set({ panelWidth: w })
    else if (!saved) this.place()
  }

  /** Forgets the dragged position so the panel sits next to the board again. */
  resetPanel(): void {
    this.settings.setPanelPosition(undefined)
    this.place()
  }

  /** Hides the panel until the next board is found; used when watching stops. */
  hidePanel(): void {
    this.panelShown = false
    this.place()
  }

  /**
   * Keeps the overlay on the board and the panel next to it (or where the user
   * dragged it). Both hide while there's no board.
   */
  place(): void {
    if (this.hidden) return
    if (this.analyzerFocused) {
      this.overlay.hide()
      this.panel.hide()
      this.bar.hide()
      return
    }
    if (!this.bar.isVisible()) this.bar.showInactive()
    const s: Settings = this.settings.get()
    let auto: { x: number; y: number } | null = null
    let display = screen.getDisplayNearestPoint(this.bar.getBounds())
    if (this.board) {
      display =
        screen.getAllDisplays().find((d) => d.id === this.board?.displayId) ?? screen.getDisplayMatching(this.board.rect)
      const layout = computeLayout(this.board.rect, display.workArea, s.panelSide, this.resizeWidth ?? panelWidthOf(s))
      this.overlay.setBounds(layout.overlay)
      if (layout.evalSide !== this.evalSide) {
        this.evalSide = layout.evalSide
        this.overlay.webContents.send('overlay:layout', { evalSide: layout.evalSide })
      }
      reveal(this.overlay)
      // the bar must not cover the board: pieces under it can't be read
      const bar = this.bar.getBounds()
      const off = barOffBoard({ ...bar, height: BAR_SIZE.height }, this.board.rect, display.workArea)
      if (off) this.bar.setPosition(off.x, off.y)
      auto = { x: layout.panel.x, y: layout.panel.y }
      this.panelHeight = layout.panel.height
      this.panelShown = true
    } else {
      // No board, no panel: it only comes back with one. The live service already
      // waits a few seconds before it calls a board gone, so a brief cover doesn't flicker it.
      this.overlay.hide()
      this.panelShown = false
    }

    if (!this.panelShown || !activeMode(s).view.panel) {
      this.panel.hide()
      return
    }
    if (this.draggingPanel) return
    const saved = this.settings.getPanelPosition()
    const height = this.panelExpanded ? this.panelHeight : 44
    const width = this.resizeWidth ?? panelWidthOf(s)
    let pos = saved ?? auto ?? this.lastPanelPos ?? { x: display.workArea.x + display.workArea.width - width - 16, y: display.workArea.y + 80 }
    pos = clampToDisplays(pos, width, height)
    this.lastPanelPos = pos
    this.panel.setBounds({ x: Math.round(pos.x), y: Math.round(pos.y), width, height: Math.round(height) })
    reveal(this.panel)
  }

  /** Repaints the overlay and panel, after a change to what they show. */
  invalidate(): void {
    for (const w of [this.overlay, this.panel]) {
      if (!w.isDestroyed() && w.isVisible()) setTimeout(() => !w.isDestroyed() && w.webContents.invalidate(), 60)
    }
  }

  broadcast<C extends EventChannel>(channel: C, payload: EventMap[C]): void {
    for (const win of [this.bar, this.overlay, this.panel, this.analyzer]) {
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
    }
  }

  sendTo<C extends EventChannel>(page: Page, channel: C, payload: EventMap[C]): void {
    const win = page === 'analyzer' ? this.analyzer : this[page]
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
}
