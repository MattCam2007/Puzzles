/* ═══════════════════════════════════════════
   SETTINGS STATE  (persisted to localStorage)
═══════════════════════════════════════════ */
const DEFAULTS = {
  difficulty:    'intermediate',
  customCols:    16,
  customRows:    16,
  customMines:   40,
  questionMarks: true,
  safeFirst:     true,
  chording:      true,
  longPressFlag: true,
  longPressMs:   450,
  useKeyboard:   true,
  cellPx:        0,     // preferred zoom on boards that need panning (0 = auto)
};

let cfg = Object.assign({}, DEFAULTS, loadJSON('minesweeper-cfg', {}));
function saveCfg() { saveJSON('minesweeper-cfg', cfg); }

/* ═══════════════════════════════════════════
   CLASSIC LEVELS  (used as the base defaults for Custom too)
═══════════════════════════════════════════ */
const LEVELS = {
  beginner:     { cols: 9,  rows: 9,  mines: 10 },
  intermediate: { cols: 16, rows: 16, mines: 40 },
  expert:       { cols: 30, rows: 16, mines: 99 },
};

/* board-size bounds for custom games */
const SIZE_MIN = 5, SIZE_MAX = 40;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/* Resolve the active board dimensions. For 'custom', pull sanitized values
   from cfg; otherwise use the matching classic level. */
function currentLevel() {
  if (cfg.difficulty === 'custom') {
    const c = clamp(Math.round(cfg.customCols) || SIZE_MIN, SIZE_MIN, SIZE_MAX);
    const r = clamp(Math.round(cfg.customRows) || SIZE_MIN, SIZE_MIN, SIZE_MAX);
    // leave at least one safe (non-mine) cell; safe-first needs 9 for the
    // opening area but 1 keeps a degenerate board playable.
    const m = clamp(Math.round(cfg.customMines) || 1, 1, c * r - 1);
    return { cols: c, rows: r, mines: m };
  }
  return LEVELS[cfg.difficulty] || LEVELS.intermediate;
}

/* Best-time bucket key: custom boards are tracked per exact size. */
function bestKey() {
  if (cfg.difficulty === 'custom') return `custom-${cols}x${rows}-${totalMines}`;
  return cfg.difficulty;
}

/* ═══════════════════════════════════════════
   GAME STATE
═══════════════════════════════════════════ */
let cols, rows, totalMines;
let mineSet;          // Set of flat indices
let counts;           // Int8Array: -1=mine, 0-8=count
let cellState;        // Uint8Array: 0=covered,1=revealed,2=flag,3=question
let gameOver, win, firstClickDone;
let flagCount, revealedCount;
let seconds, timerInterval;
let cursor = null;    // [r,c] keyboard cursor
let flagMode = false; // tap-to-flag toggle
let explodedIdx = -1; // index of the mine that was struck (for red highlight)

/* ═══════════════════════════════════════════
   ENGINE
═══════════════════════════════════════════ */
function idx(r, c) { return r * cols + c; }

function neighbors(i) {
  const r = Math.floor(i / cols), c = i % cols;
  const out = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) out.push(idx(nr, nc));
    }
  }
  return out;
}

function placeMines(safeIdx) {
  mineSet = new Set();
  const pool = [];
  for (let i = 0; i < cols * rows; i++) {
    if (i !== safeIdx) pool.push(i);
  }
  const shuffled = shuffle(pool);
  for (let i = 0; i < totalMines; i++) mineSet.add(shuffled[i]);

  counts = new Int8Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    if (mineSet.has(i)) { counts[i] = -1; continue; }
    let n = 0;
    for (const nb of neighbors(i)) if (mineSet.has(nb)) n++;
    counts[i] = n;
  }
}

function floodReveal(startIdx) {
  const stack = [startIdx];
  while (stack.length) {
    const i = stack.pop();
    if (cellState[i] !== 0) continue; // already revealed or flagged
    cellState[i] = 1;
    revealedCount++;
    if (counts[i] === 0) {
      for (const nb of neighbors(i)) {
        if (cellState[nb] === 0) stack.push(nb);
      }
    }
  }
}

