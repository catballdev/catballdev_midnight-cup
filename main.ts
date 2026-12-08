// Midnight Cup hand-in program (Node 22, standard library only).
//
// The game itself is the static site under game/: plain ES modules and a
// canvas, no build step and no network requests, so game/index.html plays
// offline in a desktop browser. This program is only the courier the grader
// runs: it copies game/ and screenshots/ beside itself into /output (or
// MAKEFUN_OUTPUT_DIR outside the grader) and writes /output/dossier.json
// with the vendored make.fun library, byte for byte as the gate rebuilds it.
// Two runs over the same repository write identical bytes.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const repoDir = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps for a game entry: dossier text, screenshot count and
// size, and the game tree's file count, total bytes and path length.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyTree(name: string): void {
  const from = join(repoDir, name);
  const to = join(outputDir, name);
  mkdirSync(to, { recursive: true });
  if (existsSync(from)) cpSync(from, to, { recursive: true });
}

mkdirSync(outputDir, { recursive: true });
copyTree('game');
copyTree('screenshots');

try {
  const dossier = buildDossier(outputDir, caps);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  console.log('midnight-cup: game, screenshots and dossier.json written to ' + outputDir);
} catch (err) {
  if (err instanceof DossierError) {
    console.error('midnight-cup: dossier refused: ' + err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
