import { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, ipcMain, powerSaveBlocker, screen, session, shell, systemPreferences, type Display } from 'electron'
import { join } from 'node:path'
import { SettingsStore } from './settings-store'
import { LiveLog } from './livelog'
import { CappedEngine } from './engine/capped'
import { ChessComClient, PlayerLookup } from './chesscom'
import { LichessClient, lichessLookup } from './lichess'
import type { LichessGame } from '../shared/lichess'
import { activeMode, eloCapOf, setViewOption } from '../shared/modes'
import type { ChessComGame } from '../shared/chesscom'
import { Chess } from 'chess.js'
import { readTactic } from '../shared/tactic'
import { WindowManager } from './windows'
import { registerShortcuts, type ShortcutHandlers } from './shortcuts'
import { createTray } from './tray'
import { Repo } from './db/repo'
import { EngineManager, findEngine } from './engine/manager'
import { GameService } from './games'
import { LiveService } from './live'
import { AskService } from './ask'
import { aiUrl } from './ai'
import { resourcesDir } from './paths'
import { fakeScreenFrames, readDevImport, snapshotWindows } from './dev'
import type { InvokeChannel, InvokeMap, SendChannel, SendMap } from '../shared/ipc'

/** Set once quitting has closed the database; late requests from renderers get nothing back. */
let shutDown = false

function handle<C extends InvokeChannel>(
  channel: C,
  fn: (...args: InvokeMap[C]['args']) => InvokeMap[C]['result'] | Promise<InvokeMap[C]['result']>
): void {
  ipcMain.handle(channel, (_e, ...args) => (shutDown ? undefined : fn(...(args as InvokeMap[C]['args']))))
}

function listen<C extends SendChannel>(channel: C, fn: (payload: SendMap[C]) => void): void {
  ipcMain.on(channel, (_e, payload) => fn(payload as SendMap[C]))
}

// The app was called chess-overlay before Rooky. Keep its data folder so saved games and settings stay.
app.setPath('userData', process.env['CHESS_OVERLAY_USER_DATA'] ?? join(app.getPath('appData'), 'chess-overlay'))
if (!app.requestSingleInstanceLock()) app.quit()

// The capture window is hidden and the app is usually in the background behind the browser.
// Without these, Chromium slows its timers and the board reading stalls.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

