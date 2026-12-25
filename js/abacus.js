/* ═══════════════════════════════════════════
   ENGINE — pure logic lives in js/abacus-engine.js (loaded before this
   file). This module is the DOM/UI layer only.
═══════════════════════════════════════════ */
const E = AbacusEngine;

/* ═══════════════════════════════════════════
   SETTINGS STATE  (persisted to localStorage)
═══════════════════════════════════════════ */
const DEFAULTS = {
  difficulty:   'easy',
  mode:         'practice',   // see E.MODES
  working:      'numbers',    // numbers | digits | answer — how much of the working must be shown
  requireCheck: false,        // false = auto-advance the moment the abacus is right
  style:        'soroban',    // see E.STYLES
  rods:         'auto',       // 'auto' = as many as fit with finger-sized beads, or a number
  coach:        true,         // explain the next move in coached modes
  lesson:       null,         // Learn mode: id of the current lesson
  flashMs:      2000,         // Flash mode: time each number stays up
  frame:        'theme',      // see E.FRAMES
  beadShape:    'auto',       // Phase 5 appearance axis
  beadMaterial: 'themed',     // Phase 5 appearance axis
  ops:          { add: true, sub: true, mul: false, div: false },
  chainLen:     2,            // operands per question: 2 = a+b, 4 = a+b+c+d
  trialSecs:    60,
  showReadout:  true,
  showLabels:   true,
  autoClear:    true,
  quarterWire:  false,         // decorative-only schoty quarter-kopek wire; opt-in
};

let cfg = Object.assign({}, DEFAULTS, E.migrateCfg(loadJSON('abacus-cfg', {})));
cfg.ops = Object.assign({}, DEFAULTS.ops, cfg.ops || {});
function saveCfg() { saveJSON('abacus-cfg', cfg); }

/* ═══════════════════════════════════════════
   GAME STATE
═══════════════════════════════════════════ */
let rodState = [];      // vertical: [{h, e}] active-bead counts; rows: [count]
let beadRefs = [];      // DOM refs, same shape as rodState
let rodEls = [];         // DOM refs to each rod/row container (for pointer geometry)
let unitPx = 30;         // px per abstract unit; kept in sync with --u by fitAbacus()
let question = null;    // E.makeQuestion() shape, or { read, answer, choices, text }
let track = [];         // totals the player must reach, in order (E.buildTrack)
let trackIdx = 0;       // which of them is next
let subIdx = 0;         // coach only: sub-step of the current entry (× and ÷)
let assisted = false;   // a move was played for the user — question doesn't score
let hintKey = null;     // board state the Hint button last explained
let lessonIdx = 0;      // Learn: task within the current lesson
let flashing = false;   // Flash: numbers are still being shown
let flashTimer = null;
let solved = 0;
let seconds = 0;        // count-up timer (practice mode)
let trialLeft = 0;      // countdown remaining (trial)
let trialRunning = false;
let timerInterval = null;
let flowTimer = null;   // debounce for auto-check confirmation
let advanceTimer = null; // debounce for practice-mode correct-answer advance (D1 fix)
let gameOver = false;   // trial ended
let checking = false;   // practice: correct-flash in progress

function fmt(n) { return n.toLocaleString('en-US'); }

/* ── layout-aware style ──
   The board may show fewer/more rods than the style's traditional count and
   taller beads (E.fitLayout), so everything below reads the style through
   curS(), and passes curMap() to engine functions that look styles up. */
let lay = null;   // { style, S, unit }

function measureLayout(value) {
  const box = $('#board').getBoundingClientRect();
  let digits = E.digitsFor(value || 0, cfg.style);
  if (question && question.steps) digits = Math.max(digits, E.digitsFor(E.questionPeak(question), cfg.style));
  if (box.width < 4 || box.height < 4) {
    return { style: cfg.style, S: Object.assign({}, E.STYLES[cfg.style]), unit: unitPx };
  }
  const fit = E.fitLayout(cfg.style, box.width - 2, box.height - 2,
    { rods: cfg.rods, minRods: digits, min: FIT_OPTS.min, max: FIT_OPTS.max });
  return { style: cfg.style, S: fit.S, unit: fit.unit };
}
function layout() {
  if (!lay || lay.style !== cfg.style) lay = measureLayout(0);
  return lay;
}
function curS() { return layout().S; }
function curMap() { return { [cfg.style]: curS() }; }

function freshState() { return E.freshState(cfg.style, curMap()); }
function abacusValue() { return E.abacusValue(rodState, cfg.style, { [cfg.style]: Object.assign({}, curS(), { rods: rodState.length }) }); }
function maxBoardValue() { return E.maxBoardValue(cfg.style, curMap()); }
function stateFor(n) { return E.setValue(n, cfg.style, curMap()); }
function placeLabel(rodIdx, S) { return E.placeLabel(rodIdx, S); }

/* ═══════════════════════════════════════════
   BOARD BUILD + RENDER
   All geometry is expressed as calc(var(--u) * n) strings, where n is
   an abstract-unit multiplier from E.STYLES and --u (px per unit) is
   the single value fitAbacus() updates on resize. Because every size
   and position is a live calc() expression, resizing never requires
   rebuilding the DOM — only the --u custom property changes.
═══════════════════════════════════════════ */
function el(cls) { const d = document.createElement('div'); d.className = cls; return d; }
function u(units) { return `calc(var(--u) * ${units})`; }

/* D4 fix: beads were plain unfocusable <div>s — invisible to assistive
   tech and keyboard users. Every bead is now a real toggle button
   (tabindex, role, aria-pressed); Enter/Space fire the same
   prefix-toggle logic as a tap. Descriptive aria-label text is filled
   in live by renderBeads(), since it depends on current state. */
function makeBeadAccessible(b, onActivate) {
  b.tabIndex = 0;
  b.setAttribute('role', 'button');
  b.addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || boardLocked()) return;
    e.preventDefault();
    onActivate();
  });
}

/* Decorative-only schoty detail: real Russian schoty often carried a
   short partial wire with 4 beads for quarter-kopeks, alongside the
   full 10-bead decimal wires. Purely cosmetic — these beads are static
   (not wired to rodState/abacusValue, no pointer/keyboard handlers) and
   opt-in via cfg.quarterWire (default off) so it can never affect the
   board's fitted size in the default experience. Rendered at a reduced
   height so it's unlikely to visibly clip even when added on top of an
   already-tight fit. */
function buildQuarterWire(S, wUnits) {
  const row = el('srow quarter-wire');
  row.style.width = u(wUnits);
  row.style.height = u(S.rowH * 0.55);
  row.appendChild(el('wire'));

  const lab = el('row-label');
  lab.textContent = '¼';
  lab.style.left = u(-S.labelW);
  lab.style.width = u(S.labelW - 0.2);
  row.appendChild(lab);

  for (let i = 0; i < 4; i++) {
    const b = el('bead decorative');
    b.style.width = u(S.beadW * 0.6);
    b.style.height = u(S.beadH * 0.6);
    b.style.left = u(i * S.beadW * 0.7);
    row.appendChild(b);
  }
  return row;
}

function buildAbacus() {
  applyLayout(measureLayout(rodState.length ? abacusValue() : 0));
  const S = curS();
  if (rodState.length !== S.rods) rodState = E.resizeState(rodState, S.rods, S);
  const board = $('#board');
  board.dataset.abacus = cfg.style;
  board.dataset.frame = cfg.frame;
  board.dataset.beadShape = E.resolveBeadShape(cfg.style, cfg.beadShape);
  board.dataset.beadMaterial = cfg.beadMaterial;
  board.classList.toggle('no-labels', !cfg.showLabels);
  board.innerHTML = '';
  beadRefs = [];
  rodEls = [];
  keyCursor = null; // rebuilt DOM invalidates any previous rod-cursor index

  const ab = el('abacus ' + (S.kind === 'vertical' ? 'vertical' : 'rows'));
  ab.style.borderWidth = u(S.frame);
  ab.style.padding = `${u(S.padY)} ${u(S.padX)}`;

  if (S.kind === 'vertical') {
    const heavenUnits = E.heavenZone(S);
    const earthUnits = (S.earth + 1) * S.beadH;
    const rodUnits = heavenUnits + S.beamH + earthUnits;
    for (let r = 0; r < S.rods; r++) {
      const rod = el('rod');
      rod.style.width = u(S.rodW);
      rod.style.height = u(rodUnits);
      rod.appendChild(el('wire'));

      const beam = el('beam-seg');
      beam.style.top = u(heavenUnits);
      beam.style.height = u(S.beamH);
      beam.textContent = placeLabel(r, S);
      rod.appendChild(beam);

      const refs = { h: [], e: [] };
      for (let i = 0; i < S.heaven; i++) {
        const b = el('bead');
        b.style.width = u(S.beadW);
        b.style.height = u(S.beadH);
        makeBeadAccessible(b, () => {
          const st = rodState[r];
          st.h = (i < st.h) ? i : i + 1;
          onBeadMoved();
        });
        refs.h.push(b);
        rod.appendChild(b);
      }
      for (let i = 0; i < S.earth; i++) {
        const b = el('bead');
        b.style.width = u(S.beadW);
        b.style.height = u(S.beadH);
        makeBeadAccessible(b, () => {
          const st = rodState[r];
          st.e = (i < st.e) ? i : i + 1;
          onBeadMoved();
        });
        refs.e.push(b);
        rod.appendChild(b);
      }
      beadRefs.push(refs);
      rodEls.push(rod);
      wireRodPointerEvents(rod, r);
      ab.appendChild(rod);
    }
  } else {
    const wUnits = (S.beads + 1) * S.beadW; // +1 slot reserved for the inactive-cluster gap
    ab.style.paddingLeft = u(S.padX + S.labelW);
    for (let r = 0; r < S.rods; r++) {
      const row = el('srow');
      row.style.width = u(wUnits);
      row.style.height = u(S.rowH);
      row.appendChild(el('wire'));

      const lab = el('row-label');
      lab.textContent = placeLabel(r, S);
      lab.style.left = u(-S.labelW);
      lab.style.width = u(S.labelW - 0.2);
      row.appendChild(lab);

      const refs = [];
      for (let i = 0; i < S.beads; i++) {
        // contrast beads let you spot 4|5 at a glance
        const b = el('bead' + ((S.alt || []).includes(i) ? ' alt' : ''));
        b.style.width = u(S.beadW * 0.86);
        b.style.height = u(S.beadH);
        makeBeadAccessible(b, () => {
          rodState[r] = (i < rodState[r]) ? i : i + 1;
          onBeadMoved();
        });
        refs.push(b);
        row.appendChild(b);
      }
      beadRefs.push(refs);
      rodEls.push(row);
      wireRodPointerEvents(row, r);
      ab.appendChild(row);
    }
    if (cfg.style === 'schoty' && cfg.quarterWire) ab.appendChild(buildQuarterWire(S, wUnits));
  }
  board.appendChild(ab);
  renderBeads();
}