function revealCell(i) {
  if (gameOver) return;
  if (cellState[i] === 2 || cellState[i] === 3) return; // flagged/question, do nothing
  if (cellState[i] === 1) {
    // already revealed — try chord / highlight
    if (cfg.chording) pressNumber(i);
    return;
  }

  // first reveal — place mines deferred for safety
  if (!firstClickDone) {
    firstClickDone = true;
    if (cfg.safeFirst) {
      placeMines(i);
    } else {
      // mines already placed at game start; classic relocation if needed
      if (mineSet.has(i)) {
        mineSet.delete(i);
        for (let j = 0; j < cols * rows; j++) {
          if (!mineSet.has(j) && j !== i) { mineSet.add(j); break; }
        }
        recomputeCounts();
      }
    }
    startTimer();
  }

  if (mineSet.has(i)) {
    // detonated
    cellState[i] = 1;
    endGame(false, i);
    return;
  }

  if (counts[i] === 0) {
    floodReveal(i);
  } else {
    cellState[i] = 1;
    revealedCount++;
  }

  checkWin();
  renderBoard();
  saveGameState();
  updateHUD();
}

/* Pressing a revealed number: if its mines are all accounted for by adjacent
   flags, clear the remaining neighbours (chord). Otherwise, highlight the
   covered neighbours that still need to be resolved for that number. */
function pressNumber(i) {
  if (counts[i] <= 0) return;
  const nbs = neighbors(i);
  const adjFlags = nbs.filter(nb => cellState[nb] === 2).length;
  if (adjFlags === counts[i]) {
    chordCell(i);
  } else {
    highlightRemaining(i);
  }
}

let highlightTimer = null;

/* Briefly highlight the still-covered neighbours of a number whose mines are
   not yet fully flagged. Uses the theme accent via the .remaining class. */
function highlightRemaining(i) {
  clearHighlights();
  const board = $('#board');
  for (const nb of neighbors(i)) {
    if (cellState[nb] === 0 || cellState[nb] === 3) {
      const el = board.children[nb];
      if (el) el.classList.add('remaining');
    }
  }
  highlightTimer = setTimeout(clearHighlights, 1400);
}

function clearHighlights() {
  clearTimeout(highlightTimer);
  highlightTimer = null;
  $$('.cell.remaining', $('#board')).forEach(el => el.classList.remove('remaining'));
}

function chordCell(i) {
  if (counts[i] <= 0) return;
  const nbs = neighbors(i);
  const adjFlags = nbs.filter(nb => cellState[nb] === 2).length;
  if (adjFlags !== counts[i]) return;
  clearHighlights();

  let hitMine = false, explodeIdx = -1;
  for (const nb of nbs) {
    if (cellState[nb] === 0 || cellState[nb] === 3) {
      if (mineSet.has(nb)) { hitMine = true; explodeIdx = nb; }
      else {
        if (counts[nb] === 0) floodReveal(nb);
        else { cellState[nb] = 1; revealedCount++; }
      }
    }
  }

  if (hitMine) {
    endGame(false, explodeIdx);
    return;
  }
  checkWin();
  renderBoard();
  saveGameState();
  updateHUD();
}

function recomputeCounts() {
  counts = new Int8Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    if (mineSet.has(i)) { counts[i] = -1; continue; }
    let n = 0;
    for (const nb of neighbors(i)) if (mineSet.has(nb)) n++;
    counts[i] = n;
  }
}

function toggleFlag(i) {
  if (gameOver) return;
  if (cellState[i] === 1) return; // revealed, ignore
  if (!firstClickDone) return;    // no flagging before first reveal

  if (cellState[i] === 0) {
    cellState[i] = 2; flagCount++;
  } else if (cellState[i] === 2) {
    flagCount--;
    cellState[i] = cfg.questionMarks ? 3 : 0;
  } else if (cellState[i] === 3) {
    cellState[i] = 0;
  }

  renderCell(i);
  updateHUD();
  saveGameState();
}

function checkWin() {
  if (revealedCount === cols * rows - totalMines) {
    // auto-flag remaining mines
    for (let i = 0; i < cols * rows; i++) {
      if (mineSet.has(i) && cellState[i] !== 2) { cellState[i] = 2; flagCount++; }
    }
    endGame(true, -1);
  }
}

