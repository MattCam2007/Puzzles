/* ═══════════════════════════════════════════
   Mahjong — game + UI layer
   Rules and dealing live in js/mahjong-engine.js, artwork and look catalogues
   in js/mahjong-tiles.js. This file owns state, rendering and settings.
═══════════════════════════════════════════ */
const E = MahjongEngine, T = MahjongTiles;

/* ── SETTINGS (persisted) ── */
const DEFAULTS = {
  layout: 'pyramid', mode: 'classic', difficulty: 'medium',
  tileSet: 'classic', material: 'ivory', back: 'green', table: 'felt',
  labels: true, dim: true, showMatches: false,
  winnable: true, relaxed: false, hidden: false,
  hints: -1, shuffles: 3,             // -1 = unlimited
};
let cfg = Object.assign({}, DEFAULTS, loadJSON('mahjong-cfg', {}));
if (!E.LAYOUTS[cfg.layout]) cfg.layout = DEFAULTS.layout;
if (!E.LEVELS[cfg.difficulty]) cfg.difficulty = DEFAULTS.difficulty;
if (!E.MODES.some(m => m.id === cfg.mode)) cfg.mode = DEFAULTS.mode;
function saveCfg() { saveJSON('mahjong-cfg', cfg); }

const HINT_COST = 10, SHUFFLE_COST = 30;   // seconds
const ZOOM_BELOW = 42;                     // offer zoom when tiles are narrower than this (px)

/* ── GAME STATE ──
   S is plain data and is saved whole. gone[i] covers both cleared tiles and
   tiles waiting in the tray. Each undo entry holds what the step changed. */
let S = null;
let G = null;                 // neighbour graph of S.slots
let selected = null;
let zoomed = false;

const kind = i => E.kindOf(S.codes[i]);
const free = i => E.isFree(G, S.gone, i, cfg.relaxed);
const remaining = () => S.gone.filter(x => !x).length + S.tray.length;
const pairsNow = () => E.availablePairs(G, S.codes, S.gone, cfg.relaxed);
const allowance = key => (S.mode === 'zen' || cfg[key] < 0 ? Infinity : Math.max(0, cfg[key] - S.used[key]));

function newState(slots, codes) {
  return {
    layout: cfg.layout, mode: cfg.mode, level: cfg.difficulty,
    slots, codes, gone: slots.map(() => false), tray: [], undo: [],
    base: { slots, codes },
    secs: 0, bonus: 0, started: false, over: null, relaxed: cfg.relaxed,
    used: { hints: 0, shuffles: 0 }, result: '',
  };
}

function begin(state) {
  S = state;
  selected = null;
  zoomed = false;
  $('#overlay').classList.remove('show');
  hideToast();
  renderBoard();
  saveGameState();
}

function startGame() {
  const d = E.deal(cfg.layout, cfg.difficulty, { lucky: !cfg.winnable });
  begin(newState(d.slots, d.codes));
}
function replayDeal() {
  const { slots, codes } = S.base;
  const { layout, mode, level } = S;
  begin(Object.assign(newState(slots, codes), { layout, mode, level }));
}

/* ═══════════════════════════════════════════
   PLAY
═══════════════════════════════════════════ */
function tapTile(i) {
  if (S.over || S.gone[i]) return;
  clearHint();
  if (!free(i)) {
    shake(i);
    toast(G.above[i].some(j => !S.gone[j]) ? 'There is a tile on top of that one' : 'Blocked on both sides');
    return;
  }
  S.started = true;
  if (S.mode === 'tray') return toTray(i);
  if (selected === i) selected = null;
  else if (selected !== null && kind(selected) === kind(i)) return takePair(selected, i);
  else selected = i;
  refresh();
}

function takePair(a, b) {
  S.undo.push({ back: [a, b], tray: S.tray, bonus: S.bonus });
  S.gone[a] = S.gone[b] = true;
  selected = null;
  if (S.mode === 'clock') S.bonus += E.CLOCK_BONUS;
  afterMove();
}

