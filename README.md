# Rooky

A desktop overlay that grades chess moves as they are played on screen, explains them, and keeps every game for review.

It watches a 2D board in any browser or app, follows the game, and runs Stockfish on each position. Every move gets a grade (Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder), an eval bar sits to the left of the board, and a panel to the right shows why: the engine's line on a small looping board, a one-line explanation, and a box to ask follow-up questions.

![Analyzer](docs/images/analyzer.png)

<p>
  <img src="docs/images/bar.png" width="620" alt="Bar" />
</p>
<p>
  <img src="docs/images/panel.png" width="340" alt="Panel" />
</p>

## What it does

- **Live grading.** Each position is analyzed as soon as it appears, so most moves are graded within a second of being played.
- **Eval bar** to the left of the board, from your side.
- **Why panel.** The best move, the line that punishes a mistake (played on a mini board), and a plain-language explanation built from detected tactics: forks, pins, skewers, discovered attacks, hanging pieces and mates.
- **Ask.** Ask why a move is good or bad: type a question in the bar, or press Why in the panel. Answers come from an open-weight model (gpt-oss) on Rooky's server, which can run Stockfish on your machine to check what-if lines. The lines it used are shown under the answer. Free, with a daily limit, and no API key.
- **Bar.** Ask box, watch status, the last move, the current mode, toggles for the panel, eval bar and badges, and a History list with this game's moves and your past games. Hover an icon to see what it does.
- **Modes.** All shows everything. Learn hides the eval bar and only grades your own moves. White and Black only grade that side's moves. Make your own in Settings > Modes and pick which parts of the overlay it shows. The mode button in the bar switches between them.
- **Review game.** When a game ends, the bar shows a highlighted Review game button that opens it in the Analyzer. Nothing opens on its own. You can turn the button off in Settings > General.
- **Hint.** Press Hint in the bar and the piece Stockfish would move lights up on your board, until the position changes. With an Elo cap, it's the piece a player at that rating would move.
- **Tactic.** Press Tactic in the bar to check the current position for a tactic. Rooky first tells you what kind it is (a fork, a pin, a forced mate), then lights up the piece that starts it if you ask for a hint, and only then the move and the line, played on a small board so you can check your calculation.
- **Out of the way.** The bar, eval bar and panel hide while the Analyzer is open, and come back when you close it or press Start a session. They stay on the desktop where the board is when you switch desktops.
- **Panel size.** Drag either side edge of the panel to any width, or pick Small, Medium or Large from the button in the panel header. In the Analyzer, drag the line between columns to resize the games list or the side column; double-click it to reset.
- **Covered boards.** If the bar sits over the board, it moves just off it, because pieces under it can't be read. Squares still covered by Rooky's own windows count as unknown, so a move is only recorded once it can be told apart from the others.
- **Chess.com account.** Link your username to see your ratings per time control, a rating-over-time chart and your recent games. Send any of them to the Analyzer for a full review. Only chess.com's public API is used: no login, and the app identifies itself with a generic User-Agent.
- **Analyzer.** Every game the overlay sees is saved. Review it later with the move list, eval graph, accuracy, the engine's top three lines and a free-exploration board. Click a grade count (say, Black's 2 mistakes) to jump to those moves. Retry a mistake to find the better move yourself. A progress bar shows how far the review is and about how long is left. PGN import and export.

## Requirements

- macOS (Apple Silicon or Intel). Windows and Linux builds are configured but untested.
- Stockfish 19. `npm run fetch:stockfish` downloads the official binary into `resources/stockfish/`. A Homebrew install (`brew install stockfish`) or a binary on `PATH` also works.
- Screen Recording permission (macOS asks the first time). Rooky records the screen only during a session: opening the Analyzer stops it, and Start a session turns it back on.
- For Ask: an internet connection. The app registers with the Ask server on first use and keeps the install token encrypted with Electron `safeStorage`. The server is in `proxy/`; see `proxy/README.md` to deploy your own.

## Run from source

```sh
npm install
npm run fetch:stockfish
npm run dev
```

Only the bar appears, at the top of the screen. Drag it anywhere. Open the Analyzer with ⌘⇧A or from the menu bar icon. Open a chess board and start a new game: the overlay learns how the pieces look from the starting position, then follows the game. After that it can join games already in progress on the same board theme.

## Shortcuts

| Shortcut | Action |
|---|---|
| ⌘\ | Show or hide the overlay |
| ⌘↵ | Ask why about the selected move |
| ⌘⇧\ | Start or pause watching |
| ⌘⇧L | Find the board again |
| ⌘⇧A | Open the Analyzer |
| ⌘⇧← / ⌘⇧→ | Previous or next move |
| ⌘⇧↑ / ⌘⇧↓ | Scroll the panel |
| ⌘⇧K | Clear the chat for the selected move |
| ⌘⌥P | Show or hide the move panel |
| ⌘⌥E | Show or hide the eval bar |
| ⌘⌥G | Show or hide grade badges |
| ⌘⌥Y | Open or close history |

On Windows and Linux, ⌘ is Ctrl and ⌥ is Alt. All shortcuts can be changed in Settings.

## Build

```sh
npm run dist
```

Builds a `.dmg` and `.zip` in `dist/`, with Stockfish from `resources/stockfish/` bundled. Builds are unsigned unless signing is set up for electron-builder.

## Development

```sh
npm test          # unit tests; engine tests run when Stockfish is installed
npm run typecheck
```

Environment variables for development:

| Variable | Effect |
|---|---|
| `CHESS_OVERLAY_USER_DATA=<dir>` | Use a separate data folder |
| `CHESS_OVERLAY_IMPORT=<file.pgn>` | Import a PGN at launch |
| `CHESS_OVERLAY_FAKE_SCREEN=<dir>` | Feed the PNGs in `<dir>` to the capture window instead of the screen |
| `CHESS_OVERLAY_NO_WATCH=1` | Don't start watching at launch |
| `CHESS_OVERLAY_NO_SHORTCUTS=1` | Don't register global shortcuts |
| `CHESS_OVERLAY_LOG_LIVE=1` | Also print the live log (watch states, board readings, moves) to the terminal. It is always written to `live.log` in the data folder |
| `CHESS_OVERLAY_SNAPSHOT_DIR=<dir>` | Save PNGs of every window after a delay, then quit |

Design and plan: [docs/DESIGN.md](docs/DESIGN.md), [docs/PLAN.md](docs/PLAN.md).

## How it works

Electron app. A hidden window captures the screen and finds the board from its grid lines, then reads each square against piece templates learned from the starting position. The main process turns readings into moves with chess.js, runs Stockfish 19 over UCI, grades moves with lichess-style win percentages, and stores games in SQLite (`node:sqlite`). Ask sends questions to a Cloudflare Worker (`proxy/`) that calls an open-weight model through an OpenAI-compatible host, with Stockfish as a tool that runs in the app.

## License

MIT. Stockfish is a separate GPL-3.0 program; when bundled, its license ships next to it in `resources/stockfish/`.
