/* ═══════════════════════════════════════════
   Logic Grid — UI layer
   Rendering, interaction, settings and persistence. Puzzle
   generation/solving lives in js/logic-engine.js (LogicEngine),
   which must be loaded first. Two interchangeable board layouts
   share one layout-independent store of pairwise marks.
═══════════════════════════════════════════ */

/* ── SETTINGS STATE (persisted) ── */
const DEFAULTS = {
  difficulty:              'easy',
  boardLayout:             'entity',   // wide screens: 'focus' | 'entity' | 'triangular'
  phoneLayout:             'focus',    // phones: same choices, remembered separately
  packId:                  null,       // null = random pools, or 'theme:pack-name'
  autoElim:                true,
  carry:                   true,       // share facts between matched values (needs autoElim)
  firstTap:                'yes',      // 'yes' | 'no' — which mark the first tap places
  highlightContradictions: true,
  showClueFilter:          true,
  requireNoWrong:          false,
};
let cfg = Object.assign({}, DEFAULTS, loadJSON('logic-cfg', {}));
function saveCfg() { saveJSON('logic-cfg', cfg); }

const ANCHOR = LogicEngine.ANCHOR;

/* ── GAME STATE ── */
let PUZZLE = null;       // { entities, attrCats, allCats, sol, solIndex, clues }
let marks = {};          // pairKey -> 1(yes) | 2(no) | 3(auto no) | 4(auto yes)  (blank = absent)
let badSet = new Set();  // pairKeys currently flagged as contradictions
let hintsUsed = 0;
let seconds = 0, timerInterval = null;
let solved = false;
let conflictKeys = [];   // player ✗ marks that a chain of ✓ contradicts
let undoStack = [];      // earlier player marks (in memory only)
/* What the focus layout shows. Indices are into PUZZLE.allCats:
   { kind:'pair', i, j }  one grid, categories i (rows) × j (columns), i < j
   { kind:'item', c, v }  one value against every other category */
let view = { kind: 'pair', i: 0, j: 1 };
let hereOnly = false;    // focus layout: list only clues about the current view
let activeFilter = null, highlightedClue = null, filterVisible = false;

/* ═══════════════════════════════════════════
   PAIRWISE MARK STORE (layout-independent)
   pairKey joins with control characters — U+0000 between category and
   value, U+0001 between the two halves (invisible in most editors!) —
   so keys are collision-free and parseable by parsePairKey below.
═══════════════════════════════════════════ */
const KEY_US = '\u0000', KEY_RS = '\u0001';   // written as escapes: invisible control chars in source are a trap
function pairKey(cA, vA, cB, vB) {
  const a = cA + KEY_US + vA, b = cB + KEY_US + vB;
  return a < b ? a + KEY_RS + b : b + KEY_RS + a;
}
function parsePairKey(k) {
  const [a, b] = k.split(KEY_RS);
  const [cA, vA] = a.split(KEY_US);
  const [cB, vB] = b.split(KEY_US);
  return { cA, vA, cB, vB };
}
function getMark(cA, vA, cB, vB) { return marks[pairKey(cA, vA, cB, vB)] || 0; }
function setMark(cA, vA, cB, vB, s) {
  const k = pairKey(cA, vA, cB, vB);
  if (s === 0) delete marks[k]; else marks[k] = s;
}
function isYes(m) { return m === 1 || m === 4; }
function catIndex(name) { return PUZZLE.allCats.findIndex(c => c.name === name); }

function low(s) { return s.toLowerCase(); }

/* ═══════════════════════════════════════════
   GENERATION (engine call + story dressing)
═══════════════════════════════════════════ */
/* Pick a premise framing and one distinct aside per entity, so the story
   reads differently each game. Baked into the puzzle and persisted, so it
   stays stable across re-renders and reloads. */
function buildStory(pack, entities) {
  const theme = LOGIC_THEMES[pack.theme] || {};
  const premises = (pack.premises && pack.premises.length) ? pack.premises : [pack.premise];
  const raw = premises[Math.floor(Math.random() * premises.length)];
  // fill {cast}/{count} with the entities actually playing this puzzle
  const premise = LogicEngine.fillStoryTokens(raw, entities);
  const bank = shuffle((theme.asides || []).slice());
  const asides = {};
  entities.forEach((name, i) => { if (bank.length) asides[name] = bank[i % bank.length]; });
  return { premise, asides };
}

function generatePuzzle(diffKey) {
  const pack = (cfg.packId && LOGIC_PACKS[cfg.packId]) ? LOGIC_PACKS[cfg.packId] : null;
  const p = LogicEngine.generatePuzzle(diffKey, pack);
  if (p && pack) {
    p.packId = cfg.packId;
    p.story = buildStory(pack, p.entities);
  }
  return p;
}

/* ═══════════════════════════════════════════
   INTERACTION — cell cycling + auto-elimination
   Auto marks (states 3 and 4) are DERIVED: after any change they are wiped
   and recomputed from the player's own marks, so removing or moving a mark
   retracts everything it caused.
═══════════════════════════════════════════ */
function recomputeAutoMarks() {
  for (const k of Object.keys(marks)) if (marks[k] > 2) delete marks[k];
  conflictKeys = [];
  if (!cfg.autoElim) return;
  const cats = PUZZLE.allCats;
  const user = Object.keys(marks).map(k => {
    const { cA, vA, cB, vB } = parsePairKey(k);
    const i = catIndex(cA), j = catIndex(cB);
    return { i, a: cats[i].values.indexOf(vA), j, b: cats[j].values.indexOf(vB), s: marks[k] };
  });
  const keyOf = m => pairKey(cats[m.i].name, cats[m.i].values[m.a], cats[m.j].name, cats[m.j].values[m.b]);
  const out = LogicEngine.deriveMarks(cats, user, { carry: cfg.carry });
  out.derived.forEach(m => { marks[keyOf(m)] = m.s === 1 ? 4 : 3; });
  conflictKeys = out.conflicts.map(keyOf);
}