function toTray(i) {
  if (S.tray.length >= E.TRAY_SIZE) return shake(i);
  S.undo.push({ back: [i], tray: S.tray, bonus: S.bonus });
  S.gone[i] = true;
  const twin = S.tray.find(t => kind(t) === kind(i));
  S.tray = twin === undefined ? [...S.tray, i] : S.tray.filter(t => t !== twin);
  afterMove();
}

function afterMove() {
  if (remaining() === 0) finish('won');
  refresh();
  saveGameState();
}

function undo() {
  if (S.over || !S.undo.length) return;
  const u = S.undo.pop();
  if (u.before) {                     // a shuffle
    Object.assign(S, u.before);
    renderBoard();
  } else {
    u.back.forEach(i => { S.gone[i] = false; });
    S.tray = u.tray;
    S.bonus = u.bonus;
  }
  selected = null;
  clearHint();
  refresh();
  saveGameState();
}

function useHelp(key, cost) {
  S.used[key]++;
  S.started = true;
  if (S.mode !== 'zen') S.secs += cost;
}

function hint() {
  if (S.over || allowance('hints') <= 0) return;
  let tiles = null, note = '';
  if (S.mode === 'tray') {
    if (S.tray.length < E.TRAY_SIZE) tiles = E.trayHint(G, S.codes, S.gone, S.tray, cfg.relaxed);
  } else {
    const h = E.findHint(G, S.codes, S.gone, cfg.relaxed);
    if (h) { tiles = h.pair; if (!h.sure) note = 'This may be a dead end — undo could help'; }
  }
  if (!tiles) return;
  useHelp('hints', HINT_COST);
  selected = null;
  refresh();
  clearHint();
  tiles.forEach(i => tileEl(i).classList.add('hint'));
  tileEl(tiles[0]).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (note) toast(note);
  if (!checkClock()) saveGameState();
}

function shuffleTiles() {
  if (S.over || allowance('shuffles') <= 0) return;
  const { slots, codes, gone, tray } = S;
  const r = E.reshuffle(slots, codes, gone, S.base.slots, { held: tray });
  S.undo.push({ before: { slots, codes, gone, tray } });
  Object.assign(S, r, { tray: [] });
  useHelp('shuffles', SHUFFLE_COST);
  selected = null;
  renderBoard();
  if (!checkClock()) saveGameState();
}

/* ── endings ── */
function finish(how) {
  S.over = how;
  selected = null;
  if (how === 'won') {
    if (S.mode === 'zen') S.result = 'Every tile matched. Lovely.';
    else {
      const key = E.bestKey(S.layout, S.mode, S.level, S.relaxed || cfg.relaxed);
      const best = loadJSON('mahjong-best', {}), prev = best[key];
      const isBest = prev === undefined || S.secs < prev;
      if (isBest) { best[key] = S.secs; saveJSON('mahjong-best', best); }
      S.result = `${E.LAYOUTS[S.layout].name} cleared in ${formatTime(S.secs)}` +
        (isBest ? (prev === undefined ? '.' : ' — new best!') : `. Best: ${formatTime(prev)}.`);
    }
  } else S.result = `${remaining()} tiles were left on the ${E.LAYOUTS[S.layout].name}.`;
  showEnd(450);
}
function showEnd(delay) {
  $('#overlayTitle').textContent = S.over === 'won' ? '🎉 Cleared!' : '⏱ Time\'s up';
  $('#overlayMsg').textContent = S.result;
  const ended = S;
  setTimeout(() => { if (S === ended) $('#overlay').classList.add('show'); }, delay);
}

/* why the player cannot go on, or null */
function stuckReason() {
  if (S.over) return null;
  if (S.mode === 'tray') return S.tray.length >= E.TRAY_SIZE ? 'The tray is full' : null;
  return pairsNow().length ? null : 'No pairs left';
}

