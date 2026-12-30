/* ═══════════════════════════════════════════
   Mahjong — puzzle engine (pure, DOM-free)
   Piles, free-tile rules, solvable dealing, shuffles and hints. Loaded in the
   browser as `MahjongEngine` (before js/mahjong.js) and require()-able from
   Node for the test suite:

     node tests/mahjong-engine.test.js

   Vocabulary
     slot : [x, y, z] — a place in the pile. x and y are in HALF tiles (a tile
            covers 2×2 half cells), z is the layer, 0 at the bottom.
     kind : 0–35. Two tiles match when their kinds are equal.
     code : kind * 4 + copy. `copy` only picks the artwork, for the flower and
            season tiles whose four copies look different but still match.

   Keep this file free of document/window/localStorage references.
═══════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MahjongEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KINDS = 36;
  const kindOf = code => code >> 2;

  /* ═══════════════════════════════════════════
     PILES
     Each layer is a list of rows, bottom layer first. A row is a tile count or
     an 'X.X' pattern; rows are centred left-to-right and layers top-to-bottom,
     so symmetric piles stay symmetric without coordinates. Mixing odd and even
     rows gives the half-tile offsets. `extra` adds loose slots, in tiles from
     the top-left corner of the bottom layer. Totals must be even (tested).
  ═══════════════════════════════════════════ */
  const rep = (n, row) => Array(n).fill(row);

  const LAYOUTS = {
    littlepyramid: { name: 'Little Pyramid', size: 'quick',
      layers: [rep(6, 5), rep(4, 3), rep(2, 1)] },
    gem: { name: 'Gem', size: 'quick',
      layers: [[2, 4, 6, 4, 2], [0, 2, 4, 2, 0], [0, 0, 2, 0, 0]] },
    lightning: { name: 'Lightning', size: 'quick', layers: [
      ['XXXX....', 'XXXXX...', '.XXXXX..', '..XXXXX.', '...XXXXX', '....XXXX'],
      ['XXX.....', 'XXXX....', '..XXX...', '...XXX..', '....XXXX', '.....XXX'],
      ['XX......', '.XX.....', '...X....', '....X...', '.....XX.', '......XX']] },

    pyramid: { name: 'Pyramid', size: 'standard',
      layers: [rep(8, 7), rep(6, 5), rep(4, 3), rep(2, 1)] },
    diamond: { name: 'Diamond', size: 'standard',
      layers: [[2, 4, 6, 8, 8, 6, 4, 2], [2, 4, 6, 6, 4, 2], [2, 4, 4, 2], [2, 2]] },
    mountain: { name: 'Mountain', size: 'standard', layers: [
      [2, 4, 4, 6, 6, 8, 8], [0, 2, 2, 4, 4, 6, 6],
      [0, 0, 0, 2, 2, 4, 4], [0, 0, 0, 0, 0, 2, 2]] },
    hourglass: { name: 'Hourglass', size: 'standard', layers: [
      [8, 6, 4, 2, 2, 4, 6, 8], [6, 4, 2, 0, 0, 2, 4, 6],
      [4, 2, 0, 0, 0, 0, 2, 4], [2, 0, 0, 0, 0, 0, 0, 2]] },
    heart: { name: 'Heart', size: 'standard', layers: [
      ['XX..XX', 8, 8, 8, 6, 4, 2], [0, 6, 6, 6, 4, 2, 0],
      [0, 4, 4, 4, 2, 0, 0], [0, 0, 2, 2, 0, 0, 0]] },
    cross: { name: 'Cross', size: 'standard', layers: [
      [4, 4, 8, 8, 8, 4, 4], [2, 2, 6, 6, 6, 2, 2],
      [0, 2, 4, 4, 4, 2, 0], [0, 0, 2, 2, 2, 0, 0]] },
    cat: { name: 'Cat', size: 'standard', layers: [
      ['X.....X', 'XX...XX', 7, 7, 7, 7, 5, 3],
      [0, 'X.....X', 5, 'XX.X.XX', 5, 5, 3, 1],
      [0, 0, 3, 'X.....X', 3, 3, 1, 0]] },
    arena: { name: 'Arena', size: 'standard', layers: [
      [4, 6, 'XXX..XXX', 'XX....XX', 'XX....XX', 'XXX..XXX', 6, 4],
      [2, 'XX..XX', ...rep(4, 'XX....XX'), 'XX..XX', 2],
      [0, 'X....X', ...rep(4, 'X......X'), 'X....X', 0]] },
    towers: { name: 'Twin Towers', size: 'standard', layers: [
      [...rep(3, 'XXX.XXX'), 7, 7, ...rep(3, 'XXX.XXX')],
      rep(6, 'XX..XX'), rep(4, 'X...X'), rep(2, 'X...X')] },
    pillars: { name: 'Pillars', size: 'standard',
      layers: rep(4, rep(5, 'X.X.X.X')) },
    fortress: { name: 'Fortress', size: 'standard', layers: [
      [8, 8, 'XX....XX', 'XX.XX.XX', 'XX.XX.XX', 'XX....XX', 8, 8],
      [8, 'X......X', 'X......X', 'X..XX..X', 'X..XX..X', 'X......X', 'X......X', 8],
      ['XX....XX', 'X......X', 0, 0, 0, 0, 'X......X', 'XX....XX'],
      ['X......X', 0, 0, 0, 0, 0, 0, 'X......X']] },
    butterfly: { name: 'Butterfly', size: 'standard', layers: [
      ['XXX...XXX', 'XXXX.XXXX', 9, 7, 9, 'XXXX.XXXX', 'XXX...XXX'],
      ['XX...XX', 'XX...XX', 7, 5, 7, 'XX...XX', 'XX...XX'],
      [0, 'X...X', 'X.X.X', 1, 'X.X.X', 'X...X', 0],
      [0, 0, 0, 1, 0, 0, 0]] },
    invader: { name: 'Invader', size: 'standard', layers: [
      ['X.....X', 'X...X', 7, 'XX.XXX.XX', 11, 'X.XXXXXXX.X', 'X.X.....X.X', 'XX.XX'],
      [0, 0, 5, 'X.XXX.X', 9, 7, 0, 0],
      [0, 0, 3, 3, 7, 5, 0, 0]] },

    turtle: { name: 'Turtle', size: 'big',
      layers: [[12, 8, 10, 12, 12, 10, 8, 12], rep(6, 6), rep(4, 4), rep(2, 2), [1]],
      extra: [[-1, 3.5, 0], [12, 3.5, 0], [13, 3.5, 0]] },
    greatpyramid: { name: 'Great Pyramid', size: 'big',
      layers: [rep(9, 8), rep(7, 6), rep(5, 4), rep(3, 2)] },
    greatwall: { name: 'Great Wall', size: 'big', layers: [
      rep(4, 14), rep(4, 12), ['XX..XX..XX', 0, 0, 'XX..XX..XX']] },
    random: { name: 'Surprise', size: 'big', random: true },
  };

  const SIZES = [['quick', 'Quick'], ['standard', 'Standard'], ['big', 'Big']];

  /* rows → slots, shifted so the smallest x and y are 0 */
  function buildSlots(layers, extra) {
    const rowsMax = Math.max(...layers.map(l => l.length));
    const pat = r => (typeof r === 'number' ? 'X'.repeat(r) : r);
    const colsMax = Math.max(...layers.flat().map(r => pat(r).length));
    const slots = [];
    layers.forEach((rows, z) => rows.forEach((row, r) => {
      const p = pat(row);
      for (let c = 0; c < p.length; c++) {
        if (p[c] === 'X') slots.push([colsMax - p.length + 2 * c, rowsMax - rows.length + 2 * r, z]);
      }
    }));
    for (const [x, y, z] of extra || []) slots.push([x * 2, y * 2, z]);
    const minX = Math.min(...slots.map(s => s[0])), minY = Math.min(...slots.map(s => s[1]));
    return slots.map(([x, y, z]) => [x - minX, y - minY, z]);
  }

  /* A fresh mirror-symmetric pile: random bottom rows, each higher layer cut
     back from the one below so every tile is fully supported. */
  function randomSlots(rng) {
    const pick = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
    for (;;) {
      const rows = pick(7, 9);
      const layers = [[]];
      for (let r = 0; r < rows; r++) {
        const w = pick(4, 8);
        const gap = rng() < 0.3 ? pick(1, 2) : 0;
        const wing = Math.floor((w - gap) / 2);
        layers[0].push(gap ? 'X'.repeat(wing) + '.'.repeat(gap) + 'X'.repeat(wing) : w);
      }
      const height = pick(3, 5);
      for (let z = 1; z < height; z++) {
        const rowsUp = Math.max(1, layers[z - 1].length - pick(0, 2));
        layers.push(Array.from({ length: rowsUp }, () => Math.max(1, pick(8, 9) - 2 * z - pick(0, 2))));
      }
      let slots = [];
      const filled = new Set();
      for (const [x, y, z] of buildSlots(layers)) {      // bottom layer first
        const cells = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
        if (z && !cells.every(c => filled.has(`${c},${z - 1}`))) continue;
        slots.push([x, y, z]);
        cells.forEach(c => filled.add(`${c},${z}`));
      }
      if (slots.length % 2) {
        // an odd total means some tile sits on the mirror line: drop one
        const { above } = graph(slots);
        const { w } = extent(slots);
        const drop = slots.findIndex((s, i) => s[0] * 2 + 2 === w && !above[i].length);
        if (drop < 0) continue;
        slots.splice(drop, 1);
      }
      if (slots.length >= 70 && slots.length <= 144 && slots.some(s => s[2] >= 2)) return slots;
    }
  }

  function slotsFor(id, rng = Math.random) {
    const L = LAYOUTS[id] || LAYOUTS.pyramid;
    return L.random ? randomSlots(rng) : buildSlots(L.layers, L.extra);
  }

  /* pile size in half tiles, and its number of layers */
  function extent(slots) {
    return {
      w: Math.max(...slots.map(s => s[0])) + 2,
      h: Math.max(...slots.map(s => s[1])) + 2,
      d: Math.max(...slots.map(s => s[2])) + 1,
    };
  }

  /* ═══════════════════════════════════════════
     FREE TILES
  ═══════════════════════════════════════════ */
  /* who touches whom: tiles resting on i, and its left and right neighbours */
  function graph(slots) {
    const above = slots.map(() => []), left = slots.map(() => []), right = slots.map(() => []);
    slots.forEach(([x, y, z], i) => slots.forEach(([x2, y2, z2], j) => {
      if (Math.abs(y - y2) > 1) return;
      if (z2 === z + 1 && Math.abs(x - x2) <= 1) above[i].push(j);
      if (z2 === z && x2 === x - 2) left[i].push(j);
      if (z2 === z && x2 === x + 2) right[i].push(j);
    }));
    return { above, left, right, n: slots.length };
  }

  /* Nothing on top, and the left or right side open. `relaxed` drops the side
     rule, so it only ever adds free tiles. */
  function isFree(g, gone, i, relaxed) {
    const clear = list => { for (const j of list) if (!gone[j]) return false; return true; };
    return !gone[i] && clear(g.above[i]) && (relaxed || clear(g.left[i]) || clear(g.right[i]));
  }

  function freeTiles(g, gone, relaxed) {
    const out = [];
    for (let i = 0; i < g.n; i++) if (isFree(g, gone, i, relaxed)) out.push(i);
    return out;
  }

  /* every pair that can be taken right now */
  function availablePairs(g, codes, gone, relaxed) {
    const byKind = {}, out = [];
    for (const i of freeTiles(g, gone, relaxed)) {
      const list = byKind[kindOf(codes[i])] || (byKind[kindOf(codes[i])] = []);
      for (const j of list) out.push([j, i]);
      list.push(i);
    }
    return out;
  }

  /* ═══════════════════════════════════════════
     DEALING
     Play the bare pile backwards: take free tiles off two at a time, then give
     each couple the same face. That order is a solution, so the deal is
     winnable. Always done under the strict rule, so it holds for relaxed too.
  ═══════════════════════════════════════════ */
  function removalOrder(g, slots, startGone, rng) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const gone = Array.from(startGone);
      let left = gone.filter(x => !x).length;
      // later attempts lean harder on taking the highest tiles first, which
      // avoids ending with two tiles stacked on each other
      const lean = attempt / 12;
      const order = [];
      while (left > 0) {
        const free = freeTiles(g, gone, false);
        if (free.length < 2) break;
        const score = new Map(free.map(i => [i, rng() + lean * slots[i][2]]));
        free.sort((a, b) => score.get(b) - score.get(a));
        order.push([free[0], free[1]]);
        gone[free[0]] = gone[free[1]] = true;
        left -= 2;
      }
      if (left === 0) return order;
    }
    return null;
  }

  function mix(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* `pairs`: how many pairs share a face (more = more choice).
     `tries`: deals to compare; `want` keeps the most or least forgiving.
     `clock`: seconds per pair in Beat the Clock. */
  const LEVELS = {
    easy:   { name: 'Easy',   pairs: 4, tries: 5,  want: 'kind',  clock: 7 },
    medium: { name: 'Medium', pairs: 2, tries: 1,  want: null,    clock: 5.5 },
    hard:   { name: 'Hard',   pairs: 2, tries: 8,  want: 'cruel', clock: 4.5 },
    expert: { name: 'Expert', pairs: 2, tries: 24, want: 'cruel', clock: 3.5 },
  };
  const SAMPLES = 10;

  function makePairs(count, perKind, rng) {
    const kinds = [];
    while (kinds.length < count) {
      for (const k of mix(Array.from({ length: KINDS }, (_, i) => i), rng)) {
        for (let n = 0; n < perKind && kinds.length < count; n++) kinds.push(k);
        if (kinds.length >= count) break;
      }
    }
    return mix(kinds, rng);
  }

  function assign(order, kinds, n) {
    const codes = new Array(n).fill(0), seen = {};
    order.forEach(([a, b], p) => {
      for (const i of [a, b]) {
        const k = kinds[p];
        codes[i] = k * 4 + (seen[k] = (seen[k] === undefined ? 0 : (seen[k] + 1) % 4));
      }
    });
    return codes;
  }

  /* One careless game: take random pairs until none are left. */
  function playout(g, codes, startGone, relaxed, rng) {
    const gone = Array.from(startGone);
    let left = gone.filter(x => !x).length, first = null;
    while (left > 0) {
      const pairs = availablePairs(g, codes, gone, relaxed);
      if (!pairs.length) break;
      const p = pairs[Math.floor(rng() * pairs.length)];
      first = first || p;
      gone[p[0]] = gone[p[1]] = true;
      left -= 2;
    }
    return { left, first };
  }

  /* average tiles left behind by careless play: higher is harder */
  function hardness(g, codes, rng, samples = SAMPLES) {
    const gone = new Array(g.n).fill(false);
    let sum = 0;
    for (let s = 0; s < samples; s++) sum += playout(g, codes, gone, false, rng).left;
    return sum / samples;
  }

  function deal(layoutId, levelId, opts = {}) {
    const rng = opts.rng || Math.random;
    const L = LEVELS[levelId] || LEVELS.medium;
    for (;;) {
      const slots = slotsFor(layoutId, rng);
      const g = graph(slots), n = slots.length, none = new Array(n).fill(false);
      if (opts.lucky) {        // no promise of a solution
        const kinds = makePairs(n / 2, L.pairs, rng);
        const order = mix(none.map((_, i) => i), rng);
        return { slots, codes: assign(kinds.map((_, p) => [order[2 * p], order[2 * p + 1]]), kinds, n) };
      }
      let best = null, bestScore = 0;
      for (let t = 0; t < L.tries; t++) {
        const order = removalOrder(g, slots, none, rng);
        if (!order) break;
        const codes = assign(order, makePairs(n / 2, L.pairs, rng), n);
        if (!L.want) return { slots, codes };
        const score = hardness(g, codes, rng) * (L.want === 'cruel' ? 1 : -1);
        if (!best || score > bestScore) { best = codes; bestScore = score; }
      }
      if (best) return { slots, codes: best };
      // only a random pile can be impossible to clear: build another
      if (!LAYOUTS[layoutId] || !LAYOUTS[layoutId].random) throw new Error('unsolvable pile: ' + layoutId);
    }
  }

  /* Re-deal what is left so it can be won. Faces move between the remaining
     slots; if those slots cannot be cleared at all (say, two tiles stacked on
     each other), the tiles move to slots of the original pile that can. `held`
     are tray tiles to put back on the board, which always needs that move.
     Returns new { slots, codes, gone }. */
  function reshuffle(slots, codes, gone, baseSlots, opts = {}) {
    const rng = opts.rng || Math.random;
    const held = opts.held || [];
    const live = slots.map((_, i) => i).filter(i => !gone[i] || held.includes(i));
    // pair the surviving faces up; every kind has an even number left
    const byKind = {};
    for (const i of live) (byKind[kindOf(codes[i])] = byKind[kindOf(codes[i])] || []).push(codes[i]);
    const couples = [];
    for (const list of Object.values(byKind)) {
      for (let i = 0; i + 1 < list.length; i += 2) couples.push([list[i], list[i + 1]]);
    }
    const dealt = mix(couples, rng);
    const outSlots = slots.slice(), outCodes = codes.slice(), outGone = Array.from(gone);
    for (const i of held) outGone[i] = false;

    let order = held.length ? null : removalOrder(graph(slots), slots, gone, rng);
    if (order) {
      order.forEach(([a, b], p) => { [outCodes[a], outCodes[b]] = dealt[p]; });
    } else {
      // the tail of any full removal order is itself a clearable pile
      const full = removalOrder(graph(baseSlots), baseSlots, baseSlots.map(() => false), rng);
      order = full.slice(full.length - dealt.length);
      order.forEach(([a, b], p) => {
        const i = live[2 * p], j = live[2 * p + 1];
        outSlots[i] = baseSlots[a]; outSlots[j] = baseSlots[b];
        [outCodes[i], outCodes[j]] = dealt[p];
      });
    }
    return { slots: outSlots, codes: outCodes, gone: outGone };
  }

  /* ═══════════════════════════════════════════
     HINTS
  ═══════════════════════════════════════════ */
  /* A pair to take, preferring one that some full clear starts with.
     `sure` tells whether a clear was actually found. null = no pairs. */
  function findHint(g, codes, gone, relaxed, opts = {}) {
    const rng = opts.rng || Math.random;
    const pairs = availablePairs(g, codes, gone, relaxed);
    if (!pairs.length) return null;
    let best = null;
    for (let t = 0; t < (opts.tries || 150); t++) {
      const r = playout(g, codes, gone, relaxed, rng);
      if (r.left === 0) return { pair: r.first, sure: true };
      if (!best || r.left < best.left) best = r;
    }
    return { pair: best.first, sure: false };
  }

  /* Tray mode: finish a pair already in the tray, else start one whose twin is
     also free, else uncover the most. */
  function trayHint(g, codes, gone, tray, relaxed) {
    const free = freeTiles(g, gone, relaxed);
    const inTray = free.find(i => tray.some(t => kindOf(codes[t]) === kindOf(codes[i])));
    if (inTray !== undefined) return [inTray];
    const pairs = availablePairs(g, codes, gone, relaxed);
    if (pairs.length && tray.length < TRAY_SIZE - 1) return pairs[0];
    const under = i => g.above.filter(a => a.includes(i)).length;
    return free.length ? [free.reduce((a, b) => (under(b) > under(a) ? b : a))] : null;
  }

  /* ═══════════════════════════════════════════
     GAME RULES + BOARD GEOMETRY
  ═══════════════════════════════════════════ */
  const TRAY_SIZE = 4;
  const CLOCK_BONUS = 2;          // seconds won back per pair

  const MODES = [
    { id: 'classic', name: 'Classic', desc: 'Match free pairs until the pile is gone. Best times are kept.' },
    { id: 'zen',     name: 'Zen',     desc: 'No clock, and unlimited hints and shuffles.' },
    { id: 'clock',   name: 'Beat the Clock', desc: `Clear the pile before time runs out. Every pair wins back ${CLOCK_BONUS} seconds.` },
    { id: 'tray',    name: 'Tray',    desc: `Tap free tiles into a tray with ${TRAY_SIZE} places. Pairs vanish; don't let it fill up.` },
  ];

  const clockLimit = (tiles, level) => Math.round((tiles / 2) * (LEVELS[level] || LEVELS.medium).clock);

  function bestKey(layout, mode, level, relaxed) {
    return [layout, mode, level].join('|') + (relaxed ? '|relaxed' : '');
  }

  /* Tile size in abstract units (see "the --u pattern" in CLAUDE.md) */
  const TILE = { w: 3, h: 4, depth: 0.5 };

  function boardUnits(slots) {
    const e = extent(slots);
    return { w: e.w * TILE.w / 2 + e.d * TILE.depth, h: e.h * TILE.h / 2 + e.d * TILE.depth, d: e.d };
  }
  /* top-left corner of a tile's face: higher layers shift up and left */
  function tilePos([x, y, z], depth) {
    const lift = (depth - 1 - z) * TILE.depth;
    return { left: x * TILE.w / 2 + lift, top: y * TILE.h / 2 + lift, order: z * 1000 + x + y };
  }
  function computeUnit(availW, availH, units, maxUnit = 28) {
    return Math.max(4, Math.min(maxUnit, availW / units.w, availH / units.h));
  }

  return {
    KINDS, kindOf, LAYOUTS, SIZES, LEVELS, MODES, TRAY_SIZE, CLOCK_BONUS, TILE,
    slotsFor, extent, graph, isFree, freeTiles, availablePairs,
    removalOrder, deal, reshuffle, playout, hardness, findHint, trayHint,
    clockLimit, bestKey, boardUnits, tilePos, computeUnit,
  };
});
