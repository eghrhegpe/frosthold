// 阶段 B：村民普通搬运载荷上限隔离实验（C=6/4/2，实验分支探针，不改生产 src/）
// 用法：node build.mjs && node experiments/transport-carry-cap.mjs [--seeds=11,23,37] [--caps=6,4,2] [--years=5] [--json]
// 唯一变量：普通地面批次单趟携带上限 C。施工木材 WOOD_LOAD=5、移动速度、生产配方、建筑效率、人口与初始资源均不变。
// 探针通过追加 HOOK 覆盖 collectLot/finishLot 实现分批拾取；仅存在于本实验脚本，构建产物与 src/ 未改。
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');
const args = process.argv.slice(2);
const seeds = (args.find(a => a.startsWith('--seeds='))?.slice(8) || '11,23,37').split(',').map(Number);
const caps = (args.find(a => a.startsWith('--caps='))?.slice(7) || '6,4,2').split(',').map(Number);
const YEARS = Number(args.find(a => a.startsWith('--years='))?.slice(8) || 5);
const JSON_OUT = args.includes('--json');
const DT = 0.05;
const DECISION_EVERY = 15; // 每 15 秒观察/下单一次
const TICKS_PER_YEAR = 360 / DT;

const HOOK = `
let __carryCap=Infinity,__tripRecorder=null,__pickupWaitRecorder=null,__requeueRecorder=null,__deliveryRecorder=null;
const __pickedFirst=new WeakSet(),__remainderAt=new WeakMap();
function setCarryCap(c){__carryCap=Number.isFinite(c)&&c>0?c:Infinity}
function setRecorders(r){__tripRecorder=r.trip||null;__pickupWaitRecorder=r.pickupWait||null;__requeueRecorder=r.requeue||null;__deliveryRecorder=r.delivery||null}
function collectLot(v){
 const l=v.lot;
 if(gameTime-l.since<.75)return;
 const amt=l.amount;
 const take=Math.min(amt,__carryCap);
 const split=take<amt-1e-9;
 if(!__pickedFirst.has(l)){
  __pickedFirst.add(l);
  __pickupWaitRecorder?.({wait:gameTime-l.since,kind:l.kind,amount:amt,split});
 }else if(__remainderAt.has(l)){
  __requeueRecorder?.({wait:gameTime-__remainderAt.get(l),kind:l.kind,amount:amt});
  __remainderAt.delete(l);
 }
 let carried=l;
 if(split){
  carried={...l,id:groundLotId(),amount:take,worker:v,leather:0};
  if(l.foodKind&&!l.mill&&!l.dest){
   const room=Number.isFinite(l.reserved)?l.reserved:l.amount;
   const takeReserved=Math.min(take,room);
   carried.store=l.store;
   carried.reserved=takeReserved;
  }else{
   delete carried.store;delete carried.reserved;
  }
  l.amount=amt-take;
  delete l.worker;delete l.store;delete l.reserved;
  __remainderAt.set(l,gameTime);
  groundLots.push(carried);
 }
 v.carry=carried.kind;v.carryAmount=take;v.carryLeather=carried.leather||0;
 v.cargo.visible=true;
 v.cargo.children.forEach((o,i)=>o.visible=i===['wood','food','stone'].indexOf(dropShape(carried.kind)));
 v.lot=carried;carried.worker=v;
 syncDrops();
 __tripRecorder?.({kind:carried.kind,amount:take,originalAmount:amt,split});
 sendVillager(v,1.8,1.8,'return');
}
const __origFinishLot=finishLot;
finishLot=function(v){
 const l=v.lot;
 if(!l)return __origFinishLot(v);
 const before=l.amount,kind=l.kind,isDest=!!l.dest,isMill=!!l.mill;
 __origFinishLot(v);
 const delivered=groundLots.includes(l)?before-l.amount:before;
 if(delivered>1e-9)__deliveryRecorder?.({kind,amount:delivered,dest:isDest,mill:isMill});
};
globalThis.__sim={
 get api(){return globalThis.GameAPI},
 get resources(){return resources},get buildings(){return buildings},get villagers(){return villagers},
 get grid(){return grid},get deliveries(){return deliveries},get gameTime(){return gameTime},
 get year(){return year},get seasonIndex(){return seasonIndex},get seasonTime(){return seasonTime},
 get p2(){return p2},get groundLots(){return groundLots},get popCap(){return popCap},get foodCap(){return foodCap},
 setCarryCap,setRecorders,stepWorld,
};
`;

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