function setBeadA11y(b, active, label) {
  b.classList.remove('hint');
  b.classList.toggle('set', active);
  b.setAttribute('aria-pressed', active ? 'true' : 'false');
  b.setAttribute('aria-label', label);
}

function renderBeads() {
  const S = curS();
  if (S.kind === 'vertical') {
    const heavenUnits = E.heavenZone(S);
    const earthTopUnits = heavenUnits + S.beamH;
    for (let r = 0; r < S.rods; r++) {
      const st = rodState[r], refs = beadRefs[r];
      const place = placeLabel(r, S);
      const digit = st.h * 5 + st.e;
      refs.h.forEach((b, i) => {
        // heaven bead i (0 = nearest beam): active rests on the beam
        const topUnits = i < st.h ? heavenUnits - (i + 1) * S.beadH : heavenUnits - (i + 2) * S.beadH;
        b.style.top = u(topUnits);
        setBeadA11y(b, i < st.h,
          `${place} rod reads ${digit}. Heaven bead ${i + 1} of ${S.heaven}, ${i < st.h ? 'active' : 'inactive'}.`);
      });
      refs.e.forEach((b, i) => {
        const topUnits = i < st.e ? earthTopUnits + i * S.beadH : earthTopUnits + (i + 1) * S.beadH;
        b.style.top = u(topUnits);
        setBeadA11y(b, i < st.e,
          `${place} rod reads ${digit}. Earth bead ${i + 1} of ${S.earth}, ${i < st.e ? 'active' : 'inactive'}.`);
      });
    }
  } else {
    const wUnits = (S.beads + 1) * S.beadW; // +1 slot reserved for the inactive-cluster gap
    for (let r = 0; r < S.rods; r++) {
      const place = placeLabel(r, S);
      beadRefs[r].forEach((b, i) => {
        const leftUnits = i < rodState[r] ? i * S.beadW : wUnits - (S.beads - i) * S.beadW;
        b.style.left = u(leftUnits);
        setBeadA11y(b, i < rodState[r],
          `${place} rod reads ${rodState[r]}. Bead ${i + 1} of ${S.beads}, ${i < rodState[r] ? 'active' : 'inactive'}.`);
      });
    }
  }
}

/* ═══════════════════════════════════════════
   RESPONSIVE FIT
   Measures #board's own box (sized purely by flex allocation — see
   css/abacus.css — never by its own content) and sets --u (px per
   abstract unit) so the abacus fills it without overflowing on either
   axis. A 2px safety margin absorbs sub-pixel rounding. Only the CSS
   variable changes on resize — every bead/rod/frame size is already a
   calc(var(--u) * n) expression, so a DOM rebuild is needed only when
   the number of rods or the bead height changes (E.fitLayout).
═══════════════════════════════════════════ */
const FIT_OPTS = { min: 9, max: 46 };

function applyLayout(next) {
  lay = next;
  unitPx = next.unit;
  $('#board').style.setProperty('--u', unitPx + 'px');
  updateRotateHint();
}

/* Resize: usually only --u changes. The DOM is rebuilt only when the new
   space calls for a different number of rods or taller beads. */
function fitAbacus() {
  if (drag) { fitAfterDrag = true; return; } // rods must not move under a finger
  const old = curS();
  const next = measureLayout(abacusValue());
  if (next.S.rods !== old.rods || next.S.beadH !== old.beadH) { buildAbacus(); refreshCoach(); }
  else applyLayout(next);
}
/* Portrait follow-up: rather than blocking portrait outright, show a
   small dismissible hint suggesting landscape when the board has been
   squeezed all the way down to the minimum legible unit — meaning
   there's real room to gain by rotating. Only makes sense to suggest
   when the viewport actually IS narrower than it is tall. Dismissal
   is remembered (once you know, you know). */
function updateRotateHint() {
  const hint = $('#rotateHint');
  if (!hint) return;
  const clamped = unitPx <= FIT_OPTS.min + 0.5;
  const isPortrait = window.innerHeight > window.innerWidth;
  const dismissed = localStorage.getItem('abacus-rotate-hint-dismissed') === '1';
  hint.classList.toggle('show', clamped && isPortrait && !dismissed);
}

/* ═══════════════════════════════════════════
   KINETIC BEADS
   Beads keep the original tap-to-toggle interaction and add real
   finger/mouse dragging on top: a pointerdown on a rod/row starts
   tracking a single bead group (heaven, earth, or the whole schoty
   row); pointermove feeds the live pointer position through the pure
   physics in js/abacus-engine.js (shovePositions) so already-active
   beads get carried along ("shoved") while beads on the far side stay
   put; pointerup either commits a tap (moved <= TAP_THRESHOLD_PX) with
   the original prefix-toggle rule, or commits whatever the grabbed bead
   was showing and lets renderBeads() animate the settle.

   Because a drag shoves beads ahead of it and can't pull the ones
   behind, grabbing bead i can only resolve to count i or i+1 — so the
   commit is decided purely by which rest slot the grabbed bead ended
   nearer (countFromDrag). Sweeping still works: drag the outermost bead
   to the wall and everything ahead of it is carried along.

   Coordinate model: each group is a 1D track, position 0 = touching
   the active wall, increasing away from it (same convention as the
   engine). `originPx`/`dir` map that abstract position to the actual
   screen axis (top for vertical rods — inverted for the heaven zone,
   direct for earth — left for schoty rows), matching the geometry
   renderBeads() already uses so there's no seam between live-drag
   painting and the calc(var(--u)*n) rest state.
═══════════════════════════════════════════ */
// Finger jitter easily covers a few px, so a press has to move a bit
// further than a mouse click would before it counts as a drag.
const TAP_THRESHOLD_PX = 8;

let drag = null;
let fitAfterDrag = false;

function axisClientPos(e, axis) { return axis === 'top' ? e.clientY : e.clientX; }
function positionToCoord(position, originPx, dir) { return originPx + dir * position; }

/* Pointer screen coord -> track position.
   `originPx`/`dir` are calibrated so positionToCoord() produces a bead
   element's top/left, i.e. its anchor edge. On a dir:-1 (heaven) track
   that anchor edge is the one FURTHEST from the wall, so converting a
   pointer coord the same way lands a whole bead short; pointerOffset
   corrects for that, letting both track directions share one
   floor()-based slot rule. */
function pointerTrack(e, geo) {
  return geo.dir * (axisClientPos(e, geo.axis) - geo.originPx) + geo.pointerOffset;
}

/* Geometry + current state for one group, in absolute (viewport) px.
   Captured once at pointerdown and reused for the whole gesture — rods
   don't move mid-drag, so there's no need to re-measure every frame. */
function groupGeometry(rodIdx, group, rodBox) {
  const S = curS();
  if (S.kind === 'vertical') {
    const heavenUnits = E.heavenZone(S);
    const beadSize = S.beadH * unitPx;
    if (group === 'h') {
      // heaven track is inverted: position 0 (the wall/beam) is at the
      // BOTTOM of the heaven zone, increasing position moves UP (top decreases)
      return {
        axis: 'top', dir: -1, pointerOffset: beadSize,
        originPx: rodBox.top + (heavenUnits - S.beadH) * unitPx,
        beadSize, groupSize: S.heaven, count: rodState[rodIdx].h,
        els: beadRefs[rodIdx].h,
      };
    }
    const earthTopUnits = heavenUnits + S.beamH;
    return {
      axis: 'top', dir: 1, pointerOffset: 0,
      originPx: rodBox.top + earthTopUnits * unitPx,
      beadSize, groupSize: S.earth, count: rodState[rodIdx].e,
      els: beadRefs[rodIdx].e,
    };
  }
  return {
    axis: 'left', dir: 1, pointerOffset: 0,
    originPx: rodBox.left,
    beadSize: S.beadW * unitPx, groupSize: S.beads, count: rodState[rodIdx],
    els: beadRefs[rodIdx],
  };
}

/* Which group (heaven/earth, or null for a schoty row) and which bead a
   pointerdown landed on — gap-aware, so the bead you press is the bead
   you get. */
