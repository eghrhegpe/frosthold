// 5 / 8 / 11 人村庄经营深度验证：只读运行构建后的真实游戏模块，不改生产代码。
// 用法：node build.mjs && node experiments/village-depth.mjs [--seeds=11,23] [--years=5] [--json]
// 观察：先产线再扩房时，人口从 5 → 8 → 11 是否自然出现第二个瓶颈（产能/工具/劳动力/仓储）。
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');
const args = process.argv.slice(2);
const seeds = (args.find(a => a.startsWith('--seeds='))?.slice(8) || '11,23').split(',').map(Number);
const YEARS = Number(args.find(a => a.startsWith('--years='))?.slice(8) || 5);
const dt = 0.05;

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
    apply() { return makeStub(); }, construct() { return makeStub(); }, has() { return true; },
  });
}

const HOOK = `
globalThis.__sim = {
  get resources(){return resources}, get buildings(){return buildings}, get villagers(){return villagers},
  get grid(){return grid}, get deliveries(){return deliveries}, get gameTime(){return gameTime},
  get year(){return year}, get seasonIndex(){return seasonIndex}, get p2(){return p2},
  get groundLots(){return groundLots}, get popCap(){return popCap}, get foodCap(){return foodCap},
  placeBuilding, canPlace, footprintCells, stepWorld, totalGrain, readyWorker,
  roleWorkers, jobLimit, productionTargets, assignIdle, adjustStaff,
};`;

function boot(seed) {
  let rs = seed >>> 0;
  const math = Object.create(Math);
  math.random = () => { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; };
  const els = new Map(), store = new Map();
  const location = { search: `?new=1&seed=${seed >>> 0}`, pathname: '/', hash: '', reload() {} };
  const doc = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; }, querySelector() { return null; },
    createElement() { return makeStub(); }, addEventListener() {}, body: makeStub(),
  };
  const sandbox = {
    console, Math: math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }), innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location, history: { replaceState(_s, _t, url) { const q = String(url).split('#')[0]; location.search = q.includes('?') ? q.slice(q.indexOf('?')) : ''; } },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document: doc, THREE: makeStub(), OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

function firstLegal(sim, type) {
  for (const centralOnly of [true, false]) {
    for (const t of sim.grid) {
      if (t.type === 'water' || t.build) continue;
      if (centralOnly && (Math.abs(t.wx) > 4 || Math.abs(t.wz) > 4)) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (sim.canPlace(type, x, z, 0)) return [x, z];
    }
  }
  return null;
}

function place(sim, type, log, t, prefer) {
  let spot = null;
  if (prefer === 'plot') {
    const existing = sim.buildings.filter(b => b.type === 'plot');
    if (!existing.length) return false;
    const cx = existing.reduce((a, b) => a + b.x, 0) / existing.length, cz = existing.reduce((a, b) => a + b.z, 0) / existing.length;
    const cands = [];
    for (const tt of sim.grid) {
      if (tt.type === 'water' || tt.build) continue;
      const x = Math.round(tt.wx), z = Math.round(tt.wz);
      const adj = existing.some(b => Math.abs(b.x - x) + Math.abs(b.z - z) === 1);
      if (!adj || !sim.canPlace('plot', x, z, 0)) continue;
      cands.push([x, z, Math.hypot(x - cx, z - cz)]);
    }
    cands.sort((a, b) => a[2] - b[2]);
    if (cands.length) spot = [cands[0][0], cands[0][1]];
  } else spot = firstLegal(sim, type);
  if (!spot) { log.push({ t: +t.toFixed(1), event: 'no-spot', type }); return false; }
  const ok = sim.placeBuilding(type, spot[0], spot[1], 0);
  log.push({ t: +t.toFixed(1), event: ok ? 'order' : 'rejected', type, spot });
  return ok;
}

function count(sim, type) { return sim.buildings.filter(b => b.type === type && !b.removed).length; }
function completed(sim, type) { return sim.buildings.filter(b => b.type === type && !b.removed && b.progress >= 1).length; }

