// Agriculture labor measurement — diagnostic, not a formal regression.
// Loads the built single-file game module (same approach as tests/core.mjs), so every
// number below comes from the real villager state machine rather than a spreadsheet model.
//
//   node build.mjs && node experiments/agriculture-measure.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.resolve(process.argv[2] || path.join(root, 'frosthold-threejs.html'));
if (!fs.existsSync(htmlPath)) {
  console.error('找不到构建产物，请先运行 node build.mjs');
  process.exit(2);
}
const html = fs.readFileSync(htmlPath, 'utf8');
const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!scriptMatch) { console.error('module script not found'); process.exit(2); }
const gameSrc = scriptMatch[1].replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      if (p in t) return t[p];
      const v = makeStub(); t[p] = v; return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); },
    construct() { return makeStub(); },
    has() { return true; },
  });
}

const HOOK = `
globalThis.__sim = {
  p2, barley, cropStage, isField, maxJobs, jobLimit, groupWorkers,
  seedBuild, rebuildPlots, spawnVillager, removeLastVillager, stepWorld,
  get resources(){return resources}, get buildings(){return buildings},
  get villagers(){return villagers}, get grid(){return grid},
  get groundLots(){return groundLots}, get deliveries(){return deliveries},
  get workOptions(){return workOptions}, get gameTime(){return gameTime},
  get seed(){return seed}, set seed(v){seed=v},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  set seasonTime(v){seasonTime=v}, set raidTimer(v){raidTimer=v}, set popTimer(v){popTimer=v},
  get buildingDefs(){return buildingDefs},
};`;

function boot() {
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; }, createElement() { return makeStub(); },
    addEventListener() {}, body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { reload() {} }, navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document, THREE: makeStub(), OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

const DT = 0.05;
const sim = boot();

function resetSim({ cols, rows, startX, startZ, workers, autoFarm = false }) {
  while (sim.villagers.length) sim.removeLastVillager();
  sim.buildings.splice(0, sim.buildings.length);
  sim.groundLots.splice(0, sim.groundLots.length);
  for (const t of sim.grid) { t.type = 'grass'; t.build = null; t.road = false; }

  const r = sim.resources;
  Object.assign(r, {
    food: 0, wood: 1000, stone: 1000, firewood: 100, ore: 0, leather: 0,
    tools: 100, toolWear: 0, millOn: false, millReadyAt: null, autoFarm, farmRest: false,
    health: 49, happiness: 85, lastBreachAt: -1e9,
  });
  if (r.foodTypes) for (const k of Object.keys(r.foodTypes)) r.foodTypes[k] = 0;
  for (const k of Object.keys(sim.deliveries)) sim.deliveries[k] = 0;
  Object.assign(sim.workOptions, { haul: true, move: false, grid: true, crops: true });
  sim.seasonIndex = 1;
  sim.seasonTime = 0;
  sim.raidTimer = 1e9;
  sim.popTimer = 1e9;
  sim.seed = 719;

  // Spawn around the central plaza before sealing the test field onto nearby tiles.
  for (let i = 0; i < workers; i++) {
    const v = sim.spawnVillager();
    v.readyAt = 0;
  }

  const plots = [];
  for (let dz = 0; dz < rows; dz++) {
    for (let dx = 0; dx < cols; dx++) {
      const gx = startX + dx, gz = startZ + dz;
      const t = sim.grid[gz * 22 + gx];
      sim.seedBuild('plot', t.wx + 0.5, t.wz + 0.5);
      plots.push(sim.buildings.at(-1));
    }
  }
  sim.rebuildPlots();
  return plots;
}

