# Design: Rooky

Status: accepted · Owner: Duke Diamond · Last updated: 2026-12-09

`PLAN.md` holds the long-form plan: the reasoning, the latency budget and the risks. This document is the design the code follows: what the user sees, how the parts fit together, and the decisions that are locked in.

## 1. Goals

1. Grade every move on a chess board shown on screen, for both sides, within about a second.
2. Explain each grade next to the board, with the line that proves it.
3. Show a live evaluation bar to the left of the board.
4. Save every game the overlay sees and review it later in an Analyzer.
5. Answer free-form questions about a move ("why is this bad?") with an open-weight model, backed by Stockfish.
6. Stay out of the way: the board must stay readable and clickable.

## 2. Non-goals for v1

- Accounts and cloud sync. Every row already carries a `user_id` so this can be added later.
- Reading 3D boards, photos or boards drawn at an angle.
- Starting to track mid-game on a board theme the app hasn't seen before (needs the v2 piece model).
- Hiding the app from screen capture.

## 3. User experience

### 3.1 Surfaces

The overlay follows Cluely's conventions: an ask bar at the top of the screen, dark translucent panels, white 13 pt text, one blue accent, keyboard hint chips, and global shortcuts for everything. Unlike Cluely, the panel is placed next to the chess board instead of under the bar. The user can drag it elsewhere, and double-clicking its header puts it back.

```
        ┌──────────────────── Bar (620 pt, top center, draggable) ───────────────────┐
        │ Ask about Nf3, or anything about this position                       (↵)   │
        │ ♜ (● Watching)  You Nf3 ??          [Why ⌘↵]  ▯ ▮ ✓ ❚❚ ⊘   History ⌄       │
        ├────────────────────────────────────────────────────────────────────────────┤
        │ This game | Past games                                    Open Analyzer    │
        │ (open only while History is open)                                          │
        └────────────────────────────────────────────────────────────────────────────┘

  ┌──┐ ┌───────────────────────────────────┐   ┌──────── Panel (340 pt) ────────┐
  │  │ │                                   │   │ [You] Nf3  move 23   ?? Blunder│
  │▓▓│ │                                ?? │   │ +1.2 to −3.4. Best was Qd2     │
  │▓▓│ │          chess.com board          │   │ ┌────────────────────────────┐ │
  │▓▓│ │      (Overlay: badges only)       │   │ │   mini board playing the   │ │
  │░░│ │                                   │   │ │   refutation line, looped  │ │
  │░░│ │                                   │   │ └────────────────────────────┘ │
  │░░│ │                                   │   │ Leaves the knight on f3        │
  └──┘ └───────────────────────────────────┘   │ undefended. Bxf3 wins it.      │
  Eval                                         │ Their best reply: Bxf3 (−3.4)  │
  bar                                          │ [Why] [Best move] [Plan] [Recap]│
                                               │ [ Ask about this move    ⌘↵ ]  │
                                               └────────────────────────────────┘
```

| Surface | Window | What it shows | Mouse |
|---|---|---|---|
| Bar | `bar` | Ask input, rook logo, status, last move with side and grade, mode button, Why, toggles (panel, eval bar, badges, pause, hide) with hover labels, History with this game's moves and past games | Interactive; drag anywhere to move |
| Overlay | `overlay` | Eval bar to the left of the board, grade badge on the last move's square | Click-through |
| Panel | `panel` | Explanation of the selected move, best move now, animated line, quick actions, Ask input, chat | Interactive; drag the header to move |
| Analyzer | `analyzer` | Game library, full review, settings | Normal window |
| Capture | `capture` | Nothing (hidden): screen capture and board reading | — |

### 3.2 Visual tokens

Taken from Cluely's overlay, measured from its help-center screenshots.

| Token | Value |
|---|---|
| Font | Google Sans Flex for all text, bundled (SIL OFL) |
| Overlay surface | `rgba(33, 33, 40, 0.82)`, no native blur. macOS vibrancy fills the whole window rectangle and can't follow the bar's rounded corners, so the surface is more opaque than Cluely's to stay readable over any page |
| Inner control | `#3b3d42`, 1 px border `rgba(255,255,255,0.08)` |
| Border | 1 px `rgba(255,255,255,0.10)` |
| Radius | Pill fully rounded; panel 16 pt; inner cards 10 pt; chips 6 pt |
| Text | Primary `#ffffff`, secondary `#8d8d90` |
| Font | `-apple-system, "SF Pro Text", system-ui, "Segoe UI", sans-serif`; 13 pt body, line height 1.55; 13 pt semibold labels; 11 pt chips |
| Accent | Blue gradient `#0053ab → #2c66aa` (Ask button, send button, focus ring) |
| User bubble | Gradient `#536ccc → #9976f4` |
| Icons | Lucide-style line icons, 1.5 px stroke, 14 pt |
| Motion | 200 ms ease-out, fade plus 4 pt translateY for show/hide; eval bar height 300 ms ease-out; badges fade in over 120 ms |

