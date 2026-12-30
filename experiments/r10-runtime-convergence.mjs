// R10 运行时收敛验证：粮食交付瓶颈、手磨负反馈、木柴自动覆盖目标、劳动去向。
// 只读实验：在 Node VM 中运行真实构建产物；新旧手磨/木柴规则通过 VM 内覆盖对比，不修改 src、不写存档。
//
// 运行：node build.mjs && node experiments/r10-runtime-convergence.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
if (!fs.existsSync(htmlPath)) { console.error('请先运行 node build.mjs'); process.exit(2); }
const html = fs.readFileSync(htmlPath, 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p in t) return t[p];
      const v = makeStub(); t[p] = v; return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); }, construct() { return makeStub(); }, has() { return true; },
  });
}

const HOOK = `
const __newDemand=handmillDemand;
globalThis.__setLegacy=function(on){
 handmillDemand=on?function(input){
  const {pop,food,raw,idleReady,activeCrew}=input;
  const annualNeed=pop*GRAIN_PROCESS.annualFoodPerPop;
  const foodGap=Math.max(0,annualNeed-food);
  const rawBatches=Math.floor(raw/GRAIN_PROCESS.handBatch);
  const gapBatches=Math.ceil(foodGap/GRAIN_PROCESS.handBatch);
  const backlogBatches=Math.max(0,Math.floor((raw-GRAIN_PROCESS.backlogRaw)/GRAIN_PROCESS.handBatch));
  const demandBatches=Math.max(gapBatches,backlogBatches);
  const labor=activeCrew+idleReady;
  let desired=0,reason='no-demand';
  if(rawBatches>0&&demandBatches>0){desired=Math.min(labor,rawBatches,demandBatches);reason=foodGap>0?'food-gap':backlogBatches>0?'raw-backlog':'no-demand';}
  return {annualNeed,foodGap,rawBatches,gapBatches,backlogBatches,demandBatches,labor,desired,reason};
 }:__newDemand;
 handmillPlan.nextAt=-99;handmillPlan.target=0;handmillPlan.last=null;
};
globalThis.__sim={
 get villagers(){return villagers}, get buildings(){return buildings}, get resources(){return resources},
 get groundLots(){return groundLots}, get gameTime(){return gameTime}, get p2(){return p2},
 get GRAIN_PROCESS(){return GRAIN_PROCESS}, get handmillPlan(){return handmillPlan},
 stepWorld, spawnVillager, seedBuild, canPlace, placeBuilding, totalGrain, jobLimit, laborBuckets,
 setLegacy(on){return globalThis.__setLegacy(on)},
 foodChainDiagnostic, housingHeatRate, fuelCoverTarget, fuelStockIncludingTransit, stockReached, stockKey:siteStockKey,
 setSeason(w){seasonIndex=w?3:0;seasonTime=0},
 hall(){return buildings.find(b=>b.type==='hall'&&!b.removed)},
 findSpot(type,requireWater){
  for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){
   if(!canPlace(type,x,z,0))continue;
   if(requireWater){
    const ok=footprintCells(type,x,z,0).some(c=>c&&[[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz])=>grid[(c.z+dz)*SIZE+(c.x+dx)]?.type==='water'));
    if(!ok)continue;
   }
   return [x,z];
  }
  return null;
 },
 snapshot(){
  const hall=buildings.find(b=>b.type==='hall'&&!b.removed);
  const mills=buildings.filter(b=>b.type==='mill'&&!b.removed);
  const wcs=buildings.filter(b=>b.type==='woodcutter'&&!b.removed);
  const loose=(kind)=>groundLots.filter(l=>l.kind===kind&&!l.worker).reduce((a,l)=>a+(l.amount||0),0);
  return {t:gameTime,food:resources.food||0,raw:totalGrain(),firewood:resources.firewood||0,wood:resources.wood||0,
   hallWorkers:hall?(hall.workers||[]).length:0,millWorkers:mills.reduce((n,b)=>n+(b.workers||[]).length,0),
   woodWorkers:wcs.reduce((n,b)=>n+(b.workers||[]).length,0),buckets:laborBuckets(),
   foodLoose:loose('food'),firewoodLoose:loose('firewood'),lots:groundLots.length,
   lotsClaimed:groundLots.filter(l=>l.worker).length,delivered:+(deliveries.food||0).toFixed(2),
   foodCap:foodCap(),fuelTarget:fuelCoverTarget(),heat:housingHeatRate()};
 }
};
`;