function hitTest(e, rodIdx, rodBox) {
  const S = curS();
  let group = null;
  if (S.kind === 'vertical') {
    const heavenUnits = E.heavenZone(S);
    const beamTop = rodBox.top + heavenUnits * unitPx;
    const beamBottom = beamTop + S.beamH * unitPx;
    group = e.clientY < (beamTop + beamBottom) / 2 ? 'h' : 'e';
  }
  const geo = groupGeometry(rodIdx, group, rodBox);
  const t = pointerTrack(e, geo);
  return { group, index: E.beadIndexAtTrack(t, geo.count, geo.groupSize, geo.beadSize), geo, t };
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function applyGroupCount(rodIdx, group, newCount) {
  if (group === null) {
    rodState[rodIdx] = newCount;
  } else {
    rodState[rodIdx][group] = newCount;
  }
}

function paintFreePositions(d, freePositions, tentativeCount) {
  const overshoot = d.beadSize * 0.5; // small defensive allowance so a fast drag doesn't visibly clip at the very edge
  const trackMax = d.groupSize * d.beadSize;
  freePositions.forEach((pos, i) => {
    const clamped = clamp(pos, -overshoot, trackMax + overshoot);
    const coord = positionToCoord(clamped, d.originPx, d.dir) - d.rodOriginAbs;
    d.els[i].style[d.axis] = coord + 'px';
    d.els[i].classList.toggle('set', i < tentativeCount);
  });
}

function wireRodPointerEvents(rodEl, rodIdx) {
  rodEl.addEventListener('pointerdown', e => {
    if (drag || boardLocked()) return; // one active drag at a time
    if (e.button !== undefined && e.button > 0) return;
    const rodBox = rodEl.getBoundingClientRect();
    const hit = hitTest(e, rodIdx, rodBox);
    const geo = hit.geo;
    try { rodEl.setPointerCapture(e.pointerId); } catch (err) {}
    const restPos = (hit.index < geo.count ? hit.index : hit.index + 1) * geo.beadSize;
    drag = {
      pointerId: e.pointerId, rodIdx, group: hit.group, dragIndex: hit.index,
      axis: geo.axis, originPx: geo.originPx, dir: geo.dir, pointerOffset: geo.pointerOffset,
      beadSize: geo.beadSize, groupSize: geo.groupSize, count: geo.count, els: geo.els,
      rodEl, rodOriginAbs: geo.axis === 'top' ? rodBox.top : rodBox.left,
      // Where the finger sits *within* the grabbed bead. Subtracting this
      // every frame means the bead moves with the finger from wherever it
      // was grabbed, instead of teleporting so its edge snaps under the
      // touch point the moment the drag starts.
      grabOffset: hit.t - restPos,
      startClientPos: axisClientPos(e, geo.axis), moved: 0,
      beadPos: restPos,
    };
    geo.els.forEach(el => el.classList.add('dragging'));
    e.preventDefault();
  });

  rodEl.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const p = axisClientPos(e, drag.axis);
    drag.moved = Math.max(drag.moved, Math.abs(p - drag.startClientPos));

    const trackMax = drag.groupSize * drag.beadSize;
    drag.beadPos = clamp(pointerTrack(e, drag) - drag.grabOffset, 0, trackMax);
    const tentativeCount = E.countFromDrag(drag.beadPos, drag.dragIndex, drag.beadSize);
    const free = E.shovePositions(drag.count, drag.groupSize, drag.dragIndex, drag.beadPos, drag.beadSize);
    paintFreePositions(drag, free, tentativeCount);
    // live-update the logical value too (not just the visual position),
    // so the readout — and abacusValue() — track the gesture in real
    // time, not only once the drag is committed on release
    applyGroupCount(drag.rodIdx, drag.group, tentativeCount);
    updateReadout();
    e.preventDefault();
  });

  const endDrag = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    try { d.rodEl.releasePointerCapture(d.pointerId); } catch (err) {}
    d.els.forEach(el => el.classList.remove('dragging'));

    if (cancelled) {
      // pointermove live-mutates rodState for the readout (see above) —
      // revert that tentative value back to what it was before this drag
      applyGroupCount(d.rodIdx, d.group, d.count);
    } else if (d.moved <= TAP_THRESHOLD_PX) {
      // tap: original prefix-toggle rule
      applyGroupCount(d.rodIdx, d.group, d.dragIndex < d.count ? d.dragIndex : d.dragIndex + 1);
    } else {
      // commit exactly what the grabbed bead was showing on the last frame
      applyGroupCount(d.rodIdx, d.group, E.countFromDrag(d.beadPos, d.dragIndex, d.beadSize));
    }
    if (fitAfterDrag) { fitAfterDrag = false; scheduleFit(); }
    onBeadMoved(); // renders the settled rest state (CSS transition animates the snap) + saves/checks
  };
  rodEl.addEventListener('pointerup', e => endDrag(e, false));
  rodEl.addEventListener('pointercancel', e => endDrag(e, true));
}

let fitRaf = null;
function scheduleFit() {
  if (fitRaf) cancelAnimationFrame(fitRaf);
  fitRaf = requestAnimationFrame(() => { fitRaf = null; fitAbacus(); });
}
window.addEventListener('resize', scheduleFit);
window.addEventListener('orientationchange', scheduleFit);
if (typeof ResizeObserver !== 'undefined') {
  const boardWrapEl = document.querySelector('.board-wrap');
  if (boardWrapEl) new ResizeObserver(scheduleFit).observe(boardWrapEl);
}

function boardLocked() { return cfg.mode === 'read'; }

function clearAbacus() {
  if (boardLocked()) return;
  rodState = freshState();
  renderBeads();
  updateReadout();
  refreshCoach();
  saveGameState();
}

function onBeadMoved() {
  renderBeads();
  updateReadout();
  setHintKey(null);
  if (mode().timer === 'down' && !trialRunning && !gameOver && question) startTrialCountdown();
  flowCheck();
  refreshCoach();
  saveGameState();
}

function updateReadout() {
  $('#readout').textContent = fmt(abacusValue());
}

/* ═══════════════════════════════════════════
   QUESTION GENERATION — delegates to the pure engine (js/abacus-engine.js)
═══════════════════════════════════════════ */
function mode() { return E.modeInfo(cfg.mode); }

function currentLesson() {
  const list = E.lessonsFor(cfg.style), done = lessonsDone();
  return list.find(l => l.id === cfg.lesson) || list.find(l => !done.includes(l.id)) || list[0];
}

function genQuestion() {
  if (cfg.mode === 'read') {
    question = Object.assign({ read: true, text: 'What number is this?' }, E.genRead(cfg, Math.random, curMap()));
    rodState = stateFor(question.answer);
  } else if (cfg.mode === 'learn') {
    const tasks = currentLesson().tasks;
    lessonIdx = Math.min(lessonIdx, tasks.length - 1);
    question = E.lessonQuestion(tasks[lessonIdx], cfg.style);
  } else if (cfg.mode === 'flash') {
    // flashing only makes sense for running totals
    const ops = { add: cfg.ops.add || !cfg.ops.sub, sub: cfg.ops.sub };
    question = E.genQuestion(Object.assign({}, cfg, { ops, chainLen: Math.max(3, cfg.chainLen) }), Math.random, curMap());
  } else {
    question = E.genQuestion(cfg, Math.random, curMap());
  }
  setTrack(0);
}

/* Which totals must be shown. Flash can only ask for the total; Call-out
   needs at least each number, because that is what reveals the next one. */
function workingFor() {
  if (cfg.mode === 'flash') return 'answer';
  if (cfg.mode === 'learn') return 'numbers';
  if (cfg.mode === 'callout' && cfg.working === 'answer') return 'numbers';
  return cfg.working;
}

function setTrack(idx) {
  track = question && question.steps ? E.buildTrack(question, workingFor()) : [];
  trackIdx = Math.max(0, Math.min(idx, track.length - 1));
  subIdx = 0;
  assisted = false;
  setHintKey(null);
}

/* ═══════════════════════════════════════════
   MODES / SESSION FLOW
═══════════════════════════════════════════ */
function defaultFeedback() {
  if (cfg.mode === 'freestyle') return 'Slide beads with a finger, or tap them. Open the guide for techniques.';
  if (gameOver || !question) return '';
  if (cfg.mode === 'read') return 'Read each place from the left, then pick a number.';
  if (flashing) return 'Watch, and add as you go.';
  if (cfg.mode === 'flash') return 'Set the total on the abacus.';
  const step = track[trackIdx];
  const count = track.length > 1 ? `Step ${trackIdx + 1} of ${track.length}: ` : '';
  const start = mode().timer === 'down' && !trialRunning ? ' The clock starts on your first bead.' : '';
  return `${count}${step.label}.${start}`;
}

/* ── coaching ── */
function coachOn() { return mode().coach && (cfg.mode === 'learn' || cfg.coach); }

/* The next single-digit move from the beads as they are right now. + and −
   aim straight at the step's total; × and ÷ go through their swaps. */
function coachMove() {
  const step = track[trackIdx];
  if (!step || !mode().coach) return null;
  const v = abacusValue();
  while (subIdx < step.subs.length - 1 && v === step.subs[subIdx].to) subIdx++;
  const viaSubs = question.op === 'mul' || question.op === 'div' || workingFor() === 'answer';
  const aim = viaSubs ? step.subs[subIdx] : step;
  const move = E.nextMove(rodState, cfg.style, aim.to, curMap());
  if (move) move.lead = viaSubs && aim.label !== step.label ? aim.label + '. ' : '';
  return move;
}

function highlightMove(move) {
  move.changed.forEach(({ rod, group, i }) => {
    const b = group ? beadRefs[rod][group][i] : beadRefs[rod][i];
    if (b) b.classList.add('hint');
  });
}

