// 劳动力供给弹性 2×2 隔离实验（实验分支探针，不改生产 src/）
// 变量：起始工具 20 / 5；固定农职(农民)是否允许跨岗位搬运（允许/不允许）。
// 用法：node build.mjs && node experiments/labor-supply-elasticity.mjs [--seeds=11,23,37] [--years=5] [--json] [--default-ref]
// 说明：最新主线 fresh boot 的 resources.autoFarm 默认为关闭；只有打开“固定农职”后 farmerTasks 才生效。
// 为形成可辨识的“农民”身份，2×2 四组统一打开固定农职(autoFarm=true)，仅比较 C/D 的农民搬运开关。
// --default-ref 额外跑一组“固定农职关闭 + 工具20”作为当前默认模式参照，不计入 2×2。
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url), 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');
const args = process.argv.slice(2);
const seeds = (args.find(a => a.startsWith('--seeds='))?.slice(8) || '11,23,37').split(',').map(Number);
const YEARS = Number(args.find(a => a.startsWith('--years='))?.slice(8) || 5);
const JSON_OUT = args.includes('--json');
const WITH_DEFAULT_REF = args.includes('--default-ref');
const DT = 0.05;
const DECISION_EVERY = 15;
const TOOL_SAMPLE_TICKS = 20; // 1s 采样一次工具覆盖/效率

