<div align="center">

<img src="site/assets/app-icon.png" width="96" alt="Rooky" />

# Rooky

**Live analysis for every game you play.**

Rooky sits next to your board on chess.com, Lichess or any 2D board on your screen.<br />
It grades each move in about a second and tells you why.

[**Download for Mac**](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-arm64.dmg) &nbsp;·&nbsp;
[Intel Mac](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-x64.dmg) &nbsp;·&nbsp;
[Windows (beta)](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-Setup-x64.exe) &nbsp;·&nbsp;
[rookychess.com](https://www.rookychess.com)

[![Latest release](https://img.shields.io/github/v/release/dukemdiamond/rooky?label=release&color=0e1726)](https://github.com/dukemdiamond/rooky/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-0e1726)](LICENSE)
![Runs on macOS 12+ and Windows](https://img.shields.io/badge/runs%20on-macOS%2012%2B%20%C2%B7%20Windows-0e1726)
[![CI](https://github.com/dukemdiamond/rooky/actions/workflows/ci.yml/badge.svg)](https://github.com/dukemdiamond/rooky/actions/workflows/ci.yml)

<br />

<img src="docs/images/demo.gif" width="880" alt="Rooky following the end of Nakamura vs Carlsen: it grades each move, marks 34...Kg8 as a blunder, then answers a question about it." />

<sub>The end of Nakamura vs Carlsen, a 3-minute game. Rooky grades each move, flags 34...Kg8 as a blunder, then explains it.</sub>

</div>

<br />

## Contents

- [What it does](#what-it-does)
- [Install](#install)
- [Using it](#using-it)
- [Shortcuts](#shortcuts)
- [Privacy](#privacy)
- [Build from source](#build-from-source)
- [How it works](#how-it-works)
- [License and credits](#license-and-credits)

## What it does

### While you play

| | |
|---|---|
| **Move grades** | Every move gets a grade as it's played, from Brilliant and Best down to Mistake and Blunder, shown as a badge on the board. Positions are analyzed as soon as they appear, so most grades land within a second. |
| **Eval bar** | Next to the board, from your side. |
| **Why panel** | The better move, the line that punishes a mistake (played out on a small board), and a one-line reason built from the tactics Stockfish finds: forks, pins, skewers, discovered attacks, hanging pieces and mates. |
| **Ask** | Ask about any move in plain words. Answers come from an open-weight model on Rooky's server, which checks its lines with Stockfish on your computer first. Free, with a daily limit, and no API key. |
| **Hint and Tactic** | Hint lights up the piece Stockfish would move. Tactic tells you what kind of tactic the position has, then the piece that starts it, and only then the full line, so you can check your own calculation. |
| **Modes** | All shows everything. Learn hides the eval bar and grades only your moves. White and Black grade one side. Make your own in Settings and set the one you want as active. |
| **Elo cap** | Suggests the move Stockfish would play at a given rating instead of its best move. Grades don't change. |
| **Game endings** | Checkmate and stalemate end a game on the spot. With a linked account, Rooky also catches resignations, timeouts and agreed draws once the site lists the game. |

### After you play

| | |
|---|---|
| **Analyzer** | Every game is saved. Review it with the move list, eval graph, accuracy, a game rating, the engine's top three lines and a free board to try ideas. Click a grade count to jump to those moves. |
| **Retry a mistake** | Go back to a position you got wrong and find the better move yourself. |
| **Games library** | Full and compact views with time control, result, accuracy and opening. Search by player or opening. PGN import and export. |
| **chess.com and Lichess** | Link a username to see your ratings per time control, a rating chart and your recent games, and send any of them to the Analyzer. Rooky also fills in opponents, results and time controls for games it recorded. Only the sites' public APIs are used, with no login. |

<table>
  <tr>
    <td width="64%"><img src="docs/images/review.png" alt="The Analyzer reviewing Nakamura vs Carlsen, with accuracy, game rating, grade counts and the blunder 34...Kg8" /></td>
    <td width="36%"><img src="docs/images/ask.png" alt="The move panel answering why e6 is a book move" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Game review in the Analyzer</sub></td>
    <td align="center"><sub>The panel, with an answer from Ask</sub></td>
  </tr>
</table>

## Install

| | Download |
|---|---|
| Mac with Apple silicon (M1 and later) | [Rooky-arm64.dmg](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-arm64.dmg) |
| Mac with Intel | [Rooky-x64.dmg](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-x64.dmg) |
| Windows 10 or 11 (beta) | [Rooky-Setup-x64.exe](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-Setup-x64.exe) |

**Mac** (macOS 12 or later). Open the `.dmg` and drag Rooky into Applications. Rooky isn't notarized by Apple yet, so macOS stops it the first time you open it: go to **System Settings › Privacy & Security**, scroll down and click **Open Anyway**. You only do this once. macOS then asks for Screen Recording permission, which Rooky needs to see the board.

**Windows** (beta). Run the installer. If SmartScreen warns about an unknown publisher, click **More info**, then **Run anyway**. The Windows version runs the same code as the Mac one but has had far less testing. Please [open an issue](https://github.com/dukemdiamond/rooky/issues) when something breaks.

Stockfish comes with the app. Nothing else to install.

## Using it

1. Open Rooky. A small bar appears at the top of the screen; drag it anywhere.
2. Open a board in your browser and start a new game. Rooky learns how your pieces look from the starting position, then follows the game. After that it can also pick up games already in progress on the same board theme.
3. Grades, the eval bar and the panel appear as moves are played. Press **Why** or type in the bar to ask about a move.
4. When the game ends, the bar offers **Review game**, which opens it in the Analyzer.

<details>
<summary><b>Modes in Settings</b></summary>
<br />
<img src="docs/images/modes.png" width="760" alt="Settings, Modes: All is active, Learn is open for editing" />
</details>

## Shortcuts

| Mac | Windows | Action |
|---|---|---|
| `⌘ \` | `Ctrl \` | Show or hide the overlay |
| `⌘ ↵` | `Ctrl Enter` | Ask why about the selected move |
| `⌘ ⇧ \` | `Ctrl Shift \` | Start or pause watching |
| `⌘ ⇧ L` | `Ctrl Shift L` | Find the board again |
| `⌘ ⇧ A` | `Ctrl Shift A` | Open the Analyzer |
| `⌘ ⇧ ←` `→` | `Ctrl Shift ←` `→` | Previous or next move |
| `⌘ ⇧ ↑` `↓` | `Ctrl Shift ↑` `↓` | Scroll the panel |
| `⌘ ⇧ K` | `Ctrl Shift K` | Clear the chat for the selected move |
| `⌘ ⌥ P` | `Ctrl Alt P` | Show or hide the move panel |
| `⌘ ⌥ E` | `Ctrl Alt E` | Show or hide the eval bar |
| `⌘ ⌥ G` | `Ctrl Alt G` | Show or hide grade badges |
| `⌘ ⌥ Y` | `Ctrl Alt Y` | Open or close history |

Every shortcut can be changed in Settings.

## Privacy

- Rooky reads the screen only while a session is running. Opening the Analyzer stops it, and **Start a session** turns it back on. Frames stay in memory and are never saved or sent anywhere.
- Games are stored in a SQLite database on your computer.
- Ask is the only feature that sends anything: the move, the position and your question go to Rooky's server ([`proxy/`](proxy)), which passes them to the model. The app registers once and keeps its install token encrypted on disk.
- chess.com and Lichess are read through their public APIs, with a generic User-Agent and no login.

## Build from source

Requires Node 24.

```sh
npm install
npm run fetch:stockfish   # downloads the official Stockfish binary for this machine
npm run dev
```

Package it:

```sh
npm run build
npx electron-builder --mac   # Rooky-arm64.dmg and Rooky-x64.dmg in dist/
npx electron-builder --win   # Rooky-Setup-x64.exe
```

For the Intel Mac and Windows builds, fetch their engines first: `node scripts/fetch-stockfish.mjs darwin x64` and `node scripts/fetch-stockfish.mjs win32 x64`. Builds are ad-hoc signed, not notarized.

**Releases.** Push a tag like `v0.2.0`. [`release.yml`](.github/workflows/release.yml) builds the Mac downloads on macOS and the Windows installer on Windows, then publishes them with the notes in [`.github/release-notes.md`](.github/release-notes.md). File names don't include the version, so the `releases/latest/download/...` links here and on the site always get the newest build.

<details>
<summary><b>Tests and development settings</b></summary>
<br />

```sh
npm test            # unit tests; engine tests run when Stockfish is installed
npm run typecheck
```

| Variable | Effect |
|---|---|
| `CHESS_OVERLAY_USER_DATA=<dir>` | Use a separate data folder |
| `CHESS_OVERLAY_IMPORT=<file.pgn>` | Import a PGN at launch |
| `CHESS_OVERLAY_FAKE_SCREEN=<dir>` | Feed the PNGs in `<dir>` to the capture window instead of the screen |
| `CHESS_OVERLAY_NO_WATCH=1` | Don't start watching at launch |
| `CHESS_OVERLAY_NO_SHORTCUTS=1` | Don't register global shortcuts |
| `CHESS_OVERLAY_LOG_LIVE=1` | Also print the live log to the terminal. It is always written to `live.log` in the data folder |
| `CHESS_OVERLAY_SNAPSHOT_DIR=<dir>` | Save PNGs of every window after a delay, then quit |
| `ROOKY_AI_URL=<url>` | Send Ask to your own server instead of Rooky's |

</details>

## How it works

```
screen ─► capture window ─► finds the board from its grid lines,
                            reads each square against piece looks learned at the start position
                                  │
                                  ▼
          main process ─► moves (chess.js) ─► Stockfish over UCI ─► grades
                                  │                                   │
                                  ▼                                   ▼
                      games in SQLite (node:sqlite)      bar · eval bar · panel · Analyzer
```

- **Electron** app with a hidden capture window, a transparent overlay over the board, the bar, the panel and the Analyzer.
- **Grading** uses Lichess-style win percentages from **Stockfish 19** (18 on Intel Macs).
- **Ask** goes to a Cloudflare Worker in [`proxy/`](proxy) that calls an open-weight model (gpt-oss-120b) through an OpenAI-compatible host. The model can call Stockfish, which runs in the app. See [docs/AI.md](docs/AI.md) and [proxy/README.md](proxy/README.md) to run your own.
- **Site**: [`site/`](site), live at [rookychess.com](https://www.rookychess.com).

More detail: [docs/DESIGN.md](docs/DESIGN.md) and [docs/PLAN.md](docs/PLAN.md).

## License and credits

Rooky is [MIT licensed](LICENSE).

- [Stockfish](https://stockfishchess.org) is a separate GPL-3.0 program. It ships next to the app with its license.
- Chess pieces by [Cburnett](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces), CC BY-SA 3.0.
- Font: [Google Sans Flex](https://fonts.google.com/specimen/Google+Sans+Flex), SIL Open Font License.
