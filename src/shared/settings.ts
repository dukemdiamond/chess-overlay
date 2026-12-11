import type { Settings, ShortcutAction } from './types'

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  toggleVisibility: 'CommandOrControl+\\',
  askWhy: 'CommandOrControl+Enter',
  toggleWatching: 'CommandOrControl+Shift+\\',
  relocate: 'CommandOrControl+Shift+L',
  openAnalyzer: 'CommandOrControl+Shift+A',
  prevMove: 'CommandOrControl+Shift+Left',
  nextMove: 'CommandOrControl+Shift+Right',
  scrollUp: 'CommandOrControl+Shift+Up',
  scrollDown: 'CommandOrControl+Shift+Down',
  clearChat: 'CommandOrControl+Shift+K',
  // ⌘⌥ rather than ⌘⇧: ⌘⇧P, ⌘⇧E and ⌘⇧G belong to editors and Finder, and these are global
  togglePanel: 'CommandOrControl+Alt+P',
  toggleEvalBar: 'CommandOrControl+Alt+E',
  toggleBadges: 'CommandOrControl+Alt+G',
  toggleHistory: 'CommandOrControl+Alt+Y'
}

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  toggleVisibility: 'Show or hide overlay',
  askWhy: 'Ask why',
  toggleWatching: 'Start or pause watching',
  relocate: 'Find the board again',
  openAnalyzer: 'Open Analyzer',
  prevMove: 'Previous move',
  nextMove: 'Next move',
  scrollUp: 'Scroll panel up',
  scrollDown: 'Scroll panel down',
  clearChat: 'Clear chat',
  togglePanel: 'Show or hide the move panel',
  toggleEvalBar: 'Show or hide the eval bar',
  toggleBadges: 'Show or hide grade badges',
  toggleHistory: 'Open or close history'
}

export function defaultSettings(cpuCount: number): Settings {
  return {
    enginePath: '',
    engineThreads: Math.max(1, cpuCount - 1),
    engineHashMb: 256,
    liveMovetimeMs: 600,
    refineDepth: 16,
    badgeGrades: [
      'brilliant',
      'great',
      'best',
      'excellent',
      'good',
      'book',
      'inaccuracy',
      'mistake',
      'miss',
      'blunder'
    ],
    panelSide: 'auto',
    modeId: 'all',
    customModes: [],
    panelSize: 'medium',
    panelWidth: 0,
    launchAtLogin: false,
    openReviewAfterMate: true,
    askEffort: 'low',
    chesscomUsername: '',
    lichessUsername: '',
    shortcuts: { ...DEFAULT_SHORTCUTS },
    incognito: false,
    hasApiKey: false
  }
}

/** Renders an Electron accelerator as key-cap labels for the current platform. */
export function acceleratorKeys(accelerator: string, platform: string): string[] {
  const mac = platform === 'darwin'
  return accelerator.split('+').map((part) => {
    switch (part) {
      case 'CommandOrControl':
      case 'CmdOrCtrl':
        return mac ? '⌘' : 'Ctrl'
      case 'Command':
      case 'Cmd':
        return '⌘'
      case 'Control':
      case 'Ctrl':
        return mac ? '⌃' : 'Ctrl'
      case 'Shift':
        return mac ? '⇧' : 'Shift'
      case 'Alt':
      case 'Option':
        return mac ? '⌥' : 'Alt'
      case 'Enter':
      case 'Return':
        return '↵'
      case 'Left':
        return '←'
      case 'Right':
        return '→'
      case 'Up':
        return '↑'
      case 'Down':
        return '↓'
      default:
        return part
    }
  })
}
