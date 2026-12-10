import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { cpus } from 'node:os'
import { app, safeStorage } from 'electron'
import { defaultSettings } from '../shared/settings'
import { cleanModes, fromOldSwitches } from '../shared/modes'
import type { Settings } from '../shared/types'

interface StoredFile {
  settings: Partial<Settings>
  apiKey?: string
  bar?: { x: number; y: number }
  /** Where the user dragged the panel; unset means "next to the board". */
  panel?: { x: number; y: number }
  templates?: unknown
}

/** Settings persisted as JSON in userData. The API key is encrypted with safeStorage. */
export class SettingsStore {
  private file: string
  private data: StoredFile
  private listeners = new Set<(s: Settings) => void>()

  constructor(file = join(app.getPath('userData'), 'settings.json')) {
    this.file = file
    try {
      this.data = JSON.parse(readFileSync(file, 'utf8')) as StoredFile
    } catch {
      this.data = { settings: {} }
    }
    const old = this.data.settings as Record<string, unknown>
    if ('showPanel' in old || 'showEvalBar' in old || 'showBadges' in old) {
      const modes = 'modeId' in old ? null : fromOldSwitches(old)
      delete old['showPanel']
      delete old['showEvalBar']
      delete old['showBadges']
      if (modes) Object.assign(old, modes)
    }
  }

  get(): Settings {
    const base = defaultSettings(cpus().length)
    const stored = this.data.settings
    return {
      ...base,
      ...stored,
      shortcuts: { ...base.shortcuts, ...(stored.shortcuts ?? {}) },
      customModes: cleanModes(stored.customModes),
      hasApiKey: Boolean(this.data.apiKey) || Boolean(process.env['ANTHROPIC_API_KEY'])
    }
  }

  set(patch: Partial<Settings>): Settings {
    const { hasApiKey: _ignored, ...rest } = patch
    this.data.settings = { ...this.data.settings, ...rest }
    this.save()
    const next = this.get()
    for (const l of this.listeners) l(next)
    return next
  }

  onChange(listener: (s: Settings) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setApiKey(key: string | null): Settings {
    if (!key) delete this.data.apiKey
    else if (safeStorage.isEncryptionAvailable()) {
      this.data.apiKey = safeStorage.encryptString(key).toString('base64')
    } else {
      throw new Error('Secure storage is not available on this system')
    }
    this.save()
    return this.get()
  }

  getApiKey(): string | null {
    if (this.data.apiKey) {
      try {
        return safeStorage.decryptString(Buffer.from(this.data.apiKey, 'base64'))
      } catch {
        return null
      }
    }
    return process.env['ANTHROPIC_API_KEY'] ?? null
  }

  getBarPosition(): { x: number; y: number } | undefined {
    return this.data.bar
  }

  setBarPosition(pos: { x: number; y: number }): void {
    this.data.bar = pos
    this.save()
  }

  getPanelPosition(): { x: number; y: number } | undefined {
    return this.data.panel
  }

  setPanelPosition(pos: { x: number; y: number } | undefined): void {
    if (pos) this.data.panel = pos
    else delete this.data.panel
    this.save()
  }

  getTemplates<T>(): T | undefined {
    return this.data.templates as T | undefined
  }

  setTemplates(templates: unknown): void {
    this.data.templates = templates
    this.save()
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.data, null, 2))
  }
}
