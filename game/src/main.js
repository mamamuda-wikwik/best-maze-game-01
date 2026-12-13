// LUMEN — Escape the Gilded Deep.
// A lantern-lit maze: gather every sun shard to unseal the gilded gate, then
// escape. The map fills in as you explore; wisps steal five seconds a touch.
// Keyboard (arrows / WASD) or click a corridor and your lantern-bearer walks
// the shortest path there. Five depths, three difficulties, timed runs.

import { DIRS, makeRng, generateMaze, neighbours, distances, findPath, pickSpreadCells } from './maze.js';
import { ensureAudio, setMuted, isMuted, sfx, startAmbient, stopAmbient } from './audio.js';

const W = 1280;
const H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

const LEVELS = [
  { name: 'The Shallow Vault', cols: 15, rows: 11 },
  { name: 'Halls of Echoes', cols: 19, rows: 13 },
  { name: 'The Sunken Gallery', cols: 23, rows: 15 },
  { name: 'Vault of the Drowned King', cols: 27, rows: 17 },
  { name: 'The Gilded Deep', cols: 31, rows: 19 },
];
const DIFFICULTIES = [
  { id: 'wanderer', name: 'Wanderer', fog: 3.4, wisps: 1, shards: 3, blurb: 'a wide lantern glow' },
  { id: 'seeker', name: 'Seeker', fog: 2.7, wisps: 2, shards: 4, blurb: 'the intended descent' },
  { id: 'lord', name: 'Labyrinth Lord', fog: 2.1, wisps: 3, shards: 5, blurb: 'dark, crowded, unforgiving' },
];

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const shotSeed = Number(params.get('seed') || 7);

const game = {
  screen: 'title', // title | play | pause | win
  level: 1,
  difficulty: 1,
  maze: null,
  cell: 32,
  originX: 40,
  originY: 96,
  player: { x: 0, y: 0, cell: 0, target: null, facing: 1, stepPhase: 0 },
  path: [],
  held: [],
  shards: [],
  shardsGot: 0,
  gate: 0,
  gateOpen: false,
  wisps: [],
  explored: null,
  time: 0,
  moves: 0,
  hints: 3,
  hintPath: null,
  hintUntil: 0,
  invuln: 0,
  flash: 0,
  penaltyText: null,
  particles: [],
  floaters: [],
  confetti: [],
  buttons: [],
  hover: null,
  message: '',
  messageUntil: 0,
  par: 0,
  solution: 0,
  stars: 0,
  seed: 1,
  startedAt: 0,
  backdrop: null,
};

function announce(text) {
  statusEl.textContent = text;
}

function fmtTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function bestKey() {
  return `lumen-best-${game.level}-${DIFFICULTIES[game.difficulty].id}`;
}

