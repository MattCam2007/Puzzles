# Puzzles — Developer Reference

Static HTML/CSS/JS puzzle suite (2048, Sudoku, Kakuro, Minesweeper, Abacus) served via GitHub Pages.
No build step, no bundler, no framework.

## Project layout

```
Puzzles/
├── index.html                ← home / game picker
├── <game>.html               ← one per game (2048, sudoku, kakuro, minesweeper, abacus)
├── theme-builder.html        ← custom theme editor
├── css/
│   ├── theme.css             ← ALL design tokens + shared chrome (settings panel, switcher)
│   ├── theme-builder.css     ← pick-row-link / pick-arrow styles (must be third <link>)
│   ├── index.css             ← home page only
│   └── <game>.css            ← layout classes + game-specific styles
├── js/
│   ├── common.js             ← $, $$, loadJSON, saveJSON, pushHistory, shuffle, formatTime
│   ├── theme.js              ← applyTheme, loadTheme, syncThemePicker, bg image, board alpha
│   ├── theme-builder.js      ← custom theme editor UI
│   ├── logic-engine.js       ← Logic Grid generation/solving (pure, DOM-free, Node-testable)
│   ├── logic-packs.js        ← Logic Grid story packs (data; templated prose contract)
│   ├── sudoku-engine.js      ← Sudoku generation/solving + symbol sets (pure, DOM-free, Node-testable)
│   ├── abacus-engine.js      ← Abacus board state/physics/questions (pure, DOM-free, Node-testable)
│   └── <game>.js             ← complete game logic / UI layer
├── data/                     ← word lists and other data files (add here)
├── tests/                    ← Node test suites (no deps; excluded from GitHub Pages)
└── plans/                    ← internal planning docs (excluded from GitHub Pages by _config.yml)
```

Every game HTML loads scripts in this order: `common.js` → `theme.js` → `<game>.js`
(Logic Grid inserts `logic-packs.js` → `logic-engine.js` before `logic.js`; Abacus
inserts `abacus-engine.js` before `abacus.js`; Sudoku `sudoku-engine.js` before `sudoku.js`).

## Local development

```bash
python3 -m http.server 8000   # or: npx http-server
# open http://localhost:8000
```

No install, no build. Edit files and reload.

Tests (plain Node, no dependencies):

```bash
node tests/logic-engine.test.js   # Logic Grid engine: validity, no-guessing, packs
node tests/abacus-engine.test.js  # Abacus engine: working steps, move coach, layout, lessons
node tests/sudoku-engine.test.js  # Sudoku engine: every size/difficulty unique and solvable, symbols
node tests/smoke.test.js          # headless-browser smoke suite: boots every game, checks settings/theme/reload
```

## localStorage key conventions

| Prefix        | Owner      | Description                                     |
|---------------|------------|-------------------------------------------------|
| `puzzle-*`    | `theme.js` | Theme, bg image, board alpha, custom themes     |
| `<game>-cfg`  | game JS    | User settings (difficulty, toggles, etc.)       |
| `<game>-history` | game JS | State snapshots for restore-on-reload          |
| `<game>-best` | game JS    | Best scores                                     |

Never write `puzzle-*` keys from game JS — they are managed exclusively by `theme.js`.

---

## Common processes

---

### Adding a built-in theme

A theme is exactly 15 CSS custom-property overrides scoped to `html[data-theme="id"]`. Nothing else.

**Step 1 — Pick an id, icon, and label**

Keep the id lowercase alphanumeric (e.g. `forest`). Pick an emoji icon.

**Step 2 — Add the CSS token block to `css/theme.css`**

Append after the existing `html[data-theme="terminal"]` block (line 92):

```css
html[data-theme="forest"] {
  /* surfaces */
  --bg:          #08120a;
  --surface:     #0f1f12;
  --surface2:    #162a1a;
  --surface3:    #1e3824;
  --cell-empty:  #0d1a10;
  /* accents */
  --accent:      #4caf50;
  --accent2:     #81c784;
  --accent-rgb:  76, 175, 80;
  --accent2-rgb: 129, 199, 132;
  /* text */
  --text:        #d8f0da;
  --text-muted:  #4a7a4e;
  /* shape */
  --radius-sm:   6px;
}
```

