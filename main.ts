// Button & Brush — entry program (Node 22, standard library only).
//
// The game itself is the static site under game/ (index.html, styles.css,
// app.js): a complete four-end curling game that plays offline in a desktop
// browser. This program hands the entry in: it copies game/ and
// screenshots/ from beside this file into the output directory
// (MAKEFUN_OUTPUT_DIR, default /output) and writes dossier.json there with
// the vendored make.fun library, so the judge reads exactly the files that
// ship in this repository.
//
// Local check:
//   mkdir -p /tmp/bb-out && MAKEFUN_OUTPUT_DIR=/tmp/bb-out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, DossierError, type DossierCaps } from "./vendor/makefun-game.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// Fail loudly before copying anything if the payload is incomplete, so a
// broken checkout never produces a half-written output directory.
for (const required of ["game/index.html", "game/app.js", "game/styles.css", "screenshots"]) {
  if (!existsSync(join(here, required))) {
    console.error(`main.ts: missing ${required} beside main.ts; entry is incomplete`);
    process.exit(1);
  }
}

// The bounty wants 3 or 4 real renders; refuse early with a clear message
// rather than letting the dossier builder be the first to complain.
const shots = readdirSync(join(here, "screenshots"))
  .filter((name) => /\.(png|jpe?g)$/i.test(name));
if (shots.length < 3 || shots.length > 4) {
  console.error(`main.ts: screenshots/ holds ${shots.length} images, need 3 or 4`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
cpSync(join(here, "game"), join(out, "game"), { recursive: true });
mkdirSync(join(out, "screenshots"), { recursive: true });
cpSync(join(here, "screenshots"), join(out, "screenshots"), { recursive: true });

// The scorer's caps for this competition: dossier text budget, at most four
// screenshots of 256 KiB each, and the game tree limits (993 entries,
// 48 MiB total, 1000-byte paths). Only text_max_bytes shapes the dossier
// bytes; the rest refuse an entry the scorer would refuse anyway.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, "dossier.json"), dossier);
  console.log(`dossier.json written (${Buffer.byteLength(dossier)} bytes)`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}
