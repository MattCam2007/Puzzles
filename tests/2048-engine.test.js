/* ============================================================
   2048 engine tests — run with:  node tests/2048-engine.test.js
   No dependencies. Every random call is driven by a seeded RNG.
   ============================================================ */
'use strict';

const path = require('path');
const E = require(path.join(__dirname, '..', 'js', '2048-engine.js'));

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; return; }
  failures.push(name + (detail ? ' — ' + detail : ''));
}
function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* '.' empty, '#' stone, 'x' crate, 'o' cracked crate, '*' wild, else a value */
function board(...rows) {
  let id = 0;
  const parsed = rows.map(r => r.trim().split(/\s+/));
  return {
    grid: parsed.map(r => r.map(s => s === '*' ? { id: ++id, val: 0, wild: true } : /\d/.test(s) ? { id: ++id, val: +s } : null)),
    blocks: parsed.map(r => r.map(s => s === '#' ? { t: 'stone' } : s === 'x' ? { t: 'crate', hp: 2 } : s === 'o' ? { t: 'crate', hp: 1 } : null)),
  };
}
function show(grid, blocks) {
  return grid.map((row, r) => row.map((t, c) => {
    const b = blocks[r][c];
    if (b) return b.t === 'stone' ? '#' : b.hp === 1 ? 'o' : 'x';
    return !t ? '.' : t.wild ? '*' : String(t.val);
  }).join(' ')).join(' | ');
}
function expectMove(name, rows, dir, want, gained) {
  const { grid, blocks } = board(...rows);
  const m = E.move(grid, blocks, dir);
  const got = m ? show(m.grid, m.blocks) : null;
  check(name, got === want, `got ${got}`);
  if (gained !== undefined) check(`${name}: points`, m && m.gained === gained, `got ${m && m.gained}`);
}
const UP = 0, RIGHT = 1, DOWN = 2, LEFT = 3;

/* ── Classic parity: the move code 2048.js shipped with before this engine,
      kept verbatim as the reference the engine must match ── */
function legacyMove(grid, dir) {
  const N = 4, lines = [];
  if     (dir===0) for(let c=0;c<N;c++){const l=[];for(let r=0;r<N;r++) l.push([r,c]);lines.push(l);}
  else if(dir===1) for(let r=0;r<N;r++){const l=[];for(let c=N-1;c>=0;c--)l.push([r,c]);lines.push(l);}
  else if(dir===2) for(let c=0;c<N;c++){const l=[];for(let r=N-1;r>=0;r--)l.push([r,c]);lines.push(l);}
  else             for(let r=0;r<N;r++){const l=[];for(let c=0;c<N;c++) l.push([r,c]);lines.push(l);}
  const ng=grid.map(row=>row.map(cell=>cell?{...cell}:null));
  const moves=[]; let gained=0,anyMoved=false;
  for(const line of lines){
    const tiles=line.map(([r,c])=>({...ng[r][c],r,c})).filter(t=>t.val);
    for(const [r,c] of line) ng[r][c]=null;
    let wi=0,ti=0;
    while(ti<tiles.length){
      const [wr,wc]=line[wi];
      if(ti+1<tiles.length && tiles[ti].val===tiles[ti+1].val){
        const nv=tiles[ti].val*2;
        ng[wr][wc]={val:nv,id:tiles[ti].id};
        gained+=nv;
        moves.push({id:tiles[ti].id,   fromR:tiles[ti].r,   fromC:tiles[ti].c,   toR:wr,toC:wc,absorbed:false,mergedVal:nv});
        moves.push({id:tiles[ti+1].id, fromR:tiles[ti+1].r, fromC:tiles[ti+1].c, toR:wr,toC:wc,absorbed:true, mergedVal:nv});
        if(tiles[ti].r!==wr||tiles[ti].c!==wc||tiles[ti+1].r!==wr||tiles[ti+1].c!==wc) anyMoved=true;
        wi++;ti+=2;
      } else {
        ng[wr][wc]=tiles[ti];
        moves.push({id:tiles[ti].id,fromR:tiles[ti].r,fromC:tiles[ti].c,toR:wr,toC:wc,absorbed:false,mergedVal:0});
        if(tiles[ti].r!==wr||tiles[ti].c!==wc) anyMoved=true;
        wi++;ti++;
      }
    }
  }
  return anyMoved?{newGrid:ng,gained,moves}:null;
}
function legacyHasMoves(grid) {
  const N = 4;
  for(let r=0;r<N;r++) for(let c=0;c<N;c++){
    if(!grid[r][c]) return true;
    if(c<N-1&&grid[r][c].val===grid[r][c+1]?.val) return true;
    if(r<N-1&&grid[r][c].val===grid[r+1][c]?.val) return true;
  }
  return false;
}
{
  const rng = seededRng(1), none = E.mkGrid(4);
  const ids = g => JSON.stringify(g.map(row => row.map(t => t && [t.id, t.val])));
  let bad = 0, stuck = 0;
  for (let i = 0; i < 20000; i++) {
    let id = 0;
    const fill = i % 4 === 0 ? 1 : 0.2 + rng() * 0.8, span = 2 + Math.floor(rng() * 10);
    const g = E.mkGrid(4).map(row => row.map(() => rng() < fill ? { id: ++id, val: 2 ** (1 + Math.floor(rng() * span)) } : null));
    if (!id) continue;
    for (const d of [0, 1, 2, 3]) {
      const a = legacyMove(g, d), b = E.move(g, none, d);
      if (!a !== !b || (a && (ids(a.newGrid) !== ids(b.grid) || a.gained !== b.gained ||
          JSON.stringify(a.moves) !== JSON.stringify(b.moves)))) bad++;
    }
    if (legacyHasMoves(g) !== E.hasMoves(g, none)) bad++;
    if (!legacyHasMoves(g)) stuck++;
  }
  check('classic: moves, points and animation match the original', bad === 0, `${bad} mismatches`);
  check('classic: sample includes stuck boards', stuck > 50, `got ${stuck}`);
  const d = E.normalize({});
  check('classic: defaults are the original game', d.size === 4 && E.goalFor(d) === 2048 && !d.wild && !d.powers &&
    E.variantKey(d) === E.CLASSIC_KEY && E.makeBlocks(d).flat().every(b => !b));
}