/* ── clock ── */
const clockLeft = () => Math.max(0, E.clockLimit(S.slots.length, S.level) + S.bonus - S.secs);
function checkClock() {
  renderClock();
  if (S.mode !== 'clock' || S.over || clockLeft() > 0) return false;
  finish('lost');
  refresh();
  saveGameState();
  return true;
}
function tick() {
  if (!S.started || S.over || S.mode === 'zen' || document.hidden || $('.settings-panel.show')) return;
  S.secs++;
  checkClock();
}
function renderClock() {
  $('#timeBox').hidden = $('#bestBox').hidden = S.mode === 'zen';
  $('#timer').textContent = formatTime(S.mode === 'clock' ? clockLeft() : S.secs);
  $('#timeBox').classList.toggle('low', S.mode === 'clock' && clockLeft() <= 20);
  const best = loadJSON('mahjong-best', {})[E.bestKey(S.layout, S.mode, S.level, S.relaxed || cfg.relaxed)];
  $('#bestTime').textContent = best === undefined ? '—' : formatTime(best);
}

/* ═══════════════════════════════════════════
   RENDERING
   renderBoard() rebuilds the tiles (new deal, shuffle, new artwork);
   refresh() only updates classes and counters.
═══════════════════════════════════════════ */
const u = n => `calc(var(--u) * ${+n.toFixed(3)})`;
const tileEl = i => $('#board').children[i];
const miniTile = (code, set = cfg.tileSet) => `<span class="tile">${T.face(set, code, false)}</span>`;

function renderBoard() {
  G = E.graph(S.slots);
  const units = E.boardUnits(S.slots);
  const board = $('#board');
  board.style.width = u(units.w);
  board.style.height = u(units.h);
  board.innerHTML = S.slots.map((s, i) => {
    const p = E.tilePos(s, units.d);
    return `<button class="tile" data-i="${i}" style="left:${u(p.left)};top:${u(p.top)};z-index:${p.order}">` +
      T.face(cfg.tileSet, S.codes[i], cfg.labels) + '</button>';
  }).join('');
  $('#pileName').textContent = E.LAYOUTS[S.layout].name;
  $('#difficultySelect').value = S.level;
  refresh();
}

function refresh() {
  const els = $('#board').children;
  for (let i = 0; i < els.length; i++) {
    const el = els[i], open = free(i), hide = cfg.hidden && !open && !S.gone[i];
    el.classList.toggle('gone', S.gone[i]);
    el.classList.toggle('blocked', !open && !S.gone[i]);
    el.classList.toggle('facedown', hide);
    el.classList.toggle('selected', i === selected);
    el.classList.toggle('match', cfg.showMatches && selected !== null && i !== selected && open && kind(i) === kind(selected));
    el.disabled = S.gone[i];
    el.tabIndex = open ? 0 : -1;
    el.setAttribute('aria-label', hide ? 'Face-down tile' : T.faceName(cfg.tileSet, S.codes[i]) + (open ? '' : ', blocked'));
    el.setAttribute('aria-pressed', i === selected);
  }
  $('#board').classList.toggle('dim', cfg.dim);
  $('#tilesLeft').textContent = remaining();
  $('#pairsOpen').textContent = pairsNow().length;

  const tray = $('#tray');
  tray.hidden = S.mode !== 'tray';
  tray.classList.toggle('nearly', S.tray.length >= E.TRAY_SIZE - 1);
  tray.innerHTML = Array.from({ length: E.TRAY_SIZE }, (_, n) => `<div class="place">${
    n < S.tray.length ? `<span class="tile">${T.face(cfg.tileSet, S.codes[S.tray[n]], cfg.labels)}</span>` : ''}</div>`).join('');

  const count = key => { const n = allowance(key); return n === Infinity ? '' : String(n); };
  $('#hintCount').textContent = count('hints');
  $('#shuffleCount').textContent = count('shuffles');
  $('#undoBtn').disabled = !S.undo.length || !!S.over;
  $('#hintBtn').disabled = allowance('hints') <= 0 || !!S.over;
  $('#shuffleBtn').disabled = allowance('shuffles') <= 0 || !!S.over;

  const why = stuckReason();
  $('#banner').classList.toggle('show', !!why);
  $('#tools').style.display = why ? 'none' : '';
  if (why) {
    const canShuffle = allowance('shuffles') > 0;
    $('#bannerTitle').textContent = why;
    $('#bannerSub').textContent = canShuffle ? 'Shuffle the rest, or step back.' : 'No shuffles left. Step back or start again.';
    $('#bannerShuffleBtn').hidden = !canShuffle;
    $('#bannerUndoBtn').hidden = !S.undo.length;
  }
  renderClock();
  fitBoard();
}

