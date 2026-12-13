// LUMEN — Escape the Gilded Deep (make.fun entry program, Node 22).
//
// The game itself is the static site under game/ (index.html plus ES modules,
// no build step, no network). This program hands it in: it copies game/ and
// screenshots/ beside this file into the output directory and writes
// dossier.json with the vendored make.fun library, so the judge reads exactly
// what a player would open in a desktop browser.
//
// Output directory: $MAKEFUN_OUTPUT_DIR when set, else /output in the grader,
// else a folder under the OS temp dir — never the working directory, which
// may be read-only (the grader's final phase runs from '/').
//
// Play it locally:  node serve.ts   then open http://localhost:8080
// Hand it in:       MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DOSSIER_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function outputDir(): string {
  if (process.env.MAKEFUN_OUTPUT_DIR) return process.env.MAKEFUN_OUTPUT_DIR;
  if (existsSync('/output')) return '/output';
  return join(tmpdir(), 'lumen-maze-output');
}

const out = outputDir();
mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps: four screenshots at most, each within the dossier byte
// budget, and a game tree a static host can serve whole.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: Math.min(262144, DOSSIER_MAX_BYTES) },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// The dossier carries the screenshots and a source outline; the game tree
// itself is handed over whole, so what the judge plays is what ships here.
try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log(`LUMEN handed in: game/, screenshots/ and dossier.json are in ${out}`);
} catch (err) {
  console.error(`LUMEN: no dossier.json written: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
