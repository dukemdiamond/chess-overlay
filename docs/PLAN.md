# Chess Overlay: Build Plan

A desktop app that sits over the chess board on your screen, grades every move as it is played, explains the grade in a side panel, and saves every game for later review.

## 1. What it does

- Watches a chess board on screen (chess.com in a browser is the main target; any flat 2D board works the same way).
- After each move, for both sides, draws a small badge on the destination square: Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder.
- An evaluation bar sits to the left of the board, like the review screens on chess.com and lichess.
- A panel to the right of the board explains the move: the eval change, the better move, and an animated mini-board that plays out what happens next (for a blunder, how the opponent punishes it).
- An "Ask why" box answers questions about any move, using Stockfish to check its claims.
- Saves every game the overlay sees. The Analyzer window lists them all and lets you step through each one with a full engine review.
- Accounts come later. The data model has a `user_id` from day one so adding them won't need a migration of old games.

## 2. Stack

| Part | Choice | Reason |
|---|---|---|
| App shell | Electron 45 + electron-vite, TypeScript, React | One language everywhere; transparent always-on-top windows are well supported |
| Screen capture | `desktopCapturer` + `getUserMedia` in a hidden window | Cross-platform, gives a video stream we can sample at 10 fps |
| Board and piece recognition | Our own TS code; small CNN via `onnxruntime-web` (WebGPU, WASM fallback) | No OpenCV dependency; fast enough for 64 small crops |
| Chess rules | `chess.js` | Legal move generation, FEN/PGN, BSD-2 licence |
| Engine | Native Stockfish 19, child process, UCI | Several times faster than the WASM build, multithreaded |
| Boards in the UI | `react-chessboard` | MIT licence (keeps a closed-source option open; `chessground` is GPL) |
| Storage | SQLite via built-in `node:sqlite` | Ships with Electron 45 and Node 24, so there is no native module to rebuild |
| LLM | `@anthropic-ai/sdk`, model `claude-opus-5-5` | Tool use lets it query Stockfish instead of guessing |
| Packaging | electron-builder + electron-updater | Signing, notarization, auto-update |
| Tests | Vitest, Playwright for Electron | |

## 3. Processes and windows

```
                    ┌──────────────────────────────────────────────┐
                    │ Main process                                 │
 screen ──frames──► │  CaptureWindow (hidden renderer)             │
                    │    capture → find board → read pieces        │
                    │    emits: boardRect, stable placements       │
                    │                    │                         │
                    │                    ▼                         │
                    │  GameTracker (chess.js) → moves              │
                    │                    │                         │
                    │                    ▼                         │
                    │  EngineManager (Stockfish via UCI)           │
                    │  Grader + Motifs → graded move               │
                    │                    │                         │
                    │      ┌─────────────┼──────────────┐          │
                    │      ▼             ▼              ▼          │
                    │  SQLite DB     Overlay win    Panel win      │
                    │                (badges)       (why + ask)    │
                    │  LLM client ◄──────────────── Ask why        │
                    └──────────────────────────────────────────────┘
                       Analyzer window reads the DB and talks to the engine
```

Windows:

1. **Overlay.** Transparent, frameless, `focusable: false`, `setIgnoreMouseEvents(true)` so clicks reach the browser, always on top, `setVisibleOnAllWorkspaces(true)`. Spans the eval bar plus the board. Draws the eval bar, the badges and an optional arrow. Nothing else.
2. **Panel.** Frameless, always on top, interactive. Snaps to the right edge of the board (left edge if there is no room). 320 px wide, same height as the board.
3. **Analyzer.** A normal app window.
4. **Capture.** A hidden `BrowserWindow`. It needs a renderer for `getUserMedia`, and it runs the vision code next to the frames so pixels never cross IPC.
5. **Tray / menu bar icon** for start, pause and settings.

IPC events (typed in `src/shared/ipc.ts`):

| Event | From → to | Payload |
|---|---|---|
| `board:located` | capture → main | rect (screen DIP), orientation |
| `board:lost` | capture → main | |
| `board:placement` | capture → main | 64-square placement, per-square confidence, timestamp |
| `game:started` / `game:ended` | main → all | game id, color, result |
| `move:graded` | main → overlay, panel | ply, SAN, grade, evals, best move, refutation line, motifs, text |
| `ask:stream` | main → panel | token chunks, tool-call status |