/* Everything that must happen after the player's marks change. */
function marksChanged() {
  recomputeAutoMarks();
  if (cfg.highlightContradictions) scanContradictions(false); else badSet = new Set();
  renderGrid();
  if (hereOnly || activeFilter) renderClues();   // filters read the marks
  saveGameState();
  checkWin();
}

function cycleCell(cA, vA, cB, vB) {
  if (solved) return;
  const cur = getMark(cA, vA, cB, vB);
  // blank → ✓ → ✗ → blank (or ✗ first, by setting); tapping an auto mark
  // makes it the player's own
  const cycle = cfg.firstTap === 'no' ? { 0: 2, 2: 1, 1: 0 } : { 0: 1, 1: 2, 2: 0 };
  pushUndo();
  setMark(cA, vA, cB, vB, cur === 3 ? 2 : cur === 4 ? 1 : cycle[cur]);
  marksChanged();
}

function pushUndo() {
  const own = {};
  for (const k of Object.keys(marks)) if (marks[k] <= 2) own[k] = marks[k];
  undoStack.push(own);
  if (undoStack.length > 200) undoStack.shift();
  syncUndo();
}
function undo() {
  if (solved || !undoStack.length) return;
  marks = undoStack.pop();
  syncUndo();
  marksChanged();
}
function clearUndo() { undoStack = []; syncUndo(); }
function syncUndo() { $('#undoBtn').disabled = !undoStack.length; }

/* ═══════════════════════════════════════════
   CONTRADICTIONS / CHECK / HINT
═══════════════════════════════════════════ */
function scanContradictions(report) {
  badSet = new Set();
  const issues = [];
  const cats = PUZZLE.allCats;
  conflictKeys.forEach(k => {
    const { vA, vB } = parsePairKey(k);
    badSet.add(k);
    issues.push(`${vA} and ${vB} are crossed out but linked by your ✓ marks`);
  });
  for (let i = 0; i < cats.length; i++) for (let j = i + 1; j < cats.length; j++) {
    const A = cats[i], B = cats[j];
    // each A-value may point to at most one B-value
    A.values.forEach(a => {
      const yes = B.values.filter(b => isYes(getMark(A.name, a, B.name, b)));
      if (yes.length > 1) {
        yes.forEach(b => badSet.add(pairKey(A.name, a, B.name, b)));
        issues.push(`${a} is matched to two ${low(B.name)} values`);
      } else if (!yes.length && B.values.every(b => getMark(A.name, a, B.name, b))) {
        B.values.forEach(b => badSet.add(pairKey(A.name, a, B.name, b)));
        issues.push(`${a} has no ${low(B.name)} left`);
      }
    });
    B.values.forEach(b => {
      const yes = A.values.filter(a => isYes(getMark(A.name, a, B.name, b)));
      if (yes.length > 1) {
        yes.forEach(a => badSet.add(pairKey(A.name, a, B.name, b)));
        issues.push(`${b} is matched to two ${low(A.name)} values`);
      } else if (!yes.length && A.values.every(a => getMark(A.name, a, B.name, b))) {
        A.values.forEach(a => badSet.add(pairKey(A.name, a, B.name, b)));
        issues.push(`${b} has no ${low(A.name)} left`);
      }
    });
  }
  if (report) {
    renderGrid();
    if (issues.length) showStatus('⚠️ ' + [...new Set(issues)].slice(0, 4).join(' · '), 'err');
    else showStatus('No contradictions — your logic holds.', 'ok');
  }
  return issues.length;
}

function checkProgress() {
  let correct = 0, wrong = 0;
  const needed = PUZZLE.entities.length * PUZZLE.attrCats.length;
  PUZZLE.entities.forEach((name, i) => {
    PUZZLE.attrCats.forEach(cat => {
      const cv = PUZZLE.sol[cat.name][i];
      if (isYes(getMark(ANCHOR, name, cat.name, cv))) correct++;
      cat.values.forEach(v => {
        if (v !== cv && isYes(getMark(ANCHOR, name, cat.name, v))) wrong++;
      });
    });
  });
  showStatus(`${correct} of ${needed} correct${wrong > 0 ? ` · ${wrong} wrong ✓ to fix` : ''}.`,
    wrong > 0 ? 'err' : 'info');
}

function giveHint() {
  if (solved) return;
  const open = [];
  PUZZLE.entities.forEach((name, i) => {
    PUZZLE.attrCats.forEach(cat => {
      const cv = PUZZLE.sol[cat.name][i];
      if (!isYes(getMark(ANCHOR, name, cat.name, cv))) open.push({ name, cat: cat.name, val: cv });
    });
  });
  if (!open.length) { showStatus('Already fully solved!', 'ok'); return; }
  const h = open[Math.floor(Math.random() * open.length)];
  pushUndo();
  setMark(ANCHOR, h.name, h.cat, h.val, 1);
  hintsUsed++;
  $('#hintCount').textContent = hintsUsed;
  view = { kind: 'pair', i: 0, j: catIndex(h.cat) };   // show where the hint landed
  showStatus(`Hint: ${h.name}'s ${low(h.cat)} is ${h.val}.`, 'info');
  marksChanged();
}

function resetGrid() {
  const wasSolved = solved;
  if (wasSolved) clearUndo(); else pushUndo();   // a mis-tapped Reset is undoable
  marks = {}; badSet = new Set(); conflictKeys = []; solved = false;
  $('#statusLine').className = 'status-line';
  if (wasSolved) {   // resetting a finished board restarts the clock
    clearInterval(timerInterval);
    timerInterval = setInterval(tickTimer, 1000);
  }
  renderGrid();
  if (hereOnly || activeFilter) renderClues();
  saveGameState();
}

