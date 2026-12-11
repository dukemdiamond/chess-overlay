The first public release of Rooky: live move grades next to your chess board, with the reason for each one.

## Download

| | File |
|---|---|
| Mac with Apple silicon (M1 and later) | [Rooky-arm64.dmg](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-arm64.dmg) |
| Mac with Intel | [Rooky-x64.dmg](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-x64.dmg) |
| Windows 10 or 11 (beta) | [Rooky-Setup-x64.exe](https://github.com/dukemdiamond/rooky/releases/latest/download/Rooky-Setup-x64.exe) |

macOS 12 or later. The `.zip` files hold the same Mac app, for people who prefer them.

## Installing

**Mac.** Open the `.dmg` and drag Rooky into Applications. Rooky isn't notarized by Apple yet, so macOS stops it the first time: open **System Settings › Privacy & Security**, scroll down and click **Open Anyway**. macOS then asks for Screen Recording permission, which Rooky needs to see the board.

**Windows (beta).** Run the installer. If SmartScreen warns about an unknown publisher, click **More info**, then **Run anyway**. The Windows version runs the same code as the Mac one but has had far less testing, so please [report what breaks](https://github.com/dukemdiamond/rooky/issues).

## What's in it

- Grades for every move as it's played, with an eval bar and a panel that shows the better move and the line.
- Ask: questions about any move, answered by an open-weight model that checks its lines with Stockfish. Free, with a daily limit.
- Hint and Tactic buttons, modes (All, Learn, White, Black, or your own) and an optional Elo cap.
- Every game is saved for review in the Analyzer, with accuracy, game rating, an eval graph and retry-the-mistake.
- Link chess.com or Lichess to see your ratings and games, and to fill in opponents, results and time controls for games Rooky recorded.
