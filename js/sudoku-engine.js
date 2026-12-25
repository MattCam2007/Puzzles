/* ═══════════════════════════════════════════
   Sudoku — puzzle engine (pure, DOM-free)
   Board geometry, puzzle generation/solving and the symbol sets only:
   no rendering, no storage, no globals from the page. Loaded in the
   browser as `SudokuEngine` (before js/sudoku.js) and require()-able from Node:

     node tests/sudoku-engine.test.js

   Cell values are always 1…n, whatever symbols they are drawn with.
═══════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SudokuEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ═══════════════════════════════════════════
     SIZES
     br × bc : rows and columns in one box
     clues   : givens to aim for. The digger stops there, or earlier when
               nothing more can go without breaking the solving rule below.
     Keyed by the side of the whole grid, which is also how many values there
     are, except where several boards overlap:
     n       : values, i.e. the side of one board (default: the key)
     boards  : top-left [row, col] of each board (default: one, filling the grid)
     label   : name for the size picker (default: side × side)
  ═══════════════════════════════════════════ */
  const SIZES = {
    4:  { br: 2, bc: 2, clues: { easy: 8,   medium: 6,   hard: 5,   expert: 4 } },
    6:  { br: 2, bc: 3, clues: { easy: 20,  medium: 16,  hard: 12,  expert: 8 } },
    9:  { br: 3, bc: 3, clues: { easy: 45,  medium: 36,  hard: 28,  expert: 22 } },
    12: { br: 3, bc: 4, clues: { easy: 84,  medium: 70,  hard: 58,  expert: 40 } },
    16: { br: 4, bc: 4, clues: { easy: 156, medium: 134, hard: 114, expert: 80 } },
    25: { br: 5, bc: 5, clues: { easy: 400, medium: 360, hard: 325, expert: 275 } },
    // five 9×9s: the middle one shares a corner box with each of the others
    21: { br: 3, bc: 3, n: 9, label: 'Samurai',
          boards: [[0, 0], [0, 12], [6, 6], [12, 0], [12, 12]],
          clues: { easy: 190, medium: 160, hard: 135, expert: 100 } },
  };

  /* How a puzzle must be solvable at each difficulty:
       'singles' only ever "one symbol fits here" / "one place for this symbol"
       'locked'  also box–line eliminations and pairs
       'unique'  exactly one solution, by any means
     Grids above 9×9 never need guesswork: a wrong guess there costs an hour. */
  function ruleFor(side, difficulty) {
    if (difficulty === 'easy' || difficulty === 'medium') return 'singles';
    if (side <= 9) return 'unique';
    return difficulty === 'expert' ? 'locked' : 'singles';
  }

  /* Cells are numbered row by row over the whole side × side grid. Squares that
     belong to no board (Samurai has some) are in `isCell` as 0; they have no
     units or peers, and always hold 0 in puzzles and solutions. */
  const geoCache = {};
  function geometry(side) {
    if (geoCache[side]) return geoCache[side];
    const { br, bc, n = side, boards = [[0, 0]] } = SIZES[side];
    const boxOf = (r, c) => Math.floor(r / br) * (side / bc) + Math.floor(c / bc);
    const units = [], crossings = [], boxSeen = new Set();
    for (const [r0, c0] of boards) {
      const rows = [], cols = [], boxes = new Map();
      for (let i = 0; i < n; i++) { rows.push([]); cols.push([]); }
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        const i = (r0 + r) * side + c0 + c, b = boxOf(r0 + r, c0 + c);
        rows[r].push(i); cols[c].push(i);
        if (!boxes.has(b)) boxes.set(b, []);
        boxes.get(b).push(i);
      }
      units.push(...rows, ...cols);
      for (const [b, box] of boxes) {
        if (!boxSeen.has(b)) units.push(box);      // overlapping boards share boxes
        boxSeen.add(b);
        // every place a line passes through the box, and what each has left over
        for (const line of [...rows, ...cols]) {
          const shared = line.filter(i => box.includes(i));
          if (shared.length) crossings.push({
            shared,
            restLine: line.filter(i => !shared.includes(i)),
            restBox: box.filter(i => !shared.includes(i)),
          });
        }
      }
    }
    const peerSets = Array.from({ length: side * side }, () => new Set());
    for (const u of units) for (const i of u) for (const j of u) if (i !== j) peerSets[i].add(j);
    const peers = peerSets.map(p => [...p]);
    const isCell = Uint8Array.from(peers, p => p.length ? 1 : 0);
    const size = isCell.reduce((a, b) => a + b, 0);
    return geoCache[side] = {
      side, n, br, bc, boards, full: (1 << n) - 1, boxOf, peers, crossings, units, isCell,
      size,                  // playable cells
      each: size / n,        // times each value appears in a finished grid
    };
  }

  /* ═══════════════════════════════════════════
     SOLVER
     A board is one candidate bitmask per cell (bit v-1 = "v still fits").
  ═══════════════════════════════════════════ */
  const single = m => (m & (m - 1)) === 0;       // one candidate left (or none)
  function popcount(m) {
    m -= (m >>> 1) & 0x55555555;
    m = (m & 0x33333333) + ((m >>> 2) & 0x33333333);
    return (((m + (m >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }

  function fromCells(geo, cells) {
    // a square on no board counts as already filled; with no peers it does nothing
    return Int32Array.from(cells, (v, i) => v ? 1 << (v - 1) : geo.isCell[i] ? geo.full : 1);
  }

  /* Run the rules to a standstill. False on a contradiction. `done` marks the
     cells whose value has already been struck from their peers. */
  function propagate(geo, cand, done, rule) {
    const { n, full, peers, units } = geo;
    for (;;) {
      let changed = false;
      for (let i = 0; i < cand.length; i++) {
        const m = cand[i];
        if (m === 0) return false;
        if (done[i] || !single(m)) continue;
        done[i] = 1; changed = true;
        for (const p of peers[i]) {
          if (cand[p] & m) { cand[p] &= ~m; if (!cand[p]) return false; }
        }
      }
      for (const u of units) {
        let once = 0, twice = 0;
        for (let k = 0; k < n; k++) { const m = cand[u[k]]; twice |= once & m; once |= m; }
        if (once !== full) return false;
        const lone = once & ~twice;
        if (!lone) continue;
        for (let k = 0; k < n; k++) {
          const hit = cand[u[k]] & lone;
          if (!hit || single(cand[u[k]])) continue;
          if (!single(hit)) return false;        // two symbols need this cell
          cand[u[k]] = hit; changed = true;
        }
      }
      if (changed) continue;
      if (rule === 'locked' && eliminate(geo, cand)) continue;
      return true;
    }
  }

  /* Box–line interactions and naked pairs. True if anything went. */
  function eliminate(geo, cand) {
    const { crossings, units } = geo;
    let changed = false;
    const strike = (cells, mask) => {
      for (const i of cells) if (cand[i] & mask) { cand[i] &= ~mask; changed = true; }
    };
    for (const { shared, restLine, restBox } of crossings) {
      let here = 0, inLine = 0, inBox = 0;
      for (const i of shared)   here   |= cand[i];
      for (const i of restLine) inLine |= cand[i];
      for (const i of restBox)  inBox  |= cand[i];
      if (here & inLine & ~inBox) strike(restLine, here & ~inBox);   // box forces it onto this line
      if (here & inBox & ~inLine) strike(restBox,  here & ~inLine);  // line forces it into this box
    }
    for (const u of units) {
      const seen = new Map();
      for (const i of u) {
        const m = cand[i];
        if (popcount(m) !== 2) continue;
        if (seen.has(m)) { const j = seen.get(m); strike(u.filter(k => k !== i && k !== j), m); }
        else seen.set(m, i);
      }
    }
    return changed;
  }

  const solved = done => !done.includes(0);

  /* Can the rules alone finish this board? */
  function solvableBy(geo, cells, rule) {
    const cand = fromCells(geo, cells), done = new Uint8Array(cand.length);
    return propagate(geo, cand, done, rule) && solved(done);
  }

  /* Depth-first search on the tightest cell. Returns up to `limit` solutions
     (as value arrays), or null once `budget` guesses are spent. */
  function search(geo, cand, limit, budget, rng, rule = 'singles') {
    const found = [];
    let left = budget;
    function go(cand, done) {
      if (!propagate(geo, cand, done, rule)) return true;
      let best = -1, bestCount = 99;
      for (let i = 0; i < cand.length && bestCount > 2; i++) {
        if (done[i]) continue;
        const k = popcount(cand[i]);
        if (k < bestCount) { bestCount = k; best = i; }
      }
      if (best < 0) {
        found.push(Array.from(cand, (m, i) => geo.isCell[i] ? 32 - Math.clz32(m) : 0));
        return true;
      }
      let options = [];
      for (let m = cand[best]; m; m &= m - 1) options.push(m & -m);
      if (rng) options = shuffled(options, rng);
      for (const bit of options) {
        if (found.length >= limit) return true;
        if (left-- <= 0) return false;
        const next = cand.slice();
        next[best] = bit;
        if (!go(next, done.slice())) return false;
      }
      return true;
    }
    return go(cand, new Uint8Array(cand.length)) ? found : null;
  }

  function countSolutions(side, cells, rule = 'singles', limit = 2, budget = 1e5) {
    const geo = geometry(side);
    const found = search(geo, fromCells(geo, cells), limit, budget, null, rule);
    return found ? found.length : -1;            // -1: gave up
  }

  /* ═══════════════════════════════════════════
     GENERATION
  ═══════════════════════════════════════════ */
  function shuffled(arr, rng) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* A random full grid. Searching from an empty board gives the most varied
     grids but can wander off on 25×25, so it gets a few short tries before
     falling back to shuffling a known-good pattern. Overlapping 9×9s have no
     such pattern, but rarely need a second try, so they just keep going. */
  function solvedGrid(side, rng) {
    const geo = geometry(side), empty = fromCells(geo, Array(side * side).fill(0));
    for (let attempt = 0; attempt < 6 || geo.boards.length > 1; attempt++) {
      const found = search(geo, empty.slice(), 1, side * side, rng);
      if (found) return found[0];
    }
    return patternGrid(side, rng);
  }

  function patternGrid(n, rng) {
    const { br, bc } = SIZES[n];
    const range = k => [...Array(k).keys()];
    // rows may move within their band and bands may swap; likewise columns
    const mix = (per, groups) => shuffled(range(groups), rng)
      .flatMap(g => shuffled(range(per), rng).map(i => g * per + i));
    const rows = mix(br, n / br), cols = mix(bc, n / bc);
    const syms = shuffled(range(n), rng);
    const out = [];
    for (const r of rows) for (const c of cols) {
      out.push(syms[(bc * (r % br) + Math.floor(r / br) + c) % n] + 1);
    }
    return out;
  }

  /* → { side, puzzle, solution } as rows of values, 0 = empty */
  function makePuzzle(side, difficulty, rng = Math.random) {
    const geo = geometry(side), rule = ruleFor(side, difficulty);
    const solution = solvedGrid(side, rng), cells = [...solution];
    const target = SIZES[side].clues[difficulty];
    let clues = geo.size;
    for (const i of shuffled(cells.keys(), rng)) {
      if (clues <= target) break;
      if (!geo.isCell[i]) continue;
      const v = cells[i];
      cells[i] = 0;
      let ok;
      if (rule === 'unique') {
        // still unique as long as nothing but v can go here
        const cand = fromCells(geo, cells);
        cand[i] &= ~(1 << (v - 1));
        const other = search(geo, cand, 1, 500);
        ok = !!other && other.length === 0;
      } else {
        // the plain rule is far quicker and usually enough
        ok = solvableBy(geo, cells, 'singles') || (rule === 'locked' && solvableBy(geo, cells, rule));
      }
      if (ok) clues--; else cells[i] = v;
    }
    const toRows = flat => Array.from({ length: side }, (_, r) => flat.slice(r * side, (r + 1) * side));
    return { side, puzzle: toRows(cells), solution: toRows(solution) };
  }

  /* ═══════════════════════════════════════════
     SYMBOL SETS
     Each draws every value 1…25, as text (`text`) or as the inside of a
     24×24 SVG (`svg`) where fonts can't be relied on.
  ═══════════════════════════════════════════ */
  function roman(v) {
    let s = '';
    for (const [k, t] of [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
      while (v >= k) { s += t; v -= k; }
    }
    return s;
  }

  // the ancient alphabetic numerals: 6 is stigma, and 11 is written 10-1
  const GREEK_ONES = ['', 'α', 'β', 'γ', 'δ', 'ε', 'ϛ', 'ζ', 'η', 'θ'];
  const greek = v => ['', 'ι', 'κ'][Math.floor(v / 10)] + GREEK_ONES[v % 10];

  // hieroglyphic numerals: a stroke for each one, a hobble (arch) for each ten
  function egyptian(v) {
    const tens = Math.floor(v / 10), ones = v % 10;
    const ink = (d, w) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round"/>`;
    let out = '';
    if (tens) {
      const w = ones ? 8.5 : tens > 1 ? 8.5 : 14, x0 = ones ? 1.5 : (24 - (tens > 1 ? 20 : w)) / 2;
      for (let t = 0; t < tens; t++) {
        // two tens stack beside strokes, or stand side by side alone
        const stacked = ones && tens > 1;
        const x = x0 + (stacked ? 0 : t * 11.5), h = stacked ? 8.5 : ones ? 15 : 17;
        const y = stacked ? 2 + t * 11.5 : (24 - h) / 2, r = w / 2;
        out += `M${x} ${y + h}V${y + r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h}`;
      }
      out = ink(out, 2.4);
    }
    if (ones) {
      const rows = { 1: [1], 2: [2], 3: [3], 4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [4, 3], 8: [4, 4], 9: [3, 3, 3] }[ones];
      const left = tens ? 12.6 : 2, right = tens ? 22.8 : 22;
      const most = Math.max(...rows), step = tens ? 3.2 : 5.4;
      const len = rows.length === 3 ? 4.4 : rows.length === 2 ? 7 : 15, gap = 3.6;
      let y = (24 - rows.length * len - (rows.length - 1) * gap) / 2, d = '';
      for (const k of rows) {
        const x = (left + right) / 2 - (most - 1) * step / 2 + (most - k) * step / 2;
        for (let i = 0; i < k; i++) d += `M${x + i * step} ${y}v${len}`;
        y += len + gap;
      }
      out += ink(d.replace(/\d+\.\d{3,}/g, m => (+m).toFixed(2)), tens ? 1.8 : 2.6);
    }
    return out;
  }

  // most distinct first, so small boards get the easiest ones to tell apart
  const SHAPES = [
    ['circle',          'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19z'],
    ['square',          'M3.5 3.5h17v17h-17z'],
    ['triangle',        'M12 2.5L22.5 21h-21z'],
    ['star',            'M12 1.5l3.1 7 7.6.8-5.7 5.1 1.6 7.5L12 18l-6.6 3.9L7 14.4 1.3 9.3l7.6-.8z'],
    ['heart',           'M12 21.5C5 16.5 1.5 12.5 1.5 8.3A5.5 5.5 0 0 1 12 5.8 5.5 5.5 0 0 1 22.5 8.3C22.5 12.5 19 16.5 12 21.5z'],
    ['cross',           'M8.5 2h7v6.5H22v7h-6.5V22h-7v-6.5H2v-7h6.5z'],
    ['moon',            'M15.5 2A10 10 0 1 0 21.5 17 8.5 8.5 0 0 1 15.5 2z'],
    ['ring',            'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 5.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z'],
    ['bolt',            'M14.5 1.5L4 13.5h6.5L8.5 22.5 20 9.5h-7z'],
    ['diamond',         'M12 1.5L20.5 12 12 22.5 3.5 12z'],
    ['arrow',           'M12 2l9.5 10H16v10H8V12H2.5z'],
    ['drop',            'M12 1.5C16 7.5 19 11 19 15a7 7 0 0 1-14 0C5 11 8 7.5 12 1.5z'],
    ['hourglass',       'M3.5 2.5h17L14 12l6.5 9.5h-17L10 12z'],
    ['saltire',         'M6.5 2L12 7.5 17.5 2 22 6.5 16.5 12 22 17.5 17.5 22 12 16.5 6.5 22 2 17.5 7.5 12 2 6.5z'],
    ['dome',            'M1.5 17.5a10.5 10.5 0 0 1 21 0z'],
    ['hexagon',         'M6.5 2.5h11L23 12l-5.5 9.5h-11L1 12z'],
    ['house',           'M12 1.5L22.5 11H20v11h-5.5v-7h-5v7H4V11H1.5z'],
    ['frame',           'M2.5 2.5h19v19h-19zM8 8v8h8V8z'],
    ['clover',          'M12 1.5a5 5 0 0 1 4.3 7.5A5 5 0 1 1 13.3 16l1.7 6H9l1.7-6a5 5 0 1 1-3-7A5 5 0 0 1 12 1.5z'],
    ['bars',            'M2.5 3h19v4.3h-19zM2.5 9.85h19v4.3h-19zM2.5 16.7h19V21h-19z'],
    ['chevron',         'M2 14.5L12 5l10 9.5V21l-10-9.5L2 21z'],
    ['flag',            'M4 1.5h3V3h14.5l-4 5 4 5H7v9.5H4z'],
    ['checker',         'M2.5 2.5H12V12H2.5zM12 12h9.5v9.5H12z'],
    ['hollow triangle', 'M12 1.5L23.3 21.5H.7zM12 10l-4.5 7.5h9z'],
    ['wedge',           'M12 12L20.5 6.5A10 10 0 1 0 20.5 17.5z'],
  ];

  const SYMBOLS = {
    digits:   { label: 'Numbers',            desc: '1, 2, 3 — the usual Arabic numerals', text: String },
    roman:    { label: 'Roman numerals',     desc: 'Ones, fives and tens',                 text: roman },
    greek:    { label: 'Greek numerals',     desc: 'The alphabet as numbers, with ϛ for 6', text: greek },
    egyptian: { label: 'Egyptian numerals',  desc: 'Hieroglyphs: strokes for ones, arches for tens', svg: egyptian },
    letters:  { label: 'Letters',            desc: 'A to I on a 9×9, up to Y on a 25×25',  text: v => String.fromCharCode(64 + v) },
    shapes:   { label: 'Shapes',             desc: 'No numbers at all',
                svg: v => `<path fill="currentColor" fill-rule="evenodd" d="${SHAPES[v - 1][1]}"/>`,
                name: v => SHAPES[v - 1][0] },
  };

  /* Rough width of a text symbol in ems, so long ones (XVIII) can be shrunk to
     fit without measuring the page. */
  function textWidth(s) {
    let w = 0;
    for (const ch of s) w += 'Iι'.includes(ch) ? 0.36 : '1'.includes(ch) ? 0.5 : ch === 'X' || ch === 'V' ? 0.72 : 0.64;
    return +w.toFixed(2);
  }

  return {
    SIZES, SYMBOLS, geometry, ruleFor, popcount,
    solvableBy: (side, cells, rule) => solvableBy(geometry(side), cells, rule),
    countSolutions, solvedGrid, patternGrid, makePuzzle, textWidth,
  };
});