function endGame(won, explodeIdx) {
  gameOver = true;
  win = won;
  explodedIdx = explodeIdx;
  clearInterval(timerInterval);

  if (!won) {
    // reveal all mines, mark wrong flags
    for (let i = 0; i < cols * rows; i++) {
      if (mineSet.has(i) && cellState[i] !== 2) cellState[i] = 1; // reveal unflagged mines
      if (!mineSet.has(i) && cellState[i] === 2) cellState[i] = 4; // wrong flag marker
    }
  }

  renderBoard(explodeIdx);
  updateHUD();

  const face = $('#faceBtn');
  face.textContent = won ? '😎' : '😵';

  const ts = formatTime(seconds);
  if (won) {
    const key = bestKey();
    const best = loadJSON('minesweeper-best', {});
    const prev = best[key];
    if (!prev || seconds < prev) {
      best[key] = seconds;
      saveJSON('minesweeper-best', best);
    }
    const newBest = best[key];
    const improved = !prev || seconds <= prev;
    $('#overlayTitle').textContent = '🎉 Cleared!';
    $('#overlayMsg').textContent = `Solved in ${ts}${improved && prev ? ' — new best!' : '. Best: ' + formatTime(newBest)}`;
    // win: celebratory full overlay is fine
    setTimeout(() => $('#overlay').classList.add('show'), 400);
  } else {
    // loss: show a non-covering banner so the board stays visible to study.
    // The board is already deactivated (gameOver guards all input).
    $('#bannerSub').textContent = `You hit a mine after ${ts}. The mine you struck is in red — study the board, then start again.`;
    $('#banner').classList.add('show');
  }

  saveGameState();
}

/* ═══════════════════════════════════════════
   RENDERING
═══════════════════════════════════════════ */
function cellContent(i) {
  const s = cellState[i];
  if (s === 2) return '🚩';
  if (s === 3) return '❓';
  if (s === 4) return '🚩'; // wrong flag — shown with wrong-flag class
  if (s === 1) {
    if (mineSet.has(i)) return '💣';
    const c = counts[i];
    return c > 0 ? String(c) : '';
  }
  return '';
}

function cellClasses(i, explodeIdx) {
  const s = cellState[i];
  const cls = ['cell'];
  if (s === 0 || s === 3) cls.push('covered');
  if (s === 3) cls.push('question');
  if (s === 2) cls.push('covered', 'flag');
  if (s === 4) cls.push('covered', 'flag', 'wrong-flag');
  if (s === 1) {
    cls.push('revealed');
    if (mineSet.has(i)) {
      cls.push('mine');
      if (i === explodeIdx) cls.push('exploded');
    } else {
      const c = counts[i];
      if (c > 0) cls.push('n' + c);
    }
  }
  if (cursor !== null && i === idx(cursor[0], cursor[1])) cls.push('cursor');
  return cls.join(' ');
}

function renderBoard(explodeIdx = -1) {
  const board = $('#board');
  board.innerHTML = '';
  for (let i = 0; i < cols * rows; i++) {
    const cell = document.createElement('div');
    cell.className = cellClasses(i, explodeIdx);
    cell.dataset.i = i;
    cell.textContent = cellContent(i);
    board.appendChild(cell);
  }
  drawMinimap();
}

function renderCell(i) {
  const board = $('#board');
  const el = board.children[i];
  if (!el) return;
  el.className = cellClasses(i, -1);
  el.textContent = cellContent(i);
  drawMinimap();
}

/* ═══════════════════════════════════════════
   BOARD VIEW  (fit, pan, zoom, mini-map)

   A board that fits at a playable cell size is simply shown whole. Anything
   bigger opens at a thumb-sized cell and pans inside #boardWrap (native
   scrolling), with the nav bar's mini-map for orientation.
═══════════════════════════════════════════ */
const PLAYABLE_CELL = 28;   // fit at least this big → no panning needed
const COMFY_CELL    = 34;   // default zoom when panning is needed
const MAX_CELL      = 64;
const TAPPABLE_CELL = 18;   // below this a touch zooms in instead of playing