/* ═══════════════════════════════════════════
   WIN
═══════════════════════════════════════════ */
function checkWin() {
  for (let i = 0; i < PUZZLE.entities.length; i++) {
    const name = PUZZLE.entities[i];
    for (const cat of PUZZLE.attrCats) {
      if (!isYes(getMark(ANCHOR, name, cat.name, PUZZLE.sol[cat.name][i]))) return;
    }
  }
  if (cfg.requireNoWrong) {
    for (let i = 0; i < PUZZLE.entities.length; i++) {
      const name = PUZZLE.entities[i];
      for (const cat of PUZZLE.attrCats) {
        const cv = PUZZLE.sol[cat.name][i];
        for (const v of cat.values) {
          if (v !== cv && isYes(getMark(ANCHOR, name, cat.name, v))) return;
        }
      }
    }
  }
  endGame();
}

/* Fill and show the win overlay from current state. Shared by endGame
   and by restoring an already-solved game (which previously reopened
   the overlay with an empty message). */
function showWinOverlay(bestMsg) {
  const verdict = culpritVerdict();
  $('#overlayTitle').textContent = verdict ? '🔍 Case Closed!' : '🎉 Solved!';
  $('#overlayMsg').textContent =
    (verdict ? verdict + ' ' : '') +
    `${cap(cfg.difficulty)} solved in ${formatTime(seconds)} with ` +
    `${hintsUsed} hint${hintsUsed === 1 ? '' : 's'}.${bestMsg ? ' ' + bestMsg : ''}`;
  $('#overlay').classList.add('show');
}

function endGame() {
  if (solved) return;
  solved = true;
  clearInterval(timerInterval);
  const best = loadJSON('logic-best', {});
  const prev = best[cfg.difficulty];
  let bestMsg;
  if (prev == null || seconds < prev) { best[cfg.difficulty] = seconds; saveJSON('logic-best', best); bestMsg = 'New best time!'; }
  else { bestMsg = `Best: ${formatTime(prev)}`; }
  $('#bestTime').textContent = formatTime(best[cfg.difficulty]);
  showWinOverlay(bestMsg);
  saveGameState();
}

/* Resolve the pack's culprit tell against the solution and render the verdict. */
function culpritVerdict() {
  if (!PUZZLE || !PUZZLE.packId) return '';
  const pack = LOGIC_PACKS[PUZZLE.packId];
  if (!pack || !pack.culprit || !pack.verdict) return '';
  const { category, value } = pack.culprit;
  const col = PUZZLE.sol[category];
  if (!col) return '';                    // tell's category sliced out at this difficulty
  const idx = col.indexOf(value);
  if (idx < 0) return '';
  return pack.verdict.replace('{name}', PUZZLE.entities[idx]);
}
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* ═══════════════════════════════════════════
   RENDERING
═══════════════════════════════════════════ */
function cellClass(state, key) {
  let cls = 'cell';
  if (state === 1) cls += ' cell-yes';
  else if (state === 2) cls += ' cell-no';
  else if (state === 3) cls += ' cell-auto';
  else if (state === 4) cls += ' cell-yes cell-auto-yes';
  if (badSet.has(key)) cls += ' bad';
  return cls;
}
function cellGlyph(state) {
  return isYes(state) ? '✓' : state === 2 ? '✗' : state === 3 ? '·' : '';
}
function cellTd(cA, vA, cB, vB, label) {
  const s = getMark(cA, vA, cB, vB);
  const key = pairKey(cA, vA, cB, vB);
  const target = clueTarget && clueTarget.key === key ? ' clue-target' : '';
  const text = label ? `<span class="cell-label">${esc(label)}</span><span class="cell-mark">${cellGlyph(s)}</span>`
                     : cellGlyph(s);
  return `<td class="${cellClass(s, key)}${target}" data-ca="${esc(cA)}" data-va="${esc(vA)}" ` +
         `data-cb="${esc(cB)}" data-vb="${esc(vB)}">${text}</td>`;
}
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderEntityGrid() {
  const cats = PUZZLE.attrCats;
  let h = '<table class="logic-grid"><thead><tr><th class="corner"></th>';
  cats.forEach(cat => { h += `<th class="cat-header" colspan="${cat.values.length}">${esc(cat.name)}</th>`; });
  h += '</tr><tr><th class="corner"></th>';
  cats.forEach(cat => cat.values.forEach(v => { h += `<th class="val-header${hot(cat.name, v)}"><span>${esc(v)}</span></th>`; }));
  h += '</tr></thead><tbody>';
  PUZZLE.entities.forEach(name => {
    h += `<tr><th class="row-header${hot(ANCHOR, name)}">${esc(name)}</th>`;
    cats.forEach(cat => cat.values.forEach(v => { h += cellTd(ANCHOR, name, cat.name, v); }));
    h += '</tr>';
  });
  h += '</tbody></table>';
  return h;
}

