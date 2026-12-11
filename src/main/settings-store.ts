import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { cpus } from 'node:os'
import { app, safeStorage } from 'electron'
import { defaultSettings } from '../shared/settings'
import { cleanModes, fromOldSwitches } from '../shared/modes'
import type { Settings } from '../shared/types'

interface StoredFile {
  settings: Partial<Settings>
  /** Install token for the Ask server, encrypted with safeStorage when available. */
  aiToken?: string
  bar?: { x: number; y: number }
  /** Where the user dragged the panel; unset means "next to the board". */
  panel?: { x: number; y: number }
  templates?: unknown
}

/** Settings persisted as JSON in userData. The Ask install token is encrypted with safeStorage. */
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
    // Ask used to take an Anthropic API key. It runs on Rooky's server now, so drop any saved key.
    const stored = this.data as StoredFile & { apiKey?: string }
    if (stored.apiKey) {
      delete stored.apiKey
      this.save()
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
      customModes: cleanModes(stored.customModes)
    }
  }

  set(patch: Partial<Settings>): Settings {
    this.data.settings = { ...this.data.settings, ...patch }
    this.save()
    const next = this.get()
    for (const l of this.listeners) l(next)
    return next
  }

  onChange(listener: (s: Settings) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getAiToken(): string | null {
    const t = this.data.aiToken
    if (!t) return null
    if (!t.startsWith('enc:')) return t
    try {
      return safeStorage.decryptString(Buffer.from(t.slice(4), 'base64'))
    } catch {
      return null
    }
  }

  setAiToken(token: string | null): void {
    if (!token) delete this.data.aiToken
    else if (safeStorage.isEncryptionAvailable()) this.data.aiToken = `enc:${safeStorage.encryptString(token).toString('base64')}`
    else this.data.aiToken = token
    this.save()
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
