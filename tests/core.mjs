// Minimal, fast "core" verification for frosthold-threejs.html — runs the REAL module script in Node.
//
//   node tests/core.mjs [path/to/frosthold-threejs.html] [--update-golden]
//
// How it works: the <script type="module"> block is extracted from the single-file HTML, its two `import`
// lines are stripped, and it is executed inside a vm context where THREE / OrbitControls / DOM are inert
// auto-stubs (Proxy). None of the simulation math touches THREE or the DOM (stepWorld writes no DOM; meshes are
// write-only), so every number produced here is the same number the browser produces.
//
// One file, a handful of scenarios, ~9 s on a laptop (no browser, no WebGL, no screenshots). Needs only Node:
//   T1 boot sanity              - world layout, no clutter in footprints, nobody spawns in the hall
//   T2 default economy 300 s    - wood/food actually move, no NaN, caps respected
//   T3 construction ledger      - clearing + delivery + paying for a building balances exactly
//   T4 demolish / pause / staff - refunds balance, no zombie workers, housing + granary caps hold on demolish
//   T5 seeded random bot fuzz   - 3000 s / 60000 ticks, 264 random actions, invariants asserted every tick
//   T6 golden scripted run      - fixed seed + fixed build order over 3 game years, compared with golden.json
// golden.json: written on first run when missing; pass --update-golden ONLY when an intended change moved numbers.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const updateGolden = args.includes('--update-golden');
const htmlPath = path.resolve(args.find(a => !a.startsWith('--')) || path.join(root, 'frosthold-threejs.html'));
// the built html is NOT tracked in git (every branch would otherwise commit its own copy and collide on merge):
// a fresh clone / fresh worktree has to run `node build.mjs` once before the tests can read the file.
if (!fs.existsSync(htmlPath)) {
  console.error(`找不到 ${path.relative(root, htmlPath)} —— 构建产物不入库，请先运行 \`node build.mjs\` 再跑核心回归。`);
  process.exit(2);
}
const html = fs.readFileSync(htmlPath, 'utf8');
const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!scriptMatch) { console.error('module script not found in', htmlPath); process.exit(2); }
const gameSrc = scriptMatch[1].replace(/^\s*import .*$/gm, '');

// ---- inert auto-stub used for THREE, DOM elements, etc. ----------------------------------------------
function makeStub() {
  const target = function () {};
  const proxy = new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      if (p in t) return t[p];
      const v = makeStub();
      t[p] = v;
      return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); },
    construct() { return makeStub(); },
    has() { return true; },
  });
  return proxy;
}

const HOOK = `
globalThis.__sim = {
  get resources(){return resources}, set resources(v){resources=v},
  get buildings(){return buildings}, get villagers(){return villagers}, get grid(){return grid},
  get removedForest(){return removedForest}, get clearedRock(){return clearedRock}, get excavations(){return excavations},
  get deliveries(){return deliveries}, get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v}, set seasonTime(v){seasonTime=v},
  get raid(){return raid}, get raidTimer(){return raidTimer}, set raidTimer(v){raidTimer=v},
  get mode(){return mode}, get builderTarget(){return builderTarget}, set builderTarget(v){builderTarget=v},
  get selected(){return selected},
  placeBuilding, canPlace, footprintCells, setMode, inspect, refreshHUD, save, load, stepWorld, assignIdle,
  spawnVillager, foodCap, popCap, moveAlongPath, SEASON_YIELD, treePositions, removeTreeInstance,
  demolish(){ const el=document.getElementById('demolish'); if(el && el.onclick) el.onclick(); },
  fast(sec, dt){ dt=dt||0.05; const n=Math.round(sec/dt); for(let i=0;i<n;i++) stepWorld(dt); return gameTime },
};`;