/* ── obstacles ── */
expectMove('stone stops a slide', ['. # . 2', '. . . .', '. . . .', '. . . .'], LEFT, '. # 2 . | . . . . | . . . . | . . . .');
expectMove('no merge across stone', ['2 # 2 .', '. . . 4', '. . . .', '. . . .'], LEFT, '2 # 2 . | 4 . . . | . . . . | . . . .', 0);
expectMove('both sides of a wall merge', ['2 2 . # 4 4', '. . . . . .', '. . . . . .', '. . . . . .', '. . . . . .', '. . . . . .'], RIGHT,
  '. . 4 # . 8 | . . . . . . | . . . . . . | . . . . . . | . . . . . . | . . . . . .', 12);
expectMove('merge cracks a crate', ['2 2 .', 'x . .', '. . .'], LEFT, '4 . . | o . . | . . .', 4);
expectMove('second hit breaks it', ['2 2 .', 'o . .', '. . .'], LEFT, '4 . . | . . . | . . .');
expectMove('two merges break a fresh crate', ['2 2 .', 'x . .', '4 4 .'], LEFT, '4 . . | . . . | 8 . .');
expectMove('sliding alone does no damage', ['. . 2', 'x . .', '. . .'], LEFT, '2 . . | x . . | . . .');
expectMove('stone takes no damage', ['2 2 .', '# . .', '. . .'], LEFT, '4 . . | # . . | . . .');
expectMove('vertical moves respect blocks', ['. . .', '# . .', '2 . .'], UP, null);
{
  const { grid, blocks } = board('2 2 .', 'x . .', '4 4 .');
  const m = E.move(grid, blocks, LEFT);
  check('a crate hit twice is reported once, as broken', m.hits.length === 1 && m.hits[0].broken);
  check('move leaves its input alone', show(grid, blocks) === '2 2 . | x . . | 4 4 .');
  const s = board('2 # .', '4 # .', '2 # .');
  check('stuck behind a wall despite empty cells', !E.hasMoves(s.grid, s.blocks));
}

/* ── wild tiles ── */
expectMove('wild doubles its neighbour', ['* 8 .', '. . .', '. . .'], LEFT, '16 . . | . . . | . . .', 16);
expectMove('wild merges from either side', ['8 * .', '. . .', '. . .'], RIGHT, '. . 16 | . . . | . . .', 16);
expectMove('wild slides unmerged', ['. * .', '. . .', '. . .'], LEFT, '* . . | . . . | . . .', 0);
{
  const rng = seededRng(5);
  let wilds = 0, most = 0;
  for (let i = 0; i < 300; i++) {
    const g = E.mkGrid(6), b = E.mkGrid(6);
    for (let k = 0; k < 30; k++) E.spawnTile(g, b, k, { wild: true }, rng);
    const n = g.flat().filter(t => t && t.wild).length;
    wilds += n; most = Math.max(most, n);
    if (i < 20) {
      const h = E.mkGrid(6);
      for (let k = 0; k < 36; k++) E.spawnTile(h, b, k, {}, rng);
      check('no wild tiles unless enabled', !h.flat().some(t => t.wild));
    }
  }
  check('wild tiles appear, one at a time', wilds > 100 && most === 1, `total ${wilds}, most ${most}`);
}