Required tokens: `--bg`, `--surface`, `--surface2`, `--surface3`, `--cell-empty`,
`--accent`, `--accent2`, `--accent-rgb`, `--accent2-rgb`, `--text`, `--text-muted`,
`--radius-sm`. Optional override: `--radius`.

Do not touch: `--text-dim`, `--error`, `--success`, `--warn`, `--cyan` — these are fixed across all themes.
Do not set `--bg-image` or `--board-alpha` — these are user-controlled at runtime.

**Step 3 — Add to the THEMES array in `js/theme.js`**

```js
const THEMES = [
  { id: 'galaxy',   icon: '🌌', label: 'Galaxy'   },
  { id: 'midnight', icon: '🌊', label: 'Midnight' },
  { id: 'sakura',   icon: '🌸', label: 'Sakura'   },
  { id: 'terminal', icon: '💻', label: 'Terminal' },
  { id: 'forest',   icon: '🌲', label: 'Forest'   },  // ← add here
];
```

**Step 4 — Add a pick-row to every game's settings panel HTML**

In each of `2048.html`, `sudoku.html`, `kakuro.html`, `minesweeper.html`,
find the Appearance `settings-section` and add:

```html
<div class="pick-row" data-theme-pick="forest">
  <span class="pick-icon">🌲</span>Forest<span class="pick-check">✓</span>
</div>
```

**Step 5 — Add 2048 tile colour overrides to `css/2048.css`**

Tile colours are not derived from tokens. Add 12 overrides:

```css
html[data-theme="forest"] .tile-v2    { background: #0d2210; color: #2a6b30; }
html[data-theme="forest"] .tile-v4    { background: #102a14; color: #3a8b40; }
html[data-theme="forest"] .tile-v8    { background: #14381a; color: #4aab50; }
html[data-theme="forest"] .tile-v16   { background: #184820; color: #5ac860; }
html[data-theme="forest"] .tile-v32   { background: #1d5826; color: #6adb70; }
html[data-theme="forest"] .tile-v64   { background: #22682e; color: #85e89d; }
html[data-theme="forest"] .tile-v128  { background: #287a36; color: #a0f0a8; }
html[data-theme="forest"] .tile-v256  { background: #2e8e40; color: #c8ffd0; }
html[data-theme="forest"] .tile-v512  { background: #36a44a; color: #fff;    }
html[data-theme="forest"] .tile-v1024 { background: #3eba55; color: #08120a; }
html[data-theme="forest"] .tile-v2048 { background: #4caf50; color: #08120a; }
html[data-theme="forest"] .tile-vmax  { background: #4caf50; color: #08120a; }
```

**Step 6 — Per-game overrides: normally none**

The Sudoku and Kakuro board palettes are mixed from the theme tokens
(`color-mix` in the `:root` block of `css/sudoku.css` / `css/kakuro.css`), so
dark and light themes both work without overrides.

**Step 7 — Test**

Switch themes in every game. Check:
- All text is readable
- Board cells and tiles have visible contrast
- Settings panel rows show the tick on the active theme
- Reloading a page restores the selected theme

---

### Adding a word dictionary

The suite currently has no word-list games. This is the pattern to follow when
adding one (e.g. Wordle, Word Search, Crossword).

**Data format**

Store word lists as plain JSON arrays in `data/dictionaries/`:

```
data/
└── dictionaries/
    ├── en.json      ← ["about", "above", "abuse", ...]  (sorted, lowercase)
    └── fr.json      ← ["abord", "abris", ...]
```

Each file is a JSON array of strings, sorted alphabetically, all lowercase.
Keep answer words and valid-guess words in separate files if needed:

```
data/dictionaries/en-answers.json    ← words that can be the answer (~2000)
data/dictionaries/en-valid.json      ← extended list for guess validation (~10000)
```

**Loading the dictionary in game JS**

Fetch on game init; cache on the module-level variable so it is only fetched once.

```js
const DEFAULTS = { language: 'en', /* ... */ };
let cfg = Object.assign({}, DEFAULTS, loadJSON('wordgame-cfg', {}));

let dictionary = null;

async function loadDictionary() {
  if (dictionary) return;
  const res = await fetch(`data/dictionaries/${cfg.language}.json`);
  dictionary = await res.json();
}

async function startGame() {
  await loadDictionary();
  const answer = dictionary[Math.floor(Math.random() * dictionary.length)];
  // ...
}
```