let fitCell = 0;            // largest cell that shows the whole board
let cellPx  = 0;            // current cell size
let zoomAnim = 0;

function gapFor(cell) { return cell < TAPPABLE_CELL ? 1 : 2; }

function computeFit() {
  const area = $('#boardArea');
  const w = area.clientWidth - 4, h = area.clientHeight - 4; // wrap border
  const fit = gap => Math.floor(Math.min((w + gap) / cols, (h + gap) / rows)) - gap;
  const roomy = fit(2);
  if (roomy >= TAPPABLE_CELL) return Math.min(roomy, MAX_CELL);
  return clamp(fit(1), 3, TAPPABLE_CELL - 1);
}

function setCell(px) {
  cellPx = px;
  const board = $('#board');
  board.style.setProperty('--cell', px + 'px');
  board.style.setProperty('--gap', gapFor(px) + 'px');
  board.classList.toggle('tiny', px < TAPPABLE_CELL);
  $('#zoomBtn').textContent = px > fitCell ? 'Whole board' : 'Zoom in';
}

/* A spot on the board as a 0–1 fraction, and the reverse: scroll so that spot
   sits under the given screen point. Fractions survive any change of zoom. */
function spotAt(x, y) {
  const b = $('#board').getBoundingClientRect();
  return [(x - b.left) / b.width, (y - b.top) / b.height];
}
function putSpot([fx, fy], x, y) {
  const b = $('#board').getBoundingClientRect(), wrap = $('#boardWrap');
  wrap.scrollLeft += b.left + fx * b.width - x;
  wrap.scrollTop  += b.top + fy * b.height - y;
  syncMinimapView();
}
function viewCentre() {
  const w = $('#boardWrap').getBoundingClientRect();
  return [w.left + w.width / 2, w.top + w.height / 2];
}

/* Fit the current board to the current screen. `spot` is what to centre on. */
function layoutBoard(spot) {
  cancelAnimationFrame(zoomAnim);
  const board = $('#board'), nav = $('#navBar');
  const inOverview = cellPx > 0 && cellPx <= fitCell && cellPx < TAPPABLE_CELL;
  board.style.setProperty('--cols', cols);
  board.style.setProperty('--rows', rows);

  nav.hidden = true;                 // measure without it first
  fitCell = computeFit();
  const needsPan = fitCell < PLAYABLE_CELL;
  nav.hidden = !needsPan;
  const flagHome = needsPan ? nav : $('#flagHome');
  if ($('#flagModeBtn').parentNode !== flagHome) flagHome.appendChild($('#flagModeBtn'));

  if (needsPan) {
    fitCell = computeFit();
    setCell(inOverview ? fitCell : Math.max(fitCell, cfg.cellPx || COMFY_CELL));
  } else {
    setCell(fitCell);
  }
  drawMinimap();
  putSpot(spot, ...viewCentre());
}

/* Remember a deliberate zoom, unless it's only an overview of a huge board. */
function rememberZoom() {
  if ($('#navBar').hidden || cellPx < TAPPABLE_CELL) return;
  cfg.cellPx = cellPx;
  saveCfg();
}

/* Glide to a zoom level, keeping the spot under (x, y) where it is. */
function zoomTo(target, x, y) {
  cancelAnimationFrame(zoomAnim);
  const from = cellPx, spot = spotAt(x, y), t0 = performance.now();
  const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180;
  const step = now => {
    const t = ms ? clamp((now - t0) / ms, 0, 1) : 1;
    setCell(t === 1 ? target : from + (target - from) * t * (2 - t));
    putSpot(spot, x, y);
    if (t < 1) zoomAnim = requestAnimationFrame(step);
    else rememberZoom();
  };
  zoomAnim = requestAnimationFrame(step);
}
function closeUpCell() {
  return cfg.cellPx > fitCell ? cfg.cellPx : COMFY_CELL;
}

$('#zoomBtn').addEventListener('click', () => {
  zoomTo(cellPx > fitCell ? fitCell : closeUpCell(), ...viewCentre());
});

/* ── pinch ── one finger pans natively; two are ours */
let pinch = null;
let pinched = false;        // swallow the click that can trail a pinch

