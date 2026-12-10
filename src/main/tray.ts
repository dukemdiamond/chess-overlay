import { Menu, Tray, nativeImage, type NativeImage } from 'electron'

/** 18x18 template icon: a 3x3 checker inside a rounded square, drawn in code. */
function trayIcon(): NativeImage {
  const scale = 2
  const size = 18 * scale
  const buf = Buffer.alloc(size * size * 4)
  const inset = 2 * scale
  const cell = (size - inset * 2) / 3
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const inside = x >= inset && x < size - inset && y >= inset && y < size - inset
      if (!inside) continue
      const border =
        x < inset + scale || x >= size - inset - scale || y < inset + scale || y >= size - inset - scale
      const cx = Math.floor((x - inset) / cell)
      const cy = Math.floor((y - inset) / cell)
      const filled = border || (cx + cy) % 2 === 0
      if (filled) {
        buf[i] = 0
        buf[i + 1] = 0
        buf[i + 2] = 0
        buf[i + 3] = 255
      }
    }
  }
  const img = nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: scale })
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
  tray.setToolTip('chess-overlay')
  const refresh = (): void => {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: actions.isWatching() ? 'Pause watching' : 'Start watching', click: actions.toggleWatching },
        { label: 'Find the board again', click: actions.relocate },
        { label: 'Show or hide overlay', click: actions.toggleVisibility },
        { type: 'separator' },
        { label: 'Open Analyzer', click: actions.openAnalyzer },
        { label: 'Settings…', click: actions.openSettings },
        { type: 'separator' },
        { label: 'Quit', click: actions.quit }
      ])
    )
  }
  refresh()
  return { tray, refresh }
}