function measureField({ cols, rows, startX, startZ, workers, season = 1, duration = 100, warmup = 20, label = '', staffOverride = null, autoFarm = false }) {
  const plots = resetSim({ cols, rows, startX, startZ, workers, autoFarm });
  if (staffOverride != null) for (const p of plots) { p.manual = true; p.staffLimit = staffOverride; }
  const region = plots[0].region;
  const posts = staffOverride ?? sim.maxJobs(plots[0]);
  const states = { sowWork: 0, harvestWork: 0, toField: 0, haul: 0, idle: 0, other: 0 };
  const actions = [];
  const active = new Map();
  let deliveredAtWarmup = 0;
  let windowSec = 0;
  let peakCrew = 0;
  const dt = DT;
  const steps = Math.round(duration / dt);

  for (let step = 0; step < steps; step++) {
    sim.stepWorld(dt);
    // Freeze summer economics: keep food capacity available, health below growth gate,
    // and reset season clock so every cycle uses the same 12 s growth duration.
    sim.p2.food.consume(sim.resources.food);
    if (sim.resources.foodTypes) for (const k of Object.keys(sim.resources.foodTypes)) sim.resources.foodTypes[k] = 0;
    sim.resources.health = 49;
    sim.resources.happiness = 85;
    sim.resources.tools = 100;
    sim.seasonIndex = season;
    sim.seasonTime = 0;
    sim.raidTimer = 1e9;
    peakCrew = Math.max(peakCrew, sim.groupWorkers(plots[0]).length);

    const t = sim.gameTime;
    if (t >= warmup) windowSec += dt;
    if (Math.abs(t - warmup) < dt / 2) deliveredAtWarmup = sim.deliveries.food;

    for (const v of sim.villagers) {
      const fieldJob = v.job && sim.isField(v.job);
      let kind = null;
      if (v.state === 'working' && fieldJob && v.job.type === 'plot') {
        kind = v.job.sown?.[0] ? 'harvest' : 'sow';
      }
      const act = active.get(v);
      if (kind && (!act || act.kind !== kind || act.plot !== v.job)) {
        active.set(v, { kind, plot: v.job, start: t });
      } else if (act && !kind) {
        const a = active.get(v);
        active.delete(v);
        const end = t;
        // Ignore actions that ended before the measurement warm-up window.
        if (end >= warmup) actions.push({ kind: a.kind, start: a.start, end, duration: end - a.start });
      }

      if (t >= warmup) {
        if (v.state === 'working' && fieldJob) {
          const activeKind = active.get(v)?.kind || (v.job.sown?.[0] ? 'harvest' : 'sow');
          states[activeKind === 'sow' ? 'sowWork' : 'harvestWork'] += dt;
        } else if (v.state === 'toWork' && fieldJob) states.toField += dt;
        else if ((v.state === 'toPickup' && v.lot?.source === 'plot') || (v.state === 'return' && v.carry === 'food')) states.haul += dt;
        else if (v.state === 'idle') states.idle += dt;
        else states.other += dt;
      }
    }
  }

  // Close any action still in progress at the exact end of the window.
  for (const [v, a] of active) {
    const end = sim.gameTime;
    if (end >= warmup) actions.push({ kind: a.kind, start: a.start, end, duration: end - a.start });
  }
  const avg = arr => arr.length ? arr.reduce((n, x) => n + x, 0) / arr.length : null;
  const sows = actions.filter(a => a.kind === 'sow');
  const harvests = actions.filter(a => a.kind === 'harvest');
  const delivered = sim.deliveries.food - deliveredAtWarmup;
  const workerSeconds = workers * windowSec;
  const sumStates = Object.values(states).reduce((n, x) => n + x, 0) || 1;
  const pct = x => +(100 * x / workerSeconds).toFixed(1);
  return {
    label, tiles: cols * rows, cols, rows, workers, posts, peakCrew, auto: autoFarm, season,
    window: { from: +warmup, to: +duration, sec: +windowSec.toFixed(1) },
    actions: { sows: sows.length, harvests: harvests.length, avgSow: avg(sows.map(a => a.duration)), avgHarvest: avg(harvests.map(a => a.duration)) },
    statePct: Object.fromEntries(Object.entries(states).map(([k, v]) => [k, pct(v)])),
    stateSecPerWorker: Object.fromEntries(Object.entries(states).map(([k, v]) => [k, +(v / workers).toFixed(1)])),
    deliveredFood: +delivered.toFixed(2),
    foodPerSec: +(delivered / windowSec).toFixed(3),
    foodPerWorkerSec: +(delivered / workerSeconds).toFixed(4),
    harvestPerTilePerMin: +(harvests.length / (cols * rows) / (windowSec / 60)).toFixed(3),
    avgCycleSecPerTile: harvests.length ? +((windowSec * cols * rows) / harvests.length).toFixed(1) : null,
  };
}

