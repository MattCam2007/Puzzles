/* ============================================================
   Sudoku engine tests — run with:  node tests/sudoku-engine.test.js
   No dependencies. Drives js/sudoku-engine.js with a seeded RNG so
   results are repeatable.
   ============================================================ */
'use strict';

const path = require('path');
const E = require(path.join(__dirname, '..', 'js', 'sudoku-engine.js'));

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) passed++;
  else failures.push(name + (detail ? ' — ' + detail : ''));
}
function seededRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Checked straight from the rules of the game, not the engine's own geometry. */
function validBoard(n, br, bc, g) {
  const full = s => s.size === n && Math.min(...s) === 1 && Math.max(...s) === n;
  for (let i = 0; i < n; i++) {
    const row = new Set(), col = new Set(), box = new Set();
    const r0 = Math.floor(i / br) * br, c0 = (i % br) * bc;
    for (let k = 0; k < n; k++) {
      row.add(g[i][k]); col.add(g[k][i]);
      box.add(g[r0 + Math.floor(k / bc)][c0 + k % bc]);
    }
    if (!full(row) || !full(col) || !full(box)) return false;
  }
  return true;
}
function validGrid(side, g) {
  const { br, bc, n = side, boards = [[0, 0]] } = E.SIZES[side];
  return boards.every(([r, c]) =>
    validBoard(n, br, bc, g.slice(r, r + n).map(row => row.slice(c, c + n))));
}
const toRows = (n, flat) => Array.from({ length: n }, (_, r) => flat.slice(r * n, r * n + n));

for (const n of Object.keys(E.SIZES).map(Number)) {
  const { br, bc, clues, n: values = n, label } = E.SIZES[n];
  const total = E.geometry(n).size;
  check(`${n}: a box holds every value`, br * bc === values);
  if (!label) for (let seed = 1; seed <= 5; seed++) {
    check(`${n}: pattern grid ${seed}`, validGrid(n, toRows(n, E.patternGrid(n, seededRng(seed)))));
  }
  for (const d of ['easy', 'medium', 'hard', 'expert']) {
    for (let seed = 1; seed <= (n > 16 ? 2 : 6); seed++) {
      const id = `${n} ${d} #${seed}`;
      const p = E.makePuzzle(n, d, seededRng(seed)), flat = p.puzzle.flat();
      const given = flat.filter(Boolean).length;
      check(`${id}: solution is valid`, validGrid(n, p.solution));
      check(`${id}: givens match the solution`, flat.every((v, i) => !v || v === p.solution.flat()[i]));
      check(`${id}: clue count`, given >= clues[d] && given < total * 0.7, `${given}`);
      // plain search double-checks the clever eliminations, except on 25×25
      // expert, where it can't finish in any reasonable time without them
      const count = E.countSolutions(n, flat, n === 25 && d === 'expert' ? 'locked' : 'singles');
      check(`${id}: exactly one solution`, count === 1, `got ${count}`);
      const rule = E.ruleFor(n, d);
      if (rule !== 'unique') check(`${id}: yields to logic alone`, E.solvableBy(n, flat, rule));
      else check(`${id}: guesswork only on small boards`, n <= 9);
    }
  }
}
// Samurai: five 9×9s sharing four boxes
const sam = E.geometry(21);
check('samurai: 369 cells, each value 41 times', sam.size === 369 && sam.each === 41);
check('samurai: 90 lines and 41 boxes', sam.units.length === 131);
check('samurai: shared cells answer to both boards', sam.peers[7 * 21 + 7].length === 8 + 12 + 12
  && sam.peers[0].length === 20 && sam.peers[10 * 21 + 10].length === 20, String(sam.peers[7 * 21 + 7].length));
check('samurai: gaps stay empty', E.makePuzzle(21, 'easy', seededRng(9)).solution
  .every((row, r) => row.every((v, c) => (v === 0) === !sam.isCell[r * 21 + c])));

check('countSolutions sees more than one', E.countSolutions(9, Array(81).fill(0)) === 2);
check('countSolutions sees none', E.countSolutions(4, [1, 1, ...Array(14).fill(0)]) === 0);

for (const [id, set] of Object.entries(E.SYMBOLS)) {
  const all = Array.from({ length: 25 }, (_, i) => (set.text || set.svg)(i + 1));
  check(`${id}: 25 different symbols`, new Set(all).size === 25 && all.every(Boolean));
  check(`${id}: nothing undefined or NaN`, !/undefined|NaN/.test(all.join()));
}
const show = (id, vs) => vs.map(E.SYMBOLS[id].text).join(' ');
check('roman', show('roman', [4, 9, 14, 18, 25]) === 'IV IX XIV XVIII XXV', show('roman', [4, 9, 14, 18, 25]));
check('greek', show('greek', [1, 6, 10, 12, 25]) === 'α ϛ ι ιβ κε', show('greek', [1, 6, 10, 12, 25]));
check('letters', show('letters', [1, 9, 25]) === 'A I Y');
for (let v = 1; v <= 25; v++) {
  // strokes are vertical "v" moves, arches each have one arc
  const s = E.SYMBOLS.egyptian.svg(v);
  check(`egyptian ${v} adds up`, (s.match(/A/g) || []).length * 10 + (s.match(/ [\d.]+v/g) || []).length === v);
}

console.log(`${passed} passed, ${failures.length} failed`);
failures.forEach(f => console.log('  ✘ ' + f));
if (failures.length) process.exitCode = 1;
