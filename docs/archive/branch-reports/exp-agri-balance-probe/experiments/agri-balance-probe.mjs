// 农业产出平衡隔离探针（实验分支，不改生产 src/）
// 变量：大麦单田产量 6/5/4/3（采集保持3/周期）；采集每周期产出 3/2/1/0（大麦保持6）。
// 公共条件：工具20、固定农职开启、农民可跨岗搬运；建造路线与上一轮劳动力实验 A 组一致。
// 用法：node build.mjs && node experiments/agri-balance-probe.mjs [--seeds=11,23,37] [--years=5] [--json]
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');
const args = process.argv.slice(2);
const seeds = (args.find(a => a.startsWith('--seeds='))?.slice(8) || '11,23,37').split(',').map(Number);
const YEARS = Number(args.find(a => a.startsWith('--years='))?.slice(8) || 5);
const JSON_OUT = args.includes('--json');
const DT = 0.05;
const DECISION_EVERY = 15;
const TRANSPORT = new Set(['toPickup', 'return', 'toSupply', 'toSite']);
const OTHER_WORK = new Set(['building', 'clearingSite', 'workingRock']);

const HOOK = `
let __harvestRecorder=null,__frostRecorder=null,__foodReq=0,__foodTook=0,__foodAddedByKind={};
let __gatherYield=3;
function setBarleyYield(y){cropDefinitions.barley.yield=Number(y)}
function setGatherYield(n){__gatherYield=Number(n)}
function setAutoFarm(on){
 resources.autoFarm=!!on;
 if(resources.autoFarm){
  for(const v of villagers)if(isField(v.job)&&['toWork','working'].includes(v.state))v.farmPost=v.job;
 }
 if(typeof reconcileFarmCrews==='function')reconcileFarmCrews();
}
function setTools(n){resources.tools=n;resources.toolWear=0}
function setLabRecorders(r){__harvestRecorder=r.harvest||null;__frostRecorder=r.frost||null;__foodReq=0;__foodTook=0;__foodAddedByKind={}}
const __labOrigDropGoods=dropGoods;
dropGoods=function(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){
 const r=__labOrigDropGoods(v,b,kind,amount,leather,clearing,keepWorker,foodKind);
 if(__harvestRecorder&&typeof isField==='function'&&isField(b))__harvestRecorder({kind,amount,foodKind,year,seasonIndex,t:gameTime});
 return r;
};
const __labOrigFrost=frostFields;
frostFields=function(){const lost=__labOrigFrost();__frostRecorder?.(lost);return lost};
const __labOrigFoodAdd=p2.food.add,__labOrigFoodConsume=p2.food.consume;
p2.food.add=function(kind,amt){const gain=__labOrigFoodAdd(kind,amt);__foodAddedByKind[kind||'food']=(__foodAddedByKind[kind||'food']||0)+gain;return gain};
p2.food.consume=function(amt,reason){__foodReq+=Math.max(0,Number(amt)||0);const took=__labOrigFoodConsume(amt,reason);__foodTook+=took;return took};
function getFoodStats(){return {requested:__foodReq,consumed:__foodTook,addedByKind:Object.assign({},__foodAddedByKind)}}
function __probeGatherWork(v,b){
 if(!gatherForestOk(b)){releaseVillager(v);message('采集小屋附近的森林已被砍光，请保留森林或迁建。');return false}
 if(__gatherYield<=0){releaseVillager(v);return false}
 const got=forageConsume(v,b,__gatherYield*p2.yieldMult(v,b));
 if(got>1e-7){dropGoods(v,b,'food',got);return true}
 releaseVillager(v);return false;
}
p2.jobs.gather.work=__probeGatherWork;
globalThis.__sim={
 get api(){return globalThis.GameAPI},
 get resources(){return resources},get villagers(){return villagers},
 get p2(){return p2},get gameTime(){return gameTime},get year(){return year},get seasonIndex(){return seasonIndex},
 setBarleyYield,setGatherYield,setAutoFarm,setTools,setLabRecorders,getFoodStats,isField,stepWorld,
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

function boot(seed) {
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'tianyuan-agri-probe.js' }).runInContext(sandbox);
  const sim = sandbox.__sim;
  if (!sim || !sim.api) throw new Error('构建产物中未找到 GameAPI；请先执行 node build.mjs');
  return { sim, api: sim.api };
}

const round = (v, d = 1) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;
const VARIANTS = [
  { key: 'C', label: '对照：大麦产量6 + 采集3/周期', barley: 6, gather: 3 },
  { key: 'F5', label: '大麦产量5 + 采集3/周期', barley: 5, gather: 3 },
  { key: 'F4', label: '大麦产量4 + 采集3/周期', barley: 4, gather: 3 },
  { key: 'F3', label: '大麦产量3 + 采集3/周期', barley: 3, gather: 3 },
  { key: 'G2', label: '大麦产量6 + 采集2/周期', barley: 6, gather: 2 },
  { key: 'G1', label: '大麦产量6 + 采集1/周期', barley: 6, gather: 1 },
  { key: 'G0', label: '大麦产量6 + 采集0/周期（关闭采集产出）', barley: 6, gather: 0 },
];

function run(seed, variant) {
  const { sim, api } = boot(seed);
  sim.setAutoFarm(true);
  sim.setTools(20);
  sim.setBarleyYield(variant.barley);
  sim.setGatherYield(variant.gather);
  const harvests = [], frostLosses = [];
  sim.setLabRecorders({ harvest: h => harvests.push(h), frost: lost => frostLosses.push({ t: sim.gameTime, year: sim.year, lost }) });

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
  let farmerAvailableSeconds = 0, farmerFieldWorkSeconds = 0, farmerHaulSeconds = 0, farmerOtherWorkSeconds = 0, farmerIdleSeconds = 0;
  let farmWorkSeconds = 0, nonFarmProductionSeconds = 0, haulSeconds = 0;
  let minFood = Infinity, minFire = Infinity, minWinterFood = Infinity, minWinterFire = Infinity;
  let minHealth = 100, minHappy = 100, winterColdSec = 0, winterStarveSec = 0;
  const eventCounts = {}, seenEvents = new Set();
  let toolPostsSum = 0, toolEtaSum = 0, toolSamples = 0, toolEtaMin = 1;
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
    }
    sim.stepWorld(DT);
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
    for (const v of sim.villagers) {
      const st = v.state || 'none';
      stateSeconds[st] = (stateSeconds[st] || 0) + DT;
      totalVillagerSeconds += DT;
      const isFarmer = !!v.farmPost;
      const inTransport = TRANSPORT.has(st);
      const fieldWorking = st === 'working' && v.job && sim.isField(v.job);
      const otherProdWorking = st === 'working' && v.job && !sim.isField(v.job);
      if (inTransport) haulSeconds += DT;
      if (fieldWorking) farmWorkSeconds += DT;
      if (otherProdWorking) nonFarmProductionSeconds += DT;
      if (isFarmer) {
        farmerAvailableSeconds += DT;
        if (fieldWorking) farmerFieldWorkSeconds += DT;
        if (inTransport) farmerHaulSeconds += DT;
        else if (otherProdWorking || OTHER_WORK.has(st)) farmerOtherWorkSeconds += DT;
        else if (st === 'idle') farmerIdleSeconds += DT;
      }
    }
    if (tick % 20 === 0) {
      const posts = sim.p2.tools.posts(), eta = sim.p2.tools.mult();
      toolPostsSum += posts; toolEtaSum += eta; toolSamples++; toolEtaMin = Math.min(toolEtaMin, eta);
    }
  }
  const finalO = api.observe();
  const foodStats = sim.getFoodStats();
  const harvestTotal = harvests.reduce((s, h) => s + h.amount, 0);
  const harvestByKind = {};
  for (const h of harvests) harvestByKind[h.kind] = (harvestByKind[h.kind] || 0) + h.amount;
  const frostLostBeds = frostLosses.reduce((s, f) => s + (f.lost || 0), 0);
  const foodAddedTotal = Object.values(foodStats.addedByKind).reduce((s, v) => s + v, 0);
  const pct = sec => totalVillagerSeconds > 0 ? +(100 * sec / totalVillagerSeconds).toFixed(1) : 0;
  const ok = finalO.population.count === 11 && !eventCounts.food_empty && !eventCounts.firewood_empty_winter && !eventCounts.villager_left;

  return {
    seed, variant: variant.key, label: variant.label, barleyYield: variant.barley, gatherYield: variant.gather,
    challengeOk: ok,
    final: {
      pop: finalO.population.count, cap: finalO.population.cap, food: round(finalO.resources.food), wood: round(finalO.resources.wood),
      firewood: round(finalO.firewood?.housingStock ?? finalO.firewood), tools: round(finalO.tools.stock), health: round(finalO.population.health),
      happiness: round(finalO.population.happiness), storageUtil: round(finalO.storage.utilization, 3),
    },
    labor: {
      R_haul: totalVillagerSeconds > 0 ? +(haulSeconds / totalVillagerSeconds).toFixed(4) : 0,
      idle_pct: pct(stateSeconds.idle || 0),
      farmWorkSeconds: round(farmWorkSeconds, 1), farmWork_pct: pct(farmWorkSeconds),
      nonFarmProductionSeconds: round(nonFarmProductionSeconds, 1), nonFarmProduction_pct: pct(nonFarmProductionSeconds),
      farmerAvailableSeconds: round(farmerAvailableSeconds, 1),
      farmerFieldWorkSeconds: round(farmerFieldWorkSeconds, 1),
      farmerHaulSeconds: round(farmerHaulSeconds, 1),
      R_farmer: farmerAvailableSeconds > 0 ? +(farmerFieldWorkSeconds / farmerAvailableSeconds).toFixed(4) : null,
      avgFarmerCount: +(farmerAvailableSeconds / (YEARS * 360)).toFixed(2),
    },
    agriculture: {
      harvestTotalUnits: round(harvestTotal, 1), harvestByKind: Object.fromEntries(Object.entries(harvestByKind).map(([k, v]) => [k, round(v, 1)])),
      harvestPerYear: round(harvestTotal / YEARS, 1),
      harvestPerFarmerYear: farmerAvailableSeconds > 0 ? round(harvestTotal * 360 / farmerAvailableSeconds, 1) : null,
      harvestPerVillagerYear: totalVillagerSeconds > 0 ? round(harvestTotal * 360 / totalVillagerSeconds, 1) : null,
      frostLostBeds: round(frostLostBeds, 1),
    },
    food: {
      addedTotal: round(foodAddedTotal, 1),
      addedByKind: Object.fromEntries(Object.entries(foodStats.addedByKind).map(([k, v]) => [k, round(v, 1)])),
      addedPerYear: round(foodAddedTotal / YEARS, 1),
      consumed: round(foodStats.consumed, 1), requested: round(foodStats.requested, 1),
      shortfall: round(Math.max(0, foodStats.requested - foodStats.consumed), 1),
      finalTypes: Object.fromEntries(Object.entries(sim.resources.foodTypes || {}).map(([k, v]) => [k, round(v, 1)])),
    },
    tools: {
      postsAvg: toolSamples ? +(toolPostsSum / toolSamples).toFixed(2) : 0,
      etaAvg: toolSamples ? +(toolEtaSum / toolSamples).toFixed(3) : 1, etaMin: +toolEtaMin.toFixed(3),
      final: round(finalO.tools.stock),
    },
    winter: { minFood: round(minWinterFood === Infinity ? 0 : minWinterFood), minFirewood: round(minWinterFire === Infinity ? 0 : minWinterFire), coldSec: round(winterColdSec, 1), starveSec: round(winterStarveSec, 1) },
    overallMin: { food: round(minFood), firewood: round(minFire), health: round(minHealth), happiness: round(minHappy) },
    eventCounts,
  };
}

const results = [];
for (const v of VARIANTS) for (const seed of seeds) results.push(run(seed, v));

if (JSON_OUT) console.log(JSON.stringify(results, null, 2));
else {
  console.log('=== 农业产出平衡隔离探针（对照：工具20、固定农职、大麦6 + 采集3；每次只改一个变量）===');
  for (const v of VARIANTS) {
    const rs = results.filter(r => r.variant === v.key);
    const avg = fn => rs.reduce((s, r) => s + fn(r), 0) / rs.length;
    console.log(`\n[${v.key}] ${v.label} · ${rs.length} 种子 · 五年窄判定 ${rs.filter(r => r.challengeOk).length}/${rs.length}`);
    console.log(`  终局人口 ${avg(r => r.final.pop)}/${avg(r => r.final.cap)} 健康 ${avg(r => r.final.health)} 幸福 ${avg(r => r.final.happiness)} 存粮 ${avg(r => r.final.food)} 仓容 ${Math.round(avg(r => r.final.storageUtil) * 100)}% 工具 ${avg(r => r.final.tools)}`);
    console.log(`  劳动力：R_haul=${avg(r => r.labor.R_haul).toFixed(3)} · 空闲 ${avg(r => r.labor.idle_pct)}% · 农事 ${avg(r => r.labor.farmWorkSeconds)}s/${avg(r => r.labor.farmWork_pct)}% · 非农生产 ${avg(r => r.labor.nonFarmProductionSeconds)}s/${avg(r => r.labor.nonFarmProduction_pct)}% · 平均农民 ${avg(r => r.labor.avgFarmerCount)} · R_farmer=${avg(r => r.labor.R_farmer ?? 0).toFixed(3)}`);
    console.log(`  农田：原粮 ${avg(r => r.agriculture.harvestPerYear)}/年（总 ${avg(r => r.agriculture.harvestTotalUnits)}，${JSON.stringify(rs[0].agriculture.harvestByKind)}）· 每农民年 ${avg(r => r.agriculture.harvestPerFarmerYear ?? 0)} · 每村民年 ${avg(r => r.agriculture.harvestPerVillagerYear)} · 霜损 ${avg(r => r.agriculture.frostLostBeds)} 畦`);
    const kinds = ['grain', 'vegetable', 'fruit', 'protein'];
    console.log(`  食物：新增 ${avg(r => r.food.addedPerYear)}/年（${kinds.map(k => `${k}=${avg(r => (r.food.addedByKind[k] || 0)) / 5}`).join(' · ')}）· 实际消耗 ${avg(r => r.food.consumed / 5)}/年 · 需求缺口 ${rs.reduce((s, r) => s + r.food.shortfall, 0)}`);
    console.log(`  冬季：最低粮 ${avg(r => r.winter.minFood)} · 最低柴 ${avg(r => r.winter.minFirewood)} · 受冻 ${avg(r => r.winter.coldSec)}s · 挨饿 ${avg(r => r.winter.starveSec)}s · 局内最低健康 ${rs.reduce((m, r) => Math.min(m, r.overallMin.health), 100)} · 事件 ${JSON.stringify(rs.reduce((acc, r) => { for (const [k, n] of Object.entries(r.eventCounts)) if (['food_empty', 'food_short', 'food_low', 'health_critical', 'villager_left', 'firewood_empty_winter'].includes(k)) acc[k] = (acc[k] || 0) + n; return acc; }, {}))}`);
  }
}