Grade colors are the only other colors used:

| Grade | Symbol | Color |
|---|---|---|
| Brilliant | `!!` | `#1baca6` |
| Great | `!` | `#5c8bb0` |
| Best | `★` | `#81b64c` |
| Excellent | `✓` | `#81b64c` |
| Good | `✓` | `#95b776` |
| Book | book icon | `#a88865` |
| Inaccuracy | `?!` | `#f7c631` |
| Mistake | `?` | `#e58f2a` |
| Miss | `×` | `#ee6b55` |
| Blunder | `??` | `#ca3431` |

### 3.3 Layout rules

- **Overlay window** spans from the eval bar's left edge to the board's right edge, matching the board's height. It is transparent, click-through, not focusable, and always on top.
- **Eval bar:** 22 pt wide, 6 pt gap to the board, 6 pt radius. White fill `#f0f0f0` and dark fill `#2b2b30`, with 1 px border `rgba(255,255,255,0.12)`. Your side is at the bottom. The score label (`+1.2`, `M3`) is 10 pt semibold at the end of the side that is ahead.
- **Badge:** a circle 28% of the square size (clamped to 16–28 px), centered on the square's top-right corner and offset inward by 15% of the badge size. That corner sits outside the center area used to read pieces.
- **Panel:** 340 pt wide, top-aligned with the board, 12 pt to the right of it, and at most the board's height (the chat scrolls). If there isn't 352 pt of room on the right, it goes on the left of the eval bar. If neither side has room, it overlaps the right edge of the screen.
- **Pill:** top center of the display that holds the board, 54 pt from the top. Draggable; the position is saved.

### 3.4 Keyboard shortcuts

These follow Cluely's defaults, except where those would take over keys the browser needs: ⌘R would reload chess.com and ⌘←/→ would navigate back and forward. On Windows and Linux, ⌘ is Ctrl. All shortcuts can be changed in Settings.