function touchInfo(e) {
  const [a, b] = e.touches;
  return {
    dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
  };
}
$('#boardWrap').addEventListener('touchstart', e => {
  if (e.touches.length !== 2) return;
  if (e.cancelable) e.preventDefault();
  cancelAnimationFrame(zoomAnim);
  clearTimeout(longPressTimer);
  longPressTimer = null;
  pinched = true;
  const t = touchInfo(e);
  pinch = { dist: t.dist, cell: cellPx, spot: spotAt(t.x, t.y) };
}, { passive: false });
$('#boardWrap').addEventListener('touchmove', e => {
  if (!pinch || e.touches.length !== 2) return;
  if (e.cancelable) e.preventDefault();
  const t = touchInfo(e);
  setCell(clamp(pinch.cell * t.dist / pinch.dist, fitCell, MAX_CELL));
  putSpot(pinch.spot, t.x, t.y);
}, { passive: false });
function endPinch() {
  if (!pinch) return;
  pinch = null;
  const c = viewCentre(), spot = spotAt(...c);
  setCell(Math.round(cellPx));
  putSpot(spot, ...c);
  rememberZoom();
}
$('#boardWrap').addEventListener('touchend', endPinch);
$('#boardWrap').addEventListener('touchcancel', endPinch);

/* trackpad pinch / ctrl+wheel */
$('#boardWrap').addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const spot = spotAt(e.clientX, e.clientY);
  setCell(clamp(cellPx * Math.exp(-e.deltaY * 0.01), fitCell, MAX_CELL));
  putSpot(spot, e.clientX, e.clientY);
  rememberZoom();
}, { passive: false });

/* ── mini-map ── */
function drawMinimap() {
  if ($('#navBar').hidden) return;
  const canvas = $('#minimapCanvas');
  const css = getComputedStyle(document.documentElement);
  const covered = css.getPropertyValue('--surface3');
  const open    = css.getPropertyValue('--bg');
  const flag    = css.getPropertyValue('--error');
  const k = 4;                                   // canvas px per cell
  const scale = Math.min(110 / cols, 48 / rows); // on-screen px per cell
  canvas.width = cols * k; canvas.height = rows * k;
  canvas.style.width = cols * scale + 'px';
  canvas.style.height = rows * scale + 'px';
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < cols * rows; i++) {
    const s = cellState[i];
    ctx.fillStyle = i === explodedIdx || s === 2 || s === 4 ? flag : s === 1 ? open : covered;
    ctx.fillRect((i % cols) * k, Math.floor(i / cols) * k, k, k);
  }
}
function syncMinimapView() {
  if ($('#navBar').hidden) return;
  const wrap = $('#boardWrap'), map = $('#minimapCanvas'), view = $('#minimapView').style;
  const sx = map.clientWidth / wrap.scrollWidth, sy = map.clientHeight / wrap.scrollHeight;
  view.width  = wrap.clientWidth * sx + 'px';
  view.height = wrap.clientHeight * sy + 'px';
  view.transform = `translate(${wrap.scrollLeft * sx}px, ${wrap.scrollTop * sy}px)`;
}
$('#boardWrap').addEventListener('scroll', syncMinimapView, { passive: true });

function minimapJump(e) {
  if (e.type === 'pointermove' && !e.buttons) return;
  const m = $('#minimapCanvas').getBoundingClientRect();
  putSpot([(e.clientX - m.left) / m.width, (e.clientY - m.top) / m.height], ...viewCentre());
}
$('#minimap').addEventListener('pointerdown', e => {
  $('#minimap').setPointerCapture(e.pointerId);
  minimapJump(e);
});
$('#minimap').addEventListener('pointermove', minimapJump);
// repaint when the theme changes
new MutationObserver(drawMinimap).observe(document.documentElement,
  { attributes: true, attributeFilter: ['data-theme', 'style'] });

function scrollToCell(i) {
  const el = $('#board').children[i];
  if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function updateHUD() {
  $('#mineCount').textContent = totalMines - flagCount;
  const best = loadJSON('minesweeper-best', {});
  const b = best[bestKey()];
  $('#bestTime').textContent = b !== undefined ? formatTime(b) : '—';
  $('#timer').textContent = formatTime(seconds);
}

/* ═══════════════════════════════════════════
   TIMER
═══════════════════════════════════════════ */
function startTimer() {
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    seconds++;
    $('#timer').textContent = formatTime(seconds);
  }, 1000);
}

