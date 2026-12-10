# Rooky site

The download page for Rooky. Static HTML, CSS and a little JavaScript, no build step.

Preview it locally:

```sh
cd site && python3 -m http.server 8765
```

Then open http://127.0.0.1:8765.

## What's in it

- `index.html`: the page.
- `css/site.css`: styles. Google Sans Flex for headings, Inter for everything else (both under the SIL Open Font License, see `assets/fonts`).
- `js/site.js`: theme switch, the moving rows, and the interactive review.
- `js/opera.js`: Morphy's Opera Game (Paris, 1858) as reviewed by Rooky with Stockfish at depth 18. The grades, evals and sentences are the app's own output.

## Credits

- Paintings, all public domain: Sofonisba Anguissola, *The Chess Game* (1555); Thomas Eakins, *The Chess Players* (1876, the Met, CC0); Lucas van Leyden, *The Game of Chess* (about 1508). From Wikimedia Commons.
- Chess pieces: Colin M.L. Burnett (Cburnett), CC BY-SA 3.0, from Wikimedia Commons.