/* Refreshes the line under the question. Called after every bead move. */
function refreshCoach() {
  let text = defaultFeedback();
  const step = track[trackIdx];
  if (step && !gameOver && !flashing) {
    const v = abacusValue();
    // Learn never says this: a lesson's beads can pass through the answer on
    // the way to an earlier step. Call-out must not give the answer away.
    if (cfg.mode !== 'callout' && cfg.mode !== 'learn' && trackIdx < track.length - 1 &&
        v === question.answer && v !== step.to) {
      text = `${fmt(v)} is the final answer, but show each step. ${text}`;
    }
    if (cfg.requireCheck && v === step.to) {
      text = 'Ready? Tap Check.';
    } else if (coachOn()) {
      const move = coachMove();
      if (move) {
        text += ' ' + move.lead + move.text;
        if (cfg.mode === 'learn') highlightMove(move);
      }
    }
  }
  $('#feedback').textContent = text;
}

/* The button says what the next press will do. */
function setHintKey(key) {
  hintKey = key;
  $('#hintBtn').textContent = cfg.mode === 'learn' || key ? '💡 Show me' : '💡 Hint';
}

/* First press explains and lights up the beads; a second press on the same
   board ("Show me") plays the move. Learn already shows the beads, so it plays at once. */
function hint() {
  if (gameOver || checking) return;
  const move = coachMove();
  if (!move) return;
  const key = trackIdx + JSON.stringify(rodState);
  if (cfg.mode === 'learn' || hintKey === key) {
    assisted = true;
    rodState = move.after;
    onBeadMoved();
    return;
  }
  setHintKey(key);
  highlightMove(move);
  $('#feedback').textContent = `${move.lead}${move.text}`;
}

/* Put the board back to the last total that was right. */
function redoStep() {
  if (!question || gameOver || checking) return;
  if (cfg.mode === 'flash') { startFlash(); return; }
  rodState = stateFor(trackIdx > 0 ? track[trackIdx - 1].to : 0);
  onBeadMoved();
}

/* ── question display ── */
const OP_SIGN = { add: '+', sub: '−', mul: '×', div: '÷' };

function updateQuestionUI() {
  const box = $('#questionText');
  box.textContent = '';
  const q = question;
  if (q && q.nums && cfg.mode !== 'flash') {
    const now = track[trackIdx].n;
    const span = (cls, text) => { const x = document.createElement('span'); x.className = cls; x.textContent = text; box.appendChild(x); };
    if (cfg.mode === 'callout') {
      span('num now', (now ? OP_SIGN[q.op] + ' ' : '') + fmt(q.nums[now]));
    } else if (q.nums.length === 1) {
      span('num now', q.text);
    } else {
      const perNumber = workingFor() !== 'answer';
      q.nums.forEach((num, i) => {
        if (i) span('op', ` ${OP_SIGN[q.op]} `);
        span('num' + (!perNumber ? '' : i < now ? ' done' : i === now ? ' now' : ''), fmt(num));
      });
      span('op', ' =');
    }
  } else if (q) {
    box.textContent = cfg.mode === 'flash' ? (flashing ? 'Ready…' : 'Total = ?') : q.text;
  } else {
    box.textContent = 'Freestyle';
  }
  box.classList.toggle('long', !!q && cfg.mode !== 'callout' && q.text.length > 18);
  updateChoices();
  refreshCoach();
}

function updateModeUI() {
  const m = mode(), id = cfg.mode;
  const playing = id !== 'freestyle';
  $('#actionRow').classList.toggle('hidden', !playing || id === 'read');
  $('#choiceRow').classList.toggle('hidden', id !== 'read');
  $('#checkBtn').classList.toggle('hidden', !cfg.requireCheck);
  $('#hintBtn').classList.toggle('hidden', !m.coach);
  setHintKey(null);
  $('#lessonsBtn').classList.toggle('hidden', id !== 'learn');
  $('#redoBtn').textContent = id === 'flash' ? '🔁 Replay' : '↺ Redo step';
  $('#clearBtn').classList.toggle('hidden', id === 'read');
  $('#solvedBox').classList.toggle('hidden', !playing);
  $('#timerBox').classList.toggle('hidden', m.timer === 'none');
  $('#bestBox').classList.toggle('hidden', !m.best);
  $('#readout').classList.toggle('hidden', id === 'read' || !(cfg.showReadout || id === 'freestyle'));
  $('#board').classList.toggle('locked', id === 'read');
  $('#difficultySelect').classList.toggle('hidden', id === 'learn' || id === 'freestyle');
}

/* ── Read beads: four choices ── */
function updateChoices() {
  const row = $('#choiceRow');
  row.innerHTML = '';
  if (!question || !question.read) return;
  question.choices.forEach(n => {
    const b = document.createElement('button');
    b.className = 'action-btn choice';
    b.textContent = fmt(n);
    b.addEventListener('click', () => chooseReading(n, b));
    row.appendChild(b);
  });
}

function chooseReading(n, btn) {
  if (checking) return;
  if (n === question.answer) {
    if (!assisted) solved++;
    updateStats();
    btn.classList.add('primary');
    $('#feedback').textContent = `Yes, ${fmt(n)}.`;
    checking = true;
    flashCorrect();
    advanceTimer = setTimeout(() => { advanceTimer = null; nextQuestion(); }, 800);
  } else {
    assisted = true;          // only a first-try reading scores
    btn.disabled = true;
    btn.classList.add('hidden');
    shakeBar();
    $('#feedback').textContent = `Not ${fmt(n)}. ` + (curS().kind === 'rows'
      ? 'Count the beads on the left of each wire.'
      : curS().heaven ? 'Only beads touching the crossbar count: 5 above, 1 below.' : 'Only beads pushed up to the bar count.');
  }
  saveGameState();
}

/* ── Flash: show the numbers one by one ── */
function stopFlash() {
  if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
  flashing = false;
}

function startFlash() {
  stopFlash();
  if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; }
  flashing = true;
  updateQuestionUI();
  const q = question, box = $('#questionText');
  let i = 0;
  const show = () => {
    if (i >= q.nums.length) { flashing = false; flashTimer = null; updateQuestionUI(); flowCheck(); return; }
    box.textContent = (i ? OP_SIGN[q.op] + ' ' : '') + fmt(q.nums[i++]);
    // a short blank between numbers, so two equal ones still read as two
    flashTimer = setTimeout(() => { box.textContent = '\u00a0'; flashTimer = setTimeout(show, 150); }, cfg.flashMs);
  };
  flashTimer = setTimeout(show, 900);
}

function updateStats() {
  $('#solved').textContent = cfg.mode === 'learn' ? `${lessonIdx + 1}/${currentLesson().tasks.length}`
    : cfg.mode === 'sprint' ? `${solved}/${E.SPRINT_COUNT}` : solved;
}

function updateTimerDisplay() {
  $('#timer').textContent = formatTime(mode().timer === 'down' ? Math.ceil(Math.max(0, trialLeft)) : seconds);
}

function bestKey() { return E.bestKey(cfg); }

function updateBestBox() {
  const b = loadJSON('abacus-best', {})[bestKey()];
  $('#best').textContent = (b === undefined) ? '–' : mode().best === 'low' ? formatTime(b) : b;
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

/* D1 fix: checkAnswer()'s correct-answer advance is debounced by 800ms.
   Without this, leaving that window open (e.g. hitting New Game right
   after answering correctly) lets the orphaned timeout fire nextQuestion()
   later and silently swap out the question the user is now looking at. */
function clearAdvance() {
  if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }
}

/* D12 fix: both timers derive elapsed time from a wall-clock timestamp
   instead of counting setInterval ticks. A tick counter loses time
   whenever the browser throttles a backgrounded/inactive tab (Chrome
   commonly drops backgrounded timers to ~1 tick/minute) — the display
   would silently fall behind real elapsed time and a trial could run
   well past its nominal length. Deriving from Date.now() means the
   moment the tab is foregrounded again and a tick finally fires, the
   catch-up is exact — tickTimer()/tickTrial() are pulled out as their
   own functions (rather than inline in startTimer()/startTrialCountdown())
   so a test can invoke a single tick deterministically after faking a
   large time jump. */
let timerStartedAt = null;
let secondsAtStart = 0;

function tickTimer() {
  seconds = secondsAtStart + Math.floor((Date.now() - timerStartedAt) / 1000);
  updateTimerDisplay();
  if (seconds % 5 === 0) saveGameState();
}

function startTimer() {
  stopTimer();
  timerStartedAt = Date.now();
  secondsAtStart = seconds;
  timerInterval = setInterval(tickTimer, 1000);
}

let trialStartedAt = null;
let trialLeftAtStart = 0;

function tickTrial() {
  trialLeft = Math.max(0, trialLeftAtStart - Math.floor((Date.now() - trialStartedAt) / 1000));
  updateTimerDisplay();
  if (trialLeft <= 0) { endTrial(); return; }
  saveGameState();
}

function startTrialCountdown() {
  trialRunning = true;
  stopTimer();
  trialStartedAt = Date.now();
  trialLeftAtStart = trialLeft;
  timerInterval = setInterval(tickTrial, 1000);
}

/* Survival: finishing part of a question adds seconds to the clock. */
function awardTime() {
  if (cfg.mode !== 'survival' || !trialRunning) return;
  const spent = (Date.now() - trialStartedAt) / 1000;
  const bonus = E.survivalBonus(cfg.difficulty, question.nums.length, track.length);
  trialLeftAtStart = Math.min(trialLeftAtStart + bonus, spent + E.SURVIVAL.max);
  trialLeft = Math.max(0, trialLeftAtStart - Math.floor(spent));
  updateTimerDisplay();
}