function boot(seed = 719) {
  // 同时控制游戏内部 LCG（let seed=719）与 Math.random（建筑 id 等），使每次复现可逐位比较。
  let rngState = (seed * 2654435761) >>> 0;
  const seededRandom = () => { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState / 4294967296; };
  const mathObj = Object.create(Math); mathObj.random = seededRandom;
  const seededSrc = gameSrc.replace('let seed=719;', `let seed=${seed};`);
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; }, querySelector() { return makeStub(); },
    createElement() { return makeStub(); }, addEventListener() {}, body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math: mathObj, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, location: { search: '', reload() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document, THREE: makeStub(), OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(seededSrc + '\n' + HOOK, { filename: 'r10-runtime-convergence.js' }).runInContext(sandbox);
  return sandbox.__sim;
}
const fx = n => (Math.round(n * 100) / 100).toFixed(2);
const approx = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

function setupWorld({ pop = 5, food = 100, raw = 240, granaries = 4, mill = false, woodcutter = false, legacy = false, seed = 719 }) {
  const s = boot(seed);
  s.resources.wood = 3000; s.resources.stone = 3000; s.resources.firewood = 300; s.resources.rawGrain = raw;
  s.resources.food = food; s.resources.autoFarm = false;
  for (const b of s.buildings) {
    if (['lumber', 'plot', 'farm', 'woodcutter', 'gather', 'mine', 'blacksmith', 'stonePit', 'hunter', 'tailor', 'market', 'tradingPost', 'school'].includes(b.type)) b.active = false;
  }
  if (mill) { const p = s.findSpot('mill', true); if (p) s.seedBuild('mill', p[0], p[1]); }
  for (let i = 0; i < granaries; i++) { const p = s.findSpot('granary'); if (p) s.seedBuild('granary', p[0], p[1]); }
  if (woodcutter) { const p = s.findSpot('woodcutter'); if (p) s.seedBuild('woodcutter', p[0], p[1]); }
  while (s.villagers.length < pop) s.spawnVillager();
  for (const v of s.villagers) { v.readyAt = 0; v.state = 'idle'; v.job = null; v.lot = null; v.wait = 0; }
  s.setLegacy(!!legacy);
  return s;
}

function run(s, seconds, dt = 0.05, every = 10) {
  const n = Math.round(seconds / dt), samples = [];
  const max = { hall: 0, haulers: 0, idle: 0, working: 0, loose: 0 };
  let firstFood = null, zeroRun = 0, longestZero = 0, zeroStart = null;
  for (let i = 0; i < n; i++) {
    s.stepWorld(dt);
    const z = s.snapshot();
    if (firstFood === null && z.delivered > 0) firstFood = z.t;
    if (z.food <= 1e-9) { zeroRun += dt; if (zeroRun > longestZero) { longestZero = zeroRun; zeroStart = z.t - zeroRun; } } else zeroRun = 0;
    if (i % every === 0) {
      samples.push(z);
      max.hall = Math.max(max.hall, z.hallWorkers);
      max.haulers = Math.max(max.haulers, z.lotsClaimed);
      max.idle = Math.max(max.idle, z.buckets.idle);
      max.working = Math.max(max.working, z.buckets.working);
      max.loose = Math.max(max.loose, z.foodLoose);
    }
  }
  const avg = k => samples.reduce((a, z) => a + z.buckets[k], 0) / Math.max(1, samples.length);
  const end = s.snapshot();
  return { end, max, avgIdle: avg('idle'), avgWorking: avg('working'), avgTravel: avg('traveling'),
    firstFood, longestZero, zeroStart, food: end.food, delivered: end.delivered, raw: end.raw,
    foodLoose: end.foodLoose, firewood: end.firewood, wood: end.wood, fuelTarget: end.fuelTarget, heat: end.heat,
    samples: samples.map(z => ({ t: +z.t.toFixed(1), food: +z.food.toFixed(1), raw: +z.raw.toFixed(1), firewood: +z.firewood.toFixed(2), hall: z.hallWorkers, hauler: z.lotsClaimed, loose: +z.foodLoose.toFixed(1), idle: z.buckets.idle })) };
}