## 4. Reading the board

### 4.1 Capture

- Use `desktopCapturer.getSources({ types: ['screen'] })` and open the matching display with `getUserMedia` (`chromeMediaSource: 'desktop'`).
- Request the stream with a `frameRate` constraint and pull frames with `requestVideoFrameCallback`. The rate adapts: 15–20 fps while the board is changing or the clock is short, 10 fps during a normal game, 2 fps when nothing has changed for 30 s. Once the board is found, `drawImage` copies only the board region, downscaled to 256×256, into an `OffscreenCanvas`. That runs on the GPU, so a frame costs about 1 ms.
- Each frame is first reduced to a 32×32 grayscale hash and compared with the last one. Most frames stop there. Piece reading runs only when the hash changes and then holds for 2 frames.
- macOS needs the Screen Recording permission. On first run, show an onboarding screen that checks `systemPreferences.getMediaAccessStatus('screen')` and links to System Settings.
- Capture is in physical pixels and window positions are in DIPs. Convert with the display's `scaleFactor`, separately for each monitor.

### 4.2 Finding the board

- **Auto-detect.** Downscale the frame. Look for the largest axis-aligned square that has strong vertical and horizontal edges at 8 even intervals and squares that alternate between two colors. Chess.com boards are flat and axis-aligned, so this is reliable.
- **Manual fallback.** A hotkey lets you drag a rectangle over the board.
- **Tracking.** Every 2 s, check that the grid lines are still where we expect (cheap). If the browser moved, resized or scrolled, re-detect and move the overlay and panel.
- **Orientation.** Decide from the first readable position: white pieces at the bottom means you are white. Flip if the board flips.

### 4.3 Reading the pieces

Each square is read from its center 70% only. That avoids the coordinate labels, highlight borders and our own badges, which sit in the corners.

- **v1: template matching (M2).** The starting position shows every piece type on both square colors. Take those crops as templates for the current theme and piece set, plus empty light and dark squares. Classify each square by normalized cross-correlation against the templates. No training is needed and it works with any theme. Limit: it has to see a starting position.
- **v2: CNN (M5).** A 13-class classifier (6 white pieces, 6 black, empty) on 48×48 crops. Train it on synthetic renders of many piece sets and board colors, with augmentation for last-move tint, hover highlights, drawn arrows, scaling and blur. Export to ONNX and run all 64 crops as one batch. This lets the app attach mid-game and survive theme changes. Training scripts live in `tools/train-pieces/` (Python, PyTorch).

### 4.4 Frames to moves (GameTracker)

1. Act only on stable frames: the board-region hash is unchanged for 2 consecutive frames (about 200 ms). This skips piece animations and drags.
2. Skip any frame where a square's confidence is below the threshold.
3. Compare the stable placement with the tracker's current position. Ask `chess.js` for the legal move that produces exactly that placement. This covers castling, en passant and promotion (the piece on the promotion square tells us which).
4. If no single move matches, try every two-move sequence (both moves landed between stable frames, as with premoves).
5. If still nothing matches, mark the game as having a gap. Rebuild the FEN from the placement (side to move from the last-move highlight, or by alternation), keep going, and set `has_gaps` on the game.
6. **New game:** the starting position appears after a non-starting one, or the board is reset.
7. **Game over:** `chess.js` reports mate or stalemate, a new game starts, the board stops changing for N minutes, or you end it from the tray. The result is filled in automatically when the board shows it and can be set by hand in the Analyzer otherwise.

Our badges and arrows sit on top of the board, so the capture sees them. The center crop keeps the badges out of the reading. Arrows are semi-transparent, and the v2 CNN is trained with arrows anyway because chess.com draws its own.

## 5. Engine

