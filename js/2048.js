// ═══════════════════════════════════════════════════════════
//  CONSTANTS
// ═══════════════════════════════════════════════════════════
const E     = Engine2048;      // rules live in js/2048-engine.js
const PAD   = 11;
const SLIDE = 55;
let   N     = 4;               // both set per board by applyVariant()
let   GAP   = 9;

const TILE_COLORS = {
  2:    ['#3d3a52','#9b97b8'], 4:    ['#4a3d6e','#b89fe8'],
  8:    ['#5c3a8a','#d4aaff'], 16:   ['#6b3fa0','#e8c0ff'],
  32:   ['#7c44b8','#f0d4ff'], 64:   ['#8b2fc9','#fff'],
  128:  ['#a020f0','#fff'],    256:  ['#b030e0','#fff'],
  512:  ['#c040d0','#fff'],    1024: ['#d050c0','#fff'],
  2048: ['#e060b0','#fff'],
};

// ═══════════════════════════════════════════════════════════
//  ANIMATION SYSTEM
// ═══════════════════════════════════════════════════════════
const ANIMS = [
  { id:'clean',    icon:'✨', label:'Clean',        tileClass:'tile-merged' },
  { id:'neon',     icon:'⚡', label:'Neon Pulse',   tileClass:'tile-merged' },
  { id:'confetti', icon:'🎊', label:'Confetti',     tileClass:'tile-merged' },
  { id:'galaxy',   icon:'🌌', label:'Galaxy',       tileClass:'tile-merged' },
  { id:'glitch',   icon:'👾', label:'Glitch',       tileClass:'tile-glitch' },
  { id:'shatter',  icon:'💥', label:'Shatter',      tileClass:'tile-shatter'},
  { id:'inferno',  icon:'🔥', label:'INFERNO',      tileClass:'tile-merged' },
];

const CFG_DEFAULTS = Object.assign({ anim: 'clean', tileMode: 'numbers', undoDepth: 1 }, E.DEFAULTS);
const cfg2048 = Object.assign({}, CFG_DEFAULTS, loadJSON('2048-cfg', {}));
function saveCfg() { saveJSON('2048-cfg', cfg2048); }

let currentAnim = ANIMS.some(a => a.id === cfg2048.anim) ? cfg2048.anim : 'clean';

// ═══════════════════════════════════════════════════════════
//  TILE MODE SYSTEM
// ═══════════════════════════════════════════════════════════
const VALS = [2,4,8,16,32,64,128,256,512,1024,2048,4096];

const TILE_MODES = [
  {
    id:'numbers', icon:'🔢', label:'Numbers',
    render: v => ({ text: String(v), cls: '' }),
  },
  {
    id:'roman', icon:'🏛️', label:'Roman',
    render: v => {
      const map={2:'II',4:'IV',8:'VIII',16:'XVI',32:'XXXII',64:'LXIV',128:'CXXVIII',256:'CCLVI',512:'DXII',1024:'MXX',2048:'MMX',4096:'MVM'};
      return { text: map[v]||String(v), cls: '' };
    },
  },
  {
    id:'hex', icon:'💻', label:'Hex',
    render: v => ({ text: '0x'+v.toString(16).toUpperCase(), cls: '' }),
  },
  {
    id:'binary', icon:'⚙️', label:'Binary',
    render: v => ({ text: v.toString(2), cls: '' }),
  },
  {
    id:'greek', icon:'🔮', label:'Greek',
    render: v => {
      const map={2:'α',4:'β',8:'γ',16:'δ',32:'ε',64:'ζ',128:'η',256:'θ',512:'ι',1024:'λ',2048:'Ω',4096:'∞',8192:'Σ',16384:'Φ',32768:'Ψ',65536:'Ξ'};
      return { text: map[v]||'?', cls: 'tile-mode-greek' };
    },
  },
  {
    id:'cursed', icon:'💀', label:'Cursed Emoji',
    render: v => {
      const map={2:'💀',4:'👁️',8:'🤡',16:'👾',32:'🔥',64:'💅',128:'🌈',256:'😈',512:'🦑',1024:'🧿',2048:'⚗️',4096:'🕳️',8192:'🛸',16384:'🐉',32768:'👑',65536:'🗿'};
      return { text: map[v]||'👁️', cls: 'tile-mode-emoji' };
    },
  },
  {
    id:'occult', icon:'🌙', label:'Occult Sigils',
    render: v => {
      // Combining alchemical / astrological / runic symbols
      const map={2:'☽',4:'☿',8:'♀',16:'♂',32:'♃',64:'♄',128:'⛎',256:'ᚦ',512:'ᚷ',1024:'ᚹ',2048:'ᛟ',4096:'⛧',8192:'ᛉ',16384:'ᛝ',32768:'ᛞ',65536:'☉'};
      return { text: map[v]||'✦', cls: 'tile-mode-occult', glow: true };
    },
  },
];

let currentTileMode = TILE_MODES.some(m => m.id === cfg2048.tileMode) ? cfg2048.tileMode : 'numbers';

function tileLabel(val) {
  const mode = TILE_MODES.find(m=>m.id===currentTileMode) || TILE_MODES[0];
  return mode.render(val);
}