/* ═══════════════════════════════════════════
   NEW GAME
═══════════════════════════════════════════ */
function startGame() {
  const level = currentLevel();
  cols = level.cols; rows = level.rows; totalMines = level.mines;

  cellState = new Uint8Array(cols * rows);
  counts    = new Int8Array(cols * rows);
  mineSet   = new Set();
  flagCount = 0; revealedCount = 0;
  firstClickDone = false;
  gameOver = false; win = false;
  explodedIdx = -1;
  seconds = 0;
  cursor = null;
  clearInterval(timerInterval);

  // pre-place mines only if !safeFirst (so we can still relocate on first click)
  if (!cfg.safeFirst) {
    const allIdx = shuffle([...Array(cols * rows).keys()]);
    for (let i = 0; i < totalMines; i++) mineSet.add(allIdx[i]);
    recomputeCounts();
  }

  $('#overlay').classList.remove('show');
  $('#banner').classList.remove('show');
  cellPx = 0;               // leave any overview; reopen at the playing zoom
  renderBoard();
  layoutBoard([0.5, 0.5]);
  updateHUD();
  $('#timer').textContent = '0:00';
  $('#faceBtn').textContent = '🙂';
  applySettingsToUI();
}

/* ═══════════════════════════════════════════
   POINTER INTERACTION
═══════════════════════════════════════════ */
let longPressTimer = null;
let longPressFired = false;
let lastPointerType = 'mouse';
let pointerStartX = 0, pointerStartY = 0;
const DRAG_THRESHOLD = 6; // px

function tapZooms() {
  return lastPointerType !== 'mouse' && cellPx < TAPPABLE_CELL;
}

function cellIdxFromEvent(e) {
  const el = e.target.closest('.cell');
  if (!el) return -1;
  return parseInt(el.dataset.i, 10);
}

$('#board').addEventListener('pointerdown', e => {
  lastPointerType = e.pointerType;
  pinched = false;
  if (gameOver) return;
  const i = cellIdxFromEvent(e);
  if (i < 0) return;

  // defensively clear any stale timer so one hold can't start two
  clearTimeout(longPressTimer);
  longPressTimer = null;

  pointerStartX = e.clientX;
  pointerStartY = e.clientY;
  longPressFired = false;

  // overview cells are too small to hit reliably: the tap will zoom in instead
  if (tapZooms()) return;

  if (e.pointerType !== 'mouse' && cfg.longPressFlag) {
    longPressTimer = setTimeout(() => {
      longPressFired = true;
      toggleFlag(i);
    }, cfg.longPressMs);
  }

  if (e.button === 0 && !gameOver) {
    $('#faceBtn').textContent = '😮';
  }
});

$('#board').addEventListener('pointermove', e => {
  if (longPressTimer === null) return;
  const dx = e.clientX - pointerStartX, dy = e.clientY - pointerStartY;
  if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
});

$('#board').addEventListener('pointercancel', () => {
  clearTimeout(longPressTimer);
  longPressTimer = null;
  if (!gameOver) $('#faceBtn').textContent = '🙂';
});

$('#board').addEventListener('pointerup', () => {
  clearTimeout(longPressTimer);
  longPressTimer = null;
  if (!gameOver) $('#faceBtn').textContent = win ? '😎' : '🙂';
});

$('#board').addEventListener('click', e => {
  if (pinched) { pinched = false; return; }
  if (tapZooms()) { zoomTo(closeUpCell(), e.clientX, e.clientY); return; }
  if (gameOver) return;
  if (longPressFired) { longPressFired = false; return; } // long-press already handled
  const i = cellIdxFromEvent(e);
  if (i < 0) return;
  if (flagMode) { toggleFlag(i); return; }
  revealCell(i);
});

// right-click = flag, scoped to board only.
// On touch/pen a long press also emits a native contextmenu event; that case is
// already handled by the long-press timer, so only act on it for the mouse —
// otherwise one hold would toggle twice and skip a state.
$('#board').addEventListener('contextmenu', e => {
  e.preventDefault();
  if (gameOver) return;
  if (lastPointerType !== 'mouse') return; // touch/pen handled by long-press timer
  const i = cellIdxFromEvent(e);
  if (i < 0) return;
  toggleFlag(i);
});