- Bundle the official Stockfish binaries: macOS arm64, macOS x64, and Windows x64 (an AVX2 build plus a fallback). Spawn with `child_process` and talk UCI over stdin/stdout.
- Defaults: `Threads` = cores − 1, `Hash` = 256 MB, `MultiPV` = 3.
- Two queues:
  - **Live.** Each new position is searched for 400–800 ms (configurable) or to depth 16, whichever comes first. The badge should show within a second of the move.
  - **Refine.** After a game ends, every position is re-searched at depth 22 and the live grades are replaced. The Analyzer shows a "refined" tag once that is done.
- **Search ahead.** While a player is thinking, the engine is already searching the current position with MultiPV 3. If the move they play is one of those 3 lines, its eval is already known and the grade can show in a few milliseconds. Only moves outside the top 3 (usually the mistakes) need a new search of the position after the move.
- Results are cached by FEN and depth, in an in-memory LRU and in the `positions` table, so a position is never searched twice at the same depth.
- Wrapper API: `analyse(fen, { movetime | depth, multipv }) → { lines: [{ pv: uci[], score: { cp } | { mate }, depth }] }`. Calls can be cancelled with `stop`.
- Licence: Stockfish is GPL-3. Shipping it as a separate executable next to the app is fine as long as we include its licence and a link to its source.

## 5.1 Latency budget (move lands → badge shows)

