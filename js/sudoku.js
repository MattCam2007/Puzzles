/* ═══════════════════════════════════════════
   SETTINGS STATE  (persisted to localStorage)
═══════════════════════════════════════════ */
const DEFAULTS = {
  size: 9,                // cells per side of the grid; a key of SudokuEngine.SIZES
  symbols: 'digits',      // what values are drawn as; a key of SudokuEngine.SYMBOLS
  cellPx: 0,              // preferred zoom on boards that need panning (0 = auto)
  inputMode: 'number',    // 'cell' | 'number'
  highlight: true,
  sameNum: true,
  highlightPencil: true,
  erasePencilMarks: true,
  showHints: true,
  showCandidates: false,
  showExcluded: false,
  checkMistakes: true,
  showMistakeDots: true,
  strikeLimit: 3,         // 0 = unlimited
  useKeyboard: true,
  showNumpad: true,
};

let cfg = Object.assign({}, DEFAULTS, loadJSON('sudoku-cfg', {}));

function saveCfg() { saveJSON('sudoku-cfg', cfg); }

const E = SudokuEngine;
if (!E.SIZES[cfg.size]) cfg.size = DEFAULTS.size;
if (!E.SYMBOLS[cfg.symbols]) cfg.symbols = DEFAULTS.symbols;

// checks live board (given + player entries) — used for candidate highlighting
function isLegalPlacement(row, col, num) {
  return !geo.peers[row * N + col].some(i => valueAt(Math.floor(i / N), i % N) === num);
}

/* ═══════════════════════════════════════════
   GAME STATE
═══════════════════════════════════════════ */
let N = 9, geo = E.geometry(9);   // side of the grid in play; its values run 1…geo.n
let puzzle, solution, playerBoard, pencilMarks;
let selected = null;      // [r,c] for cell-first
let selectedNum = null;   // number for number-first
let pencilMode = false;
let mistakes = 0;
let timerInterval = null;
let seconds = 0;
let gameOver = false;
let hintsUsed = 0;

const valueAt = (r, c) => playerBoard[r][c] || puzzle[r][c];
const noMarks = () => Array.from({length:N}, () => Array.from({length:N}, () => new Set()));
function setSize(n) { N = n; geo = E.geometry(n); }

function snapshot() {
  return {
    ts: Date.now(),
    difficulty: $('#difficultySelect').value,
    puzzle: puzzle,
    solution: solution,
    playerBoard: playerBoard,
    pencilMarks: pencilMarks.map(row => row.map(s => [...s])),
    seconds: seconds,
    mistakes: mistakes,
    hintsUsed: hintsUsed,
    gameOver: gameOver,
  };
}
// only the last snapshot is ever read back, so don't hoard big ones
function saveGameState() { pushHistory('sudoku-history', snapshot(), N > 9 ? 1 : 20); }

/* The big boards take a moment to build: say so before the page locks up. */
let buildTimer = 0;
function newGame() {
  clearTimeout(buildTimer);
  if (cfg.size < 16) { startGame(); return; }
  $('#boardArea').classList.add('building');
  buildTimer = setTimeout(startGame, 40);
}

function startGame() {
  const data = E.makePuzzle(cfg.size, $('#difficultySelect').value);
  setSize(cfg.size);
  puzzle = data.puzzle;
  solution = data.solution;
  playerBoard = puzzle.map(r => [...r]);
  pencilMarks = noMarks();
  selected = null; selectedNum = null;
  mistakes = 0; hintsUsed = 0;
  gameOver = false; seconds = 0;
  showGame();
  saveGameState();
}

/* Put the current game on screen, whether it's new or restored. */
function showGame() {
  clearInterval(timerInterval);
  $('#timer').textContent = formatTime(seconds);
  if (!gameOver) timerInterval = setInterval(tickTimer, 1000);
  $('#boardArea').classList.remove('building');
  $('#sizeSelect').value = N;
  $('#overlay').classList.remove('show');
  flushTyped(true);
  renderBoard(); renderNumpad();
  updateMistakeDots();
  applySettingsToUI();
  cellPx = 0;               // leave any overview; reopen at the playing zoom
  layoutBoard([0.5, 0.5]);
}