/* End of a scored round (time up, or the sprint's last question). */
function endTrial() {
  stopTimer();
  if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; }
  clearAdvance();
  trialRunning = false;
  checking = false;
  gameOver = true;
  const bests = loadJSON('abacus-best', {});
  const prev = bests[bestKey()];
  const low = mode().best === 'low';
  const score = low ? seconds : solved;
  const isNew = low ? (prev === undefined || score < prev) : score > (prev || 0);
  if (isNew) { bests[bestKey()] = score; saveJSON('abacus-best', bests); }
  updateBestBox();
  refreshCoach();
  showTrialOverlay(isNew);
  saveGameState();
}

function showTrialOverlay(isNew) {
  const best = loadJSON('abacus-best', {})[bestKey()] || 0;
  const count = `${solved} question${solved === 1 ? '' : 's'}`;
  const low = mode().best === 'low';
  $('#overlayTitle').textContent = low ? '🏁 Finished!' : '⏱ Time!';
  $('#overlayMsg').textContent = (
    low ? `${count} in ${formatTime(seconds)} on ${cfg.difficulty}.`
    : cfg.mode === 'survival' ? `You lasted ${count} on ${cfg.difficulty}.`
    : `You solved ${count} in ${formatTime(cfg.trialSecs)} on ${cfg.difficulty}.`) +
    (isNew ? ' 🏆 New best!' : ` Best: ${low ? formatTime(best) : best}.`);
  $('#overlayBtn').textContent = 'Play Again';
  $('#overlayAltBtn').classList.add('hidden');
  $('#overlay').classList.add('show');
}

/* ── lessons ── */
function lessonsDone() { return loadJSON('abacus-lessons', {})[cfg.style] || []; }

function nextLesson() {
  const list = E.lessonsFor(cfg.style);
  return list[list.findIndex(l => l.id === currentLesson().id) + 1] || null;
}

function finishLesson() {
  const all = loadJSON('abacus-lessons', {});
  const id = currentLesson().id;
  all[cfg.style] = lessonsDone().filter(x => x !== id).concat(id);
  saveJSON('abacus-lessons', all);
  gameOver = true;
  showLessonOverlay();
  saveGameState();
}

function showLessonOverlay() {
  const next = nextLesson();
  $('#overlayTitle').textContent = '🎓 Lesson done!';
  $('#overlayMsg').textContent = next ? `Next up: ${next.title}.`
    : 'That was the last lesson. Try Practice next, with coach tips on.';
  $('#overlayBtn').textContent = next ? 'Next lesson' : 'Go to Practice';
  $('#overlayAltBtn').classList.remove('hidden');
  $('#overlay').classList.add('show');
}

function startLesson(id) {
  cfg.lesson = id;
  saveCfg();
  startGame();
  const l = currentLesson();
  showSheet(l.title, `<p>${l.intro}</p><p>The beads to move light up. Move them, or tap <strong>Show me</strong> to watch.</p>`, 'Start');
}

function openLessons() {
  const done = lessonsDone();
  showSheet(`${E.STYLES[cfg.style].name} lessons`, E.lessonsFor(cfg.style).map((l, i) =>
    `<button class="lesson-row" data-lesson="${l.id}">${i + 1}. ${l.title}<span class="tick">${done.includes(l.id) ? '✓' : ''}</span></button>`
  ).join(''), 'Close');
  $$('#guideBody .lesson-row').forEach(r => r.addEventListener('click', () => startLesson(r.dataset.lesson)));
}

function hideOverlay() { $('#overlay').classList.remove('show'); }

function startGame() {
  gameOver = false;
  checking = false;
  solved = 0; seconds = 0;
  lessonIdx = 0;
  trialLeft = cfg.mode === 'survival' ? E.SURVIVAL.start : cfg.trialSecs;
  trialRunning = false;
  stopFlash();
  if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; }
  clearAdvance();
  stopTimer();
  hideOverlay();
  question = null;
  track = [];
  updateModeUI();           // chrome first: it decides how much room the board gets
  rodState = freshState();
  buildAbacus();
  if (cfg.mode !== 'freestyle') genQuestion();
  renderBeads();
  updateQuestionUI();
  updateReadout();
  updateStats();
  updateTimerDisplay();
  updateBestBox();
  if (mode().timer === 'up') startTimer();
  if (cfg.mode === 'flash') startFlash();
  saveGameState();
}

function nextQuestion() {
  checking = false;
  clearAdvance();
  if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; }
  if (cfg.autoClear || cfg.mode === 'learn') rodState = freshState();
  genQuestion();
  renderBeads();
  updateReadout();
  updateQuestionUI();
  updateStats();
  if (cfg.mode === 'flash') startFlash();
  saveGameState();
  // D11: with autoClear off, the board can already show the new
  // question's answer by coincidence (left over from the previous
  // one). Check immediately so that carryover is recognised right
  // away, instead of silently sitting there until some unrelated bead
  // move happens to invoke flowCheck().
  if (!cfg.autoClear) flowCheck();
}

/* The current step is right: move the marker on. */
function passStep() {
  awardTime();
  trackIdx++;
  subIdx = 0;
  updateQuestionUI();
}

/* The whole question is right: score it and decide what comes next. */
function finishQuestion() {
  awardTime();
  if (!assisted || cfg.mode === 'learn') solved++;
  updateStats();
  flashCorrect();
}
function afterQuestion() {
  if (gameOver) return;
  if (cfg.mode === 'sprint' && solved >= E.SPRINT_COUNT) { endTrial(); return; }
  if (cfg.mode === 'learn' && !advanceLesson()) return;
  nextQuestion();
}
/* Returns false when the lesson is over. */
function advanceLesson() {
  if (lessonIdx + 1 >= currentLesson().tasks.length) { finishLesson(); return false; }
  lessonIdx++;
  return true;
}

function shakeBar() {
  const bar = $('#questionBar');
  bar.classList.remove('wrong');
  void bar.offsetWidth; /* restart the shake animation */
  bar.classList.add('wrong');
  setTimeout(() => bar.classList.remove('wrong'), 400);
}

function checkAnswer() {
  if (!cfg.requireCheck || !track.length || gameOver || checking || flashing) return;
  const v = abacusValue();
  const bar = $('#questionBar');
  if (v !== track[trackIdx].to) {
    shakeBar();
    $('#feedback').textContent = `Not yet: the abacus reads ${fmt(v)}. ${track[trackIdx].label}.`;
  } else if (trackIdx < track.length - 1) {
    passStep();
  } else {
    checking = true;
    finishQuestion();
    bar.classList.remove('wrong');
    bar.classList.add('correct');
    $('#feedback').textContent = '✓ Correct!';
    clearAdvance();
    advanceTimer = setTimeout(() => { advanceTimer = null; checking = false; bar.classList.remove('correct'); afterQuestion(); }, 800);
  }
  saveGameState();
}

/* Deliberate "you got it" feedback shared by both the manual-Check
   path and the auto-advance path: the frame glows green briefly and a
   small checkmark flashes near the readout, then the next question
   already appears. */
function flashCorrect() {
  const abacusEl = $('.abacus');
  if (abacusEl) {
    abacusEl.classList.add('correct-glow');
    setTimeout(() => abacusEl.classList.remove('correct-glow'), 350);
  }
  const flash = $('#correctFlash');
  if (flash) {
    flash.classList.add('show');
    setTimeout(() => flash.classList.remove('show'), 600);
  }
}

/* Auto-check, whenever requireCheck is off (the default). Steps along the
   way pass the moment a released bead makes them right — waiting would
   punish anyone quick enough to start the next number. The final answer
   must hold for 450ms, so passing through it mid-move doesn't clear the
   board under your finger. */
function flowCheck() {
  if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; }
  if (cfg.requireCheck || !track.length || gameOver || flashing || checking) return;
  const v = abacusValue();
  while (trackIdx < track.length - 1 && v === track[trackIdx].to) passStep();
  if (trackIdx === track.length - 1 && v === track[trackIdx].to) {
    flowTimer = setTimeout(() => {
      flowTimer = null;
      if (gameOver) return;
      finishQuestion();
      const bar = $('#questionBar');
      bar.classList.add('correct');
      setTimeout(() => bar.classList.remove('correct'), 450);
      afterQuestion();
    }, 450);
  }
}

/* ═══════════════════════════════════════════
   PERSIST + RESTORE
   D7 fix: saveGameState() runs on every bead move, so it writes a
   single-entry array directly instead of pushHistory()'s 20-entry ring
   buffer (only the latest snapshot is ever read back).
═══════════════════════════════════════════ */
function saveGameState() {
  saveJSON('abacus-history', [{
    style: cfg.style, mode: cfg.mode,
    rodState, question, trackIdx, assisted, lessonIdx, lesson: cfg.lesson,
    solved, seconds, trialLeft,
    trialStarted: trialRunning, gameOver,
  }]);
}

function validState(s, S) {
  // the board may have been saved with a different number of rods (rotated
  // phone, changed setting) — buildAbacus() resizes it
  if (!Array.isArray(s) || !s.length || s.length > S.maxRods) return false;
  if (S.kind === 'vertical') {
    return s.every(x => x && typeof x.h === 'number' && typeof x.e === 'number' &&
      x.h >= 0 && x.h <= S.heaven && x.e >= 0 && x.e <= S.earth);
  }
  return s.every(x => typeof x === 'number' && x >= 0 && x <= S.beads);
}

