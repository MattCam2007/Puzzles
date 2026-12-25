/* ============================================================
   2048 — game engine
   Pure and DOM-free so it can be unit-tested in Node.

   grid    size×size array of null | {id, val} | {id, val:0, wild:true}
   blocks  size×size array of null | {t:'stone'} | {t:'crate', hp}
   Every random function takes an optional rng so tests can be seeded.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine2048 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ── catalogues (these drive the settings UI) ──
     gap/radius: px between cells, and cell corner radius
     spawn:      tiles added per move — big boards need more to stay lively
     counts:     obstacles for [light, medium, heavy] */
  const SIZES = {
    3: { gap: 10, radius: 12, spawn: 1, goal: 256,  counts: [1, 2, 3] },
    4: { gap: 9,  radius: 10, spawn: 1, goal: 2048, counts: [1, 2, 4] },
    5: { gap: 7,  radius: 9,  spawn: 1, goal: 4096, counts: [2, 4, 6] },
    6: { gap: 6,  radius: 8,  spawn: 2, goal: 4096, counts: [3, 6, 9] },
    8: { gap: 4,  radius: 6,  spawn: 3, goal: 8192, counts: [5, 10, 16] },
  };

  const AMOUNTS = [
    { id: 'light',  label: 'Light',  rockEvery: 20 },
    { id: 'medium', label: 'Medium', rockEvery: 14 },
    { id: 'heavy',  label: 'Heavy',  rockEvery: 9 },
  ];

  const OBSTACLES = [
    { id: 'none',     icon: '⬜', label: 'None',        desc: 'An open board.' },
    { id: 'stone',    icon: '🪨', label: 'Stone walls', desc: 'Permanent. Tiles stop dead against them.' },
    { id: 'crate',    icon: '📦', label: 'Crates',      desc: 'Merge right next to a crate twice to break it.' },
    { id: 'mixed',    icon: '🧱', label: 'Mixed',       desc: 'Some stone, some crates.' },
    { id: 'rockfall', icon: '☄️', label: 'Rockfall',    desc: 'Starts clear, then crates keep dropping in.' },
  ];

  const GOALS = [128, 256, 512, 1024, 2048, 4096, 8192, 16384];

  const DEFAULTS = {
    size: 4, obstacles: 'none', amount: 'medium',
    wild: false, powers: false, goal: 'auto',
  };

  const PRESETS = [
    { id: 'classic',    icon: '🔢', label: 'Classic',    desc: 'The original 4×4.', set: {} },
    { id: 'mini',       icon: '🤏', label: 'Mini',       desc: '3×3. Every move counts.', set: { size: 3 } },
    { id: 'big',        icon: '🏟️', label: 'Big Board',  desc: '5×5 with room to build.', set: { size: 5 } },
    { id: 'stonewall',  icon: '🪨', label: 'Stonewall',  desc: '5×5 with permanent walls in the way.', set: { size: 5, obstacles: 'stone' } },
    { id: 'demolition', icon: '📦', label: 'Demolition', desc: '5×5 packed with crates to smash open.', set: { size: 5, obstacles: 'crate', amount: 'heavy' } },
    { id: 'rockfall',   icon: '☄️', label: 'Rockfall',   desc: '5×5. Crates keep falling; power-ups help.', set: { size: 5, obstacles: 'rockfall', powers: true } },
    { id: 'chaos',      icon: '🌀', label: 'Chaos',      desc: '6×6 with everything switched on.', set: { size: 6, obstacles: 'mixed', wild: true, powers: true } },
  ];

  const CRATE_HP    = 2;
  const WILD_CHANCE = 0.05;
  const EARN_FROM   = 128;   // first new-biggest-tile that earns a power-up
  const DIRS        = [0, 1, 2, 3];   // up, right, down, left

  /* ── variants ── */
  function normalize(cfg) {
    const v = Object.assign({}, DEFAULTS);
    if (!cfg) return v;
    if (SIZES[cfg.size]) v.size = Number(cfg.size);
    if (OBSTACLES.some(o => o.id === cfg.obstacles)) v.obstacles = cfg.obstacles;
    if (AMOUNTS.some(a => a.id === cfg.amount)) v.amount = cfg.amount;
    if (GOALS.includes(cfg.goal)) v.goal = cfg.goal;
    v.wild   = cfg.wild === true;
    v.powers = cfg.powers === true;
    return v;
  }

  // Identifies a rule set for best scores and saved games. The goal is left out
  // because it can change mid-game without affecting play.
  function variantKey(v) {
    return [v.size, v.obstacles]
      .concat(v.obstacles === 'none' ? [] : v.amount)
      .concat(v.wild ? 'wild' : [], v.powers ? 'powers' : [])
      .join('-');
  }
  const CLASSIC_KEY = variantKey(DEFAULTS);

  function presetOf(v) {
    const key = variantKey(v);
    return PRESETS.find(p => variantKey(normalize(p.set)) === key) || null;
  }

  const amountIndex = v => AMOUNTS.findIndex(a => a.id === v.amount);

  function blockCounts(v) {
    const n = SIZES[v.size].counts[amountIndex(v)];
    if (v.obstacles === 'stone') return { stone: n, crate: 0 };
    if (v.obstacles === 'crate') return { stone: 0, crate: n };
    if (v.obstacles === 'mixed') return { stone: Math.floor(n / 2), crate: Math.ceil(n / 2) };
    return { stone: 0, crate: 0 };
  }

  // Highest goal offered. A board of k cells can never hold a tile above
  // 2^(k+1); stopping one short of that keeps every offered goal possible.
  function maxGoal(v) {
    const open = v.size * v.size - blockCounts(v).stone;
    return Math.min(GOALS[GOALS.length - 1], Math.pow(2, open));
  }

  function goalFor(v) {
    const cap = maxGoal(v);
    if (v.goal !== 'auto') return Math.min(v.goal, cap);
    const { stone } = blockCounts(v);
    const size = SIZES[v.size];
    // halvings, tuned by playing each variant with a bot: walls bite quickly
    let drop = stone ? size.counts.findIndex(n => stone <= n) + 1 : 0;
    if (v.size === 4 && drop === 3) drop = 4;
    if (v.obstacles === 'rockfall') drop = 1;
    return Math.min(size.goal / Math.pow(2, drop), cap);
  }

  const rockEvery = v => v.obstacles === 'rockfall' ? AMOUNTS[amountIndex(v)].rockEvery : 0;

  /* ── grids ── */
  const mkGrid = n => Array.from({ length: n }, () => Array(n).fill(null));
  const clone  = g => g.map(row => row.map(cell => cell ? Object.assign({}, cell) : null));

  function cells(g, test) {
    const out = [];
    for (let r = 0; r < g.length; r++)
      for (let c = 0; c < g.length; c++) if (test(r, c)) out.push([r, c]);
    return out;
  }
  const emptyCells = (g, blocks) => cells(g, (r, c) => !g[r][c] && !blocks[r][c]);
  const topValue   = g => g.reduce((m, row) => row.reduce((k, t) => t ? Math.max(k, t.val) : k, m), 0);
  const pick       = (arr, rng) => arr[Math.floor(rng() * arr.length)];

  // Can every open cell be reached from every other open cell?
  function connected(blocks) {
    const n = blocks.length;
    const open = cells(blocks, (r, c) => !blocks[r][c]);
    if (!open.length) return false;
    const seen = new Set([open[0][0] * n + open[0][1]]);
    const queue = [open[0]];
    while (queue.length) {
      const [r, c] = queue.pop();
      for (const [y, x] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
        if (y < 0 || x < 0 || y >= n || x >= n || blocks[y][x] || seen.has(y * n + x)) continue;
        seen.add(y * n + x);
        queue.push([y, x]);
      }
    }
    return seen.size === open.length;
  }

  // Random obstacles that never cut the board into separate pieces.
  function makeBlocks(v, rng = Math.random) {
    const blocks = mkGrid(v.size);
    const { stone, crate } = blockCounts(v);
    const todo = [].concat(Array(stone).fill('stone'), Array(crate).fill('crate'));
    for (const t of todo) {
      const free = cells(blocks, (r, c) => !blocks[r][c]);
      while (free.length) {
        const [r, c] = free.splice(Math.floor(rng() * free.length), 1)[0];
        blocks[r][c] = t === 'crate' ? { t, hp: CRATE_HP } : { t };
        if (connected(blocks)) break;
        blocks[r][c] = null;
      }
    }
    return blocks;
  }

  /* ── spawning (mutates grid / blocks) ── */
  function spawnTile(grid, blocks, id, opts = {}, rng = Math.random) {
    const empty = emptyCells(grid, blocks);
    if (!empty.length) return null;
    const [r, c] = pick(empty, rng);
    const wildOk = opts.wild && !grid.some(row => row.some(t => t && t.wild));
    grid[r][c] = wildOk && rng() < WILD_CHANCE
      ? { val: 0, id, wild: true }
      : { val: rng() < 0.9 ? 2 : 4, id };
    return [r, c];
  }

  // Never lands on a nearly full board, so a rock alone can't end the game.
  function dropRock(grid, blocks, rng = Math.random) {
    const empty = emptyCells(grid, blocks);
    if (empty.length < 3) return null;
    const [r, c] = pick(empty, rng);
    blocks[r][c] = { t: 'crate', hp: CRATE_HP };
    return [r, c];
  }

  /* ── moving ── */
  // Value two tiles merge into, or 0 if they don't merge.
  function mergeValue(a, b) {
    if (a.wild && b.wild) return 0;
    if (a.wild) return b.val * 2;
    if (b.wild) return a.val * 2;
    return a.val === b.val ? a.val * 2 : 0;
  }

  // Runs of open cells, each listed from the edge the tiles slide towards.
  function segments(blocks, dir) {
    const n = blocks.length, out = [];
    for (let i = 0; i < n; i++) {
      let run = [];
      for (let k = 0; k < n; k++) {
        const j = dir === 1 || dir === 2 ? n - 1 - k : k;
        const [r, c] = dir === 0 || dir === 2 ? [j, i] : [i, j];
        if (blocks[r][c]) { if (run.length) out.push(run); run = []; }
        else run.push([r, c]);
      }
      if (run.length) out.push(run);
    }
    return out;
  }

  // null when nothing can move; otherwise the new grid and blocks, points
  // gained, per-tile moves for the animation, and any crates that were hit.
  function move(grid, blocks, dir) {
    const ng = clone(grid), nb = clone(blocks);
    const moves = [], merged = [];
    let gained = 0, anyMoved = false;

    for (const line of segments(blocks, dir)) {
      const tiles = line.filter(([r, c]) => grid[r][c]).map(([r, c]) => ({ t: grid[r][c], r, c }));
      for (const [r, c] of line) ng[r][c] = null;
      let wi = 0, ti = 0;
      while (ti < tiles.length) {
        const [wr, wc] = line[wi++];
        const a = tiles[ti], b = tiles[ti + 1];
        const nv = b ? mergeValue(a.t, b.t) : 0;
        const step = (x, absorbed) => {
          moves.push({ id: x.t.id, fromR: x.r, fromC: x.c, toR: wr, toC: wc, absorbed, mergedVal: nv });
          if (x.r !== wr || x.c !== wc) anyMoved = true;
        };
        step(a, false);
        if (nv) {
          step(b, true);
          ng[wr][wc] = { val: nv, id: a.t.id };
          gained += nv;
          merged.push([wr, wc]);
          ti += 2;
        } else {
          ng[wr][wc] = Object.assign({}, a.t);
          ti += 1;
        }
      }
    }
    if (!anyMoved) return null;

    // each merge knocks one hit off every crate touching it
    const hits = [];
    for (const [r, c] of merged) {
      for (const [y, x] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
        const b = nb[y] && nb[y][x];
        if (!b || b.t !== 'crate') continue;
        b.hp--;
        if (b.hp <= 0) nb[y][x] = null;
        const seen = hits.find(h => h.r === y && h.c === x);
        if (seen) seen.broken = b.hp <= 0;
        else hits.push({ r: y, c: x, broken: b.hp <= 0 });
      }
    }
    return { grid: ng, blocks: nb, gained, moves, hits };
  }

  const hasMoves = (grid, blocks) => DIRS.some(d => move(grid, blocks, d));

  /* ── power-ups ── */
  const newCharges = v => v.powers ? { smash: 1, swap: 1, top: EARN_FROM / 2 } : null;

  // Each new biggest tile from EARN_FROM up earns one charge, alternating.
  function earn(charges, top) {
    const next = Object.assign({}, charges), earned = [];
    while (next.top * 2 <= top) {
      next.top *= 2;
      const kind = Math.log2(next.top / EARN_FROM) % 2 === 0 ? 'smash' : 'swap';
      next[kind]++;
      earned.push(kind);
    }
    return { charges: next, earned };
  }

  function canTarget(kind, grid, blocks, r, c) {
    if (!grid[r]) return false;
    if (kind === 'swap') return !!grid[r][c];
    if (blocks[r][c]) return true;
    // the last tile has to stay, or there would be nothing left to move
    return !!grid[r][c] && cells(grid, (y, x) => grid[y][x]).length > 1;
  }

  function smash(grid, blocks, r, c) {
    if (!canTarget('smash', grid, blocks, r, c)) return null;
    const g = clone(grid), b = clone(blocks);
    g[r][c] = null; b[r][c] = null;
    return { grid: g, blocks: b };
  }

  function swap(grid, a, b) {
    const g = clone(grid);
    if (!g[a[0]][a[1]] || !g[b[0]][b[1]] || (a[0] === b[0] && a[1] === b[1])) return null;
    [g[a[0]][a[1]], g[b[0]][b[1]]] = [g[b[0]][b[1]], g[a[0]][a[1]]];
    return { grid: g };
  }

  return {
    SIZES, AMOUNTS, OBSTACLES, GOALS, DEFAULTS, PRESETS, CRATE_HP, CLASSIC_KEY,
    normalize, variantKey, presetOf, blockCounts, maxGoal, goalFor, rockEvery,
    mkGrid, clone, emptyCells, topValue, connected, makeBlocks,
    spawnTile, dropRock, move, hasMoves,
    newCharges, earn, canTarget, smash, swap,
  };
});