/* Changing size sets the current game aside; it's waiting when you come back. */
const parkedKey = n => `sudoku-game-${n}`;
function switchSize(n) {
  if (!gameOver && hasProgress()) saveJSON(parkedKey(N), snapshot());
  else localStorage.removeItem(parkedKey(N));
  cfg.size = n;
  saveCfg();
  const parked = loadJSON(parkedKey(n), null);
  if (parked && parked.puzzle) { loadSnapshot(parked); saveGameState(); }
  else newGame();
}
function hasProgress() {
  return playerBoard.some((row, r) => row.some((v, c) => v !== puzzle[r][c] || pencilMarks[r][c].size));
}

function tickTimer() {
  seconds++;
  $('#timer').textContent = formatTime(seconds);
}

/* ═══════════════════════════════════════════
   RENDERING
═══════════════════════════════════════════ */
/* One value drawn in the current symbols. CSS sizes it for wherever it lands;
   --w lets long text like XVIII shrink to fit. */
function symbolHTML(v, id = cfg.symbols) {
  const set = E.SYMBOLS[id];
  if (set.svg) return `<svg class="sym" viewBox="0 0 24 24" aria-hidden="true">${set.svg(v)}</svg>`;
  const t = set.text(v);
  return `<span class="sym" style="--w:${E.textWidth(t)}">${t}</span>`;
}
function symbolName(v) {
  const set = E.SYMBOLS[cfg.symbols];
  return set.name ? set.name(v) : set.text ? set.text(v) : String(v);
}

let cells = [];           // cell elements, row by row; holes where there's no cell (forEach skips them)
let drawn = [];           // what each one currently shows, to skip untouched cells
let builtFor = '';

function buildBoard() {
  const board = $('#board'), { br, bc } = geo;
  const tracks = (per, groups) =>
    Array(groups).fill(`repeat(${per}, var(--cell))`).join(' var(--gap) ');
  board.style.gridTemplateRows = tracks(br, N / br);
  board.style.gridTemplateColumns = tracks(bc, N / bc);
  board.style.setProperty('--br', br);
  board.style.setProperty('--bc', bc);
  board.classList.toggle('big', N > 9);
  board.innerHTML = '';
  cells = []; drawn = [];
  for (let r=0;r<N;r++) for (let c=0;c<N;c++) {
    if (!geo.isCell[r * N + c]) continue;
    const cell = document.createElement('div');
    cell.dataset.row = r; cell.dataset.col = c;
    cell.className = 'cell';
    // skip the spacer tracks between boxes (see .board in sudoku.css)
    cell.style.gridArea = `${r+1+Math.floor(r/br)} / ${c+1+Math.floor(c/bc)}`;
    cells[r * N + c] = cell;
  }
  board.append(...cells.filter(Boolean));
  // overlapping boards leave gaps in the grid, so each brings its own backdrop
  const many = geo.boards.length > 1, n = geo.n;
  board.classList.toggle('many', many);
  const line = (at, per) => at + 1 + Math.floor(at / per);
  if (many) for (const [r, c] of geo.boards) {
    const back = document.createElement('div');
    back.className = 'backdrop';
    back.style.gridArea = `${line(r, br)} / ${line(c, bc)} / ${line(r+n-1, br)+1} / ${line(c+n-1, bc)+1}`;
    board.append(back);
  }
}

function renderBoard() {
  const want = `${N} ${cfg.symbols}`;
  if (builtFor !== want) { buildBoard(); builtFor = want; }
  cells.forEach((cell, i) => {
    const r = Math.floor(i/N), c = i%N;
    const given = puzzle[r][c] !== 0, v = valueAt(r, c);
    const marks = v ? [] : [...pencilMarks[r][c]];
    cell.classList.toggle('error', cfg.checkMistakes && v !== 0 && v !== solution[r][c]);
    const key = `${given}|${v}|${marks}`;
    if (drawn[i] === key) return;
    drawn[i] = key;
    cell.classList.toggle('given', given);
    cell.innerHTML = v ? symbolHTML(v) : marks.length ? `<div class="pencil-grid">${marks.map(n =>
      `<div class="pencil-mark" data-n="${n}" style="grid-area:${Math.floor((n-1)/geo.bc)+1}/${(n-1)%geo.bc+1}">${symbolHTML(n)}</div>`
    ).join('')}</div>` : '';
    cell.title = v ? symbolName(v) : '';
  });
  applyHighlights();
}