function routePlan(sim, route, log) {
  const state = { house1: false, house2: false, plots: 0, mine: false, smith: false, granary: false, gather: false, wood: false, tryAt: {} };
  const tryPlace = (key, type, want, t) => {
    if (!want || state[key]) return;
    if (t - (state.tryAt[key] ?? -1e9) < 10) return;
    state.tryAt[key] = t;
    state[key] = place(sim, type, log, t);
  };
  return (tick, t) => {
    const woodReady = () => sim.resources.wood >= 25;
    if (route === '5-prod' || route.startsWith('8-') || route.startsWith('11-')) {
      if (route !== '11-housefirst-recover' || t >= 360) {
        tryPlace('gather', 'gather', true, t);
        tryPlace('wood', 'woodcutter', true, t);
      }
    }
    if (route === '11-housefirst-recover' && t === 0) { state.house1 = place(sim, 'house', log, t); }
    const wantHouse = route.startsWith('8-') || route.startsWith('11-');
    if (wantHouse && route !== '11-housefirst-recover' && !state.house1 && t >= 90 && woodReady()) state.house1 = place(sim, 'house', log, t);
    if (route.startsWith('11-') && route !== '11-housefirst-recover' && state.house1 && completed(sim, 'house') >= 1 && !state.house2 && t >= 180 && woodReady()) state.house2 = place(sim, 'house', log, t);
    if (route === '11-housefirst-recover' && state.house1 && !state.house2 && completed(sim, 'house') >= 1 && t >= 480 && woodReady() && completed(sim, 'gather') >= 1) state.house2 = place(sim, 'house', log, t);
    if (route === '11-fields' && t >= 120 && state.plots < 6) {
      while (state.plots < 6 && place(sim, 'plot', log, t, 'plot')) state.plots++;
    }
    if (route === '11-tools') {
      tryPlace('mine', 'mine', state.house2 && sim.resources.wood >= 20 && sim.resources.stone >= 10, t);
      tryPlace('smith', 'blacksmith', state.mine && completed(sim, 'mine') >= 1 && sim.resources.wood >= 25 && sim.resources.stone >= 10, t);
    }
    if (route === '11-store') {
      tryPlace('granary', 'granary', state.house2 && sim.resources.wood >= 20, t);
    }
  };
}

function jobMix(sim) {
  const m = {};
  for (const v of sim.villagers) {
    const k = v.job?.type || '未派工';
    m[k] = (m[k] || 0) + 1;
  }
  return m;
}