| Step | Time |
|---|---|
| Piece animation on chess.com (the board isn't final until it ends) | 0–200 ms, set by the site |
| Waiting for the next captured frame at 10 fps | 0–100 ms (50 average) |
| Second identical frame to confirm the board is stable | 100 ms |
| Read 64 squares (template match or CNN batch) | 2–5 ms |
| GameTracker legal-move match | < 1 ms |
| Engine: played move was in the top 3 already searched | ~0 ms |
| Engine: new search needed | 300–600 ms |
| Grade, motifs, IPC, overlay redraw | ~20 ms |
| **Total, move in the top 3** | **~150–250 ms** |
| **Total, move outside the top 3** | **~450–850 ms** |

The engine sets the latency, not the capture rate. Going from 10 to 30 fps saves about 35 ms on average and triples the capture cost. Fast premoves can put two moves between stable frames; the tracker's two-move search (4.4, step 4) covers that.

## 6. Grading

All numbers are from the point of view of the player who moved.

```
win%(cp)  = 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)     // lichess formula; mate = 100 or 0
loss      = win%(best line before the move) - win%(after the played move)
```

| Grade | Rule |
|---|---|
| Book | Position and move are in the opening book (lichess `chess-openings` dataset, CC0) |
| Brilliant | Best move or loss < 2, contains a real sacrifice (see below), win% before < 90, win% after ≥ 50 |
| Great | Played the engine's top move and the second-best line is at least 10 win% worse (the only move), or the move turns a losing position into an equal or winning one |
| Best | Played move = engine top move |
| Excellent | loss < 2 |
| Good | loss < 5 |
| Inaccuracy | 5 ≤ loss < 10 |
| Mistake | 10 ≤ loss < 20 |
| Miss | The opponent's last move was a Mistake or Blunder, this move has loss ≥ 10, and the best move would have kept the advantage |
| Blunder | loss ≥ 20 |

**Sacrifice test.** Walk the engine line after the move (4 plies), using static exchange evaluation at each capture. It counts as a sacrifice if the mover ends at least 2 points of material down compared with before the move, and the loss isn't just one side of an even trade. Pawn sacrifices in the first 10 moves don't count.

All thresholds live in `src/shared/grading.config.ts`. Tune them by grading 50 games and comparing with chess.com and lichess reviews of the same games.

**Accuracy.** Per move: `103.1668 * exp(-0.04354 * loss) - 3.1669`, clamped to 0–100. Per game: the lichess method (the average of a volatility-weighted mean and a harmonic mean of per-move accuracy).

## 7. The "why" panel

The panel content is generated without an LLM. The LLM is only used when you ask a question.

Panel layout for the selected move (by default, the last move played):

1. **Header:** `23. Nf3??  Blunder   +1.2 → −3.4`
2. **Better move:** `Best was Qd2 (+1.1)`
3. **Animated line.** A mini board plays the played move, then the engine's continuation for 4–6 plies, on a loop at 700 ms per ply. Each move gets an arrow. It pauses on hover, and the arrow keys step through it. For good moves it plays the line that shows the idea. It's a live board animation, not an image file. A "Save GIF" button draws the frames to a canvas and encodes them with `gifenc`, for sharing.
4. **One or two sentences**, built from motif detection.
5. **Ask why** input.

### 7.1 Motif detection

Run over the refutation line (or the idea line for good moves), using `chess.js` attack maps and static exchange evaluation:

- Hanging piece (undefended, or SEE < 0)
- Fork, pin, skewer, discovered attack
- Mate in N, mate threat, back-rank weakness
- Trapped piece
- Losing the exchange
- Allowing a promotion
- Allowing a forcing check sequence

Each motif has a sentence template filled with real squares and moves:

- "Leaves the knight on f3 undefended. Black plays ...Bxf3 and wins a piece."
- "Allows mate in 3, starting with ...Qh2+."
- "Pins your own knight to the king. After ...Bb4 it can't move."

If no motif is found, say so plainly: "No immediate tactic. The engine prefers Qd2, which keeps pressure on d6."

### 7.2 Writing rules (templates and LLM answers)

- Name the piece and the square. Give the line.
- One idea per sentence. Three sentences at most unless the user asks for more.
- Give the eval in pawns once, not in every sentence.
- No filler or padding: no "Great question", "It's important to note", "Let's dive in", "This move showcases", stacked hedges, exclamation marks or emoji.
- Say "the engine prefers" when we don't know the human reason, rather than inventing one.

Bad: "Great question! This move is actually quite interesting, as it showcases a key strategic concept. It's important to note that the knight plays a crucial role here."
Good: "Nf3 drops the e5 pawn. After ...Nxe5 Nxe5 Qxe5, Black is up a pawn with a centralized queen."

## 8. Ask why (LLM)

- **Model:** `claude-opus-5-5` with `output_config: { effort: "low" }` so answers come back quickly. A "think harder" button re-asks at `medium`. Responses stream into the panel.
- **Context sent with each question:**
  - FEN before and after the move, the move played (SAN), and its grade
  - Eval before and after, and the engine's top 3 lines before the move (SAN with evals)
  - The refutation line and detected motifs
  - The last 6 moves of the game, and which color you play
- **Tool:** `engine_analyse({ fen, moves?, depth? })` returns the top lines for a position. It lets the model check hypotheticals ("what if I take on e5 instead?") rather than guess. Defined with `betaZodTool` and run through `client.beta.messages.toolRunner`, capped at 4 tool calls per answer. Tool inputs are validated with the Zod schema before Stockfish runs.
- **System prompt:** fixed text covering the role, the writing rules from 7.2, and a rule to state only lines and evals that come from the provided engine output or the tool. It never changes between requests, so it is cached with `cache_control` to make follow-up questions cheaper and faster.
- **Refusals:** server-side fallbacks are on (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`), so a declined request is retried on a fallback model inside the same call. If a request still fails, the panel shows a one-line error.
- **History:** each move's Q&A is stored in `chats`. Opening that move in the Analyzer shows the earlier answers.
- **Showing the evidence:** under each answer, show the engine lines the model used (collapsed by default) so you can check it.
- **Credentials:** you paste an API key in Settings and it is stored with Electron `safeStorage`. In development, `ant auth login` works with no key set. Once accounts exist, requests go through a small backend so no key lives on the client.

## 9. Analyzer window

Three columns: game list on the left, board in the center, panel on the right.

**Game list**
- Date, your color, result, accuracy for both sides, and counts of ??, ?, ?!
- Filter by date range, color, result and opening.
- Opponent name and rating are left out of v1. They need text recognition (OCR) on the page or manual entry; see open questions.

**Game view**
- Board with grade badges.
- Move list for both sides with grade icons. Click a move to jump to it; ← and → step.
- Eval graph across the game, with markers on mistakes and blunders. Click to jump.
- Summary: accuracy and count of each grade per side, plus the opening name.
- The same Why panel and Ask why as the overlay.
- Free exploration: move pieces on the board and the engine analyzes the new position live (MultiPV 3). A "Back to game" button returns to the game.
- PGN export with grades as NAGs and the explanations as comments. PGN import, for testing and for games the overlay missed.
- "Re-analyze" at a chosen depth.

**Stats page (after v1)**
- Accuracy over time.
- Blunders per game by phase: opening, middlegame, endgame.
- The motifs you miss most.
- Results by opening and color.

## 10. Data model (SQLite)

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT,
  created_at INTEGER NOT NULL
);                                   -- one local row until accounts exist

CREATE TABLE games (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  source TEXT,                       -- 'screen', 'pgn-import'
  player_color TEXT,                 -- 'w' | 'b'
  result TEXT,                       -- '1-0', '0-1', '1/2-1/2', '*'
  initial_fen TEXT NOT NULL,
  pgn TEXT,
  opening_eco TEXT,
  opening_name TEXT,
  accuracy_white REAL,
  accuracy_black REAL,
  analysis_depth INTEGER,            -- 0 until refined
  has_gaps INTEGER DEFAULT 0
);

CREATE TABLE moves (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  san TEXT NOT NULL,
  uci TEXT NOT NULL,
  fen_before TEXT NOT NULL,
  fen_after TEXT NOT NULL,
  eval_before TEXT,                  -- JSON {cp} or {mate}
  eval_after TEXT,
  best_uci TEXT,
  best_san TEXT,
  loss REAL,
  grade TEXT,
  lines_json TEXT,                   -- top lines before the move
  refutation_json TEXT,              -- line after the played move
  motifs_json TEXT,
  explanation TEXT,
  depth INTEGER,
  detected_at INTEGER,
  PRIMARY KEY (game_id, ply)
);

CREATE TABLE chats (
  id INTEGER PRIMARY KEY,
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  messages_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE positions (             -- engine cache
  fen TEXT NOT NULL,
  depth INTEGER NOT NULL,
  lines_json TEXT NOT NULL,
  PRIMARY KEY (fen, depth)
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE schema_version (version INTEGER NOT NULL);
```

The database lives in `app.getPath('userData')` and is opened with `node:sqlite`. Migrations are numbered SQL files applied at startup.

## 11. UI

Small and quiet. The board stays readable. The visual language follows Cluely's overlay (dark translucent surfaces, a top-centre pill, keyboard hint chips); `docs/DESIGN.md` §3 has the exact tokens and layout rules.

- **Eval bar.** 22 pt wide, 6 pt to the left of the board, full board height. Your side is at the bottom. It animates to each new eval and shows the score (`+1.2`, `M3`) at the end of the side that is ahead.

- **Overlay badge.** A 22 px circle in the top-right corner of the destination square, colored by grade, with a short symbol. It stays until the next move. An optional arrow for the opponent's best reply after a blunder is off by default, since the panel already shows it.
- **Panel.** 320 px, dark, system font. Grade colors are the only accent. It collapses to a 28 px strip that shows only the last grade.
- No sounds and no toasts.
- **Tray menu:** Watch / Pause, Recalibrate board, Open Analyzer, Settings, Quit.
- **Hotkeys** (rebindable): show/hide overlay, show/hide panel, recalibrate, open Analyzer, focus the Ask box.
- **Settings:** engine time per move, threads and hash, which grades get a badge, panel side, launch at login, API key.

| Grade | Symbol | Color |
|---|---|---|
| Brilliant | !! | teal `#1baca6` |
| Great | ! | blue `#5c8bb0` |
| Best | ★ | green `#81b64c` |
| Excellent | ✓ | green `#81b64c` (lighter) |
| Good | ✓ | gray-green `#95b776` |
| Book | book icon | brown `#a88865` |
| Inaccuracy | ?! | yellow `#f7c631` |
| Mistake | ? | orange `#e58f2a` |
| Miss | × | red-orange `#ee6b55` |
| Blunder | ?? | red `#ca3431` |

## 12. Project layout

```
chess-overlay/
  electron.vite.config.ts
  electron-builder.yml
  resources/
    stockfish/{darwin-arm64,darwin-x64,win32-x64}/
    models/pieces.onnx
    openings.tsv
  src/
    main/
      index.ts            app lifecycle
      windows.ts          overlay, panel, analyzer, capture windows
      tray.ts
      hotkeys.ts
      ipc.ts
      tracker.ts          GameTracker
      engine/uci.ts       Stockfish process + UCI parsing
      engine/manager.ts   live and refine queues, cache
      db/migrations/*.sql
      db/repo.ts
      llm/client.ts       Anthropic client, streaming
      llm/tools.ts        engine_analyse tool
      llm/prompt.ts       system prompt
    preload/index.ts
    shared/
      ipc.ts              typed channel definitions
      types.ts
      winprob.ts
      grading.ts
      grading.config.ts
      see.ts              static exchange evaluation
      motifs.ts
      explain.ts          sentence templates
      openings.ts
    renderer/
      capture/            capture.ts, detect-board.ts, templates.ts, classify.ts
      overlay/
      panel/
      analyzer/
      settings/
      ui/                 shared components, board, grade badge
  tools/train-pieces/     synthetic data generation, training, ONNX export
  tests/
```

## 13. Milestones

| # | Scope | Done when |
|---|---|---|
| M0 | Skeleton: electron-vite app, tray, empty windows, settings, SQLite with migrations, macOS permission onboarding | App launches, windows open and close from the tray, settings persist |
| M1 | Engine and grading without vision: Stockfish wrapper, grader, motifs, accuracy, explanation templates. Analyzer with PGN import | On a 50-game test set, grades are within one class of lichess on 90% of moves |
| M2 | Vision v1: capture, board detection, template matching, GameTracker | 20 recorded games reproduce the exact PGN |
| M3 | Live overlay and panel: badges, why panel, animated line, automatic saving, refine queue | Playing a game shows a badge within 1 s of each move, and the game appears in the Analyzer afterwards |
| M4 | Ask why: LLM with the engine tool, streaming, chat history | Answers cite only engine-backed lines on a 30-question test set |
| M5 | Vision v2 (CNN, mid-game attach, theme changes), stats page, GIF export | Per-square accuracy ≥ 99.9% across 10 themes |
| M6 | Shipping: macOS notarization, Windows signing, auto-update, crash reporting | Signed builds install and update on both platforms |
| Later | Accounts, a sync backend (Postgres), history across devices, LLM requests through the backend | |

Building M1 before vision is deliberate. The Analyzer and grader can be tested on imported PGNs, so the core is solid before the hardest part (vision) starts.

## 14. Testing

- **Unit:** win% and accuracy maths, grading thresholds, SEE, and motif detection on curated positions stored as FEN with the expected motif.
- **Vision:** a folder of labeled screenshots for each theme. Target per-square accuracy of 99.9%.
- **Tracker:** synthetic replays. Render PGN games frame by frame at random themes and sizes, add animation frames and noise, and check that the rebuilt PGN matches the source.
- **End to end:** Playwright launches the app with an environment flag that swaps screen capture for a recorded video file, then checks the database contents.

## 15. Risks

| Risk | Mitigation |
|---|---|
| A misread board produces wrong moves | Legal-move check, stable frames only, confidence threshold, gap recovery |
| Overlay is misplaced on HiDPI or multi-monitor setups | Convert physical pixels to DIPs per display; test on 1×, 2× and mixed setups |
| Live analysis is too slow on weak machines | Lower the time per move; single line (no MultiPV) for the live pass |
| Theme change mid-session breaks template matching | Detect a sudden drop in confidence and ask to recalibrate; CNN in M5 |
| LLM states wrong lines | Engine context, the engine tool, the "engine output only" rule, and showing the lines it used |
| Grades disagree with what people expect from chess.com | Tune thresholds against reference reviews; keep them in one config file |
| Stockfish licence | Ship as a separate binary with its licence and source link |

## 16. Open questions

1. macOS only for v1, or macOS and Windows from the start?
2. Licence: MIT for now. Stockfish is downloaded separately, not committed.
3. Opponent names and ratings: read them from the screen (OCR, later) or enter them by hand?
4. Which LLM effort level is acceptable for latency? Measure in M4 and decide.