const results = {};
console.log('==== 1. 粮食交付瓶颈 ====');
for (const [label, cfg] of [
  ['A 仓容不足：25人 F0 R800 四粮仓(总仓容750)', { pop: 25, food: 0, raw: 800, granaries: 4 }],
  ['B 同场景补第五粮仓(总仓容870)', { pop: 25, food: 0, raw: 800, granaries: 5 }],
  ['C 正常仓容低粮：25人 F0 R240 四粮仓', { pop: 25, food: 0, raw: 240, granaries: 4 }],
  ['D 少粮多原粮：25人 F10 R500 四粮仓', { pop: 25, food: 10, raw: 500, granaries: 4 }],
]) {
  const s = setupWorld(cfg);
  const before = { cap: s.snapshot().foodCap, raw: s.snapshot().raw };
  const r = run(s, 120);
  results[label] = { cap: before.cap, firstFood: r.firstFood, delivered: r.delivered, food: +r.food.toFixed(2), raw: +r.raw.toFixed(2), foodLoose: +r.foodLoose.toFixed(2), maxHall: r.max.hall, avgIdle: +r.avgIdle.toFixed(2), avgWork: +r.avgWorking.toFixed(2), avgTravel: +r.avgTravel.toFixed(2) };
  console.log(`${label}: cap=${before.cap} 首笔入库=${r.firstFood === null ? '无' : r.firstFood.toFixed(1) + 's'} 入库=${fx(r.delivered)} 地上成品=${fx(r.foodLoose)} 仓内口粮=${fx(r.food)} 原粮=${fx(r.raw)} 峰值磨工=${r.max.hall} 平均空闲=${fx(r.avgIdle)} 平均工作=${fx(r.avgWorking)}`);
}
{
  const s = setupWorld({ pop: 25, food: 0, raw: 240, granaries: 4 });
  const r = run(s, 120);
  if (!(r.firstFood !== null && r.delivered > 0)) throw new Error('正常仓容下零口粮应能完成成品入库');
}

console.log('\n==== 2. 手磨负反馈：旧规则 vs 新规则 ====');
const handScenarios = [
  ['5人 F100 R240（覆盖充足+积压）', { pop: 5, food: 100, raw: 240 }, 150],
  ['25人 F200 R500（覆盖充足+积压）', { pop: 25, food: 200, raw: 500 }, 150],
  ['5人 F10 R240（覆盖不足，紧急）', { pop: 5, food: 10, raw: 240 }, 150],
  ['25人 F0 R240（真正断粮）', { pop: 25, food: 0, raw: 240 }, 120],
];
for (const [label, cfg, sec] of handScenarios) {
  for (const legacy of [true, false]) {
    const s = setupWorld({ ...cfg, legacy });
    const r = run(s, sec);
    const key = `${label} ${legacy ? '旧' : '新'}`;
    results[key] = { maxHall: r.max.hall, avgIdle: +r.avgIdle.toFixed(2), avgWork: +r.avgWorking.toFixed(2), avgTravel: +r.avgTravel.toFixed(2), food: +r.food.toFixed(2), delivered: +r.delivered.toFixed(2), raw: +r.raw.toFixed(2), foodLoose: +r.foodLoose.toFixed(2), firstFood: r.firstFood === null ? null : +r.firstFood.toFixed(1) };
    console.log(`${label} [${legacy ? '旧' : '新'}]: 峰值手磨=${r.max.hall} 平均空闲=${fx(r.avgIdle)} 平均工作=${fx(r.avgWorking)} 平均搬运=${fx(r.avgTravel)} 入库=${fx(r.delivered)} 口粮=${fx(r.food)} 原粮=${fx(r.raw)} 地上成品=${fx(r.foodLoose)} 首入库=${r.firstFood === null ? '无' : r.firstFood.toFixed(1) + 's'}`);
  }
}
{
  const s = setupWorld({ pop: 25, food: 200, raw: 500, legacy: false });
  const r = run(s, 150);
  if (!(r.max.hall <= 4)) throw new Error('覆盖充足时新规则不应占满手磨劳力，maxHall=' + r.max.hall);
}
{
  const s = setupWorld({ pop: 5, food: 10, raw: 240, legacy: false });
  const r = run(s, 150);
  if (!(r.max.hall >= 2 && r.food > 10)) throw new Error('缺粮时新规则应快速恢复加工');
}