function run(seed, route) {
  const sim = boot(seed);
  const log = [];
  const plan = routePlan(sim, route, log);
  const init = {
    food: +sim.resources.food.toFixed(1), grain: +sim.totalGrain().toFixed(1), wood: +sim.resources.wood.toFixed(1),
    stone: +sim.resources.stone.toFixed(1), firewood: +sim.resources.firewood.toFixed(1), tools: +sim.resources.tools.toFixed(1),
    pop: sim.villagers.length, popCap: sim.popCap(), foodCap: sim.foodCap(),
  };
  const rows = [];
  let prevDel = { ...sim.deliveries };
  let prevFood = sim.resources.food;
  const jobsSamples = {}; let jobSamples = 0, workerSamples = 0, lotSum = 0, lotTicks = 0, maxLots = 0;
  let minFood = Infinity, minFire = Infinity, minHealth = 100, minHappy = 100, coldSec = 0, starveSec = 0, lowMoodSec = 0;
  let lastYear = sim.year;
  const totalTicks = Math.round(YEARS * 360 / dt);
  for (let tick = 0; tick < totalTicks; tick++) {
    const t = tick * dt;
    plan(tick, t);
    sim.stepWorld(dt);
    const food = sim.resources.food, fire = sim.resources.firewood, rs = sim.resources;
    minFood = Math.min(minFood, food); minFire = Math.min(minFire, fire);
    minHealth = Math.min(minHealth, rs.health ?? 85); minHappy = Math.min(minHappy, rs.happiness ?? 85);
    const wb = sim.p2.wellbeing.targets();
    if (wb.starving) starveSec += dt;
    if (sim.seasonIndex === 3 && !wb.warm) coldSec += dt;
    if ((rs.happiness ?? 85) < 55) lowMoodSec += dt;
    const lots = sim.groundLots.length; lotSum += lots; lotTicks++; maxLots = Math.max(maxLots, lots);
    if (tick % 20 === 0) {
      jobSamples++; workerSamples += sim.villagers.length;
      const jm = jobMix(sim);
      for (const [k, v] of Object.entries(jm)) jobsSamples[k] = (jobsSamples[k] || 0) + v;
    }
    if (sim.year !== lastYear) {
      const del = {};
      for (const k of Object.keys(sim.deliveries)) del[k] = +((sim.deliveries[k] - (prevDel[k] || 0))).toFixed(1);
      for (const k of Object.keys(sim.deliveries)) prevDel[k] = sim.deliveries[k];
      const prodFood = (del.food || 0) + (del.rawGrain || 0) + (del.flour || 0);
      const consumedFood = prevFood + prodFood - food;
      const jobs = Object.fromEntries(Object.entries(jobsSamples).map(([k, v]) => [k, +(100 * v / Math.max(1, workerSamples)).toFixed(1)]));
      rows.push({
        year: lastYear, pop: sim.villagers.length, cap: sim.popCap(),
        food: +food.toFixed(1), minFood: +minFood.toFixed(1), prodFood: +prodFood.toFixed(1), consumedFood: +consumedFood.toFixed(1),
        grainEnd: +sim.totalGrain().toFixed(1), gather: del.food || 0, harvest: del.rawGrain || 0,
        wood: +rs.wood.toFixed(1), woodProd: del.wood || 0,
        firewood: +fire.toFixed(1), minFire: +minFire.toFixed(1), fireProd: del.firewood || 0,
        tools: +rs.tools.toFixed(1), toolWear: +(rs.toolWear || 0).toFixed(0), toolMult: +(sim.p2.tools?.mult?.() ?? 1).toFixed(2), toolPosts: sim.p2.tools?.posts?.() ?? 0,
        health: +(rs.health ?? 85).toFixed(0), minHealth: +minHealth.toFixed(0), happiness: +(rs.happiness ?? 85).toFixed(0), minHappy: +minHappy.toFixed(0),
        coldSec: +coldSec.toFixed(1), starveSec: +starveSec.toFixed(1), lowMoodSec: +lowMoodSec.toFixed(1),
        lotsAvg: +(lotSum / Math.max(1, lotTicks)).toFixed(2), lotsMax: maxLots,
        storeUsePct: +(100 * food / Math.max(1, sim.foodCap())).toFixed(0), foodCap: sim.foodCap(),
        jobs, done: [...new Set(sim.buildings.filter(b => b.progress >= 1 && b.type !== 'plot').map(b => b.type))],
      });
      prevFood = food; minFood = Infinity; minFire = Infinity; minHealth = 100; minHappy = 100; coldSec = 0; starveSec = 0; lowMoodSec = 0;
      lotSum = 0; lotTicks = 0; maxLots = 0; jobSamples = 0; workerSamples = 0; for (const k of Object.keys(jobsSamples)) delete jobsSamples[k];
      lastYear = sim.year;
    }
  }
  return { seed, route, init, rows, log };
}

const routes = ['5-prod', '8-prod-house', '11-prod-2house', '11-fields', '11-tools', '11-store', '11-housefirst-recover'];
const results = [];
for (const seed of seeds) for (const route of routes) {
  const r = run(seed, route); results.push(r);
  if (!args.includes('--json')) {
    console.log(`\n=== seed ${seed} · ${route} ===`);
    console.log('下达', r.log.map(x => `${x.t}s ${x.type || ''}`).join(' | '));
    for (const y of r.rows) console.log(`Y${y.year} 人${y.pop}/${y.cap} 粮${y.food}(产${y.prodFood}/耗${y.consumedFood}/低${y.minFood}) 采${y.gather}/收${y.harvest} 木${y.wood}(产${y.woodProd}) 柴${y.firewood}(低${y.minFire}/产${y.fireProd}) 工具${y.tools}/磨耗${y.toolWear}/效率${y.toolMult}(岗${y.toolPosts}) 健康${y.health} 幸福${y.happiness} 冷${y.coldSec}s 饿${y.starveSec}s 待运${y.lotsAvg}/${y.lotsMax} 仓${y.storeUsePct}% 岗位${JSON.stringify(y.jobs)}`);
  }
}
if (args.includes('--json')) console.log(JSON.stringify(results, null, 2));