function boot(seed, cap) {
  const worldSeed = Number(seed) >>> 0;
  const els = new Map(), store = new Map();
  const location = { search: `?new=1&seed=${worldSeed}`, pathname: '/', hash: '', reload() {} };
  const doc = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; }, querySelector() { return null; },
    createElement() { return makeStub(); }, addEventListener() {}, body: makeStub(),
  };
  let rngState = worldSeed >>> 0;
  const math = Object.create(Math);
  math.random = () => { rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0; return rngState / 4294967296; };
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'tianyuan-carry-cap-probe.js' }).runInContext(sandbox);
  const sim = sandbox.__sim;
  if (!sim || !sim.api) throw new Error('构建产物中未找到 GameAPI；请先执行 node build.mjs');
  sim.setCarryCap(cap);
  return { sim, api: sim.api };
}

const round = (v, d = 1) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;
const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const quantile = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]; };
const median = a => quantile(a, 0.5);

function run(seed, cap) {
  const { sim, api } = boot(seed, cap);
  const trips = [], pickupWaits = [], requeueWaits = [], deliveries = [];
  sim.setRecorders({
    trip: e => trips.push(e),
    pickupWait: e => pickupWaits.push(e),
    requeue: e => requeueWaits.push(e),
    delivery: e => deliveries.push(e),
  });

  const order = { gather: false, wood: false, house1: false, house2: false, granary: false };
  const tryAt = {};
  const build = (type) => {
    const spots = api.sites(type, 1);
    if (!spots.length) return false;
    const [x, z, rot] = spots[0];
    return api.execute({ type: 'build', building: type, x, z, rot }).ok;
  };
  const plan = (t, o) => {
    const put = (key, type) => {
      if (!order[key] && t - (tryAt[key] ?? -1e9) >= 5) { tryAt[key] = t; order[key] = build(type); }
    };
    if (!order.gather) put('gather', 'gather');
    if (!order.wood) put('wood', 'woodcutter');
    if (t >= 90) put('house1', 'house');
    if (t >= 180) put('house2', 'house');
    if (t >= 360 && o.storage.utilization >= 0.8) put('granary', 'granary');
  };

  const stateSeconds = {};
  let totalVillagerSeconds = 0;
  let ordinaryTripCount = 0, constructionTripCount = 0;
  let constructionTripUnits = 0;
  const ordinaryTripLoads = [], constructionTripLoads = [];
  const prevState = new Map();
  const prevDelivered = new Map();
  let constructionDeliveredUnits = 0;
  let minFood = Infinity, minFire = Infinity, minWinterFood = Infinity, minWinterFire = Infinity;
  let minHealth = 100, minHappy = 100, winterColdSec = 0, winterStarveSec = 0;
  const eventCounts = {};
  const seenEvents = new Set();
  const yearRows = [];
  let lastYear = sim.year;
  let prevDeliveries = { ...sim.deliveries };
  let totalOrdinaryTripsUnits = 0;

  const totalTicks = Math.round(YEARS * 360 / DT);
  for (let tick = 0; tick < totalTicks; tick++) {
    const t = tick * DT;
    if (tick % (DECISION_EVERY / DT) === 0) {
      const o = api.observe();
      plan(t, o);
      for (const ev of o.events || []) {
        const key = ev.t + ':' + ev.type + ':' + ev.season + ':' + ev.year;
        if (!seenEvents.has(key)) { seenEvents.add(key); eventCounts[ev.type] = (eventCounts[ev.type] || 0) + 1; }
      }
      if (tick > 0 && (o.year !== lastYear || tick === totalTicks - 1)) {
        yearRows.push({ year: o.year, pop: o.population.count, food: o.resources.food, wood: o.resources.wood, firewood: o.firewood.housingStock, health: o.population.health, happiness: o.population.happiness, storage: o.storage.utilization });
        lastYear = o.year;
      }
    }
    sim.stepWorld(DT);

    // 施工木材交付量：按工地 materialsDelivered 正增量精确统计（不依赖采样命中）
    for (const b of sim.buildings) {
      const prev = prevDelivered.get(b.id) ?? 0;
      const cur = Number(b.materialsDelivered) || 0;
      if (cur > prev) constructionDeliveredUnits += cur - prev;
      prevDelivered.set(b.id, cur);
    }

    // 逐 tick 统计村民状态时间（秒）与状态切换趟数
    for (const v of sim.villagers) {
      const st = v.state || 'none';
      stateSeconds[st] = (stateSeconds[st] || 0) + DT;
      totalVillagerSeconds += DT;
      const key = v.id ?? v;
      const prev = prevState.get(key);
      if (prev === 'toSupply' && st === 'toSite') {
        constructionTripCount++;
        const amt = Number(v.carryAmount) || 0;
        if (amt > 0) { constructionTripLoads.push(amt); constructionTripUnits += amt; }
      }
      prevState.set(key, st);
    }

    const rs = sim.resources;
    const food = rs.food, fire = rs.firewood ?? 0;
    minFood = Math.min(minFood, food); minFire = Math.min(minFire, fire);
    minHealth = Math.min(minHealth, rs.health ?? 85); minHappy = Math.min(minHappy, rs.happiness ?? 85);
    if (sim.seasonIndex === 3) {
      minWinterFood = Math.min(minWinterFood, food); minWinterFire = Math.min(minWinterFire, fire);
      const wb = sim.p2.wellbeing.targets();
      if (!wb.warm) winterColdSec += DT;
      if (wb.starving) winterStarveSec += DT;
    }
  }

  const finalO = api.observe();
  // 最终年末行（如果循环末恰好未触发）
  if (!yearRows.length || yearRows[yearRows.length - 1].year !== finalO.year) {
    yearRows.push({ year: finalO.year, pop: finalO.population.count, food: finalO.resources.food, wood: finalO.resources.wood, firewood: finalO.firewood.housingStock, health: finalO.population.health, happiness: finalO.population.happiness, storage: finalO.storage.utilization });
  }

  const ordinaryTrips = trips.filter(x => x.kind !== 'wood-site');
  const ordinaryDeliveries = deliveries;
  const ordinaryDeliveredUnits = ordinaryDeliveries.reduce((s, d) => s + d.amount, 0);
  const totalTransportDeliveredUnits = ordinaryDeliveredUnits + constructionDeliveredUnits;
  const ordinaryTransportSeconds = (stateSeconds.toPickup || 0) + (stateSeconds.return || 0);
  const constructionTransportSeconds = (stateSeconds.toSupply || 0) + (stateSeconds.toSite || 0);
  const totalTransportSeconds = ordinaryTransportSeconds + constructionTransportSeconds;
  const productionWorkSeconds = stateSeconds.working || 0;
  const idleSeconds = stateSeconds.idle || 0;
  const pctOfVillagerTime = sec => totalVillagerSeconds > 0 ? +(100 * sec / totalVillagerSeconds).toFixed(1) : 0;
  const deliveryTotals = {};
  for (const d of deliveries) deliveryTotals[d.kind] = (deliveryTotals[d.kind] || 0) + d.amount;
  const tripsByKind = {};
  for (const tr of trips) {
    const k = tripsByKind[tr.kind] ??= { trips: 0, units: 0, splitTrips: 0, loads: [] };
    k.trips++; k.units += tr.amount; if (tr.split) k.splitTrips++; k.loads.push(tr.amount);
  }
  const tripKindSummary = Object.fromEntries(Object.entries(tripsByKind).map(([k, v]) => [k, { trips: v.trips, units: round(v.units, 1), splitTrips: v.splitTrips, avgLoad: round(avg(v.loads), 2), maxLoad: round(Math.max(...v.loads), 2) }]));
  const ok = finalO.population.count === 11 && !eventCounts.food_empty && !eventCounts.firewood_empty_winter && !eventCounts.villager_left;

  return {
    seed, cap, years: YEARS, timeSeconds: round(totalTicks * DT, 0),
    challengeOk: ok,
    final: {
      pop: finalO.population.count, cap: finalO.population.cap, food: round(finalO.resources.food), wood: round(finalO.resources.wood),
      firewood: round(finalO.firewood.housingStock), tools: round(finalO.tools.stock), storageUtil: round(finalO.storage.utilization, 3),
      health: round(finalO.population.health), happiness: round(finalO.population.happiness),
    },
    transport: {
      ordinaryTrips: trips.length, ordinaryTripUnits: round(trips.reduce((s, x) => s + x.amount, 0), 1),
      ordinaryDeliveredUnits: round(ordinaryDeliveredUnits, 1), constructionTrips: constructionTripCount, constructionTripUnits: round(constructionTripUnits, 1),
      constructionDeliveredUnits: round(constructionDeliveredUnits, 1), successfulDeliveredUnits: round(totalTransportDeliveredUnits, 1),
      transportWorkSeconds: round(totalTransportSeconds, 1), ordinaryTransportSeconds: round(ordinaryTransportSeconds, 1), constructionTransportSeconds: round(constructionTransportSeconds, 1),
      E_transport_units_per_sec: totalTransportSeconds > 0 ? +(totalTransportDeliveredUnits / totalTransportSeconds).toFixed(3) : 0,
      E_transport_ordinary_units_per_sec: ordinaryTransportSeconds > 0 ? +(ordinaryDeliveredUnits / ordinaryTransportSeconds).toFixed(3) : 0,
      ordinaryLoadAvg: round(avg(trips.map(x => x.amount)), 2), ordinaryLoadMax: round(Math.max(0, ...trips.map(x => x.amount)), 2),
      ordinaryTripsPerDelivered100: ordinaryDeliveredUnits > 0 ? +(100 * trips.length / ordinaryDeliveredUnits).toFixed(1) : 0,
    },
    timeSharePct: {
      haulerPickup: pctOfVillagerTime(stateSeconds.toPickup || 0), haulerReturn: pctOfVillagerTime(stateSeconds.return || 0),
      transportOrdinaryTotal: pctOfVillagerTime(ordinaryTransportSeconds), transportConstructionTotal: pctOfVillagerTime(constructionTransportSeconds),
      transportAllTotal: pctOfVillagerTime(totalTransportSeconds), productionWork: pctOfVillagerTime(productionWorkSeconds),
      constructionBuilding: pctOfVillagerTime(stateSeconds.building || 0), idle: pctOfVillagerTime(idleSeconds),
    },
    productionWorkSeconds: round(productionWorkSeconds, 1),
    idleSeconds: round(idleSeconds, 1),
    totalVillagerSeconds: round(totalVillagerSeconds, 1),
    pickupWaits: { n: pickupWaits.length, avgSec: round(avg(pickupWaits.map(x => x.wait)), 1), medianSec: round(median(pickupWaits.map(x => x.wait)), 1), p90Sec: round(quantile(pickupWaits.map(x => x.wait), 0.9), 1) },
    requeueWaits: { n: requeueWaits.length, avgSec: round(avg(requeueWaits.map(x => x.wait)), 1), medianSec: round(median(requeueWaits.map(x => x.wait)), 1), p90Sec: round(quantile(requeueWaits.map(x => x.wait), 0.9), 1) },
    tripsByKind: tripKindSummary,
    winter: { minFood: round(minWinterFood === Infinity ? 0 : minWinterFood), minFirewood: round(minWinterFire === Infinity ? 0 : minWinterFire), coldSec: round(winterColdSec, 1), starveSec: round(winterStarveSec, 1) },
    overallMin: { food: round(minFood), firewood: round(minFire), health: round(minHealth), happiness: round(minHappy) },
    eventCounts, yearRows: yearRows.map(y => ({ ...y, food: round(y.food), wood: round(y.wood), firewood: round(y.firewood), storage: round(y.storage, 3) })),
  };
}