/* Only --u changes with the screen; every tile size follows from it. */
function fitBoard() {
  if (!S) return;
  const area = $('#boardArea');
  const units = E.boardUnits(S.slots);
  const fit = E.computeUnit(area.offsetWidth - 14, area.offsetHeight - 14, units);
  const small = fit * E.TILE.w < ZOOM_BELOW;
  if (!small) zoomed = false;
  const unit = zoomed ? Math.max(ZOOM_BELOW / E.TILE.w, fit * 1.6) : fit;
  $('#board').style.setProperty('--u', unit.toFixed(3) + 'px');
  area.style.overflow = zoomed ? 'auto' : 'hidden';
  $('#zoomBtn').hidden = !small;
  $('#zoomBtn').textContent = zoomed ? '🔍 Fit' : '🔍 Zoom';
}
function toggleZoom() {
  zoomed = !zoomed;
  fitBoard();
  const a = $('#boardArea');
  a.scrollLeft = (a.scrollWidth - a.clientWidth) / 2;
  a.scrollTop = (a.scrollHeight - a.clientHeight) / 2;
}

function clearHint() { $$('.tile.hint').forEach(el => el.classList.remove('hint')); }
function shake(i) {
  const el = tileEl(i);
  el.classList.remove('shake');
  void el.offsetWidth;            // restart the animation
  el.classList.add('shake');
}
let toastTimer = null;
function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 1800);
}
function hideToast() { $('#toast').classList.remove('show'); }

/* ═══════════════════════════════════════════
   PILE GALLERY
═══════════════════════════════════════════ */
function pileThumb(id) {
  const slots = id === S.layout ? S.base.slots : E.slotsFor(id);
  const units = E.boardUnits(slots);
  const rects = slots.map(s => ({ p: E.tilePos(s, units.d), z: s[2] })).sort((a, b) => a.p.order - b.p.order)
    .map(({ p, z }) => `<rect x="${p.left}" y="${p.top}" width="3" height="4" rx=".5" ` +
      `fill="color-mix(in srgb, var(--accent2) ${20 + z * 20}%, var(--surface3))" stroke="var(--surface)" stroke-width=".35"/>`);
  return `<svg viewBox="0 0 ${units.w} ${units.h}" aria-hidden="true">${rects.join('')}</svg>`;
}

function renderGallery() {
  const best = loadJSON('mahjong-best', {});
  $('#galleryPiles').innerHTML = E.SIZES.map(([size, name]) =>
    `<div class="settings-section"><div class="settings-section-label">${name}</div><div class="pile-grid">` +
    Object.entries(E.LAYOUTS).filter(([, L]) => L.size === size).map(([id, L]) => {
      const b = best[E.bestKey(id, cfg.mode, cfg.difficulty, cfg.relaxed)];
      const info = L.random ? 'new shape every time' : `${E.slotsFor(id).length} tiles`;
      return `<button class="pile-card${id === cfg.layout ? ' active' : ''}" data-layout="${id}">${pileThumb(id)}` +
        `<span>${L.name}</span><small>${info}${b === undefined ? '' : ' · ' + formatTime(b)}</small></button>`;
    }).join('') + '</div></div>').join('');
}
function openGallery() {
  syncSettingsUI();
  renderGallery();
  $('#overlay').classList.remove('show');
  $('#galleryBackdrop').classList.add('show');
  $('#gallery').classList.add('show');
}
function closeGallery() {
  $('#galleryBackdrop').classList.remove('show');
  $('#gallery').classList.remove('show');
  if (S.over) showEnd(0);
}

