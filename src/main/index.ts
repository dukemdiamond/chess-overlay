import { app, ipcMain, globalShortcut } from 'electron'
import { SettingsStore } from './settings-store'
import { WindowManager } from './windows'
import { registerShortcuts, type ShortcutHandlers } from './shortcuts'
import { createTray } from './tray'
import type { InvokeChannel, InvokeMap } from '../shared/ipc'

function handle<C extends InvokeChannel>(
  channel: C,
  fn: (...args: InvokeMap[C]['args']) => InvokeMap[C]['result'] | Promise<InvokeMap[C]['result']>
): void {
  ipcMain.handle(channel, (_e, ...args) => fn(...(args as InvokeMap[C]['args'])))
}

if (!app.requestSingleInstanceLock()) app.quit()

app.whenReady().then(() => {
  const settings = new SettingsStore()
  const windows = new WindowManager(settings)
  windows.createAll()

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
  settings.onChange(applyShortcuts)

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
  handle('window:openAnalyzer', (payload) => windows.openAnalyzer(payload ?? {}))
  handle('window:toggleVisibility', () => {
    windows.toggleVisibility()
  })
  handle('window:setPanelExpanded', (expanded) => windows.setPanelExpanded(expanded))

  app.on('activate', () => windows.openAnalyzer())
})

app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  // Overlay windows stay alive; quitting happens from the tray.
})