console.log('\n==== 3. 木柴自动覆盖目标 vs 无限生产 ====');
function freshFuel(legacyMode) {
  const s = boot();
  s.resources.wood = 800; s.resources.stone = 0; s.resources.firewood = 0; s.resources.food = 500;
  for (const b of s.buildings) if (['plot', 'lumber', 'woodcutter', 'gather', 'mine'].includes(b.type)) b.active = false;
  const p = s.findSpot('woodcutter'); s.seedBuild('woodcutter', p[0], p[1]); const wc = s.buildings.filter(b => b.type === 'woodcutter').at(-1);
  if (legacyMode) wc.stopAt = 9999; // 旧规则等效：手动无限目标
  s.setLegacy(false);
  return { s, wc };
}
{
  const a = freshFuel(true); const ra = run(a.s, 240);
  const b = freshFuel(false); const rb = run(b.s, 240);
  results.fuelInfinite = { firewood: +ra.firewood.toFixed(2), wood: +ra.wood.toFixed(2), lots: +ra.foodLoose.toFixed(2), target: +ra.fuelTarget.toFixed(2) };
  results.fuelAuto = { firewood: +rb.firewood.toFixed(2), wood: +rb.wood.toFixed(2), lots: +rb.foodLoose.toFixed(2), target: +rb.fuelTarget.toFixed(2), workers: rb.end.woodWorkers };
  console.log(`无限/旧：30s(240s) 木柴=${fx(ra.firewood)} 木材=${fx(ra.wood)} 自动目标=${fx(ra.fuelTarget)}`);
  console.log(`自动：240s 木柴=${fx(rb.firewood)} 木材=${fx(rb.wood)} 目标=${fx(rb.fuelTarget)} 在岗=${rb.end.woodWorkers}`);
  if (!(rb.firewood >= rb.fuelTarget - 1e-6 && rb.firewood <= rb.fuelTarget + 4 + 1e-6)) throw new Error('自动木柴目标未停在目标附近: ' + rb.firewood + '/' + rb.fuelTarget);
}
{
  // 增加一栋入住民居，热负荷上升 → 自动目标上升 → 劈柴场恢复工作。
  const { s, wc } = freshFuel(false);
  const r1 = run(s, 120);
  const houseSpot = s.findSpot('house');
  s.seedBuild('house', houseSpot[0], houseSpot[1]); const house = s.buildings.filter(b => b.type === 'house').at(-1);
  house.occupants = 3;
  const target2 = s.fuelCoverTarget();
  const r2 = run(s, 150);
  results.fuelExpand = { beforeTarget: +r1.fuelTarget.toFixed(2), afterTarget: +target2.toFixed(2), beforeFire: +r1.firewood.toFixed(2), afterFire: +r2.firewood.toFixed(2), woodBefore: +r1.wood.toFixed(2), woodAfter: +r2.wood.toFixed(2) };
  console.log(`加一栋3人入住民居：目标 ${fx(r1.fuelTarget)} → ${fx(target2)}，木柴 ${fx(r1.firewood)} → ${fx(r2.firewood)}（木材 ${fx(r1.wood)} → ${fx(r2.wood)}）`);
  if (!(target2 > r1.fuelTarget + 0.1 && r2.firewood >= r1.firewood)) throw new Error('住宅增加后木柴目标/产出未上升');
}
{
  // 冬季实际消耗：1 个冬季 90s，自动覆盖目标下不应断柴。
  const { s } = freshFuel(false);
  const r0 = run(s, 30);
  s.setSeason(true);
  const r = run(s, 90);
  results.fuelWinter = { start: +r0.firewood.toFixed(2), end: +r.firewood.toFixed(2), target: +r.fuelTarget.toFixed(2), min: +Math.min(...r.samples.map(z => z.firewood)).toFixed(2) };
  console.log(`冬季 90s：木柴 ${fx(r0.firewood)} → ${fx(r.firewood)}，目标 ${fx(r.fuelTarget)}，最低采样=${fx(results.fuelWinter.min)}`);
  if (!(r.firewood > 0)) throw new Error('自动木柴目标下冬季断柴');
}

console.log('\n==== 3b. 独立随机样本（同时切换内部 seed 与 Math.random）====');
for (const [label, cfg] of [
  ['25人 F0 R240', { pop: 25, food: 0, raw: 240 }],
  ['5人 F100 R240', { pop: 5, food: 100, raw: 240 }],
]) {
  const rows = [];
  for (const seed of [719, 101, 202]) {
    const r = run(setupWorld({ ...cfg, seed }), 120);
    rows.push({ seed, peak: r.max.hall, delivered: +r.delivered.toFixed(2), food: +r.food.toFixed(2), idle: +r.avgIdle.toFixed(2) });
  }
  const ds = rows.map(r => r.delivered);
  console.log(`${label}: ${rows.map(r => `seed${r.seed} 峰值${r.peak}/入库${fx(r.delivered)}/口粮${fx(r.food)}/空闲${fx(r.idle)}`).join(' | ')}`);
  if (Math.max(...ds) - Math.min(...ds) > 8) throw new Error('跨种子入库差异过大：' + JSON.stringify(rows));
}

console.log('\n==== 4. 劳动去向汇总（手磨新规则，平均人数）====');
for (const [label, r] of Object.entries(results)) {
  if (!label.endsWith('新')) continue;
  const name = label.slice(0, -2);
  console.log(`${name}: 平均空闲=${r.avgIdle} 平均工作=${r.avgWork} 平均搬运=${r.avgTravel} 入库=${r.delivered} 口粮=${r.food}`);
}