**Language preference**

Store the active language in `cfg` (persisted via `saveJSON`), not in the
`puzzle-*` namespace. Add a setting toggle or segmented control to switch it.

**Validation**

```js
function isValidWord(word) {
  return dictionary.includes(word.toLowerCase());
}
```

For large dictionaries (>50k words), convert to a `Set` after loading:

```js
let dictionarySet = null;

async function loadDictionary() {
  if (dictionarySet) return;
  const res = await fetch(`data/dictionaries/${cfg.language}.json`);
  dictionarySet = new Set(await res.json());
}

function isValidWord(word) {
  return dictionarySet.has(word.toLowerCase());
}
```

**Bundling vs. fetch**

For small word lists (<500 words) you can inline them as a JS constant in
`js/<game>.js` to avoid a network round-trip. For anything larger, use fetch.

---

### Adding a new game

See `plans/adding-a-game.md` for the full reference (888 lines, verified against live code).

Quick checklist:

1. Create `<game>.html` from the template in §3 of the guide
2. Create `css/<game>.css` — copy the shared layout block from `css/sudoku.css` or `css/kakuro.css` first
3. Create `js/<game>.js` using the structure below
4. Add a `.game-card` to `index.html`
5. Add a `.puzzle-option` entry to the `#puzzleDropdown` in **every** game's HTML (including the new one)

**Required game HTML ids** (used by shared scripts):

`puzzleSwitcherBtn`, `puzzleDropdown`, `.puzzle-option`, `settingsBackdrop`,
`settingsPanel`, `customThemesList`, `bgUploadRow`, `bgImageFile`, `bgImageUrl`,
`clearBgBtn`, `boardAlphaSlider`, `[data-theme-pick]`

**JS module skeleton:**

```js
const DEFAULTS = { difficulty: 'medium' /* + all user-facing settings */ };
let cfg = Object.assign({}, DEFAULTS, loadJSON('<game>-cfg', {}));
function saveCfg() { saveJSON('<game>-cfg', cfg); }

function startGame() { /* reset state, generate puzzle, render */ }
function endGame(won) { /* fill overlay, show */ }

function openSettings() {
  syncSettingsUI();
  syncThemePicker();                          // always call this
  $('#settingsBackdrop').classList.add('show');
  $('#settingsPanel').classList.add('show');
}
function closeSettings() {
  $('#settingsBackdrop').classList.remove('show');
  $('#settingsPanel').classList.remove('show');
}

function syncSettingsUI() {
  // mirror cfg → UI controls
}

function onToggle(id, key, extra) {
  $('#' + id).addEventListener('change', e => {
    cfg[key] = e.target.checked;
    saveCfg();
    if (extra) extra();
  });
}

$('#settingsBtn').addEventListener('click', openSettings);
$('#settingsBackdrop').addEventListener('click', closeSettings);
$('#newGameBtn').addEventListener('click', startGame);

// Persist + restore on reload
function saveGameState() {
  pushHistory('<game>-history', { /* all state fields */ });
}
function restoreGameState() {
  const h = loadJSON('<game>-history', []);
  if (!h.length) return false;
  const s = h[h.length - 1];
  /* restore fields */ 
  return true;
}

if (!restoreGameState()) startGame();
```

**Board transparency** — use `color-mix` so the opacity slider works:

```css
.board {
  background: color-mix(in srgb, var(--surface3) var(--board-alpha), transparent);
}
```

---

### Adding a difficulty level

Add an entry to the game's `LEVELS` constant and a matching `<option>` in the HTML `<select>`.

```js
// js/<game>.js
const LEVELS = {
  easy:   { /* params */ },
  medium: { /* params */ },
  hard:   { /* params */ },
  expert: { /* params */ },   // ← new level
};

const DEFAULTS = { difficulty: 'medium' };
```

```html
<!-- <game>.html -->
<select id="difficultySelect">
  <option value="easy">Easy</option>
  <option value="medium">Medium</option>
  <option value="hard">Hard</option>
  <option value="expert">Expert</option>   <!-- new -->
</select>
```

Persist the selection in `cfg.difficulty` via `saveCfg()`.

---

### Adding a setting toggle

**HTML** (inside a `settings-section` in `<game>.html`):