function renderTriangularGrid() {
  const all = PUZZLE.allCats;            // [anchor, ...attrCats]
  const C = all.length - 1;
  const colCats = all.slice(0, C);       // indices 0..C-1
  const rowCats = all.slice(1);          // indices 1..C  (allCats index = ri+1)

  let h = '<table class="logic-grid triangular"><thead><tr><th class="spacer"></th><th class="spacer"></th>';
  colCats.forEach(cat => { h += `<th class="cat-header" colspan="${cat.values.length}">${esc(cat.name)}</th>`; });
  h += '</tr><tr><th class="spacer"></th><th class="spacer"></th>';
  colCats.forEach(cat => cat.values.forEach(v => { h += `<th class="val-header${hot(cat.name, v)}"><span>${esc(v)}</span></th>`; }));
  h += '</tr></thead><tbody>';

  rowCats.forEach((rowCat, ridx) => {
    const r = ridx + 1; // allCats index of this row category
    rowCat.values.forEach((rv, k) => {
      h += '<tr>';
      if (k === 0) h += `<th class="cat-header rowcat-label" rowspan="${rowCat.values.length}">${esc(rowCat.name)}</th>`;
      h += `<th class="row-header${hot(rowCat.name, rv)}">${esc(rv)}</th>`;
      colCats.forEach((colCat, c) => {
        if (c < r) colCat.values.forEach(cv => { h += cellTd(rowCat.name, rv, colCat.name, cv); });
        else h += `<td class="spacer" colspan="${colCat.values.length}"></td>`;
      });
      h += '</tr>';
    });
  });
  h += '</tbody></table>';
  return h;
}

/* ── focus layout ──
   A clue only ever talks about one pair of categories, so on a phone the
   board shows just that one grid, big enough to read and tap. The map
   (renderMap) is the whole puzzle in miniature and moves between grids. */

/* The clue the player has selected, resolved to what it points at:
   its grid (i, j), the values it names, and — unless it is an ordering
   clue — the single cell it is about. */
let clueTarget = null;
function resolveClueTarget() {
  const c = highlightedClue === null ? null : PUZZLE.clues[highlightedClue];
  if (!c) { clueTarget = null; return; }
  const refs = clueItems(c);
  const i = catIndex(refs[0][0]);
  const j = catIndex(c.type === 'comparative' ? c.ordCat : refs[1][0]);
  clueTarget = {
    i: Math.min(i, j), j: Math.max(i, j),
    items: new Set(refs.map(([cat, v]) => cat + KEY_US + v)),
    key: c.type === 'comparative' ? null : pairKey(...refs[0], ...refs[1]),
  };
}
function hot(cat, v) {
  return clueTarget && clueTarget.items.has(cat + KEY_US + v) ? ' hot' : '';
}

/* Values already matched to this one, in category order. */
function matchesOf(cat, v, skipCat) {
  const out = [];
  PUZZLE.allCats.forEach(o => {
    if (o.name === cat || o.name === skipCat) return;
    const m = o.values.find(x => isYes(getMark(cat, v, o.name, x)));
    if (m) out.push(m);
  });
  return out;
}

function itemHeader(cls, cat, v, otherCat) {
  const known = matchesOf(cat.name, v, otherCat.name);
  return `<th class="${cls}${hot(cat.name, v)}"><button class="item-btn" data-c="${catIndex(cat.name)}" ` +
    `data-v="${cat.values.indexOf(v)}" aria-label="${esc(v)}: show in every category">` +
    `<span class="item-name">${esc(v)}</span>` +
    (known.length ? `<span class="item-known">${esc(known.join(' · '))}</span>` : '') +
    `</button></th>`;
}

function renderFocusGrid() {
  const cats = PUZZLE.allCats, N = PUZZLE.entities.length;
  // the widest single word sets the type size, so labels never clip
  // (m and w are about half as wide again as other letters)
  const longest = words => Math.max(...words.join(' ').split(/\s+/)
    .map(w => w.length + (w.match(/[mw]/gi) || []).length * 0.5));
  if (view.kind === 'item') {
    const cat = cats[view.c], v = cat.values[view.v];
    const others = cats.filter(c => c !== cat);
    const len = longest(others.flatMap(c => c.values));
    const rlen = longest(others.map(c => c.name));
    let h = `<table class="logic-grid focus-grid item-view" style="--n:${N};--rows:${others.length};--len:${len};--rlen:${rlen}"><thead><tr>` +
      `<th class="corner"><button class="focus-back" id="focusBack">‹ Grid</button></th>` +
      `<th class="item-title" colspan="${N}"><b>${esc(v)}</b> <span>${esc(cat.name)}</span></th></tr></thead><tbody>`;
    others.forEach(o => {
      h += `<tr><th class="row-header"><button class="item-btn" data-pair="${catIndex(o.name)}" ` +
        `aria-label="Open ${esc(cat.name)} by ${esc(o.name)}"><span class="item-name">${esc(o.name)}</span></button></th>`;
      o.values.forEach(x => { h += cellTd(cat.name, v, o.name, x, x); });
      h += '</tr>';
    });
    return h + '</tbody></table>';
  }
  const A = cats[view.i], B = cats[view.j];
  let h = `<table class="logic-grid focus-grid" style="--n:${N};--rows:${N};--len:${longest(B.values)};--rlen:${longest(A.values)}"><thead><tr>` +
    `<th class="corner"><span class="corner-col">${esc(B.name)} ▸</span><span class="corner-row">${esc(A.name)} ▾</span></th>`;
  B.values.forEach(b => { h += itemHeader('col-header', B, b, A); });
  h += '</tr></thead><tbody>';
  A.values.forEach(a => {
    h += `<tr>${itemHeader('row-header', A, a, B)}`;
    B.values.forEach(b => { h += cellTd(A.name, a, B.name, b); });
    h += '</tr>';
  });
  return h + '</tbody></table>';
}

/* The whole puzzle in miniature: a staircase of grids with the category
   names on its diagonal — each name labels the row to its right and the
   column above it. */
