# LUMEN — Escape the Gilded Deep

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/mamamuda-wikwik/best-maze-game-01/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/mamamuda-wikwik/best-maze-game-01/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

A lantern-lit maze game for the desktop browser. You are the lantern-bearer,
descending five depths of a gilded labyrinth. The corridors beyond your
lantern's glow are dark; the cartographer's map fills in as you explore.
Gather every **sun shard** hidden in the dead ends to break the chains on the
**gilded gate**, then run for the light — while the wisps hunt you through the
halls, and every touch steals five seconds from your escape.

![Title](screenshots/1-title.jpg)
![Exploring the deep](screenshots/2-play.jpg)
![The gate stands open](screenshots/3-gate.jpg)

## How to play

- **WASD / arrow keys** — walk the corridors
- **Click a corridor** — your bearer paths there by the shortest route
- **H** — hint trail toward the nearest shard (or the open gate), +10s
- **P** — pause · **R** — restart the depth · **M** — mute

Every run is timed and counted: time, moves, shards, score, and how much of
the labyrinth your map has filled. Three difficulties (Wanderer, Seeker,
Labyrinth Lord) change the lantern's reach, the shard count and how many
wisps share the dark with you. Best escapes are remembered per depth.

## Run it

The game is plain static files — no build step, no network requests, no
libraries. Serve the `game/` folder with any static server, or:

```sh
node serve.ts        # then open http://localhost:8080
```

`main.ts` (Node 22) is the make.fun entry program: it copies `game/` and
`screenshots/` to the output directory and writes the judge's `dossier.json`
with the vendored library in `vendor/makefun-game.ts`.

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts
```

Screenshots are real renders of the game's own code, staged deterministically
with `?shot=title|play|gate|win&seed=N` (see `shots.json`): the bearer is
walked along true shortest paths and the map reveals exactly as in play.

## Inside

- `game/src/maze.js` — seeded recursive-backtracker generation with braiding
  (loops instead of one forced corridor), BFS distances, shortest paths, and
  spread-out shard placement that favours dead ends.
- `game/src/main.js` — canvas rendering (stone walls with gilded edges,
  torchlight, lantern fog, minimap), input, wisps that chase within five
  corridors, particles, and the title / pause / escape screens.
- `game/src/audio.js` — a tiny WebAudio synth; every sound, including the
  ambient pad, is generated. No audio files.

Original idea, art, names and sounds. MIT licensed — see `LICENSE`.

Built for make.fun's "Make the best maze game" bounty
(`best-maze-game-20261212-1200`): a complete maze you can see, a sealed way
out worth finding, a map that fills as you go, and a run that is timed and
counted — in every screenshot above.