function focusValue() {
  return selectedNum || (selected && valueAt(...selected)) || 0;
}
function applyHighlights() {
  // Both input modes share this. The number in focus is the armed one
  // (number-first), otherwise whatever is in the selected cell.
  const [sr,sc] = selected || [-1,-1];
  const focusNum = focusValue();
  const peers = new Set(selected && cfg.highlight ? geo.peers[sr * N + sc] : []);

  cells.forEach((cell, i) => {
    const r = Math.floor(i/N), c = i%N;
    const cv = valueAt(r, c);
    const isSel = r===sr && c===sc;
    const pencilHl = cfg.highlightPencil && !cv && focusNum>0 && pencilMarks[r][c].has(focusNum);
    // candidate / excluded: empty cells the armed number can / cannot go in
    const armedEmpty = !cv && selectedNum!==null;
    const legal = armedEmpty && isLegalPlacement(r, c, selectedNum);

    cell.classList.toggle('selected', isSel);
    cell.classList.toggle('peer', peers.has(i));
    cell.classList.toggle('same-number', cfg.sameNum && focusNum>0 && cv===focusNum);
    cell.classList.toggle('pencil-hl', pencilHl);
    cell.classList.toggle('candidate', cfg.showCandidates && legal);
    cell.classList.toggle('excluded', cfg.showExcluded && armedEmpty && !legal);
    if (!cv) $$('.pencil-mark', cell).forEach(m => m.classList.toggle('match', pencilHl && +m.dataset.n===focusNum));
  });
  drawMinimap();
}

function renderNumpad() {
  const numpad = $('#numpad');
  numpad.innerHTML = '';
  $('#keypad').dataset.size = N;
  const counts = Array(geo.n+1).fill(0);
  for (let r=0;r<N;r++) for (let c=0;c<N;c++) {
    const v = valueAt(r, c);
    if (v) counts[v]++;
  }
  for (let n=1;n<=geo.n;n++) {
    const btn = document.createElement('div');
    btn.className = 'num-btn';
    if (cfg.inputMode==='number' && selectedNum===n) btn.classList.add('num-selected');
    btn.innerHTML = symbolHTML(n);
    btn.title = symbolName(n);
    const badge = document.createElement('span');
    badge.className = 'count-badge';
    badge.textContent = counts[n] > 0 ? counts[n] : '';
    btn.appendChild(badge);
    if (counts[n]>=geo.each) btn.classList.add('completed-num');
    btn.addEventListener('pointerdown', () => handleNumTap(n));
    numpad.appendChild(btn);
  }
}

function updateMistakeDots() {
  const limit = cfg.strikeLimit;
  const wrap = $('#mistakesIndicator');
  wrap.innerHTML = '';
  if (limit === 3 || limit === 5) {
    for (let i=1;i<=limit;i++) {
      const dot = document.createElement('div');
      dot.className = 'mistake-dot' + (i<=mistakes ? ' used' : '');
      wrap.appendChild(dot);
    }
  } else {
    const span = document.createElement('span');
    span.className = 'mistake-count';
    span.textContent = limit === 10 ? `${mistakes}/10` : `${mistakes}`;
    wrap.appendChild(span);
  }
}

/* ═══════════════════════════════════════════
   INTERACTION — CELL & NUMBER TAPS
═══════════════════════════════════════════ */
function handleCellTap(r, c) {
  if (gameOver) return;

  if (cfg.inputMode === 'number') {
    // number-first: if a number is armed, fill/pencil this cell
    if (selectedNum !== null) {
      placeNumber(r, c, selectedNum);
    }
    // also select the cell for highlighting
    selected = [r, c];
    applyHighlights();
    return;
  }

  // cell-first
  selected = [r, c];
  applyHighlights();
}

