import { BrowserWindow, screen, type BrowserWindowConstructorOptions } from 'electron'
import { preloadPath, rendererUrl } from './paths'
import { BAR_SIZE, computeLayout, defaultBarPosition } from '../shared/layout'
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
  backgroundColor: '#00000000'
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

function pinOnTop(win: BrowserWindow): void {
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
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
    const barPos = this.settings.getBarPosition() ?? defaultBarPosition(display.bounds)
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
    pinOnTop(this.overlay)
    load(this.overlay, 'overlay')

    this.panel = new BrowserWindow({
      ...floating,
      focusable: true,
      width: 340,
      height: 520,
      webPreferences: webPreferences()
    })
    pinOnTop(this.panel)
    load(this.panel, 'panel')

    screen.on('display-metrics-changed', () => this.place())
    screen.on('display-removed', () => this.place())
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
    this.analyzer.on('closed', () => (this.analyzer = null))
  }

  setBoard(board: BoardLocation | null): void {
    this.board = board
    this.place()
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

  /** Positions overlay and panel around the board, or hides them when there is no board. */
  place(): void {
    if (this.hidden) return
    const s: Settings = this.settings.get()
    if (!this.board) {
      this.overlay.hide()
      this.panel.hide()
      return
    }
    const display =
      screen.getAllDisplays().find((d) => d.id === this.board?.displayId) ??
      screen.getDisplayMatching(this.board.rect)
    const layout = computeLayout(this.board.rect, display.workArea, s.panelSide)
    this.overlay.setBounds(layout.overlay)
    this.overlay.showInactive()
    if (this.panelExpanded) {
      this.panel.setBounds(layout.panel)
    } else {
      this.panel.setBounds({ ...layout.panel, height: 44 })
    }
    this.panel.showInactive()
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
