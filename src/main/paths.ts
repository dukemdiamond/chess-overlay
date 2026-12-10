import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'

const here = dirname(fileURLToPath(import.meta.url))

export const preloadPath = join(here, '../preload/index.cjs')

export function rendererUrl(page: string): { url?: string; file?: string } {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && dev) return { url: `${dev}/${page}.html` }
  return { file: join(here, `../renderer/${page}.html`) }
}

export function resourcesDir(): string {
  return app.isPackaged ? process.resourcesPath : join(here, '../../resources')
}
