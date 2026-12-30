/* ============================================================
   Mahjong engine tests — run with:  node tests/mahjong-engine.test.js
   No dependencies. Everything random is driven by a seeded RNG.
   ============================================================ */
'use strict';

const path = require('path');
const E = require(path.join(__dirname, '..', 'js', 'mahjong-engine.js'));
const T = require(path.join(__dirname, '..', 'js', 'mahjong-tiles.js'));

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) passed++;
  else failures.push(name + (detail !== undefined ? ' — ' + detail : ''));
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
const none = n => new Array(n).fill(false);
const cells = ([x, y]) => [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
const evenKinds = codes => {
  const c = {};
  codes.forEach(k => { c[E.kindOf(k)] = (c[E.kindOf(k)] || 0) + 1; });
  return Object.values(c).every(n => n % 2 === 0);
};

/* Finds an actual clear by repeated random play, knowing nothing of how the
   deal was made. */
function solvable(slots, codes, gone) {
  const hint = E.findHint(E.graph(slots), codes, gone, false, { rng: seededRng(99), tries: 20000 });
  return !!hint && hint.sure;
}

/* ── piles ── */
console.log('1. piles');
function checkPile(label, slots) {
  const filled = new Set();
  let overlap = false, floating = 0;
  for (const s of slots) for (const c of cells(s)) {
    const k = `${c},${s[2]}`;
    if (filled.has(k)) overlap = true;
    filled.add(k);
  }
  for (const s of slots) if (s[2] && !cells(s).every(c => filled.has(`${c},${s[2] - 1}`))) floating++;
  check(`${label}: even tile count`, slots.length % 2 === 0, slots.length);
  check(`${label}: no overlapping tiles`, !overlap);
  check(`${label}: every tile is supported`, floating === 0, floating + ' floating');
}
for (const id of Object.keys(E.LAYOUTS)) {
  if (!E.LAYOUTS[id].random) checkPile(id, E.slotsFor(id));
}
for (let s = 1; s <= 60; s++) checkPile('random #' + s, E.slotsFor('random', seededRng(s)));
check('turtle has 144 tiles', E.slotsFor('turtle').length === 144, E.slotsFor('turtle').length);

/* ── free rule ── */
console.log('2. free tiles');
{
  const row = [[0, 0, 0], [2, 0, 0], [4, 0, 0], [2, 0, 1]];
  const g = E.graph(row);
  check('ends free, middle blocked', E.freeTiles(g, none(4), false).join() === '0,2,3');
  check('relaxed still blocks covered tiles', E.freeTiles(g, none(4), true).join() === '0,2,3');
  const lifted = [false, false, false, true];
  check('uncovered middle blocked by its sides', !E.isFree(g, lifted, 1, false));
  check('uncovered middle free when relaxed', E.isFree(g, lifted, 1, true));
  check('one open side is enough', E.isFree(g, [true, false, false, true], 1, false));
  const half = E.graph([[2, 1, 0], [0, 0, 0], [4, 2, 0]]);
  check('half-offset neighbours block', !E.isFree(half, none(3), 0, false));
}

/* ── dealing ── */
console.log('3. dealing');
for (const id of Object.keys(E.LAYOUTS)) {
  const rng = seededRng(id.length * 77);
  for (let t = 0; t < 12; t++) {
    const slots = E.slotsFor(id, rng);
    const g = E.graph(slots);
    const order = E.removalOrder(g, slots, none(slots.length), rng);
    check(`${id}: a clearing order exists`, !!order || E.LAYOUTS[id].random);
    if (!order) continue;
    const gone = none(slots.length);
    let legal = true;
    for (const [a, b] of order) {
      legal = legal && a !== b && E.isFree(g, gone, a, false) && E.isFree(g, gone, b, false);
      gone[a] = gone[b] = true;
    }
    check(`${id}: the order is legal and complete`, legal && gone.every(Boolean));
  }
  for (const level of Object.keys(E.LEVELS)) {
    const d = E.deal(id, level, { rng });
    check(`${id}/${level}: codes valid and paired`, d.codes.length === d.slots.length && evenKinds(d.codes)
      && d.codes.every(c => c >= 0 && c < E.KINDS * 4));
  }
  check(`${id}: lucky deal is paired`, evenKinds(E.deal(id, 'medium', { rng, lucky: true }).codes));
}
for (let s = 0; s < 15; s++) {
  for (const id of ['littlepyramid', 'gem', 'lightning']) {
    const d = E.deal(id, 'expert', { rng: seededRng(900 + s) });
    check(`${id} expert #${s}: independently solved`, solvable(d.slots, d.codes, none(d.slots.length)));
  }
}

console.log('4. difficulty');
{
  const avg = {};
  for (const level of Object.keys(E.LEVELS)) {
    const rng = seededRng(5);
    let sum = 0;
    for (let i = 0; i < 25; i++) {
      const d = E.deal('pyramid', level, { rng });
      sum += E.hardness(E.graph(d.slots), d.codes, rng, 20);
    }
    avg[level] = sum / 25;
  }
  console.log('  tiles left by careless play:', Object.entries(avg).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '));
  check('levels get steadily harder', avg.easy < avg.medium && avg.medium < avg.hard && avg.hard < avg.expert, JSON.stringify(avg));
}

/* ── shuffles ── */
console.log('5. shuffles');
for (const id of ['pyramid', 'turtle', 'pillars', 'random', 'towers', 'gem']) {
  for (let s = 0; s < 8; s++) {
    const rng = seededRng(s * 31 + 3);
    const base = E.deal(id, 'hard', { rng });
    let { slots, codes } = base;
    let gone = none(slots.length), rounds = 0, ok = true;
    // careless play with a shuffle at every dead end must always finish
    while (!gone.every(Boolean) && rounds++ < 200) {
      const pairs = E.availablePairs(E.graph(slots), codes, gone, false);
      if (pairs.length) { for (const i of pairs[Math.floor(rng() * pairs.length)]) gone[i] = true; continue; }
      const left = gone.filter(x => !x).length;
      const r = E.reshuffle(slots, codes, gone, base.slots, { rng });
      ok = ok && r.gone.filter(x => !x).length === left && evenKinds(r.codes.filter((_, i) => !r.gone[i]))
        && E.availablePairs(E.graph(r.slots.map((p, i) => (r.gone[i] ? [-99, -99, 0] : p))), r.codes, r.gone, false).length > 0;
      const spots = r.slots.filter((_, i) => !r.gone[i]).map(String);
      ok = ok && new Set(spots).size === spots.length;
      ({ slots, codes, gone } = r);
    }
    check(`${id} #${s}: shuffles always lead to a clear`, ok && gone.every(Boolean), `rounds=${rounds}`);
  }
}
{
  // two tiles stacked on each other can never be cleared in place
  const base = E.slotsFor('gem'), gone = none(base.length).map(() => true);
  const top = base.findIndex(s => s[2] === 2);
  const below = base.findIndex(s => s[2] === 1 && Math.abs(s[0] - base[top][0]) < 2 && Math.abs(s[1] - base[top][1]) < 2);
  gone[top] = gone[below] = false;
  const codes = new Array(base.length).fill(4);
  const r = E.reshuffle(base, codes, gone, base, { rng: seededRng(1) });
  check('a stacked last pair is moved apart', E.availablePairs(E.graph(r.slots), r.codes, r.gone, false).length === 1);
  // tray tiles go back on the board
  const d = E.deal('gem', 'medium', { rng: seededRng(4) });
  const g2 = none(d.slots.length); g2[0] = g2[5] = true;
  const h = E.reshuffle(d.slots, d.codes, g2, d.slots, { rng: seededRng(2), held: [0, 5] });
  check('held tiles return', h.gone.every(x => !x) && evenKinds(h.codes) && solvable(h.slots, h.codes, h.gone));
}

/* ── hints ── */
console.log('6. hints');
{
  const d = E.deal('pyramid', 'easy', { rng: seededRng(8) });
  const g = E.graph(d.slots), gone = none(d.slots.length);
  const h = E.findHint(g, d.codes, gone, false, { rng: seededRng(1) });
  check('hint is a legal pair', E.kindOf(d.codes[h.pair[0]]) === E.kindOf(d.codes[h.pair[1]]) && h.pair.every(i => E.isFree(g, gone, i, false)));
  check('no pairs, no hint', E.findHint(E.graph([[0, 0, 0], [2, 0, 0]]), [0, 4], none(2), false) === null);
  // following tray hints clears an easy pile without filling the tray
  const e = E.deal('littlepyramid', 'easy', { rng: seededRng(3) });
  const eg = E.graph(e.slots), eGone = none(e.slots.length);
  let tray = [], most = 0;
  for (let n = 0; n < 200 && !eGone.every(Boolean); n++) {
    const i = E.trayHint(eg, e.codes, eGone, tray, false)[0];
    eGone[i] = true;
    const twin = tray.find(t => E.kindOf(e.codes[t]) === E.kindOf(e.codes[i]));
    tray = twin === undefined ? [...tray, i] : tray.filter(t => t !== twin);
    most = Math.max(most, tray.length);
  }
  check('tray hints clear an easy pile', eGone.every(Boolean) && !tray.length && most < E.TRAY_SIZE, `most=${most}`);
}

/* ── geometry ── */
{
  const slots = E.slotsFor('turtle'), u = E.boardUnits(slots);
  check('tiles stay inside the board box', slots.every(s => {
    const p = E.tilePos(s, u.d);
    return p.left >= 0 && p.top >= 0 && p.left + E.TILE.w + E.TILE.depth <= u.w + 1e-9 && p.top + E.TILE.h + E.TILE.depth <= u.h + 1e-9;
  }));
  check('unit fits both axes', E.computeUnit(300, 1000, { w: 30, h: 20 }) === 10 && E.computeUnit(1000, 100, { w: 30, h: 20 }) === 5);
}

/* ── tile sets ── */
console.log('7. tile sets');
for (const id of Object.keys(T.SETS)) {
  const faces = Array.from({ length: E.KINDS }, (_, k) => T.face(id, k * 4, true));
  const names = Array.from({ length: E.KINDS }, (_, k) => T.faceName(id, k * 4));
  check(`${id}: 36 different faces`, new Set(faces).size === E.KINDS && !faces.some(f => /undefined|NaN/.test(f)));
  check(`${id}: 36 different names`, new Set(names).size === E.KINDS && names.every(Boolean));
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { failures.slice(0, 40).forEach(f => console.log('  ✘ ' + f)); process.exitCode = 1; }