function loadBest() {
  try {
    const v = Number(localStorage.getItem(bestKey()));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

function saveBest() {
  try {
    const prev = loadBest();
    if (!prev || game.time < prev) localStorage.setItem(bestKey(), String(game.time));
  } catch { /* storage is a nicety, never a requirement */ }
}

// ---------------------------------------------------------------- level setup

function startLevel(level, difficulty, seed) {
  game.level = level;
  game.difficulty = difficulty;
  game.seed = seed ?? Math.floor(Math.random() * 1e9);
  const spec = LEVELS[level - 1];
  const diff = DIFFICULTIES[difficulty];
  const rng = makeRng(game.seed + level * 7919);
  game.maze = generateMaze(spec.cols, spec.rows, rng, 0.32);
  const { cols, rows } = game.maze;
  game.cell = Math.floor(Math.min(900 / cols, 584 / rows));
  game.originX = 40 + (900 - game.cell * cols) / 2;
  game.originY = 96 + (584 - game.cell * rows) / 2;

  const start = 0;
  const dist = distances(game.maze, start);
  // The gate stands in the farthest reachable cell from the entrance.
  let gate = start;
  for (let i = 0; i < cols * rows; i += 1) if (dist[i] > dist[gate]) gate = i;
  game.gate = gate;
  game.solution = dist[gate];
  game.par = Math.round(game.solution * 0.5 + diff.shards * 16 + level * 6);

  const banned = new Set([start, gate]);
  const shardCells = pickSpreadCells(game.maze, dist, diff.shards, rng, banned);
  game.shards = shardCells.map((cell) => ({ cell, taken: false, phase: rng() * Math.PI * 2 }));
  game.shardsGot = 0;
  game.gateOpen = false;

  game.player = { x: 0, y: 0, cell: start, target: null, facing: 1, stepPhase: 0 };
  game.path = [];
  game.held = [];
  game.explored = new Uint8Array(cols * rows);
  game.time = 0;
  game.moves = 0;
  game.hints = 3;
  game.hintPath = null;
  game.invuln = 0;
  game.flash = 0;
  game.particles = [];
  game.floaters = [];
  game.confetti = [];

  const wispCells = pickSpreadCells(game.maze, dist, diff.wisps + level - 1, rng,
    new Set([start, gate, ...shardCells]));
  game.wisps = wispCells.map((cell, i) => ({
    cell,
    x: cell % cols,
    y: Math.floor(cell / cols),
    target: null,
    phase: i * 1.7,
    speed: 2.6 + level * 0.18,
  }));

  reveal();
  game.screen = 'play';
  game.message = `Gather ${diff.shards} sun shards to unseal the gate`;
  game.messageUntil = performance.now() + 4200;
  announce(`Level ${level}, ${spec.name}. Gather ${diff.shards} sun shards, then reach the gilded gate.`);
  startAmbient();
}

function cellXY(index) {
  return { x: index % game.maze.cols, y: Math.floor(index / game.maze.cols) };
}

function cellCenter(index) {
  const { x, y } = cellXY(index);
  return {
    x: game.originX + (x + 0.5) * game.cell,
    y: game.originY + (y + 0.5) * game.cell,
  };
}

function reveal() {
  const fog = DIFFICULTIES[game.difficulty].fog;
  const px = game.player.x;
  const py = game.player.y;
  const r = Math.ceil(fog);
  const cx = Math.round(px);
  const cy = Math.round(py);
  for (let y = cy - r; y <= cy + r; y += 1) {
    for (let x = cx - r; x <= cx + r; x += 1) {
      if (x < 0 || y < 0 || x >= game.maze.cols || y >= game.maze.rows) continue;
      if (Math.hypot(x - px, y - py) <= fog) game.explored[y * game.maze.cols + x] = 1;
    }
  }
}

function exploredShare() {
  if (!game.explored) return 0;
  let seen = 0;
  for (const v of game.explored) seen += v;
  return seen / game.explored.length;
}

function score() {
  const base = game.shardsGot * 250 + (game.level - 1) * 600;
  return Math.max(0, Math.round(base - game.time * 2 - game.moves));
}

// ------------------------------------------------------------------- updating

function tryStep(dir) {
  const p = game.player;
  if (p.target !== null) return false;
  const { x, y } = cellXY(p.cell);
  const nx = x + dir.x;
  const ny = y + dir.y;
  if (nx < 0 || ny < 0 || nx >= game.maze.cols || ny >= game.maze.rows) return false;
  if (game.maze.walls[p.cell] & dir.bit) {
    sfx.bump();
    return false;
  }
  p.target = ny * game.maze.cols + nx;
  if (dir.x !== 0) p.facing = dir.x;
  return true;
}

function arrive() {
  const p = game.player;
  p.cell = p.target;
  p.target = null;
  const { x, y } = cellXY(p.cell);
  p.x = x;
  p.y = y;
  game.moves += 1;
  sfx.step();
  reveal();
  spawnDust(p.x, p.y, 3, 'rgba(255,214,140,');

  for (const shard of game.shards) {
    if (!shard.taken && shard.cell === p.cell) {
      shard.taken = true;
      game.shardsGot += 1;
      sfx.shard();
      const c = cellCenter(p.cell);
      game.floaters.push({ x: c.x, y: c.y - 18, text: '✦ sun shard', born: performance.now(), color: '#ffd76a' });
      burst(c.x, c.y, '#ffd76a', 22);
      if (game.shardsGot >= game.shards.length) {
        game.gateOpen = true;
        sfx.unlock();
        game.message = 'The gilded gate stands open — escape!';
        game.messageUntil = performance.now() + 4200;
        announce('All sun shards gathered. The gilded gate is open.');
      } else {
        game.message = `${game.shards.length - game.shardsGot} shard${game.shards.length - game.shardsGot === 1 ? '' : 's'} still hidden in the deep`;
        game.messageUntil = performance.now() + 2600;
      }
    }
  }

  if (p.cell === game.gate) {
    if (game.gateOpen) winLevel();
    else {
      sfx.locked();
      game.message = `Sealed. ${game.shards.length - game.shardsGot} sun shard${game.shards.length - game.shardsGot === 1 ? '' : 's'} will break the chains`;
      game.messageUntil = performance.now() + 3200;
    }
  }
}

function winLevel() {
  game.screen = 'win';
  game.stars = game.time <= game.par ? 3 : game.time <= game.par * 1.7 ? 2 : 1;
  saveBest();
  sfx.win();
  stopAmbient();
  for (let i = 0; i < 160; i += 1) {
    game.confetti.push({
      x: Math.random() * W,
      y: -20 - Math.random() * 240,
      vx: (Math.random() - 0.5) * 60,
      vy: 90 + Math.random() * 130,
      size: 5 + Math.random() * 7,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 6,
      color: ['#ffd76a', '#7ee8d8', '#f2f5ff', '#ff9d76', '#b79cff'][i % 5],
    });
  }
  announce(`You escaped in ${fmtTime(game.time)} with ${game.moves} moves.`);
}

function spawnDust(cx, cy, n, colorPrefix) {
  for (let i = 0; i < n; i += 1) {
    game.particles.push({
      x: game.originX + (cx + 0.5) * game.cell + (Math.random() - 0.5) * game.cell * 0.5,
      y: game.originY + (cy + 0.5) * game.cell + (Math.random() - 0.5) * game.cell * 0.5,
      vx: (Math.random() - 0.5) * 22,
      vy: -12 - Math.random() * 22,
      life: 0.7,
      born: performance.now(),
      color: `${colorPrefix}${0.5 + Math.random() * 0.5})`,
      size: 1.6 + Math.random() * 2.2,
    });
  }
}

function burst(x, y, color, n) {
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const sp = 50 + Math.random() * 110;
    game.particles.push({
      x, y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 30,
      life: 0.85,
      born: performance.now(),
      color,
      size: 2 + Math.random() * 2.6,
    });
  }
}

function updateWisps(dt, now) {
  const p = game.player;
  for (const wisp of game.wisps) {
    if (wisp.target === null) {
      const distToPlayer = Math.hypot(wisp.x - p.x, wisp.y - p.y);
      let next = null;
      if (distToPlayer <= 5.5) {
        const path = findPath(game.maze, wisp.cell, p.cell);
        if (path && path.length > 0) next = path[0];
      }
      if (next === null) {
        const options = neighbours(game.maze, wisp.cell);
        next = options[Math.floor(Math.random() * options.length)];
      }
      wisp.target = next;
    }
    const t = cellXY(wisp.target);
    const dx = t.x - wisp.x;
    const dy = t.y - wisp.y;
    const d = Math.hypot(dx, dy);
    const step = wisp.speed * dt;
    if (d <= step) {
      wisp.x = t.x;
      wisp.y = t.y;
      wisp.cell = wisp.target;
      wisp.target = null;
    } else {
      wisp.x += (dx / d) * step;
      wisp.y += (dy / d) * step;
    }
    if (game.invuln <= 0 && Math.hypot(wisp.x - p.x, wisp.y - p.y) < 0.48) {
      game.time += 5;
      game.invuln = 2.2;
      game.flash = 1;
      sfx.wisp();
      const c = cellCenter(p.cell);
      game.floaters.push({ x: c.x, y: c.y - 26, text: '+5s  wisp touch!', born: now, color: '#b79cff' });
      burst(c.x, c.y, '#b79cff', 18);
      // The wisp spends itself and reforms far away.
      const dist = distances(game.maze, p.cell);
      let far = wisp.cell;
      for (let i = 0; i < dist.length; i += 1) if (dist[i] > dist[far]) far = i;
      wisp.cell = far;
      wisp.target = null;
      const f = cellXY(far);
      wisp.x = f.x;
      wisp.y = f.y;
    }
  }
}

function update(dt, now) {
  if (game.screen === 'win') {
    for (const c of game.confetti) {
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.vr * dt;
      if (c.y > H + 24) c.y = -24;
    }
    return;
  }
  if (game.screen !== 'play' || shotMode) return;
  game.time += dt;
  game.invuln = Math.max(0, game.invuln - dt);
  game.flash = Math.max(0, game.flash - dt * 1.6);

  const p = game.player;
  if (p.target === null) {
    if (game.path.length > 0) {
      const next = game.path[0];
      const from = cellXY(p.cell);
      const to = cellXY(next);
      const dir = DIRS.find((d) => from.x + d.x === to.x && from.y + d.y === to.y);
      if (dir && tryStep(dir)) game.path.shift();
      else game.path = [];
    } else if (game.held.length > 0) {
      tryStep(game.held[game.held.length - 1]);
    }
  }
  if (p.target !== null) {
    const t = cellXY(p.target);
    const dx = t.x - p.x;
    const dy = t.y - p.y;
    const d = Math.hypot(dx, dy);
    const step = 6.6 * dt;
    p.stepPhase += dt * 11;
    if (d <= step) arrive();
    else {
      p.x += (dx / d) * step;
      p.y += (dy / d) * step;
      reveal();
    }
  }
  updateWisps(dt, now);
  game.particles = game.particles.filter((pt) => now - pt.born < pt.life * 1000);
  for (const pt of game.particles) {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 60 * dt;
  }
  game.floaters = game.floaters.filter((f) => now - f.born < 1600);
}

// -------------------------------------------------------------------- drawing

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackdrop(now) {
  const grad = ctx.createRadialGradient(W / 2, H * 0.42, 120, W / 2, H / 2, 900);
  grad.addColorStop(0, '#16233d');
  grad.addColorStop(0.55, '#0c1424');
  grad.addColorStop(1, '#060a13');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // Drifting motes of dust in the lantern light.
  ctx.save();
  for (let i = 0; i < 70; i += 1) {
    const x = ((i * 173.3) % W) + Math.sin(now / 2400 + i) * 14;
    const y = ((i * 97.7) % H) + Math.cos(now / 3100 + i * 1.3) * 10;
    ctx.globalAlpha = 0.05 + 0.05 * Math.sin(now / 900 + i * 2.1);
    ctx.fillStyle = '#ffe2a8';
    ctx.beginPath();
    ctx.arc(x, y, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMaze(now, { dimAll = false } = {}) {
  const { cols, rows, walls } = game.maze;
  const cell = game.cell;
  const ox = game.originX;
  const oy = game.originY;
  const fog = DIFFICULTIES[game.difficulty].fog;
  const p = game.player;

  // Panel behind the labyrinth.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 10;
  roundRect(ox - 14, oy - 14, cols * cell + 28, rows * cell + 28, 18);
  ctx.fillStyle = '#0d1626';
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,215,106,0.35)';
  ctx.lineWidth = 1.5;
  roundRect(ox - 14, oy - 14, cols * cell + 28, rows * cell + 28, 18);
  ctx.stroke();

  // Floors.
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const i = y * cols + x;
      const seen = game.explored[i];
      const px = ox + x * cell;
      const py = oy + y * cell;
      if (!seen && !dimAll) {
        ctx.fillStyle = (x + y) % 2 ? '#101a2e' : '#121e35';
      } else {
        ctx.fillStyle = (x + y) % 2 ? '#1d2c47' : '#223354';
      }
      ctx.fillRect(px, py, cell, cell);
      if (seen || dimAll) {
        ctx.fillStyle = 'rgba(255,255,255,0.045)';
        ctx.fillRect(px + 2, py + 2, cell - 4, 2);
      }
    }
  }

  // Entrance rune.
  const startC = cellCenter(0);
  ctx.save();
  ctx.strokeStyle = 'rgba(126,232,216,0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(startC.x, startC.y, cell * 0.34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(126,232,216,0.9)';
  ctx.font = `700 ${Math.max(10, cell * 0.34)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('IN', startC.x, startC.y + 1);
  ctx.restore();

  // Click-path breadcrumbs.
  if (game.path.length > 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(126,232,216,0.85)';
    game.path.forEach((cellIndex, i) => {
      const c = cellCenter(cellIndex);
      ctx.globalAlpha = 0.35 + 0.55 * (1 - i / game.path.length);
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(2.4, cell * 0.09), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }
  // Hint trail.
  if (game.hintPath && now < game.hintUntil) {
    ctx.save();
    ctx.strokeStyle = `rgba(255,215,106,${0.35 + 0.3 * Math.sin(now / 160)})`;
    ctx.lineWidth = Math.max(2.5, cell * 0.1);
    ctx.lineCap = 'round';
    ctx.beginPath();
    const pc = { x: ox + (p.x + 0.5) * cell, y: oy + (p.y + 0.5) * cell };
    ctx.moveTo(pc.x, pc.y);
    for (const cellIndex of game.hintPath) {
      const c = cellCenter(cellIndex);
      ctx.lineTo(c.x, c.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Walls: stone blocks with a gilded top edge, drawn as thick segments.
  ctx.save();
  ctx.lineCap = 'round';
  const wallW = Math.max(5, cell * 0.22);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const i = y * cols + x;
      const seen = game.explored[i] || dimAll;
      const px = ox + x * cell;
      const py = oy + y * cell;
      const segments = [];
      if (walls[i] & 1) segments.push([px, py, px + cell, py]);
      if (walls[i] & 8) segments.push([px, py, px, py + cell]);
      if (y === rows - 1 && (walls[i] & 4)) segments.push([px, py + cell, px + cell, py + cell]);
      if (x === cols - 1 && (walls[i] & 2)) segments.push([px + cell, py, px + cell, py + cell]);
      for (const [x1, y1, x2, y2] of segments) {
        ctx.strokeStyle = seen ? 'rgba(4,8,16,0.85)' : 'rgba(10,16,28,0.9)';
        ctx.lineWidth = wallW + 3;
        ctx.beginPath();
        ctx.moveTo(x1, y1 + 2.5);
        ctx.lineTo(x2, y2 + 2.5);
        ctx.stroke();
        ctx.strokeStyle = seen ? '#3d5480' : '#16223a';
        ctx.lineWidth = wallW;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (seen) {
          ctx.strokeStyle = 'rgba(255,215,106,0.4)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x1, y1 - wallW * 0.32);
          ctx.lineTo(x2, y2 - wallW * 0.32);
          ctx.stroke();
        }
      }
    }
  }
  ctx.restore();

  drawTorches(now);

  // Lantern darkness: explored cells fade with distance, the unknown stays dark.
  if (!dimAll) {
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const i = y * cols + x;
        const d = Math.hypot(x - p.x, y - p.y);
        let alpha;
        if (!game.explored[i]) alpha = 0.68;
        else alpha = Math.min(0.5, Math.max(0, (d - fog * 0.5) / (fog * 1.15)) * 0.5);
        if (alpha <= 0.01) continue;
        ctx.fillStyle = `rgba(4,7,14,${alpha})`;
        ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
      }
    }
    // Warm lantern glow around the bearer.
    const pc = { x: ox + (p.x + 0.5) * cell, y: oy + (p.y + 0.5) * cell };
    const glow = ctx.createRadialGradient(pc.x, pc.y, cell * 0.2, pc.x, pc.y, cell * (fog + 0.6));
    glow.addColorStop(0, 'rgba(255,196,92,0.30)');
    glow.addColorStop(0.55, 'rgba(255,170,70,0.12)');
    glow.addColorStop(1, 'rgba(255,170,70,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(ox - 14, oy - 14, cols * cell + 28, rows * cell + 28);
  }

  // Entities ride above the darkness: what you have discovered stays legible.
  drawGate(now);
  for (const shard of game.shards) if (!shard.taken) drawShard(shard, now);
  for (const wisp of game.wisps) drawWisp(wisp, now);
  drawPlayer(now);

  // Particles and floating labels ride above the dark.
  for (const pt of game.particles) {
    const age = (now - pt.born) / (pt.life * 1000);
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - age);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  ctx.font = '700 17px Georgia, serif';
  ctx.textAlign = 'center';
  for (const f of game.floaters) {
    const age = (now - f.born) / 1600;
    ctx.globalAlpha = Math.max(0, 1 - age);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y - age * 34);
  }
  ctx.restore();
}

function drawTorches(now) {
  const { cols, rows } = game.maze;
  const cell = game.cell;
  ctx.save();
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const i = y * cols + x;
      if (!game.explored[i]) continue;
      if ((x * 31 + y * 17 + game.level * 7) % 23 !== 0) continue;
      const px = game.originX + x * cell + cell * 0.16;
      const py = game.originY + y * cell + cell * 0.2;
      const flicker = 0.82 + 0.18 * Math.sin(now / 90 + i * 2.7) + 0.08 * Math.sin(now / 37 + i);
      const glow = ctx.createRadialGradient(px, py, 1, px, py, cell * 0.85 * flicker);
      glow.addColorStop(0, 'rgba(255,170,70,0.5)');
      glow.addColorStop(1, 'rgba(255,140,50,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, cell * 0.85 * flicker, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffb84d';
      ctx.beginPath();
      ctx.ellipse(px, py, 3.2 * flicker, 5.2 * flicker, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff0c0';
      ctx.beginPath();
      ctx.ellipse(px, py + 1, 1.5, 2.6 * flicker, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawGate(now) {
  const c = cellCenter(game.gate);
  const cell = game.cell;
  const seen = game.explored[game.gate];
  ctx.save();
  const pulse = 0.75 + 0.25 * Math.sin(now / 420);
  if (game.gateOpen) {
    const glow = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, cell * 1.5);
    glow.addColorStop(0, `rgba(126,232,216,${0.55 * pulse})`);
    glow.addColorStop(1, 'rgba(126,232,216,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(c.x, c.y, cell * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // Arch.
  ctx.strokeStyle = game.gateOpen ? '#7ee8d8' : '#c9a24d';
  ctx.lineWidth = Math.max(3, cell * 0.11);
  ctx.beginPath();
  ctx.moveTo(c.x - cell * 0.34, c.y + cell * 0.42);
  ctx.lineTo(c.x - cell * 0.34, c.y - cell * 0.05);
  ctx.arc(c.x, c.y - cell * 0.05, cell * 0.34, Math.PI, 0);
  ctx.lineTo(c.x + cell * 0.34, c.y + cell * 0.42);
  ctx.stroke();
  // Portal shimmer or chains.
  if (game.gateOpen) {
    ctx.fillStyle = `rgba(126,232,216,${0.28 + 0.14 * pulse})`;
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + cell * 0.05, cell * 0.27, cell * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#eafffb';
    ctx.font = `700 ${Math.max(10, cell * 0.3)}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.fillText('EXIT', c.x, c.y + cell * 0.72);
  } else {
    ctx.strokeStyle = 'rgba(220,228,245,0.85)';
    ctx.lineWidth = 2.4;
    for (const off of [-0.16, 0.02, 0.2]) {
      ctx.beginPath();
      ctx.moveTo(c.x - cell * 0.34, c.y + cell * off);
      ctx.lineTo(c.x + cell * 0.34, c.y + cell * (off + 0.14));
      ctx.stroke();
    }
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath();
    ctx.arc(c.x, c.y + cell * 0.08, cell * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5c4310';
    ctx.beginPath();
    ctx.arc(c.x, c.y + cell * 0.05, cell * 0.045, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(c.x - cell * 0.025, c.y + cell * 0.05, cell * 0.05, cell * 0.1);
    if (seen) {
      ctx.fillStyle = 'rgba(255,215,106,0.95)';
      ctx.font = `700 ${Math.max(9, cell * 0.26)}px Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.fillText('SEALED', c.x, c.y + cell * 0.72);
    }
  }
  ctx.restore();
}

function drawShard(shard, now) {
  if (!game.explored[shard.cell]) return;
  const c = cellCenter(shard.cell);
  const cell = game.cell;
  const bob = Math.sin(now / 480 + shard.phase) * cell * 0.07;
  const spin = Math.abs(Math.sin(now / 620 + shard.phase));
  ctx.save();
  const glow = ctx.createRadialGradient(c.x, c.y + bob, 1, c.x, c.y + bob, cell * 0.8);
  glow.addColorStop(0, 'rgba(255,215,106,0.55)');
  glow.addColorStop(1, 'rgba(255,215,106,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(c.x, c.y + bob, cell * 0.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(c.x, c.y + bob);
  ctx.scale(0.35 + 0.65 * spin, 1);
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath();
  ctx.moveTo(0, -cell * 0.34);
  ctx.lineTo(cell * 0.2, 0);
  ctx.lineTo(0, cell * 0.34);
  ctx.lineTo(-cell * 0.2, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.moveTo(0, -cell * 0.34);
  ctx.lineTo(cell * 0.2, 0);
  ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawWisp(wisp, now) {
  const cell = game.cell;
  const x = game.originX + (wisp.x + 0.5) * cell;
  const y = game.originY + (wisp.y + 0.5) * cell + Math.sin(now / 300 + wisp.phase) * cell * 0.08;
  const i = Math.round(wisp.y) * game.maze.cols + Math.round(wisp.x);
  if (!game.explored[i]) return;
  ctx.save();
  const glow = ctx.createRadialGradient(x, y, 1, x, y, cell * 0.75);
  glow.addColorStop(0, 'rgba(183,156,255,0.6)');
  glow.addColorStop(1, 'rgba(183,156,255,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, cell * 0.75, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(226,214,255,0.95)';
  ctx.beginPath();
  ctx.moveTo(x, y - cell * 0.34);
  ctx.quadraticCurveTo(x + cell * 0.3, y - cell * 0.05, x + cell * 0.2, y + cell * 0.3);
  ctx.quadraticCurveTo(x + cell * 0.08, y + cell * 0.18, x, y + cell * 0.34);
  ctx.quadraticCurveTo(x - cell * 0.08, y + cell * 0.18, x - cell * 0.2, y + cell * 0.3);
  ctx.quadraticCurveTo(x - cell * 0.3, y - cell * 0.05, x, y - cell * 0.34);
  ctx.fill();
  ctx.fillStyle = '#2a1b52';
  ctx.beginPath();
  ctx.arc(x - cell * 0.1, y - cell * 0.06, cell * 0.045, 0, Math.PI * 2);
  ctx.arc(x + cell * 0.1, y - cell * 0.06, cell * 0.045, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPlayer(now) {
  const p = game.player;
  const cell = game.cell;
  const x = game.originX + (p.x + 0.5) * cell;
  const moving = p.target !== null;
  const bob = moving ? Math.abs(Math.sin(p.stepPhase)) * cell * 0.06 : Math.sin(now / 700) * cell * 0.02;
  const y = game.originY + (p.y + 0.5) * cell - bob;
  ctx.save();
  if (game.invuln > 0 && Math.floor(now / 110) % 2 === 0) ctx.globalAlpha = 0.45;
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(x, y + cell * 0.42, cell * 0.3, cell * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cloak.
  const cloak = ctx.createLinearGradient(x, y - cell * 0.45, x, y + cell * 0.45);
  cloak.addColorStop(0, '#2fa8a0');
  cloak.addColorStop(1, '#14565e');
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(x, y - cell * 0.48);
  ctx.quadraticCurveTo(x + cell * 0.36, y - cell * 0.1, x + cell * 0.3, y + cell * 0.44);
  ctx.quadraticCurveTo(x, y + cell * 0.34, x - cell * 0.3, y + cell * 0.44);
  ctx.quadraticCurveTo(x - cell * 0.36, y - cell * 0.1, x, y - cell * 0.48);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,106,0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - cell * 0.3, y + cell * 0.44);
  ctx.quadraticCurveTo(x, y + cell * 0.34, x + cell * 0.3, y + cell * 0.44);
  ctx.stroke();
  // Hood and face.
  ctx.fillStyle = '#1b7a76';
  ctx.beginPath();
  ctx.arc(x, y - cell * 0.3, cell * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0b2233';
  ctx.beginPath();
  ctx.arc(x + p.facing * cell * 0.03, y - cell * 0.28, cell * 0.155, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffe9b0';
  ctx.beginPath();
  ctx.arc(x + p.facing * cell * 0.09 - cell * 0.055, y - cell * 0.3, cell * 0.032, 0, Math.PI * 2);
  ctx.arc(x + p.facing * cell * 0.09 + cell * 0.055, y - cell * 0.3, cell * 0.032, 0, Math.PI * 2);
  ctx.fill();
  // Scarf.
  ctx.fillStyle = '#ff9d76';
  roundRect(x - cell * 0.17, y - cell * 0.14, cell * 0.34, cell * 0.11, cell * 0.05);
  ctx.fill();
  // Lantern on its swing.
  const swing = Math.sin(now / 380) * cell * 0.05 + (moving ? Math.sin(p.stepPhase) * cell * 0.05 : 0);
  const lx = x + p.facing * cell * 0.42 + swing;
  const ly = y + cell * 0.12;
  ctx.strokeStyle = 'rgba(255,233,176,0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + p.facing * cell * 0.2, y - cell * 0.02);
  ctx.lineTo(lx, ly - cell * 0.16);
  ctx.stroke();
  const lampGlow = ctx.createRadialGradient(lx, ly, 1, lx, ly, cell * 0.65);
  lampGlow.addColorStop(0, 'rgba(255,214,120,0.85)');
  lampGlow.addColorStop(1, 'rgba(255,180,80,0)');
  ctx.fillStyle = lampGlow;
  ctx.beginPath();
  ctx.arc(lx, ly, cell * 0.65, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3a2c12';
  roundRect(lx - cell * 0.11, ly - cell * 0.16, cell * 0.22, cell * 0.32, 3);
  ctx.fill();
  ctx.fillStyle = '#ffd76a';
  roundRect(lx - cell * 0.075, ly - cell * 0.11, cell * 0.15, cell * 0.22, 2);
  ctx.fill();
  ctx.fillStyle = '#fff6d8';
  ctx.beginPath();
  ctx.ellipse(lx, ly, cell * 0.04, cell * 0.075, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------------------- UI

function button(id, x, y, w, h, label, opts = {}) {
  game.buttons.push({ id, x, y, w, h, ...opts });
  const hovered = game.hover === id;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = hovered ? 16 : 8;
  ctx.shadowOffsetY = 3;
  roundRect(x, y, w, h, opts.radius ?? 12);
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  if (opts.primary) {
    grad.addColorStop(0, hovered ? '#ffe08a' : '#ffd76a');
    grad.addColorStop(1, hovered ? '#f5b93f' : '#e8a93a');
  } else if (opts.selected) {
    grad.addColorStop(0, '#2fa8a0');
    grad.addColorStop(1, '#17706e');
  } else {
    grad.addColorStop(0, hovered ? '#2a3d63' : '#1d2c47');
    grad.addColorStop(1, hovered ? '#1d2c47' : '#141f36');
  }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = opts.primary ? 'rgba(120,80,10,0.6)' : 'rgba(255,215,106,0.45)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = opts.primary ? '#4a3205' : '#f2f5ff';
  ctx.font = `${opts.bold ? '800' : '700'} ${opts.fontSize ?? 17}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
}

function drawHud(now) {
  ctx.save();
  roundRect(28, 18, 1224, 58, 16);
  ctx.fillStyle = 'rgba(10,17,30,0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,106,0.4)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd76a';
  ctx.font = '800 24px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText('✦ LUMEN', 48, 48);
  ctx.fillStyle = 'rgba(242,245,255,0.75)';
  ctx.font = 'italic 15px Georgia, serif';
  ctx.fillText(`Depth ${game.level} · ${LEVELS[game.level - 1].name}`, 190, 48);

  const stats = [
    ['TIME', fmtTime(game.time)],
    ['MOVES', String(game.moves)],
    ['SHARDS', `${game.shardsGot}/${game.shards.length}`],
    ['SCORE', String(score())],
  ];
  let x = 560;
  for (const [label, value] of stats) {
    ctx.fillStyle = 'rgba(160,180,220,0.85)';
    ctx.font = '700 11px Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, x, 34);
    ctx.fillStyle = label === 'SHARDS' && game.gateOpen ? '#7ee8d8' : '#f2f5ff';
    ctx.font = '800 21px Georgia, serif';
    ctx.fillText(value, x, 58);
    x += label === 'TIME' ? 108 : 96;
  }

  button('hint', 968, 29, 84, 36, `Hint ${game.hints}`, { fontSize: 14 });
  button('pause', 1060, 29, 52, 36, '❚❚', { fontSize: 14 });
  button('mute', 1120, 29, 52, 36, isMuted() ? '♪̸' : '♪', { fontSize: 19 });
  button('restart', 1180, 29, 52, 36, '↻', { fontSize: 18 });
  ctx.restore();

  if (now < game.messageUntil && game.message) {
    ctx.save();
    ctx.font = 'italic 700 19px Georgia, serif';
    const w = ctx.measureText(game.message).width + 44;
    roundRect(W / 2 - w / 2 - 90, 86, w, 38, 19);
    ctx.fillStyle = 'rgba(10,17,30,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,215,106,0.55)';
    ctx.stroke();
    ctx.fillStyle = '#ffe9b0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(game.message, W / 2 - 90, 106);
    ctx.restore();
  }
}

function drawSidebar(now) {
  const x = 972;
  const y = 96;
  const w = 280;
  ctx.save();
  roundRect(x, y, w, 584, 18);
  ctx.fillStyle = 'rgba(10,17,30,0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,106,0.4)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.fillStyle = '#ffd76a';
  ctx.font = '800 16px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText('CARTOGRAPHER’S MAP', x + 20, y + 32);
  ctx.fillStyle = 'rgba(242,245,255,0.7)';
  ctx.font = 'italic 13px Georgia, serif';
  ctx.fillText('fills in as you explore', x + 20, y + 52);

  // Minimap.
  const { cols, rows } = game.maze;
  const mw = w - 40;
  const mh = 210;
  const mc = Math.min(mw / cols, mh / rows);
  const mx = x + (w - mc * cols) / 2;
  const my = y + 66;
  ctx.fillStyle = '#081020';
  roundRect(mx - 6, my - 6, mc * cols + 12, mc * rows + 12, 10);
  ctx.fill();
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const i = cy * cols + cx;
      if (!game.explored[i]) continue;
      ctx.fillStyle = '#33507e';
      ctx.fillRect(mx + cx * mc, my + cy * mc, mc, mc);
      ctx.fillStyle = '#0d1830';
      const walls = game.maze.walls[i];
      const t = Math.max(1, mc * 0.24);
      if (walls & 1) ctx.fillRect(mx + cx * mc, my + cy * mc, mc, t);
      if (walls & 4) ctx.fillRect(mx + cx * mc, my + (cy + 1) * mc - t, mc, t);
      if (walls & 8) ctx.fillRect(mx + cx * mc, my + cy * mc, t, mc);
      if (walls & 2) ctx.fillRect(mx + (cx + 1) * mc - t, my + cy * mc, t, mc);
    }
  }
  for (const shard of game.shards) {
    if (shard.taken || !game.explored[shard.cell]) continue;
    const s = cellXY(shard.cell);
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath();
    ctx.arc(mx + (s.x + 0.5) * mc, my + (s.y + 0.5) * mc, Math.max(2.4, mc * 0.3), 0, Math.PI * 2);
    ctx.fill();
  }
  if (game.explored[game.gate]) {
    const g = cellXY(game.gate);
    ctx.fillStyle = game.gateOpen ? '#7ee8d8' : '#ff9d76';
    ctx.fillRect(mx + g.x * mc + 1, my + g.y * mc + 1, mc - 2, mc - 2);
  }
  const pulse = 0.7 + 0.3 * Math.sin(now / 240);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(mx + (game.player.x + 0.5) * mc, my + (game.player.y + 0.5) * mc, Math.max(3, mc * 0.34 * pulse), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffd76a';
  ctx.lineWidth = 2;
  ctx.stroke();

  const share = Math.round(exploredShare() * 100);
  ctx.fillStyle = '#f2f5ff';
  ctx.font = '700 15px Georgia, serif';
  ctx.fillText(`Explored ${share}%`, x + 20, my + mc * rows + 34);
  roundRect(x + 20, my + mc * rows + 44, w - 40, 10, 5);
  ctx.fillStyle = '#16263f';
  ctx.fill();
  roundRect(x + 20, my + mc * rows + 44, (w - 40) * exploredShare(), 10, 5);
  ctx.fillStyle = '#2fa8a0';
  ctx.fill();

  let ly = my + mc * rows + 92;
  ctx.fillStyle = '#ffd76a';
  ctx.font = '800 15px Georgia, serif';
  ctx.fillText('THE QUEST', x + 20, ly);
  ly += 24;
  ctx.font = '15px Georgia, serif';
  ctx.fillStyle = '#e8eefc';
  const quest = game.gateOpen
    ? ['The gate is open.', 'Run for the light —', 'the wisps still hunt.']
    : [`Gather ${game.shards.length} sun shards`, `(${game.shardsGot} found), then escape`, 'through the gilded gate.'];
  for (const line of quest) {
    ctx.fillText(line, x + 20, ly);
    ly += 21;
  }
  ly += 10;
  ctx.fillStyle = '#ffd76a';
  ctx.font = '800 15px Georgia, serif';
  ctx.fillText('CONTROLS', x + 20, ly);
  ly += 24;
  ctx.font = '14px Georgia, serif';
  ctx.fillStyle = 'rgba(232,238,252,0.85)';
  for (const line of ['WASD / arrows — walk', 'Click a corridor — path there', 'H — hint trail (+10s)', 'P — pause · R — restart · M — mute']) {
    ctx.fillText(line, x + 20, ly);
    ly += 20;
  }
  const best = loadBest();
  if (best) {
    ly += 8;
    ctx.fillStyle = 'rgba(255,215,106,0.9)';
    ctx.font = 'italic 14px Georgia, serif';
    ctx.fillText(`Best escape here: ${fmtTime(best)}`, x + 20, ly);
  }
  ctx.restore();
}

function drawTitle(now) {
  if (!game.backdrop) {
    const rng = makeRng(shotMode ? shotSeed : 4242);
    game.backdrop = generateMaze(31, 19, rng, 0.35);
  }
  // Dim labyrinth behind the title, fully revealed for the cover look.
  const saved = {
    maze: game.maze, cell: game.cell, originX: game.originX, originY: game.originY,
    explored: game.explored, shards: game.shards, wisps: game.wisps, gate: game.gate,
    player: game.player, path: game.path, gateOpen: game.gateOpen, particles: game.particles,
    floaters: game.floaters, hintPath: game.hintPath,
  };
  game.maze = game.backdrop;
  game.cell = 38;
  game.originX = (W - 31 * 38) / 2;
  game.originY = (H - 19 * 38) / 2 + 16;
  game.explored = new Uint8Array(31 * 19).fill(1);
  const rng = makeRng(99);
  const dist = distances(game.maze, 0);
  game.gate = 31 * 19 - 1;
  game.gateOpen = true;
  game.shards = pickSpreadCells(game.maze, dist, 6, rng, new Set([0, game.gate]))
    .map((cell) => ({ cell, taken: false, phase: cell }));
  game.wisps = [{ cell: 200, x: 14, y: 6, target: null, phase: 1, speed: 0 },
    { cell: 430, x: 25, y: 13, target: null, phase: 3, speed: 0 }];
  game.player = { x: 3, y: 15, cell: 15 * 31 + 3, target: null, facing: 1, stepPhase: 0 };
  game.path = [];
  game.particles = [];
  game.floaters = [];
  game.hintPath = null;
  drawMaze(now, { dimAll: true });
  Object.assign(game, saved);

  ctx.save();
  ctx.fillStyle = 'rgba(5,8,15,0.52)';
  ctx.fillRect(0, 0, W, H);
  const vg = ctx.createRadialGradient(W / 2, H / 2, 200, W / 2, H / 2, 760);
  vg.addColorStop(0, 'rgba(5,8,15,0)');
  vg.addColorStop(1, 'rgba(5,8,15,0.75)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd76a';
  ctx.font = '700 19px Georgia, serif';
  ctx.fillText('✦   T H E   L A N T E R N   B E L O W   ✦', W / 2, 108);
  ctx.shadowColor = 'rgba(255,190,80,0.55)';
  ctx.shadowBlur = 34;
  ctx.fillStyle = '#fff6d8';
  ctx.font = '800 118px Georgia, serif';
  ctx.fillText('LUMEN', W / 2, 218);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#cfe3ff';
  ctx.font = 'italic 26px Georgia, serif';
  ctx.fillText('Escape the Gilded Deep', W / 2, 262);
  ctx.font = '17px Georgia, serif';
  ctx.fillStyle = 'rgba(232,238,252,0.92)';
  ctx.fillText('Gather the sun shards. Unseal the gate. Outrun the wisps — every touch steals five seconds.', W / 2, 298);

  button('play', W / 2 - 150, 330, 300, 62, '▶  Begin the descent', { primary: true, bold: true, fontSize: 22, radius: 16 });

  ctx.fillStyle = 'rgba(255,215,106,0.95)';
  ctx.font = '800 14px Georgia, serif';
  ctx.fillText('DIFFICULTY', W / 2, 438);
  DIFFICULTIES.forEach((diff, i) => {
    button(`diff-${i}`, W / 2 - 330 + i * 226, 452, 210, 46, diff.name,
      { selected: game.difficulty === i, fontSize: 16 });
  });
  ctx.fillStyle = 'rgba(232,238,252,0.8)';
  ctx.font = 'italic 14px Georgia, serif';
  ctx.fillText(DIFFICULTIES[game.difficulty].blurb, W / 2, 522);

  ctx.fillStyle = 'rgba(255,215,106,0.95)';
  ctx.font = '800 14px Georgia, serif';
  ctx.fillText('DEPTH', W / 2, 556);
  LEVELS.forEach((spec, i) => {
    button(`level-${i + 1}`, W / 2 - 250 + i * 104, 570, 88, 44, `${i + 1}`,
      { selected: game.level === i + 1, fontSize: 19, bold: true });
  });
  ctx.fillStyle = 'rgba(232,238,252,0.85)';
  ctx.font = 'italic 15px Georgia, serif';
  ctx.fillText(`${LEVELS[game.level - 1].name} · ${LEVELS[game.level - 1].cols}×${LEVELS[game.level - 1].rows}`, W / 2, 640);
  ctx.font = '14px Georgia, serif';
  ctx.fillStyle = 'rgba(200,214,240,0.75)';
  ctx.fillText('WASD / arrows to walk · click a corridor to path there · H for a hint · the map fills as you explore', W / 2, 678);
  ctx.restore();
}

function drawPause() {
  ctx.save();
  ctx.fillStyle = 'rgba(5,8,15,0.68)';
  ctx.fillRect(0, 0, W, H);
  roundRect(W / 2 - 230, H / 2 - 170, 460, 340, 22);
  ctx.fillStyle = 'rgba(13,22,38,0.97)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,106,0.5)';
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff6d8';
  ctx.font = '800 44px Georgia, serif';
  ctx.fillText('Resting', W / 2, H / 2 - 92);
  ctx.fillStyle = 'rgba(232,238,252,0.85)';
  ctx.font = 'italic 17px Georgia, serif';
  ctx.fillText('The lantern waits. The wisps, politely, do too.', W / 2, H / 2 - 52);
  button('resume', W / 2 - 140, H / 2 - 24, 280, 54, '▶  Keep descending', { primary: true, bold: true, fontSize: 19 });
  button('restart2', W / 2 - 140, H / 2 + 44, 132, 48, '↻ Restart', { fontSize: 16 });
  button('menu', W / 2 + 8, H / 2 + 44, 132, 48, 'Menu', { fontSize: 16 });
  ctx.restore();
}

function drawWin(now) {
  drawMaze(now);
  drawHud(now);
  drawSidebar(now);
  ctx.save();
  for (const c of game.confetti) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot);
    ctx.fillStyle = c.color;
    ctx.fillRect(-c.size / 2, -c.size / 4, c.size, c.size / 2);
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(5,8,15,0.55)';
  ctx.fillRect(0, 0, W, H);
  roundRect(W / 2 - 300, 128, 600, 464, 24);
  ctx.fillStyle = 'rgba(13,22,38,0.97)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,106,0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd76a';
  ctx.font = '700 17px Georgia, serif';
  ctx.fillText('✦   T H E   G A T E   O P E N S   ✦', W / 2, 182);
  ctx.fillStyle = '#fff6d8';
  ctx.font = '800 58px Georgia, serif';
  ctx.fillText('You escaped!', W / 2, 240);
  ctx.font = '44px Georgia, serif';
  for (let i = 0; i < 3; i += 1) {
    ctx.fillStyle = i < game.stars ? '#ffd76a' : 'rgba(160,180,220,0.3)';
    ctx.fillText('★', W / 2 - 58 + i * 58, 298);
  }
  const rows = [
    ['Time', fmtTime(game.time)],
    ['Moves', String(game.moves)],
    ['Explored', `${Math.round(exploredShare() * 100)}%`],
    ['Score', String(score() + 500)],
  ];
  rows.forEach(([label, value], i) => {
    const x = W / 2 - 220 + (i % 2) * 240;
    const y = 348 + Math.floor(i / 2) * 74;
    ctx.fillStyle = 'rgba(160,180,220,0.85)';
    ctx.font = '700 13px Georgia, serif';
    ctx.fillText(label.toUpperCase(), x + 80, y);
    ctx.fillStyle = '#f2f5ff';
    ctx.font = '800 30px Georgia, serif';
    ctx.fillText(value, x + 80, y + 34);
  });
  if (game.level < LEVELS.length) {
    button('next', W / 2 - 150, 492, 300, 56, `Descend to Depth ${game.level + 1}  ▶`,
      { primary: true, bold: true, fontSize: 19 });
  } else {
    ctx.fillStyle = '#7ee8d8';
    ctx.font = 'italic 700 19px Georgia, serif';
    ctx.fillText('The Gilded Deep is yours, Labyrinth Lord.', W / 2, 516);
  }
  button('replay', W / 2 - 196, 560, 184, 46, '↻ Replay depth', { fontSize: 15 });
  button('menu', W / 2 + 12, 560, 184, 46, 'Menu', { fontSize: 15 });
  ctx.restore();
}

function render(now) {
  game.buttons = [];
  drawBackdrop(now);
  if (game.screen === 'title') {
    drawTitle(now);
  } else if (game.screen === 'win') {
    drawWin(now);
  } else {
    drawMaze(now);
    drawHud(now);
    drawSidebar(now);
    if (game.flash > 0) {
      ctx.fillStyle = `rgba(150,110,255,${game.flash * 0.22})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (game.screen === 'pause') drawPause();
  }
}

// ---------------------------------------------------------------------- input

function toLogical(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * W,
    y: ((event.clientY - rect.top) / rect.height) * H,
  };
}

function hitButton(pos) {
  return game.buttons.find((b) => pos.x >= b.x && pos.x <= b.x + b.w && pos.y >= b.y && pos.y <= b.y + b.h);
}

function useHint() {
  if (game.screen !== 'play' || game.hints <= 0) return;
  const target = game.gateOpen
    ? game.gate
    : game.shards.filter((s) => !s.taken)
      .sort((a, b) => (findPath(game.maze, game.player.cell, a.cell)?.length ?? 1e9)
        - (findPath(game.maze, game.player.cell, b.cell)?.length ?? 1e9))[0]?.cell;
  if (target === undefined) return;
  game.hintPath = findPath(game.maze, game.player.cell, target);
  game.hintUntil = performance.now() + 3200;
  game.hints -= 1;
  game.time += 10;
  sfx.hint();
  game.message = 'The lantern remembers the way (+10s)';
  game.messageUntil = performance.now() + 2400;
}

function activate(id) {
  ensureAudio();
  sfx.click();
  if (id === 'play') startLevel(game.level, game.difficulty);
  else if (id.startsWith('diff-')) game.difficulty = Number(id.slice(5));
  else if (id.startsWith('level-')) game.level = Number(id.slice(6));
  else if (id === 'pause' && game.screen === 'play') game.screen = 'pause';
  else if (id === 'resume') game.screen = 'play';
  else if (id === 'restart' || id === 'restart2' || id === 'replay') startLevel(game.level, game.difficulty, game.seed);
  else if (id === 'next') startLevel(Math.min(LEVELS.length, game.level + 1), game.difficulty);
  else if (id === 'menu') {
    game.screen = 'title';
    stopAmbient();
  } else if (id === 'mute') setMuted(!isMuted());
  else if (id === 'hint') useHint();
}

canvas.addEventListener('pointermove', (event) => {
  const pos = toLogical(event);
  game.hover = hitButton(pos)?.id ?? null;
});

canvas.addEventListener('pointerdown', (event) => {
  ensureAudio();
  const pos = toLogical(event);
  const btn = hitButton(pos);
  if (btn) {
    activate(btn.id);
    return;
  }
  if (game.screen !== 'play') return;
  const cx = Math.floor((pos.x - game.originX) / game.cell);
  const cy = Math.floor((pos.y - game.originY) / game.cell);
  if (cx < 0 || cy < 0 || cx >= game.maze.cols || cy >= game.maze.rows) return;
  const target = cy * game.maze.cols + cx;
  const path = findPath(game.maze, game.player.cell, target);
  if (path && path.length > 0) {
    game.path = path;
    const c = cellCenter(target);
    burst(c.x, c.y, 'rgba(126,232,216,0.9)', 8);
  }
});

const KEY_DIRS = {
  ArrowUp: DIRS[0], KeyW: DIRS[0],
  ArrowRight: DIRS[1], KeyD: DIRS[1],
  ArrowDown: DIRS[2], KeyS: DIRS[2],
  ArrowLeft: DIRS[3], KeyA: DIRS[3],
};

window.addEventListener('keydown', (event) => {
  ensureAudio();
  if (KEY_DIRS[event.code]) {
    event.preventDefault();
    const dir = KEY_DIRS[event.code];
    if (!game.held.includes(dir)) game.held.push(dir);
    game.path = [];
    if (game.screen === 'title' && (event.code === 'Enter' || event.code === 'Space')) activate('play');
    return;
  }
  if (event.code === 'Enter' || event.code === 'Space') {
    if (game.screen === 'title') activate('play');
    else if (game.screen === 'win') activate(game.level < LEVELS.length ? 'next' : 'replay');
    else if (game.screen === 'pause') activate('resume');
  } else if (event.code === 'KeyP' || event.code === 'Escape') {
    if (game.screen === 'play') game.screen = 'pause';
    else if (game.screen === 'pause') game.screen = 'play';
  } else if (event.code === 'KeyR' && game.screen !== 'title') {
    startLevel(game.level, game.difficulty, game.seed);
  } else if (event.code === 'KeyM') {
    setMuted(!isMuted());
  } else if (event.code === 'KeyH') {
    useHint();
  }
});

window.addEventListener('keyup', (event) => {
  const dir = KEY_DIRS[event.code];
  if (dir) game.held = game.held.filter((d) => d !== dir);
});

function resize() {
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.width = Math.round(W * scale * (window.devicePixelRatio || 1));
  canvas.height = Math.round(H * scale * (window.devicePixelRatio || 1));
  canvas.style.width = `${W * scale}px`;
  canvas.style.height = `${H * scale}px`;
  canvas.style.left = `${(window.innerWidth - W * scale) / 2}px`;
  canvas.style.top = `${(window.innerHeight - H * scale) / 2}px`;
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// --------------------------------------------------------- screenshot staging
// ?shot=title|play|gate|win&seed=N stages a real run deterministically: the
// bearer is walked along true shortest paths, the map reveals as it would in
// play, and the frame is the game's own rendering of that moment.

function stageShot(name) {
  if (name === 'title') {
    game.screen = 'title';
    game.level = 3;
    game.difficulty = 1;
    return;
  }
  startLevel(3, 1, shotSeed);
  stopAmbient();
  const walkTo = (target, fraction = 1) => {
    const path = findPath(game.maze, game.player.cell, target) || [];
    const steps = Math.floor(path.length * fraction);
    for (let i = 0; i < steps; i += 1) {
      game.player.cell = path[i];
      const { x, y } = cellXY(path[i]);
      game.player.x = x;
      game.player.y = y;
      game.moves += 1;
      reveal();
    }
  };
  if (name === 'play') {
    // Visit two shards, then head deep toward the third.
    const order = [...game.shards].sort((a, b) =>
      (findPath(game.maze, 0, a.cell)?.length ?? 0) - (findPath(game.maze, 0, b.cell)?.length ?? 0));
    walkTo(order[0].cell);
    order[0].taken = true;
    walkTo(order[1].cell);
    order[1].taken = true;
    game.shardsGot = 2;
    walkTo(order[2].cell, 0.55);
    game.time = 47.3;
    game.message = '2 shards still hidden in the deep';
    game.messageUntil = performance.now() + 60000;
    // Park a wisp in view, a few corridors away.
    const near = findPath(game.maze, game.player.cell, game.gate) || [];
    const wispCell = near[Math.min(6, near.length - 1)] ?? game.player.cell;
    if (game.wisps[0]) {
      const { x, y } = cellXY(wispCell);
      Object.assign(game.wisps[0], { cell: wispCell, x, y, target: null });
      game.explored[wispCell] = 1;
    }
  } else if (name === 'gate') {
    for (const shard of game.shards) {
      walkTo(shard.cell);
      shard.taken = true;
    }
    game.shardsGot = game.shards.length;
    game.gateOpen = true;
    walkTo(game.gate, 0.78);
    game.time = 96.8;
    game.message = 'The gilded gate stands open — escape!';
    game.messageUntil = performance.now() + 60000;
  } else if (name === 'win') {
    for (const shard of game.shards) {
      walkTo(shard.cell);
      shard.taken = true;
    }
    game.shardsGot = game.shards.length;
    game.gateOpen = true;
    walkTo(game.gate);
    game.time = 88.4;
    game.message = '';
    game.messageUntil = 0;
    game.screen = 'win';
    game.stars = 3;
    for (let i = 0; i < 130; i += 1) {
      game.confetti.push({
        x: (i * 97.3) % W,
        y: (i * 61.7) % H,
        vx: 0, vy: 0,
        size: 5 + (i % 7),
        rot: i * 0.7,
        vr: 0,
        color: ['#ffd76a', '#7ee8d8', '#f2f5ff', '#ff9d76', '#b79cff'][i % 5],
      });
    }
  }
}

if (shotMode) stageShot(shotMode);

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt, now);
  render(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