/* ═══════════════════════════════════════════
   SETTINGS  (open/close lives in theme.js)
═══════════════════════════════════════════ */
const LIMITS = [[0, 'None'], [1, '1'], [3, '3'], [5, '5'], [-1, 'Unlimited']];
const CHIPS = { mode: E.MODES.map(m => [m.id, m.name]), hints: LIMITS, shuffles: LIMITS };

function applyLook() {
  const root = document.documentElement;
  root.dataset.material = cfg.material;
  root.dataset.back = cfg.back;
  $('#table').dataset.table = cfg.table;
}

const TOGGLES = {
  togLabels: ['labels', () => renderBoard()],
  togDim: ['dim', refresh],
  togMatches: ['showMatches', refresh],
  togHidden: ['hidden', refresh],
  togRelaxed: ['relaxed', () => {
    // once a game has used the relaxed rule its time counts as relaxed
    if (cfg.relaxed) S.relaxed = true;
    else if (!S.started) S.relaxed = false;
    selected = null;
    clearHint();
    refresh();
    saveGameState();
  }],
  togWinnable: ['winnable', () => toast('Applies from the next game')],
};

function syncSettingsUI() {
  for (const [id, [key]] of Object.entries(TOGGLES)) $('#' + id).checked = cfg[key];
  $$('[data-pick]').forEach(box => {
    const key = box.dataset.pick;
    box.innerHTML = CHIPS[key].map(([v, name]) =>
      `<button class="strike-opt${v === cfg[key] ? ' active' : ''}" data-val="${v}">${name}</button>`).join('');
  });
  $$('.mode-desc').forEach(el => { el.textContent = E.MODES.find(m => m.id === cfg.mode).desc; });

  $('#setPicker').innerHTML = Object.entries(T.SETS).map(([id, set]) =>
    `<button class="set-card${id === cfg.tileSet ? ' active' : ''}" data-look="tileSet" data-val="${id}">` +
    `<span class="minis">${[4, 14, 31].map(k => miniTile(k * 4, id)).join('')}</span>${set.name}</button>`).join('');
  const looks = (key, list, attr, inner) => list.map(([id, name]) =>
    `<button class="look-card${id === cfg[key] ? ' active' : ''}" data-look="${key}" data-val="${id}">` +
    `<span data-${attr}="${id}">${inner}</span>${name}</button>`).join('');
  $('#materialPicker').innerHTML = looks('material', T.MATERIALS, 'material', miniTile(31 * 4));
  $('#backPicker').innerHTML = looks('back', T.BACKS, 'back', '<span class="tile facedown" style="position:relative"></span>');
  $('#tablePicker').innerHTML = looks('table', T.TABLES, 'table', '<span class="swatch" style="display:block"></span>');
}

/* one listener for every generated chip and card, in both sheets */
document.addEventListener('click', e => {
  const chip = e.target.closest('[data-pick] .strike-opt');
  if (chip) {
    const key = chip.parentNode.dataset.pick;
    const val = key === 'mode' ? chip.dataset.val : +chip.dataset.val;
    if (val === cfg[key]) return;
    cfg[key] = val;
    saveCfg();
    if (key === 'mode') { startGame(); renderGallery(); } else refresh();
    syncSettingsUI();
    return;
  }
  const look = e.target.closest('[data-look]');
  if (look) {
    cfg[look.dataset.look] = look.dataset.val;
    saveCfg();
    applyLook();
    if (look.dataset.look === 'tileSet') renderBoard();
    syncSettingsUI();
    return;
  }
  const pile = e.target.closest('[data-layout]');
  if (pile) {
    cfg.layout = pile.dataset.layout;
    saveCfg();
    startGame();
    closeGallery();
  }
});

