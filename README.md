# Button & Brush

[![make.fun](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?ref=wtxbaxzn)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/reid01-code/button-brush-curling/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?ref=wtxbaxzn)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/reid01-code/button-brush-curling/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?ref=wtxbaxzn)

A complete, original curling game that runs offline in a desktop browser
from plain static files — no build step, no libraries, no network requests.
Entry for the make.fun bounty
[Make the best curling game](https://make.fun/bounty/best-curling-game-20261228-2125?ref=wtxbaxzn).

## The game

Four ends, eight stones per team per end, you (red) against an AI rival
(yellow). The sheet is seen from above: pebbled ice, the house with its
blue, white and red rings, hog line, back line, tee line and hacks. A live
scoreboard tracks the end, the hammer, stones left and the running score.

- **Aim** with the mouse or ← → / A D; a dashed line predicts the curl.
- **Weight** by holding Space (or dragging on the sheet) and releasing, or
  set the power bar and press *Slide the stone*.
- **Curl** with Q / E or the handle buttons — the stone bends late, as it
  slows, the way real curling stones do.
- **Brush** while your stone slides: sweep the mouse just ahead of it (or
  hold S / the Brush button) to polish the ice. Brushing cuts friction and
  straightens the line, leaving a visible brush trail on the sheet.
- Real rules where they matter: hog-line removal, stones through the back
  come off, closest stone scores with every nearer stone counting, blank
  ends keep the hammer, and the hammer passes to the team that did not
  score. The rival draws, guards and takes out your shot rock, and sweeps
  its own stones when they are dying short.
- Synthesised sound (slide rumble, stone clicks, brush swishes) via
  WebAudio — no audio files.

## Play it

Open `game/index.html` in a desktop browser, or serve the folder:

```sh
python3 -m http.server --directory game 8080
# then visit http://localhost:8080
```

Demo boards for a quick look: `game/index.html?demo=mid` (a stone sliding
in with its brush trail), `?demo=aim`, `?demo=end`, `?demo=title`.

## Layout

- `game/index.html`, `game/styles.css`, `game/app.js` — the whole game.
- `screenshots/` — real renders of the game (mid-end sweep, aiming, end
  complete, opening board).
- `main.ts` — Node 22 entry program: copies `game/` and `screenshots/` to
  `MAKEFUN_OUTPUT_DIR` (default `/output`) and writes `dossier.json` with
  the vendored library.
- `vendor/makefun-game.ts` — make.fun kit library, copied unchanged.

## Licence

MIT — see [LICENSE](LICENSE).