const HOOK = `
let __farmerNoHaul=false,__harvestRecorder=null,__frostRecorder=null,__foodReq=0,__foodTook=0,__foodAddedByKind={};
function setFarmerNoHaul(on){__farmerNoHaul=!!on}
function setAutoFarm(on){
 resources.autoFarm=!!on;
 if(resources.autoFarm){
  for(const v of villagers)if(isField(v.job)&&['toWork','working'].includes(v.state))v.farmPost=v.job;
 }
 if(typeof reconcileFarmCrews==='function')reconcileFarmCrews();
}
function setTools(n){resources.tools=n;resources.toolWear=0}
function setLabRecorders(r){__harvestRecorder=r.harvest||null;__frostRecorder=r.frost||null;__foodReq=0;__foodTook=0;__foodAddedByKind={}}
const __labOrigFoodAdd=p2.food.add,__labOrigFoodConsume=p2.food.consume;
p2.food.add=function(kind,amt){const gain=__labOrigFoodAdd(kind,amt);__foodAddedByKind[kind||'food']=(__foodAddedByKind[kind||'food']||0)+gain;return gain};
p2.food.consume=function(amt,reason){__foodReq+=Math.max(0,Number(amt)||0);const took=__labOrigFoodConsume(amt,reason);__foodTook+=took;return took};
function getFoodStats(){return {requested:__foodReq,consumed:__foodTook,addedByKind:Object.assign({},__foodAddedByKind)}}
const __labOrigDropGoods=dropGoods;
dropGoods=function(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){
 const r=__labOrigDropGoods(v,b,kind,amount,leather,clearing,keepWorker,foodKind);
 if(__harvestRecorder&&typeof isField==='function'&&isField(b))__harvestRecorder({kind,amount,foodKind,year,seasonIndex,t:gameTime});
 return r;
};
const __labOrigFrost=frostFields;
frostFields=function(){const lost=__labOrigFrost();__frostRecorder?.(lost);return lost};
const __labTransportKeys=['mill','refill','urgent','supply','haul','heating'];
const __labOrigOffers={};
for(const k of __labTransportKeys){__labOrigOffers[k]=taskOffers[k];taskOffers[k]=(v,b,t)=> (__farmerNoHaul&&resources.autoFarm&&v.farmPost)?false:__labOrigOffers[k](v,b,t);}
const __labOrigSiteSupply=offerSiteSupply;
offerSiteSupply=function(v,sites){if(__farmerNoHaul&&resources.autoFarm&&v.farmPost)return false;return __labOrigSiteSupply(v,sites)};
globalThis.__sim={
 get api(){return globalThis.GameAPI},
 get resources(){return resources},get buildings(){return buildings},get villagers(){return villagers},
 get grid(){return grid},get deliveries(){return deliveries},get gameTime(){return gameTime},
 get year(){return year},get seasonIndex(){return seasonIndex},get seasonTime(){return seasonTime},
 get p2(){return p2},get groundLots(){return groundLots},get popCap(){return popCap},get foodCap(){return foodCap},
 setFarmerNoHaul,setAutoFarm,setTools,setLabRecorders,getFoodStats,isField,stepWorld,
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'tianyuan-labor-probe.js' }).runInContext(sandbox);
  const sim = sandbox.__sim;
  if (!sim || !sim.api) throw new Error('构建产物中未找到 GameAPI；请先执行 node build.mjs');
  return { sim, api: sim.api };
}

const round = (v, d = 1) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;
const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;

const VARIANTS = [
  { key: 'A', label: 'A 对照：工具20 + 允许农民搬运', tools: 20, farmerNoHaul: false, autoFarm: true },
  { key: 'B', label: 'B 工具5 + 允许农民搬运', tools: 5, farmerNoHaul: false, autoFarm: true },
  { key: 'C', label: 'C 工具20 + 不允许农民搬运', tools: 20, farmerNoHaul: true, autoFarm: true },
  { key: 'D', label: 'D 工具5 + 不允许农民搬运', tools: 5, farmerNoHaul: true, autoFarm: true },
];
if (WITH_DEFAULT_REF) VARIANTS.push({ key: 'R', label: '参照 R：默认模式(固定农职关) + 工具20', tools: 20, farmerNoHaul: false, autoFarm: false });

function run(seed, variant) {
  const { sim, api } = boot(seed);
  sim.setAutoFarm(variant.autoFarm);
  sim.setFarmerNoHaul(variant.farmerNoHaul);
  sim.setTools(variant.tools);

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
  let farmWorkSeconds = 0, nonFarmProductionSeconds = 0, haulSeconds = 0, haulOrdinarySeconds = 0;
  const TRANSPORT = new Set(['toPickup', 'return', 'toSupply', 'toSite']);
  const OTHER_WORK = new Set(['building', 'clearingSite', 'workingRock']);
  let minFood = Infinity, minFire = Infinity, minWinterFood = Infinity, minWinterFire = Infinity;
  let minHealth = 100, minHappy = 100, winterColdSec = 0, winterStarveSec = 0;
  const eventCounts = {}, seenEvents = new Set();
  let lastYear = sim.year;
  let toolPostsSum = 0, toolEtaSum = 0, toolRatioSum = 0, toolSamples = 0, toolEtaMin = 1, toolRatioMin = 1, toolShortSeconds = 0;
  let toolPostsMax = 0;
  let popSampleSum = 0, popSamples = 0;
  const minToolsSeen = { tools: variant.tools };

  const totalTicks = Math.round(YEARS * 360 / DT);
  const yearHarvest = {};
  for (let tick = 0; tick < totalTicks; tick++) {
    const t = tick * DT;
    if (tick % (DECISION_EVERY / DT) === 0) {
      const o = api.observe();
      plan(t, o);
      for (const ev of o.events || []) {
        const key = ev.t + ':' + ev.type + ':' + ev.season + ':' + ev.year;
        if (!seenEvents.has(key)) { seenEvents.add(key); eventCounts[ev.type] = (eventCounts[ev.type] || 0) + 1; }
      }
      lastYear = o.year;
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
      if (inTransport) { haulSeconds += DT; if (st === 'toPickup' || st === 'return') haulOrdinarySeconds += DT; }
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

    if (tick % TOOL_SAMPLE_TICKS === 0) {
      const posts = sim.p2.tools.posts();
      const eta = sim.p2.tools.mult();
      const ratio = posts > 0 ? Math.min(1, (Number(rs.tools) || 0) / posts) : 1;
      toolPostsSum += posts; toolEtaSum += eta; toolRatioSum += ratio; toolSamples++;
      toolEtaMin = Math.min(toolEtaMin, eta); toolRatioMin = Math.min(toolRatioMin, ratio);
      toolPostsMax = Math.max(toolPostsMax, posts);
      if (posts > 0 && rs.tools < posts) toolShortSeconds += TOOL_SAMPLE_TICKS * DT;
      popSampleSum += sim.villagers.length; popSamples++;
    }
  }
  for (const h of harvests) {
    const y = h.year || 1;
    yearHarvest[y] = (yearHarvest[y] || 0) + h.amount;
  }
  const finalO = api.observe();
  const foodStats = sim.getFoodStats();
  const harvestTotal = harvests.reduce((s, h) => s + h.amount, 0);
  const harvestByKind = {};
  const foodAddedByKind = Object.fromEntries(Object.entries(foodStats.addedByKind).map(([k,v])=>[k,round(v,1)]));
  const foodAddedTotal = Object.values(foodStats.addedByKind).reduce((s,v)=>s+v,0);
  for (const h of harvests) harvestByKind[h.kind] = (harvestByKind[h.kind] || 0) + h.amount;
  const frostLostBeds = frostLosses.reduce((s, f) => s + (f.lost || 0), 0);
  const pct = sec => totalVillagerSeconds > 0 ? +(100 * sec / totalVillagerSeconds).toFixed(1) : 0;
  const ok = finalO.population.count === 11 && !eventCounts.food_empty && !eventCounts.firewood_empty_winter && !eventCounts.villager_left;

  return {
    seed, variant: variant.key, label: variant.label, toolsStart: variant.tools, farmerNoHaul: variant.farmerNoHaul, autoFarm: variant.autoFarm,
    challengeOk: ok,
    final: {
      pop: finalO.population.count, cap: finalO.population.cap, food: round(finalO.resources.food), wood: round(finalO.resources.wood),
      firewood: round(finalO.firewood.housingStock), tools: round(finalO.tools.stock), storageUtil: round(finalO.storage.utilization, 3),
      health: round(finalO.population.health), happiness: round(finalO.population.happiness),
    },
    labor: {
      totalVillagerSeconds: round(totalVillagerSeconds, 1),
      haulSeconds: round(haulSeconds, 1), haulOrdinarySeconds: round(haulOrdinarySeconds, 1),
      R_haul: +(haulSeconds / Math.max(1e-9, totalVillagerSeconds)).toFixed(4),
      R_haul_pct: pct(haulSeconds),
      idle_pct: pct(stateSeconds.idle || 0),
      idleSeconds: round(stateSeconds.idle || 0, 1),
      farmWorkSeconds: round(farmWorkSeconds, 1), farmWork_pct: pct(farmWorkSeconds),
      nonFarmProductionSeconds: round(nonFarmProductionSeconds, 1), nonFarmProduction_pct: pct(nonFarmProductionSeconds),
      farmerAvailableSeconds: round(farmerAvailableSeconds, 1),
      farmerFieldWorkSeconds: round(farmerFieldWorkSeconds, 1),
      farmerHaulSeconds: round(farmerHaulSeconds, 1),
      farmerOtherWorkSeconds: round(farmerOtherWorkSeconds, 1),
      farmerIdleSeconds: round(farmerIdleSeconds, 1),
      R_farmer: farmerAvailableSeconds > 0 ? +(farmerFieldWorkSeconds / farmerAvailableSeconds).toFixed(4) : null,
      avgFarmerCount: +(farmerAvailableSeconds / (YEARS * 360)).toFixed(2),
      farmerHaulShareOfFarmerTime: farmerAvailableSeconds > 0 ? +(farmerHaulSeconds / farmerAvailableSeconds).toFixed(4) : null,
      farmerTotalWorkShareOfFarmerTime: farmerAvailableSeconds > 0 ? +((farmerFieldWorkSeconds + farmerOtherWorkSeconds) / farmerAvailableSeconds).toFixed(4) : null,
    },
    food: {
      addedTotal: round(foodAddedTotal, 1), addedByKind: foodAddedByKind,
      consumed: round(foodStats.consumed, 1), requested: round(foodStats.requested, 1),
      shortfall: round(Math.max(0, foodStats.requested - foodStats.consumed), 1),
      finalTypes: Object.fromEntries(Object.entries(sim.resources.foodTypes || {}).map(([k,v])=>[k, round(v, 1)])),
    },
    agriculture: {
      harvestTotalUnits: round(harvestTotal, 1), harvestByKind: Object.fromEntries(Object.entries(harvestByKind).map(([k, v]) => [k, round(v, 1)])),
      harvestPerYear: round(harvestTotal / YEARS, 1),
      harvestPerFarmerYear: farmerAvailableSeconds > 0 ? round(harvestTotal * 360 / farmerAvailableSeconds, 1) : null,
      harvestPerVillagerYear: totalVillagerSeconds > 0 ? round(harvestTotal * 360 / totalVillagerSeconds, 1) : null,
      harvestByYear: Object.fromEntries(Object.entries(yearHarvest).map(([k, v]) => [k, round(v, 1)])),
      frostLostBeds: round(frostLostBeds, 1), frostLosses: frostLosses.map(f => ({ t: round(f.t), lost: f.lost })),
    },
    tools: {
      initial: variant.tools, final: round(finalO.tools.stock), postsMax: toolPostsMax,
      postsAvg: toolSamples ? +(toolPostsSum / toolSamples).toFixed(2) : 0,
      etaAvg: toolSamples ? +(toolEtaSum / toolSamples).toFixed(3) : 1, etaMin: +(toolEtaMin).toFixed(3),
      toolRatioAvg: toolSamples ? +(toolRatioSum / toolSamples).toFixed(3) : 1, toolRatioMin: +toolRatioMin.toFixed(3),
      shortageSeconds: round(toolShortSeconds, 1),
    },
    winter: { minFood: round(minWinterFood === Infinity ? 0 : minWinterFood), minFirewood: round(minWinterFire === Infinity ? 0 : minWinterFire), coldSec: round(winterColdSec, 1), starveSec: round(winterStarveSec, 1) },
    overallMin: { food: round(minFood), firewood: round(minFire), health: round(minHealth), happiness: round(minHappy) },
    eventCounts,
    finalObserved: { pop: finalO.population.count, storageUtil: round(finalO.storage.utilization, 3) },
  };
}

const results = [];
for (const v of VARIANTS) for (const seed of seeds) results.push(run(seed, v));

if (JSON_OUT) console.log(JSON.stringify(results, null, 2));
else {
  console.log('=== 劳动力供给弹性 2×2 隔离实验（工具 20/5 × 固定农职允许/不允许跨岗搬运；生产规则不变）===');
  for (const r of results) {
    console.log(`\n[${r.variant}] ${r.label} · 种子 ${r.seed} · 五年挑战 ${r.challengeOk ? '完成' : '未达标'} · 终局人口 ${r.final.pop}/${r.final.cap} 健康 ${r.final.health} 幸福 ${r.final.happiness} · 粮 ${r.final.food} 木 ${r.final.wood} 柴 ${r.final.firewood} 工具 ${r.final.tools} 仓容 ${Math.round(r.final.storageUtil * 100)}%`);
    console.log(`  劳动力：R_haul=${r.labor.R_haul.toFixed(3)}（搬运 ${r.labor.R_haul_pct}% 村民秒；普通 ${r.labor.haulOrdinarySeconds}s）· 空闲 ${r.labor.idle_pct}% · 农事有效工时 ${r.labor.farmWorkSeconds}s（${r.labor.farmWork_pct}%）· 非农生产 ${r.labor.nonFarmProductionSeconds}s（${r.labor.nonFarmProduction_pct}%）`);
    console.log(`  农民：平均 ${r.labor.avgFarmerCount} 人 · 可用 ${r.labor.farmerAvailableSeconds}s · 农事 ${r.labor.farmerFieldWorkSeconds}s · 搬运 ${r.labor.farmerHaulSeconds}s · 其他 ${r.labor.farmerOtherWorkSeconds}s · 空闲 ${r.labor.farmerIdleSeconds}s · R_farmer=${r.labor.R_farmer == null ? 'N/A' : r.labor.R_farmer.toFixed(3)} · 农民搬运占比 ${r.labor.farmerHaulShareOfFarmerTime == null ? 'N/A' : (r.labor.farmerHaulShareOfFarmerTime * 100).toFixed(1) + '%'}`);
    console.log(`  食物账：新增合计 ${r.food.addedTotal}（${JSON.stringify(r.food.addedByKind)}）· 实际消耗 ${r.food.consumed}/需求 ${r.food.requested}（缺口 ${r.food.shortfall}）· 终局品类 ${JSON.stringify(r.food.finalTypes)}`);
    console.log(`  农业：总收获 ${r.agriculture.harvestTotalUnits}（${JSON.stringify(r.agriculture.harvestByKind)}）· 年均 ${r.agriculture.harvestPerYear} · 每农民年 ${r.agriculture.harvestPerFarmerYear} · 每村民年 ${r.agriculture.harvestPerVillagerYear} · 霜冻/未收损失 ${r.agriculture.frostLostBeds} 畦`);
    console.log(`  工具：起始 ${r.tools.initial} → 终局 ${r.tools.final} · 平均岗位 ${r.tools.postsAvg}/max ${r.tools.postsMax} · η 平均 ${r.tools.etaAvg}/最低 ${r.tools.etaMin} · 覆盖率最低 ${r.tools.toolRatioMin} · 工具不足 ${r.tools.shortageSeconds}s`);
    console.log(`  冬季：最低粮 ${r.winter.minFood} · 最低柴 ${r.winter.minFirewood} · 受冻 ${r.winter.coldSec}s · 挨饿 ${r.winter.starveSec}s · 全局最低粮 ${r.overallMin.food} · 最低健康 ${r.overallMin.health} · 事件 ${JSON.stringify(r.eventCounts)}`);
  }
}