```html
<div class="setting-row">
  <div class="setting-info">
    <div class="setting-name">My Option</div>
    <div class="setting-desc">Brief description shown under the name.</div>
  </div>
  <label class="toggle">
    <input type="checkbox" id="togMyOption">
    <span class="toggle-slider"></span>
  </label>
</div>
```

**JS:**

```js
const DEFAULTS = { myOption: true };

// wire in the script init block:
onToggle('togMyOption', 'myOption', () => {
  // optional: immediately apply the change to the live UI
  applyMyOption();
});

// in syncSettingsUI():
$('#togMyOption').checked = cfg.myOption;
```

---

### Responsive board sizing (the `--u` pattern)

Used by Abacus (`js/abacus-engine.js` + `js/abacus.js` + `css/abacus.css`) to make
a board genuinely fill whatever screen it's on instead of rendering at a fixed
pixel size. The pattern, if a future game needs it:

1. Express every board dimension as a multiplier of one abstract unit (`beadW: 2.0`,
   `rodW: 2.4`, etc.) in a pure, DOM-free geometry table in the game's `-engine.js`.
2. A pure `computeUnit(availW, availH, style, opts)` finds the largest px-per-unit
   that fits an available box on both axes, clamped to a sane range — unit-testable
   with plain numbers, no DOM involved.
3. The UI layer sets every size/position as a `calc(var(--u) * n)` string (see
   `js/abacus.js`'s `u(units)` helper) rather than a raw pixel value, and writes
   the current px-per-unit to a single CSS custom property on the board element.
   Resizing then means updating **one** CSS variable — every bead/rod/frame
   dimension re-evaluates instantly, no DOM rebuild needed.
4. The element that gets measured for available space (`fitAbacus()` measures
   `#board`, not `.board-wrap`) must be sized purely by flex/grid allocation from
   its parent, never by its own content — otherwise measuring it creates a
   circular dependency on the very geometry you're computing.
5. If a style's "natural" aspect ratio doesn't match common viewports (Abacus's
   7-rod styles vs 9-rod styles), don't try to fix that by fudging per-style unit
   constants — let the outer frame fill 100% of its allocated box regardless of
   content aspect (`.abacus { width: 100%; height: 100%; }`), with `justify-
   content: center; align-items: center` centering the actual content as a group.
   The frame is what most acceptance criteria mean by "fills the screen."

### Logic Grid layouts (focus / entity / triangular)

A full logic grid cannot fit a phone at a tappable size, so phones default to the
**focus** layout: one category pair at a time, a miniature map of every pair, and a
clue list where tapping a clue opens its grid. Things to know before editing:

- `cfg.phoneLayout` and `cfg.boardLayout` are separate; `currentLayout()` picks one
  by viewport (`phoneMedia`). Never read either key directly when rendering.
- `applyLayout()` toggles `html.focus-ui` and **moves** `#gameControls` and
  `#toolButtons` between the top bar and the focus header/rail.
- The focus page never scrolls; only `#cluesList` does. `logic-phone` in the smoke
  suite guards fit, cell size, label clipping and solvability at every tier.
- Marks 1/2 are the player's; 3/4 (auto ✗/✓) are recomputed by
  `LogicEngine.deriveMarks`. Test for a match with `isYes(m)`, never `m === 1`.

### Independent appearance axes

Also demonstrated by Abacus. When a game has more than one visual axis that a
user might want to mix and match (Abacus: board **mechanics** — soroban vs
suanpan vs schoty vs roman, which determines rod/bead counts and arithmetic —
plus bead **shape**, bead **material**, and board **frame**, which are purely
cosmetic), keep each axis as an independent `cfg` key and an independent CSS
selector, never a combined one:

```css
/* shape rules only ever set geometry */
.board[data-bead-shape="oblate"] .bead { border-radius: 50% / 38%; }
/* material rules only ever set colour custom properties */
.board[data-bead-material="jade"] { --bead: #4f9e77; --bead-hi: #9fdcbb; --bead-lo: #235440; }
/* NEVER: .board[data-bead-shape="oblate"][data-bead-material="jade"] { ... } */
```

N shapes × M materials then composes into N×M looks from N+M rules, and any
combination renders correctly by construction — there's nothing to test pairwise.
An `auto` value on the primary axis (bead shape) resolves to each mechanics
style's traditional default via a pure `resolveBeadShape(style, shape)` function,
so defaults stay authentic while every explicit choice still applies everywhere.

### Abacus: working, coaching and layout

- **Catalogues drive the UI.** `E.STYLES`, `E.MODES`, `E.SHAPES`, `E.MATERIALS` and `E.FRAMES`
  in `js/abacus-engine.js` render their own settings rows. A new style needs an entry in `STYLES`
  (with `minRods`/`maxRods`, `icon`, `desc`, optional `base`), a default in `AUTO_SHAPE_BY_STYLE`
  and a guide in `GUIDES`; a new material or frame needs a catalogue entry and one CSS block.
- **Read the style through `curS()`, never `E.STYLES[cfg.style]`,** in board code. `E.fitLayout()`
  changes the rod count and bead height to keep beads finger-sized, so the board on screen can
  differ from the catalogue. Pass `curMap()` to engine functions that look a style up.
- **Questions are a list of totals.** `E.makeQuestion()` records the total after every number and
  `E.buildTrack()` flattens it per `cfg.working` (`numbers` | `digits` | `answer`). `flowCheck()`
  only ever compares the board with `track[trackIdx].to`.
- **Coaching is computed, not scripted.** `E.nextMove()` derives the next single-digit move from
  the actual beads, so lessons (`E.lessonsFor()`) are just lists of `[op, ...numbers]`.
- Extra keys: `abacus-lessons` (finished lesson ids per style).

---

### Sudoku: sizes, symbols and the board view

- **Sizes come from `E.SIZES`** in `js/sudoku-engine.js` (box shape + clue targets); the size picker,
  numpad and grid tracks all follow it. In `js/sudoku.js` use `N` and `geo` (`peers`, `boxOf`), never 9 or 3.
- **`N` is the grid's side, `geo.n` the number of values.** They differ for Samurai (21 and 9: five 9×9s in
  `SIZES[21].boards`). Squares on no board have `geo.isCell[i] === 0` and always hold 0. A value is finished
  at `geo.each` copies. Find related cells with `geo.peers`, never by comparing rows and columns.
