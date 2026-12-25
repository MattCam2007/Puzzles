/* ═══════════════════════════════════════════
   Abacus — puzzle engine (pure, DOM-free)
   Board state, question generation, and layout math only: no
   rendering, no storage, no globals from the page. Loaded in the
   browser as `AbacusEngine` (before js/abacus.js) and require()-able
   from Node for the test suite:

     node tests/abacus-engine.test.js

   Keep this file free of document/window/localStorage references.
═══════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AbacusEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ═══════════════════════════════════════════
     ABACUS STYLES
     vertical kinds: heaven beads (×5) above the beam, earth beads (×1)
     below; a bead counts when pushed toward the beam. rows kind
     (schoty): N beads per wire, a bead counts when slid to the left.

     Geometry fields are in abstract units (1 unit = 1 bead height, see
     styleUnits/computeUnit below), not pixels — the board is scaled to
     fit the viewport at render time via a single CSS variable (--u).
       beadH/beadW : bead footprint (vertical: stacking pitch × width;
                     rows: bead diameter × horizontal pitch)
       rodW        : per-rod horizontal pitch (vertical kind only)
       beamH       : crossbar thickness (vertical kind only)
       rowH        : per-row vertical pitch (rows kind only)
       labelW      : place-label gutter width (rows kind only)
       padX/padY   : inner padding between the frame and the beads
       frame       : frame border thickness

       base            : number base of the rods (default 10)
       rods            : traditional rod count; minRods/maxRods bound what
                         the "Rods" setting and the auto-fit may choose
       maxStretch      : how far bead height may grow (see fitLayout) when
                         a narrow screen would leave beads too thin to touch
       alt             : bead indexes painted in the contrast colour
  ═══════════════════════════════════════════ */
  const STYLES = {
    soroban: { kind: 'vertical', rods: 9, minRods: 5, maxRods: 13, heaven: 1, earth: 4,
               beadH: 1, beadW: 2.0, rodW: 2.4, beamH: 0.62, maxStretch: 1.8,
               padX: 0.3, padY: 0.22, frame: 0.26, name: 'Soroban',
               icon: '🇯🇵', desc: 'Japanese — one 5-bead, four 1-beads' },
    soroban5: { kind: 'vertical', rods: 9, minRods: 5, maxRods: 13, heaven: 1, earth: 5,
               beadH: 1, beadW: 2.0, rodW: 2.4, beamH: 0.62, maxStretch: 1.8,
               padX: 0.3, padY: 0.22, frame: 0.26, name: 'Meiji Soroban',
               icon: '🏯', desc: 'Older Japanese — one 5-bead, five 1-beads' },
    suanpan: { kind: 'vertical', rods: 9, minRods: 5, maxRods: 13, heaven: 2, earth: 5,
               beadH: 1, beadW: 1.8, rodW: 2.2, beamH: 0.62, maxStretch: 1.8,
               padX: 0.3, padY: 0.22, frame: 0.26, name: 'Suanpan',
               icon: '🇨🇳', desc: 'Chinese — two 5-beads, five 1-beads' },
    schoty:  { kind: 'rows', rods: 7, minRods: 5, maxRods: 9, beads: 10,
               beadH: 1, beadW: 1.25, rowH: 1.35, labelW: 1.6, maxStretch: 1.8,
               padX: 0.4, padY: 0.2, frame: 0.26, name: 'Schoty', alt: [4, 5],
               icon: '🇷🇺', desc: 'Russian — ten beads on each wire' },
    school:  { kind: 'rows', rods: 10, minRods: 5, maxRods: 10, beads: 10,
               beadH: 1, beadW: 1.25, rowH: 1.25, labelW: 1.6, maxStretch: 1.8,
               padX: 0.4, padY: 0.2, frame: 0.26, name: 'School Frame', alt: [5, 6, 7, 8, 9],
               icon: '🏫', desc: 'Classroom frame — ten beads in two colours of five' },
    roman:   { kind: 'vertical', rods: 7, minRods: 5, maxRods: 7, heaven: 1, earth: 4,
               beadH: 1, beadW: 1.0, rodW: 1.8, beamH: 0.7, maxStretch: 1.15,
               padX: 0.3, padY: 0.22, frame: 0.3, name: 'Roman',
               labels: ['M̅', 'C̅', 'X̅', 'M', 'C', 'X', 'I'],
               icon: '🏛️', desc: 'Pocket hand abacus — pebbles in grooves' },
    nepo:    { kind: 'vertical', rods: 7, minRods: 5, maxRods: 7, heaven: 3, earth: 4, base: 20,
               beadH: 1, beadW: 1.6, rodW: 2.1, beamH: 0.62, maxStretch: 1.8,
               padX: 0.3, padY: 0.22, frame: 0.26, name: 'Nepohualtzintzin',
               icon: '🌽', desc: 'Mesoamerican — counts in twenties, three 5-beads, four 1-beads' },
    binary:  { kind: 'vertical', rods: 10, minRods: 8, maxRods: 12, heaven: 0, earth: 1, base: 2,
               beadH: 1, beadW: 1.5, rodW: 1.8, beamH: 0.62, maxStretch: 2.4,
               padX: 0.3, padY: 0.22, frame: 0.26, name: 'Binary',
               icon: '💾', desc: 'One bead a rod — 1, 2, 4, 8, 16…' },
  };

  function baseOf(S) { return S.base || 10; }
  /* Height of the zone above the beam, in units: no zone when a style has
     no upper beads. */
  function heavenZone(S) { return S.heaven ? (S.heaven + 1) * S.beadH : 0; }

  const PLACE_NAMES = ['1', '10', '100', '1K', '10K', '100K', '1M', '10M', '100M', '1B', '10B', '100B', '1T'];

  function shortNumber(n) {
    for (const [v, suffix] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e4, 'K']]) {
      if (n >= v) return (Math.round(n / v * (suffix === 'K' ? 10 : 1) * 10) / 10) + suffix;
    }
    return String(n);
  }

  /* Labels are aligned from the ones rod, so a board shown with fewer rods
     than usual still labels each place correctly. */
  function placeLabel(rodIdx, S) {
    const place = S.rods - 1 - rodIdx;
    if (S.labels) return S.labels[S.labels.length - 1 - place] || '';
    if (baseOf(S) !== 10) return shortNumber(Math.pow(baseOf(S), place));
    return PLACE_NAMES[place] || '';
  }

  /* ═══════════════════════════════════════════
     RESPONSIVE SCALING
     styleUnits() reports a style's board footprint in abstract units.
     computeUnit() finds the largest px-per-unit that fits an available
     box without exceeding it on either axis, clamped to [min, max].
  ═══════════════════════════════════════════ */
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function styleUnits(style, styles) {
    const S = (styles || STYLES)[style];
    if (S.kind === 'vertical') {
      const stackH = heavenZone(S) + S.beamH + (S.earth + 1) * S.beadH;
      return {
        w: S.rods * S.rodW + 2 * S.padX + 2 * S.frame,
        h: stackH + 2 * S.padY + 2 * S.frame,
      };
    }
    return {
      w: (S.beads + 1) * S.beadW + S.labelW + 2 * S.padX + 2 * S.frame,
      h: S.rods * S.rowH + 2 * S.padY + 2 * S.frame,
    };
  }

  function computeUnit(availW, availH, style, opts, styles) {
    opts = opts || {};
    const min = opts.min !== undefined ? opts.min : 9;
    const max = opts.max !== undefined ? opts.max : 46;
    const u = styleUnits(style, styles);
    const raw = Math.min(availW / u.w, availH / u.h);
    return clamp(raw, min, max);
  }

  /* Finger-first layout. Decides how many rods to show and how tall beads
     should be so they are comfortable to touch, returning
     { S, unit, finger }: S is a copy of the style with rods/beadH (and
     rowH) adjusted, unit is px per unit, finger is the smaller bead
     dimension in px.

       opts.rods    : 'auto' or a number (clamped to the style's limits)
       opts.minRods : digits that must stay visible (value or question)

     Auto shows the MOST rods that still give a comfortable bead. If no
     rod count reaches that (short landscape phones are height-bound), it
     shows the most rods that come within a pixel of the best possible. */
  const FINGER_PX = 38;     // smallest comfortable bead dimension
  const STRETCH_PX = 46;    // stop making beads taller beyond this

  function layoutFor(style, rods, availW, availH, opts, styles) {
    const S = Object.assign({}, (styles || STYLES)[style], { rods });
    const map = { [style]: S };
    const unit = computeUnit(availW, availH, style, opts, map);
    const base = S.beadH, rowGap = S.kind === 'rows' ? S.rowH - S.beadH : 0;
    const slots = S.kind === 'rows' ? rods : (S.heaven ? S.heaven + 1 : 0) + S.earth + 1;
    const spare = availH / unit - styleUnits(style, map).h;     // unused units of height
    const k = clamp(Math.min(STRETCH_PX / (unit * base), 1 + spare / (slots * base)), 1, S.maxStretch || 1);
    S.beadH = base * Math.floor(k * 50) / 50;                   // quantised: small resizes don't rebuild
    if (S.kind === 'rows') S.rowH = S.beadH + rowGap;
    return { S, unit, finger: unit * Math.min(S.beadH, S.beadW) };
  }

  function fitLayout(style, availW, availH, opts, styles) {
    opts = opts || {};
    const base = (styles || STYLES)[style];
    const lo = base.minRods || base.rods, hi = base.maxRods || base.rods;
    const need = clamp(opts.minRods || 0, lo, hi);
    const at = n => layoutFor(style, n, availW, availH, opts, styles);
    if (opts.rods && opts.rods !== 'auto') return at(clamp(+opts.rods || base.rods, need, hi));
    const options = [];
    for (let n = Math.max(base.rods, need); n >= need; n--) options.push(at(n));
    const best = Math.max(...options.map(o => o.finger));
    const target = Math.min(FINGER_PX, best - 1);
    return options.find(o => o.finger >= target);
  }

  /* ═══════════════════════════════════════════
     DIFFICULTY LEVELS
     add: operand range for +/− chains. mul: range of the first two
     factors; mulChain: range of extra chain factors (kept small so long
     chains stay on the board). div: divisor range; divAns: quotient
     range (division is built backwards so it always divides evenly).
  ═══════════════════════════════════════════ */
  const LEVELS = {
    easy:   { add: [1, 9],      mul: [2, 5],  mulChain: [2, 3], div: [2, 5],  divAns: [1, 9]   },
    medium: { add: [1, 99],     mul: [2, 9],  mulChain: [2, 4], div: [2, 9],  divAns: [2, 12]  },
    hard:   { add: [10, 999],   mul: [3, 12], mulChain: [2, 5], div: [3, 12], divAns: [3, 25]  },
    expert: { add: [100, 9999], mul: [6, 25], mulChain: [2, 6], div: [4, 20], divAns: [10, 99] },
  };

  /* ═══════════════════════════════════════════
     BOARD STATE
     vertical: [{h, e}, ...] active-bead counts per rod.
     rows (schoty): [count, ...] active-bead count per wire.
  ═══════════════════════════════════════════ */
  function freshState(style, styles) {
    const S = (styles || STYLES)[style];
    return S.kind === 'vertical'
      ? Array.from({ length: S.rods }, () => ({ h: 0, e: 0 }))
      : Array.from({ length: S.rods }, () => 0);
  }

  function abacusValue(state, style, styles) {
    const S = (styles || STYLES)[style];
    let v = 0;
    for (let r = 0; r < S.rods; r++) {
      const place = S.rods - 1 - r;
      const digit = S.kind === 'vertical' ? state[r].h * 5 + state[r].e : state[r];
      v += digit * Math.pow(baseOf(S), place);
    }
    return v;
  }

  function maxBoardValue(style, styles) {
    const S = (styles || STYLES)[style];
    return Math.pow(baseOf(S), S.rods) - 1;
  }

  /* Build a board state whose abacusValue() equals n. Assumes
     0 <= n <= maxBoardValue(style); higher digits are simply 0. */
  function setValue(n, style, styles) {
    const S = (styles || STYLES)[style];
    const state = freshState(style, styles);
    let rem = n;
    for (let r = S.rods - 1; r >= 0; r--) {
      const digit = rem % baseOf(S);
      rem = Math.floor(rem / baseOf(S));
      state[r] = digitState(digit, S);
    }
    return state;
  }

  /* Canonical beads for one digit: as many 5-beads as possible, rest ones. */
  function digitState(digit, S) {
    if (S.kind !== 'vertical') return digit;
    const h = Math.min(S.heaven, Math.floor(digit / 5));
    return { h, e: digit - h * 5 };
  }
  function rodDigit(rod, S) { return S.kind === 'vertical' ? rod.h * 5 + rod.e : rod; }

  /* Digits needed to write n in the style's base. */
  function digitsFor(n, style) {
    const B = baseOf(STYLES[style] || {});
    let d = 1;
    while (n >= B) { n = Math.floor(n / B); d++; }
    return d;
  }

  /* Change the number of rods, keeping the ones rod aligned. Beads on rods
     that disappear are lost, so callers keep enough rods for the value. */
  function resizeState(state, rods, S) {
    const blank = () => (S.kind === 'vertical' ? { h: 0, e: 0 } : 0);
    const keep = state.slice(Math.max(0, state.length - rods));
    return Array.from({ length: rods - keep.length }, blank).concat(keep);
  }

  /* Prefix toggle: clicking bead index i on a group sets the group's
     active count to i (retract) if the bead is already active
     (count > i), otherwise to i + 1 (extend). group is 'h'/'e' for
     vertical rods, or null for a schoty row. Returns a new state array;
     does not mutate the input. */
  function toggleBead(state, style, rodIdx, group, i, styles) {
    const S = (styles || STYLES)[style];
    const next = state.map(r => (S.kind === 'vertical' ? { h: r.h, e: r.e } : r));
    if (S.kind === 'vertical') {
      const cur = next[rodIdx][group];
      next[rodIdx][group] = (i < cur) ? i : i + 1;
    } else {
      const cur = next[rodIdx];
      next[rodIdx] = (i < cur) ? i : i + 1;
    }
    return next;
  }

  /* ═══════════════════════════════════════════
     QUESTION GENERATION
     rng: () => [0,1) — injected so generation is deterministic under
     test and non-deterministic (Math.random) in production.
  ═══════════════════════════════════════════ */
  function randInt(rng, a, b) { return a + Math.floor(rng() * (b - a + 1)); }
  function rr(rng, range) { return randInt(rng, range[0], range[1]); }
  function fmt(n) { return n.toLocaleString('en-US'); }

  const OP_SYMBOLS = { add: ' + ', sub: ' − ', mul: ' × ', div: ' ÷ ' };

  function genQuestion(cfg, rng, styles) {
    const S = (styles || STYLES)[cfg.style];
    const enabled = ['add', 'sub', 'mul', 'div'].filter(o => cfg.ops[o]);
    const op = enabled.length ? enabled[randInt(rng, 0, enabled.length - 1)] : 'add';
    const L = LEVELS[cfg.difficulty] || LEVELS.easy;
    const n = Math.max(2, cfg.chainLen);
    const cap = maxBoardValue(cfg.style, styles);
    // keep +/- operands small enough that n of them fit a small board
    const addHi = Math.max(1, Math.min(L.add[1], Math.floor(cap / n)));
    const addRange = [Math.min(L.add[0], addHi), addHi];
    let nums = [], answer = 0;

    if (op === 'add') {
      for (let i = 0; i < n; i++) nums.push(rr(rng, addRange));
      answer = nums.reduce((a, b) => a + b, 0);
      // guaranteed-safe fallback: if the board is too small for this
      // difficulty's range, clamp to the smallest chain that still fits
      if (answer > cap) { nums = Array.from({ length: n }, () => 1); answer = n; }
    } else if (op === 'sub') {
      const terms = [];
      for (let i = 0; i < n - 1; i++) terms.push(rr(rng, addRange));
      const tsum = terms.reduce((a, b) => a + b, 0);
      const start = tsum + rr(rng, addRange);
      nums = [start, ...terms];
      answer = start - tsum;
      if (start > cap) {
        // smallest guaranteed-nonnegative chain: n-1 ones subtracted from n
        const t2 = Array.from({ length: n - 1 }, () => 1);
        nums = [n, ...t2];
        answer = n - (n - 1);
      }
    } else if (op === 'mul') {
      let found = false;
      for (let t = 0; t < 40; t++) {
        nums = [rr(rng, L.mul), rr(rng, L.mul)];
        for (let i = 2; i < n; i++) nums.push(rr(rng, L.mulChain));
        answer = nums.reduce((a, b) => a * b, 1);
        if (answer <= cap) { found = true; break; }
      }
      if (!found) {
        // guaranteed to fit any board with cap >= 2^n: all factors of 2
        nums = Array.from({ length: n }, () => 2);
        answer = Math.pow(2, n);
        if (answer > cap) { nums = Array.from({ length: n }, () => 1); answer = 1; }
      }
    } else {
      let found = false;
      for (let t = 0; t < 40; t++) {
        answer = rr(rng, L.divAns);
        const divs = [rr(rng, L.div)];
        for (let i = 2; i < n; i++) divs.push(rr(rng, L.mulChain));
        const start = answer * divs.reduce((a, b) => a * b, 1);
        if (start <= cap) { nums = [start, ...divs]; found = true; break; }
      }
      if (!found) {
        // guaranteed to fit: dividend n, divided by 1 (n-1) times
        nums = [n, ...Array.from({ length: n - 1 }, () => 1)];
        answer = n;
        if (answer > cap) { nums = [1, ...Array.from({ length: n - 1 }, () => 1)]; answer = 1; }
      }
    }

    return makeQuestion(op, nums, baseOf(S));
  }

  /* ═══════════════════════════════════════════
     WORKING A QUESTION NUMBER BY NUMBER
     makeQuestion() records, for every number in the chain, the total the
     board must show once that number has been worked (steps[i].to) plus
     its digit-level sub-steps (steps[i].subs):
       + / −  one sub-step per digit, largest place first
       ×      in place, right to left: each digit d of the running total
              is swapped for d × factor
       ÷      in place, left to right: take away quotient digit × divisor
              and leave the quotient digit behind
     buildTrack() flattens that into the list of totals the player has to
     hit, according to the "working" setting:
       numbers : every number in turn (default)
       digits  : every digit of every number
       answer  : only the final answer
  ═══════════════════════════════════════════ */
  const WORKING = ['numbers', 'digits', 'answer'];

  function digitParts(n, B) {   // [{d, p}] non-zero digits, largest place first
    const out = [];
    for (let p = 1; n > 0; p *= B) { const d = n % B; if (d) out.unshift({ d, p }); n = Math.floor(n / B); }
    return out;
  }

  function subSteps(op, from, num, B) {
    let v = from;
    const out = [];
    const push = (to, label) => { if (to !== v) out.push({ to, label }); v = to; };
    if (op === 'add' || op === 'sub') {
      const sign = op === 'add' ? 1 : -1;
      digitParts(num, B).forEach(({ d, p }) =>
        push(v + sign * d * p, `${sign > 0 ? 'Add' : 'Take away'} ${fmt(d * p)}`));
    } else if (op === 'mul') {
      digitParts(from, B).reverse().forEach(({ d, p }) =>
        push(v - d * p + d * num * p, `${d} × ${num} = ${d * num}: swap the ${fmt(d * p)} for ${fmt(d * num * p)}`));
    } else {
      digitParts(from / num, B).forEach(({ d, p }) =>
        push(v - d * num * p + d * p,
          `${num} × ${fmt(d * p)} = ${fmt(d * num * p)}: take that away, put ${fmt(d * p)} back`));
    }
    return out;
  }

  function makeQuestion(op, nums, base) {
    const B = base || 10;
    const steps = [{ to: nums[0], label: `Set ${fmt(nums[0])}`, subs: [{ to: nums[0], label: `Set ${fmt(nums[0])}` }] }];
    let v = nums[0];
    nums.slice(1).forEach(num => {
      const to = op === 'add' ? v + num : op === 'sub' ? v - num : op === 'mul' ? v * num : v / num;
      const verb = { add: 'Add', sub: 'Take away', mul: 'Multiply by', div: 'Divide by' }[op];
      const label = `${verb} ${fmt(num)}`;
      const subs = subSteps(op, v, num, B);
      steps.push({ to, label, subs: subs.length ? subs : [{ to, label }] });
      v = to;
    });
    const text = nums.length > 1 ? nums.map(fmt).join(OP_SYMBOLS[op]) + ' =' : steps[0].label;
    return { op, nums, answer: v, steps, text };
  }

  function buildTrack(q, working) {
    if (working === 'answer') {
      return [{ n: q.steps.length - 1, to: q.answer, label: 'Set the answer',
                subs: q.steps.reduce((a, st) => a.concat(st.subs), []) }];
    }
    if (working === 'digits') {
      return q.steps.reduce((a, st, n) =>
        a.concat(st.subs.map(x => ({ n, to: x.to, label: x.label, subs: [x] }))), []);
    }
    return q.steps.map((st, n) => ({ n, to: st.to, label: st.label, subs: st.subs }));
  }

  /* Largest value the board ever has to hold for this question. */
  function questionPeak(q) {
    return Math.max(...q.steps.map(st => Math.max(st.to, ...st.subs.map(x => x.to))));
  }

  /* ═══════════════════════════════════════════
     MOVE COACH
     nextMove() looks at the actual beads and the total to reach, and
     returns the next single-digit move: { kind, text, after, changed }.
     It works from the remaining difference, so it also recovers from
     mistakes and copes with half-finished carries.
       kind    : direct | five | carry | exchange
       after   : board state once the move is done
       changed : [{ rod, group, i }] beads that move
  ═══════════════════════════════════════════ */
  const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  function plural(n, word) { return `${WORDS[n] || n} ${word}${n === 1 ? '' : 's'}`; }
  function placeName(rodIdx, S) {
    const l = placeLabel(rodIdx, S);
    return (/^\d+$/.test(l) ? l + 's' : l) + (S.kind === 'rows' ? ' wire' : ' rod');
  }

  function rodMove(rod, d, sign, S) {
    const B = baseOf(S), cur = rodDigit(rod, S), n = cur + sign * d;
    const side = S.kind === 'rows' ? 'wire above' : 'rod to the left';
    const five = S.kind === 'vertical' && S.heaven > 0;
    const op = sign > 0 ? '+' : '−', inv = sign > 0 ? '−' : '+';
    if (n < 0 || n >= B) {
      const c = B - d;
      let here = '';
      if (c > 0) {
        const inner = rodMove(rod, c, -sign, S);
        const detail = inner.kind === 'five' ? ` (${inner.sum})` : '';
        here = sign > 0 ? `take away ${c} here${detail}, then ` : `, then add ${c} here${detail}`;
      }
      const sum = `${op}${d} = ${op}${B}${c ? ` ${inv} ${c}` : ''}`;
      return { kind: 'carry', sum, text: sign > 0
        ? `${sum}: ${here}add 1 on the ${side}.`
        : `${sum}: take 1 from the ${side}${here}.` };
    }
    if (!five) {
      const dir = S.kind === 'rows' ? (sign > 0 ? 'left' : 'right') : (sign > 0 ? 'up' : 'down');
      return { kind: 'direct', sum: op + d, text: `slide ${plural(d, 'bead')} ${dir}.` };
    }
    const to = digitState(n, S), dh = (to.h - rod.h) * sign, de = (to.e - rod.e) * sign;
    if (dh >= 0 && de >= 0) {
      const parts = [];
      if (dh) parts.push(`${plural(dh, '5-bead')} ${sign > 0 ? 'down' : 'up'}`);
      if (de) parts.push(`${plural(de, '1-bead')} ${sign > 0 ? 'up' : 'down'}`);
      return { kind: 'direct', sum: op + d, text: `move ${parts.join(' and ')}.` };
    }
    const sum = `${op}${d} = ${op}${5 * dh} ${inv} ${-de}`;
    return { kind: 'five', sum, text: `${sum}: ${plural(dh, '5-bead')} ${sign > 0 ? 'down' : 'up'}, ` +
      `${plural(-de, '1-bead')} ${sign > 0 ? 'down' : 'up'}.` };
  }

  function nextMove(state, style, target, styles) {
    const S = (styles || STYLES)[style], B = baseOf(S);
    const v = abacusValue(state, style, styles);
    const over = state.findIndex(r => rodDigit(r, S) >= B);
    if (v === target && over < 0) return null;
    let move, newValue = v;
    if (over >= 0) {
      move = { kind: 'exchange', text: `The ${placeName(over, S)} holds ${rodDigit(state[over], S)}. ` +
        `Trade ${B} of it for 1 on the next place up.` };
      if (over === 0) return null;   // nowhere to carry to
    } else {
      const sign = target > v ? 1 : -1;
      const { d, p } = digitParts(Math.abs(target - v), B)[0];
      const rodIdx = S.rods - 1 - Math.round(Math.log(p) / Math.log(B));
      newValue = v + sign * d * p;
      move = rodMove(state[rodIdx], d, sign, S);
      move.text = `On the ${placeName(rodIdx, S)}: ${move.text}`;
    }
    // rods whose digit doesn't change keep the exact beads the player used
    const after = setValue(newValue, style, styles).map((r, i) =>
      (rodDigit(r, S) === rodDigit(state[i], S) ? state[i] : r));
    const changed = [];
    const diff = (rod, group, a, b) => { for (let i = Math.min(a, b); i < Math.max(a, b); i++) changed.push({ rod, group, i }); };
    after.forEach((r, i) => {
      if (S.kind === 'vertical') { diff(i, 'h', state[i].h, r.h); diff(i, 'e', state[i].e, r.e); }
      else diff(i, null, state[i], r);
    });
    return Object.assign(move, { after, changed });
  }

  /* ═══════════════════════════════════════════
     READ-THE-BEADS QUESTIONS — a number plus three plausible misreadings
  ═══════════════════════════════════════════ */
  const READ_RANGE = { easy: [1, 99], medium: [10, 999], hard: [1000, 99999], expert: [100000, 9999999] };

  function genRead(cfg, rng, styles) {
    const cap = maxBoardValue(cfg.style, styles);
    const [lo, hi] = READ_RANGE[cfg.difficulty] || READ_RANGE.easy;
    const top = Math.min(hi, cap);
    const answer = randInt(rng, Math.min(lo, Math.ceil(top / 10)), top);
    const B = baseOf((styles || STYLES)[cfg.style]);
    const set = new Set([answer]);
    for (let t = 0; t < 200 && set.size < 4; t++) {
      const p = Math.pow(B, randInt(rng, 0, digitParts(answer, B).length));
      const delta = [1, -1, 5, -5, 2, -2][randInt(rng, 0, 5)] * p;
      const x = answer + delta;
      if (x > 0 && x <= cap) set.add(x);
    }
    for (let x = 1; set.size < 4; x++) set.add(x);
    const choices = [...set];
    for (let i = choices.length - 1; i > 0; i--) {
      const j = randInt(rng, 0, i);
      [choices[i], choices[j]] = [choices[j], choices[i]];
    }
    return { answer, choices };
  }

  /* ═══════════════════════════════════════════
     GAME MODES
       timer  : none | up | down
       best   : 'high' (score) | 'low' (time) | null — scored modes
       coach  : hints and coaching available
  ═══════════════════════════════════════════ */
  const MODES = [
    { id: 'learn',     icon: '🎓', label: 'Learn',      timer: 'none', best: null,   coach: true,
      desc: 'Short guided lessons that light up the beads to move.' },
    { id: 'practice',  icon: '✏️', label: 'Practice',   timer: 'up',   best: null,   coach: true,
      desc: 'Endless questions with coaching, no pressure.' },
    { id: 'callout',   icon: '📣', label: 'Call-out',   timer: 'up',   best: null,   coach: true,
      desc: 'See one number at a time. Work it to get the next.' },
    { id: 'flash',     icon: '⚡', label: 'Flash',      timer: 'none', best: null,   coach: false,
      desc: 'Numbers flash past. Keep up, then set the total.' },
    { id: 'read',      icon: '👀', label: 'Read beads', timer: 'up',   best: null,   coach: false,
      desc: 'The board shows a number. Pick what it says.' },
    { id: 'sprint',    icon: '🏁', label: 'Sprint 10',  timer: 'up',   best: 'low',  coach: false,
      desc: 'Ten questions as fast as you can.' },
    { id: 'trial',     icon: '⏱', label: 'Time Trial', timer: 'down', best: 'high', coach: false,
      desc: 'As many questions as you can before time runs out.' },
    { id: 'survival',  icon: '❤️', label: 'Survival',   timer: 'down', best: 'high', coach: false,
      desc: 'Every number you finish buys a few more seconds.' },
    { id: 'freestyle', icon: '🧮', label: 'Freestyle',  timer: 'none', best: null,   coach: false,
      desc: 'Just the abacus and a readout.' },
  ];
  function modeInfo(id) { return MODES.find(m => m.id === id) || MODES[1]; }

  const SPRINT_COUNT = 10;
  const SURVIVAL = { start: 30, max: 90, bonus: { easy: 4, medium: 7, hard: 11, expert: 16 } };
  /* Seconds earned for finishing number `track[idx]` — the same total for a
     question however finely the working is divided. */
  function survivalBonus(difficulty, numbers, trackLen) {
    return (SURVIVAL.bonus[difficulty] || SURVIVAL.bonus.easy) * numbers / trackLen;
  }

  /* ═══════════════════════════════════════════
     LESSONS — tasks are plain [op, ...numbers]; the move coach supplies
     the step-by-step guidance, so lessons work on every style. Lessons
     that make no sense for a style are left out.
  ═══════════════════════════════════════════ */
  function lessonsFor(style) {
    const S = STYLES[style], B = baseOf(S);
    const five = S.kind === 'vertical' && S.heaven > 0;
    const on = S.kind === 'rows' ? 'slide beads to the left' : five
      ? 'push beads toward the crossbar' : 'push the bead up to the bar';
    const set = ns => ns.map(n => ['add', n]);
    const pairs = { 10: 'ten', 20: 'twenty', 2: 'two' }[B];
    const L = [];
    L.push({ id: 'set', title: 'Set a number',
      intro: `To count a bead, ${on}. ` + (S.kind === 'rows'
        ? 'Every bead on the left of the bottom wire is worth 1.'
        : five ? 'Below the bar each bead is worth 1; above it each is worth 5. Try your thumb for pushing the lower beads up and your index finger for everything else.'
          : 'The rod on the far right is worth 1, the next 2, then 4, 8 and so on.'),
      tasks: set(B === 2 ? [1, 2, 3, 5, 10] : [1, 3, 5, 7, 9, 4]) });
    L.push({ id: 'places', title: 'Bigger numbers',
      intro: `Each ${S.kind === 'rows' ? 'wire up' : 'rod to the left'} is worth ${B} times more. Set the biggest place first, just as you read the number.`,
      tasks: set(B === 20 ? [20, 27, 60, 145, 400] : B === 2 ? [12, 21, 37, 64, 100] : [10, 25, 60, 308, 5264]) });
    L.push({ id: 'add', title: 'Adding',
      intro: 'Set the first number, then add the second on top of it. Start from the biggest place and never clear in between.',
      tasks: B === 2 ? [['add', 1, 2], ['add', 5, 2], ['add', 8, 5], ['add', 16, 9]]
        : [['add', 1, 2], ['add', 2, 5], ['add', 6, 3], ['add', 11, 22], ['add', 52, 26]] });
    if (five) L.push({ id: 'five', title: 'Friends of five',
      intro: 'Not enough 1-beads left? Add 5 and take back the extra. 4 and 1 are friends of five, and so are 3 and 2: +4 is +5 −1, and +3 is +5 −2.',
      tasks: [['add', 4, 1], ['add', 3, 4], ['add', 4, 3], ['add', 3, 2], ['add', 43, 24]] });
    L.push({ id: 'carry', title: `Friends of ${pairs}`,
      intro: B === 2 ? 'A rod holds only one bead. To add another, take the bead away and add 1 on the rod to the left.'
        : `When a ${S.kind === 'rows' ? 'wire' : 'rod'} is full, carry. Add 1 on the next place up and take away what is left over: +8 is +${B} −${B - 8}.`,
      tasks: B === 2 ? [['add', 1, 1], ['add', 2, 2], ['add', 5, 1], ['add', 6, 6]]
        : [['add', B - 1, 1], ['add', B - 2, 4], ['add', B - 3, 5], ['add', B - 4, 7], ['add', B + 8, B - 5]] });
    L.push({ id: 'ripple', title: 'Carries that keep going',
      intro: 'Sometimes the next place is full too. Clear it and carry again until a place has room.',
      tasks: B === 2 ? [['add', 3, 1], ['add', 7, 1], ['add', 15, 3]]
        : [['add', B * B - 1, 1], ['add', B * B - 5, 8], ['add', B * B * B - 1, 2]] });
    L.push({ id: 'sub', title: 'Taking away',
      intro: 'Subtraction is addition in reverse. Take away from the biggest place first.',
      tasks: B === 2 ? [['sub', 3, 1], ['sub', 7, 5], ['sub', 13, 8]]
        : [['sub', 4, 2], ['sub', 9, 5], ['sub', 8, 6], ['sub', 49, 26]].concat(five ? [['sub', 5, 1], ['sub', 6, 3], ['sub', 7, 4]] : []) });
    L.push({ id: 'borrow', title: 'Borrowing',
      intro: `Not enough on this place? Take 1 from the next place up and give back the difference` +
        (B === 2 ? '.' : `: −8 is −${B} +${B - 8}.`),
      tasks: B === 2 ? [['sub', 2, 1], ['sub', 4, 1], ['sub', 10, 3]]
        : [['sub', B, 1], ['sub', B + 2, 5], ['sub', B + 3, 8], ['sub', 3 * B + 1, B + 4], ['sub', B * B, 1]] });
    L.push({ id: 'mul', title: 'Multiplying',
      intro: 'Set the first number. Then, from right to left, swap each digit for that digit times the multiplier. Your times tables do the maths; the beads remember it.',
      tasks: B === 2 ? [['mul', 3, 2], ['mul', 5, 3]] : [['mul', 4, 2], ['mul', 12, 3], ['mul', 23, 4], ['mul', 23, 14]] });
    L.push({ id: 'div', title: 'Dividing',
      intro: 'Work left to right. See how many times the divisor fits, take that amount away, and leave the count behind.',
      tasks: B === 2 ? [['div', 6, 2], ['div', 15, 3]] : [['div', 8, 2], ['div', 36, 3], ['div', 92, 4], ['div', 322, 14]] });
    return L;
  }

  function lessonQuestion(task, style) {
    return makeQuestion(task[0], task.slice(1), baseOf(STYLES[style]));
  }

  /* ═══════════════════════════════════════════
     BEST-SCORE KEY (D2 fix)
     Distinguishes trials by difficulty, duration, chain length and the
     enabled-operation set, so scores earned under different question
     shapes never collide in the same "Best" slot.
  ═══════════════════════════════════════════ */
  function bestKey(cfg) {
    const opsOn = ['add', 'sub', 'mul', 'div'].filter(o => cfg.ops && cfg.ops[o]).sort().join('') || 'none';
    const mode = cfg.mode === 'sprint' || cfg.mode === 'survival' ? cfg.mode : `trial`;
    const length = mode === 'trial' ? `-${cfg.trialSecs}` : '';
    // answer-only trials keep the original key, so earlier bests survive
    const work = !cfg.working || cfg.working === 'answer' ? '' : `-${cfg.working}`;
    return `${mode}-${cfg.difficulty}${length}-c${cfg.chainLen}-${opsOn}${work}`;
  }

  /* ═══════════════════════════════════════════
     KINETIC BEADS — pure 1D track physics for one group (the heaven
     beads on a rod, the earth beads on a rod, or one schoty row).
     Position 0 = touching the active wall; position increases moving
     away from it. A bead's rest position (not being dragged) is
     index * beadSize if it's active (index < count), or
     (index + 1) * beadSize if it's inactive — the same one-slot gap
     js/abacus.js's renderBeads() already draws between the active and
     inactive clusters (without it, toggling a bead would never actually
     move it, which defeats the point of a kinetic abacus). The mapping
     from this abstract "distance from wall" back to actual screen
     top/left per group type is a rendering concern in js/abacus.js, not
     here.
  ═══════════════════════════════════════════ */

  function _restPos(i, count, beadSize) {
    return (i < count ? i : i + 1) * beadSize;
  }

  /* Which bead the pointer is actually over, given a track position.
     Beads do NOT tile the track uniformly: with `count` active, slots
     0..count-1 hold the active beads, slot `count` is the empty gap,
     and slots count+1..groupSize hold the inactive ones. Ignoring that
     gap (or rounding instead of flooring) makes a press land on a
     different bead than the one under the finger — off by one at the
     gap, off by two past it. */
  function beadIndexAtTrack(t, count, groupSize, beadSize) {
    const slot = clamp(Math.floor(t / beadSize), 0, groupSize);
    if (slot < count) return slot;
    if (slot > count) return clamp(slot - 1, 0, groupSize - 1);
    // exactly in the gap — grab whichever neighbouring cluster is nearer
    if (count > 0 && (t - count * beadSize) < beadSize / 2) return count - 1;
    return clamp(count, 0, groupSize - 1);
  }

  /* The active count implied by having dragged bead `dragIndex` to
     `beadPos`. Because a drag shoves the beads ahead of it and cannot
     pull the ones behind, grabbing bead i can only ever resolve to
     i active-beads-before-it (pushed away from the wall) or i+1 (pushed
     toward it) — so the decision is just which rest slot the dragged
     bead ended up nearer. This is what makes a drag predictable: what
     you see the grabbed bead do is exactly what you get. Sweeping the
     whole group still works naturally — drag the outermost bead to the
     wall and every bead ahead of it is shoved along too. */
  function countFromDrag(beadPos, dragIndex, beadSize) {
    return beadPos < (dragIndex + 0.5) * beadSize ? dragIndex + 1 : dragIndex;
  }

  /* Free (unquantised) positions of every bead in a group — currently
     at `count` active — while bead dragIndex is being dragged to
     dragPos. The dragged bead follows the pointer exactly (clamped to
     the track); beads between it and whichever wall it's moving toward
     get shoved along so no two beads ever sit closer than beadSize
     apart; beads on the other side (which a real abacus can't pull
     along) stay put at their own rest position. Passing `count` (rather
     than assuming a gapless track) means the very first frame of a drag
     — before the pointer has moved at all — reproduces renderBeads()'s
     rest positions exactly, so there's no phantom jump when a drag
     begins. All arguments are primitives, so there is no shared mutable
     state to worry about — each call returns a fresh array. */
  function shovePositions(count, groupSize, dragIndex, dragPos, beadSize) {
    const trackMax = groupSize * beadSize;
    const positions = new Array(groupSize);
    positions[dragIndex] = clamp(dragPos, 0, trackMax);
    for (let i = dragIndex - 1; i >= 0; i--) {
      positions[i] = Math.min(_restPos(i, count, beadSize), positions[i + 1] - beadSize);
    }
    for (let i = dragIndex + 1; i < groupSize; i++) {
      positions[i] = Math.max(_restPos(i, count, beadSize), positions[i - 1] + beadSize);
    }
    return positions;
  }

  /* ═══════════════════════════════════════════
     CONFIG MIGRATION — collapses the v1 four-mode shape (freestyle /
     practice / flow / trial, with practice always Check-button-gated)
     down to three modes (freestyle / practice / trial) plus a single
     requireCheck toggle: v1's "flow" becomes practice with
     requireCheck: false (auto-advance), and v1's button-based practice
     becomes practice with requireCheck: false too, since auto-advance
     is now the default behaviour rather than a separate mode. Also
     back-fills the Phase 5 appearance keys for a config saved before
     they existed. Idempotent and does not mutate its input.
  ═══════════════════════════════════════════ */
  function migrateCfg(oldCfg) {
    const c = Object.assign({}, oldCfg);
    if (c.mode === 'flow') c.mode = 'practice';
    if (!MODES.some(m => m.id === c.mode)) c.mode = 'practice';
    if (WORKING.indexOf(c.working) < 0) c.working = 'numbers';
    if (c.style !== undefined && !STYLES[c.style]) c.style = 'soroban';
    if (typeof c.requireCheck !== 'boolean') c.requireCheck = false;
    if (typeof c.beadShape !== 'string') c.beadShape = 'auto';
    if (typeof c.beadMaterial !== 'string') c.beadMaterial = 'themed';
    return c;
  }

  /* ═══════════════════════════════════════════
     APPEARANCE — bead shape, bead material and board finish are three
     independent axes (mechanics — rod/bead counts, arithmetic — stay
     entirely determined by `style`). CSS keys off these ids directly
     ([data-bead-shape], [data-bead-material], [data-frame] in
     css/abacus.css); shape rules only ever set geometry and material
     rules only ever set colour, so any combination renders cleanly.
  ═══════════════════════════════════════════ */
  const SHAPES = [
    { id: 'auto',           label: 'Style default',  icon: '✨' },
    { id: 'biconical',      label: 'Biconical',       icon: '💠' },
    { id: 'soft-biconical', label: 'Soft biconical',  icon: '🔷' },
    { id: 'oblate',         label: 'Oblate',          icon: '⬭'  },
    { id: 'sphere',         label: 'Sphere',          icon: '⚪' },
    { id: 'barrel',         label: 'Barrel',          icon: '🛢️' },
    { id: 'lentil',         label: 'Lentil',          icon: '🫘' },
    { id: 'faceted',        label: 'Faceted',         icon: '💎' },
    { id: 'pebble',         label: 'Pebble',          icon: '🪨' },
  ];

  const MATERIALS = [
    { id: 'themed',     label: 'Match app theme', icon: '🎨' },
    { id: 'dark-wood',  label: 'Dark wood',        icon: '🟤' },
    { id: 'light-wood', label: 'Light wood',       icon: '🟠' },
    { id: 'ivory',      label: 'Ivory',            icon: '🤍' },
    { id: 'jade',       label: 'Jade',             icon: '🟢' },
    { id: 'brass',      label: 'Brass',            icon: '🟡' },
    { id: 'obsidian',   label: 'Obsidian',         icon: '⚫' },
    { id: 'amber',      label: 'Amber',            icon: '🔶' },
    { id: 'cherry',     label: 'Cherry red',       icon: '🍒' },
    { id: 'lapis',      label: 'Lapis blue',       icon: '🔵' },
    { id: 'rainbow',    label: 'Colour by place',  icon: '🌈' },
  ];

  const FRAMES = [
    { id: 'theme',    label: 'Match app theme', icon: '🎨' },
    { id: 'wood',     label: 'Classic wood',     icon: '🪵' },
    { id: 'dark',     label: 'Dark lacquer',     icon: '🖤' },
    { id: 'brass',    label: 'Antique brass',    icon: '🥇' },
    { id: 'walnut',   label: 'Walnut',           icon: '🌰' },
    { id: 'bamboo',   label: 'Bamboo',           icon: '🎍' },
    { id: 'rosewood', label: 'Rosewood',         icon: '🌹' },
    { id: 'slate',    label: 'Slate',            icon: '🪨' },
    { id: 'maple',    label: 'Pale maple',       icon: '🍁' },
    { id: 'jade',     label: 'Green lacquer',    icon: '🐉' },
  ];

  const AUTO_SHAPE_BY_STYLE = { soroban: 'biconical', suanpan: 'oblate', schoty: 'sphere', roman: 'pebble',
    soroban5: 'biconical', school: 'sphere', nepo: 'pebble', binary: 'barrel' };

  /* 'auto' resolves to the style's traditional bead shape; any explicit
     choice always wins over that default. */
  function resolveBeadShape(style, beadShape) {
    if (beadShape && beadShape !== 'auto') return beadShape;
    return AUTO_SHAPE_BY_STYLE[style] || 'biconical';
  }

  return {
    STYLES, LEVELS, PLACE_NAMES, placeLabel,
    freshState, abacusValue, maxBoardValue, setValue, toggleBead,
    baseOf, heavenZone, digitState, rodDigit, digitsFor, resizeState,
    genQuestion, makeQuestion, buildTrack, questionPeak, nextMove, genRead, bestKey,
    MODES, modeInfo, WORKING, SPRINT_COUNT, SURVIVAL, survivalBonus,
    lessonsFor, lessonQuestion,
    styleUnits, computeUnit, fitLayout,
    beadIndexAtTrack, shovePositions, countFromDrag,
    migrateCfg,
    SHAPES, MATERIALS, FRAMES, resolveBeadShape,
  };
});