function buildAnimPicker() {
  const container = $('#animPicker');
  container.innerHTML = '';
  for (const a of ANIMS) {
    const d = document.createElement('div');
    d.className = 'pick-row' + (a.id === currentAnim ? ' selected' : '');
    d.innerHTML = `<span class="pick-icon">${a.icon}</span>${a.label}<span class="pick-check">✓</span>`;
    d.onclick = () => selectAnim(a.id);
    container.appendChild(d);
  }
}

function buildTilePicker() {
  const container = $('#tilePicker');
  container.innerHTML = '';
  for (const m of TILE_MODES) {
    const d = document.createElement('div');
    d.className = 'pick-row' + (m.id === currentTileMode ? ' selected' : '');
    d.innerHTML = `<span class="pick-icon">${m.icon}</span>${m.label}<span class="pick-check">✓</span>`;
    d.onclick = () => selectTileMode(m.id);
    container.appendChild(d);
  }
}

function selectAnim(id) {
  currentAnim = id;
  cfg2048.anim = id;
  saveCfg();
  buildAnimPicker();
}

function selectTileMode(id) {
  currentTileMode = id;
  cfg2048.tileMode = id;
  saveCfg();
  buildTilePicker();
  renderInstant();
}

// ── Game mode + custom rules ─────────────────────────────
// openSettings / closeSettings and their wiring are shared (see js/theme.js).
function buildOptions(sel, cls, options, current, onPick) {
  const box = $(sel);
  box.innerHTML = '';
  for (const o of options) {
    const b = document.createElement('button');
    b.className = cls + (o.id === current ? ' active' : '');
    b.textContent = o.label;
    b.disabled = !!o.disabled;
    b.setAttribute('aria-pressed', o.id === current);
    b.onclick = () => onPick(o.id);
    box.appendChild(b);
  }
}

function buildPresetPicker() {
  const box = $('#presetPicker'), active = E.presetOf(variant);
  box.innerHTML = '';
  for (const p of E.PRESETS) {
    const d = document.createElement('div');
    d.className = 'pick-row' + (p === active ? ' selected' : '');
    d.innerHTML = `<span class="pick-icon">${p.icon}</span><span class="pick-text">${p.label}` +
      `<span class="setting-desc">${p.desc}</span></span><span class="pick-check">✓</span>`;
    d.onclick = () => setRules(Object.assign({}, E.DEFAULTS, p.set));
    box.appendChild(d);
  }
}

function syncSettingsUI() {
  buildPresetPicker();
  buildOptions('#sizePicker', 'seg-btn',
    Object.keys(E.SIZES).map(n => ({ id: +n, label: `${n}×${n}` })), variant.size, size => setRules({ size }));
  buildOptions('#obstaclePicker', 'strike-opt',
    E.OBSTACLES.map(o => ({ id: o.id, label: `${o.icon} ${o.label}` })), variant.obstacles, obstacles => setRules({ obstacles }));
  $('#obstacleDesc').textContent = E.OBSTACLES.find(o => o.id === variant.obstacles).desc;
  $('#amountPicker').hidden = variant.obstacles === 'none';
  buildOptions('#amountPicker', 'seg-btn', E.AMOUNTS, variant.amount, amount => setRules({ amount }));
  const cap = E.maxGoal(variant);
  const auto = E.goalFor(Object.assign({}, variant, { goal: 'auto' }));
  buildOptions('#goalPicker', 'strike-opt',
    [{ id: 'auto', label: `Auto (${auto})` }].concat(
      E.GOALS.map(g => ({ id: g, label: String(g), disabled: g > cap }))),
    variant.goal === 'auto' ? 'auto' : goal, g => setRules({ goal: g }));
  buildOptions('#undoPicker', 'seg-btn',
    [{ id: 1, label: '1 move' }, { id: 5, label: '5 moves' }, { id: 0, label: 'Unlimited' }],
    cfg2048.undoDepth, setUndoDepth);
  $('#togWild').checked   = variant.wild;
  $('#togPowers').checked = variant.powers;
}

// ── Canvas FX layer ──────────────────────────────────────
const fxCanvas = $('#fx');
const fxCtx    = fxCanvas.getContext('2d');
let   fxParticles = [];
let   fxRaf       = null;

function resizeFxCanvas() {
  const wrap = $('.board-wrap');
  const r    = wrap.getBoundingClientRect();
  fxCanvas.width  = r.width;
  fxCanvas.height = r.height;
}

function fxLoop() {
  // 1. Update all and cull dead ones FIRST
  fxParticles = fxParticles.filter(p => { p.update(); return p.alive(); });

  // 2. Clear the canvas
  fxCtx.clearRect(0,0,fxCanvas.width,fxCanvas.height);

  // 3. Draw only the survivors
  for (const p of fxParticles) p.draw(fxCtx);

  // 4. Continue, or stop with a guaranteed-clean canvas
  if (fxParticles.length > 0) {
    fxRaf = requestAnimationFrame(fxLoop);
  } else {
    fxCtx.clearRect(0,0,fxCanvas.width,fxCanvas.height);
    fxRaf = null;
  }
}

function fxStart() {
  if (!fxRaf) fxRaf = requestAnimationFrame(fxLoop);
}

function fxKill() {
  fxParticles = [];
  if (fxRaf) { cancelAnimationFrame(fxRaf); fxRaf = null; }
  fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
}

// Returns canvas coords of tile centre
function tileCentre(r, c) {
  const sz = cellSize();
  const x  = PAD + c*(sz+GAP) + sz/2;
  const y  = PAD + r*(sz+GAP) + sz/2;
  return {x, y};
}

