/* ═══════════════════════════════════════════
   Mahjong — tile artwork and look catalogues (pure, DOM-free)
   Exposed as `MahjongTiles`. Every set draws the same 36 kinds, as SVG on a
   30×40 face. Colours are CSS variables (--ink, --red, …) that each tile
   material sets in css/mahjong.css, so any set works on any material.

   Look axes are independent (set × material × back × table): a new entry needs
   a catalogue line here plus, except for sets, one CSS block.
═══════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MahjongTiles = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ── svg helpers ── */
  const RED = 'var(--red)', GREEN = 'var(--green)', BLUE = 'var(--blue)', INK = 'var(--ink)', GOLD = 'var(--gold)';
  const HAN = "'Noto Serif SC','Noto Serif CJK SC','Songti SC','STSong','SimSun','Noto Sans CJK SC',serif";
  const UI = "'Space Grotesk',system-ui,sans-serif";
  const EMOJI = "'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";

  function text(s, x, y, size, fill, font = UI, weight = 700) {
    return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-family="${font}" ` +
      `font-weight="${weight}" text-anchor="middle">${s}</text>`;
  }
  const emoji = (s, y = 28, size = 22) => text(s, 15, y, size, INK, EMOJI, 400);

  /* ═══════════════════════════════════════════
     TRADITIONAL SET
     0–8 dots, 9–17 bamboo, 18–26 characters, 27–30 winds, 31–33 dragons,
     34 flowers, 35 seasons (four pictures each, any two of which match)
  ═══════════════════════════════════════════ */
  const DOTS = [
    [[15, 20]],
    [[15, 10], [15, 30]],
    [[7, 8], [15, 20], [23, 32]],
    [[8.5, 10], [21.5, 10], [8.5, 30], [21.5, 30]],
    [[7.5, 9], [22.5, 9], [15, 20], [7.5, 31], [22.5, 31]],
    [[9, 7.5], [21, 7.5], [9, 21], [21, 21], [9, 33], [21, 33]],
    [[6.5, 5], [15, 9], [23.5, 13], [9.5, 23.5], [20.5, 23.5], [9.5, 34], [20.5, 34]],
    [[9.5, 5], [20.5, 5], [9.5, 15], [20.5, 15], [9.5, 25], [20.5, 25], [9.5, 35], [20.5, 35]],
    [[6, 8], [15, 8], [24, 8], [6, 20], [15, 20], [24, 20], [6, 32], [15, 32], [24, 32]],
  ];
  const DOT_R = [11, 7, 5.6, 5.6, 5, 4.8, 4.3, 4.3, 4.1];
  function dots(n) {
    const r = DOT_R[n - 1], cols = [BLUE, GREEN, RED];
    return DOTS[n - 1].map(([x, y], i) => {
      const c = n === 1 ? RED : n === 7 ? (i < 3 ? GREEN : RED) : n === 8 ? BLUE
        : n === 9 ? cols[Math.floor(i / 3)] : cols[i % 3];
      return `<circle cx="${x}" cy="${y}" r="${r - 0.6}" fill="none" stroke="${c}" stroke-width="1.5"/>` +
        `<circle cx="${x}" cy="${y}" r="${r * 0.5}" fill="${c}"/>` +
        (n === 1 ? `<circle cx="15" cy="20" r="8" fill="none" stroke="${GREEN}" stroke-width="1.4" stroke-dasharray="2.2 2"/>` : '');
    }).join('');
  }

  /* rows of sticks, top to bottom */
  const STICKS = { 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [2, 1, 2], 6: [3, 3], 7: [1, 3, 3], 8: [4, 4], 9: [3, 3, 3] };
  function bamboo(n) {
    if (n === 1) return emoji('🦚', 29, 24);
    const rows = STICKS[n], h = rows.length === 2 ? 16 : 11, pitch = rows.length === 2 ? 19.5 : 13;
    return rows.map((k, r) => Array.from({ length: k }, (_, c) => {
      const x = 15 + (c - (k - 1) / 2) * (k === 4 ? 7 : k === 3 ? 8.5 : 11);
      const y = 20 + (r - (rows.length - 1) / 2) * pitch;
      const odd = (n === 5 && k === 1) || (n === 7 && k === 1) || (n === 9 && c === 1);
      const col = odd ? RED : (n === 9 && c === 2) || (n === 6 && r === 1) ? BLUE : GREEN;
      const bar = dy => `<rect x="${x - 1.7}" y="${y + dy}" width="3.4" height="${h / 2 - 0.6}" rx="1.5" fill="${col}"/>`;
      return bar(-h / 2) + bar(0.6) +
        `<path d="M${x - 2.6} ${y}h5.2" stroke="${col}" stroke-width="1.3" stroke-linecap="round"/>`;
    }).join('')).join('');
  }

  const NUM = '一二三四五六七八九';
  const WINDS = [['東', 'E', 'East wind'], ['南', 'S', 'South wind'], ['西', 'W', 'West wind'], ['北', 'N', 'North wind']];
  const FLOWERS = [['🌸', 'Plum'], ['🌺', 'Orchid'], ['🌻', 'Chrysanthemum'], ['🎋', 'Bamboo plant']];
  const SEASONS = [['🌱', 'Spring'], ['🌞', 'Summer'], ['🍁', 'Autumn'], ['⛄', 'Winter']];

  const caption = (s, c) => text(s, 15, 37.5, 5.6, c);
  function classic(kind, copy, labels) {
    let art, label = '';
    if (kind < 27) {
      const n = kind % 9 + 1;
      label = String(n);
      art = kind < 9 ? dots(n) : kind < 18 ? bamboo(n)
        : text(NUM[n - 1], 15, 17, 16, INK, HAN) + text('萬', 15, 36, 17, RED, HAN);
    } else if (kind < 31) {
      label = WINDS[kind - 27][1];
      art = text(WINDS[kind - 27][0], 15, 29, 25, INK, HAN);
    } else if (kind === 31) art = text('中', 15, 29, 26, RED, HAN);
    else if (kind === 32) art = text('發', 15, 29, 25, GREEN, HAN);
    else if (kind === 33) art = `<rect x="6" y="7" width="18" height="26" rx="1.5" fill="none" stroke="${BLUE}" stroke-width="2.4"/>` +
      `<rect x="9.5" y="10.5" width="11" height="19" fill="none" stroke="${BLUE}" stroke-width="1"/>`;
    // the caption is what tells a beginner these match each other
    else return kind === 34 ? emoji(FLOWERS[copy][0], 26) + caption('FLOWER', RED)
      : emoji(SEASONS[copy][0], 26) + caption('SEASON', BLUE);
    if (!labels || !label) return art;
    return `<g transform="translate(4.4 5) scale(.84)">${art}</g>` + text(label, 5.2, 8.6, 8, INK);
  }
  function classicName(kind, copy) {
    const n = kind % 9 + 1;
    if (kind < 9) return `${n} of dots`;
    if (kind < 18) return `${n} of bamboo`;
    if (kind < 27) return `${n} of characters`;
    if (kind < 31) return WINDS[kind - 27][2];
    if (kind < 34) return ['Red', 'Green', 'White'][kind - 31] + ' dragon';
    return kind === 34 ? `Flower: ${FLOWERS[copy][1]}` : `Season: ${SEASONS[copy][1]}`;
  }

  /* ═══════════════════════════════════════════
     OTHER DRAWN SETS
  ═══════════════════════════════════════════ */
  const poly = (sides, r, rot = -90, inner) => {
    const pts = [], n = inner ? sides * 2 : sides;
    for (let i = 0; i < n; i++) {
      const a = (rot + 360 / n * i) * Math.PI / 180, rr = inner && i % 2 ? inner : r;
      pts.push(`${(Math.cos(a) * rr).toFixed(2)} ${(Math.sin(a) * rr).toFixed(2)}`);
    }
    return `M${pts.join('L')}Z`;
  };
  /* all centred on 0,0 and about 22 across */
  const SHAPES = [
    ['Circle',   BLUE,  'M-10 0a10 10 0 1 0 20 0a10 10 0 1 0-20 0Z'],
    ['Square',   RED,   'M-9-9H9V9H-9Z'],
    ['Triangle', GREEN, 'M0-10L11 9H-11Z'],
    ['Diamond',  GOLD,  'M0-12L9 0L0 12L-9 0Z'],
    ['Star',     GOLD,  poly(5, 12, -90, 5)],
    ['Heart',    RED,   'M0 10C-16 0-11-11-5-10C-2-10 0-7 0-5C0-7 2-10 5-10C11-11 16 0 0 10Z'],
    ['Hexagon',  BLUE,  poly(6, 11.5)],
    ['Plus',     GREEN, 'M-3.6-10.5H3.6V-3.6H10.5V3.6H3.6V10.5H-3.6V3.6H-10.5V-3.6H-3.6Z'],
    ['Moon',     INK,   'M4-11A11 11 0 1 0 4 11A8.5 11 0 0 1 4-11Z'],
    ['Drop',     BLUE,  'M0-12C4-5 8.5-1 8.5 4A8.5 8 0 0 1-8.5 4C-8.5-1-4-5 0-12Z'],
    ['Arrow',    INK,   'M0-12L10-1H4V11H-4V-1H-10Z'],
    ['Burst',    RED,   poly(8, 12, -90, 7)],
  ];
  /* solid, hollow and ringed, so colour is never the only difference */
  function shapes(kind) {
    const [, col, d] = SHAPES[kind % 12], style = Math.floor(kind / 12);
    return `<g transform="translate(15 20)" stroke="${col}" stroke-linejoin="round">` +
      `<path d="${d}" stroke-width="${style ? 2 : 1}" fill="${style ? 'none' : col}"/>` +
      (style === 2 ? `<path d="${d}" transform="scale(.45)" fill="${col}"/>` : '') + '</g>';
  }
  const shapeName = kind => ['Solid', 'Hollow', 'Ringed'][Math.floor(kind / 12)] + ' ' + SHAPES[kind % 12][0].toLowerCase();

  const NUM_SUITS = [[0, BLUE], [2, GREEN], [1, RED], [4, GOLD]];
  function numbers(kind) {
    const [shape, col] = NUM_SUITS[Math.floor(kind / 9)];
    return text(kind % 9 + 1, 15, 25, 27, col, UI, 800) +
      `<path transform="translate(15 33) scale(.38)" d="${SHAPES[shape][2]}" fill="${col}"/>`;
  }
  const numberName = kind => `${kind % 9 + 1}, ${SHAPES[NUM_SUITS[Math.floor(kind / 9)][0]][0].toLowerCase()}`;

  const CARD_SUITS = [
    ['spades', INK, 'M0-11C3-5 10-2 10 4C10 9 4 9 1.5 6L3 11H-3L-1.5 6C-4 9-10 9-10 4C-10-2-3-5 0-11Z'],
    ['hearts', RED, SHAPES[5][2]],
    ['clubs', GREEN, 'M0-11A4.8 4.8 0 0 1 4.4-4.2A4.8 4.8 0 1 1 1.6 4.4L3 11H-3L-1.6 4.4A4.8 4.8 0 1 1-4.4-4.2A4.8 4.8 0 0 1 0-11Z'],
    ['diamonds', BLUE, SHAPES[3][2]],
  ];
  function cards(kind) {
    const [, col, d] = CARD_SUITS[Math.floor(kind / 9)], n = kind % 9 + 1;
    return text(n === 1 ? 'A' : n, 15, 18, 18, col, UI, 800) +
      `<path transform="translate(15 29) scale(.75)" d="${d}" fill="${col}"/>`;
  }
  const cardName = kind => `${kind % 9 ? kind % 9 + 1 : 'Ace'} of ${CARD_SUITS[Math.floor(kind / 9)][0]}`;

  const GLYPHS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ&?!#%+=@$*'];
  const letters = kind => text(GLYPHS[kind].replace('&', '&amp;'), 15, 29, 26, [BLUE, RED, GREEN, INK, GOLD][kind % 5], UI, 800);

  /* ═══════════════════════════════════════════
     PICTURE SETS — 36 emoji each
  ═══════════════════════════════════════════ */
  const pictures = list => {
    const e = list.trim().split(/\s+/);
    return { draw: kind => emoji(e[kind], 28, 23), label: kind => e[kind] };
  };

  const SETS = {
    classic:  { name: 'Traditional', draw: classic, label: classicName },
    numbers:  { name: 'Big Numbers', draw: numbers, label: numberName },
    letters:  { name: 'Letters', draw: letters, label: kind => GLYPHS[kind] },
    cards:    { name: 'Playing Cards', draw: cards, label: cardName },
    shapes:   { name: 'Shapes', draw: shapes, label: shapeName },
    animals:  { name: 'Animals', ...pictures('🐶 🐱 🐭 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🦉 🦆 🐴 🦄 🐝 🦋 🐞 🐌 🐢 🐍 🐙 🦀 🐠 🐳 🐘 🦒 🐫 🐑 🦔 🐊') },
    food:     { name: 'Food', ...pictures('🍎 🍌 🍇 🍓 🍉 🍊 🍋 🍍 🥝 🍒 🍑 🥑 🥕 🌽 🍆 🍄 🍞 🧀 🥚 🍔 🍟 🍕 🌭 🌮 🍣 🍜 🍩 🍪 🎂 🍫 🍭 🍦 🍿 🥨 ☕ 🍷') },
    garden:   { name: 'Garden', ...pictures('🌹 🌷 🌻 🌼 🌸 🌺 🌵 🌴 🌲 🌳 🍀 🍁 🍂 🌾 🍄 🌈 🌙 ⭐ 🌞 ⚡ 🔥 💧 ❄️ ☁️ 🌊 🐝 🦋 🐞 🐌 🐛 🐦 🐿️ 🦔 🌰 🍎 🎃') },
    travel:   { name: 'Travel', ...pictures('🚗 🚕 🚌 🚓 🚑 🚒 🚜 🏍️ 🚲 🛴 🚂 🚁 ✈️ 🚀 🛸 ⛵ 🚢 ⚓ 🗼 🗽 🏰 🎡 🎢 ⛺ 🏝️ 🌋 🗿 🧭 🌍 🧳 📷 🎒 ⛽ 🚦 🏠 🛶') },
    play:     { name: 'Sport & Play', ...pictures('⚽ 🏀 🏈 ⚾ 🎾 🏐 🎱 🏓 🏸 🥊 🎯 🎳 🎮 🎲 🧩 ♟️ 🎨 🎭 🎸 🎹 🥁 🎺 🎻 🎤 🎧 🎬 🏆 🥇 🛹 🎿 🪁 🎈 🎁 🎣 🤿 🎪') },
    spooky:   { name: 'Magic & Spooky', ...pictures('🎃 👻 💀 👽 🤖 👾 🧛 🧟 🧙 🧚 🧜 🦇 🕷️ 🕸️ 🐺 🐉 🦄 🔮 🧪 ⚗️ 🕯️ 🗝️ 📜 ⚔️ 🛡️ 👑 💎 🏰 🌙 ⭐ 🔥 ⚡ 🍬 🍭 🩸 🪄') },
  };

  function face(setId, code, labels) {
    const set = SETS[setId] || SETS.classic;
    return `<svg class="face" viewBox="0 0 30 40" aria-hidden="true">${set.draw(code >> 2, code & 3, labels)}</svg>`;
  }
  const faceName = (setId, code) => (SETS[setId] || SETS.classic).label(code >> 2, code & 3);

  const MATERIALS = [['ivory', 'Ivory'], ['snow', 'Porcelain'], ['wood', 'Bamboo wood'], ['jade', 'Jade'],
    ['rose', 'Rose quartz'], ['obsidian', 'Obsidian'], ['theme', 'Match theme']];
  const BACKS = [['green', 'Green'], ['blue', 'Blue'], ['red', 'Red'], ['gold', 'Gold'], ['black', 'Black'], ['theme', 'Match theme']];
  const TABLES = [['theme', 'Match theme'], ['felt', 'Green felt'], ['navy', 'Blue felt'], ['wine', 'Red felt'], ['wood', 'Walnut'], ['none', 'None']];

  return { SETS, MATERIALS, BACKS, TABLES, face, faceName };
});