function boot() {
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    createElement() { return makeStub(); },
    addEventListener() {},
    body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { reload() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
  if (!sandbox.__sim) throw new Error('module did not expose __sim');
  return sandbox.__sim;
}

// ---- tiny test helper ----------------------------------------------------------------------------------
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const VALID_STATES = new Set(['idle', 'toWork', 'working', 'toBuild', 'building', 'clearingSite', 'toSupply', 'toSite', 'return', 'toRock', 'workingRock']);

// ---- T0 build fidelity: the HTML under test must be the current build of src/*.js --------------------------
{
  const srcDir = path.join(path.dirname(htmlPath), 'src');
  if (fs.existsSync(srcDir)) {
    const norm = s => s.replace(/\r\n/g, '\n').split('\n').filter(l => !/^\s*import\s/.test(l)).map(l => l.trimEnd()).join('\n').trim();
    const parts = fs.readdirSync(srcDir).filter(f => f.endsWith('.js')).sort();
    const fromSrc = parts.map(f => fs.readFileSync(path.join(srcDir, f), 'utf8')).join('');
    check('T0.1 ' + path.basename(htmlPath) + ' matches src/*.js (' + parts.length + ' modules) — run `node build.mjs` after editing src', norm(gameSrc) === norm(fromSrc),
      norm(gameSrc) === norm(fromSrc) ? parts.length + ' modules in sync' : 'html is stale: src/ was edited without rebuilding');
  }
}

// Invariants that must hold at every simulation tick, whatever the player does.
function makeInvariantChecker(sim) {
  const stuck = new Map();        // villager -> {state, since}
  const maxStuck = { idle: 1e9, toWork: 60, working: 1e9, toBuild: 60, building: 1e9, clearingSite: 1e9, toSupply: 60, toSite: 60, return: 60, toRock: 60, workingRock: 1e9 };
  const seen = { deliveriesDown: 0, badState: null, stuck: null, jobOnRemoved: null, badPos: null, outOfRange: null, capBust: 0 };
  let prevDeliv = null;
  function tick(dt) {
    // base clock for "stuck" detection is sim.gameTime
    const now = sim.gameTime;
    for (const k of ['food', 'wood', 'stone', 'firewood']) {
      const v = sim.resources[k];
      if (!Number.isFinite(v) || v < -1e-9) seen.outOfRange = `${k}=${v} @${now.toFixed(2)}`;
    }
    if (sim.resources.food > sim.foodCap() + 1e-6) seen.capBust++;
    if (sim.villagers.length > sim.popCap()) seen.outOfRange = `pop ${sim.villagers.length}>${sim.popCap()}`;
    const d = sim.deliveries;
    if (prevDeliv) for (const k of ['food', 'wood', 'stone', 'firewood']) if ((d[k] || 0) < prevDeliv[k] - 1e-9) seen.deliveriesDown++;
    prevDeliv = { food: d.food || 0, wood: d.wood || 0, stone: d.stone || 0, firewood: d.firewood || 0 };
    for (const b of sim.buildings) {
      if (!(b.progress >= 0 && b.progress <= 1)) seen.outOfRange = `progress ${b.progress}`;
      if (b.removed) seen.jobOnRemoved = `removed building still in list (${b.type})`;
    }
    for (const v of sim.villagers) {
      if (!VALID_STATES.has(v.state)) seen.badState = v.state;
      if (!Number.isFinite(v.x) || !Number.isFinite(v.z) || Math.abs(v.x) > 11.5 || Math.abs(v.z) > 11.5) seen.badPos = [v.x, v.z];
      const st = stuck.get(v);
      if (!st || st.state !== v.state) stuck.set(v, { state: v.state, since: now });
      else if (now - st.since > (maxStuck[v.state] ?? 90)) seen.stuck = `${v.state} for ${(now - st.since).toFixed(1)}s @${now.toFixed(1)}`;
      if (v.job && v.job.removed) seen.jobOnRemoved = `villager keeps removed job ${v.job.type}`;
    }
  }
  return { tick, seen };
}
function clean(seen) { return !seen.deliveriesDown && !seen.badState && !seen.stuck && !seen.jobOnRemoved && !seen.badPos && !seen.outOfRange && !seen.capBust; }

// seeded PRNG for the bot
function xorshift(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// first valid placement spot for `type` (deterministic scan)
function firstSpot(sim, type, rot = 0) {
  for (const t of sim.grid) {
    if (!t.owned || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (sim.canPlace(type, x, z, rot)) return [x, z];
  }
  return null;
}

const t0 = performance.now();
let simCount = 0;
const sim0 = boot(); simCount++;

// ---- T1 boot sanity ------------------------------------------------------------------------------------
{
  const sim = sim0;
  const rocksIn = [];
  for (const t of sim.grid) if (t.build && t.type === 'rock') rocksIn.push(t.build.type);
  const hall = sim.buildings.find(b => b.type === 'hall');
  const inHall = sim.villagers.filter(v => Math.abs(v.x - hall.x) < 1.5 && Math.abs(v.z - hall.z) < 1.5).length;
  check('T1.1 world booted: 22x22 tiles, 3 starter buildings, 5 villagers', sim.grid.length === 484 && sim.buildings.length === 3 && sim.villagers.length === 5, { tiles: sim.grid.length, b: sim.buildings.map(b => b.type), pop: sim.villagers.length });
  check('T1.2 no rock clutter inside starter footprints', rocksIn.length === 0, rocksIn);
  check('T1.3 no villager spawns inside the hall', inHall === 0, inHall);
  check('T1.4 starter resources are finite', ['food', 'wood', 'stone'].every(k => Number.isFinite(sim.resources[k])));
}

// ---- T2 default economy 300 s ---------------------------------------------------------------------------
{
  const sim = boot(); simCount++;
  const w0 = sim.resources.wood, f0 = sim.resources.food;
  sim.fast(300);
  check('T2.1 300 s: lumber yard produces wood', sim.resources.wood > w0 + 50, { wood: `${w0} -> ${Math.round(sim.resources.wood)}` });
  check('T2.2 300 s: farm produces food, never above cap', sim.resources.food > f0 && sim.resources.food <= sim.foodCap() + 1e-6, { food: `${f0.toFixed(1)} -> ${sim.resources.food.toFixed(1)}`, cap: sim.foodCap() });

  // 20 minutes: economy stays finite and non-negative
  sim.fast(900);
  const ok = ['food', 'wood', 'stone'].every(k => Number.isFinite(sim.resources[k]) && sim.resources[k] >= 0);
  check('T2.3 20 min default run stays sustainable and finite', ok && sim.resources.food > 0.0, { food: +sim.resources.food.toFixed(1), wood: sim.resources.wood, removedForest: sim.removedForest.size });
}

// ---- T2.4 / T2.5 seasonal yield on farm harvest ---------------------------------------------------------
// Drive a clean sim in a fixed season (90 s long, keep the search well inside it) until a farm worker
// finishes one 6 s work cycle and carries food home; the carried amount is 6 * SEASON_YIELD[seasonIndex].
function firstFarmHarvest(seasonIdx, maxSec = 80) {
  const sim = boot(); simCount++;
  sim.seasonIndex = seasonIdx;
  sim.seasonTime = 0;
  const steps = Math.round(maxSec / 0.05);
  for (let i = 0; i < steps; i++) {
    sim.stepWorld(0.05);
    for (const v of sim.villagers) {
      if (v.job && v.job.type === 'farm' && v.carry === 'food' && v.carryAmount > 0 && v.state === 'return') {
        return { amount: v.carryAmount, seasonAtHarvest: sim.seasonIndex, t: +sim.gameTime.toFixed(2) };
      }
    }
  }
  return null;
}
{
  const summer = firstFarmHarvest(1);
  check('T2.4 summer farm harvest carries 6 * 1.3 = 7.8 food', !!summer && summer.seasonAtHarvest === 1 && near(summer.amount, 7.8, 0.01),
    summer ? { carryAmount: summer.amount, expected: 7.8, season: summer.seasonAtHarvest, t: summer.t } : 'no farm harvest observed within 80 s');
  const winter = firstFarmHarvest(3);
  check('T2.5 winter farm harvest carries 6 * 0.3 = 1.8 food', !!summer && !!winter && summer.amount !== winter.amount && winter.seasonAtHarvest === 3 && near(winter.amount, 1.8, 0.01),
    winter ? { carryAmount: winter.amount, expected: 1.8, season: winter.seasonAtHarvest, t: winter.t, differsFromSummer: !!summer && summer.amount !== winter.amount } : 'no farm harvest observed within 80 s');
}

// ---- T3 construction ledger ------------------------------------------------------------------------------
{
  const sim = boot(); simCount++;
  // open a ring of territory so a 2x2 house can sit on tiles that still carry forest, and stop the starter
  // lumber yard from producing wood during the measurement so the only wood flows are clearing (+) and cost (-)
  for (const t of sim.grid) if (Math.abs(t.wx) <= 7.5 && Math.abs(t.wz) <= 7.5 && t.type !== 'water') t.owned = true;
  sim.buildings.find(b => b.type === 'lumber').active = false;
  let spot = null;
  for (const t of sim.grid) {
    if (!t.owned || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (!sim.canPlace('house', x, z, 0)) continue;
    const cells = sim.footprintCells('house', x, z, 0);
    if (cells.filter(c => c.type === 'forest').length >= 1 && cells.every(c => c.type !== 'rock')) { spot = [x, z]; break; }
  }
  if (!spot) { console.log('T3 setup: no forest spot found'); }
  const w0 = sim.resources.wood, rf0 = sim.removedForest.size, cr0 = sim.clearedRock.size;
  const okPlace = sim.placeBuilding('house', spot[0], spot[1], 0, false);
  const b = sim.buildings[sim.buildings.length - 1];
  sim.fast(200);
  const treesCleared = sim.removedForest.size - rf0, rocksCleared = sim.clearedRock.size - cr0;
  const expected = w0 + treesCleared * 2 - 25;
  check('T3.1 house placed on forest tiles completes within 200 s', okPlace && b.progress >= 1 && treesCleared >= 3, { spot, progress: b.progress, obstacles: b.obstacles.length, treesCleared });
  check('T3.2 wood ledger balances: start + 2 per cleared tree - 25 cost', rocksCleared === 0 && near(sim.resources.wood, expected, 0.001), { observed: sim.resources.wood, expected, treesCleared, rocksCleared });
  check('T3.3 cleared obstacles are recorded on the building', (b.obstacles || []).length === treesCleared + rocksCleared && b.clearedWood === treesCleared * 2, { clearedWood: b.clearedWood, clearedStone: b.clearedStone });
}

// ---- T4 demolish / pause / staff ------------------------------------------------------------------------
{
  const sim = boot(); simCount++;
  // place a farm somewhere valid and let it get going
  const spot = firstSpot(sim, 'farm');
  sim.resources.wood = 200; sim.resources.stone = 100;
  sim.placeBuilding('farm', spot[0], spot[1], 0, true);
  const farm = sim.buildings[sim.buildings.length - 1];
  sim.fast(90);
  // buy a real second farm so cost math is non-trivial in T3 only; here test demolish refunds + releases
  const woodBefore = sim.resources.wood, delBefore = farm.materialsDelivered || 0, prog = farm.progress;
  sim.inspect(farm); sim.demolish();
  const gone = !sim.buildings.includes(farm) && farm.removed === true;
  const stillHired = sim.villagers.filter(v => v.job === farm).length;
  check('T4.1 demolishing a building removes it and releases every worker', gone && stillHired === 0, { gone, stillHired });
  // refund: delivered wood returned when incomplete, or 35% cost when complete
  const refund = sim.resources.wood - woodBefore;
  const expectRefund = prog >= 1 ? Math.floor(20 * 0.35) : delBefore; // farm costs 20 wood; finished refund = 35%
  check('T4.2 demolish refund matches rule (unfinished: delivered, finished: 35% of cost)', near(refund, expectRefund, 0.001), { refund, expectRefund, prog });
  sim.fast(60);
  check('T4.3 no villager stays stuck in build states after demolish', sim.villagers.every(v => VALID_STATES.has(v.state) && !(v.job && v.job.removed)), sim.villagers.map(v => v.state));

  // pause a productive building with staff -> releases workers
  const sim2 = boot(); simCount++;
  sim2.fast(15);
  const farm2 = sim2.buildings.find(b => b.type === 'farm');
  farm2.active = false;
  sim2.fast(1);
  check('T4.4 deactivating a staffed farm releases its workers immediately', farm2.workers.length === 0 && sim2.villagers.every(v => v.job !== farm2 || v.state === 'idle'), { workers: farm2.workers.length });

  // T4.5 / T4.6 pin the two invariant breaks the fuzz bot found (demolishing an occupied house / a full farm)
  const sim3 = boot(); simCount++;
  const hSpot = firstSpot(sim3, 'house');
  sim3.placeBuilding('house', hSpot[0], hSpot[1], 0, true);
  const house = sim3.buildings[sim3.buildings.length - 1];
  sim3.fast(420); // house finishes and settlers move in up to the new cap (5 + 3)
  const popFull = sim3.villagers.length, capFull = sim3.popCap();
  sim3.inspect(house); sim3.demolish();
  check('T4.5 occupied house cannot be demolished (pop would exceed the housing cap)', popFull === capFull && popFull > 5 && sim3.buildings.includes(house) && house.removed !== true && sim3.popCap() === capFull,
    { pop: popFull, cap: capFull, stillThere: sim3.buildings.includes(house), capAfter: sim3.popCap() });

  const sim4 = boot(); simCount++;
  const f4 = sim4.buildings.find(b => b.type === 'farm');
  sim4.fast(300); // farm fills the granary toward the 270 cap
  const foodBefore = sim4.resources.food, capBefore = sim4.foodCap();
  sim4.inspect(f4); sim4.demolish();
  const capAfter = sim4.foodCap();
  check('T4.6 demolishing a full farm clamps stored food to the smaller granary cap', foodBefore > capAfter && near(sim4.resources.food, capAfter, 0.001),
    { foodBefore: +foodBefore.toFixed(1), capBefore, capAfter, foodAfter: +sim4.resources.food.toFixed(1) });
}

// ---- T5 seeded random bot fuzz ----------------------------------------------------------------------------
{
  const sim = boot(); simCount++;
  const rnd = xorshift(0xC0FFEE);
  const inv = makeInvariantChecker(sim);
  // give the bot room to act, but never inject illegal values (food must stay within the storage cap —
  // otherwise the invariant checker would blame the game for a state only the test created)
  sim.resources.wood = 200; sim.resources.stone = 60; sim.resources.food = sim.foodCap() - 30;
  const types = ['house', 'farm', 'lumber', 'watch', 'farm', 'house'];
  let actions = 0, exceptions = 0, lastExc = '';
  const steps = 60000; // 3000 s of game time at 50 ms
  try {
    for (let i = 0; i < steps; i++) {
      sim.stepWorld(0.05);
      inv.tick(0.05);
      if (i % 100 === 0) { // every 5 s: one random legal-ish action
        const r = rnd();
        try {
          if (r < 0.3) {
            const type = types[Math.floor(rnd() * types.length)];
            for (let tries = 0; tries < 30; tries++) {
              const t = sim.grid[Math.floor(rnd() * sim.grid.length)];
              if (!t || !t.owned || t.type === 'water' || t.build) continue;
              const x = Math.round(t.wx), z = Math.round(t.wz), rot = Math.floor(rnd() * 4);
              if (sim.canPlace(type, x, z, rot)) { sim.placeBuilding(type, x, z, rot, false); actions++; break; }
            }
          } else if (r < 0.42) { // road
            const t = sim.grid[Math.floor(rnd() * sim.grid.length)];
            if (t && t.owned && !t.build && !t.road && sim.resources.wood >= 2) { sim.resources.wood -= 2; t.road = true; actions++; }
          } else if (r < 0.52) { // expand onto a random adjacent neutral tile
            const owned = sim.grid.filter(t => t.owned), src = owned[Math.floor(rnd() * owned.length)];
            const cand = sim.grid.filter(t => !t.owned && t.type !== 'water' && Math.abs(t.x - src.x) + Math.abs(t.z - src.z) === 1);
            if (cand.length && sim.resources.food >= 15) { const t = cand[Math.floor(rnd() * cand.length)]; t.owned = true; sim.resources.food -= 15; actions++; }
          } else if (r < 0.62) { // demolish a random non-hall building
            const cands = sim.buildings.filter(b => b.type !== 'hall');
            if (cands.length) { const b = cands[Math.floor(rnd() * cands.length)]; sim.inspect(b); sim.demolish(); actions++; }
          } else if (r < 0.72) { // change staff limit / pause a productive building
            const cands = sim.buildings.filter(b => b.type === 'farm' || b.type === 'lumber' || b.type === 'watch');
            if (cands.length) { const b = cands[Math.floor(rnd() * cands.length)]; if (rnd() < 0.5) b.active = !(b.active !== false); else b.staffLimit = Math.floor(rnd() * 4); actions++; }
          } else if (r < 0.8) { // builder target 0..5
            sim.builderTarget = Math.floor(rnd() * 6); actions++;
          } else if (r < 0.9) { // quarry a random rock tile
            const rocks = sim.grid.filter(t => t.type === 'rock' && !t.build);
            if (rocks.length) { const t = rocks[Math.floor(rnd() * rocks.length)]; sim.excavations.push({ key: t.z * 22 + t.x, t, progress: 0, workTime: 0, worker: null, stone: 5 }); actions++; }
          }
          // else: do nothing this interval
        } catch (e) { exceptions++; lastExc = String(e && e.stack || e).slice(0, 300); }
      }
    }
  } catch (e) { exceptions++; lastExc = String(e && e.stack || e).slice(0, 300); }
  check('T5.1 bot fuzz: 3000 s / ' + steps + ' ticks, ' + actions + ' random actions, no exceptions', exceptions === 0, lastExc);
  check('T5.2 bot fuzz: every invariant held on every tick', clean(inv.seen), inv.seen);
  check('T5.3 bot fuzz: world still alive at the end (villagers + buildings + finite stock)', sim.villagers.length > 0 && sim.buildings.length >= 1 && ['food', 'wood', 'stone'].every(k => Number.isFinite(sim.resources[k])), { pop: sim.villagers.length, buildings: sim.buildings.length, food: +sim.resources.food.toFixed(1), wood: +sim.resources.wood.toFixed(1) });
}

// ---- T6 golden scripted run (3 game years) ---------------------------------------------------------------
function scriptedRun() {
  const sim = boot();
  const inv = makeInvariantChecker(sim);
  const tryPlace = (type, rot, preferForest) => {
    for (const t of sim.grid) {
      if (!t.owned || t.type === 'water' || t.build) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (!sim.canPlace(type, x, z, rot)) continue;
      if (preferForest) {
        const cells = sim.footprintCells(type, x, z, rot);
        if (cells.filter(c => c.type === 'forest').length < 1) continue;
      }
      if (sim.placeBuilding(type, x, z, rot, false)) return [x, z];
    }
    return null;
  };
  // year 1: house -> watch tower -> farm -> roads
  tryPlace('house', 0, true);
  for (let i = 0; i < 7200; i++) { sim.stepWorld(0.05); inv.tick(0.05); }      // 360 s
  tryPlace('watch', 0, false);
  tryPlace('farm', 1, false);
  for (const t of sim.grid) { if (t.owned && !t.build && !t.road && t.wx > 0.5 && t.wx < 4.6 && Math.abs(t.wz - 2.5) < 2 && sim.resources.wood >= 2) { sim.resources.wood -= 2; t.road = true; } }
  for (let i = 0; i < 7200; i++) { sim.stepWorld(0.05); inv.tick(0.05); }      // 720 s
  tryPlace('house', 0, false);
  tryPlace('lumber', 0, false);
  sim.raidTimer = 0.05;                                                         // force one raid to exercise combat + banner state
  for (let i = 0; i < 7200; i++) { sim.stepWorld(0.05); inv.tick(0.05); }      // 1080 s
  const round = (v, n = 2) => +(+v).toFixed(n);
  return {
    invariantsClean: clean(inv.seen), seen: inv.seen,
    golden: {
      t: round(sim.gameTime, 1), season: sim.seasonIndex,
      food: round(sim.resources.food), wood: round(sim.resources.wood), stone: round(sim.resources.stone),
      pop: sim.villagers.length,
      buildings: sim.buildings.map(b => `${b.type}:${b.progress >= 1 ? 1 : round(b.progress)}`).sort(),
      deliveries: { food: round(sim.deliveries.food), wood: round(sim.deliveries.wood), stone: round(sim.deliveries.stone || 0) },
      removedForest: sim.removedForest.size, clearedRock: sim.clearedRock.size, roads: sim.grid.filter(t => t.road).length,
      owned: sim.grid.filter(t => t.owned).length,
      villagerStates: sim.villagers.map(v => v.state).sort(),
    },
  };
}
{
  const run = scriptedRun();
  check('T6.1 scripted 3-year run keeps every invariant', run.invariantsClean, run.seen);
  const goldenPath = path.join(here, 'golden.json');
  if (updateGolden || !fs.existsSync(goldenPath)) {
    fs.writeFileSync(goldenPath, JSON.stringify(run.golden, null, 1));
    check('T6.2 golden snapshot written (baseline created)', true, run.golden);
  } else {
    const golden = JSON.parse(fs.readFileSync(goldenPath, 'utf8'));
    const diffs = [];
    for (const k of Object.keys(golden)) {
      const a = JSON.stringify(golden[k]), b = JSON.stringify(run.golden[k]);
      if (a !== b) diffs.push(`${k}: golden=${a} now=${b}`);
    }
    check('T6.2 scripted 3-year run matches golden.json (deterministic)', diffs.length === 0, diffs.length ? diffs : run.golden);
  }
}

// ---- T7.1 villager instancing capacity guard (96 rendered slots, overflow simulated not rendered) --------
{
  const sim = boot(); simCount++;
  const n0 = sim.villagers.length;
  for (let i = 0; i < 120; i++) sim.spawnVillager();
  const total = sim.villagers.length;
  const rendered = sim.villagers.filter(v => v.slot >= 0);
  const hidden = sim.villagers.filter(v => v.slot === -1);
  const uniqueSlots = new Set(rendered.map(v => v.slot));
  const countsOk = total === n0 + 120 && rendered.length === 96 && hidden.length === total - 96 && uniqueSlots.size === 96 && rendered.every(v => v.slot < 96);
  let exc = null;
  try { sim.fast(5, 0.05); } catch (e) { exc = String(e && e.stack || e).slice(0, 300); }
  const finitePos = sim.villagers.every(v => Number.isFinite(v.x) && Number.isFinite(v.z));
  check('T7.1 villager instancing capacity: 96 rendered slots, overflow simulated with slot=-1', countsOk && exc === null && finitePos && sim.villagers.length === total,
    { n0, total, rendered: rendered.length, hidden: hidden.length, uniqueSlots: uniqueSlots.size, exc, finitePos });
}

// ---- T8.1 / T8.2 firewood: woodcutter production + winter heating consumption --------------------------
{
  // T8.1: free-build a woodcutter, let one villager work it, and verify one delivery turns 2 wood into 4 firewood.
  const sim = boot(); simCount++;
  sim.resources.wood = 200; // enough for the site's 15 material wood plus 2 wood per craft cycle
  sim.buildings.find(b => b.type === 'lumber').active = false; // keep the wood ledger free of lumber income
  const spot = firstSpot(sim, 'woodcutter');
  const placedOk = !!spot && sim.placeBuilding('woodcutter', spot[0], spot[1], 0, true);
  const wc = sim.buildings[sim.buildings.length - 1];
  sim.fast(200); // clear footprints, haul 15 wood, finish construction
  const built = wc.progress >= 1;
  // stay out of winter so heating never drains the firewood we are measuring
  sim.seasonIndex = 1; sim.seasonTime = 0;
  // measure across two complete delivery-to-delivery cycles: from the 1st delivery to the 3rd (8 firewood = 2 crafts,
  // deducting 2 wood each) so an in-flight deduction at the start of the window cannot skew the ledger
  let firewoodBefore = 0, woodBefore = 0, firewoodAfter = 0, woodAfter = 0, baseDel = -1, prevDel = sim.deliveries.firewood;
  for (let i = 0; i < 4800; i++) {
    sim.stepWorld(0.05);
    const d = sim.deliveries.firewood;
    if (baseDel < 0 && d > prevDel) { baseDel = d; firewoodBefore = sim.resources.firewood; woodBefore = sim.resources.wood; }
    else if (baseDel >= 0 && d >= baseDel + 8) { firewoodAfter = sim.resources.firewood; woodAfter = sim.resources.wood; break; }
    prevDel = d;
  }
  const dFire = firewoodAfter - firewoodBefore, dWood = woodBefore - woodAfter;
  check('T8.1 woodcutter consumes 2 wood per 4 firewood and hauls it to the stockpile', placedOk && built && firewoodAfter > 30 && dFire >= 8 && near(dFire % 4, 0, 1e-6) && near(dWood, dFire / 2, 0.001) && wc.type === 'woodcutter',
    { spot, built, firewoodBefore, firewoodAfter, woodBefore, woodAfter, deliveriesFirewood: sim.deliveries.firewood });
}
{
  // T8.2: winter burns villagers * dt * 0.012 firewood per second; other seasons burn none.
  const sim = boot(); simCount++;
  sim.seasonIndex = 3; sim.seasonTime = 0;
  const fWinter0 = sim.resources.firewood, pop = sim.villagers.length;
  sim.fast(10, 0.05);
  const fWinter1 = sim.resources.firewood;
  const expectedBurn = pop * 10 * 0.012;
  sim.seasonIndex = 1; sim.seasonTime = 0;
  const fSummer0 = sim.resources.firewood;
  sim.fast(10, 0.05);
  const fSummer1 = sim.resources.firewood;
  check('T8.2 winter burns 0.012 firewood per villager per second; summer burns none', fWinter0 - fWinter1 > 0 && near(fWinter0 - fWinter1, expectedBurn, 0.01) && near(fSummer1, fSummer0, 1e-9),
    { pop, winterBefore: fWinter0, winterAfter: +fWinter1.toFixed(3), expectedBurn: +expectedBurn.toFixed(3), summerBefore: fSummer0, summerAfter: fSummer1 });
}

// ---- T8.3 gather hut: forest adjacency requirement + year-round food production ---------------------------
{
  const sim = boot(); simCount++;
  // silence every existing food/wood producer so deliveries.food can only come from the gather hut
  sim.buildings.forEach(b => { if (b.type === 'farm' || b.type === 'lumber' || b.type === 'woodcutter') b.active = false; });
  const forestNear = (x, z) => sim.grid.filter(t => t.type === 'forest' && !t.build && Math.hypot(t.wx - x, t.wz - z) <= 4.5).length;
  let noForestSpot = null, placeSpot = null;
  for (const t of sim.grid) {
    if (!t.owned || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    const cells = sim.footprintCells('gather', x, z, 0);
    if (!cells.length || cells.some(c => !c || !c.owned || c.type === 'water' || c.build)) continue;
    if (Math.max(...cells.map(c => c.y)) - Math.min(...cells.map(c => c.y)) > 0.42) continue;
    const n = forestNear(x, z);
    if (!noForestSpot && n < 3 && sim.canPlace('gather', x, z, 0) === false) noForestSpot = { x, z, forest: n };
    if (!placeSpot && n >= 3 && sim.canPlace('gather', x, z, 0) === true) placeSpot = { x, z, forest: n };
  }
  const placedOk = !!placeSpot && sim.placeBuilding('gather', placeSpot.x, placeSpot.z, 0, true);
  const hut = sim.buildings[sim.buildings.length - 1];
  const foodBefore = sim.deliveries.food;
  sim.fast(140, 0.05);
  const built = placedOk && hut.type === 'gather' && hut.progress >= 1;
  const foodAfter = sim.deliveries.food;
  // winter: production must stay at 3 per 6 s cycle (no SEASON_YIELD multiplier)
  sim.seasonIndex = 3; sim.seasonTime = 0;
  const winterBefore = sim.deliveries.food;
  let winterCarry = -1;
  for (let i = 0; i < 900; i++) {
    sim.stepWorld(0.05);
    for (const v of sim.villagers) {
      if (v.job && v.job.type === 'gather' && v.carry === 'food' && v.carryAmount > 0 && v.state === 'return') { winterCarry = v.carryAmount; break; }
    }
    if (winterCarry > 0 && sim.deliveries.food > winterBefore) break;
  }
  const winterDelivered = sim.deliveries.food - winterBefore;
  // clear every live tree within 4.5 of the hut (same removal path as fellNearestTree: hide instances + removedForest)
  let felled = 0;
  for (let i = 0; i < sim.treePositions.length; i++) {
    const p = sim.treePositions[i];
    if (!sim.removedForest.has(i) && Math.hypot(p.x - hut.x, p.z - hut.z) <= 4.5) {
      sim.removeTreeInstance(i);
      const t = sim.grid[p.cell]; if (t) t.type = 'grass';
      felled++;
    }
  }
  sim.fast(20, 0.05); // walk back + finish any 6 s cycle and hit the no-forest exit
  const noGatherJobs = sim.villagers.every(v => !v.job || v.job.type !== 'gather');
  check('T8.3 gather hut requires nearby forest, rejects open ground, hauls 3 food per cycle even in winter, and stops once forest is cleared',
    !!noForestSpot && placedOk && built && foodAfter > foodBefore && winterDelivered > 0 && winterCarry === 3 && felled > 0 && noGatherJobs,
    { noForestSpot, placeSpot, built, foodBefore, foodAfter, winterCarry, winterDelivered: +winterDelivered.toFixed(2), felled, noGatherJobs });
}

// ---- T9.1 ore -> tool chain: mine rock adjacency / deactivation + blacksmith 2 ore + 1 wood -> 1 tool ----
{
  const sim = boot(); simCount++;
  // 1) mine rejected on owned ground with no rock within 2.0 (initial plaza has no rocks)
  const noRockSpot = (() => {
    for (const t of sim.grid) {
      if (!t.owned || t.type === 'water' || t.build) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (sim.grid.some(c => c.type === 'rock' && Math.hypot(c.wx - x, c.wz - z) <= 2.0)) continue;
      const cells = sim.footprintCells('mine', x, z, 0);
      if (cells.length && cells.every(c => c && c.owned && c.type !== 'water' && !c.build)
        && Math.max(...cells.map(c => c.y)) - Math.min(...cells.map(c => c.y)) <= 0.42) return [x, z];
    }
    return null;
  })();
  const rejectedFar = !!noRockSpot && sim.canPlace('mine', noRockSpot[0], noRockSpot[1], 0) === false;

  // silence other producers so ore can only come from the mine
  sim.buildings.forEach(b => { if (b.type === 'farm' || b.type === 'lumber' || b.type === 'woodcutter' || b.type === 'gather') b.active = false; });
  // claim the map so a valid footprint near a rock exists; keep the rock out of the footprint so it is not cleared
  for (const t of sim.grid) if (t.type !== 'water') t.owned = true;
  let spot = null;
  for (let x = -9; x <= 9 && !spot; x++) for (let z = -9; z <= 9 && !spot; z++) {
    if (!sim.canPlace('mine', x, z, 0)) continue;
    const cells = sim.footprintCells('mine', x, z, 0);
    if (cells.some(c => c.type === 'rock')) continue;
    spot = [x, z];
  }
  const nearOk = !!spot && sim.canPlace('mine', spot[0], spot[1], 0) === true;
  const placedMine = !!spot && sim.placeBuilding('mine', spot[0], spot[1], 0, true);
  const mine = sim.buildings[sim.buildings.length - 1];
  sim.fast(220);
  const mineBuilt = placedMine && mine.type === 'mine' && mine.progress >= 1;
  const ore0 = sim.resources.ore, delOre0 = sim.deliveries.ore;
  sim.fast(120);
  const oreGain = sim.resources.ore - ore0, delOreGain = sim.deliveries.ore - delOre0;
  const mineDelivered = oreGain > 0 && delOreGain > 0 && near(oreGain, delOreGain, 1e-6);

  // clear every rock within 2.0 of the mine -> miner releases and nobody keeps a mine job
  let cleared = 0;
  for (const t of sim.grid) if (t.type === 'rock' && Math.hypot(t.wx - mine.x, t.wz - mine.z) <= 2.0) { t.type = 'grass'; cleared++; }
  sim.fast(60);
  const noMineJobs = sim.villagers.every(v => !v.job || v.job.type !== 'mine');

  // 2) blacksmith: 2 ore + 1 wood -> 1 tool, tools cap 30
  sim.buildings.forEach(b => { b.active = false; });
  const bsSpot = firstSpot(sim, 'blacksmith');
  const placedBs = !!bsSpot && sim.placeBuilding('blacksmith', bsSpot[0], bsSpot[1], 0, true);
  const bs = sim.buildings[sim.buildings.length - 1];
  let builtTicks = 0;
  while (placedBs && bs.progress < 1 && builtTicks < 8000) { sim.stepWorld(0.05); builtTicks++; }
  const bsBuilt = placedBs && bs.type === 'blacksmith' && bs.progress >= 1;
  const base = { ore: 10, wood: 100, tools: 20 };
  if (bsBuilt) {
    sim.resources.ore = base.ore; sim.resources.wood = base.wood; sim.resources.tools = base.tools; sim.resources.toolWear = 0;
  }
  const baseDelTools = sim.deliveries.tools;
  let first = null, second = null;
  for (let i = 0; i < 8000 && bsBuilt; i++) {
    sim.stepWorld(0.05);
    const d = sim.deliveries.tools;
    if (!first && d >= baseDelTools + 1) first = { ore: sim.resources.ore, wood: sim.resources.wood, tools: sim.resources.tools, d };
    else if (first && d >= first.d + 1) { second = { ore: sim.resources.ore, wood: sim.resources.wood, tools: sim.resources.tools, d }; break; }
  }
  const dOre = second ? second.ore - base.ore : null;
  const dWood = second ? second.wood - base.wood : null;
  const dTools = second ? second.tools - base.tools : null;
  // with tools=30 the blacksmith must idle without consuming inputs or producing tools
  let capOk = false, capDetail = null;
  if (second) {
    sim.resources.tools = 30; sim.resources.ore = 10; sim.resources.wood = 100;
    const delBefore = sim.deliveries.tools;
    sim.fast(20);
    capDetail = { tools: sim.resources.tools, ore: sim.resources.ore, wood: sim.resources.wood, delDelta: sim.deliveries.tools - delBefore };
    capOk = capDetail.tools === 30 && capDetail.ore === 10 && capDetail.wood === 100 && capDetail.delDelta === 0;
  }
  check('T9.1 mine requires rock (reject open ground, accept near rock), hauls ore, stops when rock cleared; blacksmith turns 2 ore + 1 wood into 1 tool and caps at 30',
    rejectedFar && nearOk && placedMine && mineBuilt && mineDelivered && cleared > 0 && noMineJobs
    && placedBs && bsBuilt && !!first && !!second && first.ore === 8 && first.wood === 99 && first.tools === 21
    && dOre === -4 && dWood === -2 && dTools === 2 && capOk,
    { noRockSpot, rejectedFar, nearOk, spot, placedMine, mineBuilt, oreGain: +oreGain.toFixed(2), delOreGain: +delOreGain.toFixed(2),
      cleared, noMineJobs, bsSpot, placedBs, bsBuilt, first, second, dOre, dWood, dTools, capDetail });
}

// ---- T9.2 tool multiplier (0.65 without tools) + 1 tool wear per 40 production cycles -------------------
{
  const sim = boot(); simCount++;
  sim.buildings.forEach(b => { if (b.type === 'farm' || b.type === 'lumber' || b.type === 'woodcutter' || b.type === 'gather') b.active = false; });
  const forestNear = (x, z) => sim.grid.filter(t => t.type === 'forest' && !t.build && Math.hypot(t.wx - x, t.wz - z) <= 4.5).length;
  let spot = null;
  for (const t of sim.grid) {
    if (!t.owned || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (forestNear(x, z) >= 3 && sim.canPlace('gather', x, z, 0)) { spot = [x, z]; break; }
  }
  let built = false;
  if (spot) {
    sim.placeBuilding('gather', spot[0], spot[1], 0, true);
    const hut = sim.buildings[sim.buildings.length - 1];
    let ticks = 0;
    while (hut.progress < 1 && ticks < 8000) { sim.stepWorld(0.05); ticks++; }
    built = hut.progress >= 1;
  }
  const stepToGatherReturn = (maxTicks = 4000) => {
    for (let i = 0; i < maxTicks; i++) {
      sim.stepWorld(0.05);
      for (const v of sim.villagers) {
        if (v.job && v.job.type === 'gather' && v.carry === 'food' && v.state === 'return' && v.carryAmount > 0) return v.carryAmount;
      }
    }
    return null;
  };
  const stepToFoodDelivery = (maxTicks = 4000) => {
    const base = sim.deliveries.food;
    for (let i = 0; i < maxTicks; i++) { sim.stepWorld(0.05); if (sim.deliveries.food > base + 1e-9) return true; }
    return false;
  };
  const stepDeliveries = (n, maxTicks = 30000) => {
    let base = sim.deliveries.food, count = 0;
    for (let i = 0; i < maxTicks && count < n; i++) {
      sim.stepWorld(0.05);
      const d = sim.deliveries.food;
      if (d > base + 1e-9) { count++; base = d; }
    }
    return count;
  };
  // tools=0 -> gather carries 3 * 0.65 = 1.95; tools=1 -> carries 3
  if (built) { sim.resources.tools = 0; sim.resources.toolWear = 0; sim.resources.food = 0; }
  const carryNoTools = built ? stepToGatherReturn() : null;
  const noToolsDelivered = built ? stepToFoodDelivery() : false;
  if (built) { sim.resources.tools = 1; sim.resources.toolWear = 0; }
  const carryWithTool = built ? stepToGatherReturn() : null;
  const withToolDelivered = built ? stepToFoodDelivery() : false;
  // clean baseline at the delivery tick (worker idle): tools=1, toolWear=0
  if (built) { sim.resources.tools = 1; sim.resources.toolWear = 0; sim.resources.food = 0; }
  const c40a = built ? stepDeliveries(40) : 0;
  const after40a = { tools: sim.resources.tools, toolWear: sim.resources.toolWear };
  if (built) sim.resources.food = 0;
  const c40b = built ? stepDeliveries(40) : 0;
  const after40b = { tools: sim.resources.tools, toolWear: sim.resources.toolWear };
  // tools=20 -> 40 cycles -> 19
  if (built) { sim.resources.tools = 20; sim.resources.toolWear = 0; sim.resources.food = 0; }
  const c40c = built ? stepDeliveries(40) : 0;
  const after40c = { tools: sim.resources.tools, toolWear: sim.resources.toolWear };
  check('T9.2 no tools -> gather yields 3*0.65=1.95; with tools -> 3; 40 cycles wear 1 tool (1->0), then no further wear at 0; 20->19 after 40 cycles',
    built && carryNoTools !== null && near(carryNoTools, 1.95, 0.01) && noToolsDelivered
    && carryWithTool !== null && near(carryWithTool, 3, 0.01) && withToolDelivered
    && c40a === 40 && after40a.tools === 0 && after40a.toolWear === 0
    && c40b === 40 && after40b.tools === 0 && after40b.toolWear === 0
    && c40c === 40 && after40c.tools === 19 && after40c.toolWear === 0,
    { spot, built, carryNoTools, carryWithTool, noToolsDelivered, withToolDelivered,
      c40a, after40a, c40b, after40b, c40c, after40c });
}

// ---- T9.3 foodTypes contract + production routing -------------------------------------------------------
{
  const sim = boot(); simCount++;
  const KINDS = ['grain', 'vegetable', 'protein', 'fruit'];
  const sumT = t => KINDS.reduce((s, k) => s + t[k], 0);
  const initOk = !!sim.resources.foodTypes
    && KINDS.every(k => typeof sim.resources.foodTypes[k] === 'number' && Number.isFinite(sim.resources.foodTypes[k]) && sim.resources.foodTypes[k] >= 0);
  const initSum = initOk ? sumT(sim.resources.foodTypes) : NaN;
  const initFood = sim.resources.food;
  let worstDiff = initOk ? Math.abs(initSum - initFood) : Infinity;
  const tick = () => {
    sim.stepWorld(0.05);
    const t = sim.resources.foodTypes;
    const d = Math.abs(sumT(t) - sim.resources.food);
    if (!(d < 0.01)) worstDiff = Math.max(worstDiff, d);
    return t;
  };
  // silence every existing producer so food deliveries can only come from the gather hut / farm under test
  sim.buildings.forEach(b => { if (b.type === 'farm' || b.type === 'lumber' || b.type === 'woodcutter') b.active = false; });
  let placeSpot = null;
  for (const t of sim.grid) {
    if (!t.owned || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (sim.canPlace('gather', x, z, 0)) { placeSpot = { x, z }; break; }
  }
  const placedOk = !!placeSpot && sim.placeBuilding('gather', placeSpot.x, placeSpot.z, 0, true);
  const hut = placedOk ? sim.buildings[sim.buildings.length - 1] : null;
  if (hut) for (let i = 0; i < 6000 && hut.progress < 1; i++) tick();
  const built = !!hut && hut.progress >= 1;

  const setStock = (grain, vegetable, protein, fruit) => {
    sim.resources.foodTypes = { grain, vegetable, protein, fruit };
    sim.resources.food = grain + vegetable + protein + fruit;
  };
  const waitDelivery = (maxTicks) => {
    const del0 = sim.deliveries.food;
    let prev = { ...sim.resources.foodTypes }, prevFood = sim.resources.food;
    for (let i = 0; i < maxTicks; i++) {
      const t = tick();
      if (sim.deliveries.food > del0 + 1e-9) {
        return { before: prev, after: { ...t }, food0: prevFood, food1: sim.resources.food, del: sim.deliveries.food - del0, ticks: i + 1 };
      }
      prev = { ...t }; prevFood = sim.resources.food;
    }
    return null;
  };

  // summer gather -> vegetable
  setStock(60, 30, 10, 0);
  sim.seasonIndex = 1; sim.seasonTime = 0;
  const dSummer = waitDelivery(1600);
  const summerOk = !!dSummer
    && near(dSummer.after.vegetable - dSummer.before.vegetable, 3, 1e-6)
    && near(dSummer.after.fruit, dSummer.before.fruit, 1e-9)
    && near(dSummer.after.protein, dSummer.before.protein, 1e-9)
    && near(dSummer.after.grain, dSummer.before.grain, 0.05)
    && near(dSummer.food1 - dSummer.food0, 3, 0.05)
    && near(dSummer.del, 3, 1e-6);

  // autumn gather -> fruit
  setStock(60, 33, 10, 0);
  sim.seasonIndex = 2; sim.seasonTime = 0;
  const dAutumn = waitDelivery(1600);
  const autumnOk = !!dAutumn
    && near(dAutumn.after.fruit - dAutumn.before.fruit, 3, 1e-6)
    && near(dAutumn.after.vegetable, dAutumn.before.vegetable, 1e-9)
    && near(dAutumn.after.protein, dAutumn.before.protein, 1e-9)
    && near(dAutumn.food1 - dAutumn.food0, 3, 0.05)
    && near(dAutumn.del, 3, 1e-6);

  // summer farm -> grain (6 * SEASON_YIELD[1] = 7.8)
  if (hut) hut.active = false;
  const farm = sim.buildings.find(b => b.type === 'farm');
  farm.active = true;
  setStock(60, 33, 10, 0);
  sim.seasonIndex = 1; sim.seasonTime = 0;
  const dFarm = waitDelivery(1600);
  const farmOk = !!dFarm
    && near(dFarm.after.grain - dFarm.before.grain, 7.8, 0.05)
    && near(dFarm.after.vegetable, dFarm.before.vegetable, 1e-9)
    && near(dFarm.after.fruit, dFarm.before.fruit, 1e-9)
    && near(dFarm.food1 - dFarm.food0, 7.8, 0.05)
    && near(dFarm.del, 7.8, 0.01);

  const afterT = sim.resources.foodTypes;
  const finalOk = KINDS.every(k => typeof afterT[k] === 'number' && Number.isFinite(afterT[k]) && afterT[k] >= 0)
    && Math.abs(sumT(afterT) - sim.resources.food) < 0.01 && sim.resources.food <= sim.foodCap();

  check('T9.3 foodTypes four-key contract, sum===food≈86 at boot; gather routes vegetable (summer)/fruit (autumn), farm routes grain≈7.8',
    initOk && near(initSum, 86, 1e-6) && near(initFood, 86, 1e-9) && initSum === 86
    && placedOk && built && summerOk && autumnOk && farmOk && finalOk && worstDiff < 0.01,
    { initSum, initFood, placedOk, built, spot: placeSpot, summer: dSummer && { dVeg: +(dSummer.after.vegetable - dSummer.before.vegetable).toFixed(4), dFood: +(dSummer.food1 - dSummer.food0).toFixed(4), ticks: dSummer.ticks },
      autumn: dAutumn && { dFruit: +(dAutumn.after.fruit - dAutumn.before.fruit).toFixed(4), dVeg: +(dAutumn.after.vegetable - dAutumn.before.vegetable).toFixed(4), ticks: dAutumn.ticks },
      farm: dFarm && { dGrain: +(dFarm.after.grain - dFarm.before.grain).toFixed(4), del: +dFarm.del.toFixed(4), ticks: dFarm.ticks },
      worstDiff: +worstDiff.toFixed(6), finalFood: +sim.resources.food.toFixed(3) });
}

// ---- T9.6 priority consumption + total conservation + clamp near cap -------------------------------------
{
  const sim = boot(); simCount++;
  const KINDS = ['grain', 'vegetable', 'protein', 'fruit'];
  const sumT = t => KINDS.reduce((s, k) => s + t[k], 0);
  const allOk = t => KINDS.every(k => typeof t[k] === 'number' && Number.isFinite(t[k]) && t[k] >= 0);
  sim.buildings.forEach(b => b.active = false);
  sim.popTimer = 999;
  const pop = sim.villagers.length;
  const exp = pop * 1 * 0.035;

  // mixed stock in winter: only the largest (vegetable) drops by pop * 1 * 0.035
  sim.seasonIndex = 3; sim.seasonTime = 0;
  sim.resources.foodTypes = { grain: 10, vegetable: 40, protein: 20, fruit: 16 };
  sim.resources.food = 86;
  const b1 = { ...sim.resources.foodTypes }, f1 = sim.resources.food;
  sim.fast(1, 0.05);
  const a1 = { ...sim.resources.foodTypes };
  const firstOk = near(b1.vegetable - a1.vegetable, exp, 1e-6)
    && near(a1.grain, b1.grain, 1e-9) && near(a1.protein, b1.protein, 1e-9) && near(a1.fruit, b1.fruit, 1e-9)
    && near(sumT(a1), sim.resources.food, 0.01) && near(sim.resources.food, f1 - exp, 0.01);

  // make grain the largest: only grain drops by the same amount
  sim.seasonTime = 0;
  sim.resources.foodTypes = { grain: 40, vegetable: 10, protein: 20, fruit: 16 };
  sim.resources.food = 86;
  const b2 = { ...sim.resources.foodTypes }, f2 = sim.resources.food;
  sim.fast(1, 0.05);
  const a2 = { ...sim.resources.foodTypes };
  const secondOk = near(b2.grain - a2.grain, exp, 1e-6)
    && near(a2.vegetable, b2.vegetable, 1e-9) && near(a2.protein, b2.protein, 1e-9) && near(a2.fruit, b2.fruit, 1e-9)
    && near(sumT(a2), sim.resources.food, 0.01) && near(sim.resources.food, f2 - exp, 0.01);

  // fill to foodCap() then demolish the starter farm -> cap drops 270 -> 150 and clamp() spoils 120 by priority
  const capBefore = sim.foodCap();
  sim.resources.foodTypes = { grain: 100, vegetable: 80, protein: 50, fruit: 40 };
  sim.resources.food = 270;
  const farm = sim.buildings.find(b => b.type === 'farm');
  sim.inspect(farm);
  sim.demolish();
  const capAfter = sim.foodCap();
  const a3 = { ...sim.resources.foodTypes };
  const clampOk = near(capBefore, 270, 1e-9) && near(capAfter, 150, 1e-9)
    && sim.resources.food <= capAfter + 1e-9 && near(sim.resources.food, 150, 0.01)
    && allOk(a3) && near(sumT(a3), sim.resources.food, 0.01)
    && near(a3.grain, 0, 1e-9) && near(a3.vegetable, 60, 1e-6)
    && near(a3.protein, 50, 1e-9) && near(a3.fruit, 40, 1e-9);

  // at the cap, a normal consumption tick still never makes a category negative and keeps sum===food
  sim.seasonIndex = 3; sim.seasonTime = 0;
  sim.resources.foodTypes = { grain: 30, vegetable: 60, protein: 30, fruit: 30 };
  sim.resources.food = 150;
  sim.fast(1, 0.05);
  const a4 = { ...sim.resources.foodTypes };
  const edgeOk = allOk(a4) && Math.abs(sumT(a4) - sim.resources.food) < 0.01
    && sim.resources.food <= sim.foodCap() + 1e-9
    && near(a4.grain, 30, 1e-9) && near(a4.vegetable, 60 - exp, 1e-6)
    && near(a4.protein, 30, 1e-9) && near(a4.fruit, 30, 1e-9);

  check('T9.6 consume takes from the largest category only (winter pop*1*0.035), ties/order respected; clamp near foodCap keeps types non-negative and sum===food',
    firstOk && secondOk && clampOk && edgeOk,
    { pop, exp: +exp.toFixed(4),
      first: { before: b1, after: a1, food: +(f1 - exp).toFixed(3) },
      second: { before: b2, after: a2 },
      clamp: { capBefore, capAfter, foodAfterClamp: a3, clampFood: 150 },
      edge: { after: a4, food: sim.resources.food, ok: edgeOk } });
}

// ---- T9.5 hunter lodge: protein + leather, forest adjacency, stops when forest is cleared ------------------
{
  const sim = boot(); simCount++;
  // silence every existing food/wood producer so the hunter lodge is the only delivery source
  sim.buildings.forEach(b => { if (b.type === 'farm' || b.type === 'lumber' || b.type === 'woodcutter') b.active = false; });
  if (sim.resources.tools !== undefined) sim.resources.tools = 20; // keep 2.1 yield multiplier at 1 if tools slice is merged
  sim.raidTimer = 1e9; // no wolf raid stealing food during the measurement window
  const forestNear = (x, z) => sim.grid.filter(t => t.type === 'forest' && !t.build && Math.hypot(t.wx - x, t.wz - z) <= 4.5).length;
  let noForestSpot = null, placeSpot = null;
  for (const t of sim.grid) {
    if (!t.owned || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    const cells = sim.footprintCells('hunter', x, z, 0);
    if (!cells.length || cells.some(c => !c || !c.owned || c.type === 'water' || c.build)) continue;
    if (Math.max(...cells.map(c => c.y)) - Math.min(...cells.map(c => c.y)) > 0.42) continue;
    const n = forestNear(x, z);
    if (!noForestSpot && n < 3 && sim.canPlace('hunter', x, z, 0) === false) noForestSpot = { x, z, forest: n };
    if (!placeSpot && n >= 3 && sim.canPlace('hunter', x, z, 0) === true) placeSpot = { x, z, forest: n };
  }
  const placedOk = !!placeSpot && sim.placeBuilding('hunter', placeSpot.x, placeSpot.z, 0, true);
  const hut = sim.buildings[sim.buildings.length - 1];
  sim.fast(140, 0.05);
  const built = placedOk && hut.type === 'hunter' && hut.progress >= 1;
  sim.resources.wood = 0; // no other wood consumer can re-open a producing site during the run

  const awaitDelivery = () => {
    const dL0 = sim.deliveries.leather, rL0 = sim.resources.leather;
    let carrySeen = null;
    for (let i = 0; i < 2400; i++) {
      const fBefore = sim.resources.food;
      const ft = sim.resources.foodTypes;
      const pBefore = ft ? ft.protein : null;
      sim.stepWorld(0.05);
      for (const v of sim.villagers) {
        if (v.job && v.job.type === 'hunter' && v.carry === 'hunter' && v.state === 'return' && v.carryAmount > 0) {
          carrySeen = { carryAmount: v.carryAmount, carryLeather: v.carryLeather };
        }
      }
      if (sim.deliveries.leather > dL0) {
        const ftAfter = sim.resources.foodTypes;
        const sum = ftAfter ? ftAfter.grain + ftAfter.vegetable + ftAfter.protein + ftAfter.fruit : null;
        return {
          foodGain: sim.resources.food - fBefore,
          proteinGain: pBefore != null ? ftAfter.protein - pBefore : null,
          leatherGain: sim.deliveries.leather - dL0,
          resLeatherGain: sim.resources.leather - rL0,
          carrySeen,
          foodTypesSumOk: ftAfter ? Math.abs(sum - sim.resources.food) < 0.01 : true,
        };
      }
    }
    return null;
  };

  // summer: first two deliveries each add ~2.5 food and ~1 leather
  sim.seasonIndex = 1; sim.seasonTime = 0;
  const d1 = awaitDelivery();
  const d2 = awaitDelivery();
  const nearD = (d) => d && near(d.foodGain, 2.5, 0.1) && near(d.proteinGain ?? 2.5, 2.5, 0.1) && near(d.leatherGain, 1, 0.001) && near(d.resLeatherGain, 1, 0.001) && d.foodTypesSumOk;
  const summerOk = nearD(d1) && nearD(d2);
  // winter: no SEASON_YIELD multiplier, carry stays exactly 2.5 food / 1 leather
  sim.seasonIndex = 3; sim.seasonTime = 0;
  const dw = awaitDelivery();
  const winterOk = !!dw && dw.carrySeen && dw.carrySeen.carryAmount === 2.5 && dw.carrySeen.carryLeather === 1 && near(dw.foodGain, 2.5, 0.1) && near(dw.leatherGain, 1, 0.001);
  // clear every live tree within 4.5 of the lodge -> villagers leave the hunter post and leather stops growing
  let felled = 0;
  for (let i = 0; i < sim.treePositions.length; i++) {
    const p = sim.treePositions[i];
    if (!sim.removedForest.has(i) && Math.hypot(p.x - hut.x, p.z - hut.z) <= 4.5) {
      sim.removeTreeInstance(i);
      const t = sim.grid[p.cell]; if (t) t.type = 'grass';
      felled++;
    }
  }
  sim.fast(20, 0.05); // walk back any in-flight return + hit the next work check (release)
  const leatherAtStop = sim.deliveries.leather;
  const noHunterJobs = sim.villagers.every(v => !v.job || v.job.type !== 'hunter');
  sim.fast(20, 0.05);
  const leatherAfter = sim.deliveries.leather;
  check('T9.5 hunter lodge requires nearby forest, rejects open ground, hauls 2.5 protein + 1 leather in summer and winter, and stops once forest is cleared',
    !!noForestSpot && placedOk && built && summerOk && winterOk && felled > 0 && noHunterJobs && near(leatherAfter, leatherAtStop, 1e-9),
    { noForestSpot, placeSpot, built, d1, d2, dw, felled, noHunterJobs, leatherAtStop, leatherAfter, leather: +sim.resources.leather.toFixed(2) });
}


// ---- T9.4 health & happiness: 0-100 scalars drift toward food-variety / warmth / tools / recent-breach targets; low happiness stretches work 6 s -> 9 s ----
{
  const sim = boot(); simCount++;
  const nearW = (a, b, eps = 0.15) => Math.abs(a - b) <= eps;
  const setFood = (ft) => { sim.resources.foodTypes = ft; sim.resources.food = Object.values(ft).reduce((s, v) => s + v, 0); };
  const bootHealth = sim.resources.health, bootHappiness = sim.resources.happiness;
  // boot: variety 3/4 -> health target 40+45=85; spring + tools 20 -> happiness target 70+10+5=85
  const bootOk = nearW(bootHealth, 85, 1e-9) && nearW(bootHappiness, 85, 1e-9);
  // health follows food variety (>=1 in stock counts as a kind): 1 kind -> 55, 4 kinds -> 100; drift 4 pts/s
  setFood({ grain: 50, vegetable: 0.2, protein: 0, fruit: 0 });
  sim.fast(8, 0.05);
  const hLow = sim.resources.health;
  setFood({ grain: 50, vegetable: 10, protein: 10, fruit: 10 });
  sim.fast(12, 0.05);
  const hFull = sim.resources.health;
  // happiness follows warmth / tools / recent raid breach
  sim.seasonIndex = 3; sim.seasonTime = 0; sim.resources.firewood = 0; sim.resources.tools = 20;
  sim.fast(9, 0.05);
  const pCold = sim.resources.happiness;            // 85 -> 50 (winter, no firewood: 70-25+5)
  sim.resources.firewood = 10;
  sim.fast(9, 0.05);
  const pWarm = sim.resources.happiness;            // 50 -> 85
  sim.resources.tools = 0;
  sim.fast(5, 0.05);
  const pNoTools = sim.resources.happiness;         // 85 -> 65
  sim.resources.lastBreachAt = sim.gameTime;
  sim.fast(5, 0.05);
  const pBreach = sim.resources.happiness;          // 65 -> 45
  sim.resources.lastBreachAt = sim.gameTime - 121;
  sim.fast(5, 0.05);
  const pAfterWindow = sim.resources.happiness;     // 45 -> 65
  // low happiness (<30) stretches a farm worker's working stint from 6 s to 9 s
  const measureWorkStint = () => {
    for (let i = 0; i < 6000; i++) {
      sim.stepWorld(0.05);
      const v = sim.villagers.find(q => q.job && q.job.type === 'farm' && q.state === 'working' && q.wait === 0);
      if (!v) continue;
      let t = 0;
      for (let j = 0; j < 400; j++) {
        sim.stepWorld(0.05); t += 0.05;
        if (v.state !== 'working') return +t.toFixed(2);
      }
      return -1;
    }
    return -2;
  };
  sim.seasonIndex = 1; sim.seasonTime = 0; sim.resources.firewood = 30; sim.resources.tools = 20; sim.resources.lastBreachAt = -1e9;
  sim.resources.happiness = 85;
  const stintNormal = measureWorkStint();
  sim.seasonIndex = 3; sim.seasonTime = 0; sim.resources.firewood = 0; sim.resources.tools = 0; sim.resources.lastBreachAt = sim.gameTime;
  sim.resources.happiness = 10;                     // fixed point: target 70-25-15-20=10 (<30)
  const stintMopey = measureWorkStint();
  const boundsOk = [bootHealth, bootHappiness, hLow, hFull, pCold, pWarm, pNoTools, pBreach, pAfterWindow].every(v => Number.isFinite(v) && v >= 0 && v <= 100);
  check('T9.4 health/happiness stay 0-100 and drift toward food-variety / warmth / tools / recent-breach targets; happiness<30 lengthens work 6 s -> 9 s',
    bootOk && boundsOk
    && nearW(hLow, 55, 0.05) && nearW(hFull, 100, 0.05)
    && nearW(pCold, 50, 0.2) && nearW(pWarm, 85, 0.2) && nearW(pNoTools, 65, 0.2) && nearW(pBreach, 45, 0.2) && nearW(pAfterWindow, 65, 0.2)
    && nearW(stintNormal, 6, 0.15) && nearW(stintMopey, 9, 0.15),
    { bootHealth, bootHappiness, hLow: +hLow.toFixed(2), hFull: +hFull.toFixed(2),
      pCold: +pCold.toFixed(2), pWarm: +pWarm.toFixed(2), pNoTools: +pNoTools.toFixed(2), pBreach: +pBreach.toFixed(2), pAfterWindow: +pAfterWindow.toFixed(2),
      stintNormal, stintMopey });
}

// ---- summary ----------------------------------------------------------------------------------------------
const ms = performance.now() - t0;
const fails = results.filter(r => !r.ok);
console.log(`\nCORE SUMMARY: ${results.length - fails.length}/${results.length} passed; booted ${simCount} fresh sims; ${ms.toFixed(0)} ms total`);
process.exit(fails.length ? 1 : 0);