function renderMap() {
  const cats = PUZZLE.allCats, C = cats.length, N = PUZZLE.entities.length;
  const onView = (i, j) => view.kind === 'pair' ? view.i === i && view.j === j : view.c === i || view.c === j;
  let h = '';
  for (let i = 0; i < C; i++) for (let j = i; j < C; j++) {
    const place = `style="grid-area:${i + 1}/${j + 1}"`;
    if (i === j) {
      const on = view.kind === 'pair' ? view.i === i || view.j === i : view.c === i;
      h += `<span class="map-label${on ? ' on' : ''}" ${place} title="${esc(cats[i].name)}">${esc(cats[i].name.slice(0, 3))}</span>`;
      continue;
    }
    let dots = '', done = 0, bad = false;
    cats[i].values.forEach((a, y) => cats[j].values.forEach((b, x) => {
      const m = getMark(cats[i].name, a, cats[j].name, b);
      if (isYes(m)) done++;
      if (badSet.has(pairKey(cats[i].name, a, cats[j].name, b))) bad = true;
      if (m) dots += `<rect class="${isYes(m) ? 'y' : 'n'}" x="${x + 0.1}" y="${y + 0.1}" width=".8" height=".8"/>`;
    }));
    const cls = (onView(i, j) ? ' on' : '') + (bad ? ' bad' : '') + (done === N ? ' done' : '') +
      (clueTarget && clueTarget.i === i && clueTarget.j === j ? ' clue' : '');
    h += `<button class="map-block${cls}" ${place} data-i="${i}" data-j="${j}" ` +
      `aria-label="${esc(cats[i].name)} by ${esc(cats[j].name)}, ${done} of ${N} matched">` +
      `<svg viewBox="0 0 ${N} ${N}" aria-hidden="true">${dots}</svg></button>`;
  }
  const map = $('#focusMap');
  map.style.setProperty('--c', C);
  map.innerHTML = h;
}

function setView(v) {
  view = v;
  renderGrid();
  if (hereOnly) { renderClues(); $('#cluesList').scrollTop = 0; }
  saveGameState();
}

/* ── which layout, and where its controls live ── */
const phoneMedia = window.matchMedia('(max-width: 700px), (max-height: 500px)');
function layoutKey() { return phoneMedia.matches ? 'phoneLayout' : 'boardLayout'; }
function currentLayout() { return cfg[layoutKey()]; }

/* Focus is a fixed, non-scrolling screen: the page chrome folds into one
   row and the tool buttons sit under the map, near the thumb. */
function applyLayout() {
  const focus = currentLayout() === 'focus';
  const root = document.documentElement;
  if (root.classList.contains('focus-ui') !== focus) {
    root.classList.toggle('focus-ui', focus);
    const start = $('#gameControls'), tools = $('#toolButtons');
    if (focus) { $('.header').prepend(start); $('#focusRail').append(tools); window.scrollTo(0, 0); }
    else { $('.board-top-bar').append(start, tools); $('#storyPanel').classList.remove('open'); }
    if (focus) activeFilter = null; else hereOnly = false;
    syncFilterControls();
    if (PUZZLE) renderClues();
  }
}

function renderGrid() {
  const layout = currentLayout();
  if (layout === 'focus') {
    // rows of the taller of the two views, so switching never moves the clues
    document.documentElement.style.setProperty('--rowmax',
      Math.max(PUZZLE.entities.length, PUZZLE.attrCats.length));
    $('#board').innerHTML = renderFocusGrid();
    renderMap();
    return;
  }
  const wrap = $('#boardWrap');
  const scrollLeft = wrap.scrollLeft;   // survive the innerHTML swap
  $('#board').innerHTML = layout === 'triangular' ? renderTriangularGrid() : renderEntityGrid();
  updateCellSize();
  wrap.scrollLeft = scrollLeft;
}

/* The two category/value pairs a clue names. */
function clueItems(c) {
  if (c.type === 'relational')  return [[c.cat1, c.val1], [c.cat2, c.val2]];
  if (c.type === 'comparative') return [[c.refCat, c.refValA], [c.refCat, c.refValB]];
  return [[ANCHOR, PUZZLE.entities[c.e]], [c.cat, c.val]];   // positive / negative
}

/* Does a clue bear on what the focus board is showing? A grid: the clue is
   about that pair of categories. A value: the clue names it, or something
   already matched to it. */
function clueIsHere(c) {
  const refs = clueItems(c);
  if (view.kind === 'pair') {
    const cats = [refs[0][0], c.type === 'comparative' ? c.ordCat : refs[1][0]];
    return cats.includes(PUZZLE.allCats[view.i].name) && cats.includes(PUZZLE.allCats[view.j].name);
  }
  const cat = PUZZLE.allCats[view.c].name, v = PUZZLE.allCats[view.c].values[view.v];
  return refs.some(([rc, rv]) => (rc === cat && rv === v) || isYes(getMark(cat, v, rc, rv)));
}

function renderClues() {
  const list = $('#cluesList');
  let clues = PUZZLE.clues.map((c, i) => ({ c, i }));
  if (hereOnly) clues = clues.filter(({ c }) => clueIsHere(c));
  if (activeFilter) {
    // "about this entity" = names them directly, OR references a value the
    // player has already ✓-linked to them (so linking clues surface too —
    // hard/expert clue sets may contain no name clues at all).
    clues = clues.filter(({ c }) => clueItems(c).some(([cat, v]) =>
      (cat === ANCHOR && v === activeFilter) || isYes(getMark(ANCHOR, activeFilter, cat, v))));
  }
  if (!clues.length) {
    list.innerHTML = '<div class="clue-empty">' + (hereOnly
      ? 'No clue is directly about this one — fill it in from what the other grids tell you.'
      : `No clues mention ${esc(activeFilter)} yet — mark one of their attributes ✓ and the linking clues will show up here.`) +
      '</div>';
    return;
  }
  list.innerHTML = clues.map(({ c, i }) =>
    `<div class="clue-item${highlightedClue === i ? ' highlighted' : ''}${usedClues.has(i) ? ' used' : ''}" data-clue="${i}">` +
    `<span class="clue-text"><span class="clue-num">${i + 1}.</span>${esc(c.text)}</span>` +
    `<button class="clue-done" aria-label="Mark clue ${i + 1} as used" aria-pressed="${usedClues.has(i)}">✓</button></div>`).join('');
}

