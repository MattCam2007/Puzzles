// Headless-browser smoke suite: boots every page, checks console errors,
// settings, theme persistence, and save/reload round-trips.
//
//   node tests/smoke.test.js          # everything
//   node tests/smoke.test.js sudoku   # only page-suites whose name matches

const http = require('http');
const fs = require('fs');
const path = require('path');

function loadPlaywright() {
  try { return require('playwright'); } catch (e) {}
  const { execSync } = require('child_process');
  const globalRoot = execSync('npm root -g').toString().trim();
  return require(require('path').join(globalRoot, 'playwright'));
}
const { chromium } = loadPlaywright();

const ROOT = path.join(__dirname, '..');
const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml',
};

const NOISE = /net::|Failed to load resource|ERR_/;

let passCount = 0, failCount = 0;
const filterArg = process.argv[2] || '';

function report(name, ok, detail) {
  if (ok) { passCount++; console.log(`✔ ${name}`); }
  else { failCount++; console.log(`✘ ${name}${detail ? ' - ' + detail : ''}`); }
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent(req.url.split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = path.join(ROOT, urlPath);
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, () => resolve(server));
  });
}

async function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function runPageSuite(browser, baseUrl, name, fn) {
  if (filterArg && !name.includes(filterArg)) return;
  const context = await browser.newContext();
  // The sandbox blocks the Google Fonts @import at the network layer, which
  // otherwise stalls CSSOM (and therefore script execution / load events)
  // for ~13s per navigation. Abort it immediately so navigations stay fast.
  await context.route('https://fonts.googleapis.com/**', (route) => route.abort());
  const page = await context.newPage();
  const errors = [];
  const notFound = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !NOISE.test(msg.text())) {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  page.on('response', (resp) => {
    const url = resp.url();
    if (resp.status() === 404 && url.startsWith(baseUrl) && !url.endsWith('/favicon.ico')) {
      notFound.push(url);
    }
  });

  try {
    await withTimeout(fn(page, baseUrl, name), 30000, name);
  } catch (e) {
    report(`${name}: suite`, false, e.message);
  }

  if (errors.length) {
    report(`${name}: console/pageerror clean`, false, errors.join('; '));
  } else {
    report(`${name}: console/pageerror clean`, true);
  }
  if (notFound.length) {
    report(`${name}: no same-origin 404s`, false, notFound.join('; '));
  } else {
    report(`${name}: no same-origin 404s`, true);
  }

  await context.close();
}

async function checkSettingsAndTheme(page, name) {
  await page.click('#settingsBtn');
  const shown = await page.evaluate(() => document.getElementById('settingsPanel').classList.contains('show'));
  report(`${name}: settings opens`, shown);

  await page.evaluate(() => document.getElementById('settingsBackdrop').click());
  const hidden = await page.evaluate(() => !document.getElementById('settingsPanel').classList.contains('show'));
  report(`${name}: settings closes`, hidden);

  await page.click('#settingsBtn');
  await page.evaluate(() => document.querySelector('[data-theme-pick="terminal"]').click());
  const themeSet = await page.evaluate(() => document.documentElement.dataset.theme === 'terminal');
  report(`${name}: theme applies`, themeSet);
  await page.evaluate(() => document.getElementById('settingsBackdrop').click());

  await page.reload({ waitUntil: 'domcontentloaded' });
  const themePersisted = await page.evaluate(() => document.documentElement.dataset.theme === 'terminal');
  report(`${name}: theme persists after reload`, themePersisted);
}

async function checkOverlaySanity(page, name, overlaySelector) {
  const notShown = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? !el.classList.contains('show') : false;
  }, overlaySelector);
  report(`${name}: overlay not shown on fresh boot`, notShown);
}

async function checkStateSurvivesReload(page, name, { historyKey, serialize, interact }) {
  await interact(page);
  const before = await page.evaluate(serialize);
  const historyNonEmpty = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.length > 0 : !!parsed;
    } catch (e) {
      return raw.length > 0;
    }
  }, historyKey);
  report(`${name}: history key non-empty`, historyNonEmpty);

  await page.reload({ waitUntil: 'domcontentloaded' });
  const after = await page.evaluate(serialize);
  const equal = JSON.stringify(before) === JSON.stringify(after);
  report(`${name}: state survives reload`, equal, equal ? '' : `${JSON.stringify(before)} vs ${JSON.stringify(after)}`);
}

async function checkKeyboardGuardOnSettings(page, name, { serialize, keys, beforeType }) {
  if (beforeType) await page.evaluate(beforeType);
  const before = await page.evaluate(serialize);
  await page.click('#settingsBtn');
  await page.click('#bgImageUrl');
  await page.keyboard.type(keys);
  const inputValue = await page.evaluate(() => document.getElementById('bgImageUrl').value);
  report(`${name}: keyboard guard - text lands in input`, inputValue === keys, `got "${inputValue}"`);
  const after = await page.evaluate(serialize);
  const unchanged = JSON.stringify(before) === JSON.stringify(after);
  report(`${name}: keyboard guard - game state unchanged`, unchanged, unchanged ? '' : `${JSON.stringify(before)} vs ${JSON.stringify(after)}`);
  await page.evaluate(() => { document.getElementById('bgImageUrl').value = ''; });
  await page.evaluate(() => document.getElementById('settingsBackdrop').click());
}