// ── Particle classes ────────────────────────────────────

class Particle {
  constructor(x,y,vx,vy,life,color,size) {
    this.x=x; this.y=y; this.vx=vx; this.vy=vy;
    this.life=life; this.maxLife=life;
    this.color=color; this.size=size;
  }
  update() { this.x+=this.vx; this.y+=this.vy; this.life--; }
  alive()  { return this.life>0; }
  alpha()  { return this.life/this.maxLife; }
}

class DotParticle extends Particle {
  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = this.alpha();
    ctx.fillStyle   = this.color;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size, 0, Math.PI*2);
    ctx.fill();
    ctx.restore();
  }
}

class SquareParticle extends Particle {
  constructor(x,y,vx,vy,life,color,size,rot,rotV) {
    super(x,y,vx,vy,life,color,size);
    this.rot=rot; this.rotV=rotV;
  }
  update() { super.update(); this.vy+=0.12; this.rot+=this.rotV; }
  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = this.alpha();
    ctx.fillStyle   = this.color;
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rot);
    ctx.fillRect(-this.size/2,-this.size/2, this.size, this.size);
    ctx.restore();
  }
}

class EmberParticle extends Particle {
  constructor(x,y,vx,vy,life,color) {
    super(x,y,vx,vy,life,color,2);
    this.flicker = Math.random()*Math.PI*2;
  }
  update() {
    super.update();
    this.vy -= 0.25 + Math.random()*0.1; // rise
    this.vx += (Math.random()-0.5)*0.3;
    this.flicker += 0.3;
    this.size = 1.5 + Math.sin(this.flicker)*1.2;
  }
  draw(ctx) {
    const a = this.alpha();
    ctx.save();
    ctx.globalAlpha = a;
    const grad = ctx.createRadialGradient(this.x,this.y,0,this.x,this.y,this.size*2);
    grad.addColorStop(0, '#fff');
    grad.addColorStop(0.3, this.color);
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size*2, 0, Math.PI*2);
    ctx.fill();
    ctx.restore();
  }
}

class Fireball extends Particle {
  constructor(x,y,radius) {
    super(x,y,0,0,35,null,radius);
    this.maxRadius = radius;
  }
  update() { this.life--; }
  draw(ctx) {
    const t = 1 - this.life/this.maxLife;
    const r = this.maxRadius * (0.2 + t*0.8);
    const a = this.alpha();
    ctx.save();
    ctx.globalAlpha = a * 0.9;
    const grad = ctx.createRadialGradient(this.x,this.y,0,this.x,this.y,r);
    grad.addColorStop(0,   '#fff');
    grad.addColorStop(0.15,'#ffe060');
    grad.addColorStop(0.4, '#ff6600');
    grad.addColorStop(0.7, '#cc1100');
    grad.addColorStop(1,   'transparent');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(this.x,this.y, r, 0, Math.PI*2);
    ctx.fill();
    ctx.restore();
  }
}

class ShockWave extends Particle {
  constructor(x,y,maxR) {
    super(x,y,0,0,25,null,0);
    this.maxR=maxR;
  }
  update() { this.life--; }
  draw(ctx) {
    const t = 1-this.life/this.maxLife;
    const r = this.maxR * t;
    const a = this.alpha() * 0.8;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = '#ff9900';
    ctx.lineWidth   = 4*(1-t)+1;
    ctx.beginPath();
    ctx.arc(this.x,this.y,r,0,Math.PI*2);
    ctx.stroke();
    ctx.restore();
  }
}

class SmokeParticle extends Particle {
  constructor(x,y,vx,vy,life) {
    super(x,y,vx,vy,life,'#555',8+Math.random()*12);
  }
  update() { super.update(); this.vy-=0.08; this.size+=0.3; this.vx+=(Math.random()-0.5)*0.15; }
  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = this.alpha()*0.25;
    ctx.fillStyle   = this.color;
    ctx.beginPath();
    ctx.arc(this.x,this.y,this.size,0,Math.PI*2);
    ctx.fill();
    ctx.restore();
  }
}

class NeonRing extends Particle {
  constructor(x,y,maxR,color) {
    super(x,y,0,0,22,color,0);
    this.maxR=maxR;
  }
  update() { this.life--; }
  draw(ctx) {
    const t = 1-this.life/this.maxLife;
    const r = this.maxR * t;
    const a = this.alpha();
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = this.color;
    ctx.lineWidth   = 3*(1-t)+0.5;
    ctx.shadowBlur  = 12;
    ctx.shadowColor = this.color;
    ctx.beginPath();
    ctx.arc(this.x,this.y,r,0,Math.PI*2);
    ctx.stroke();
    ctx.restore();
  }
}

