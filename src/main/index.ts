import { app, ipcMain, globalShortcut } from 'electron'
import { join } from 'node:path'
import { SettingsStore } from './settings-store'
import { WindowManager } from './windows'
import { registerShortcuts, type ShortcutHandlers } from './shortcuts'
import { createTray } from './tray'
import { Repo } from './db/repo'
import { EngineManager, findEngine } from './engine/manager'
import { GameService } from './games'
import { resourcesDir } from './paths'
import { readDevImport, snapshotWindows } from './dev'
import type { InvokeChannel, InvokeMap } from '../shared/ipc'

function handle<C extends InvokeChannel>(
  channel: C,
  fn: (...args: InvokeMap[C]['args']) => InvokeMap[C]['result'] | Promise<InvokeMap[C]['result']>
): void {
  ipcMain.handle(channel, (_e, ...args) => fn(...(args as InvokeMap[C]['args'])))
}

if (process.env['CHESS_OVERLAY_USER_DATA']) app.setPath('userData', process.env['CHESS_OVERLAY_USER_DATA'])
if (!app.requestSingleInstanceLock()) app.quit()

app.whenReady().then(() => {
  const settings = new SettingsStore()
  const repo = new Repo(join(app.getPath('userData'), 'chess.db'))
  const windows = new WindowManager(settings)
  windows.createAll()

  const enginePath = (): string | null => findEngine(settings.get().enginePath, resourcesDir())
  const engine = new EngineManager(() => {
    const path = enginePath()
    const s = settings.get()
    return path ? { path, threads: s.engineThreads, hashMb: s.engineHashMb } : null
  })
  void engine.ensureStarted()

  let notifyTimer: NodeJS.Timeout | null = null
  const notifyGames = (): void => {
    if (notifyTimer) return
    notifyTimer = setTimeout(() => {
      notifyTimer = null
      windows.broadcast('games:changed', undefined)
    }, 150)
  }
  const games = new GameService(repo, engine, notifyGames, () => settings.get().refineDepth)

  let watching = false

  const handlers: ShortcutHandlers = {
    toggleVisibility: () => windows.toggleVisibility(),
    askWhy: () => windows.sendTo('panel', 'ask:trigger', { question: 'Why?' }),
    toggleWatching: () => {
      watching = !watching
      tray.refresh()
    },
    relocate: () => undefined,
    openAnalyzer: () => windows.openAnalyzer(),
    prevMove: () => undefined,
    nextMove: () => undefined,
    scrollUp: () => windows.sendTo('panel', 'panel:scroll', { direction: 'up' }),
    scrollDown: () => windows.sendTo('panel', 'panel:scroll', { direction: 'down' }),
    clearChat: () => undefined
  }

  const applyShortcuts = (): void => {
    const failed = registerShortcuts(settings.get().shortcuts, handlers)
    if (failed.length) console.warn('could not register shortcuts:', failed.join(', '))
  }
  applyShortcuts()

  let lastEngineKey = ''
  settings.onChange((s) => {
    applyShortcuts()
    app.setLoginItemSettings({ openAtLogin: s.launchAtLogin })
    const key = `${s.enginePath}|${s.engineThreads}|${s.engineHashMb}`
    if (key !== lastEngineKey) {
      lastEngineKey = key
      void engine.reconfigure()
    }
    windows.place()
  })

  const tray = createTray({
    isWatching: () => watching,
    toggleWatching: handlers.toggleWatching,
    relocate: handlers.relocate,
    openAnalyzer: () => windows.openAnalyzer(),
    openSettings: () => windows.openAnalyzer({ view: 'settings' }),
    toggleVisibility: handlers.toggleVisibility,
    quit: () => app.quit()
  })

  handle('settings:get', () => settings.get())
  handle('settings:set', (patch) => settings.set(patch))
  handle('settings:setApiKey', (key) => settings.setApiKey(key))

  handle('games:list', () => repo.listGames())
  handle('games:get', (id) => repo.getGame(id))
  handle('games:importPgn', (text) => games.importPgn(text))
  handle('games:delete', (id) => {
    repo.deleteGame(id)
    notifyGames()
  })
  handle('games:setResult', (id, result) => games.setResult(id, result))
  handle('games:exportPgn', (id) => games.exportPgn(id))

  handle('engine:analyse', (fen, opts) =>
    engine.analyse(fen, { depth: opts.depth ?? 18, multipv: opts.multipv ?? 3, priority: 'interactive' })
  )
  handle('engine:status', async () => {
    const ok = await engine.reconfigure()
    return { available: ok, name: engine.engineName, path: enginePath() }
  })

  handle('window:openAnalyzer', (payload) => windows.openAnalyzer(payload ?? {}))
  handle('window:toggleVisibility', () => {
    windows.toggleVisibility()
  })
  handle('window:setPanelExpanded', (expanded) => windows.setPanelExpanded(expanded))

  app.on('activate', () => windows.openAnalyzer())
  if (!app.getLoginItemSettings().wasOpenedAtLogin) windows.openAnalyzer()

  const devPgn = readDevImport()
  if (devPgn) games.importPgn(devPgn)
  const snapDelay = Number(process.env['CHESS_OVERLAY_SNAPSHOT_DELAY'] ?? 6000)
  void snapshotWindows({ analyzer: windows.analyzer, bar: windows.bar, panel: windows.panel, overlay: windows.overlay }, snapDelay).then(
    (done) => done && app.quit()
  )
  app.on('before-quit', () => {
    games.stop()
    engine.shutdown()
    repo.close()
  })
})

app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  // Overlay windows stay alive; quitting happens from the tray.
})