function handleNumTap(n) {
  if (gameOver) return;

  if (cfg.inputMode === 'number') {
    if (selectedNum === n) {
      // tapping the same number deselects it
      selectedNum = null;
    } else {
      // switching to a new number — clear any lingering cell selection
      // so the new number doesn't fire into the last-touched cell
      selectedNum = n;
      selected = null;
    }
    renderNumpad();
    applyHighlights();
    return;
  }

  // cell-first: need selected cell
  if (!selected) return;
  placeNumber(selected[0], selected[1], n);
}

function placeNumber(r, c, n) {
  if (puzzle[r][c] !== 0) return; // given

  if (pencilMode) {
    if (playerBoard[r][c] !== 0) return;
    const marks = pencilMarks[r][c];
    if (marks.has(n)) marks.delete(n); else marks.add(n);
    renderBoard(); saveGameState(); return;
  }

  // toggle off if same
  if (playerBoard[r][c] === n) {
    playerBoard[r][c] = 0;
  } else {
    playerBoard[r][c] = n;
    pencilMarks[r][c].clear();
    if (cfg.erasePencilMarks) clearAffectedPencilMarks(r, c, n);

    if (cfg.checkMistakes && n !== solution[r][c]) {
      mistakes++;
      updateMistakeDots();
      const lim = cfg.strikeLimit;
      if (lim > 0 && mistakes >= lim) { endGame(false); saveGameState(); return; }
    }
  }
  renderBoard(); renderNumpad(); checkWin(); saveGameState();
}

function clearAffectedPencilMarks(row, col, num) {
  for (const i of geo.peers[row * N + col]) pencilMarks[Math.floor(i/N)][i%N].delete(num);
}

function eraseCell() {
  if (gameOver) return;
  const target = selected;
  if (!target) return;
  const [r,c] = target;
  if (puzzle[r][c] !== 0) return;
  if (pencilMode) pencilMarks[r][c].clear();
  else { playerBoard[r][c]=0; pencilMarks[r][c].clear(); }
  renderBoard(); renderNumpad(); saveGameState();
}

function giveHint() {
  if (gameOver || !cfg.showHints) return;
  const candidates = [];
  for (let r=0;r<N;r++) for (let c=0;c<N;c++)
    if (puzzle[r][c]===0 && playerBoard[r][c]!==solution[r][c]) candidates.push([r,c]);
  if (!candidates.length) return;
  let target = null;
  if (selected) {
    const [sr,sc]=selected;
    if (candidates.find(([r,c])=>r===sr&&c===sc)) target=[sr,sc];
  }
  if (!target) target = candidates[Math.floor(Math.random()*candidates.length)];
  const [r,c]=target;
  playerBoard[r][c]=solution[r][c];
  pencilMarks[r][c].clear();
  clearAffectedPencilMarks(r,c,solution[r][c]);
  hintsUsed++; selected=[r,c];
  scrollToCell(r, c);
  renderBoard(); renderNumpad(); checkWin(); saveGameState();
}

function checkWin() {
  for (let r=0;r<N;r++) for (let c=0;c<N;c++)
    if (playerBoard[r][c]!==solution[r][c]) return;
  endGame(true);
}

function endGame(won) {
  gameOver=true; clearInterval(timerInterval);
  const ts = formatTime(seconds);
  $('#overlayTitle').textContent = won ? '🎉 Solved!' : '💀 Game Over';
  $('#overlayMsg').textContent = won
    ? `Finished in ${ts} with ${mistakes} mistake${mistakes!==1?'s':''} and ${hintsUsed} hint${hintsUsed!==1?'s':''}.`
    : `You hit the ${cfg.strikeLimit}-strike limit. Better luck next time!`;
  $('#overlay').classList.add('show');
}