function restoreGameState() {
  const h = loadJSON('abacus-history', []);
  if (!h.length) return false;
  const s = h[h.length - 1];
  const S = curS();
  if (!s || s.style !== cfg.style || s.mode !== cfg.mode) return false;
  if (!validState(s.rodState, S)) return false;

  rodState = s.rodState;
  // a question saved by an older version has no steps: replace it
  const q = s.question;
  const usable = q && typeof q.answer === 'number' &&
    (cfg.mode === 'read' ? Array.isArray(q.choices) : Array.isArray(q.steps) && Array.isArray(q.nums));
  question = usable && cfg.mode !== 'freestyle' ? q : null;
  lessonIdx = s.lessonIdx | 0;
  solved = s.solved | 0;
  seconds = s.seconds | 0;
  trialLeft = typeof s.trialLeft === 'number' ? s.trialLeft : cfg.trialSecs;
  gameOver = !!s.gameOver;
  trialRunning = false;

  updateModeUI();
  buildAbacus();
  if (question) { setTrack(s.trackIdx | 0); assisted = !!s.assisted; }
  else if (cfg.mode !== 'freestyle') { genQuestion(); renderBeads(); }
  updateQuestionUI();
  updateReadout();
  updateStats();
  updateTimerDisplay();
  updateBestBox();

  if (gameOver && cfg.mode === 'learn') showLessonOverlay();
  if (gameOver && cfg.mode === 'sprint') showTrialOverlay(false);
  if (!gameOver && mode().timer === 'up') startTimer();
  if (!gameOver && cfg.mode === 'flash') startFlash();
  if (mode().timer === 'down') {
    if (gameOver) showTrialOverlay(false);
    else if (trialLeft <= 0) endTrial();
    else if (s.trialStarted) $('#feedback').textContent = 'Paused — timer resumes on your next bead move.';
  }
  // the page may have closed during the pause after a right answer
  if (cfg.mode !== 'flash') flowCheck();
  return true;
}

/* ═══════════════════════════════════════════
   GUIDES — reading + technique per abacus style
═══════════════════════════════════════════ */
const GUIDES = {
  soroban: {
    title: 'Soroban — Japanese Abacus',
    sections: [
      ['Reading the board',
        `<p>Every rod is one decimal place — ones on the right, tens next, and so on. The single bead above the crossbar (the <em>heaven</em> bead) is worth 5; the four beads below (<em>earth</em> beads) are worth 1 each. A bead only counts when it is pushed <strong>toward</strong> the crossbar.</p>
         <p>So 7 = heaven bead down + two earth beads up, and an empty rod (everything pushed away) is 0.</p>
         <div class="tip">Read the whole board like a written number, left to right — don't total the rods one at a time.</div>`],
      ['Addition',
        `<p>Work left to right, largest place first, adding each digit on its own rod. When the beads you need aren't free, use a complement instead of counting: to add 4 when only the heaven bead is free, add 5 and take 1 away (+4 = +5 − 1). To add 8 to a rod already showing 6, take 2 away and carry 1 to the rod on the left (+8 = −2 + 10).</p>
         <div class="tip">Memorise the pairs that make 5 (1·4, 2·3) and 10 (1·9, 2·8, 3·7, 4·6, 5·5) — every fast addition move comes from them.</div>`],
      ['Subtraction',
        `<p>The mirror of addition. To take 4 away when no earth beads are up, subtract 5 and give 1 back (−4 = −5 + 1). When the rod is too small, borrow: to subtract 8 from a rod showing 3, remove 1 from the rod on the left and add 2 (−8 = −10 + 2).</p>
         <div class="tip">Never "count down" beads one by one — decide the complement move first, then make both bead motions in one flow.</div>`],
      ['Multiplication',
        `<p>Chains are done one factor at a time: multiply the running result by the next factor. For a two-digit factor, split it by place: ×23 is ×20 + ×3 — multiply by 2 one rod to the left, then by 3 in place, accumulating the partial products on the board.</p>
         <div class="tip">Keep your times tables verbal ("6·7 — 42") and let the abacus do only the accumulation. That's the whole trick.</div>`],
      ['Division',
        `<p>Set the dividend on the right of the board. Ask how many times the divisor fits into the leading digits, park that quotient digit on a spare rod to the left, subtract quotient × divisor from the dividend, then shift one place right and repeat — long division, with the abacus holding the remainder for you.</p>
         <div class="tip">If a subtraction won't go, your quotient digit was one too big — add the divisor back and lower it. That correction is normal technique, not a mistake.</div>`],
    ],
  },
  suanpan: {
    title: 'Suanpan — Chinese Abacus',
    sections: [
      ['Reading the board',
        `<p>Same toward-the-beam rule as the soroban, but each rod carries <em>two</em> heaven beads (5 each) and <em>five</em> earth beads (1 each), so a single rod can hold up to 15. For plain reading you only ever need one heaven and four earth beads — the spares are working room.</p>
         <div class="tip">A rod showing more than 9 isn't wrong — it's an un-normalised digit. Push the carry left whenever it's convenient.</div>`],
      ['Addition',
        `<p>Identical complement technique to the soroban: +4 = +5 − 1, and carries are +10 on the left rod. The extra beads are the suanpan's luxury: in a long chain you can let a rod climb to 12 or 14 and delay the carry until the end, instead of rippling carries mid-sum.</p>
         <div class="tip">Park overflow on the spare beads while your rhythm is hot; normalise all the carries once at the end.</div>`],
      ['Subtraction',
        `<p>Reverse the moves: −4 = −5 + 1, and a borrow takes 1 from the rod on the left while adding the ten-complement here. The fifth earth bead lets you borrow lazily — go below "normal" bead positions momentarily and settle up afterwards.</p>
         <div class="tip">In chained subtraction, borrow once and keep moving — don't stop the chain to tidy each rod.</div>`],
      ['Multiplication',
        `<p>Digit-by-digit like the soroban: multiply, add the shifted partial product, move on. Because rods hold up to 15, you can add a big partial like 9×8 = 72 in one motion and normalise later — the 2:5 layout absorbs the intermediate overflow.</p>
         <div class="tip">The 2:5 bead count originally served hexadecimal weight-and-measure sums — for decimal work, treat it exactly like a soroban with slack.</div>`],
      ['Division',
        `<p>Classic long division: estimate the quotient digit, subtract quotient × divisor, shift right. Traditional suanpan schools memorised special division rhymes, but estimate-and-correct works perfectly: let a rod exceed 9 mid-step and push the carries when the dust settles.</p>
         <div class="tip">Check each step: the running remainder must always be smaller than the divisor — if not, bump the quotient digit up.</div>`],
    ],
  },
  roman: {
    title: 'Roman Hand Abacus',
    sections: [
      ['Reading the board',
        `<p>A pocket-sized bronze plate. Each column is marked with its place — I, X, C, M, then X̄, C̄, M̄ for ten-thousands and up. Every column has four pebbles in the lower groove worth 1 each and one pebble in the upper groove worth 5 — the same 4 + 1 layout the soroban later refined. A pebble counts when slid toward the crossbar.</p>
         <div class="tip">VII on the I-column = upper pebble in + two lower pebbles up. Roman numerals map straight onto the grooves.</div>`],
      ['Addition',
        `<p>Merge column by column, and exchange whenever a column overflows: five I-pebbles trade for one upper pebble, and two upper pebbles (5 + 5) trade for a single pebble in the next column left. This is exactly why Roman numerals write 4 as IV — the exchange is built into the notation.</p>
         <div class="tip">Do the exchanges immediately; a Roman column has no spare beads to park overflow on.</div>`],
      ['Subtraction',
        `<p>Reverse the exchanges. To remove more than a column holds, break a pebble from the column on the left into ten here (two upper fives, or five ones plus one five), then take away what you need.</p>
         <div class="tip">Think "make change": borrowing is exchanging a big coin for ten small ones — Roman merchants used this board at the money table.</div>`],
      ['Multiplication',
        `<p>Romans multiplied by <em>duplation</em> — doubling. To multiply by 13, double a copy of the number to get ×2, ×4, ×8, then add the doublings that sum to 13 (8 + 4 + 1). On the board that's a run of shifted additions, one for each chosen doubling.</p>
         <div class="tip">Doubling on the abacus is a single sweep: double each column right-to-left and exchange the overflow as you go.</div>`],
      ['Division',
        `<p>Repeated subtraction. Subtract the divisor — and its doubles and tens, to move faster — from the dividend, counting how many times on a spare column, until what remains is smaller than the divisor. The count is the quotient; the leftover is the remainder.</p>
         <div class="tip">Subtract divisor × 10 while it still fits, then divisor × 1: two gears instead of grinding one at a time.</div>`],
    ],
  },
  schoty: {
    title: 'Schoty — Russian Abacus',
    sections: [
      ['Reading the board',
        `<p>Wires run sideways and each carries ten beads — one wire per decimal place, biggest at the top. Slide beads to the <strong>left</strong> to count them: a wire's digit is simply how many beads sit on the left. The two coloured middle beads let you see "past 4" at a glance without counting.</p>
         <div class="tip">All beads on the right = 0. There are no fives to decode — the schoty is pure tally, which is why it's the easiest abacus to learn.</div>`],
      ['Addition',
        `<p>Slide beads left, wire by wire. When a wire runs out — you need to add 7 but only 4 beads remain on the right — use the ten-complement: slide one bead left on the wire <em>above</em> (that's +10), then slide 3 beads back right here (10 − 7 = 3).</p>
         <div class="tip">Sweep multiple beads in one finger stroke — the schoty is built for fast bulk slides, not bead-at-a-time pushes.</div>`],
      ['Subtraction',
        `<p>The reverse: slide beads right. To take 7 when only 3 sit on the left, borrow — slide one bead right on the wire above (−10) and slide 3 beads left here (+3). The running result stays readable on the left the whole time.</p>
         <div class="tip">Russian clerks ran ledgers this way for two centuries: subtraction is just addition with the slides mirrored.</div>`],
      ['Multiplication',
        `<p>Shift-and-add. Moving the same digits one wire up multiplies by 10, so ×23 = add the number twice shifted one wire up, then three more times in place. Work through the multiplier digit by digit and let the wires do the place-keeping.</p>
         <div class="tip">×5 is quicker as ×10 halved: shift up a wire, then halve each wire's count top-to-bottom.</div>`],
      ['Division',
        `<p>Repeated subtraction with shifts: subtract divisor × 10 (one wire up) while it fits, tallying each subtraction on a spare wire, then drop to divisor × 1 and continue. The tally wire reads out the quotient; what's left on the main wires is the remainder.</p>
         <div class="tip">Estimate first — "how many tens of the divisor fit?" — so the tally wire fills in two bursts instead of dozens of single subtractions.</div>`],
    ],
  },
};