for (const [id, [key, after]] of Object.entries(TOGGLES)) {
  $('#' + id).addEventListener('change', e => { cfg[key] = e.target.checked; saveCfg(); after(); });
}

/* ═══════════════════════════════════════════
   EVENTS
═══════════════════════════════════════════ */
$('#board').addEventListener('click', e => {
  const el = e.target.closest('.tile');
  if (el) tapTile(+el.dataset.i);
});
$('#newGameBtn').addEventListener('click', startGame);
$('#difficultySelect').addEventListener('change', e => { cfg.difficulty = e.target.value; saveCfg(); startGame(); });
$('#pileBtn').addEventListener('click', openGallery);
$('#galleryBackdrop').addEventListener('click', closeGallery);
$('#undoBtn').addEventListener('click', undo);
$('#hintBtn').addEventListener('click', hint);
$('#shuffleBtn').addEventListener('click', shuffleTiles);
$('#zoomBtn').addEventListener('click', toggleZoom);
$('#bannerUndoBtn').addEventListener('click', undo);
$('#bannerShuffleBtn').addEventListener('click', shuffleTiles);
$('#bannerNewBtn').addEventListener('click', startGame);
$('#overlayBtn').addEventListener('click', startGame);
$('#overlayPileBtn').addEventListener('click', openGallery);
$('#replayBtn').addEventListener('click', () => { replayDeal(); closeSettings(); });

/* arrows walk between free tiles; Space/Enter is the button's own click */
const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function moveFocus([dx, dy]) {
  const open = E.freeTiles(G, S.gone, cfg.relaxed);
  const at = document.activeElement.closest && document.activeElement.closest('#board .tile');
  const from = at && !at.disabled ? S.slots[+at.dataset.i] : null;
  let next = open[0];
  if (from) {
    // nearest tile that way, counting sideways drift double
    const cost = ([x, y]) => {
      const ax = (x - from[0]) * dx + (y - from[1]) * dy;
      return ax <= 0 ? Infinity : ax + 2 * Math.abs((x - from[0]) * dy + (y - from[1]) * dx);
    };
    next = open.reduce((a, b) => (cost(S.slots[b]) < cost(S.slots[a]) ? b : a), open[0]);
    if (next === undefined || cost(S.slots[next]) === Infinity) return;
  }
  if (next !== undefined) tileEl(next).focus();
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#gallery').classList.contains('show')) return closeGallery();
  if (shouldIgnoreGameKeys(e) || $('.settings-panel.show') || $('.overlay.show')) return;
  if (e.altKey) return;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z') { e.preventDefault(); undo(); }
  } else if (DIRS[e.key]) { e.preventDefault(); moveFocus(DIRS[e.key]); }
  else if (key === 'h') hint();
  else if (key === 'u') undo();
  else if (key === 's') shuffleTiles();
});

/* ═══════════════════════════════════════════
   PERSIST + RESTORE
═══════════════════════════════════════════ */
/* undo steps live inside the state, so the latest snapshot is all we need */
function saveGameState() { pushHistory('mahjong-history', S, 1); }
function restoreGameState() {
  const h = loadJSON('mahjong-history', []);
  const s = h[h.length - 1];
  if (!s || !E.LAYOUTS[s.layout] || !Array.isArray(s.slots) || !s.slots.length) return false;
  S = s;
  renderBoard();
  if (S.over) showEnd(0);
  return true;
}
window.addEventListener('pagehide', saveGameState);

applyLook();
if (!restoreGameState()) startGame();
setInterval(tick, 1000);
new ResizeObserver(fitBoard).observe($('#boardArea'));
