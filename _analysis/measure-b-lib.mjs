// Frosthold 实测公共引导：与 tests/core.mjs 相同的 vm + DOM/THREE 惰性桩加载方式。
// 只读取构建产物 frosthold-threejs.html；不修改 src/ tests/ experiments/。
// 用法：import { boot, DT, runYears, sample } from './measure-b-lib.mjs';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
export const HTML_PATH = path.join(ROOT, 'frosthold-threejs.html');
export const DT = 0.05;
export const SEASON_SEC = 90;
export const YEAR_SEC = 360;

export function makeStub() {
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
  stepWorld, seedBuild, placeBuilding, canPlace, footprintCells, rebuildPlots,
  spawnVillager, removeLastVillager, setFieldAuto, adjustStaff, assignIdle,
  popCap, foodCap, totalGrain, granaries, maxJobs, groupWorkers, isField,
  grainStock, storedFood, foodCap, p2, buildingDefs, workOptions,
  get resources(){return resources}, set resources(v){resources=v},
  get buildings(){return buildings}, get villagers(){return villagers},
  get grid(){return grid}, get deliveries(){return deliveries},
  get groundLots(){return groundLots}, get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  get seasonTime(){return seasonTime}, set seasonTime(v){seasonTime=v},
  get year(){return year}, set year(v){year=v},
  get raidTimer(){return raidTimer}, set raidTimer(v){raidTimer=v},
  get popTimer(){return popTimer}, set popTimer(v){popTimer=v},
  get raid(){return raid}, get seed(){return seed}, set seed(v){seed=v},
  get removedForest(){return removedForest}, get treePositions(){return treePositions},
  get VILLAGER_CAPACITY(){return VILLAGER_CAPACITY},
  get depotFoodCapacity(){return depotFoodCapacity},
  get granaryCapacity(){return granaryCapacity},
  get cropDefinitions(){return cropDefinitions},
  get foodTypes(){return resources.foodTypes},
  // 构造一个已完工建筑的便利封装（与 experiments/agriculture-measure 相同的 seedBuild）
  seed(type,x,z){ seedBuild(type,x,z); return buildings.at(-1); },
  // 找一个可放置坐标（世界坐标整数），返回 {x,z} 或 null
  findSite(type, opts={}){
    const wantForest = opts.forest;
    const wantRock = opts.rock;
    const wantWater = opts.water;
    const wantGrass = opts.grass;
    const forestRadius = opts.forestRadius ?? 2.8;
    const forestMin = opts.forestMin ?? (wantForest ? 1 : 0);
    for(let z=-10; z<=10; z++) for(let x=-10; x<=10; x++){
      if(!canPlace(type,x,z,0)) continue;
      const cells = footprintCells(type,x,z,0);
      const tiles = cells.map(c=>grid[c.z*22+c.x]);
      if(wantGrass && !tiles.every(t=>t.type==='grass')) continue;
      if(forestMin>0){
        const n = grid.filter(t=>t.type==='forest'&&!t.build&&Math.hypot(t.wx-x,t.wz-z)<=forestRadius).length;
        if(n<forestMin) continue;
      }
      if(wantRock){
        const ok = grid.some(t=>t.type==='rock'&&Math.hypot(t.wx-x,t.wz-z)<=2.0);
        if(!ok) continue;
      }
      if(wantWater){
        const ok = cells.some(c=>grid.some(t=>t.type==='water'&&Math.abs(t.x-c.x)+Math.abs(t.z-c.z)===1));
        if(!ok) continue;
      }
      return {x,z};
    }
    return null;
  },
  // 贪心铺满：逐格扫描，能放就放（用于住房/农田上限）
  pack(type, {grassOnly=false, max=1e9, rot=0}={}){
    let placed=0; const sites=[];
    for(let z=-10; z<=10; z++) for(let x=-10; x<=10; x++){
      if(placed>=max) break;
      if(!canPlace(type,x,z,rot)) continue;
      if(grassOnly){
        const cells=footprintCells(type,x,z,rot);
        if(!cells.every(c=>grid[c.z*22+c.x].type==='grass')) continue;
      }
      seedBuild(type,x,z); sites.push({x,z}); placed++;
    }
    return sites;
  },
  tileStats(){
    const c={grass:0,forest:0,rock:0,water:0,build:0,road:0};
    for(const t of grid){ c[t.type]=(c[t.type]||0)+1; if(t.build)c.build++; if(t.road)c.road++; }
    return c;
  },
};`;

export function boot(randomSeed = 719) {
  if (!fs.existsSync(HTML_PATH)) {
    console.error('找不到构建产物，请先 node build.mjs');
    process.exit(2);
  }
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('module script not found');
  const gameSrc = m[1].replace(/^\s*import .*$/gm, '');

  const math = Object.create(Math);
  if (randomSeed != null) math.random = () => {
    randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
    return randomSeed / 4294967296;
  };

  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    createElement() { return makeStub(); },
    addEventListener() {}, body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math: math, Date, JSON, Number, String, Array, Object, Map, Set,
    isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { reload() {} }, navigator: { userAgent: 'node' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k), clear: () => store.clear(),
    },
    document, THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
  const sim = sandbox.__sim;
  if (!sim) throw new Error('__sim not exposed');

  // 精确统计 p2.food.consume 的调用量（含出生 10、狼袭 12 等非口粮消耗）。
  sim._consumed = 0;
  const orig = sim.p2.food.consume.bind(sim.p2.food);
  sim.p2.food.consume = (amt) => { const took = orig(amt); sim._consumed += took; return took; };
  return sim;
}

// 清空当前世界到“无建筑/无村民/全草地”的实验台（保留地图类型由调用方决定）。
export function clearWorld(sim, { flatten = false } = {}) {
  while (sim.villagers.length) sim.removeLastVillager();
  sim.buildings.splice(0, sim.buildings.length);
  if (sim.groundLots) sim.groundLots.splice(0, sim.groundLots.length);
  for (const t of sim.grid) {
    t.build = null; t.road = false;
    if (flatten) { t.type = 'grass'; }
  }
}

export function resetResources(sim, over = {}) {
  const r = sim.resources;
  Object.assign(r, {
    food: 86, wood: 72, stone: 28, firewood: 30, rawGrain: 0, ore: 0, leather: 0,
    tools: 20, toolWear: 0, health: 85, happiness: 85, lastBreachAt: -1e9,
    millOn: false, millReadyAt: null, autoFarm: false, farmRest: false,
    ...over,
  });
  if (r.foodTypes) for (const k of Object.keys(r.foodTypes)) r.foodTypes[k] = 0;
  if (r.foodTypes) {
    r.foodTypes.grain = 36; r.foodTypes.vegetable = 30; r.foodTypes.protein = 20; r.foodTypes.fruit = 0;
  }
  for (const k of Object.keys(sim.deliveries)) sim.deliveries[k] = 0;
  Object.assign(sim.workOptions, { haul: true, move: false, grid: true, crops: true });
  sim.seasonIndex = 0; sim.seasonTime = 0; sim.raidTimer = 150; sim.popTimer = 12;
  sim._consumed = 0;
}

export function stateHistogram(sim) {
  const h = {};
  for (const v of sim.villagers) h[v.state] = (h[v.state] || 0) + 1;
  return h;
}

export function sample(sim) {
  const r = sim.resources;
  const completed = sim.buildings.filter(b => b.progress >= 1).length;
  const constructing = sim.buildings.length - completed;
  const typeCount = {};
  for (const b of sim.buildings) typeCount[b.type] = (typeCount[b.type] || 0) + 1;
  const usedTiles = sim.grid.filter(t => t.build).length;
  return {
    t: +sim.gameTime.toFixed(1),
    year: sim.year, season: sim.seasonIndex,
    pop: sim.villagers.length, cap: sim.popCap(),
    food: +r.food.toFixed(2), grain: +sim.totalGrain().toFixed(2),
    wood: +(r.wood || 0).toFixed(1), stone: +(r.stone || 0).toFixed(1),
    firewood: +(r.firewood || 0).toFixed(1), ore: +(r.ore || 0).toFixed(1),
    tools: +(r.tools || 0).toFixed(1), leather: +(r.leather || 0).toFixed(1),
    health: +(r.health ?? 0).toFixed(1), happy: +(r.happiness ?? 0).toFixed(1),
    completed, constructing, usedTiles,
    types: typeCount,
    states: stateHistogram(sim),
    deliveries: { ...sim.deliveries },
    foodTypes: { ...(r.foodTypes || {}) },
    consumedTotal: +sim._consumed.toFixed(1),
  };
}

// 跑 years 个游戏年（360s/年），每 sampleEvery 秒采样一次；返回 {samples, annual}。
export function runYears(sim, years, { sampleEvery = 10, onTick = null } = {}) {
  const totalSec = years * YEAR_SEC;
  const steps = Math.round(totalSec / DT);
  const sampleEverySteps = Math.round(sampleEvery / DT);
  const samples = [];
  let lastYear = sim.year;
  const annual = [];
  let yearStart = sample(sim);
  let minFood = yearStart.food, foodlessSec = 0;
  let breaches = 0, lastBreach = sim.resources.lastBreachAt;
  let breachesYearStart = 0;
  let births = 0, lastPop = sim.villagers.length;
  let stateAccum = {}, statePopSamples = 0;
  let lastConsumed = 0;

  for (let i = 0; i < steps; i++) {
    sim.stepWorld(DT);
    if (onTick) onTick(sim, i);
    const f = sim.resources.food;
    minFood = Math.min(minFood, f);
    if (f <= 1e-9) foodlessSec += DT;
    if (sim.resources.lastBreachAt !== lastBreach) { breaches++; lastBreach = sim.resources.lastBreachAt; }
    if (sim.villagers.length > lastPop) { births += sim.villagers.length - lastPop; }
    lastPop = sim.villagers.length;

    // 状态时间加权
    const h = stateHistogram(sim);
    for (const k of Object.keys(h)) stateAccum[k] = (stateAccum[k] || 0) + h[k];
    statePopSamples += sim.villagers.length;

    if ((i + 1) % sampleEverySteps === 0) samples.push(sample(sim));

    if (sim.year !== lastYear) {
      const end = sample(sim);
      const cons = sim._consumed - lastConsumed;
      annual.push({
        year: lastYear,
        startFood: yearStart.food, endFood: end.food, minFood: +minFood.toFixed(2),
        foodlessSec: +foodlessSec.toFixed(1),
        consumed: +cons.toFixed(1),
        foodDelivered: +(end.deliveries.food - yearStart.deliveries.food).toFixed(1),
        grainDelivered: +((end.deliveries.rawGrain || 0) - (yearStart.deliveries.rawGrain || 0)).toFixed(1),
        popStart: yearStart.pop, popEnd: end.pop, births,
        breaches: breaches - breachesYearStart,
        woodDelivered: +(end.deliveries.wood - yearStart.deliveries.wood).toFixed(1),
        firewoodDelivered: +(end.deliveries.firewood - yearStart.deliveries.firewood).toFixed(1),
        stoneDelivered: +(end.deliveries.stone - yearStart.deliveries.stone).toFixed(1),
        completed: end.completed, constructing: end.constructing,
        health: end.health, happy: end.happy,
        firewoodEnd: end.firewood, grainEnd: end.grain,
        deliv: Object.fromEntries(Object.keys(end.deliveries).map(k => [
          k, +((end.deliveries[k] || 0) - (yearStart.deliveries[k] || 0)).toFixed(1),
        ])),
        foodTypesEnd: { ...end.foodTypes },
      });
      yearStart = end; minFood = end.food; foodlessSec = 0; births = 0;
      breachesYearStart = breaches;
      lastConsumed = sim._consumed;
      lastYear = sim.year;
    }
  }
  const end = sample(sim);
  const avgStates = {};
  for (const k of Object.keys(stateAccum)) avgStates[k] = +(100 * stateAccum[k] / Math.max(1, statePopSamples)).toFixed(1);
  return { samples, annual, end, avgStates, breaches, totalSec };
}

export function fmtTable(rows, cols) {
  const head = cols.map(c => String(c.h).padEnd(c.w || 10)).join(' ');
  const line = cols.map(c => '-'.repeat(c.w || 10)).join(' ');
  const body = rows.map(r => cols.map(c => String(typeof c.f === 'function' ? c.f(r) : r[c.k]).padEnd(c.w || 10)).join(' '));
  return [head, line, ...body].join('\n');
}