function renderFilter() {
  const f = $('#clueFilter');
  let h = `<button class="filter-pill${activeFilter === null ? ' active' : ''}" data-ent="">All</button>`;
  PUZZLE.entities.forEach(e => {
    h += `<button class="filter-pill${activeFilter === e ? ' active' : ''}" data-ent="${esc(e)}">${esc(e)}</button>`;
  });
  f.innerHTML = h;
}

let usedClues = new Set();

function renderAll() {
  applyLayout();
  if (!cfg.showClueFilter) { filterVisible = false; activeFilter = null; hereOnly = false; }
  syncFilterControls();
  renderFilter();
  renderClues();
  renderGrid();
  renderStory();
}

/* Focus filters by what is on the board; the full layouts by person. */
function syncFilterControls() {
  const focus = currentLayout() === 'focus';
  $('#filterBtn').style.display = cfg.showClueFilter && !focus ? '' : 'none';
  $('#filterBtn').textContent = filterVisible ? 'Hide' : 'Filter';
  $('#clueFilter').style.display = filterVisible && !focus ? 'flex' : 'none';
  $('#hereBtn').style.display = cfg.showClueFilter && focus ? '' : 'none';
  $('#hereBtn').classList.toggle('active', hereOnly);
  $('#hereBtn').setAttribute('aria-pressed', hereOnly);
}

function renderStory() {
  const panel = $('#storyPanel');
  if (!PUZZLE || !PUZZLE.packId || !LOGIC_PACKS[PUZZLE.packId]) {
    panel.style.display = 'none';
    panel.classList.remove('open');
    $('#storyBtn').hidden = true;
    return;
  }
  panel.style.display = '';
  $('#storyBtn').hidden = false;
  const pack = LOGIC_PACKS[PUZZLE.packId];
  const story = PUZZLE.story || { premise: (pack.premises && pack.premises[0]) || pack.premise || '', asides: {} };
  $('#storyPremise').textContent = LogicEngine.fillStoryTokens(story.premise, PUZZLE.entities);
  $('#storyQuestion').textContent = LogicEngine.fillStoryTokens(pack.question || '', PUZZLE.entities);
  $('#storyQuestion').style.display = pack.question ? '' : 'none';
  $('#castList').innerHTML = PUZZLE.entities.map(name => {
    const base = pack.sketches[name] || '';
    const aside = (story.asides && story.asides[name]) ? ' ' + story.asides[name] : '';
    return `<div class="cast-item"><span class="cast-name">${esc(name)}.</span> ${esc(base)}${esc(aside)}</div>`;
  }).join('');
  $('#castList').style.display = 'none';
  $('#castBtn').textContent = 'Cast';
}

let statusTimer = null;
function showStatus(msg, type) {
  const b = $('#statusLine');
  b.textContent = msg;
  b.className = 'status-line show ' + type;
  clearTimeout(statusTimer);   // in focus it floats over the clues, so it leaves by itself
  if (currentLayout() === 'focus') statusTimer = setTimeout(() => { b.className = 'status-line'; }, 6000);
}

/* ── responsive cell sizing ──
   Driven by the CSS viewport width (reliable, unlike a freshly-rendered
   wrapper's clientWidth) and the column count of the *current* layout.
   Cells shrink to fit small tiers; wide tiers hit the floor and the
   board pans horizontally inside .board-wrap (row headers stay pinned).
   On touch screens the floor is 24px — an 18px tap target is a misclick
   machine — so mid/high tiers pan a little instead of shrinking. */
function updateCellSize() {
  if (!PUZZLE || currentLayout() === 'focus') return;   // focus is sized in CSS
  const N = PUZZLE.entities.length, C = PUZZLE.attrCats.length;
  const valueCols = C * N;                       // same column count in both layouts
  const isTri = currentLayout() === 'triangular';
  const headerPx = isTri ? 104 : 84;             // left header columns + padding
  const bodyPad = window.innerWidth <= 560 ? 16 : 28;
  const vw = Math.min(document.documentElement.clientWidth || window.innerWidth || 360, 660);
  const avail = vw - bodyPad - headerPx;
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  let cell = Math.floor(avail / valueCols);
  cell = Math.max(coarse ? 24 : 18, Math.min(40, cell));
  document.documentElement.style.setProperty('--cell', cell + 'px');
  updatePanHint();
  updateBoardPin();
}

/* Pin the board to the top of a phone screen ONLY while it leaves real
   room for the clue list underneath. A board taller than ~55% of the
   viewport (the triangular layout at hard/expert) must scroll normally —
   pinned, it would fill the screen and bury the clues entirely. */
function updateBoardPin() {
  const fits = $('#board').offsetHeight <= window.innerHeight * 0.55;
  $('#boardRegion').classList.toggle('pin-ok', fits);
}

/* Show a fade at the board's right edge while there is hidden content to
   pan to — without it, players don't discover the wide tiers scroll. */
function updatePanHint() {
  const wrap = $('#boardWrap');
  const more = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > 4;
  $('#boardRegion').classList.toggle('can-pan', more);
}

