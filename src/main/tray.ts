import { Menu, Tray, nativeImage, type NativeImage } from 'electron'
import tray1x from '../../resources/icons/trayTemplate.png?inline'
import tray2x from '../../resources/icons/trayTemplate@2x.png?inline'
import logo from '../../resources/icons/logo.png?inline'

/**
 * The rook, as a menu-bar template image so macOS tints it for light and dark bars.
 * Windows and Linux don't tint, and a black rook vanishes on a dark taskbar, so they get the app icon.
 */
function trayIcon(): NativeImage {
  if (process.platform !== 'darwin') return nativeImage.createFromDataURL(logo).resize({ width: 32, height: 32, quality: 'best' })
  const img = nativeImage.createFromDataURL(tray1x)
  img.addRepresentation({ scaleFactor: 2, dataURL: tray2x })
  img.setTemplateImage(true)
  return img
}

export interface TrayActions {
  isWatching: () => boolean
  toggleWatching: () => void
  relocate: () => void
  openAnalyzer: () => void
  openSettings: () => void
  toggleVisibility: () => void
  quit: () => void
}

export function createTray(actions: TrayActions): { tray: Tray; refresh: () => void } {
  const tray = new Tray(trayIcon())
  tray.setToolTip('Rooky')
  const refresh = (): void => {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: actions.isWatching() ? 'Pause watching' : 'Start watching', click: actions.toggleWatching },
        { label: 'Find the board again', click: actions.relocate },
        { label: 'Show or hide overlay', click: actions.toggleVisibility },
        { type: 'separator' },
        { label: 'Open Analyzer', click: actions.openAnalyzer },
        { label: 'Settings', click: actions.openSettings },
        { type: 'separator' },
        { label: 'Quit', click: actions.quit }
      ])
    )
  }
  refresh()
  return { tray, refresh }
}