| Shortcut | Action |
|---|---|
| ⌘\ | Show or hide all overlay windows |
| ⌘↵ | Ask "Why?" about the selected move (opens the panel if it's collapsed) |
| ⌘⇧\ | Start or pause watching |
| ⌘⇧L | Find the board again |
| ⌘⇧A | Open the Analyzer |
| ⌘⇧← / ⌘⇧→ | Select the previous or next move in the panel |
| ⌘⇧↑ / ⌘⇧↓ | Scroll the panel |
| ⌘⇧K | Clear the chat for the selected move |
| ⌘⌥P | Show or hide the move panel |
| ⌘⌥E | Show or hide the eval bar |
| ⌘⌥G | Show or hide grade badges |
| ⌘⌥Y | Open or close history |

### 3.5 States

| State | Pill text | Overlay | Panel |
|---|---|---|---|
| Needs screen permission | `Allow screen access` (click opens System Settings) | hidden | hidden |
| Engine missing | `Stockfish not found` (click opens Settings) | hidden | hidden |
| Looking for a board | `Looking for a board` | hidden | hidden |
| Board found, waiting for a new game | `Start a new game` | eval bar dimmed | hint text |
| Watching | `Watching` with a pulsing green dot | live | live |
| Paused | `Paused` with a gray dot | hidden | stays open |

The app can only learn a board theme from a starting position, so a new theme needs a new game. The bar says so in plain words.

### 3.6 Panel content

1. A header with a You/Opponent chip (White/Black for imported games), the move and the eval change. Move numbers only go before White's moves and Black's moves never get a `...` prefix.
2. The grade chip.
3. `Better: X` when the move wasn't the best (not for book or top moves).
4. A mini board (220 px) that plays the line on a loop at 0.9 s per ply with arrows and a progress bar, with the moves written under it and a Copy button. It pauses on hover, and clicking the board pauses or plays it.
5. One short sentence from the motif templates, in plain words: "Hangs the knight on f3.", "Mate in 3.", "Missed a fork." No move numbers, no talk of "the engine".
6. Questions and answers for the selected move as a plain thread: the question in small gray text, the answer under it. No chat bubbles.
7. An input row: a **Why** button, the field (`Ask about this move`) and a send arrow.

### 3.7 Analyzer

A normal window with an inset title bar that follows the system light or dark setting.

- **Sidebar:** the game list (date, color, Won/Lost/Draw, both accuracies, counts of ?? ? ?!), an Import PGN button, and Settings.
- **Main area:**
  - Board with the eval bar on the left and badges.
  - Move list with grade symbols.
  - Eval graph.
  - Summary card.
  - The same explanation and Ask components as the panel.
- **Chess.com view:** for a linked username, rating cards per time control (rating now, change over the period, best, record), a line chart of rating after each rated game for the selected time control, and the recent games with Analyze buttons. Data comes from the public API (`api.chess.com/pub/player/...`), fetched by the main process one request at a time with a generic User-Agent and cached; finished months are cached for the session. Imported games keep chess.com's id (`games.external_id`), so a game is only imported once, and the username sets which side the player was.
- **Modes:** a mode is a named set of switches for what the overlay shows: eval bar, grade badges, only grade my moves, move panel, better move, line, explanation and Ask. All and Learn are built in and never change; flipping a switch while in one makes a custom copy. Custom modes can be renamed and deleted.
- **Settings view:** takes the whole window, laid out like Cluely's settings. A sidebar lists General, Modes, Overlay, Engine, Keyboard Shortcuts, AI, Chess.com and About, each with a colored icon tile. Each page opens with a header card (large tile, title, one line of description), followed by grouped cards whose rows have an icon tile, a title, a subtitle and a switch, menu or field on the right. Shortcut rows show gray key-cap chips.

## 4. Architecture

```
 screen ─► capture (hidden renderer) ── placements ──► main
                                                       │
            ┌──────────────────────────────────────────┤
            ▼                                          ▼
     GameTracker (chess.js)                     WindowManager
            │ moves                               (bar, overlay, panel, analyzer)
            ▼                                          ▲
     LivePipeline ──► EngineManager ──► Stockfish      │ IPC events
            │                (UCI child process)       │
            ├──► Grader / Motifs / Explain ────────────┤
            ├──► Repo (node:sqlite) ──► chess.db       │
            └──► AskService ──► Ask server (proxy/) ──► open-weight model
                     └──(engine_analyse tool, run locally)──► EngineManager
```

### 4.1 Modules

| Path | Responsibility | Depends on |
|---|---|---|
| `src/shared/` | Pure TypeScript with no Electron imports: types, win%, accuracy, grading, SEE, motifs, explanations, openings, board geometry, frame-to-move logic, board detection, piece templates | `chess.js` |
| `src/main/engine/` | Stockfish process, UCI parsing, priority queue, cache | shared |
| `src/main/db/` | Schema, migrations, repository functions | `node:sqlite` |
| `src/main/live.ts` | Turns tracker events into graded moves; drives the engine; saves to the DB; emits IPC | engine, db, shared |
| `src/main/ask.ts`, `src/main/ai.ts` | Ask requests to Rooky's server, streaming, and the engine tool | engine |
| `src/main/windows.ts` | Creates and positions every window | electron |
| `src/main/index.ts` | App lifecycle, tray, shortcuts, IPC wiring | all of the above |
| `src/preload/` | `window.api`: typed invoke and subscribe | electron |
| `src/renderer/` | React apps: `bar`, `overlay`, `panel`, `analyzer`, `capture` | shared |

Board detection, piece reading and the tracker sit in `shared/` as pure functions over RGBA buffers and arrays. Vitest can run them on synthetic images without Electron.

### 4.2 Decisions

| Decision | Choice | Why |
|---|---|---|
| Shell | Electron 45 | Built-in screen capture, transparent click-through windows, Chromium on every platform |
| SQLite | Built-in `node:sqlite` | Ships with Electron 45 (Node 24) and with Node 24 for tests. No native module to rebuild |
| Engine | Native Stockfish 19 over UCI | Several times faster than WASM. Found via the setting, then `resources/stockfish/<platform>`, then `PATH` and Homebrew paths |
| Stockfish distribution | Not committed; `npm run fetch:stockfish` downloads the official binary | Keeps the repo small and the GPL binary separate from our MIT code |
| Board UI | `react-chessboard` 5 | MIT; `squareRenderer` lets us draw badges |
| License | MIT | Open source now; Stockfish stays a separate GPL program |
| Piece reading v1 | Background-subtracted templates learned from the starting position | Works on any 2D theme with no training data |
| Live grading | Search ahead: if the played move is one of the current position's top 3 lines, grade at once from that line; otherwise wait for the search of the next position | Most moves are graded in about 200 ms (see `PLAN.md` §5.1) |
| LLM | Open-weight model (gpt-oss-120b by default) behind a Cloudflare Worker that owns the prompt and limits; reasoning effort `low` (Settings can raise it to `medium`) | Cheap enough to offer free; the engine tool keeps claims honest |

## 5. Key algorithms

### 5.1 Finding the board

Inputs are a downscaled RGBA frame (longest side about 1000 px).

1. Mark horizontal color edges, where `|ΔR|+|ΔG|+|ΔB|` between neighboring pixels is over 40. Do the same for vertical edges.
2. For every column, find the longest vertical run of edge pixels, allowing gaps of up to 3 px. Keep columns whose run is at least 120 px; these are candidate grid lines. Do the same for rows.
3. Group the vertical candidates by run extent (`y0`, `y1` within ±6 px). For each group, the square size is `p = (y1 − y0) / 8`. Search for an origin `x0` such that at least 6 of the 7 inner lines `x0 + k·p` (k = 1…7) have a candidate within ±2 px.
4. Check against the row candidates in the same way.
5. Validate: sample a patch near each square's top-right corner, split the 64 colors into two clusters, and require the checker pattern on at least 85% of squares.
6. Return the board rectangle in frame coordinates, with a confidence score.

If auto-detection fails, a manual drag-to-select overlay is available.

### 5.2 Reading pieces

- Resample the board to 8 × 40 px and read the central 70% of each square, scaled to a 24 × 24 grid.
- Background color comes from the median of the square's four corner patches, which also handles highlighted squares.
- Each cell is either background (color distance to the background under 48) or foreground (the cell's RGB).
- **Templates** come from the starting position, one per piece type and color. Background is subtracted, so templates work on either square color.
- **Distance** between two cells: 0 if both are background, 1 if exactly one is foreground, `min(1, colorDistance / 160)` if both are foreground. Average over the grid.
- **Classification:** empty if under 4% of cells are foreground; otherwise the nearest template. Confidence is `1 − best / secondBest`.
- **Starting-position check:** ranks 1, 2, 7 and 8 are occupied and ranks 3–6 are empty. Orientation: the brighter pieces are at the bottom when you play white.
- Templates are saved, so restarting the app on the same theme doesn't need a new game.

### 5.3 Frames to moves

This is the `PLAN.md` §4.4 algorithm:

- Wait for a stable frame (the board hash is unchanged for 2 frames).
- Match exactly one legal move, then try every two-move sequence.
- If the position matches one from earlier in the game, treat it as a takeback.
- If nothing matches, record a gap and rebuild the position.
- A new game starts when the starting position appears.

### 5.4 Grading

This is `PLAN.md` §6, with these additions:

- **Great:** recaptures on the square of the opponent's last capture are excluded, so ordinary recaptures don't show up as Great.
- **Miss:** the opponent's last move lost at least 10 win%, this move loses at least 10, and you end up within 5 win% of where you were before the opponent's error.
- **Forced moves** (only one legal move) are graded Best.

### 5.5 Motifs and explanations

Motifs are checked in priority order: mate, fork, pin, skewer, discovered attack, hanging piece, material loss, then "no immediate tactic". They are run on the refutation line for bad moves and on the played line for good ones. Each motif fills a fixed sentence template with real pieces and squares. The writing rules in `PLAN.md` §7.2 apply to every template and to the Ask system prompt.

## 6. Data

The schema is in `PLAN.md` §10. `node:sqlite` is used instead of `better-sqlite3`, and the database lives at `<userData>/chess.db`.

## 7. Testing

| Layer | How |
|---|---|
| Win%, accuracy, grading, SEE, motifs | Vitest on hand-picked FENs |
| Board detection | Vitest on synthetic screenshots: boards of random size, theme and position drawn on noisy backgrounds with fake UI |
| Piece reading | Vitest on synthetic boards with drawn piece glyphs; templates learned from the start, then mid-game positions read back |
| Tracker | Vitest replaying PGNs as placements, including dropped frames, premoves and takebacks |
| Engine | Vitest against a real Stockfish when one is installed (skipped otherwise) |
| Storage | Vitest on an in-memory database |
| CI | GitHub Actions on macOS: install, typecheck, test, build |

## 8. Delivery

Each step is one branch and one pull request, merged into `main` after CI passes.

1. Docs: this design and the plan
2. App skeleton: windows, tray, shortcuts, IPC, build and test setup, CI
3. Chess core: win%, accuracy, grading, SEE, motifs, explanations, openings
4. Engine: UCI wrapper, priority manager, Stockfish download script
5. Storage: schema, migrations, repository
6. Analyzer: import, library, review, eval bar, graph, explanations
7. Vision: capture, board detection, piece reading
8. Tracker and live pipeline
9. Overlay surfaces: bar, overlay with eval bar and badges, panel
10. Ask: a language model with the engine tool
11. Packaging and README