/* ═══════════════════════════════════════════
   GAME LIFECYCLE
═══════════════════════════════════════════ */
function startGame() {
  // generate FIRST: if it fails, the in-progress game stays fully intact
  const p = generatePuzzle(cfg.difficulty);
  if (!p) { showStatus('Could not generate a puzzle — please try again.', 'err'); return; }
  PUZZLE = p;

  solved = false;
  marks = {}; badSet = new Set(); conflictKeys = []; usedClues = new Set();
  view = { kind: 'pair', i: 0, j: 1 }; hereOnly = false; clearUndo();
  hintsUsed = 0; activeFilter = null; highlightedClue = null; filterVisible = false; clueTarget = null;
  seconds = 0;
  clearInterval(timerInterval);
  timerInterval = setInterval(tickTimer, 1000);

  $('#timer').textContent = '0:00';
  $('#hintCount').textContent = '0';
  const best = loadJSON('logic-best', {});
  $('#bestTime').textContent = best[cfg.difficulty] != null ? formatTime(best[cfg.difficulty]) : '—';
  $('#statusLine').className = 'status-line';
  $('#overlay').classList.remove('show');

  renderAll();
  $('#cluesList').scrollTop = 0;
  if (PUZZLE.packId) $('#storyPanel').classList.add('open');   // focus: a new case opens with its story
  saveGameState();
}

function tickTimer() {
  if (solved) return;
  seconds++;
  $('#timer').textContent = formatTime(seconds);
}

/* Pause the clock while the tab is hidden — a backgrounded phone browser
   throttles intervals unpredictably, so counting wall-clock ticks only
   while visible is both kinder and more accurate. */
document.addEventListener('visibilitychange', () => {
  clearInterval(timerInterval);
  if (!document.hidden && PUZZLE && !solved) {
    timerInterval = setInterval(tickTimer, 1000);
  }
});

/* ═══════════════════════════════════════════
   EVENT WIRING
═══════════════════════════════════════════ */
$('#board').addEventListener('click', e => {
  if (e.target.closest('.focus-back')) { setView(view.from || { kind: 'pair', i: 0, j: Math.max(1, view.c) }); return; }
  const btn = e.target.closest('.item-btn');
  if (btn && btn.dataset.pair) {
    const a = view.c, b = +btn.dataset.pair;
    setView({ kind: 'pair', i: Math.min(a, b), j: Math.max(a, b) });
    return;
  }
  if (btn) { setView({ kind: 'item', c: +btn.dataset.c, v: +btn.dataset.v, from: view }); return; }
  const td = e.target.closest('td.cell');
  if (!td) return;
  cycleCell(td.dataset.ca, td.dataset.va, td.dataset.cb, td.dataset.vb);
});

$('#cluesList').addEventListener('click', e => {
  const item = e.target.closest('.clue-item');
  if (!item) return;
  const i = +item.dataset.clue;
  if (e.target.closest('.clue-done')) {
    if (usedClues.has(i)) usedClues.delete(i);
    else { usedClues.add(i); if (highlightedClue === i) highlightedClue = null; }
    resolveClueTarget();
  } else {
    const focus = currentLayout() === 'focus';
    const showing = !focus || (view.kind === 'pair' && clueTarget && clueTarget.i === view.i && clueTarget.j === view.j);
    // tapping the selected clue clears it — unless its grid is off screen,
    // in which case the tap means "take me back there"
    highlightedClue = highlightedClue === i && showing ? null : i;
    resolveClueTarget();
    if (focus && clueTarget) view = { kind: 'pair', i: clueTarget.i, j: clueTarget.j };
  }
  renderClues();
  renderGrid();
  saveGameState();
});

$('#focusMap').addEventListener('click', e => {
  const b = e.target.closest('.map-block');
  if (b) setView({ kind: 'pair', i: +b.dataset.i, j: +b.dataset.j });
});
$('#hereBtn').addEventListener('click', () => {
  hereOnly = !hereOnly;
  syncFilterControls();
  renderClues();
  $('#cluesList').scrollTop = 0;
});
$('#undoBtn').addEventListener('click', undo);
$('#storyBtn').addEventListener('click', () => $('#storyPanel').classList.toggle('open'));
$('#storyClose').addEventListener('click', () => $('#storyPanel').classList.remove('open'));
$('#statusLine').addEventListener('click', () => { $('#statusLine').className = 'status-line'; });

$('#clueFilter').addEventListener('click', e => {
  const pill = e.target.closest('.filter-pill');
  if (!pill) return;
  activeFilter = pill.dataset.ent || null;
  renderFilter();
  renderClues();
});

$('#filterBtn').addEventListener('click', () => {
  filterVisible = !filterVisible;
  syncFilterControls();
});

$('#newGameBtn').addEventListener('click', startGame);
$('#overlayBtn').addEventListener('click', startGame);
// tap outside the win card to dismiss it and admire the solved board
$('#overlay').addEventListener('click', e => {
  if (e.target === e.currentTarget) $('#overlay').classList.remove('show');
});
$('#checkBtn').addEventListener('click', checkProgress);
$('#contraBtn').addEventListener('click', () => scanContradictions(true));
$('#hintBtn').addEventListener('click', giveHint);
$('#resetBtn').addEventListener('click', resetGrid);

$('#castBtn').addEventListener('click', () => {
  const cl = $('#castList');
  const showing = cl.style.display !== 'none';
  cl.style.display = showing ? 'none' : '';
  $('#castBtn').textContent = showing ? 'Cast' : 'Hide cast';
});

$('#difficultySelect').addEventListener('change', () => {
  cfg.difficulty = $('#difficultySelect').value;
  saveCfg();
  startGame();
});

/* Settings panel open/close and its wiring are shared (see js/theme.js).
   syncSettingsUI() below is invoked automatically when the panel opens. */

function onToggle(id, key, extra) {
  $('#' + id).addEventListener('change', e => {
    cfg[key] = e.target.checked;
    saveCfg();
    if (extra) extra();
  });
}
// auto marks are derived from the player's own — apply/retract immediately
onToggle('togAutoElim', 'autoElim', () => { syncSettingsUI(); if (!solved) marksChanged(); });
onToggle('togCarry', 'carry', () => { if (!solved) marksChanged(); });
onToggle('togContra', 'highlightContradictions', () => {
  if (!cfg.highlightContradictions) badSet = new Set();
  else scanContradictions(false);
  renderGrid();
});
onToggle('togClueFilter', 'showClueFilter', () => renderAll());
onToggle('togNoWrong', 'requireNoWrong', () => { if (!solved) checkWin(); });