/* ═══════════════════════════════════════════
   KEYBOARD
═══════════════════════════════════════════ */
document.addEventListener('keydown', e => {
  if (shouldIgnoreGameKeys(e)) return;
  if (!cfg.useKeyboard || gameOver) return;
  if (cursor === null) cursor = [0, 0];

  let [r, c] = cursor;
  switch (e.key) {
    case 'ArrowUp':    r = Math.max(0, r - 1); break;
    case 'ArrowDown':  r = Math.min(rows - 1, r + 1); break;
    case 'ArrowLeft':  c = Math.max(0, c - 1); break;
    case 'ArrowRight': c = Math.min(cols - 1, c + 1); break;
    case ' ': case 'Enter':
      revealCell(idx(r, c));
      e.preventDefault(); return;
    case 'f': case 'F':
      toggleFlag(idx(r, c)); return;
    default: return;
  }

  cursor = [r, c];
  e.preventDefault();
  // update cursor highlight without full re-render
  $$('.cell.cursor', $('#board')).forEach(el => el.classList.remove('cursor'));
  const el = $('#board').children[idx(r, c)];
  if (el) el.classList.add('cursor');
  scrollToCell(idx(r, c));
});

/* ═══════════════════════════════════════════
   FLAG MODE TOGGLE (touch-friendly)
═══════════════════════════════════════════ */
$('#flagModeBtn').addEventListener('click', () => {
  flagMode = !flagMode;
  $('#flagModeBtn').classList.toggle('active', flagMode);
});

/* ═══════════════════════════════════════════
   MAIN BUTTONS
═══════════════════════════════════════════ */
$('#newGameBtn').addEventListener('click', startGame);
$('#faceBtn').addEventListener('click', startGame);
$('#overlayBtn').addEventListener('click', startGame);
$('#bannerBtn').addEventListener('click', startGame);

$('#difficultySelect').addEventListener('change', () => {
  cfg.difficulty = $('#difficultySelect').value;
  saveCfg();
  startGame();
});

/* ═══════════════════════════════════════════
   SETTINGS PANEL
   Open/close and its wiring are shared (see js/theme.js). syncSettingsUI()
   below is invoked automatically when the panel opens.
═══════════════════════════════════════════ */
function onToggle(id, key, extra) {
  $('#' + id).addEventListener('change', e => {
    cfg[key] = e.target.checked;
    saveCfg();
    if (extra) extra();
  });
}
onToggle('togQuestion',   'questionMarks');
onToggle('togSafeFirst',  'safeFirst');
onToggle('togChord',      'chording');
onToggle('togLongPress',  'longPressFlag', applySettingsToUI);
onToggle('togKeyboard',   'useKeyboard', applySettingsToUI);

/* hold-time-to-flag picker */
$$('#flagDelayPicker .strike-opt').forEach(opt => {
  opt.addEventListener('click', () => {
    cfg.longPressMs = +opt.dataset.val;
    saveCfg();
    syncSettingsUI();
  });
});

/* ── CUSTOM BOARD SIZE ──
   Editing any field switches difficulty to Custom, persists, and starts a
   fresh game at the new dimensions. */
function commitCustomSize() {
  const c = clamp(parseInt($('#customCols').value, 10)  || SIZE_MIN, SIZE_MIN, SIZE_MAX);
  const r = clamp(parseInt($('#customRows').value, 10)  || SIZE_MIN, SIZE_MIN, SIZE_MAX);
  const maxMines = c * r - 1;
  const m = clamp(parseInt($('#customMines').value, 10) || 1, 1, maxMines);

  cfg.customCols = c;
  cfg.customRows = r;
  cfg.customMines = m;
  cfg.difficulty = 'custom';
  saveCfg();
  syncSettingsUI();
  $('#difficultySelect').value = 'custom';
  startGame();
}

['customCols', 'customRows', 'customMines'].forEach(id => {
  $('#' + id).addEventListener('change', commitCustomSize);
});