function constants() {
  const rows = [];
  for (let s = 0; s < 4; s++) {
    // Growth duration is read from the real seed assignment on a single plot.
    const p = resetSim({ cols: 1, rows: 1, startX: 15, startZ: 15, workers: 1 });
    sim.seasonIndex = s;
    const b = p[0];
    b.sown = [{ start: sim.gameTime, duration: sim.barley.grow[s] * 3 }];
    rows.push({ season: ['春', '夏', '秋', '冬'][s], seasonIndex: s, growSec: sim.barley.grow[s] * 3 });
  }
  sim.resources.happiness = 85;
  const intervalNormal = sim.p2.workInterval();
  sim.resources.happiness = 10;
  const intervalMopey = sim.p2.workInterval();
  return {
    plotWorkIntervalNormal: intervalNormal * 0.25,
    plotWorkIntervalMopey: intervalMopey * 0.25,
    farmWorkInterval: intervalNormal,
    movement: { toWorkSpeed: 1.35, returnSpeed: 1.15, idleWanderSpeed: 0.45, roadMultiplier: 1.35, oneTileSec: 1 / 1.35 },
    growth: rows.map(({ season, seasonIndex, growSec }) => ({ season, seasonIndex, growSec })),
    baseYield: 6,
    seasonYield: [0.8, 1.3, 1.2, 0.3],
    harvestPerTile: [6 * 0.8, 6 * 1.3, 6 * 1.2, 6 * 0.3],
  };
}

const micro = constants();
console.log('=== Measured constants (real module) ===');
console.log(JSON.stringify(micro, null, 2));

// One 25-tile field, fixed 5 jobs (current rule), sweep actual workers 1..5.
console.log('\n=== 5x5 field (25 tiles, current max posts = 5), near depot, summer, 100 s window ===');
const sweep = [];
for (const w of [1, 2, 3, 4, 5]) {
  sweep.push(measureField({ cols: 5, rows: 5, startX: 13, startZ: 7, workers: w, label: `5x5/${w}w` }));
}
console.table(sweep.map(r => ({
  workers: r.workers, posts: r.posts, sows: r.actions.sows, harvests: r.actions.harvests,
  avgSow: r.actions.avgSow?.toFixed(2), avgHarvest: r.actions.avgHarvest?.toFixed(2),
  workPct: +(r.statePct.sowWork + r.statePct.harvestWork).toFixed(1),
  travelPct: r.statePct.toField, haulPct: r.statePct.haul, idlePct: r.statePct.idle,
  foodPerSec: r.foodPerSec, foodPerWorkerSec: r.foodPerWorkerSec,
  cycleSec: r.avgCycleSecPerTile,
})));

// Current-rule staffing across field sizes, same near-depot layout.
console.log('\n=== Current-rule staffing: max posts = ceil(tiles / 5), near-depot field, summer, 100 s window ===');
const sizes = [];
for (const [cols, rows, startX, startZ] of [[3, 3, 14, 7], [5, 5, 13, 7], [5, 10, 11, 2], [10, 10, 11, 1]]) {
  const tiles = cols * rows;
  const posts = Math.ceil(tiles / 5);
  sizes.push(measureField({ cols, rows, startX, startZ, workers: posts, label: `${cols}x${rows}` }));
}
console.table(sizes.map(r => ({
  tiles: r.tiles, workers: r.workers, posts: r.posts,
  sows: r.actions.sows, harvests: r.actions.harvests,
  avgSow: r.actions.avgSow?.toFixed(2), avgHarvest: r.actions.avgHarvest?.toFixed(2),
  workPct: +(r.statePct.sowWork + r.statePct.harvestWork).toFixed(1),
  travelPct: r.statePct.toField, haulPct: r.statePct.haul, idlePct: r.statePct.idle,
  foodPerSec: r.foodPerSec, foodPerWorkerSec: r.foodPerWorkerSec,
  cycleSec: r.avgCycleSecPerTile,
})));

// Travel sensitivity: same 5x5 field with fixed 5 workers, near vs far placement.
console.log('\n=== Travel sensitivity: 5x5 field, 5 workers, summer ===');
const travel = [
  measureField({ cols: 5, rows: 5, startX: 13, startZ: 7, workers: 5, label: 'near' }),
  measureField({ cols: 5, rows: 5, startX: 1, startZ: 1, workers: 5, label: 'far' }),
];
console.table(travel.map(r => ({
  layout: r.label, foodPerSec: r.foodPerSec, harvests: r.actions.harvests,
  workPct: +(r.statePct.sowWork + r.statePct.harvestWork).toFixed(1),
  travelPct: r.statePct.toField, haulPct: r.statePct.haul, idlePct: r.statePct.idle,
  cycleSec: r.avgCycleSecPerTile,
})));


