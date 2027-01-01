// 五人村庄经营体验观察：无头运行构建后的真实游戏模块，不做断言。
// 用法：node build.mjs && node experiments/five-village-experience.mjs [--seeds=11,23,37] [--years=5] [--json]
// 目的：观察一个五人小村在几种朴素玩家选择下，能否自然完成采集、储存、加工、供暖与冬季生存；
// 只读观察，不代替 core 回归，也不改生产代码。
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');
const args = process.argv.slice(2);
const seeds = (args.find(a => a.startsWith('--seeds='))?.slice(8) || '11,23,37').split(',').map(Number);
const YEARS = Number(args.find(a => a.startsWith('--years='))?.slice(8) || 5);
const dt = 0.05;

function makeStub() {
  const target = function () {};
  const proxy = new Proxy(target, {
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
  return proxy;
}

const HOOK = `
globalThis.__sim = {
  get resources(){return resources}, get buildings(){return buildings}, get villagers(){return villagers},
  get grid(){return grid}, get deliveries(){return deliveries}, get gameTime(){return gameTime},
  get year(){return year}, get seasonIndex(){return seasonIndex}, get seasonTime(){return seasonTime},
  get p2(){return p2}, get lesson(){return typeof lesson!=='undefined'?lesson:null},
  get groundLots(){return groundLots}, get popCap(){return popCap}, get foodCap(){return foodCap},
  placeBuilding, canPlace, footprintCells, stepWorld, seedBuild, totalGrain, readyWorker,
  roleWorkers, jobLimit, assignIdle, adjustStaff, productionTargets,
};`;

function boot(seed) {
  let rs = seed >>> 0;
  const math = Object.create(Math);
  math.random = () => { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; };
  const els = new Map();
  const store = new Map();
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

function order(sim, type, log, t) {
  const spot = firstLegal(sim, type);
  if (!spot) { log.push({ t: +t.toFixed(1), event: 'no-spot', type }); return false; }
  const ok = sim.placeBuilding(type, spot[0], spot[1], 0);
  log.push({ t: +t.toFixed(1), event: ok ? 'order' : 'rejected', type, spot });
  return ok;
}

function jobMix(sim) {
  const m = {};
  for (const v of sim.villagers) {
    const k = v.job?.type || v.state || 'idle';
    m[k] = (m[k] || 0) + 1;
  }
  return m;
}

function run(seed, variant) {
  const sim = boot(seed);
  const log = [];
  const init = {
    food: +sim.resources.food.toFixed(2), raw: +sim.totalGrain().toFixed(2), wood: +sim.resources.wood.toFixed(2),
    firewood: +sim.resources.firewood.toFixed(2), stone: +sim.resources.stone.toFixed(2), tools: +sim.resources.tools.toFixed(2),
    pop: sim.villagers.length, popCap: sim.popCap(), foodCap: sim.foodCap(),
    buildings: sim.buildings.map(b => b.type + '@' + b.x + ',' + b.z),
  };
  // 玩家的朴素开局选择：只下订单，之后不干预。
  if (variant === 'house' || variant === 'house-recover') order(sim, 'house', log, 0);
  let recoverOrdered = false;
  if (variant === 'subsistence') { order(sim, 'gather', log, 0); order(sim, 'woodcutter', log, 0); }
  if (variant === 'subsistence+house') {
    order(sim, 'gather', log, 0); order(sim, 'woodcutter', log, 0);
  }
  const rows = [];
  const prevDel = { ...sim.deliveries };
  let minFood = Infinity, minFire = Infinity, minWinterFood = Infinity, minWinterFire = Infinity;
  let minHealth = 100, minHappy = 100, coldSec = 0, starveSec = 0, lowMoodSec = 0;
  let houseOrdered = false, lastYear = sim.year;
  const totalTicks = Math.round(YEARS * 360 / dt);
  for (let tick = 0; tick < totalTicks; tick++) {
    const t = tick * dt;
    // 朴素策略：先保证口粮与柴，再在木头够时加一栋民居；仍不干预岗位。
    if (variant === 'house-recover' && !recoverOrdered && t >= 360) { recoverOrdered = true; order(sim, 'gather', log, t); order(sim, 'woodcutter', log, t); }
    if (variant === 'subsistence+house' && !houseOrdered && sim.resources.wood >= 25 && t >= 90) {
      houseOrdered = order(sim, 'house', log, t);
    }
    sim.stepWorld(dt);
    const food = sim.resources.food, fire = sim.resources.firewood;
    minFood = Math.min(minFood, food); minFire = Math.min(minFire, fire);
    const wb = sim.p2.wellbeing.targets();
    const health = sim.resources.health ?? 85, happy = sim.resources.happiness ?? 85;
    minHealth = Math.min(minHealth, health); minHappy = Math.min(minHappy, happy);
    if (wb.starving) starveSec += dt;
    if (sim.seasonIndex === 3) { minWinterFood = Math.min(minWinterFood, food); minWinterFire = Math.min(minWinterFire, fire); if (!wb.warm) coldSec += dt; }
    if (happy < 55) lowMoodSec += dt;
    const yearNow = sim.year;
    if (yearNow !== lastYear || tick === totalTicks - 1) {
      if (yearNow !== lastYear) {
        const y = lastYear - 1;
        const del = {};
        for (const k of Object.keys(sim.deliveries)) del[k] = +((sim.deliveries[k] - (prevDel[k] || 0))).toFixed(2);
        for (const k of Object.keys(sim.deliveries)) prevDel[k] = sim.deliveries[k];
        const done = sim.buildings.filter(b => b.progress >= 1 && b.type !== 'plot').map(b => b.type);
        rows.push({
          year: y + 1, pop: sim.villagers.length, food: +food.toFixed(1), minFood: +minFood.toFixed(1),
          minWinterFood: +minWinterFood.toFixed(1), firewood: +fire.toFixed(1), minFirewood: +minFire.toFixed(1),
          minWinterFirewood: +minWinterFire.toFixed(1), wood: +sim.resources.wood.toFixed(1),
          raw: +sim.totalGrain().toFixed(1), flour: +(sim.resources.flour || 0).toFixed(1),
          bread: +(sim.resources.foodTypes?.bread || 0).toFixed(1), health: +health.toFixed(0), happiness: +happy.toFixed(0),
          minHealth: +minHealth.toFixed(0), minHappy: +minHappy.toFixed(0), coldSec: +coldSec.toFixed(1), starveSec: +starveSec.toFixed(1), lowMoodSec: +lowMoodSec.toFixed(1), deliveries: del, done,
          jobs: jobMix(sim),
        });
        minFood = Infinity; minFire = Infinity; minWinterFood = Infinity; minWinterFire = Infinity;
        minHealth = 100; minHappy = 100; coldSec = 0; starveSec = 0; lowMoodSec = 0;
        lastYear = yearNow;
      }
    }
  }
  return { seed, variant, init, rows, log };
}

const variants = ['hands-off', 'house', 'house-recover', 'subsistence', 'subsistence+house'];
const results = [];
for (const seed of seeds) for (const variant of variants) {
  const r = run(seed, variant);
  results.push(r);
  if (!args.includes('--json')) {
    console.log(`\n=== seed ${seed} · ${variant} ===`);
    console.log('开局', r.init);
    console.log('下达', r.log);
    for (const y of r.rows) console.log(`Y${y.year} 人${y.pop} 粮${y.food}(最低${y.minFood}/冬${y.minWinterFood}) 柴${y.firewood}(最低${y.minFirewood}/冬${y.minWinterFirewood}) 木${y.wood} 原${y.raw} 面${y.flour} 包${y.bread} 健康${y.health}(最低${y.minHealth}) 幸福${y.happiness}(最低${y.minHappy}) 冷${y.coldSec}s 饿${y.starveSec}s 低落${y.lowMoodSec}s 交付食${y.deliveries.food??0}/柴${y.deliveries.firewood??0}/木${y.deliveries.wood??0}/原${y.deliveries.rawGrain??0} 完成${y.done.join(',')}`);
  }
}
if (args.includes('--json')) console.log(JSON.stringify(results, null, 2));