GUIDES.soroban5 = {
  title: 'Meiji Soroban — Five Lower Beads',
  sections: [
    ['Reading the board',
      `<p>The step between the Chinese suanpan and today's soroban, common in Japan until the 1930s. One bead above the bar is worth 5, and <em>five</em> beads below are worth 1 each.</p>
       <div class="tip">Five has two spellings here: the upper bead alone, or all five lower beads. Swap to the upper bead when you can, so the lower ones are free again.</div>`],
  ].concat(GUIDES.soroban.sections.slice(1)),
};
GUIDES.school = {
  title: 'School Frame',
  sections: [
    ['Reading the board',
      `<p>The classroom counting frame, used here with place value: the bottom wire is ones, the next is tens, and so on. Beads on the <strong>left</strong> count.</p>
       <p>The first five beads on each wire are one colour and the last five another. Seven is "all of the first colour and two more", with no counting needed.</p>
       <div class="tip">Slide groups, not single beads: put a finger behind the last bead you need and push them all at once.</div>`],
  ].concat(GUIDES.schoty.sections.slice(1)),
};
GUIDES.nepo = {
  title: 'Nepohualtzintzin — Mesoamerican Abacus',
  sections: [
    ['Reading the board',
      `<p>This abacus counts in <strong>twenties</strong>. Each rod has three upper beads worth 5 and four lower beads worth 1, so one rod shows 0 to 19. Rods are worth 1, 20, 400, 8,000 and so on.</p>
       <p>45 is two on the 20 rod and one upper bead on the ones rod: 2 × 20 + 5.</p>
       <div class="tip">To set an ordinary number, ask how many 20s fit, set that on the second rod, and put what is left on the ones.</div>`],
    ['Adding and carrying',
      `<p>Fives work as on a soroban: +4 = +5 − 1. The carry is different, because a rod fills at 20. To add 8 to a rod showing 15, take away 12 and add 1 on the left (+8 = +20 − 12).</p>
       <div class="tip">Friends of twenty come from friends of ten: 8 and 2 make 10, so 8 and 12 make 20.</div>`],
    ['Subtracting',
      `<p>Borrowing brings 20, not 10. To take 8 from a rod showing 3, take 1 from the left and add 12 here (−8 = −20 + 12).</p>`],
  ],
};
GUIDES.binary = {
  title: 'Binary Abacus',
  sections: [
    ['Reading the board',
      `<p>One bead per rod, worth 1, 2, 4, 8, 16… from the right. A bead pushed up to the bar counts. Add up the labels of the beads that are up: 8 + 2 + 1 = 11.</p>
       <div class="tip">To set a number, find the biggest label that fits, push it up, and repeat with what is left.</div>`],
    ['Adding and carrying',
      `<p>If the bead is down, push it up. If it is already up, pull it down and add 1 on the rod to the left. Keep going left until you find a bead that is down. This is how a computer adds.</p>
       <div class="tip">Doubling a number moves every bead one rod to the left.</div>`],
    ['Subtracting',
      `<p>If the bead is up, pull it down. If it is down, borrow: find the first bead that is up to the left, pull it down, and push up every rod in between and this one.</p>`],
  ],
};

/* Shown at the end of every guide. */
function commonTips() {
  const S = E.STYLES[cfg.style], B = E.baseOf(S);
  const vertical = S.kind === 'vertical';
  const out = [];
  out.push(['Using your fingers',
    (vertical && S.heaven
      ? `<p>Push lower beads <strong>up with your thumb</strong>. Use your <strong>index finger</strong> to pull them down and to move the upper bead.</p>` +
        (cfg.style === 'suanpan' ? `<p>On a real suanpan the middle finger works the upper beads, leaving thumb and index for the lower ones.</p>` : '') +
        `<p>For 6, 7, 8 and 9, pinch: thumb up and index down in one movement.</p>`
      : `<p>Push a whole group with one finger, from behind the last bead you want.</p>`) +
    `<p>On this screen you can tap a bead or drag it. Either way, the beads between it and ${vertical ? 'the bar' : 'the left'} move too.</p>
     <div class="tip">Beads too small? In Settings, choose fewer rods, or turn a phone sideways.</div>`]);
  if (B === 10) {
    out.push(['Friends to memorise',
      (vertical ? `<table><tr><th>Friends of 5</th><td>1+4</td><td>2+3</td></tr></table>` : '') +
      `<table><tr><th>Friends of 10</th><td>1+9</td><td>2+8</td><td>3+7</td><td>4+6</td><td>5+5</td></tr></table>
       <p>Out of beads? Add the big one and take away the friend.</p>`]);
  }
  out.push(['Good habits',
    `<p>Work from the biggest place to the smallest. Set the first number, then work each new number straight onto the board, without clearing.</p>
     <p>Do the whole move for one digit before looking at the next. Go for accuracy first; speed follows.</p>`]);
  out.push(['How × and ÷ are stepped here',
    `<p><strong>23 × 14:</strong> go right to left. Swap the 3 for 3 × 14 = 42, which shows 62. Swap the 20 for 20 × 14 = 280, which shows 322.</p>
     <p><strong>322 ÷ 14:</strong> go left to right. 14 fits twenty times: take away 280 and put 20 back (62). It fits three more: take away 42 and put 3 back (23).</p>`]);
  return out;
}

/* One scrolling sheet, shared by the guide, the lesson list and intros. */
function showSheet(title, html, button) {
  $('#guideTitle').textContent = title;
  $('#guideBody').innerHTML = html;
  $('#guideCloseBtn').textContent = button;
  $('#guideOverlay').classList.add('show');
  $('.guide-card').scrollTop = 0;
}

function openGuide() {
  const g = GUIDES[cfg.style];
  showSheet(g.title, g.sections.concat(commonTips()).map(([h, body]) => `<h3>${h}</h3>${body}`).join(''), 'Got it');
}

/* ═══════════════════════════════════════════
   SETTINGS UI
═══════════════════════════════════════════ */
const WORKING_DESC = {
  numbers: 'Work each number in turn. For 27 + 35 + 14, the abacus must show 27, then 62, then 76.',
  digits:  'Work each digit in turn, biggest place first. For 27 + 35, show 27, then 57, then 62.',
  answer:  'Only the final answer counts, however you get there.',
};

function syncSettingsUI() {
  $('#togReadout').checked = cfg.showReadout;
  $('#togLabels').checked = cfg.showLabels;
  $('#togAutoClear').checked = cfg.autoClear;
  $('#togRequireCheck').checked = cfg.requireCheck;
  $('#togCoach').checked = cfg.coach;
  $('#togQuarterWire').checked = cfg.quarterWire;
  $('#quarterWireRow').classList.toggle('hidden', cfg.style !== 'schoty');
  $('#workingDesc').textContent = WORKING_DESC[cfg.working];
  const S = E.STYLES[cfg.style];
  $$('#rodsPicker .strike-opt').forEach(o => o.classList.toggle('disabled',
    o.dataset.val !== 'auto' && (+o.dataset.val < S.minRods || +o.dataset.val > S.maxRods)));
  for (const [id, key] of Object.entries(PICKERS)) {
    $$(`#${id} .strike-opt`).forEach(o => o.classList.toggle('active', o.dataset.val === String(cfg[key])));
  }
  const mark = (attr, value) => $$(`[data-${attr}]`).forEach(r => r.classList.toggle('selected', r.getAttribute('data-' + attr) === value));
  mark('mode-pick', cfg.mode);
  mark('abacus-pick', cfg.style);
  mark('frame-pick', cfg.frame);
  mark('bead-shape-pick', cfg.beadShape);
  mark('bead-material-pick', cfg.beadMaterial);
}

/* segmented controls: element id -> cfg key */
const PICKERS = { workingPicker: 'working', rodsPicker: 'rods', chainPicker: 'chainLen', trialPicker: 'trialSecs', flashPicker: 'flashMs' };

/* Pick-rows come straight from the engine's catalogues, so a new style,
   mode or finish needs no HTML. */
function renderPicks(containerId, attr, items) {
  $('#' + containerId).innerHTML = items.map(x =>
    `<div class="pick-row" data-${attr}="${x.id}"><span class="pick-icon">${x.icon}</span>` +
    `<span class="pick-text">${x.label}${x.desc ? `<small>${x.desc}</small>` : ''}</span><span class="pick-check">✓</span></div>`).join('');
}
renderPicks('modePicks', 'mode-pick', E.MODES);
renderPicks('stylePicks', 'abacus-pick', Object.keys(E.STYLES).map(id =>
  ({ id, icon: E.STYLES[id].icon, label: E.STYLES[id].name, desc: E.STYLES[id].desc })));
