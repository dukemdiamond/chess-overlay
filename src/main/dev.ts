import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'

/**
 * Development hooks, all off unless the environment variable is set:
 * - CHESS_OVERLAY_IMPORT=<file.pgn>   import a PGN at startup
 * - CHESS_OVERLAY_SNAPSHOT_DIR=<dir>  save PNGs of every window after a delay, then quit
 */
export function devImportPath(): string | null {
  return process.env['CHESS_OVERLAY_IMPORT'] ?? null
}

export function readDevImport(): string | null {
  const p = devImportPath()
  return p ? readFileSync(p, 'utf8') : null
}

export async function snapshotWindows(windows: Record<string, BrowserWindow | null>, delayMs: number): Promise<boolean> {
  const dir = process.env['CHESS_OVERLAY_SNAPSHOT_DIR']
  if (!dir) return false
  mkdirSync(dir, { recursive: true })
  await new Promise((r) => setTimeout(r, delayMs))
  for (const [name, win] of Object.entries(windows)) {
    if (!win || win.isDestroyed()) continue
    const img = await win.webContents.capturePage()
    writeFileSync(join(dir, `${name}.png`), img.toPNG())
  }
  return true
}