/* ── every variant: layout, goal, and a random playthrough ── */
{
  const rng = seededRng(9), keys = new Set();
  let n = 0;
  for (const size of Object.keys(E.SIZES).map(Number))
    for (const { id: obstacles } of E.OBSTACLES)
      for (const { id: amount } of E.AMOUNTS)
        for (const extra of [false, true]) {
          const v = E.normalize({ size, obstacles, amount, wild: extra, powers: extra });
          const key = E.variantKey(v), want = E.blockCounts(v);
          keys.add(key); n++;
          for (let i = 0; i < 25; i++) {
            const flat = E.makeBlocks(v, rng);
            const count = t => flat.flat().filter(b => b && b.t === t).length;
            check(`${key}: block counts`, count('stone') === want.stone && count('crate') === want.crate);
            check(`${key}: board in one piece`, E.connected(flat));
          }
          const goal = E.goalFor(v);
          check(`${key}: goal is a reachable power of two`, Number.isInteger(Math.log2(goal)) && goal >= 32 && goal <= E.maxGoal(v), `got ${goal}`);

          let grid = E.mkGrid(size), blocks = E.makeBlocks(v, rng), id = 0, ok = true;
          E.spawnTile(grid, blocks, ++id, v, rng); E.spawnTile(grid, blocks, ++id, v, rng);
          for (let turn = 1; turn <= 150; turn++) {
            const m = [0, 1, 2, 3].map(d => (d + turn) % 4).map(d => E.move(grid, blocks, d)).find(Boolean);
            if (!m) { ok = ok && !E.hasMoves(grid, blocks); break; }
            const sum = g => g.flat().reduce((t, x) => t + (x ? x.val : 0), 0);
            if (!v.wild && sum(m.grid) !== sum(grid)) ok = false;
            if (m.grid.some((row, r) => row.some((t, c) => t && m.blocks[r][c]))) ok = false;
            ({ grid, blocks } = m);
            for (let k = 0; k < E.SIZES[size].spawn; k++) E.spawnTile(grid, blocks, ++id, v, rng);
            const every = E.rockEvery(v);
            if (every && turn % every === 0) E.dropRock(grid, blocks, rng);
            if (grid.some((row, r) => row.some((t, c) => t && blocks[r][c]))) ok = false;
          }
          check(`${key}: playthrough stays consistent`, ok);
        }
  check('variant keys: amount only counts with obstacles', keys.size === n - Object.keys(E.SIZES).length * 2 * 2, `got ${keys.size} of ${n}`);
  for (const p of E.PRESETS) check(`preset ${p.id} is recognised`, E.presetOf(E.normalize(p.set)) === p);
  check('bad settings fall back to classic', E.variantKey(E.normalize({ size: 99, obstacles: 'lava', goal: 7, wild: 'yes' })) === E.CLASSIC_KEY);
  const full = board('2 4 2', '4 2 4', '2 . .');
  check('rocks never drop on a nearly full board', E.dropRock(full.grid, full.blocks) === null);
}

/* ── power-ups ── */
{
  const v = E.normalize({ powers: true });
  const start = E.newCharges(v);
  check('power-ups off means no charges', E.newCharges(E.normalize({})) === null);
  check('no charge below 128', E.earn(start, 64).earned.length === 0);
  check('128 earns smash', E.earn(start, 128).charges.smash === 2);
  check('256 earns swap', E.earn(E.earn(start, 128).charges, 256).charges.swap === 2);
  check('skipping a step earns both', E.earn(start, 256).earned.join() === 'smash,swap');
  check('same tile earns only once', E.earn(E.earn(start, 128).charges, 128).earned.length === 0);

  const { grid, blocks } = board('2 # .', '4 x .', '. . .');
  check('smash removes a tile', show(...Object.values(E.smash(grid, blocks, 0, 0))) === '. # . | 4 x . | . . .');
  check('smash removes stone', show(...Object.values(E.smash(grid, blocks, 0, 1))) === '2 . . | 4 x . | . . .');
  check('smash needs a target', E.smash(grid, blocks, 2, 2) === null);
  const one = board('2 # .', '. . .', '. . .');
  check('smash spares the last tile', E.smash(one.grid, one.blocks, 0, 0) === null);
  check('swap trades two tiles', show(E.swap(grid, [0, 0], [1, 0]).grid, blocks) === '4 # . | 2 x . | . . .');
  check('swap needs two different tiles', !E.swap(grid, [0, 0], [0, 0]) && !E.swap(grid, [0, 0], [2, 2]));
}

console.log(`${passed} passed, ${failures.length} failed`);
if (failures.length) {
  [...new Set(failures)].slice(0, 30).forEach(f => console.log(`  ✘ ${f}`));
  process.exitCode = 1;
}