/* ═══════════════════════════════════════════
   SETTINGS → UI
═══════════════════════════════════════════ */
function applySettingsToUI() {
  // mode toggle button
  const modeBtn = $('#modeToggleBtn');
  if (cfg.inputMode === 'number') {
    modeBtn.textContent = 'Num First'; modeBtn.classList.add('mode-numfirst');
  } else {
    modeBtn.textContent = 'Cell First'; modeBtn.classList.remove('mode-numfirst');
  }

  // pencil toggle button
  const pencilBtn = $('#notesBtn');
  pencilBtn.textContent = pencilMode ? '🔹 Pencil' : '✏️ Normal';
  pencilBtn.classList.toggle('active', pencilMode);

  // mistakes dots visibility
  const mwrap = $('#mistakesWrap');
  mwrap.style.display = (cfg.showMistakeDots && cfg.checkMistakes) ? 'flex' : 'none';

  // hints button
  $('#hintBtn').classList.toggle('hidden', !cfg.showHints);

  // numpad visibility
  $('#keypad').classList.toggle('numpad-hidden', !cfg.showNumpad);

  // strike rows in settings
  const needsStrikes = cfg.checkMistakes;
  $('#mistakeDotsRow').style.opacity = needsStrikes ? '1' : '0.4';
  $('#strikeRow').style.opacity = needsStrikes ? '1' : '0.4';
  $('#strikePicker').style.opacity = needsStrikes ? '1' : '0.4';
}

function syncSettingsUI() {
  buildSymbolPicker();
  $('#togHighlight').checked = cfg.highlight;
  $('#togSameNum').checked = cfg.sameNum;
  $('#togHighlightPencil').checked = cfg.highlightPencil;
  $('#togErasePencilMarks').checked = cfg.erasePencilMarks;
  $('#togHints').checked = cfg.showHints;
  $('#togCandidates').checked = cfg.showCandidates;
  $('#togExcluded').checked = cfg.showExcluded;
  $('#togCheckMistakes').checked = cfg.checkMistakes;
  $('#togMistakeDots').checked = cfg.showMistakeDots;
  $('#togKeyboard').checked = cfg.useKeyboard;
  $('#togNumpad').checked = cfg.showNumpad;

  $('#segCell').classList.toggle('active', cfg.inputMode==='cell');
  $('#segNumber').classList.toggle('active', cfg.inputMode==='number');

  $$('.strike-opt').forEach(opt => {
    opt.classList.toggle('active', +opt.dataset.val === cfg.strikeLimit);
  });
}

/* Symbols are only how values are drawn, so changing them mid-game is safe. */
function buildSymbolPicker() {
  const sample = [1, 2, 6];
  $('#symbolPicker').innerHTML = Object.entries(E.SYMBOLS).map(([id, set]) => `
    <div class="pick-row${id === cfg.symbols ? ' selected' : ''}" data-symbols="${id}">
      <span class="symbol-sample">${sample.map(v => symbolHTML(v, id)).join('')}</span>
      <span><span class="setting-name">${set.label}</span><span class="setting-desc">${set.desc}</span></span>
      <span class="pick-check">✓</span>
    </div>`).join('');
}
$('#symbolPicker').addEventListener('click', e => {
  const row = e.target.closest('[data-symbols]');
  if (!row) return;
  cfg.symbols = row.dataset.symbols;
  saveCfg();
  buildSymbolPicker(); renderBoard(); renderNumpad();
});

/* Settings panel open/close and its wiring are shared (see js/theme.js).
   syncSettingsUI() below is invoked automatically when the panel opens. */

/* ── toggle listeners ── */
function onToggle(id, key, extra) {
  $('#'+id).addEventListener('change', e => {
    cfg[key] = e.target.checked;
    saveCfg(); applySettingsToUI();
    if (extra) extra();
    renderBoard(); renderNumpad(); updateMistakeDots();
  });
}
onToggle('togHighlight','highlight');
onToggle('togSameNum','sameNum');
onToggle('togHighlightPencil','highlightPencil');
onToggle('togErasePencilMarks','erasePencilMarks');
onToggle('togHints','showHints');
onToggle('togCandidates','showCandidates');
onToggle('togExcluded','showExcluded');
onToggle('togCheckMistakes','checkMistakes');
onToggle('togMistakeDots','showMistakeDots');
onToggle('togKeyboard','useKeyboard');
onToggle('togNumpad','showNumpad', () => layoutBoard(spotAt(...viewCentre())));

