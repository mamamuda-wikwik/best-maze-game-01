// LUMEN — maze generation, pathfinding and placement helpers.
// Pure logic, no DOM: the same module drives the game and the screenshot staging.

export const DIRS = [
  { x: 0, y: -1, bit: 1, opposite: 4, name: 'up' },
  { x: 1, y: 0, bit: 2, opposite: 8, name: 'right' },
  { x: 0, y: 1, bit: 4, opposite: 1, name: 'down' },
  { x: -1, y: 0, bit: 8, opposite: 2, name: 'left' },
];

/** Deterministic PRNG so a seed always builds the same labyrinth. */
export function makeRng(seed) {
  let state = (seed >>> 0) || 1;
  return function rng() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

export function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/**
 * Recursive-backtracker maze, then "braided": a share of dead ends are opened
 * into loops so a run has route choices instead of one forced corridor.
 * walls[i] is a bitmask of DIRS bits still standing around cell i.
 */
export function generateMaze(cols, rows, rng, braid = 0.35) {
  const walls = new Uint8Array(cols * rows).fill(15);
  const visited = new Uint8Array(cols * rows);
  const stack = [0];
  visited[0] = 1;
  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const cx = current % cols;
    const cy = Math.floor(current / cols);
    const options = [];
    for (const dir of DIRS) {
      const nx = cx + dir.x;
      const ny = cy + dir.y;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      if (!visited[ny * cols + nx]) options.push(dir);
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const dir = options[Math.floor(rng() * options.length)];
    const next = (cy + dir.y) * cols + (cx + dir.x);
    walls[current] &= ~dir.bit;
    walls[next] &= ~dir.opposite;
    visited[next] = 1;
    stack.push(next);
  }
  // Braid: knock through one wall of some dead ends.
  for (let i = 0; i < cols * rows; i += 1) {
    const open = DIRS.filter((d) => !(walls[i] & d.bit)).length;
    if (open !== 1 || rng() > braid) continue;
    const cx = i % cols;
    const cy = Math.floor(i / cols);
    const closed = DIRS.filter((d) => {
      const nx = cx + d.x;
      const ny = cy + d.y;
      return (walls[i] & d.bit) && nx >= 0 && ny >= 0 && nx < cols && ny < rows;
    });
    if (closed.length === 0) continue;
    const dir = closed[Math.floor(rng() * closed.length)];
    const next = (cy + dir.y) * cols + (cx + dir.x);
    walls[i] &= ~dir.bit;
    walls[next] &= ~dir.opposite;
  }
  return { cols, rows, walls };
}

export function neighbours(maze, index) {
  const cx = index % maze.cols;
  const cy = Math.floor(index / maze.cols);
  const out = [];
  for (const dir of DIRS) {
    if (maze.walls[index] & dir.bit) continue;
    const nx = cx + dir.x;
    const ny = cy + dir.y;
    if (nx < 0 || ny < 0 || nx >= maze.cols || ny >= maze.rows) continue;
    out.push(ny * maze.cols + nx);
  }
  return out;
}

/** Breadth-first distances from `from`; -1 where unreachable. */
export function distances(maze, from) {
  const dist = new Int32Array(maze.cols * maze.rows).fill(-1);
  const queue = [from];
  dist[from] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const next of neighbours(maze, current)) {
      if (dist[next] === -1) {
        dist[next] = dist[current] + 1;
        queue.push(next);
      }
    }
  }
  return dist;
}

/** Shortest path (list of cell indexes, start excluded) or null. */
export function findPath(maze, from, to) {
  if (from === to) return [];
  const prev = new Int32Array(maze.cols * maze.rows).fill(-2);
  const queue = [from];
  prev[from] = -1;
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    if (current === to) break;
    for (const next of neighbours(maze, current)) {
      if (prev[next] === -2) {
        prev[next] = current;
        queue.push(next);
      }
    }
  }
  if (prev[to] === -2) return null;
  const path = [];
  for (let at = to; at !== from; at = prev[at]) path.push(at);
  return path.reverse();
}

/**
 * Pick `count` reward cells: far from the start, spread apart, preferring
 * dead ends so shards reward exploring the maze's forgotten corners.
 */
export function pickSpreadCells(maze, dist, count, rng, banned) {
  const candidates = [];
  for (let i = 0; i < maze.cols * maze.rows; i += 1) {
    if (banned.has(i) || dist[i] < 6) continue;
    const open = neighbours(maze, i).length;
    candidates.push({ i, score: dist[i] + (open === 1 ? 14 : 0) + rng() * 10 });
  }
  candidates.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const candidate of candidates) {
    if (picked.length >= count) break;
    const cx = candidate.i % maze.cols;
    const cy = Math.floor(candidate.i / maze.cols);
    const tooClose = picked.some((p) => {
      const px = p % maze.cols;
      const py = Math.floor(p / maze.cols);
      return Math.abs(px - cx) + Math.abs(py - cy) < 5;
    });
    if (!tooClose) picked.push(candidate.i);
  }
  // Top up without the spread rule if the maze was too small to satisfy it.
  for (const candidate of candidates) {
    if (picked.length >= count) break;
    if (!picked.includes(candidate.i)) picked.push(candidate.i);
  }
  return picked;
}