const results = [];
for (const cap of caps) for (const seed of seeds) results.push(run(seed, cap));

if (JSON_OUT) console.log(JSON.stringify(results, null, 2));
else {
  console.log('=== 阶段 B：普通搬运载荷上限隔离实验（C=6/4/2；生产规则不变）===');
  for (const r of results) {
    console.log(`\nC=${r.cap} · 种子 ${r.seed} · 五年挑战 ${r.challengeOk ? '完成' : '未达标'} · 终局人口 ${r.final.pop}/${r.final.cap} · 健康 ${r.final.health} 幸福 ${r.final.happiness} · 粮 ${r.final.food} 木 ${r.final.wood} 柴 ${r.final.firewood} 工具 ${r.final.tools} 仓容 ${Math.round(r.final.storageUtil * 100)}%`);
    console.log(`  总搬运次数：普通 ${r.transport.ordinaryTrips} 趟（交付 ${r.transport.ordinaryDeliveredUnits} 单位，avg ${r.transport.ordinaryLoadAvg}/max ${r.transport.ordinaryLoadMax}，每百单位 ${r.transport.ordinaryTripsPerDelivered100} 趟）· 施工木 ${r.transport.constructionTrips} 趟（${r.transport.constructionDeliveredUnits} 单位）`);
    console.log(`  搬运时间占比：普通 ${r.timeSharePct.transportOrdinaryTotal}%（去程 ${r.timeSharePct.haulerPickup}% + 回程 ${r.timeSharePct.haulerReturn}%）· 施工供木 ${r.timeSharePct.transportConstructionTotal}% · 合计 ${r.timeSharePct.transportAllTotal}% · 生产有效工时 ${r.productionWorkSeconds}s（${r.timeSharePct.productionWork}%）· 空闲 ${r.timeSharePct.idle}%`);
    console.log(`  E_transport = ${r.transport.E_transport_units_per_sec} 单位/村民秒（全口径 ${r.transport.successfulDeliveredUnits}/${r.transport.transportWorkSeconds}s；普通口径 ${r.transport.E_transport_ordinary_units_per_sec}）`);
    console.log(`  批次等待：首次认领 avg ${r.pickupWaits.avgSec}s / med ${r.pickupWaits.medianSec}s / p90 ${r.pickupWaits.p90Sec}s · 拆分剩余再次认领 n=${r.requeueWaits.n} avg ${r.requeueWaits.avgSec}s / med ${r.requeueWaits.medianSec}s / p90 ${r.requeueWaits.p90Sec}s`);
    console.log(`  冬季：最低粮 ${r.winter.minFood} · 最低柴 ${r.winter.minFirewood} · 受冻 ${r.winter.coldSec}s · 挨饿 ${r.winter.starveSec}s · 总最低粮 ${r.overallMin.food} · 最低健康 ${r.overallMin.health} · 事件 ${JSON.stringify(r.eventCounts)}`);
    console.log(`  按物资：${Object.entries(r.tripsByKind).map(([k, v]) => `${k} ${v.trips}趟/${v.units}单位(split ${v.splitTrips}, avg ${v.avgLoad}/max ${v.maxLoad})`).join(' · ')}`);
  }
}