/* input mode seg */
$('#segCell').addEventListener('click', () => {
  cfg.inputMode='cell'; selectedNum=null; saveCfg();
  syncSettingsUI(); applySettingsToUI(); renderBoard(); renderNumpad();
});
$('#segNumber').addEventListener('click', () => {
  cfg.inputMode='number'; selected=null; saveCfg();
  syncSettingsUI(); applySettingsToUI(); renderBoard(); renderNumpad();
});

/* strike opts */
$$('.strike-opt').forEach(opt => {
  opt.addEventListener('click', () => {
    cfg.strikeLimit = +opt.dataset.val;
    saveCfg(); syncSettingsUI(); updateMistakeDots();
  });
});

/* ═══════════════════════════════════════════
   MAIN BUTTONS
═══════════════════════════════════════════ */
$('#newGameBtn').addEventListener('click', newGame);
$('#sizeSelect').innerHTML = Object.entries(E.SIZES)
  .sort(([, a], [, b]) => !!a.label - !!b.label)     // named layouts after the plain sizes
  .map(([n, s]) => `<option value="${n}">${s.label || `${n}×${n}`}</option>`).join('');
$('#sizeSelect').addEventListener('change', e => switchSize(+e.target.value));
// an untouched board has nothing to lose, so apply the new difficulty at once
$('#difficultySelect').addEventListener('change', () => { if (!hasProgress()) newGame(); });
$('#clearBtn').addEventListener('click', clearPuzzle);

function clearPuzzle() {
  if (gameOver) return;
  playerBoard = puzzle.map(r => r.map(v => v));
  pencilMarks = noMarks();
  mistakes = 0;
  selected = null;
  selectedNum = null;
  updateMistakeDots();
  renderBoard();
  renderNumpad();
  saveGameState();
}


$('#overlayBtn').addEventListener('click', newGame);
$('#eraseBtn').addEventListener('click', eraseCell);
$('#hintBtn').addEventListener('click', giveHint);

function setPencilMode(on) {
  pencilMode = on;
  const btn = $('#notesBtn');
  btn.textContent = on ? '🔹 Pencil' : '✏️ Normal';
  btn.classList.toggle('active', on);
}

$('#notesBtn').addEventListener('click', () => setPencilMode(!pencilMode));

$('#modeToggleBtn').addEventListener('click', () => {
  cfg.inputMode = cfg.inputMode === 'cell' ? 'number' : 'cell';
  if (cfg.inputMode === 'number') selected = null; else selectedNum = null;
  saveCfg();
  syncSettingsUI(); applySettingsToUI(); renderBoard(); renderNumpad();
});

/* ═══════════════════════════════════════════
   KEYBOARD
═══════════════════════════════════════════ */
/* On big boards "1" might be the start of "12": wait a beat for the rest. */
let typed = '', typedTimer = 0;
function flushTyped(discard) {
  clearTimeout(typedTimer);
  const v = +typed;
  typed = '';
  if (v && !discard) handleNumTap(v);
}
function typeDigit(d) {
  clearTimeout(typedTimer);
  typed = +(typed + d) > geo.n ? d : typed + d;
  const v = +typed;
  if (!v || v > geo.n) { typed = ''; return; }
  if (v * 10 > geo.n) flushTyped();
  else typedTimer = setTimeout(flushTyped, 600);
}

document.addEventListener('keydown', e => {
  if (shouldIgnoreGameKeys(e)) return;
  if (!cfg.useKeyboard || gameOver || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key>='0' && e.key<='9') { typeDigit(e.key); return; }
  flushTyped();
  if (gameOver) return;           // that number was the last strike, or the win
  if (e.key==='Backspace'||e.key==='Delete') { eraseCell(); return; }
  if (cfg.symbols === 'letters' && /^[a-z]$/i.test(e.key)) {
    const v = e.key.toUpperCase().charCodeAt(0) - 64;
    if (v <= geo.n) { handleNumTap(v); return; }
  }
  if (e.key==='p'||e.key==='P'||(e.key===' ' && !e.target.closest('button, a'))) {
    setPencilMode(!pencilMode);
    e.preventDefault();
    return;
  }
  // arrow navigation (cell-first only)
  if (cfg.inputMode==='cell' && selected) {
    const [dr,dc] = { ArrowUp:[-1,0], ArrowDown:[1,0], ArrowLeft:[0,-1], ArrowRight:[0,1] }[e.key] || [0,0];
    if (!dr && !dc) return;
    let [r,c]=selected;
    do { r+=dr; c+=dc; } while (r>=0 && r<N && c>=0 && c<N && !geo.isCell[r*N+c]);   // hop over gaps
    if (r<0 || r>=N || c<0 || c>=N) return;
    selected=[r,c]; applyHighlights(); scrollToCell(r, c); e.preventDefault();
  }
});