async function main() {
  const server = await startServer();
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch();

  try {
    await runPageSuite(browser, baseUrl, 'index', async (page) => {
      await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
      const cardCount = await page.evaluate(() => document.querySelectorAll('.game-card').length);
      report('index: 7 game-cards present', cardCount === 7, `got ${cardCount}`);
      const tbLink = await page.evaluate(() => !!document.querySelector('a[href="theme-builder.html"]'));
      report('index: theme-builder link present', tbLink);
    });

    await runPageSuite(browser, baseUrl, 'theme-builder', async (page) => {
      await page.goto(`${baseUrl}/theme-builder.html`, { waitUntil: 'domcontentloaded' });
      const rows = await page.evaluate(() => document.querySelectorAll('.tb-token-row').length);
      report('theme-builder: token rows rendered', rows > 0, `got ${rows}`);
      const slides = await page.evaluate(() => document.querySelectorAll('.tp-slide').length);
      report('theme-builder: preview slides exist', slides >= 1, `got ${slides}`);
    });

    await runPageSuite(browser, baseUrl, '2048', async (page) => {
      const name = '2048';
      await page.goto(`${baseUrl}/2048.html`, { waitUntil: 'domcontentloaded' });
      const tiles = await page.evaluate(() => document.querySelectorAll('#tc .tile').length);
      const bgCells = await page.evaluate(() => document.querySelectorAll('#bgGrid .bg-cell').length);
      report(`${name}: board renders`, tiles >= 2 && bgCells === 16, `tiles=${tiles} bgCells=${bgCells}`);

      await checkOverlaySanity(page, name, '#banner');
      await checkSettingsAndTheme(page, name);

      const serialize2048 = () => {
        const score = document.getElementById('score').textContent;
        const tiles = Array.from(document.querySelectorAll('#tc .tile')).map(t => t.textContent).sort();
        return { score, tiles };
      };

      await checkStateSurvivesReload(page, name, {
        historyKey: '2048-history',
        interact: async (p) => {
          await p.keyboard.press('ArrowLeft');
          await p.waitForTimeout(300);
          await p.keyboard.press('ArrowUp');
          await p.waitForTimeout(300);
          await p.keyboard.press('ArrowRight');
          await p.waitForTimeout(300);
        },
        serialize: serialize2048,
      });

      await checkKeyboardGuardOnSettings(page, name, { serialize: serialize2048, keys: 'wasd' });

      await page.click('#settingsBtn');
      await page.evaluate(() => {
        [...document.querySelectorAll('#tilePicker .pick-row')].find(r => r.textContent.includes('Hex')).click();
      });
      const hexApplied = await page.evaluate(() => [...document.querySelectorAll('#tc .tile')].some(t => t.textContent.startsWith('0x')));
      report(`${name}: tile mode applies`, hexApplied);
      await page.evaluate(() => document.getElementById('settingsBackdrop').click());
      await page.reload({ waitUntil: 'domcontentloaded' });
      const hexPersisted = await page.evaluate(() => [...document.querySelectorAll('#tc .tile')].some(t => t.textContent.startsWith('0x')));
      const cfgTileMode = await page.evaluate(() => JSON.parse(localStorage.getItem('2048-cfg')).tileMode);
      report(`${name}: tile mode persists after reload`, hexPersisted && cfgTileMode === 'hex', `hexPersisted=${hexPersisted} cfgTileMode=${cfgTileMode}`);

      // ends the game — keep last
      await page.evaluate(() => { showOverlay(false); saveHistory(); });
      await page.reload({ waitUntil: 'domcontentloaded' });
      const bannerShown = await page.evaluate(() => document.getElementById('banner').classList.contains('show'));
      const bannerTitle = await page.evaluate(() => document.getElementById('bannerTitle').textContent);
      report(`${name}: game-over state survives reload`, bannerShown && bannerTitle === 'Game Over', `shown=${bannerShown} title="${bannerTitle}"`);
    });

    await runPageSuite(browser, baseUrl, 'sudoku', async (page) => {
      const name = 'sudoku';
      await page.goto(`${baseUrl}/sudoku.html`, { waitUntil: 'domcontentloaded' });
      const cells = await page.evaluate(() => document.querySelectorAll('#board .cell').length);
      const givens = await page.evaluate(() => document.querySelectorAll('#board .given').length);
      report(`${name}: board renders`, cells === 81 && givens > 0, `cells=${cells} givens=${givens}`);

      const dotsDefault = await page.evaluate(() => document.querySelectorAll('#mistakesIndicator .mistake-dot').length);
      report(`${name}: lives dots default to 3`, dotsDefault === 3, `got ${dotsDefault}`);
      await page.click('#settingsBtn');
      await page.click('.strike-opt[data-val="5"]');
      const dotsFive = await page.evaluate(() => document.querySelectorAll('#mistakesIndicator .mistake-dot').length);
      report(`${name}: lives dots follow strike limit`, dotsFive === 5, `got ${dotsFive}`);
      await page.click('.strike-opt[data-val="3"]');
      await page.evaluate(() => document.getElementById('settingsBackdrop').click());

      // row/column/box highlight must work in both input modes
      for (const mode of ['cell', 'number']) {
        const hl = await page.evaluate((m) => {
          if (cfg.inputMode !== m) document.getElementById('modeToggleBtn').click();
          if (m === 'number') handleNumTap(5);
          const given = document.querySelector('#board .cell.given');
          given.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          const out = { peers: document.querySelectorAll('#board .cell.peer').length,
                        sel: given.classList.contains('selected') };
          selected = null; selectedNum = null; renderBoard(); renderNumpad();
          return out;
        }, mode);
        report(`${name}: ${mode}-first tap highlights row, column and box`, hl.peers === 20 && hl.sel, JSON.stringify(hl));
      }

      await checkOverlaySanity(page, name, '#overlay');
      await checkSettingsAndTheme(page, name);

      const serializeSudoku = () => document.getElementById('board').innerText;

      await checkStateSurvivesReload(page, name, {
        historyKey: 'sudoku-history',
        interact: async (p) => {
          await p.click('#numpad .num-btn');
          const target = await p.evaluate(() => {
            const cell = Array.from(document.querySelectorAll('#board .cell:not(.given)'))
              .find(c => c.textContent.trim() === '');
            return cell ? { row: cell.dataset.row, col: cell.dataset.col } : null;
          });
          if (target) {
            await p.click(`#board .cell[data-row="${target.row}"][data-col="${target.col}"]`);
          }
        },
        serialize: serializeSudoku,
      });

      await checkKeyboardGuardOnSettings(page, name, {
        serialize: serializeSudoku,
        keys: '123',
        // force cell-first mode with a cell armed: this is the path where a
        // typed digit actually writes into the board, not just arms a numpad number
        beforeType: () => {
          cfg.inputMode = 'cell';
          const cell = Array.from(document.querySelectorAll('#board .cell:not(.given)'))
            .find(c => c.textContent.trim() === '');
          if (cell) selected = [+cell.dataset.row, +cell.dataset.col];
          applyHighlights();
        },
      });

      // ends the game — keep last
      await page.evaluate(() => { endGame(false); saveGameState(); });
      await page.reload({ waitUntil: 'domcontentloaded' });
      const overlayShown = await page.evaluate(() => document.getElementById('overlay').classList.contains('show'));
      const overlayTitle = await page.evaluate(() => document.getElementById('overlayTitle').textContent);
      report(`${name}: game-over state survives reload`, overlayShown && overlayTitle.includes('Game Over'), `shown=${overlayShown} title="${overlayTitle}"`);
    });

    await runPageSuite(browser, baseUrl, 'kakuro', async (page) => {
      const name = 'kakuro';
      await page.goto(`${baseUrl}/kakuro.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.cell.white', { timeout: 10000 });
      const whiteCells = await page.evaluate(() => document.querySelectorAll('.cell.white').length);
      report(`${name}: board renders`, whiteCells > 0, `whiteCells=${whiteCells}`);

      await checkOverlaySanity(page, name, '#overlay');
      await checkSettingsAndTheme(page, name);

      const serializeKakuro = () => document.getElementById('board').innerText;

      await checkStateSurvivesReload(page, name, {
        historyKey: 'kakuro-history',
        interact: async (p) => {
          await p.evaluate(() => document.querySelector('.cell.white').click());
          await p.keyboard.press('5');
        },
        serialize: serializeKakuro,
      });

      await checkKeyboardGuardOnSettings(page, name, { serialize: serializeKakuro, keys: '5' });
    });

    await runPageSuite(browser, baseUrl, 'minesweeper', async (page) => {
      const name = 'minesweeper';
      await page.goto(`${baseUrl}/minesweeper.html`, { waitUntil: 'domcontentloaded' });
      const cells = await page.evaluate(() => document.querySelectorAll('#board .cell').length);
      report(`${name}: board renders`, cells === 256, `cells=${cells}`);

      await checkOverlaySanity(page, name, '#overlay');
      await checkSettingsAndTheme(page, name);

      const serializeMinesweeper = () => document.getElementById('board').innerText;

      await checkStateSurvivesReload(page, name, {
        historyKey: 'minesweeper-history',
        interact: async (p) => {
          await p.evaluate(() => document.querySelectorAll('#board .cell')[0].click());
        },
        serialize: serializeMinesweeper,
      });

      await checkKeyboardGuardOnSettings(page, name, {
        serialize: serializeMinesweeper,
        keys: 'f',
        // point the keyboard cursor at a still-covered cell so 'f' has
        // something to flag if the guard fails to block it
        beforeType: () => {
          const covered = Array.from(cellState).findIndex(v => v === 0);
          if (covered >= 0) cursor = [Math.floor(covered / cols), covered % cols];
        },
      });

      // Big boards on a phone: playable cells inside a panning window
      await page.setViewportSize({ width: 390, height: 664 });
      const view = (difficulty) => page.evaluate((d) => {
        cfg.difficulty = d; cfg.cellPx = 0;
        startGame();
        const w = $('#boardWrap');
        return {
          cell: cellPx, nav: !$('#navBar').hidden,
          overX: w.scrollWidth - w.clientWidth, overY: w.scrollHeight - w.clientHeight,
          page: document.documentElement.scrollHeight - innerHeight,
        };
      }, difficulty);
      const beg = await view('beginner');
      report(`${name}: beginner fits a phone uncropped`,
        !beg.nav && beg.overX === 0 && beg.overY === 0 && beg.page <= 0, JSON.stringify(beg));
      const exp = await view('expert');
      report(`${name}: expert pans at a playable size on a phone`,
        exp.nav && exp.cell >= 30 && exp.overX > 0 && exp.page <= 0, JSON.stringify(exp));

      await page.click('#zoomBtn');
      await page.waitForFunction(() => cellPx === fitCell);
      const whole = await page.evaluate(() => {
        const w = $('#boardWrap');
        return w.scrollWidth <= w.clientWidth && w.scrollHeight <= w.clientHeight;
      });
      report(`${name}: whole-board view shows everything`, whole);

      const tap = await page.evaluate(async () => {
        const cell = $('#board').children[0], r = cell.getBoundingClientRect();
        const at = { bubbles: true, pointerType: 'touch', clientX: r.left + 2, clientY: r.top + 2 };
        cell.dispatchEvent(new PointerEvent('pointerdown', at));
        cell.dispatchEvent(new PointerEvent('pointerup', at));
        cell.dispatchEvent(new MouseEvent('click', at));
        await new Promise(res => setTimeout(res, 400));
        return { revealedCount, cellPx, fitCell };
      });
      report(`${name}: overview tap zooms in instead of revealing`,
        tap.revealedCount === 0 && tap.cellPx > tap.fitCell, JSON.stringify(tap));
    });

    await runPageSuite(browser, baseUrl, 'abacus', async (page) => {
      const name = 'abacus';
      await page.goto(`${baseUrl}/abacus.html`, { waitUntil: 'domcontentloaded' });
      // default style is soroban: 9 rods × (1 heaven + 4 earth) beads
      const beads = await page.evaluate(() => document.querySelectorAll('#board .bead').length);
      report(`${name}: board renders`, beads === 45, `beads=${beads}`);

      await checkOverlaySanity(page, name, '#overlay');
      await checkSettingsAndTheme(page, name);

      const serializeAbacus = () =>
        JSON.stringify(rodState) + '|' +
        document.getElementById('questionText').textContent + '|' +
        document.getElementById('readout').textContent;

      await checkStateSurvivesReload(page, name, {
        historyKey: 'abacus-history',
        interact: async (p) => {
          await p.evaluate(() => document.querySelector('#board .bead').click());
        },
        serialize: serializeAbacus,
      });

      await page.click('#settingsBtn');
      await page.evaluate(() => document.querySelector('[data-abacus-pick="schoty"]').click());
      const schotyBeads = await page.evaluate(() => document.querySelectorAll('#board .srow .bead').length);
      report(`${name}: abacus style applies`, schotyBeads === 70, `got ${schotyBeads}`);
      await page.evaluate(() => document.getElementById('settingsBackdrop').click());
      await page.reload({ waitUntil: 'domcontentloaded' });
      const cfgStyle = await page.evaluate(() => JSON.parse(localStorage.getItem('abacus-cfg')).style);
      const schotyAfter = await page.evaluate(() => document.querySelectorAll('#board .srow .bead').length);
      report(`${name}: abacus style persists after reload`, cfgStyle === 'schoty' && schotyAfter === 70,
        `style=${cfgStyle} beads=${schotyAfter}`);

      // D3 regression: switching abacus style must preserve the board's
      // value (clamped to the new style's capacity) instead of silently
      // wiping it to zero.
      const d3 = await page.evaluate(() => {
        cfg.style = 'soroban'; saveCfg();
        rodState = freshState(); buildAbacus();
        rodState[8] = { h: 1, e: 3 }; renderBeads(); updateReadout(); // = 8
        const before = abacusValue();
        document.querySelector('[data-abacus-pick="suanpan"]').click();
        return { before, after: abacusValue() };
      });
      report(`${name}: D3 style switch preserves the board's value`,
        d3.before === 8 && d3.after === 8, JSON.stringify(d3));

      // D3, capacity-clamped case: switching to a smaller-capacity style
      // (9-rod soroban -> 7-rod roman) must clamp rather than crash/wrap.
      const d3clamp = await page.evaluate(() => {
        cfg.style = 'soroban'; saveCfg();
        rodState = freshState(); buildAbacus();
        rodState = E.setValue(E.maxBoardValue('soroban'), 'soroban'); renderBeads(); updateReadout();
        const before = abacusValue();
        document.querySelector('[data-abacus-pick="roman"]').click();
        return { before, after: abacusValue(), romanMax: E.maxBoardValue('roman') };
      });
      report(`${name}: D3 style switch clamps to the new style's capacity`,
        d3clamp.after === d3clamp.romanMax, JSON.stringify(d3clamp));

      // D1 regression: an orphaned checkAnswer() advance timer must not
      // fire after New Game and silently swap the question the user is
      // now looking at.
      const d1 = await page.evaluate(async () => {
        cfg.style = 'soroban'; cfg.mode = 'practice'; cfg.requireCheck = true; cfg.working = 'answer'; saveCfg();
        startGame();
        const S = E.STYLES[cfg.style];
        String(question.answer).padStart(S.rods, '0').split('').forEach((d, i) => {
          d = +d; rodState[i] = { h: d >= 5 ? 1 : 0, e: d % 5 };
        });
        renderBeads();
        checkAnswer(); // starts the 800ms advance timer
        startGame();   // simulates hitting New Game immediately
        const qAfterNewGame = question.text;
        await new Promise(r => setTimeout(r, 1000)); // let the old timer's window pass
        return { qAfterNewGame, qNow: question.text };
      });
      report(`${name}: D1 new-game survives pending advance timer`,
        d1.qAfterNewGame === d1.qNow, `${d1.qAfterNewGame} -> ${d1.qNow}`);

      // Kinetic beads (A8-A12): freestyle soroban, ones-place rod (last
      // rod). Earth beads' wall is at the TOP of the earth zone (nearest
      // the beam), so moving the pointer UP (decreasing y) activates them.
      // Grab the farthest earth bead (index 3, resting at 4*beadH since
      // inactive) and drag it up by 1.5*beadH, landing at track position
      // 2.5*beadH -> quantizes to count 3. Beads 0-1-2 all have to be
      // carried along in the same gesture for that to happen.
      await page.setViewportSize({ width: 1280, height: 800 });
      const geom = await page.evaluate(() => {
        cfg.mode = 'freestyle'; cfg.style = 'soroban'; saveCfg();
        rodState = freshState(); buildAbacus(); updateReadout();
        const rod = document.querySelectorAll('.rod')[8]; // ones place
        const beads = rod.querySelectorAll('.bead'); // [heaven0, earth0..earth3]
        const b3 = beads[4].getBoundingClientRect(); // earth bead index 3 (farthest)
        return { x: b3.left + b3.width / 2, y0: b3.top + b3.height / 2, beadH: b3.height };
      });

      // drag it all the way onto the beam; beads 0-1-2 have to be carried
      // along in the same gesture for the whole group to end up active
      await page.mouse.move(geom.x, geom.y0);
      await page.mouse.down();
      const target = geom.y0 - 4 * geom.beadH;
      for (let i = 1; i <= 10; i++) {
        await page.mouse.move(geom.x, geom.y0 + (target - geom.y0) * (i / 10));
        await page.waitForTimeout(16);
      }
      const midValue = await page.evaluate(() => abacusValue());
      report(`${name}: A8 value updates live during drag (before mouseup)`, midValue > 0, `midValue=${midValue}`);

      await page.mouse.up();
      const afterDrag = await page.evaluate(() => ({ e: rodState[8].e, v: abacusValue() }));
      report(`${name}: A10/A11 dragging the outermost bead to the wall sweeps the whole group along (-> 4)`,
        afterDrag.e === 4 && afterDrag.v === 4, `e=${afterDrag.e} v=${afterDrag.v}`);

      // The bead you press is the bead you get: pressing each earth bead
      // in turn and dragging it just onto the beam must yield exactly
      // that bead's index + 1, with no off-by-one. (Regression for the
      // hit-test bug that made pressing bead 0 grab bead 2.)
      const perBead = [];
      for (let bead = 0; bead < 4; bead++) {
        const bx = await page.evaluate((i) => {
          rodState = freshState(); renderBeads(); updateReadout();
          const b = document.querySelectorAll('.rod')[8].querySelectorAll('.bead')[i + 1].getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2, h: b.height };
        }, bead);
        await page.waitForTimeout(250); // let the settle transition finish before grabbing
        await page.mouse.move(bx.x, bx.y);
        await page.mouse.down();
        for (let i = 1; i <= 6; i++) {
          await page.mouse.move(bx.x, bx.y - bx.h * (bead + 1) * (i / 6));
          await page.waitForTimeout(16);
        }
        await page.mouse.up();
        perBead.push(await page.evaluate(() => rodState[8].e));
      }
      report(`${name}: A10 pressing bead i and dragging to the wall gives exactly i+1`,
        JSON.stringify(perBead) === JSON.stringify([1, 2, 3, 4]), `got ${JSON.stringify(perBead)}`);

      // A9: a plain tap (zero-distance press) still toggles a bead using
      // the original prefix rule — grab the same rod's heaven bead
      const heavenGeom = await page.evaluate(() => {
        cfg.style = 'soroban'; saveCfg();
        rodState = freshState(); buildAbacus(); updateReadout();
        const rod = document.querySelectorAll('.rod')[8];
        const b = rod.querySelectorAll('.bead')[0].getBoundingClientRect(); // heaven bead
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      });
      await page.mouse.move(heavenGeom.x, heavenGeom.y);
      await page.mouse.down();
      await page.mouse.up(); // zero-distance press = tap
      const afterTap = await page.evaluate(() => ({ h: rodState[8].h, v: abacusValue() }));
      report(`${name}: A9 a plain tap still toggles the bead`, afterTap.h === 1 && afterTap.v === 5,
        `h=${afterTap.h} v=${afterTap.v}`);

      // A12: after release, adjacent beads within the same group (heaven,
      // earth) must be spaced an exact multiple of the unit apart — no
      // bead left visually between slots. (Spacing *across* the
      // heaven/earth boundary isn't a clean multiple by design: there's a
      // fixed beam-height gap between the two zones.)
      const snapCheck = await page.evaluate(() => {
        const rod = document.querySelectorAll('.rod')[8];
        const uPx = parseFloat(getComputedStyle(document.getElementById('board')).getPropertyValue('--u'));
        const beads = [...rod.querySelectorAll('.bead')];
        const heavenTops = beads.slice(0, 1).map(b => parseFloat(getComputedStyle(b).top));
        const earthTops = beads.slice(1).map(b => parseFloat(getComputedStyle(b).top));
        const spacingOk = (tops) => {
          for (let i = 0; i < tops.length - 1; i++) {
            const diff = Math.abs(tops[i + 1] - tops[i]);
            if (Math.abs(diff / uPx - Math.round(diff / uPx)) > 0.02) return false;
          }
          return true;
        };
        return { ok: spacingOk(heavenTops) && spacingOk(earthTops), heavenTops, earthTops, uPx };
      });
      report(`${name}: A12 every bead snaps to an exact multiple of the unit within its group`, snapCheck.ok,
        JSON.stringify(snapCheck));

      // A11 (clear direction): with the group fully set, dragging the
      // innermost bead away from the beam pushes every bead off it.
      const clearGeom = await page.evaluate(() => {
        cfg.style = 'soroban'; saveCfg();
        rodState = freshState(); rodState[8] = { h: 0, e: 4 };
        buildAbacus(); updateReadout();
        const b0 = document.querySelectorAll('.rod')[8].querySelectorAll('.bead')[1].getBoundingClientRect();
        return { x: b0.left + b0.width / 2, y0: b0.top + b0.height / 2, beadH: b0.height };
      });
      await page.waitForTimeout(250); // let the settle transition finish before grabbing
      await page.mouse.move(clearGeom.x, clearGeom.y0);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) {
        await page.mouse.move(clearGeom.x, clearGeom.y0 + clearGeom.beadH * 4 * (i / 8));
        await page.waitForTimeout(16);
      }
      await page.mouse.up();
      const afterClearSweep = await page.evaluate(() => rodState[8].e);
      report(`${name}: A11 dragging the innermost bead away from the wall clears the whole group`,
        afterClearSweep === 0, `e=${afterClearSweep}`);

      // A drag must also be speed-independent: the same gesture covered
      // in 3 instant jumps (no pacing at all) must land on the same
      // count as a slow paced one. The original build treated any brisk
      // drag as a "fling" and swept the group to an extreme instead.
      const fastGeom = await page.evaluate(() => {
        rodState = freshState(); buildAbacus(); updateReadout();
        const b2 = document.querySelectorAll('.rod')[8].querySelectorAll('.bead')[3].getBoundingClientRect();
        return { x: b2.left + b2.width / 2, y0: b2.top + b2.height / 2, beadH: b2.height };
      });
      await page.waitForTimeout(250);
      await page.mouse.move(fastGeom.x, fastGeom.y0);
      await page.mouse.down();
      for (let i = 1; i <= 3; i++) await page.mouse.move(fastGeom.x, fastGeom.y0 - fastGeom.beadH * 3 * (i / 3));
      await page.mouse.up();
      const afterFast = await page.evaluate(() => rodState[8].e);
      report(`${name}: A11 a fast drag lands on the same count as a slow one (no runaway fling)`,
        afterFast === 3, `e=${afterFast} (expected 3, same as the paced drag of bead 2)`);

      // A16: in the default mode (practice, requireCheck off), no Check
      // button is visible, and setting the correct value auto-advances
      // with no click at all.
      const a16 = await page.evaluate(async () => {
        cfg.mode = 'practice'; cfg.requireCheck = false; cfg.working = 'answer'; saveCfg();
        startGame();
        const checkHidden = document.getElementById('checkBtn').classList.contains('hidden');
        const before = question.text;
        const S = E.STYLES[cfg.style];
        String(question.answer).padStart(S.rods, '0').split('').forEach((d, i) => {
          d = +d; rodState[i] = { h: d >= 5 ? 1 : 0, e: d % 5 };
        });
        onBeadMoved(); // simulates the last bead release of a drag/tap, no click on any button
        await new Promise(r => setTimeout(r, 600)); // past the 450ms auto-check debounce
        return { checkHidden, advanced: question.text !== before };
      });
      report(`${name}: A16 Check button hidden by default`, a16.checkHidden);
      report(`${name}: A16 correct value auto-advances with no click`, a16.advanced);

      // A17: an existing v1 config (saved before requireCheck/migrateCfg
      // existed) must migrate on load without ever showing a Check button.
      await page.evaluate(() => {
        localStorage.setItem('abacus-cfg', JSON.stringify({ difficulty: 'easy', mode: 'flow', style: 'soroban' }));
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      const a17 = await page.evaluate(() => ({
        checkHidden: document.getElementById('checkBtn').classList.contains('hidden'),
        mode: cfg.mode, requireCheck: cfg.requireCheck,
      }));
      report(`${name}: A17 v1 cfg migrates without showing a Check button`,
        a17.checkHidden && a17.mode === 'practice' && a17.requireCheck === false, JSON.stringify(a17));

      // A13/A14: every shape x material combination renders a nonzero,
      // correctly-tagged bead for every style, including 'auto' shape
      // resolving to each style's traditional default.
      const combos = await page.evaluate(() => {
        const out = [];
        for (const style of Object.keys(E.STYLES)) {
          for (const shape of E.SHAPES.map(s => s.id)) {
            for (const material of E.MATERIALS.map(m => m.id)) {
              cfg.style = style; cfg.beadShape = shape; cfg.beadMaterial = material; saveCfg();
              rodState = freshState(); buildAbacus(); updateReadout();
              const board = document.getElementById('board');
              const bead = document.querySelector('.bead');
              const rect = bead ? bead.getBoundingClientRect() : { width: 0, height: 0 };
              const resolved = E.resolveBeadShape(style, shape);
              if (board.dataset.beadShape !== resolved || rect.width <= 0 || rect.height <= 0) {
                out.push(`${style}/${shape}/${material}: tag=${board.dataset.beadShape} expected=${resolved} w=${rect.width} h=${rect.height}`);
              }
            }
          }
        }
        return out;
      });
      report(`${name}: A13/A14 every style x shape x material renders correctly-tagged, nonzero beads`,
        combos.length === 0, combos.slice(0, 5).join(' | '));

      // A15: bead shape, bead material and frame all persist across reload
      await page.evaluate(() => {
        cfg.style = 'suanpan'; cfg.beadShape = 'faceted'; cfg.beadMaterial = 'jade'; cfg.frame = 'rosewood';
        saveCfg(); rodState = freshState(); buildAbacus(); updateReadout();
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      const a15 = await page.evaluate(() => {
        const board = document.getElementById('board');
        return {
          cfgShape: cfg.beadShape, cfgMaterial: cfg.beadMaterial, cfgFrame: cfg.frame,
          domShape: board.dataset.beadShape, domMaterial: board.dataset.beadMaterial, domFrame: board.dataset.frame,
        };
      });
      report(`${name}: A15 bead shape/material/frame persist across reload`,
        a15.cfgShape === 'faceted' && a15.cfgMaterial === 'jade' && a15.cfgFrame === 'rosewood' &&
        a15.domShape === 'faceted' && a15.domMaterial === 'jade' && a15.domFrame === 'rosewood',
        JSON.stringify(a15));

      // D4/D10: beads are real focusable toggle buttons, and Enter/Space
      // trigger the same prefix toggle as a tap.
      const a11y = await page.evaluate(() => {
        cfg.style = 'soroban'; saveCfg();
        rodState = freshState(); buildAbacus(); updateReadout();
        const bead = document.querySelector('#board .bead');
        return {
          tabIndex: bead.tabIndex, role: bead.getAttribute('role'),
          ariaLabel: bead.getAttribute('aria-label'), ariaPressed: bead.getAttribute('aria-pressed'),
        };
      });
      report(`${name}: D4 beads are focusable (tabindex 0)`, a11y.tabIndex === 0, `got ${a11y.tabIndex}`);
      report(`${name}: D4 beads have role=button`, a11y.role === 'button', `got ${a11y.role}`);
      report(`${name}: D4 beads have a descriptive aria-label`,
        !!a11y.ariaLabel && a11y.ariaLabel.length > 5, `got "${a11y.ariaLabel}"`);
      report(`${name}: D4 beads expose aria-pressed`, a11y.ariaPressed === 'false', `got ${a11y.ariaPressed}`);

      const enterToggle = await page.evaluate(() => {
        const bead = document.querySelector('#board .bead');
        bead.focus();
        bead.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        return { pressed: bead.getAttribute('aria-pressed'), value: abacusValue() };
      });
      report(`${name}: D4 Enter on a focused bead toggles it`,
        enterToggle.pressed === 'true' && enterToggle.value > 0, JSON.stringify(enterToggle));

      // D10: arrow keys move a rod cursor, digit keys set that rod
      // directly, C clears the whole board.
      const kb = await page.evaluate(() => {
        cfg.style = 'soroban'; saveCfg();
        rodState = freshState(); buildAbacus(); updateReadout();
      });
      await page.keyboard.press('ArrowRight'); // cursor -> rod 0 (leftmost, 100M place)
      for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight'); // -> rod 8 (ones place)
      await page.keyboard.press('7');
      const afterDigit = await page.evaluate(() => ({ rod8: rodState[8], value: abacusValue() }));
      report(`${name}: D10 arrow keys + digit set the cursored rod`,
        afterDigit.value === 7 && afterDigit.rod8.h === 1 && afterDigit.rod8.e === 2, JSON.stringify(afterDigit));

      await page.keyboard.press('c');
      const afterClear = await page.evaluate(() => abacusValue());
      report(`${name}: D10 'C' clears the board`, afterClear === 0, `got ${afterClear}`);

      await checkKeyboardGuardOnSettings(page, name, {
        serialize: () => abacusValue(),
        keys: '5',
        beforeType: () => { cfg.style = 'soroban'; saveCfg(); rodState = freshState(); buildAbacus(); updateReadout(); },
      });

      // D12 regression: a throttled/backgrounded tab can cause a
      // setInterval tick to fire much later than 1000ms after the
      // previous one. Faking a 10s jump and firing a single tick must
      // drop the trial countdown by the full elapsed amount, not by 1 —
      // proving the timer derives from a wall-clock timestamp rather
      // than counting ticks.
      const d12 = await page.evaluate(() => {
        cfg.mode = 'trial'; cfg.trialSecs = 60; saveCfg();
        startGame();
        startTrialCountdown();
        const before = trialLeft;
        const realNow = Date.now;
        Date.now = () => realNow() + 10000; // simulate a 10s-late tick
        tickTrial();
        Date.now = realNow;
        return { before, after: trialLeft };
      });
      report(`${name}: D12 a single late tick drops the full elapsed time, not just 1s`,
        d12.before - d12.after === 10, JSON.stringify(d12));

      // Rotate hint: shown only when the unit is clamped to the minimum
      // AND the viewport is portrait; dismissal persists.
      await page.setViewportSize({ width: 390, height: 844 }); // portrait
      const hintShown = await page.evaluate(() => {
        localStorage.removeItem('abacus-rotate-hint-dismissed');
        unitPx = 9; // simulate a fully-clamped fit
        updateRotateHint();
        return document.getElementById('rotateHint').classList.contains('show');
      });
      report(`${name}: rotate hint shows when clamped + portrait`, hintShown);

      const hintHiddenLandscape = await page.evaluate(() => {
        unitPx = 9;
        // landscape: width > height, so rotating would not help
        Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true });
        Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true });
        updateRotateHint();
        const shown = document.getElementById('rotateHint').classList.contains('show');
        // restore real dimensions for subsequent checks
        Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
        Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
        return shown;
      });
      report(`${name}: rotate hint stays hidden when already landscape`, !hintHiddenLandscape);

      const hintHiddenUnclamped = await page.evaluate(() => {
        unitPx = 30; // not clamped
        updateRotateHint();
        return document.getElementById('rotateHint').classList.contains('show');
      });
      report(`${name}: rotate hint stays hidden when the unit isn't clamped`, !hintHiddenUnclamped);

      const dismissPersists = await page.evaluate(() => {
        unitPx = 9;
        updateRotateHint();
        document.getElementById('rotateHintClose').click();
        const hiddenAfterClick = !document.getElementById('rotateHint').classList.contains('show');
        updateRotateHint(); // a later fit pass must not re-show it
        return { hiddenAfterClick, staysHidden: !document.getElementById('rotateHint').classList.contains('show'),
          flag: localStorage.getItem('abacus-rotate-hint-dismissed') };
      });
      report(`${name}: dismissing the rotate hint persists`,
        dismissPersists.hiddenAfterClick && dismissPersists.staysHidden && dismissPersists.flag === '1',
        JSON.stringify(dismissPersists));

      // decorative-only schoty quarter-wire: opt-in, off by default,
      // never affects abacusValue, and disappears when turned back off.
      const qw = await page.evaluate(() => {
        cfg.style = 'schoty'; cfg.quarterWire = false; saveCfg();
        rodState = freshState(); buildAbacus(); updateReadout();
        const offRows = document.querySelectorAll('.srow.quarter-wire').length;

        cfg.quarterWire = true; saveCfg(); buildAbacus();
        const onRows = document.querySelectorAll('.srow.quarter-wire').length;
        const decorativeBeads = document.querySelectorAll('.srow.quarter-wire .bead').length;
        const value1 = abacusValue();
        // clicking a decorative bead's would-be position must do nothing —
        // it has no pointer handlers wired at all
        const rodStateLength = rodState.length;

        cfg.quarterWire = false; saveCfg(); buildAbacus();
        const offAgainRows = document.querySelectorAll('.srow.quarter-wire').length;

        return { offRows, onRows, decorativeBeads, value1, rodStateLength, offAgainRows, styleRods: E.STYLES.schoty.rods };
      });
      report(`${name}: quarter-wire hidden by default`, qw.offRows === 0, `got ${qw.offRows}`);
      report(`${name}: quarter-wire renders one row of 4 static beads when enabled`,
        qw.onRows === 1 && qw.decorativeBeads === 4, JSON.stringify(qw));
      report(`${name}: quarter-wire never affects rodState or abacusValue`,
        qw.rodStateLength === qw.styleRods && qw.value1 === 0, JSON.stringify(qw));
      report(`${name}: quarter-wire disappears when turned back off`, qw.offAgainRows === 0, `got ${qw.offAgainRows}`);
    });

    await runPageSuite(browser, baseUrl, 'abacus-layout', async (page) => {
      const name = 'abacus-layout';
      await page.goto(`${baseUrl}/abacus.html`, { waitUntil: 'domcontentloaded' });

      const viewports = [[844, 390], [390, 844], [1280, 800]];
      const styles = ['soroban', 'soroban5', 'suanpan', 'schoty', 'school', 'roman', 'nepo', 'binary'];

      for (const style of styles) {
        for (const [w, h] of viewports) {
          await page.setViewportSize({ width: w, height: h });
          await page.evaluate((s) => {
            cfg.style = s; saveCfg();
            rodState = freshState();
            buildAbacus();
            updateReadout();
          }, style);
          await page.waitForTimeout(80);

          const m = await page.evaluate(() => {
            const ab = document.querySelector('.abacus').getBoundingClientRect();
            const wrap = document.querySelector('.board-wrap');
            const beads = [...document.querySelectorAll('.bead')];
            const minBead = beads.length
              ? Math.min(...beads.map(b => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }))
              : 0;
            return {
              pct: (ab.width * ab.height) / (innerWidth * innerHeight) * 100,
              pageScroll: document.documentElement.scrollHeight - innerHeight,
              hScrollWrap: wrap.scrollWidth - wrap.clientWidth,
              minBead,
            };
          });
          const label = `${style}@${w}x${h}`;

          // A1/A3: zero scroll in either axis
          report(`${name}: ${label} no page scroll`, m.pageScroll <= 1, `pageScroll=${m.pageScroll}`);
          report(`${name}: ${label} no horiz scroll in board-wrap`, m.hScrollWrap <= 0, `hScroll=${m.hScrollWrap}`);

          // A2/A4/A5: 844x390 and 1280x800 need >=55%; 390x844 (portrait phone) needs >=40%
          const isPortraitPhone = (w === 390 && h === 844);
          const threshold = isPortraitPhone ? 40 : 55;
          report(`${name}: ${label} area >= ${threshold}%`, m.pct >= threshold, `pct=${m.pct.toFixed(1)}`);

          // A7: smallest interactive bead dimension >= 28px, at 844x390 only
          if (w === 844 && h === 390) {
            report(`${name}: ${label} bead >= 28px`, m.minBead >= 28, `minBead=${m.minBead.toFixed(1)}`);
          }
          // portrait phones: finger-sized beads (roman pebbles and ten-bead
          // wires are limited by the width of the screen)
          if (isPortraitPhone) {
            const need = style === 'roman' || style === 'schoty' || style === 'school' ? 22 : 34;
            report(`${name}: ${label} bead >= ${need}px`, m.minBead >= need, `minBead=${m.minBead.toFixed(1)}`);
          }
        }
      }
    });

    await runPageSuite(browser, baseUrl, 'abacus-play', async (page) => {
      const name = 'abacus-play';
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${baseUrl}/abacus.html`, { waitUntil: 'domcontentloaded' });
      // start(cfg, op, nums): begin a mode, optionally with a fixed question
      await page.evaluate(() => {
        window.start = (over, op, nums) => {
          Object.assign(cfg, { style: 'soroban', mode: 'practice', working: 'numbers', requireCheck: false, autoClear: true }, over);
          saveCfg(); startGame();
          if (op) { question = E.makeQuestion(op, nums, E.baseOf(curS())); setTrack(0); updateQuestionUI(); saveGameState(); }
        };
        window.put = n => { rodState = stateFor(n); onBeadMoved(); };
        window.wait = ms => new Promise(r => setTimeout(r, ms));
        window.feedback = () => document.getElementById('feedback').textContent;
      });

      // every number has to be worked, in order
      const steps = await page.evaluate(async () => {
        start({}, 'add', [27, 35, 14]);
        put(76); await wait(600);
        const jumped = { idx: trackIdx, solved, msg: feedback() };
        put(27); const a = trackIdx;
        put(62); const b = trackIdx;
        put(76); await wait(600);
        return { jumped, a, b, solved };
      });
      report(`${name}: jumping to the final answer is not accepted`,
        steps.jumped.idx === 0 && steps.jumped.solved === 0 && /final answer/.test(steps.jumped.msg), JSON.stringify(steps));
      report(`${name}: working each number solves the question`, steps.a === 1 && steps.b === 2 && steps.solved === 1, JSON.stringify(steps));

      const digits = await page.evaluate(async () => {
        start({ working: 'digits' }, 'add', [27, 35]);
        put(27); const totals = track.map(t => t.to);
        put(62); await wait(600); const skipped = solved;
        put(27); put(57); put(62); await wait(600);
        return { totals, skipped, solved };
      });
      report(`${name}: digit working needs every digit`,
        digits.skipped === 0 && digits.solved === 1, JSON.stringify(digits));

      // a reload mid-question keeps the finished steps
      await page.evaluate(() => { start({}, 'add', [27, 35, 14]); put(27); });
      const beforeReload = await page.evaluate(() => [trackIdx, abacusValue(), question.text].join('|'));
      const helpers = await page.evaluate(() => [start, put, wait, feedback].map(String));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(src => ['start', 'put', 'wait', 'feedback'].forEach((n, i) => { window[n] = (0, eval)('(' + src[i] + ')'); }), helpers);
      const afterReload = await page.evaluate(() => [trackIdx, abacusValue(), question.text].join('|'));
      report(`${name}: step progress survives reload`, beforeReload === afterReload && beforeReload.startsWith('1|27'), `${beforeReload} vs ${afterReload}`);

      const redo = await page.evaluate(() => { put(999); document.getElementById('redoBtn').click(); return abacusValue(); });
      report(`${name}: redo returns to the last right total`, redo === 27, `got ${redo}`);

      // Check button walks the steps too
      const checks = await page.evaluate(() => {
        start({ requireCheck: true }, 'add', [3, 4]);
        put(3); const before = trackIdx; document.getElementById('checkBtn').click();
        return { before, after: trackIdx };
      });
      report(`${name}: Check confirms one step at a time`, checks.before === 0 && checks.after === 1, JSON.stringify(checks));

      // Hint: explain first, play second, and don't score the question
      const hinted = await page.evaluate(async () => {
        start({}, 'add', [4, 3]);
        put(4);
        const btn = document.getElementById('hintBtn');
        btn.click();
        const lit = document.querySelectorAll('.bead.hint').length, v1 = abacusValue(), msg = feedback();
        btn.click(); const v2 = abacusValue();
        await wait(600);
        return { lit, v1, msg, v2, solved, moved: trackIdx };
      });
      report(`${name}: hint explains, then plays the move, unscored`,
        hinted.lit === 3 && hinted.v1 === 4 && /\+3 = \+5 − 2/.test(hinted.msg) && hinted.v2 === 7 && hinted.solved === 0, JSON.stringify(hinted));

      // every lesson on every style can be finished by following Show me
      const lessons = await page.evaluate(() => {
        const bad = [];
        for (const style of Object.keys(E.STYLES)) for (const l of E.lessonsFor(style)) {
          start({ mode: 'learn', style, lesson: l.id });
          let guard = 0;
          while (!gameOver && guard++ < 400) {
            if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; finishQuestion(); afterQuestion(); continue; }
            if (!document.querySelector('.bead.hint')) { bad.push(`${style}/${l.id}: nothing lit`); break; }
            hint();
          }
          if (!gameOver) bad.push(`${style}/${l.id}: stuck at ${question.text}`);
        }
        return bad;
      });
      report(`${name}: every lesson completes on every style`, lessons.length === 0, lessons.slice(0, 5).join('; '));
      const ticks = await page.evaluate(() => { openLessons(); const n = document.querySelectorAll('.lesson-row').length;
        const done = [...document.querySelectorAll('.lesson-row .tick')].filter(t => t.textContent).length;
        document.getElementById('guideCloseBtn').click(); return { n, done }; });
      report(`${name}: finished lessons are ticked`, ticks.n > 0 && ticks.n === ticks.done, JSON.stringify(ticks));

      const flash = await page.evaluate(async () => {
        start({ mode: 'flash', flashMs: 60, chainLen: 3 });
        const early = flashing;
        put(question.answer); await wait(500);
        const during = solved;
        await wait(1300);           // 900 lead-in + 3 × 210
        const text = document.getElementById('questionText').textContent;
        await wait(500);
        return { early, during, text, solved, ended: !flashing || solved === 1 };
      });
      report(`${name}: flash shows numbers, then accepts the total`,
        flash.early && flash.during === 0 && flash.solved === 1, JSON.stringify(flash));

      const read = await page.evaluate(async () => {
        const out = {};
        start({ mode: 'read' });
        const v = abacusValue();
        out.shown = v === question.answer && document.getElementById('readout').classList.contains('hidden');
        const pick = ok => [...document.querySelectorAll('.choice')].find(b => (b.textContent === fmt(question.answer)) === ok).click();
        out.count = document.querySelectorAll('.choice').length;
        pick(true); await wait(900); out.first = solved;
        pick(false); pick(true); await wait(900); out.second = solved;
        return out;
      });
      report(`${name}: read beads scores first tries only`,
        read.shown && read.count === 4 && read.first === 1 && read.second === 1, JSON.stringify(read));
      const box = await page.locator('.bead').first().boundingBox();
      const lockedBefore = await page.evaluate(() => abacusValue());
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.press('9');
      report(`${name}: read beads locks the board`, lockedBefore === await page.evaluate(() => abacusValue()));

      const callout = await page.evaluate(() => {
        start({ mode: 'callout' }, 'add', [27, 35]);
        const t = document.getElementById('questionText');
        const a = t.textContent; put(27);
        return [a, t.textContent];
      });
      report(`${name}: call-out reveals one number at a time`, callout[0] === '27' && callout[1] === '+ 35', JSON.stringify(callout));

      const sprint = await page.evaluate(() => {
        start({ mode: 'sprint' });
        for (let i = 0; i < 30 && !gameOver; i++) {
          track.slice().forEach(t => put(t.to));
          clearTimeout(flowTimer); flowTimer = null; finishQuestion(); afterQuestion();
        }
        return { gameOver, solved, title: document.getElementById('overlayTitle').textContent, best: loadJSON('abacus-best', {})[bestKey()] };
      });
      report(`${name}: sprint ends after ten and saves a time`,
        sprint.gameOver && sprint.solved === 10 && /Finished/.test(sprint.title) && typeof sprint.best === 'number', JSON.stringify(sprint));

      const survival = await page.evaluate(() => {
        start({ mode: 'survival', difficulty: 'easy' }, 'add', [2, 3]);
        const from = trialLeft; put(2);
        return { from, to: trialLeft };
      });
      report(`${name}: survival adds time for a finished number`, survival.from === 30 && survival.to === 34, JSON.stringify(survival));

      // rotating the phone changes the rod count but never the value or step
      await page.evaluate(() => { start({}, 'add', [27, 35]); put(27); });
      const portrait = await page.evaluate(() => [rodState.length, abacusValue(), trackIdx]);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.waitForTimeout(150);
      const landscape = await page.evaluate(() => [rodState.length, abacusValue(), trackIdx, document.querySelectorAll('.rod').length]);
      report(`${name}: rotating keeps value and step`, landscape[0] > portrait[0] && landscape[0] === landscape[3] &&
        landscape[1] === 27 && landscape[2] === 1, `${portrait} -> ${landscape}`);

      // nothing in the chrome is cut off or overlapping on phones, any mode
      const cut = [];
      for (const [w, h] of [[390, 844], [360, 640], [844, 390], [667, 375]]) {
        await page.setViewportSize({ width: w, height: h });
        for (const mode of ['learn', 'practice', 'read', 'trial', 'flash', 'freestyle']) {
          const bad = await page.evaluate(m => {
            start({ mode: m, difficulty: 'expert', chainLen: 4 });
            const els = [...document.querySelectorAll('.header-right > *, .board-top-bar button, .board-top-bar select, .action-row button, #readout')]
              .filter(e => e.offsetParent && !e.closest('.puzzle-dropdown'));
            const rects = els.map(e => [e, e.getBoundingClientRect()]);
            const out = rects.filter(([, r]) => r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1).map(([e]) => 'off:' + (e.id || e.className));
            rects.forEach(([a, r], i) => rects.slice(i + 1).forEach(([b, q]) => {
              if (!a.contains(b) && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1)
                out.push(`overlap:${a.id || a.className}/${b.id || b.className}`);
            }));
            rects.filter(([e, r]) => e.tagName === 'BUTTON' && !e.classList.contains('op-chip') && r.height < 35).forEach(([e]) => out.push('small:' + e.id));
            return out;
          }, mode);
          bad.forEach(b => cut.push(`${mode}@${w}x${h} ${b}`));
        }
      }
      report(`${name}: phone controls fit, don't overlap and are tappable`, cut.length === 0, cut.slice(0, 8).join('; '));
    });

    await runPageSuite(browser, baseUrl, 'logic', async (page) => {
      const name = 'logic';
      await page.goto(`${baseUrl}/logic.html`, { waitUntil: 'domcontentloaded' });
      const table = await page.evaluate(() => !!document.querySelector('#board table.logic-grid'));
      const cells = await page.evaluate(() => document.querySelectorAll('td.cell').length);
      report(`${name}: board renders`, table && cells > 0, `table=${table} cells=${cells}`);

      await checkOverlaySanity(page, name, '#overlay');
      await checkSettingsAndTheme(page, name);

      await checkStateSurvivesReload(page, name, {
        historyKey: 'logic-history',
        interact: async (p) => {
          await p.evaluate(() => document.querySelector('td.cell').click());
        },
        serialize: () => document.getElementById('board').innerText,
      });
    });

    // Logic Grid on a phone: the focus layout must fit without page scroll at
    // every tier, stay legible and tappable, and be solvable from it alone.
    await runPageSuite(browser, baseUrl, 'logic-phone', async (page) => {
      const name = 'logic-phone';
      for (const [w, h] of [[390, 664], [375, 548], [320, 568], [844, 340]]) {
        await page.setViewportSize({ width: w, height: h });
        for (const difficulty of ['easy', 'medium', 'hard', 'expert']) {
          const label = `${difficulty} @ ${w}x${h}`;
          await page.goto(`${baseUrl}/logic.html`, { waitUntil: 'domcontentloaded' });
          await page.selectOption('#difficultySelect', difficulty);
          const m = await page.evaluate(() => {
            const cell = document.querySelector('td.cell').getBoundingClientRect();
            const doc = document.documentElement;
            const clipped = () => [...document.querySelectorAll('.item-name, .cell-label')]
              .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
            const clips = clipped();
            document.querySelector('.row-header .item-btn').click();
            clips.push(...clipped());
            document.querySelector('.focus-back').click();
            return {
              focus: doc.classList.contains('focus-ui'),
              cell: Math.min(cell.width, cell.height),
              overflow: Math.max(doc.scrollHeight - innerHeight, doc.scrollWidth - innerWidth),
              blocks: document.querySelectorAll('.map-block').length,
              cats: PUZZLE.allCats.length,
              clueH: document.querySelector('#cluesList').clientHeight,
              clips,
            };
          });
          report(`${name}: ${label} fits one screen`, m.focus && m.overflow <= 0, JSON.stringify(m));
          report(`${name}: ${label} cells >= 34px`, m.cell >= 34, `cell=${m.cell}`);
          report(`${name}: ${label} no clipped labels`, m.clips.length === 0, m.clips.join(','));
          report(`${name}: ${label} room for clues`, m.clueH >= 110, `clueH=${m.clueH}`);
          report(`${name}: ${label} map has every grid`, m.blocks === m.cats * (m.cats - 1) / 2, `blocks=${m.blocks}`);
        }
      }

      // tapping a clue opens its grid and rings the cell it is about
      await page.setViewportSize({ width: 390, height: 664 });
      await page.selectOption('#difficultySelect', 'expert');
      const idx = await page.evaluate(() => PUZZLE.clues.findIndex(c => c.type === 'relational'));
      await page.locator('.clue-text').nth(idx).click();
      const ringed = await page.evaluate(i => {
        const c = PUZZLE.clues[i], d = document.querySelector('td.clue-target').dataset;
        return [d.va, d.vb].sort().join() === [c.val1, c.val2].sort().join();
      }, idx);
      report(`${name}: clue tap opens its grid`, ringed);

      // mark, undo
      await page.locator('td.clue-target').click();
      const marked = await page.evaluate(() => document.querySelector('td.clue-target').innerText.trim());
      await page.locator('#undoBtn').click();
      const undone = await page.evaluate(() => Object.keys(marks).length);
      report(`${name}: mark then undo`, marked === '✓' && undone === 0, `marked=${marked} left=${undone}`);

      // solve through the map with real clicks
      const cats = await page.evaluate(() => PUZZLE.attrCats.length);
      for (let j = 1; j <= cats; j++) {
        await page.locator(`.map-block[data-i="0"][data-j="${j}"]`).click();
        const n = await page.evaluate(() => PUZZLE.entities.length);
        for (let e = 0; e < n; e++) {
          const col = await page.evaluate(([j, e]) => {
            const c = PUZZLE.allCats[j];
            return isYes(getMark(ANCHOR, PUZZLE.entities[e], c.name, PUZZLE.sol[c.name][e])) ? -1
              : c.values.indexOf(PUZZLE.sol[c.name][e]);
          }, [j, e]);
          if (col >= 0) await page.locator('#board tbody tr').nth(e).locator('td.cell').nth(col).click();
        }
      }
      const won = await page.evaluate(() => solved && document.querySelector('#overlay').classList.contains('show'));
      report(`${name}: solvable from the focus layout`, won);
    });

    await runPageSuite(browser, baseUrl, 'mahjong', async (page) => {
      const name = 'mahjong';
      await page.goto(`${baseUrl}/mahjong.html`, { waitUntil: 'domcontentloaded' });
      const tiles = await page.evaluate(() => document.querySelectorAll('#board .tile').length);
      report(`${name}: board renders`, tiles === 100, `tiles=${tiles}`);
      await checkOverlaySanity(page, name, '#overlay');
      await checkSettingsAndTheme(page, name);

      const serialize = () => ({ left: document.getElementById('tilesLeft').textContent,
        gone: [...document.querySelectorAll('#board .tile')].map(t => t.classList.contains('gone')),
        faces: document.getElementById('board').textContent });
      // real clicks on a real pair, wherever the pile shows it
      const clickPair = async (p) => {
        const pair = await p.evaluate(() => pairsNow()[0]);
        for (const i of pair) await p.locator(`#board .tile[data-i="${i}"]`).click();
      };
      await checkStateSurvivesReload(page, name, { historyKey: 'mahjong-history', interact: clickPair, serialize });
      report(`${name}: a matched pair leaves the board`, await page.evaluate(() => remaining()) === 98);
      await checkKeyboardGuardOnSettings(page, name, { serialize, keys: 'hsu' });

      const blocked = await page.evaluate(() => S.gone.findIndex((g, i) => !g && !free(i)));
      await page.evaluate((i) => tileEl(i).click(), blocked);
      report(`${name}: a blocked tile cannot be picked`, await page.evaluate(() => selected === null && remaining() === 98));
      await page.click('#undoBtn');
      report(`${name}: undo works after a reload`, await page.evaluate(() => remaining()) === 100);

      await page.click('#hintBtn');
      const hinted = await page.evaluate(() => {
        const t = [...document.querySelectorAll('.tile.hint')].map(e => +e.dataset.i);
        return t.length === 2 && kind(t[0]) === kind(t[1]) && t.every(free) && S.secs >= 10;
      });
      report(`${name}: hint lights a free pair`, hinted);
      await page.click('#shuffleBtn');
      const shuffled = await page.evaluate(() => ({ n: document.getElementById('shuffleCount').textContent, left: remaining() }));
      report(`${name}: shuffle is counted`, shuffled.n === '2' && shuffled.left === 100, JSON.stringify(shuffled));

      // the sheets must sit above the tiles
      await page.click('#pileBtn');
      await page.waitForTimeout(400);
      const cards = await page.evaluate(() => document.querySelectorAll('.pile-card').length === Object.keys(E.LAYOUTS).length);
      report(`${name}: gallery lists every pile`, cards);
      await page.locator('.pile-card[data-layout="gem"]').click();
      report(`${name}: picking a pile deals it`, await page.evaluate(() => S.layout === 'gem' && S.slots.length === 28
        && !document.getElementById('gallery').classList.contains('show')));

      // every tile set and look can be chosen, and sticks
      await page.click('#settingsBtn');
      const looks = await page.evaluate(() => {
        const bad = [];
        for (const key of ['tileSet', 'material', 'back', 'table']) {
          const n = document.querySelectorAll(`[data-look="${key}"]`).length;
          for (let k = 0; k < n; k++) {
            const b = document.querySelectorAll(`[data-look="${key}"]`)[k], v = b.dataset.val;
            b.click();
            if (cfg[key] !== v || !document.querySelector(`[data-look="${key}"].active[data-val="${v}"]`)) bad.push(v);
          }
        }
        return bad;
      });
      report(`${name}: every look applies`, looks.length === 0, looks.join());
      await page.evaluate(() => closeSettings());

      // play each mode to a win
      for (const mode of ['classic', 'zen', 'clock', 'tray']) {
        const r = await page.evaluate((mode) => {
          cfg.mode = mode; cfg.difficulty = 'easy'; cfg.shuffles = -1; startGame();
          for (let n = 0; n < 400 && !S.over; n++) {
            if (stuckReason()) shuffleTiles();
            else if (mode === 'tray') tapTile(E.trayHint(G, S.codes, S.gone, S.tray, false)[0]);
            else for (const i of E.findHint(G, S.codes, S.gone, false).pair) tapTile(i);
          }
          return { over: S.over, left: remaining(), best: !!loadJSON('mahjong-best', {})[`gem|${mode}|easy`] || S.secs };
        }, mode);
        report(`${name}: ${mode} can be won`, r.over === 'won' && r.left === 0, JSON.stringify(r));
        await page.waitForTimeout(500);
      }
      report(`${name}: win overlay shows`, await page.evaluate(() => document.getElementById('overlay').classList.contains('show')));

      const stuck = await page.evaluate(() => {
        cfg.mode = 'tray'; startGame();
        const seen = new Set();
        while (S.tray.length < E.TRAY_SIZE) {
          const i = E.freeTiles(G, S.gone, false).find(t => !seen.has(kind(t)));
          seen.add(kind(i)); tapTile(i);
        }
        const full = document.getElementById('banner').classList.contains('show');
        shuffleTiles();
        return { full, left: remaining(), tray: S.tray.length, on: S.gone.every(g => !g) };
      });
      report(`${name}: full tray offers a way out`, stuck.full && stuck.left === 28 && stuck.tray === 0 && stuck.on, JSON.stringify(stuck));

      // ends the game — keep last
      await page.evaluate(() => { cfg.mode = 'clock'; saveCfg(); startGame(); S.started = true; S.secs = 9999; checkClock(); });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(100);
      const over = await page.evaluate(() => [document.getElementById('overlay').classList.contains('show'), document.getElementById('overlayTitle').textContent]);
      report(`${name}: game-over state survives reload`, over[0] && over[1].includes('Time'), over.join());
    });

    await runPageSuite(browser, baseUrl, 'mahjong-layout', async (page) => {
      const name = 'mahjong-layout';
      await page.goto(`${baseUrl}/mahjong.html`, { waitUntil: 'domcontentloaded' });
      for (const [w, h] of [[320, 568], [390, 700], [844, 390], [768, 1024], [1280, 800]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(80);
        const bad = await page.evaluate(() => {
          const out = [], d = document.documentElement;
          for (const mode of ['classic', 'tray']) for (const id of Object.keys(E.LAYOUTS)) {
            cfg.layout = id; cfg.mode = mode; startGame(); fitBoard();
            const a = document.getElementById('table').getBoundingClientRect(), b = document.getElementById('board').getBoundingClientRect();
            if (b.left < a.left || b.right > a.right + 1 || b.top < a.top || b.bottom > a.bottom + 1) out.push(id + ' overflows');
            const tw = tileEl(0).offsetWidth;
            if (tw < E.TILE.w * 4 || (tw < ZOOM_BELOW - 1 && document.getElementById('zoomBtn').hidden)) out.push(id + ' tiny');
          }
          if (d.scrollWidth > innerWidth || d.scrollHeight > innerHeight) out.push('page scrolls');
          for (const e of document.querySelectorAll('.header *, .board-top-bar *, .tools *')) {
            const r = e.getBoundingClientRect();
            if (!e.closest('.puzzle-dropdown') && r.width && (r.right > innerWidth + 1 || r.bottom > innerHeight + 1)) out.push(e.id + ' off screen');
          }
          return out;
        });
        report(`${name}: every pile fits ${w}x${h}`, bad.length === 0, bad.join(', '));
      }
      await page.setViewportSize({ width: 390, height: 700 });
      const zoom = await page.evaluate(() => {
        cfg.layout = 'turtle'; cfg.mode = 'classic'; startGame(); fitBoard();
        document.getElementById('zoomBtn').click();
        const a = document.getElementById('boardArea');
        return tileEl(0).offsetWidth >= ZOOM_BELOW - 1 && a.scrollWidth > a.clientWidth;
      });
      report(`${name}: zoom makes a big pile tappable`, zoom);
    });
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\n${passCount} passed, ${failCount} failed`);
  if (failCount > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