class StarParticle extends Particle {
  constructor(x,y,vx,vy,life,color,size,points) {
    super(x,y,vx,vy,life,color,size);
    this.points=points||5;
    this.rot=Math.random()*Math.PI;
    this.rotV=(Math.random()-0.5)*0.15;
  }
  update() { super.update(); this.vy-=0.05; this.rot+=this.rotV; }
  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = this.alpha();
    ctx.fillStyle   = this.color;
    ctx.translate(this.x,this.y);
    ctx.rotate(this.rot);
    ctx.beginPath();
    const s=this.size, p=this.points;
    for(let i=0;i<p*2;i++){
      const r2 = i%2===0?s:s*0.4;
      const a  = (i/p/2)*Math.PI*2-Math.PI/2;
      i===0?ctx.moveTo(Math.cos(a)*r2,Math.sin(a)*r2):ctx.lineTo(Math.cos(a)*r2,Math.sin(a)*r2);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

class ShardParticle extends Particle {
  constructor(x,y,vx,vy,life,color,size) {
    super(x,y,vx,vy,life,color,size);
    this.rot=Math.random()*Math.PI*2;
    this.rotV=(Math.random()-0.5)*0.25;
    this.pts=[];
    const n=3+Math.floor(Math.random()*3);
    for(let i=0;i<n;i++) {
      const a=Math.random()*Math.PI*2;
      const r=size*(0.5+Math.random()*0.8);
      this.pts.push([Math.cos(a)*r, Math.sin(a)*r]);
    }
  }
  update() { super.update(); this.vy+=0.18; this.rot+=this.rotV; }
  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = this.alpha();
    ctx.fillStyle   = this.color;
    ctx.translate(this.x,this.y); ctx.rotate(this.rot);
    ctx.beginPath();
    this.pts.forEach(([px,py],i)=>i?ctx.lineTo(px,py):ctx.moveTo(px,py));
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

// ── Effect launchers ─────────────────────────────────────

function rand(a,b){ return a+Math.random()*(b-a); }
function randColor(arr){ return arr[Math.floor(Math.random()*arr.length)]; }

function spawnFx(animId, r, c, val) {
  resizeFxCanvas();
  const {x,y} = tileCentre(r,c);
  const sz     = cellSize();
  const col    = (TILE_COLORS[val]||TILE_COLORS[2048])[0];

  switch(animId) {
    case 'neon':    fxNeon(x,y,sz,col);    break;
    case 'confetti':fxConfetti(x,y);       break;
    case 'galaxy':  fxGalaxy(x,y,col);     break;
    case 'glitch':  /* tile CSS handles it */ break;
    case 'shatter': fxShatter(x,y,sz,col); break;
    case 'inferno': fxInferno(x,y,sz);     break;
    default: break; // clean — no particles
  }
  fxStart();
}

function fxNeon(x,y,sz,col) {
  const colors = [col,'#c084fc','#7c6af7','#fff'];
  for(let i=0;i<3;i++)
    fxParticles.push(new NeonRing(x,y, sz*(0.6+i*0.5), randColor(colors)));
  for(let i=0;i<14;i++) {
    const a=Math.random()*Math.PI*2, sp=rand(1,4);
    fxParticles.push(new DotParticle(x,y, Math.cos(a)*sp,Math.sin(a)*sp, rand(14,22), randColor(colors), rand(2,5)));
  }
}

function fxConfetti(x,y) {
  const colors=['#f43f5e','#f97316','#eab308','#22c55e','#3b82f6','#a855f7','#ec4899','#fff'];
  for(let i=0;i<40;i++) {
    const a=Math.random()*Math.PI*2, sp=rand(2,7);
    fxParticles.push(new SquareParticle(
      x,y, Math.cos(a)*sp,Math.sin(a)*sp-2,
      rand(22,32), randColor(colors), rand(4,9),
      Math.random()*Math.PI*2, (Math.random()-0.5)*0.25
    ));
  }
}

function fxGalaxy(x,y,col) {
  const colors = [col,'#c084fc','#7c6af7','#e8c0ff','#fff','#d4aaff'];
  for(let i=0;i<30;i++) {
    const a=Math.random()*Math.PI*2, sp=rand(1,5);
    fxParticles.push(new StarParticle(
      x,y, Math.cos(a)*sp,Math.sin(a)*sp-1,
      rand(20,32), randColor(colors), rand(3,8), rand(4,6)
    ));
  }
  for(let i=0;i<20;i++) {
    const a=Math.random()*Math.PI*2, sp=rand(0.5,3);
    fxParticles.push(new DotParticle(x,y, Math.cos(a)*sp,Math.sin(a)*sp, rand(18,28), randColor(colors), rand(1,3)));
  }
}

function fxShatter(x,y,sz,col) {
  const lighter = col+'cc';
  for(let i=0;i<20;i++) {
    const a=Math.random()*Math.PI*2, sp=rand(2,8);
    fxParticles.push(new ShardParticle(
      x,y, Math.cos(a)*sp,Math.sin(a)*sp-1,
      rand(18,28), i%3===0?'#fff':lighter, rand(sz*0.06,sz*0.18)
    ));
  }
  fxParticles.push(new NeonRing(x,y,sz*0.8,'#fff'));
}

function fxInferno(x,y,sz) {
  fxParticles.push(new Fireball(x,y, sz*2.2));
  fxParticles.push(new Fireball(x,y, sz*1.5));
  fxParticles.push(new ShockWave(x,y, sz*3.5));
  fxParticles.push(new ShockWave(x,y, sz*2.5));
  const emberColors=['#ff4400','#ff7700','#ffaa00','#ffee00','#fff'];
  for(let i=0;i<80;i++) {
    const a=Math.random()*Math.PI*2, sp=rand(1,9);
    fxParticles.push(new EmberParticle(
      x+rand(-sz*0.3,sz*0.3), y+rand(-sz*0.3,sz*0.3),
      Math.cos(a)*sp, Math.sin(a)*sp-rand(1,4),
      rand(20,32), randColor(emberColors)
    ));
  }
  for(let i=0;i<12;i++) {
    fxParticles.push(new SmokeParticle(
      x+rand(-sz*0.5,sz*0.5), y+rand(-sz*0.3,sz*0.3),
      rand(-0.5,0.5), rand(-2,-0.5), rand(25,32)
    ));
  }
  for(let i=0;i<25;i++) {
    const a=Math.random()*Math.PI*2, sp=rand(4,14);
    fxParticles.push(new DotParticle(
      x,y, Math.cos(a)*sp,Math.sin(a)*sp-2,
      rand(12,22), randColor(emberColors), rand(1,3)
    ));
  }
}

// ═══════════════════════════════════════════════════════════
//  GAME STATE
// ═══════════════════════════════════════════════════════════
let grid, blocks, score, best;
let undoStack = [];            // newest last; see snapshot()
let charges = null;            // power-ups, null when the mode has none
let moveCount = 0;
let variant = E.normalize(cfg2048), goal = E.goalFor(variant);
let round = 0;                 // bumped per board, so a stale animation can't land on a new one
let armed = null;              // {kind, first} while choosing a power-up target
let gameWon, gameOver, busy;
let wonAcked = new Set();
let uid = 0;
let elMap = {};

function cellSize() {
  const w = $('#tc').getBoundingClientRect().width;
  return (w - GAP*(N-1)) / N;
}
function cellXY(r,c) { const sz=cellSize(); return {x:c*(sz+GAP), y:r*(sz+GAP)}; }

function spawnTile(g, b) { return E.spawnTile(g, b, ++uid, variant); }

// ═══════════════════════════════════════════════════════════
//  DOM
// ═══════════════════════════════════════════════════════════
function buildBg(){
  const bg=$('#bgGrid'); bg.innerHTML='';
  for(let i=0;i<N*N;i++){const d=document.createElement('div');d.className='bg-cell';bg.appendChild(d);}
}

function makeTileEl(id,val,r,c,wild){
  const sz=cellSize(), {x,y}=cellXY(r,c);
  const {text,cls,glow}=wild ? {text:'★',cls:'tile-mode-greek tile-wild'} : tileLabel(val);

  // Font size: depends on mode and text length
  let fs;
  if (wild || cls==='tile-mode-greek' || cls==='tile-mode-occult' || cls==='tile-mode-emoji') {
    fs = '1.6rem';
  } else {
    const len = text.length;
    fs = len<=2?'2rem': len<=4?'1.6rem': len<=6?'1.1rem':'0.78rem';
  }
  // Sizes above are tuned for 4×4; bigger boards scale down with the cell.
  if (N!==4) {
    const scale = Math.min(1, sz / ((sz*N + GAP*(N-1) - 27) / 4));
    fs = `calc(${fs} * ${scale.toFixed(3)})`;
  }

  const vClass = wild ? '' : TILE_COLORS[val] ? `tile-v${val}` : 'tile-vmax';
  const el=document.createElement('div');
  el.className='tile ' + vClass + (cls?' '+cls:'') + (glow?' tile-occult-glow':'');
  el.dataset.tid=id; el.textContent=text;
  el.style.cssText=`width:${sz}px;height:${sz}px;font-size:${fs}${N===4?'':' !important'};--tx:translate(${x}px,${y}px);transform:translate(${x}px,${y}px);`;
  return el;
}

const BLOCK_ART = {
  stone: '<path fill="currentColor" d="M20 72 14 48l16-24 26-8 24 14 8 26-14 22-30 6z"/>' +
         '<path fill="none" stroke="var(--surface)" stroke-width="4" stroke-linejoin="round" d="m30 24 14 20-12 30m12-30 32-10M44 44l24 22"/>',
  crate: '<g class="plank" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round">' +
         '<path d="M16 16h68v68H16zM16 16l68 68M84 16 16 84"/></g>' +
         '<path class="crack" fill="none" stroke="var(--text)" stroke-width="6" stroke-linejoin="round" d="m54 6-14 26 22 14-20 18 12 30M62 46l26 8M42 64 14 56"/>',
};
function makeBlockEl(b,r,c){
  const sz=cellSize(), {x,y}=cellXY(r,c);
  const el=document.createElement('div');
  el.className=`block block-${b.t}` + (b.t==='crate'&&b.hp<E.CRATE_HP?' cracked':'');
  el.dataset.cell=`${r},${c}`;
  el.innerHTML=`<svg viewBox="0 0 100 100" aria-hidden="true">${BLOCK_ART[b.t]}</svg>`;
  el.style.cssText=`width:${sz}px;height:${sz}px;--tx:translate(${x}px,${y}px);transform:translate(${x}px,${y}px);`;
  return el;
}

// spawns: [[r,c],…] of tiles that pop in; rock: [r,c] of a crate that just fell
function renderInstant(spawns=[],rock=null){
  const tc=$('#tc'); tc.innerHTML=''; elMap={};
  for(let r=0;r<N;r++) for(let c=0;c<N;c++){
    if(blocks[r][c]){
      const el=makeBlockEl(blocks[r][c],r,c);
      if(rock&&rock[0]===r&&rock[1]===c) el.classList.add('block-new');
      tc.appendChild(el);
      continue;
    }
    const cell=grid[r][c]; if(!cell) continue;
    const el=makeTileEl(cell.id,cell.val,r,c,cell.wild);
    if(spawns.some(s=>s[0]===r&&s[1]===c)){
      el.classList.add('tile-new');
    }
    tc.appendChild(el); elMap[cell.id]=el;
  }
  markTargets();
}

function showHits(hits){
  for(const h of hits){
    if(!h.broken){
      const el=$(`#tc .block[data-cell="${h.r},${h.c}"]`);
      if(el) el.classList.add('block-hit');
      continue;
    }
    const ghost=makeBlockEl({t:'crate',hp:1},h.r,h.c);
    ghost.classList.add('block-broken');
    ghost.addEventListener('animationend',()=>ghost.remove());
    $('#tc').appendChild(ghost);
  }
}

function animateMove(moves,next,onDone){
  const thisRound = round;
  fxKill(); // clear any lingering particles from previous move
  const anim   = ANIMS.find(a=>a.id===currentAnim);
  const easing = 'cubic-bezier(0.25,0,0.25,1)';

  const mergeDests=[];
  for(const m of moves){
    if(!m.absorbed && m.mergedVal){
      mergeDests.push({r:m.toR,c:m.toC,val:m.mergedVal});
    }
  }

  const animations=moves.map(m=>{
    const el=elMap[m.id]; if(!el) return null;
    const from=cellXY(m.fromR,m.fromC);
    const to  =cellXY(m.toR,  m.toC);
    el.style.zIndex=m.absorbed?'1':'2';
    // fill:'none' — we handle final position ourselves in renderInstant
    return el.animate(
      [{transform:`translate(${from.x}px,${from.y}px)`},{transform:`translate(${to.x}px,${to.y}px)`}],
      {duration:SLIDE, easing, fill:'none'}
    );
  }).filter(Boolean);

  Promise.all(animations.map(a=>a.finished)).then(()=>{
    if(thisRound!==round) return;   // a new board replaced this one mid-slide
    grid=next.grid; blocks=next.blocks;
    renderInstant(next.spawns,next.rock);
    showHits(next.hits);

    // Add merge class and auto-remove it when the animation ends
    for(const {r,c,val} of mergeDests){
      for(const [id,el] of Object.entries(elMap)){
        const tid=parseInt(el.dataset.tid);
        if(grid[r][c]?.id===tid){
          el.classList.add(anim.tileClass);
          spawnFx(currentAnim,r,c,val);
          break;
        }
      }
    }

    busy=false; onDone();
  });
}

// ═══════════════════════════════════════════════════════════
//  GAME LOGIC
// ═══════════════════════════════════════════════════════════
// Classic keeps its original keys (2048-history, 2048best) so existing games and
// scores carry over. Other modes are stored per variant in one object each.
const isClassic = () => E.variantKey(variant) === E.CLASSIC_KEY;

function loadBest() {
  return isClassic() ? loadJSON('2048best', 0)
                     : loadJSON('2048-bests', {})[E.variantKey(variant)] || 0;
}
function saveBest() {
  if (isClassic()) { saveJSON('2048best', best); return; }
  const all = loadJSON('2048-bests', {});
  all[E.variantKey(variant)] = best;
  saveJSON('2048-bests', all);
}

function saveHistory() {
  const state = {
    ts: Date.now(),
    grid: grid,
    blocks: blocks,
    charges: charges,
    moveCount: moveCount,
    score: score,
    best: best,
    gameWon: gameWon,
    gameOver: gameOver,
    wonAcked: [...wonAcked],
  };
  if (isClassic()) { pushHistory('2048-history', state); return; }
  const all = loadJSON('2048-saves', {});
  all[E.variantKey(variant)] = state;
  saveJSON('2048-saves', all);
}
function loadSaved() {
  const s = isClassic() ? loadJSON('2048-history', []).slice(-1)[0]
                        : loadJSON('2048-saves', {})[E.variantKey(variant)];
  return s && s.grid && s.grid.length === N ? s : null;
}

// Point N, GAP and the board styles at the variant in cfg2048.
function applyVariant() {
  variant = E.normalize(cfg2048);
  goal    = E.goalFor(variant);
  N       = variant.size;
  GAP     = E.SIZES[N].gap;
  const wrap = $('.board-wrap');
  wrap.style.setProperty('--n', N);
  wrap.style.setProperty('--gap', GAP + 'px');
  // 4×4 keeps following the theme's --radius
  if (N === 4) wrap.style.removeProperty('--cell-radius');
  else wrap.style.setProperty('--cell-radius', E.SIZES[N].radius + 'px');
  const preset = E.presetOf(variant);
  $('#modeBtn').textContent = (preset ? `${preset.icon} ${preset.label}` : `🎛️ Custom ${N}×${N}`) + ' ▾';
  $('#footGoal').textContent = goal;
  buildBg();
}

// Change rules from the settings sheet. A different variant swaps to that
// variant's own board, so the game you were playing is still there afterwards.
function setRules(patch) {
  const before = E.variantKey(variant);
  Object.assign(cfg2048, patch);
  saveCfg();
  applyVariant();
  if (E.variantKey(variant) !== before) {
    if (!restore2048()) startBoard();
  }
  syncSettingsUI();
}

function setUndoDepth(depth) {
  cfg2048.undoDepth = depth;
  saveCfg();
  trimUndo();
  syncSettingsUI();
}

function resetBoardState(){
  round++; elMap={}; undoStack=[]; armed=null; busy=false;
  fxKill();
}

function startBoard(){
  resetBoardState();
  uid=0;score=0;moveCount=0;
  grid=E.mkGrid(N); blocks=E.makeBlocks(variant); charges=E.newCharges(variant);
  gameWon=gameOver=false; wonAcked=new Set();
  best=loadBest();
  spawnTile(grid,blocks);spawnTile(grid,blocks);
  updateUI();hideOverlay();renderInstant();
}

function newGame(){
  startBoard();
  saveHistory();
}

function restore2048(){
  const s=loadSaved();
  if(!s) return false;
  resetBoardState();
  grid=s.grid; score=s.score; best=Math.max(s.best||0,loadBest());
  blocks=s.blocks||E.mkGrid(N); moveCount=s.moveCount||0;
  charges=variant.powers?(s.charges||E.newCharges(variant)):null;
  gameWon=s.gameWon; gameOver=s.gameOver;
  wonAcked=new Set(s.wonAcked||[]);
  uid=0;
  for(let r=0;r<N;r++) for(let c=0;c<N;c++) if(grid[r][c]?.id>uid) uid=grid[r][c].id;
  updateUI(); renderInstant();
  hideOverlay();
  if(gameOver){
    showOverlay(false);            // loss: re-show the Game Over banner
  }else{
    gameWon=false;
    checkWin();                    // re-shows the win banner iff a milestone
  }                                //   is reached and not yet acknowledged
  return true;
}

function snapshot(){
  return {grid:E.clone(grid),blocks:E.clone(blocks),score,moveCount,charges:charges&&{...charges}};
}
function trimUndo(){
  const limit=cfg2048.undoDepth||500;     // 0 = unlimited (capped to bound memory)
  if(undoStack.length>limit) undoStack.splice(0,undoStack.length-limit);
}
function pushUndo(){ undoStack.push(snapshot()); trimUndo(); }

function doMove(dir){
  if(busy||gameOver) return;
  if(armed) disarm();
  const next=E.move(grid,blocks,dir); if(!next) return;
  busy=true;
  pushUndo();
  score+=next.gained; moveCount++;
  if(score>best){best=score;saveBest();}
  next.spawns=[];
  for(let i=0;i<E.SIZES[N].spawn;i++){
    const at=spawnTile(next.grid,next.blocks);
    if(at) next.spawns.push(at);
  }
  const every=E.rockEvery(variant);
  next.rock=every&&moveCount%every===0?E.dropRock(next.grid,next.blocks):null;
  if(charges) charges=E.earn(charges,E.topValue(next.grid)).charges;
  updateUI();
  animateMove(next.moves,next,settle);
}

// Runs once the board is at rest after a move or a power-up.
function settle(){
  if(!gameWon) checkWin();
  if(isStuck()) showOverlay(false);
  updateUI();
  saveHistory();
}

const powersLeft = () => !!charges && ['smash','swap'].some(canUse);
const isStuck    = () => !E.hasMoves(grid,blocks) && !powersLeft();

function undo(){
  if(!undoStack.length||busy) return;
  const s=undoStack.pop();
  ({grid,blocks,score,moveCount,charges}=s);
  armed=null;
  gameOver=gameWon=false;hideOverlay();
  updateUI();renderInstant();
  saveHistory();
}

// The goal, then one more milestone at double it.
function checkWin(){
  const topVal=E.topValue(grid);
  for(const ms of [goal,goal*2]){
    if(topVal>=ms&&!wonAcked.has(ms)){gameWon=true;showOverlay(true,ms);return;}
  }
}

// ── Power-ups ────────────────────────────────────────────
// Whether a charge is held and there is something to use it on.
function canUse(kind){
  if(!charges||!charges[kind]) return false;
  let targets=0;
  for(let r=0;r<N;r++) for(let c=0;c<N;c++) if(E.canTarget(kind,grid,blocks,r,c)) targets++;
  return targets>=(kind==='swap'?2:1);
}
function toggleArm(kind){
  if(busy||gameOver) return;
  const same=armed&&armed.kind===kind;
  armed=same||!canUse(kind)?null:{kind,first:null};
  markTargets(); updatePlayBar();
}
function disarm(){ armed=null; markTargets(); updatePlayBar(); }

function markTargets(){
  $('.board-wrap').classList.toggle('targeting',!!armed);
  const mark=(el,r,c)=>{
    if(!el) return;
    el.classList.toggle('no-target',!!armed&&!E.canTarget(armed.kind,grid,blocks,r,c));
    el.classList.toggle('picked',!!(armed&&armed.first&&armed.first[0]===r&&armed.first[1]===c));
  };
  for(let r=0;r<N;r++) for(let c=0;c<N;c++){
    if(grid[r][c]) mark(elMap[grid[r][c].id],r,c);
    else if(blocks[r][c]) mark($(`#tc .block[data-cell="${r},${c}"]`),r,c);
  }
}

function targetCell(r,c){
  if(!armed||busy||!E.canTarget(armed.kind,grid,blocks,r,c)) return;
  const {kind,first}=armed;
  if(kind==='swap'&&!first){ armed.first=[r,c]; markTargets(); updatePlayBar(); return; }
  const next=kind==='smash'?E.smash(grid,blocks,r,c):E.swap(grid,first,[r,c]);
  if(!next){ armed.first=null; markTargets(); updatePlayBar(); return; }   // tapped the same tile again
  pushUndo();
  const val=grid[r][c]?grid[r][c].val:2;
  charges={...charges,[kind]:charges[kind]-1};
  grid=next.grid; if(next.blocks) blocks=next.blocks;
  armed=null;
  renderInstant(kind==='swap'?[first,[r,c]]:[]);
  if(kind==='smash'){ fxKill(); spawnFx('shatter',r,c,val); }
  settle();
}

// ═══════════════════════════════════════════════════════════
//  UI
// ═══════════════════════════════════════════════════════════
function updateUI(){
  $('#score').textContent=score.toLocaleString();
  $('#best').textContent =best.toLocaleString();
  $('#undoBtn').disabled=!undoStack.length;
  updatePlayBar();
}
function updatePlayBar(){
  const every=E.rockEvery(variant);
  $('#playBar').hidden=!every&&!charges;
  $('#powerBtns').hidden=!charges;
  for(const kind of ['smash','swap']){
    $(`#${kind}Count`).textContent=charges?charges[kind]:0;
    $(`#${kind}Btn`).disabled=gameOver||!canUse(kind);
    $(`#${kind}Btn`).classList.toggle('armed',!!armed&&armed.kind===kind);
  }
  let hint='';
  if(armed) hint=armed.kind==='smash'?'Tap a tile or obstacle to smash it'
                :armed.first?'Now tap the tile to swap it with':'Tap the first tile to swap';
  else if(!busy&&!gameOver&&charges&&!E.hasMoves(grid,blocks)) hint='No moves left. Use a power-up!';
  else if(every){
    const left=every-moveCount%every;
    hint=`☄️ Next crate in ${left} move${left===1?'':'s'}`;
  }
  if($('#playHint').textContent!==hint) $('#playHint').textContent=hint;
}
function showOverlay(won,milestone){
  $('#bannerTitle').textContent=won?(milestone>goal?`You got ${milestone}! 🔥`:'You win! 🎉'):'Game Over';
  $('#bannerSub').textContent  =won?`Score: ${score.toLocaleString()}`:'No moves left';
  $('#keepGoingBtn').style.display=won?'block':'none';
  $('#keepGoingBtn').dataset.milestone=milestone||'';
  $('#banner').classList.add('show');
  gameOver=!won;
}
function keepGoing(){
  const ms=parseInt($('#keepGoingBtn').dataset.milestone);
  if(ms) wonAcked.add(ms);
  gameWon=false; hideOverlay();
}
function hideOverlay(){$('#banner').classList.remove('show');}

// ═══════════════════════════════════════════════════════════
//  INPUT
// ═══════════════════════════════════════════════════════════
const KEYMAP={ArrowUp:0,w:0,W:0,ArrowRight:1,d:1,D:1,ArrowDown:2,s:2,S:2,ArrowLeft:3,a:3,A:3};
document.addEventListener('keydown',e=>{
  if(shouldIgnoreGameKeys(e)) return;
  if(e.key==='Escape'&&armed){disarm();return;}
  if(KEYMAP[e.key]!==undefined){e.preventDefault();doMove(KEYMAP[e.key]);}
});

let tx=0,ty=0,tActive=false;
// Swipes drive the board, so touchmove is preventDefault-ed to stop the page
// rubber-banding. Touches that begin inside the settings sheet must scroll it
// normally, so those gestures are neither hijacked as moves nor blocked.
const inSettings = e => e.target.closest('#settingsPanel');
document.body.addEventListener('touchstart',e=>{
  if(inSettings(e)){tActive=false;return;}
  tx=e.touches[0].clientX;ty=e.touches[0].clientY;tActive=true;
},{passive:false});
document.body.addEventListener('touchmove', e=>{ if(!inSettings(e)) e.preventDefault(); },{passive:false});
document.body.addEventListener('touchend',  e=>{
  if(!tActive) return; tActive=false;
  const dx=e.changedTouches[0].clientX-tx, dy=e.changedTouches[0].clientY-ty;
  if(Math.abs(dx)<15&&Math.abs(dy)<15) return;
  if(Math.abs(dx)>Math.abs(dy)) doMove(dx>0?1:3);
  else                           doMove(dy>0?2:0);
},{passive:false});

$('#modeBtn').addEventListener('click',()=>{ $('#settingsPanel').scrollTop=0; openSettings(); });
$('#smashBtn').addEventListener('click',()=>toggleArm('smash'));
$('#swapBtn').addEventListener('click',()=>toggleArm('swap'));
$('#togWild').addEventListener('change',e=>setRules({wild:e.target.checked}));
$('#togPowers').addEventListener('change',e=>setRules({powers:e.target.checked}));
$('.board-wrap').addEventListener('click',e=>{
  if(!armed) return;
  const box=$('#tc').getBoundingClientRect(), pitch=cellSize()+GAP;
  targetCell(Math.floor((e.clientY-box.top)/pitch),Math.floor((e.clientX-box.left)/pitch));
});

window.addEventListener('resize',()=>{resizeFxCanvas();renderInstant();});

// ═══════════════════════════════════════════════════════════
//  BOOT
// ═══════════════════════════════════════════════════════════
applyVariant();
buildAnimPicker();
buildTilePicker();
resizeFxCanvas();
if(!restore2048()) startBoard();