function applySettingsToUI() {
  $('#difficultySelect').value = cfg.difficulty;
  // hold-time picker is only relevant when long-press flagging is on
  const dim = cfg.longPressFlag ? '1' : '0.4';
  $('#flagDelayRow').style.opacity = dim;
  $('#flagDelayPicker').style.opacity = dim;
  $('#flagDelayPicker').style.pointerEvents = cfg.longPressFlag ? 'auto' : 'none';
}

function syncSettingsUI() {
  $('#togQuestion').checked  = cfg.questionMarks;
  $('#togSafeFirst').checked = cfg.safeFirst;
  $('#togChord').checked     = cfg.chording;
  $('#togLongPress').checked = cfg.longPressFlag;
  $('#togKeyboard').checked  = cfg.useKeyboard;
  $$('#flagDelayPicker .strike-opt').forEach(opt => {
    opt.classList.toggle('active', +opt.dataset.val === cfg.longPressMs);
  });
  $('#customCols').value  = cfg.customCols;
  $('#customRows').value  = cfg.customRows;
  $('#customMines').value = cfg.customMines;
  const maxMines = cfg.customCols * cfg.customRows - 1;
  $('#customMines').max = maxMines;
  $('#customSizeHint').textContent =
    `${SIZE_MIN}–${SIZE_MAX} per side · 1–${maxMines} mines. Editing switches to Custom.`;
}

/* ═══════════════════════════════════════════
   PERSIST / RESTORE
═══════════════════════════════════════════ */
function saveGameState() {
  pushHistory('minesweeper-history', {
    difficulty:     cfg.difficulty,
    cols, rows, totalMines,
    mineSet:        [...mineSet],
    counts:         [...counts],
    cellState:      [...cellState],
    flagCount, revealedCount,
    firstClickDone,
    gameOver, win, explodedIdx,
    seconds,
  }, 2);
}

function restoreMinesweeper() {
  const history = loadJSON('minesweeper-history', []);
  if (!history.length) return false;
  const s = history[history.length - 1];
  if (!s || !s.cellState) return false;

  cfg.difficulty = s.difficulty || cfg.difficulty;
  cols = s.cols; rows = s.rows; totalMines = s.totalMines;
  mineSet   = new Set(s.mineSet);
  counts    = new Int8Array(s.counts);
  cellState = new Uint8Array(s.cellState);
  flagCount    = s.flagCount;
  revealedCount = s.revealedCount;
  firstClickDone = s.firstClickDone;
  gameOver  = s.gameOver;
  win       = s.win;
  explodedIdx = s.explodedIdx ?? -1;
  seconds   = s.seconds || 0;
  cursor    = null;

  $('#difficultySelect').value = cfg.difficulty;
  renderBoard(explodedIdx);
  layoutBoard(loadJSON('minesweeper-view', null) || [0.5, 0.5]);
  updateHUD();
  $('#faceBtn').textContent = win ? '😎' : gameOver ? '😵' : '🙂';
  if (!gameOver && firstClickDone) startTimer();
  if (gameOver && win) {
    setTimeout(() => $('#overlay').classList.add('show'), 100);
  } else if (gameOver && !win) {
    $('#bannerSub').textContent = `You hit a mine after ${formatTime(seconds)}. The mine you struck is in red — study the board, then start again.`;
    $('#banner').classList.add('show');
  }
  applySettingsToUI();
  return true;
}

/* ═══════════════════════════════════════════
   RESIZE
═══════════════════════════════════════════ */
// Rotation, window resize, and the loss banner taking its slice of the screen.
let areaObserved = false;
new ResizeObserver(() => {
  if (!areaObserved) { areaObserved = true; return; } // initial callback
  layoutBoard(spotAt(...viewCentre()));
  if (gameOver && !win) scrollToCell(explodedIdx);
}).observe($('#boardArea'));

// remember where we were looking, so a reload comes back to the same place
window.addEventListener('pagehide', () => {
  saveJSON('minesweeper-view', spotAt(...viewCentre()));
});

/* ═══════════════════════════════════════════
   KICK OFF
═══════════════════════════════════════════ */
if (!restoreMinesweeper()) startGame();