/* board-layout segmented control */
$$('#layoutSeg .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    cfg[layoutKey()] = btn.dataset.layout;
    saveCfg();
    syncSettingsUI();
    applyLayout();
    renderGrid();  // re-render only — marks survive (shared cell model)
  });
});
$$('#firstTapSeg .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    cfg.firstTap = btn.dataset.first;
    saveCfg();
    syncSettingsUI();
  });
});

function applySettingsToUI() {
  $('#difficultySelect').value = cfg.difficulty;
}

function syncSettingsUI() {
  $('#togAutoElim').checked = cfg.autoElim;
  $('#togCarry').checked = cfg.carry && cfg.autoElim;
  $('#togCarry').disabled = !cfg.autoElim;
  $('#togContra').checked = cfg.highlightContradictions;
  $('#togClueFilter').checked = cfg.showClueFilter;
  $('#togNoWrong').checked = cfg.requireNoWrong;
  $$('#layoutSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.layout === currentLayout()));
  $$('#firstTapSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.first === cfg.firstTap));
  syncPackPicker();
}

function initPackPicker() {
  const list = $('#packPickerList');
  if (!list) return;
  let h = `<div class="pick-row${!cfg.packId ? ' selected' : ''}" data-pack="">` +
    `<span class="pick-icon">🎲</span>Random<span class="pick-check">✓</span></div>`;
  Object.values(LOGIC_PACKS).forEach(pack => {
    h += `<div class="pick-row${cfg.packId === pack.id ? ' selected' : ''}" data-pack="${pack.id}">` +
      `<span class="pick-icon">${pack.icon}</span>${pack.name}<span class="pick-check">✓</span></div>`;
  });
  list.innerHTML = h;
  $$('#packPickerList .pick-row').forEach(row => {
    row.addEventListener('click', () => {
      cfg.packId = row.dataset.pack || null;
      saveCfg();
      syncPackPicker();
      closeSettings();
      startGame();
    });
  });
}

function syncPackPicker() {
  $$('#packPickerList .pick-row').forEach(row => {
    row.classList.toggle('selected', (row.dataset.pack || null) === (cfg.packId || null));
  });
}

/* ═══════════════════════════════════════════
   PERSIST / RESTORE
═══════════════════════════════════════════ */
function saveGameState() {
  if (!PUZZLE) return;
  pushHistory('logic-history', {
    difficulty: cfg.difficulty,
    packId: PUZZLE.packId || null,
    story: PUZZLE.story || null,
    entities: PUZZLE.entities,
    attrCats: PUZZLE.attrCats,
    sol: PUZZLE.sol,
    clues: PUZZLE.clues,
    grade: PUZZLE.grade || null,
    marks,
    usedClues: [...usedClues],
    highlightedClue,
    view,
    hintsUsed,
    seconds,
    solved,
  }, 2);
}

function restoredView(v) {
  const cats = PUZZLE.allCats;
  if (v && v.kind === 'item' && cats[v.c] && cats[v.c].values[v.v]) return v;
  if (v && v.kind === 'pair' && v.i < v.j && cats[v.i] && cats[v.j]) return v;
  return { kind: 'pair', i: 0, j: 1 };
}

function restoreLogic() {
  const history = loadJSON('logic-history', []);
  if (!history.length) return false;
  const s = history[history.length - 1];
  if (!s || !s.entities || !s.attrCats || !s.sol || !s.clues) return false;

  cfg.difficulty = s.difficulty || cfg.difficulty;
  const solIndex = {};
  solIndex[ANCHOR] = {};
  s.entities.forEach((e, i) => { solIndex[ANCHOR][e] = i; });
  s.attrCats.forEach(cat => {
    solIndex[cat.name] = {};
    s.sol[cat.name].forEach((v, i) => { solIndex[cat.name][v] = i; });
  });
  PUZZLE = {
    entities: s.entities,
    attrCats: s.attrCats,
    allCats: [{ name: ANCHOR, values: s.entities }, ...s.attrCats],
    sol: s.sol,
    solIndex,
    clues: s.clues,
    grade: s.grade || null,
    packId: s.packId || null,
    story: s.story || null,
  };
  marks = s.marks || {};
  hintsUsed = s.hintsUsed || 0;
  seconds = s.seconds || 0;
  solved = !!s.solved;
  activeFilter = null; filterVisible = false;
  usedClues = new Set(s.usedClues || []);
  highlightedClue = (typeof s.highlightedClue === 'number') ? s.highlightedClue : null;
  resolveClueTarget();
  view = restoredView(s.view);
  clearUndo();
  if (!solved) recomputeAutoMarks();

  $('#difficultySelect').value = cfg.difficulty;
  $('#hintCount').textContent = hintsUsed;
  $('#timer').textContent = formatTime(seconds);
  const best = loadJSON('logic-best', {});
  $('#bestTime').textContent = best[cfg.difficulty] != null ? formatTime(best[cfg.difficulty]) : '—';
  if (cfg.highlightContradictions) scanContradictions(false);
  renderAll();
  if (!solved) timerInterval = setInterval(tickTimer, 1000);
  else showWinOverlay('');   // previously reopened with an empty message
  return true;
}

window.addEventListener('resize', updateCellSize);
phoneMedia.addEventListener('change', () => { applyLayout(); renderGrid(); syncSettingsUI(); });
$('#boardWrap').addEventListener('scroll', updatePanHint, { passive: true });

/* ── kick off ── */
initPackPicker();
applySettingsToUI();
applyLayout();
if (!restoreLogic()) startGame();