app.whenReady().then(() => {
  // the built app gets its icon from electron-builder; without this, development shows Electron's
  if (!app.isPackaged) app.dock?.setIcon(join(resourcesDir(), 'icons', 'icon.png'))
  const settings = new SettingsStore()
  const repo = new Repo(join(app.getPath('userData'), 'chess.db'))
  const windows = new WindowManager(settings)
  windows.createAll()
  // Rooky shows in the Dock like any app, unless Incognito is on
  let incognito: boolean | null = null
  const applyDock = (on: boolean): void => {
    if (on === incognito || !app.dock) return
    const first = incognito === null
    incognito = on
    const a = windows.analyzer
    const wasUp = !first && Boolean(a && !a.isDestroyed() && a.isVisible() && !a.isMinimized())
    // Dropping the Dock icon deactivates the app, and macOS puts the Analyzer behind every
    // other window. With no Dock icon to click, that looked like Rooky had quit. Bring it back.
    const restore = (): void => {
      const w = windows.analyzer
      if (!wasUp || !w || w.isDestroyed()) return
      w.show()
      app.focus({ steal: true })
      w.focus()
      windows.place()
    }
    if (on) {
      app.dock.hide()
      setTimeout(restore, 200)
    } else void app.dock.show().then(() => setTimeout(restore, 50))
  }
  applyDock(settings.get().incognito)

  const enginePath = (): string | null => findEngine(settings.get().enginePath, resourcesDir())
  const engine = new EngineManager(() => {
    const path = enginePath()
    const s = settings.get()
    return path ? { path, threads: s.engineThreads, hashMb: s.engineHashMb } : null
  })
  void engine.ensureStarted()
  const capped = new CappedEngine(() => {
    const path = enginePath()
    return path ? { path, threads: 1, hashMb: 16 } : null
  })

  let notifyTimer: NodeJS.Timeout | null = null
  const notifyGames = (): void => {
    if (notifyTimer) return
    notifyTimer = setTimeout(() => {
      notifyTimer = null
      windows.broadcast('games:changed', undefined)
    }, 150)
  }
  const games = new GameService(repo, engine, notifyGames, () => settings.get().refineDepth)
  games.onProgress((p) => windows.sendTo('analyzer', 'games:review', p))

  const ask = new AskService({
    repo,
    engine,
    ai: {
      url: aiUrl,
      token: () => settings.getAiToken(),
      setToken: (t) => settings.setAiToken(t)
    },
    effort: () => settings.get().askEffort,
    emit: {
      chunk: (key, text) => windows.broadcast('ask:chunk', { ...key, text }),
      status: (key, status) => windows.broadcast('ask:status', { ...key, status }),
      done: (key, message) => windows.broadcast('ask:done', { ...key, message }),
      error: (key, error) => windows.broadcast('ask:error', { ...key, error })
    }
  })

  // Selected move in the panel; null follows the latest move.
  let selected: number | null = null
  let selectedGame: number | null = null
  const select = (ply: number | null): void => {
    const n = live.state().moves.length
    selected = ply === null || ply >= n - 1 ? null : Math.max(0, ply)
    windows.broadcast('live:select', { ply: selected ?? -1 })
  }
  const step = (delta: number): void => {
    const n = live.state().moves.length
    if (!n) return
    select((selected ?? n - 1) + delta)
  }
  /** Opens the panel and asks about the selected move; no question means "why". */
  const askWhy = (question?: string): void => {
    const s = live.state()
    if (!s.moves.length) {
      const why: Partial<Record<typeof s.watch, string>> = {
        paused: 'Watching is paused',
        searching: 'No board found yet',
        'waiting-for-start': 'Start a new game first',
        'needs-permission': 'Allow screen access first',
        'engine-missing': 'Stockfish not found'
      }
      windows.sendTo('bar', 'bar:notice', { text: why[s.watch] ?? 'No moves to ask about yet' })
      return
    }
    if (!activeMode(settings.get()).view.panel) settings.set(setViewOption(settings.get(), 'panel', true))
    windows.setPanelExpanded(true)
    windows.sendTo('panel', 'ask:trigger', question ? { question } : {})
  }
  const toggleView = (key: 'panel' | 'evalBar' | 'badges'): void => {
    const s = settings.get()
    settings.set(setViewOption(s, key, !activeMode(s).view[key]))
  }

  const log = new LiveLog(join(app.getPath('userData'), 'live.log'), Boolean(process.env['CHESS_OVERLAY_LOG_LIVE']))
  let lastWatch = ''
  let captureDisplay: Display = screen.getPrimaryDisplay()
  const live = new LiveService({
    repo,
    engine,
    games,
    movetime: () => settings.get().liveMovetimeMs,
    eloCap: () => eloCapOf(settings.get()),
    cappedMove: (fen, elo) => capped.pick(fen, elo),
    display: () => ({ id: captureDisplay.id, bounds: captureDisplay.bounds }),
    emit: {
      state: (s) => {
        if (s.watch !== lastWatch) log.line('[live] watch', (lastWatch = s.watch))
        if (s.gameId !== selectedGame) {
          selectedGame = s.gameId
          selected = null
        }
        windows.broadcast('live:state', s)
      },
      move: (gameId, move) => {
        log.line('[live] move', gameId, move.ply, move.san, move.grade)
        windows.broadcast('live:move', { gameId, move })
      },
      eval: (fen, score, depth) => windows.broadcast('live:eval', { fen, eval: score, depth }),
      mate: (gameId) => log.line('[live] mate', gameId),
      // Offer the review in the bar instead of opening the Analyzer over the board.
      // Very short games are usually aborts, so they get no offer.
      ended: (gameId, plies) => {
        log.line('[live] ended', gameId, plies)
        // names and ratings from the linked chess.com account, once the game shows up there
        void players.afterGame(gameId).catch(() => undefined)
        if (settings.get().openReviewAfterMate && plies >= 6) windows.sendTo('bar', 'bar:review', { gameId })
      },
      board: (b) => {
        windows.setBoard(b)
        sendMask()
      },
      gamesChanged: notifyGames
    },
    endedOnSite: (gameId, rec) => players.endedOnSite(gameId, rec)
  })

  /** The grade badge the overlay draws on the board, in overlay-window DIPs. */
  let badge: { x: number; y: number; size: number } | null = null
  /** The hint highlight the overlay draws, in overlay-window DIPs. */
  let hintMask: { x: number; y: number; size: number } | null = null

  /** Tells the capture window where our own bar, panel and badge are, so it ignores them. */
  const sendMask = (): void => {
    const d = captureDisplay.bounds
    // The Analyzer shows boards too. Mask it only while it's focused: a visible
    // window can still sit behind the browser, and masking it then would hide the real board.
    const analyzer = windows.analyzer && !windows.analyzer.isDestroyed() && windows.analyzer.isFocused() ? windows.analyzer : null
    const rects = [windows.bar, windows.panel, analyzer]
      .filter((w): w is NonNullable<typeof w> => !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized())
      .map((w) => w.getBounds())
      .map((b) => ({ x: b.x - d.x, y: b.y - d.y, width: b.width, height: b.height }))
    const o = windows.overlay
    // the hint highlight covers a piece: capture must not read it as part of the board
    if (hintMask && o && !o.isDestroyed() && o.isVisible()) {
      const b = o.getBounds()
      rects.push({ x: b.x - d.x + hintMask.x - 1, y: b.y - d.y + hintMask.y - 1, width: hintMask.size + 2, height: hintMask.size + 2 })
    }
    if (badge && o && !o.isDestroyed() && o.isVisible()) {
      const b = o.getBounds()
      // a pixel of margin for the badge's shadow
      rects.push({ x: b.x - d.x + badge.x - 2, y: b.y - d.y + badge.y - 2, width: badge.size + 4, height: badge.size + 4 })
    }
    windows.sendTo('capture', 'capture:command', { type: 'mask', rects })
  }

  // getDisplayMedia in the capture window gets the display we chose, with no picker.
  session.defaultSession.setDisplayMediaRequestHandler((_req, callback) => {
    desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        const src = sources.find((x) => x.display_id === String(captureDisplay.id)) ?? sources[0]
        callback(src ? { video: src } : {})
      })
      .catch(() => callback({}))
  })

  const captureReady = new Promise<void>((resolve) => windows.capture.webContents.once('did-finish-load', () => resolve()))

  // Keeps macOS App Nap from suspending us while a board is being watched.
  let awakeId: number | null = null
  const keepAwake = (on: boolean): void => {
    if (on && awakeId === null) awakeId = powerSaveBlocker.start('prevent-app-suspension')
    else if (!on && awakeId !== null) {
      powerSaveBlocker.stop(awakeId)
      awakeId = null
    }
  }

  // Screen capture runs only during a session. The Analyzer is not a session: capture
  // stops while it's up and starts again when it closes, unless the user paused watching.
  let wantWatching = false

  const startWatching = async (): Promise<void> => {
    wantWatching = true
    if (windows.analyzerUp) return
    if (!(await engine.ensureStarted())) {
      live.setWatch('engine-missing')
      return
    }
    if (windows.analyzerUp) return
    const fakeFrames = fakeScreenFrames()
    if (!fakeFrames && process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') === 'denied') {
      live.setWatch('needs-permission')
      return
    }
    captureDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    keepAwake(true)
    live.setWatch('searching')
    await captureReady
    windows.sendTo('capture', 'capture:command', {
      type: 'start',
      templates: settings.getTemplates() ?? null,
      fakeFrames,
      display: { width: captureDisplay.bounds.width, height: captureDisplay.bounds.height }
    })
    sendMask()
  }

  /** Stops the capture stream, so macOS no longer shows Rooky as recording the screen. */
  const haltCapture = (): void => {
    windows.sendTo('capture', 'capture:command', { type: 'stop' })
    live.pause()
    keepAwake(false)
    windows.hidePanel()
  }

  const stopWatching = (): void => {
    wantWatching = false
    haltCapture()
  }

  const toggleWatching = (): void => {
    if (live.watching) stopWatching()
    else if (windows.analyzerUp) {
      // starting from the tray or a shortcut while the Analyzer is up starts a session
      wantWatching = true
      windows.closeAnalyzer()
    } else void startWatching()
    tray.refresh()
  }

  windows.onAnalyzer = (up) => {
    if (up) {
      if (live.watching) haltCapture()
    } else if (wantWatching && !live.watching) void startWatching()
    tray.refresh()
  }

  /** Search again, on the display under the cursor. */
  const relocate = (): void => {
    const target = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    if (live.watching && target.id === captureDisplay.id) {
      live.relocate()
      windows.sendTo('capture', 'capture:command', { type: 'relocate' })
      return
    }
    windows.sendTo('capture', 'capture:command', { type: 'stop' })
    live.pause()
    void startWatching()
  }

  let lastPlacement: string | null = null
  listen('panel:select', ({ ply }) => select(ply < 0 ? null : ply))
  listen('capture:report', (r) => {
    if (r.placement !== lastPlacement) {
      lastPlacement = r.placement
      log.line('[capture]', r.board, r.confidence.toFixed(2), r.bottom, r.placement)
    }
    live.onReport(r)
  })
  listen('capture:templates', (t) => settings.setTemplates(t))
  listen('overlay:badge', (b) => {
    badge = b
    sendMask()
  })
  listen('overlay:hintMask', (m) => {
    hintMask = m
    sendMask()
  })
  listen('capture:error', (e) => {
    console.warn('capture:', e)
    windows.sendTo('capture', 'capture:command', { type: 'stop' })
    live.setWatch('needs-permission')
  })

  const handlers: ShortcutHandlers = {
    toggleVisibility: () => windows.toggleVisibility(),
    askWhy: () => askWhy(),
    toggleWatching,
    relocate,
    openAnalyzer: () => windows.openAnalyzer(),
    prevMove: () => step(-1),
    nextMove: () => step(1),
    scrollUp: () => windows.sendTo('panel', 'panel:scroll', { direction: 'up' }),
    scrollDown: () => windows.sendTo('panel', 'panel:scroll', { direction: 'down' }),
    clearChat: () => {
      const s = live.state()
      if (s.gameId === null || !s.moves.length) return
      const key = { gameId: s.gameId, ply: selected ?? s.moves.length - 1 }
      ask.clear(key)
      windows.broadcast('ask:cleared', key)
    },
    togglePanel: () => toggleView('panel'),
    toggleEvalBar: () => toggleView('evalBar'),
    toggleBadges: () => toggleView('badges'),
    toggleHistory: () => {
      windows.showAll()
      windows.sendTo('bar', 'bar:history', undefined)
    }
  }

  const applyShortcuts = (): void => {
    if (process.env['CHESS_OVERLAY_NO_SHORTCUTS']) return
    const failed = registerShortcuts(settings.get().shortcuts, handlers)
    if (failed.length) console.warn('could not register shortcuts:', failed.join(', '))
  }
  applyShortcuts()

  let lastEngineKey = ''
  settings.onChange((s) => {
    windows.broadcast('settings:changed', s)
    applyDock(s.incognito)
    applyShortcuts()
    if (s.launchAtLogin !== app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: s.launchAtLogin })
    const key = `${s.enginePath}|${s.engineThreads}|${s.engineHashMb}`
    if (key !== lastEngineKey) {
      lastEngineKey = key
      void engine.reconfigure()
    }
    windows.place()
    windows.invalidate()
  })

  const tray = createTray({
    isWatching: () => live.watching,
    toggleWatching: handlers.toggleWatching,
    relocate: handlers.relocate,
    openAnalyzer: () => windows.openAnalyzer(),
    openSettings: () => windows.openAnalyzer({ view: 'settings' }),
    toggleVisibility: handlers.toggleVisibility,
    quit: () => app.quit()
  })

  handle('settings:get', () => settings.get())
  handle('settings:set', (patch) => settings.set(patch))
  handle('app:info', () => ({ version: app.getVersion() }))
  handle('app:copy', (text) => clipboard.writeText(String(text).slice(0, 100_000)))

  const chesscom = new ChessComClient()
  // games from the last history call, so imports don't refetch archives
  let chesscomGames = new Map<string, ChessComGame>()
  handle('chesscom:overview', (username) => chesscom.overview(username))
  handle('chesscom:history', async (username, months) => {
    const h = await chesscom.history(username, months)
    // live games recorded from these, so they show as saved instead of being imported again
    players.linkRecorded(h.games)
    const local = repo.gamesByExternalId(h.games.map((g) => g.id))
    for (const g of h.games) g.gameId = local.get(g.id) ?? null
    chesscomGames = new Map(h.games.map((g) => [g.id, g]))
    return h
  })
  handle('chesscom:import', (username, ids) =>
    ids.flatMap((id) => {
      const g = chesscomGames.get(id)
      if (!g) return []
      return games.importPgn(g.pgn, {
        source: 'chesscom',
        player: username,
        externalId: g.id,
        startedAt: g.endTime,
        timeClass: g.timeClass,
        how: g.how
      })
    })
  )
  const players = new PlayerLookup(chesscom, repo, () => settings.get().chesscomUsername, notifyGames).setImporter(
    (g, username) =>
      games.importPgn(g.pgn, {
        source: g.id.startsWith('lichess:') ? 'lichess' : 'chesscom',
        player: username,
        externalId: g.id,
        startedAt: g.startTime ?? g.endTime,
        timeClass: g.timeClass,
        how: g.how
      })[0] ?? null
  )

  const lichess = new LichessClient()
  players.addSource(lichessLookup(lichess, () => settings.get().lichessUsername))
  // once the app has settled: fill in time controls, and try recent games that never linked again
  setTimeout(() => void players.backfill().catch(() => undefined), 15_000)
  // games from the last Lichess history call, so imports don't fetch them again
  let lichessGames = new Map<string, LichessGame>()
  handle('lichess:overview', (username) => lichess.overview(username))
  handle('lichess:history', async (username, months) => {
    const h = await lichess.history(username, months)
    // live games recorded from these, so they show as saved instead of being imported again
    players.linkRecorded(h.games)
    const local = repo.gamesByExternalId(h.games.map((g) => g.id))
    for (const g of h.games) g.gameId = local.get(g.id) ?? null
    lichessGames = new Map(h.games.map((g) => [g.id, g]))
    return h
  })
  handle('lichess:import', (username, ids) =>
    ids.flatMap((id) => {
      const g = lichessGames.get(id)
      if (!g) return []
      return games.importPgn(g.pgn, {
        source: 'lichess',
        player: username,
        externalId: g.id,
        startedAt: g.startTime ?? g.endTime,
        timeClass: g.timeClass,
        how: g.how
      })
    })
  )

  handle('games:findPlayers', (id) => players.ifNeeded(id))
  handle('window:openUrl', (url) => {
    // only chess.com and Lichess pages, opened in the browser
    if (/^https:\/\/((www\.)?chess\.com|lichess\.org)\//.test(url)) void shell.openExternal(url)
  })

  handle('live:get', () => live.state())
  handle('live:toggle', () => toggleWatching())
  handle('live:relocate', () => relocate())
  handle('live:openScreenSettings', () => {
    if (process.platform === 'darwin') {
      void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    }
  })

  handle('games:list', () => repo.listGames())
  handle('games:progress', () => games.progress())
  // a hidden second copy (see Repo.markDuplicates) opens as the game it copies
  handle('games:get', (id) => repo.getGame(repo.canonicalId(id)))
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

  handle('ask:why', () => askWhy())
  handle('hint:show', async (square) => {
    const fen = live.state().fen
    if (!fen || !live.state().board) return null
    let from = typeof square === 'string' && /^[a-h][1-8]$/.test(square) ? square : null
    let san = ''
    if (!from) {
      const cap = eloCapOf(settings.get())
      const uci = cap
        ? await capped.pick(fen, cap)
        : (await engine.analyse(fen, { movetime: 1000, multipv: 1, priority: 'interactive' })).lines[0]?.pv[0]
      if (!uci) return null
      from = uci.slice(0, 2)
      try {
        san = new Chess(fen).move({ from, to: uci.slice(2, 4), promotion: uci[4] }).san
      } catch {
        return null
      }
    }
    // the position may have moved on while Stockfish thought
    if (live.state().fen !== fen) return null
    windows.sendTo('overlay', 'overlay:hint', { fen, square: from })
    return { square: from, san }
  })
  handle('hint:clear', () => windows.sendTo('overlay', 'overlay:hint', null))
  handle('tactic:find', async () => {
    const fen = live.state().fen
    if (!fen) return null
    const a = await engine.analyse(fen, { movetime: 1500, multipv: 1, priority: 'interactive' })
    return readTactic(fen, a)
  })
  handle('ask:send', (req) => {
    void ask.send(req)
  })
  handle('ask:history', (key) => ask.history(key))
  handle('ask:clear', (key) => {
    ask.clear(key)
    windows.broadcast('ask:cleared', key)
  })
  handle('window:openAnalyzer', (payload) => windows.openAnalyzer(payload ?? {}))
  handle('window:toggleVisibility', () => {
    windows.toggleVisibility()
  })
  handle('window:setPanelExpanded', (expanded) => windows.setPanelExpanded(expanded))
  handle('window:resetPanel', () => windows.resetPanel())
  // "Start a session": close the Analyzer and watch the screen again
  handle('window:closeAnalyzer', () => {
    wantWatching = true
    windows.closeAnalyzer()
  })
  handle('window:resizePanel', (r) => windows.resizePanel(r?.width, r?.edge === 'left' ? 'left' : 'right', Boolean(r?.done)))
  handle('window:setBarHeight', (h, w) => windows.setBarHeight(h, w))
  handle('ask:question', (q) => askWhy(q))

  app.on('activate', () => windows.openAnalyzer())
  // Launch shows only the bar; the Analyzer opens from ⌘⇧A, the tray or the dock.
  // It used to open at launch and sat over the browser, in the way of the board.
  if (process.env['CHESS_OVERLAY_IMPORT'] || process.env['CHESS_OVERLAY_SNAPSHOT_DIR']) windows.openAnalyzer()

  const devPgn = readDevImport()
  if (devPgn) games.importPgn(devPgn)
  const snapDelay = Number(process.env['CHESS_OVERLAY_SNAPSHOT_DELAY'] ?? 6000)
  void snapshotWindows({ analyzer: windows.analyzer, bar: windows.bar, panel: windows.panel, overlay: windows.overlay }, snapDelay).then(
    (done) => done && app.quit()
  )
  if (!process.env['CHESS_OVERLAY_NO_WATCH']) void startWatching()
  // keep the capture mask current as the Analyzer opens, moves and closes
  setInterval(() => live.watching && sendMask(), 1000)
  // and right away when the bar or panel changes size (the tactic board opens under the bar)
  for (const w of [windows.bar, windows.panel]) {
    for (const ev of ['resize', 'move', 'show', 'hide'] as const) w?.on(ev as 'resize', () => live.watching && sendMask())
  }

  // Save the game in progress before quitting.
  let closing = false
  app.on('before-quit', (e) => {
    if (closing) return
    e.preventDefault()
    closing = true
    windows.sendTo('capture', 'capture:command', { type: 'stop' })
    void live.close().finally(() => {
      // Close the windows first so no renderer can reach the database after it closes.
      const closeWindows = (): void => {
        shutDown = true
        BrowserWindow.getAllWindows().forEach((w) => w.destroy())
      }
      for (const step of [closeWindows, () => games.stop(), () => engine.shutdown(), () => capped.shutdown(), () => repo.close()]) {
        try {
          step()
        } catch (err) {
          console.error('cleanup on quit failed', err)
        }
      }
      // Everything is saved and closed. app.quit() here is ignored after a SIGTERM, so exit directly.
      globalShortcut.unregisterAll()
      app.exit(0)
    })
  })
})

app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  // Overlay windows stay alive; quitting happens from the tray.
})