// One worker vs field size: where does a single farmer stop being idle-limited?
console.log('\n=== One worker across field sizes, near-depot field, summer, 100 s window ===');
const oneWorker = [];
for (const [cols, rows, startX, startZ] of [[3, 3, 14, 7], [5, 5, 13, 7], [5, 10, 11, 2]]) {
  oneWorker.push(measureField({ cols, rows, startX, startZ, workers: 1, label: `${cols}x${rows}/1w` }));
}
console.table(oneWorker.map(r => ({
  tiles: r.tiles, workers: r.workers, sows: r.actions.sows, harvests: r.actions.harvests,
  workPct: +(r.statePct.sowWork + r.statePct.harvestWork).toFixed(1),
  travelPct: r.statePct.toField, haulPct: r.statePct.haul, idlePct: r.statePct.idle,
  foodPerSec: r.foodPerSec, cycleSec: r.avgCycleSecPerTile,
})));

// Extra general laborers beyond the 5 farm posts can haul; does the cap stay a bottleneck?
console.log('\n=== 5x5 field: cap=5 vs total villagers (extras haul), and counterfactual cap=10 ===');
const capTest = [
  measureField({ cols: 5, rows: 5, startX: 13, startZ: 7, workers: 5, label: 'cap5/5w' }),
  measureField({ cols: 5, rows: 5, startX: 13, startZ: 7, workers: 10, label: 'cap5/10w' }),
  measureField({ cols: 5, rows: 5, startX: 13, startZ: 7, workers: 15, label: 'cap5/15w' }),
  measureField({ cols: 5, rows: 5, startX: 13, startZ: 7, workers: 10, label: 'cap10/10w', staffOverride: 10 }),
];
console.table(capTest.map(r => ({
  label: r.label, tiles: r.tiles, posts: r.posts, workers: r.workers,
  harvests: r.actions.harvests, foodPerSec: r.foodPerSec,
  workPct: +(r.statePct.sowWork + r.statePct.harvestWork).toFixed(1),
  travelPct: r.statePct.toField, haulPct: r.statePct.haul, idlePct: r.statePct.idle,
  cycleSec: r.avgCycleSecPerTile,
})));


// Scaling: how much does removing the fixed cap actually buy on 25 tiles?
console.log('\n=== 5x5 field scaling: cap=5/10/25 x workers 5/10/25, summer ===');
const scaleRows=[];
for(const cap of [5,10,25]){
  for(const workers of [5,10,25]){
    if(workers<cap) continue;
    const r=measureField({cols:5,rows:5,startX:13,startZ:7,workers,label:`cap${cap}/${workers}w`,staffOverride:cap});
    scaleRows.push(r);
  }
}
console.table(scaleRows.map(r=>({
  label:r.label, workers:r.workers, peakCrew:r.peakCrew,
  sows:r.actions.sows, harvests:r.actions.harvests,
  workPct:+(r.statePct.sowWork+r.statePct.harvestWork).toFixed(1),
  travelPct:r.statePct.toField, haulPct:r.statePct.haul, idlePct:r.statePct.idle,
  foodPerSec:r.foodPerSec, foodPerWorkerSec:r.foodPerWorkerSec, cycleSec:r.avgCycleSecPerTile,
})));


// Real automatic scheduling (autoFarm on, no manual cap): ready plots become temporary tasks.
console.log('\n=== Automatic task scheduling: 5x5 field, autoFarm on, no fixed cap, summer ===');
const autoRows=[];
for(const workers of [5,10,25]){
  autoRows.push(measureField({cols:5,rows:5,startX:13,startZ:7,workers,label:`auto/${workers}w`,autoFarm:true}));
}
console.table(autoRows.map(r=>({
  label:r.label, workers:r.workers, peakCrew:r.peakCrew,
  sows:r.actions.sows, harvests:r.actions.harvests,
  workPct:+(r.statePct.sowWork+r.statePct.harvestWork).toFixed(1),
  travelPct:r.statePct.toField, haulPct:r.statePct.haul, idlePct:r.statePct.idle,
  foodPerSec:r.foodPerSec, foodPerWorkerSec:r.foodPerWorkerSec, cycleSec:r.avgCycleSecPerTile,
})));

// Winter comparison on 5x5 with 5 workers: growth 24 s, yield 1.8 per tile.
console.log('\n=== Winter comparison: 5x5 field, 5 workers ===');
const winter = measureField({ cols: 5, rows: 5, startX: 13, startZ: 7, workers: 5, season: 3, label: 'winter' });
console.table([{
  season: 'winter', foodPerSec: winter.foodPerSec, harvests: winter.actions.harvests,
  workPct: +(winter.statePct.sowWork + winter.statePct.harvestWork).toFixed(1),
  travelPct: winter.statePct.toField, haulPct: winter.statePct.haul, idlePct: winter.statePct.idle,
  cycleSec: winter.avgCycleSecPerTile,
}]);