function restoreSudoku() {
  const history = loadJSON('sudoku-history', []);
  const s = history[history.length - 1];
  if (!s || !s.puzzle || !E.SIZES[s.puzzle.length]) return false;
  loadSnapshot(s);
  return true;
}

function loadSnapshot(s) {
  setSize(s.puzzle.length);
  cfg.size = N;
  puzzle = s.puzzle;
  solution = s.solution;
  playerBoard = s.playerBoard;
  pencilMarks = s.pencilMarks.map(row => row.map(a => new Set(a)));
  seconds = s.seconds || 0;
  mistakes = s.mistakes || 0;
  hintsUsed = s.hintsUsed || 0;
  gameOver = s.gameOver || false;
  selected = null; selectedNum = null; pencilMode = false;
  if (s.difficulty) $('#difficultySelect').value = s.difficulty;
  showGame();
  if (gameOver) {
    const won = playerBoard.every((row, r) => row.every((v, c) => v === solution[r][c]));
    endGame(won);                  // re-fills title/message and shows overlay
  }
}

/* ═══════════════════════════════════════════
   BOARD VIEW  (fit, pan, zoom, mini-map)

   Same behaviour as Minesweeper's: a board that fits at a playable cell size
   is shown whole. Anything bigger opens at a thumb-sized cell and pans inside
   #boardWrap (native scrolling), with a mini-map for orientation.
═══════════════════════════════════════════ */
const PLAYABLE_CELL = 26;   // fit at least this big → no panning needed
const COMFY_CELL    = 44;   // default zoom when panning is needed
const MAX_FIT       = 72;   // a small board on a big screen stops growing here
const MAX_ZOOM      = 120;  // far enough in to read 25 pencil marks
const TAPPABLE_CELL = 18;   // below this a touch zooms in instead of playing

let fitCell = 0;            // largest cell that shows the whole board
let cellPx  = 0;            // current cell size
let zoomAnim = 0;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const panning = () => !$('#minimap').hidden;
const gapFor = cell => cell < TAPPABLE_CELL ? 1 : clamp(cell * .05, 2, 4);

/* Gaps along an axis: both edges, between tracks, and the spacer tracks. */
function computeFit() {
  const area = $('#boardArea');
  const across = N + 2 * (N / geo.bc) - 1, down = N + 2 * (N / geo.br) - 1;
  for (let px = MAX_FIT; px > 4; px -= 0.5) {
    if (px * N + across * gapFor(px) <= area.clientWidth &&
        px * N + down * gapFor(px) <= area.clientHeight) return px;
  }
  return 4;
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
  const area = $('#boardArea');
  const inOverview = cellPx > 0 && cellPx <= fitCell && cellPx < TAPPABLE_CELL;
  // controls go beside the board on short screens, and for big boards on wide ones
  const wide = innerWidth >= 640 && innerWidth > innerHeight;
  document.body.classList.toggle('side', wide && (N > 9 || innerHeight < 600));
  document.body.classList.toggle('big-board', N > 9);

  area.classList.remove('hug');            // measure all the room there is
  $('#minimap').hidden = $('#zoomBtn').hidden = true;
  fitCell = computeFit();
  if (N > 9 && fitCell < PLAYABLE_CELL) {
    $('#minimap').hidden = $('#zoomBtn').hidden = false;
    drawMinimap();
    fitCell = computeFit();
    setCell(inOverview ? fitCell : Math.max(fitCell, cfg.cellPx || COMFY_CELL));
  } else {
    setCell(fitCell);
    area.classList.add('hug');             // keep the keypad close to the board
  }
  putSpot(spot, ...viewCentre());
}

