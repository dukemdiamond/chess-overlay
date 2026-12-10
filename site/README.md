# Rooky site

The download page for Rooky. Static HTML, CSS and a little JavaScript, no build step.

Preview it locally:

```sh
cd site && python3 -m http.server 8765
```

Then open http://127.0.0.1:8765.

## What's in it

- `index.html`: the page.
- `css/site.css`: styles. Google Sans Flex throughout (SIL Open Font License, see `assets/fonts`). The light background and its grain copy usejog.com's.
- `js/site.js`: theme switch, the moving rows, and the interactive review.
- `js/game.js`: Hikaru Nakamura vs Magnus Carlsen, chess.com blitz, 5 November 2026, as reviewed by Rooky with Stockfish 19 at depth 16. The grades, evals and sentences are the app's own output. The answer in the hero and the Ask card were written for the page.

## Credits

- Chess pieces: Colin M.L. Burnett (Cburnett), CC BY-SA 3.0, from Wikimedia Commons.