renderPicks('framePicks', 'frame-pick', E.FRAMES);
renderPicks('shapePicks', 'bead-shape-pick', E.SHAPES);
renderPicks('materialPicks', 'bead-material-pick', E.MATERIALS);
$('#modeSelect').innerHTML = E.MODES.map(m => `<option value="${m.id}">${m.label}</option>`).join('');

function onToggle(id, key, extra) {
  $('#' + id).addEventListener('change', e => {
    cfg[key] = e.target.checked;
    saveCfg();
    if (extra) extra();
  });
}

/* Keeps the top-bar controls and the operation chips mirrored in the
   settings sheet (shown on narrow screens) in sync with cfg. */
function syncTopBar() {
  $('#modeSelect').value = cfg.mode;
  $('#difficultySelect').value = cfg.difficulty;
  $$('.op-chip').forEach(c => c.classList.toggle('active', !!cfg.ops[c.dataset.op]));
}

/* A setting that shapes the questions changed. Scored rounds restart, so a
   best is always earned under one set of rules; other modes just move on to
   a new question. */
function questionRulesChanged() {
  if (mode().best) { startGame(); return; }
  if (cfg.mode === 'freestyle' || cfg.mode === 'learn' || cfg.mode === 'read') return;
  clearAdvance();
  nextQuestion();
}

function setMode(id) {
  cfg.mode = id;
  saveCfg();
  syncTopBar();
  startGame();
  syncSettingsUI();
}

function setDifficulty(difficulty) {
  cfg.difficulty = difficulty;
  saveCfg();
  syncTopBar();
  startGame();
}

/* ═══════════════════════════════════════════
   WIRING
═══════════════════════════════════════════ */
$('#newGameBtn').addEventListener('click', startGame);
$('#overlayBtn').addEventListener('click', () => {
  if (cfg.mode !== 'learn') { startGame(); return; }
  const next = nextLesson();
  if (next) startLesson(next.id); else setMode('practice');
});
$('#overlayAltBtn').addEventListener('click', openLessons);
$('#lessonsBtn').addEventListener('click', openLessons);
$('#clearBtn').addEventListener('click', clearAbacus);
$('#checkBtn').addEventListener('click', checkAnswer);
$('#hintBtn').addEventListener('click', hint);
$('#redoBtn').addEventListener('click', redoStep);
$('#skipBtn').addEventListener('click', () => {
  if (!question || gameOver || checking) return;
  if (cfg.mode === 'learn' && !advanceLesson()) return;
  nextQuestion();
});
$('#guideBtn').addEventListener('click', openGuide);
$('#guideCloseBtn').addEventListener('click', () => $('#guideOverlay').classList.remove('show'));
$('#guideOverlay').addEventListener('click', e => {
  if (e.target.id === 'guideOverlay') e.currentTarget.classList.remove('show');
});

$('#rotateHintClose').addEventListener('click', () => {
  localStorage.setItem('abacus-rotate-hint-dismissed', '1');
  $('#rotateHint').classList.remove('show');
});

$('#modeSelect').addEventListener('change', e => { setMode(e.target.value); if (cfg.mode === 'learn') openLessons(); });
$('#difficultySelect').addEventListener('change', e => setDifficulty(e.target.value));
$$('[data-mode-pick]').forEach(r => r.addEventListener('click', () => {
  setMode(r.dataset.modePick);
  if (cfg.mode === 'learn') { closeSettings(); openLessons(); }
}));

$$('.op-chip').forEach(chip => chip.addEventListener('click', () => {
  const op = chip.dataset.op;
  const turningOn = !cfg.ops[op];
  // at least one operation must stay enabled
  if (!turningOn && Object.values(cfg.ops).filter(Boolean).length <= 1) return;
  cfg.ops[op] = turningOn;
  saveCfg();
  syncTopBar();
  if (mode().best || !question || !cfg.ops[question.op]) questionRulesChanged();
}));

$$('[data-abacus-pick]').forEach(r => r.addEventListener('click', () => {
  if (cfg.style === r.dataset.abacusPick) return;
  // D3: preserve the board's value across a style switch instead of
  // silently wiping it — clamp to the new style's capacity if it
  // doesn't fit (e.g. switching a 9-rod board down to 7-rod roman/schoty).
  const oldValue = abacusValue();
  clearAdvance();
  if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; }
  cfg.style = r.dataset.abacusPick;
  saveCfg();
  const value = Math.min(oldValue, E.maxBoardValue(cfg.style));
  // a question too big for the new board, or one made for the old style's
  // lessons or readings, has to go
  const q = question;
  const keep = q && q.steps && cfg.mode !== 'learn' && !checking && E.questionPeak(q) <= E.maxBoardValue(cfg.style);
  if (cfg.mode === 'freestyle' || keep) {
    lay = measureLayout(value);
    rodState = stateFor(value);
    buildAbacus();
    updateReadout();
    // × and ÷ are stepped by the board's own digits, so re-derive the steps
    if (keep) {
      question = E.makeQuestion(q.op, q.nums, E.baseOf(curS()));
      setTrack(workingFor() === 'digits' ? 0 : trackIdx);
      updateQuestionUI();
      if (!flashing) flowCheck();
    }
  } else {
    startGame();
  }
  syncSettingsUI();
  saveGameState();
}));

$$('[data-frame-pick]').forEach(r => r.addEventListener('click', () => {
  cfg.frame = r.dataset.framePick;
  saveCfg();
  $('#board').dataset.frame = cfg.frame;
  syncSettingsUI();
}));

$$('[data-bead-shape-pick]').forEach(r => r.addEventListener('click', () => {
  cfg.beadShape = r.dataset.beadShapePick;
  saveCfg();
  $('#board').dataset.beadShape = E.resolveBeadShape(cfg.style, cfg.beadShape);
  syncSettingsUI();
}));

$$('[data-bead-material-pick]').forEach(r => r.addEventListener('click', () => {
  cfg.beadMaterial = r.dataset.beadMaterialPick;
  saveCfg();
  $('#board').dataset.beadMaterial = cfg.beadMaterial;
  syncSettingsUI();
}));

function onPick(id, extra) {
  $$(`#${id} .strike-opt`).forEach(o => o.addEventListener('click', () => {
    const raw = o.dataset.val;
    cfg[PICKERS[id]] = raw !== '' && !isNaN(raw) ? +raw : raw;
    saveCfg();
    syncSettingsUI();
    extra();
  }));
}
onPick('chainPicker', questionRulesChanged);
onPick('trialPicker', () => { if (cfg.mode === 'trial') startGame(); });
onPick('flashPicker', () => { if (cfg.mode === 'flash') startFlash(); });
onPick('workingPicker', () => {
  if (cfg.mode !== 'flash') questionRulesChanged();
});
onPick('rodsPicker', () => {
  if (mode().best) startGame();       // capacity shapes the questions
  else { buildAbacus(); refreshCoach(); saveGameState(); }
});

onToggle('togReadout', 'showReadout', updateModeUI);
onToggle('togLabels', 'showLabels', () => $('#board').classList.toggle('no-labels', !cfg.showLabels));
onToggle('togAutoClear', 'autoClear');
onToggle('togCoach', 'coach', refreshCoach);
onToggle('togQuarterWire', 'quarterWire', () => { buildAbacus(); refreshCoach(); });
onToggle('togRequireCheck', 'requireCheck', () => { updateModeUI(); updateQuestionUI(); });

/* ═══════════════════════════════════════════
   KEYBOARD (D10 fix)
   Arrow keys move a highlighted rod cursor; digit keys 0-9 set that
   rod directly to the matching digit; C clears the board; H is Hint.
   This is a fast path for sighted keyboard users on top of (not
   instead of) the per-bead Tab/Enter/Space toggling wired in
   makeBeadAccessible() above, which is what screen-reader users
   actually navigate with.
═══════════════════════════════════════════ */
let keyCursor = null; // rod index highlighted for arrow/digit control

function setKeyCursor(idx) {
  const S = curS();
  keyCursor = clamp(idx, 0, S.rods - 1);
  rodEls.forEach((elm, i) => elm.classList.toggle('key-cursor', i === keyCursor));
}

function setRodDigit(rodIdx, digit) {
  const S = curS();
  if (digit < E.baseOf(S)) rodState[rodIdx] = E.digitState(digit, S);
}

document.addEventListener('keydown', e => {
  if (shouldIgnoreGameKeys(e) || boardLocked()) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts alone
  if ($('.overlay.show')) return;
  if (e.key === 'ArrowLeft') {
    setKeyCursor((keyCursor === null ? 0 : keyCursor) - 1);
    e.preventDefault();
    return;
  }
  if (e.key === 'ArrowRight') {
    setKeyCursor((keyCursor === null ? -1 : keyCursor) + 1);
    e.preventDefault();
    return;
  }
  if (e.key >= '0' && e.key <= '9') {
    if (keyCursor === null) setKeyCursor(curS().rods - 1); // default to the ones rod
    setRodDigit(keyCursor, +e.key);
    onBeadMoved();
    e.preventDefault();
    return;
  }
  if (e.key === 'c' || e.key === 'C') {
    clearAbacus();
    e.preventDefault();
  }
  if (e.key === 'h' || e.key === 'H') hint();
});

/* ═══ BOOT ═══ */
syncTopBar();
if (!restoreGameState()) startGame();