/* Remember a deliberate zoom, unless it's only an overview of a huge board. */
function rememberZoom() {
  if (!panning() || cellPx < TAPPABLE_CELL) return;
  cfg.cellPx = cellPx;
  saveCfg();
}
function closeUpCell() {
  return cfg.cellPx > fitCell ? cfg.cellPx : Math.max(COMFY_CELL, fitCell);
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
$('#zoomBtn').addEventListener('click', () => {
  zoomTo(cellPx > fitCell ? fitCell : closeUpCell(), ...viewCentre());
});

/* ── pinch ── one finger pans natively; two are ours */
let pinch = null;
let pinched = false;        // swallow the click that can trail a pinch
let lastPointerType = 'mouse';

function touchInfo(e) {
  const [a, b] = e.touches;
  return {
    dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
  };
}
$('#boardWrap').addEventListener('touchstart', e => {
  if (e.touches.length !== 2 || !panning()) return;
  if (e.cancelable) e.preventDefault();
  cancelAnimationFrame(zoomAnim);
  pinched = true;
  const t = touchInfo(e);
  pinch = { dist: t.dist, cell: cellPx, spot: spotAt(t.x, t.y) };
}, { passive: false });
$('#boardWrap').addEventListener('touchmove', e => {
  if (!pinch || e.touches.length !== 2) return;
  if (e.cancelable) e.preventDefault();
  const t = touchInfo(e);
  setCell(clamp(pinch.cell * t.dist / pinch.dist, fitCell, MAX_ZOOM));
  putSpot(pinch.spot, t.x, t.y);
}, { passive: false });
function endPinch() {
  if (!pinch) return;
  pinch = null;
  rememberZoom();
}
$('#boardWrap').addEventListener('touchend', endPinch);
$('#boardWrap').addEventListener('touchcancel', endPinch);

/* trackpad pinch / ctrl+wheel */
$('#boardWrap').addEventListener('wheel', e => {
  if (!e.ctrlKey || !panning()) return;
  e.preventDefault();
  const spot = spotAt(e.clientX, e.clientY);
  setCell(clamp(cellPx * Math.exp(-e.deltaY * 0.01), fitCell, MAX_ZOOM));
  putSpot(spot, e.clientX, e.clientY);
  rememberZoom();
}, { passive: false });

/* ── taps ── click, not pointerdown, so dragging the board never plays a cell */
$('#board').addEventListener('pointerdown', e => { lastPointerType = e.pointerType; pinched = false; });
$('#board').addEventListener('click', e => {
  if (pinched) { pinched = false; return; }
  if (panning() && lastPointerType !== 'mouse' && cellPx < TAPPABLE_CELL) {
    zoomTo(closeUpCell(), e.clientX, e.clientY);
    return;
  }
  const cell = e.target.closest('.cell');
  if (cell) handleCellTap(+cell.dataset.row, +cell.dataset.col);
});

/* ── mini-map ── also shows where the number in focus already is */
function drawMinimap() {
  if (!panning()) return;
  const canvas = $('#minimapCanvas'), ctx = canvas.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const colour = name => css.getPropertyValue(name);
  const empty = colour('--surface3'), filled = colour('--text-muted');
  const match = colour('--accent2'), wrong = colour('--error');
  const k = 4, sep = 2, focusNum = focusValue();      // canvas px per cell, between boxes
  canvas.width  = N * k + (N / geo.bc - 1) * sep;
  canvas.height = N * k + (N / geo.br - 1) * sep;
  for (let r=0;r<N;r++) for (let c=0;c<N;c++) {
    if (!geo.isCell[r * N + c]) continue;
    const v = valueAt(r, c);
    ctx.fillStyle = !v ? empty : cfg.checkMistakes && v !== solution[r][c] ? wrong
      : v === focusNum ? match : filled;
    ctx.fillRect(c * k + Math.floor(c / geo.bc) * sep, r * k + Math.floor(r / geo.br) * sep, k, k);
  }
}
function syncMinimapView() {
  if (!panning()) return;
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

function scrollToCell(r, c) {
  cells[r * N + c].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/* kick off */
window.addEventListener('resize', () => layoutBoard(spotAt(...viewCentre())));
if (!restoreSudoku()) startGame();
