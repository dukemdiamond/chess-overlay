import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'

/**
 * Development hooks, all off unless the environment variable is set:
 * - CHESS_OVERLAY_IMPORT=<file.pgn>   import a PGN at startup
 * - CHESS_OVERLAY_SNAPSHOT_DIR=<dir>  save PNGs of every window after a delay, then quit
 * - CHESS_OVERLAY_LOG_LIVE=1          also print the live log (always in userData/live.log) to the terminal
 * - CHESS_OVERLAY_NO_WATCH=1          don't start watching the screen at launch
 * - CHESS_OVERLAY_FAKE_SCREEN=<dir>   play the PNGs in <dir> (sorted) to the capture window instead of the screen
 * - CHESS_OVERLAY_NO_SHORTCUTS=1      don't register global shortcuts, so a test run never takes keys from other apps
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

export function fakeScreenFrames(): { urls: string[]; intervalMs: number } | undefined {
  const dir = process.env['CHESS_OVERLAY_FAKE_SCREEN']
  if (!dir) return undefined
  const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort()
  const urls = files.map((f) => `data:image/png;base64,${readFileSync(join(dir, f)).toString('base64')}`)
  return { urls, intervalMs: Number(process.env['CHESS_OVERLAY_FAKE_INTERVAL'] ?? 500) }
}