- **Values are always 1…N; symbols are only drawing.** Add a set to `E.SYMBOLS` with `text(v)` or
  `svg(v)` covering 1–25 and it appears in settings. Draw values with `symbolHTML(v)`, never `textContent`.
- **Boards above 9×9 never need guessing**: `ruleFor()` picks the logic a puzzle must yield to.
- **View** is Minesweeper's fit/pan/zoom/mini-map: `layoutBoard()` measures `#boardArea`. Play on `click`,
  not `pointerdown`, or dragging the board fills cells.
- Extra keys: `sudoku-game-<n>` holds an unfinished game while another size is being played.

---

### Shared utility reference (`js/common.js`)

| Function | Signature | Purpose |
|---|---|---|
| `$` | `(sel, root?)` | `querySelector` shorthand |
| `$$` | `(sel, root?)` | `querySelectorAll` → Array |
| `loadJSON` | `(key, fallback)` | Read + parse localStorage |
| `saveJSON` | `(key, value)` | Stringify + write localStorage |
| `pushHistory` | `(key, snapshot, limit=20)` | Append to circular snapshot buffer |
| `shuffle` | `(arr)` | Fisher-Yates shuffle (returns new array) |
| `formatTime` | `(seconds)` | `"m:ss"` string |

The puzzle-switcher dropdown is wired automatically by `common.js` on page load —
no per-game code needed.

---

### Theme system reference (`js/theme.js`)

| Function | Purpose |
|---|---|
| `applyTheme(id)` | Set `data-theme` on `<html>`, save to `puzzle-theme` in localStorage |
| `loadTheme()` | Called at script init — restores saved theme |
| `syncThemePicker()` | Mark active pick-rows `.selected`, wire `onclick`. Call from `openSettings()` |
| `applyBgImage(url\|null)` | Set/clear `--bg-image` CSS property and `puzzle-bg-image` in localStorage |
| `applyBoardAlpha(0-100)` | Set `--board-alpha` CSS property and `puzzle-board-alpha` in localStorage |

Custom themes (from the theme builder) are stored in `puzzle-custom-themes` as a
JSON array. `syncThemePicker()` automatically renders them in `#customThemesList`.
