// 分料架铁匠铺补料批三方对照实验（研究脚本，不修改生产规则/不修改构建产物）
// 运行：node build.mjs && node experiments/smithy-refill-control.mjs --arm=base|logistics|upgrade --seed=11 --years=5 --out=...
//
// 三臂：
//   base      现行 main 基线：普通铁匠铺单次补料 2 铁矿 + 1 木材（容量 8/2，配方 2/1）。
//   logistics 基础物流改进：通过内存 sourcePatch 让普通铁匠铺（不升级、不付费）单次补料 4 铁矿 + 2 木材。
//   upgrade   现行付费分料架升级：正式 GameAPI upgradeBlacksmith（2 石 + 施工时间），策略在铁匠铺完工且石料足够时执行。
// 所有玩法动作走公开 GameAPI 合法经营；仅用 experimentPatch 记录补料批次/送达耗时，不注入资源。
// 口径：historicalFrontierFixture 普通新世界 v2，seeds 11/23/37，5 年，1s 采样建筑状态。
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const seed = Number(arg('seed', 11));
const years = Number(arg('years', 5));
const out = arg('out', null);
const arm = arg('arm', 'base');
if (!['base', 'logistics', 'upgrade'].includes(arm)) throw new Error('arm 必须是 base|logistics|upgrade');
const END = years * 360;
const INTEREST = new Set(['blacksmith', 'woodcutter', 'tailor', 'lumber']);
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

function run() {
  const bootOpts = { historicalFrontierFixture: true, tutorial: false };
  if (arm === 'logistics') {
    bootOpts.sourcePatch = src => {
      const anchor = "if(type==='blacksmith'&&variant===blacksmithUpgrade.variant&&blacksmithUpgrade.refill[key])return blacksmithUpgrade.refill[key];";
      if (!src.includes(anchor)) throw new Error('logistics sourcePatch anchor missing');
      return src.replace(anchor, "if(type==='blacksmith'&&blacksmithUpgrade.refill[key])return blacksmithUpgrade.refill[key];");
    };
  }
  // 仅观测钩子：记录铁匠铺补料批次（时间、量、在途耗时）与升级动作；不改规则。
  bootOpts.experimentPatch = `
p2.__smithyProbe={lots:[],delivered:[],upgrades:[],supplySec:0};
{
 const __offer=offerBuildingInputLot;
 offerBuildingInputLot=function(v,b,key){
  const lot=__offer.apply(this,arguments);
  if(lot&&b?.type==='blacksmith'){
   p2.__smithyProbe.lots.push({id:lot.id,t:gameTime,key,amount:lot.amount,bid:b.id,workerId:v?.id??null,since:lot.since});
  }
  return lot;
 };
 const __finish=finishLot;
 finishLot=function(v){
  const l=v?.lot;
  if(l&&l.dest?.type==='blacksmith'&&!l.__probeDone){
   const rec=p2.__smithyProbe.lots.find(x=>x.id===l.id);
   if(rec&&rec.deliveredAt==null){
    l.__probeDone=true;
    rec.deliveredAt=gameTime;rec.duration=gameTime-rec.t;rec.deliveredAmount=l.amount;
    p2.__smithyProbe.delivered.push(rec);
    p2.__smithyProbe.supplySec+=gameTime-rec.t;
   }
  }
  return __finish.apply(this,arguments);
 };
}
`;
  const { api, sim } = bootGame(seed, bootOpts);
  const actions = [];
  const counts = {};
  const miles = {};
  const act = (a, why) => {
    const r = api.execute(a);
    const k = a.type + ':' + (a.building || a.tool || '');
    counts[k] = counts[k] || { ok: 0, fail: 0 };
    if (r.ok) counts[k].ok++; else counts[k].fail++;
    actions.push({ t: round(api.observe().time, 1), why, action: a, ok: !!r.ok, err: r.ok ? undefined : (r.error || r.code) });
    return r;
  };

  // ---- per-second building state sampling ----
  const buckets = {}; // type -> { state -> seconds, buildings:Set }
  const sample1s = () => {
    for (const e of api.observe().events || []) { if (e.t > sim.gameTime - 1.01 && e.t <= sim.gameTime) evCount[e.type] = (evCount[e.type] || 0) + 1; }
    for (const b of sim.buildings) {
      if (!b || b.removed || !INTEREST.has(b.type)) continue;
      const bucket = buckets[b.type] ||= { total: 0, states: {}, incompleteSeconds: 0, buildings: new Set(), byBuilding: {} };
      bucket.buildings.add(b.id);
      if (b.progress < 1) { bucket.incompleteSeconds += 1; continue; }
      const st = classify(b);
      sampleInputs(b);
      bucket.total += 1;
      bucket.states[st] = (bucket.states[st] || 0) + 1;
      const bb = bucket.byBuilding[b.id] ||= { states: {}, total: 0 };
      bb.total += 1; bb.states[st] = (bb.states[st] || 0) + 1;
    }
  };

  const workersOf = b => sim.villagers.filter(v => v.job === b);
  const localIn = (b, k) => Math.max(0, Number(b.inputs?.[k]) || 0);
  const incoming = (b, k) => sim.groundLots.filter(l => l.dest === b && l.kind === k).reduce((n, l) => n + (Number(l.amount) || 0), 0);
  const unclaimed = b => sim.groundLots.filter(l => l.fx === b.x && l.fz === b.z && l.source === b.type && !l.worker).length + b.__x || sim.groundLots.filter(l => l.fx === b.x && l.fz === b.z && l.source === b.type && !l.worker).length;
  const fieldLotsOf = b => sim.groundLots.filter(l => l.fx === b.x && l.fz === b.z && l.source === b.type);
  const waitingOut = b => fieldLotsOf(b).filter(l => !l.worker).length;
  const ws = b => workersOf(b);

  const inputSamples = {}; // type -> key -> {n, sum, max, atCap}
  const evCount = {};
  function sampleInputs(b) {
    const capMap = { woodcutter: { wood: 6 }, blacksmith: { ore: 8, wood: 2 }, tailor: { leather: 4 } }[b.type] || {};
    for (const [k, cap] of Object.entries(capMap)) {
      const s = inputSamples[b.type] ||= {};
      const e = s[k] ||= { n: 0, sum: 0, max: 0, atCap: 0, zero: 0 };
      const v = localIn(b, k);
      e.n++; e.sum += v; if (v > e.max) e.max = v; if (v >= cap - 1e-9) e.atCap++; if (v < 1e-9) e.zero++;
    }
  }

  function classify(b) {
    if (b.active === false) return 'inactive';
    const t = b.type;
    const out = waitingOut(b);
    const hasWorker = ws(b).length > 0;
    const v0 = hasWorker ? ws(b)[0] : null;
    const workerState = hasWorker ? (v0.state === 'working' ? (t === 'lumber' ? (v0.planting === false ? 'working:cut' : v0.planting === true ? 'working:plant' : 'working:other') : 'working') : 'workerEnroute:' + (v0.state || 'unknown')) : null;

    if (t === 'woodcutter') {
      const demandDone = sim.productionJobStopped(b) && out < 2;
      if (demandDone) return 'demandDone';
      if (out >= 2) return 'outputFull';
      if (hasWorker) return workerState;
      const need = sim.p2.buildingBuffers.woodcutter.batch;
      if (localIn(b, 'wood') + 1e-9 < need) {
        if (incoming(b, 'wood') > 0) return 'missingWood:inTransit';
        if (sim.resources.wood + 1e-9 < need) return 'missingWood:noStock';
        if (sim.p2.woodPolicy.available() + 1e-9 < need) return 'missingWood:reserved';
        return 'missingWood:notDelivered';
      }
      return 'openNoWorker';
    }
    if (t === 'blacksmith') {
      const tt = sim.productionTargets().tools;
      if (tt.stock + 1e-9 >= tt.target) return 'demandDone';
      if (out >= 2) return 'outputFull';
      if (hasWorker) return workerState;
      if (localIn(b, 'ore') + 1e-9 < 2) {
        if (incoming(b, 'ore') > 0) return 'missingOre:inTransit';
        if (sim.resources.ore + 1e-9 < 2) return 'missingOre:noStock';
        return 'missingOre:notDelivered';
      }
      if (localIn(b, 'wood') + 1e-9 < 1) {
        if (incoming(b, 'wood') > 0) return 'missingWood:inTransit';
        if (sim.resources.wood + 1e-9 < 1) return 'missingWood:noStock';
        if (sim.p2.woodPolicy.available() + 1e-9 < 1) return 'missingWood:reserved';
        return 'missingWood:notDelivered';
      }
      return 'openNoWorker';
    }
    if (t === 'tailor') {
      if (!sim.p2.tailor.needsClothes()) return 'demandDone';
      if (out >= 2) return 'outputFull';
      if (hasWorker) return workerState;
      if (localIn(b, 'leather') + 1e-9 < 2) {
        if (incoming(b, 'leather') > 0) return 'missingLeather:inTransit';
        if (sim.resources.leather + 1e-9 < 2) return 'missingLeather:noStock';
        return 'missingLeather:notDelivered';
      }
      return 'openNoWorker';
    }
    // lumber
    if (hasWorker) return workerState;
    const plan = sim.forestryPlan(b, null, true);
    if (plan.tokens < 1) return 'cutThrottled:tokens';
    if (!plan.cutAllowed) return 'cutThrottled:noAllowedCuts';
    return 'openNoWorker';
  }

  // ---- policy ----
  const count = (o, type, complete = true) => o.buildings.filter(b => b.type === type && (complete ? b.progress >= 1 : b.progress < 1)).length;
  const anyOrdered = (o, type) => o.buildings.some(b => b.type === type);
  const legalRows = () => {
    const m = new Map();
    for (const a of api.legalActions({ sites: false, types: ['build'] }).actions) if (a.type === 'build') m.set(a.building, a);
    return m;
  };
  function tryBuild(type, why) {
    const rows = legalRows();
    const row = rows.get(type);
    if (!row || !row.allowed) return false;
    const spots = api.sites(type, 6);
    if (!spots.length) return false;
    const [x, z, rot = 0] = spots[0];
    return act({ type: 'build', building: type, x, z, rot }, why).ok;
  }
  function buildPlots(n, why) {
    const spots = api.sites('plot', n);
    if (!spots.length) return false;
    return act({ type: 'buildArea', building: 'plot', cells: spots.map(([x, z]) => ({ x, z })), rot: 0 }, why).ok;
  }
  const milestones = {};
  const yearRows = [];
  let lastYear = 0;

  let nextDecide = 0;
  let deciding = true;
  let lastFell = -1e9, lastQuarry = -1e9;
  while (sim.gameTime < END - 1e-6) {
    if (deciding) decide();
    // advance 1s and sample
    const r = api.advance(1);
    if (!r.ok) throw new Error('advance failed ' + r.error);
    sample1s();
    checkMiles();
    const yr = Math.floor(sim.gameTime / 360);
    if (yr !== lastYear) { lastYear = yr; snapshotYear(); }
    deciding = sim.gameTime >= nextDecide - 1e-9;
  }
  snapshotYear();

  function recordMilestone(k, o) { if (!milestones[k]) milestones[k] = { t: round(o.time), pop: o.population.count }; }
  function checkMiles() {
    const d = sim.deliveries;
    const set = (k, cond) => { if (!miles[k] && cond) miles[k] = { t: round(sim.gameTime, 1), pop: sim.villagers.length, wood: round(sim.resources.wood), ore: round(sim.resources.ore), tools: round(sim.resources.tools || 0) }; };
    set('firstTool', d.tools >= 1); set('tools6', d.tools >= 6); set('tools12', d.tools >= 12);
    set('firstFirewood', d.firewood >= 8); set('firstClothes', d.clothes >= 1); set('wood50', d.wood >= 50); set('wood100', d.wood >= 100);
    const o = api.observe();
    set('pop8', o.population.count >= 8); set('pop11', o.population.count >= 11);
    const bs = o.buildings.find(b => b.type === 'blacksmith'); if (bs && bs.progress >= 1) set('blacksmithBuilt', true);
    if (o.buildings.some(b => b.type === 'blacksmith' && b.variant === 'sortingRack')) set('smithyUpgraded', true);
    const tl = o.buildings.find(b => b.type === 'tailor'); if (tl && tl.progress >= 1) set('tailorBuilt', true);
    const lb = o.buildings.find(b => b.type === 'lumber' && b.progress >= 1); if (lb) set('lumberBuilt', true);
  }

  function snapshotYear() {
    const o = api.observe();
    yearRows.push({ t: round(o.time), year: o.year, pop: o.population.count, cap: o.population.cap, health: round(o.population.health, 1),
      food: round(o.resources.food), wood: round(o.resources.wood), stone: round(o.resources.stone), fire: round(o.resources.firewood),
      tools: round(o.tools.stock), ore: round(o.resources.ore), leather: round(o.resources.leather), clothes: round(o.resources.clothes),
      plots: count(o, 'plot'), houses: count(o, 'house'), gather: count(o, 'gather'), hunter: count(o, 'hunter'), lumber: count(o, 'lumber'),
      woodcutter: count(o, 'woodcutter'), mill: count(o, 'mill'), bakery: count(o, 'bakery'), mine: count(o, 'mine'), blacksmith: count(o, 'blacksmith'),
      tailor: count(o, 'tailor'), watch: count(o, 'watch'), bld: o.buildings.filter(b => b.progress >= 1).length,
      dWood: round(sim.deliveries.wood), dTools: round(sim.deliveries.tools), dFire: round(sim.deliveries.firewood), dClothes: round(sim.deliveries.clothes), dLeather: round(sim.deliveries.leather), dOre: round(sim.deliveries.ore), dFood: round(sim.deliveries.food), dFlour: round(sim.deliveries.flour) });
  }

  function decide() {
    nextDecide = sim.gameTime + 2; // decide every 2s
    const o = api.observe();
    const wood = o.resources.wood, stone = o.resources.stone, food = o.resources.food;
    const pop = o.population.count, cap = o.population.cap;
    const idle = o.labor.idle;
    const planned = t => anyOrdered(o, t) && count(o, t, false) > 0;
    const has = t => anyOrdered(o, t);

    // growth & essential milestones
    if (count(o, 'plot') < Math.min(34, pop + 3) && idle >= 1) {
      const want = Math.min(34 - count(o, 'plot'), Math.max(1, idle - 1), pop + 3 - count(o, 'plot'));
      if (want > 0 && buildPlots(want, `plots ${count(o, 'plot')}→需要 ${pop + 3}`)) return;
    }
    if (!has('gather') && wood >= 3) { if (tryBuild('gather', '食物：第 1 座采集小屋')) return; }
    if (!has('hunter') && pop >= 6 && wood >= 4) { if (tryBuild('hunter', '皮革与肉：狩猎小屋')) return; }
    if (!has('woodcutter') && wood >= 4) { if (tryBuild('woodcutter', '木柴：劈柴场')) return; }
    // houses
    const foodOk = o.needs.foodOutlook.safe && food >= 45;
    const fuelOk = o.firewood.coverage >= 1 || o.firewood.shortfall <= 0.01;
    if (pop >= cap - 1 && wood >= 7 && count(o, 'house') < 8 && foodOk) { if (tryBuild('house', `扩床 ${pop}/${cap}`)) return; }

    // second lumber hut after pop grows
    if (count(o, 'lumber') < 2 && pop >= 8 && wood >= 10) { if (tryBuild('lumber', '第 2 座护林小屋')) return; }
    if (count(o, 'lumber') < 3 && pop >= 14 && wood >= 14) { if (tryBuild('lumber', '第 3 座护林小屋')) return; }

    // stone needs for industry
    const want = { mine: 1, blacksmith: 1, watch: 1, mill: 1, bakery: 1 };
    let stoneNeed = 0;
    for (const [t, n] of Object.entries(want)) if (count(o, t) < n) stoneNeed += ({ mine: 5, blacksmith: 5, watch: 5, mill: 4, bakery: 6 })[t];
    if (stone < stoneNeed && sim.gameTime - lastQuarry > 20) {
      const sites = api.clearingSites('quarry', Math.min(4, Math.ceil(stoneNeed - stone)));
      if (sites.length) {
        if (act({ type: 'clearCells', tool: 'quarry', cells: sites.map(({ x, z }) => ({ x, z })) }, `备石 ${stone}/${stoneNeed}`).ok) { lastQuarry = sim.gameTime; return; }
      }
    }

    // upgrade 臂：铁匠铺完工且石料够 2 时执行正式的付费分料架升级。
    const smithyProbeState = sim.p2.__smithyProbe;
    if (arm === 'upgrade' && smithyProbeState && !smithyProbeState.upgrades.length) {
      const upRow = api.legalActions({ sites: false, types: ['upgradeBlacksmith'] }).actions.find(a => a.type === 'upgradeBlacksmith' && a.allowed);
      if (upRow) {
        const r = act({ type: 'upgradeBlacksmith', buildingId: upRow.buildingId }, '分料架升级（2 石）');
        if (r.ok) { smithyProbeState.upgrades.push({ t: round(sim.gameTime, 1), buildingId: upRow.buildingId }); return; }
      }
    }
    // industry build order
    if (!has('mine') && wood >= 5 && stone >= 5) { if (tryBuild('mine', '矿场')) return; }
    if (has('mine') && !has('blacksmith') && wood >= 7 && stone >= 5) { if (tryBuild('blacksmith', '铁匠铺')) return; }
    if (!has('watch') && wood >= 9 && stone >= 5 && pop >= 8) { if (tryBuild('watch', '哨塔')) return; }
    if (has('blacksmith') && !has('mill') && wood >= 5 && stone >= 4) { if (tryBuild('mill', '水磨')) return; }
    if (has('mill') && !has('bakery') && wood >= 8 && stone >= 6) { if (tryBuild('bakery', '面包房')) return; }
    if (!has('tailor') && pop >= 8 && wood >= 7 && o.resources.leather >= 4) { if (tryBuild('tailor', '裁缝铺')) return; }

    // manual fell to accelerate wood in early game (legal clearCells fell)
    if (wood < 8 && idle >= 2 && sim.gameTime - lastFell > 25 && count(o, 'lumber') < 2) {
      const sites = api.clearingSites('fell', 2);
      if (sites.length) { if (act({ type: 'clearCells', tool: 'fell', cells: sites.map(({ x, z }) => ({ x, z })) }, `手伐补木 wood=${wood}`).ok) { lastFell = sim.gameTime; return; } }
    }
  }

  // final: extra observations useful for design
  const o = api.observe();
  const sp = sim.p2.__smithyProbe || { lots: [], delivered: [], upgrades: [], supplySec: 0 };
  const fmtTrips = key => {
    const rows = sp.delivered.filter(r => r.key === key);
    const lotsCreated = sp.lots.filter(r => r.key === key);
    return {
      created: lotsCreated.length,
      delivered: rows.length,
      totalAmount: round(rows.reduce((n, r) => n + (r.deliveredAmount ?? r.amount), 0)),
      meanAmount: rows.length ? round(rows.reduce((n, r) => n + (r.deliveredAmount ?? r.amount), 0) / rows.length) : 0,
      amountCounts: rows.reduce((m, r) => { const k = String(round(r.deliveredAmount ?? r.amount)); m[k] = (m[k] || 0) + 1; return m; }, {}),
      travelSecSum: round(rows.reduce((n, r) => n + (r.duration || 0), 0)),
      travelSecMean: rows.length ? round(rows.reduce((n, r) => n + (r.duration || 0), 0) / rows.length) : 0,
    };
  };
  const smithyProbe = {
    arm,
    trips: { ore: fmtTrips('ore'), wood: fmtTrips('wood') },
    pendingAtEnd: sp.lots.filter(r => r.deliveredAt == null).map(r => ({ key: r.key, amount: r.amount, bid: r.bid })),
    supplyLoadedSec: round(sp.supplySec),
    upgrades: sp.upgrades,
    smithyBuildings: sim.buildings.filter(b => b.type === 'blacksmith').map(b => ({ id: b.id, variant: b.variant || null, inputs: { ...b.inputs } })),
  };
  const summary = {
    arm, seed, years, finalTime: round(o.time), smithyProbe, final: { pop: o.population.count, cap: o.population.cap, food: round(o.resources.food), wood: round(o.resources.wood), stone: round(o.resources.stone), firewood: round(o.resources.firewood), tools: round(o.tools.stock), ore: round(o.resources.ore), leather: round(o.resources.leather), clothes: round(o.resources.clothes), grain: round(o.resources.grain), flour: round(o.resources.flour), bread: round(o.resources.bread) },
    deliveries: { ...sim.deliveries },
    years: yearRows,
    buckets: Object.fromEntries(Object.entries(buckets).map(([t, b]) => [t, { buildings: [...b.buildings], totalSeconds: b.total, incompleteSeconds: b.incompleteSeconds, states: b.states, byBuilding: b.byBuilding }])),
    actionCounts: counts, actionTotal: actions.length,
    milestones: miles,
    inputSamples: Object.fromEntries(Object.entries(inputSamples).map(([t, ks]) => [t, Object.fromEntries(Object.entries(ks).map(([k, e]) => [k, { mean: round(e.sum / Math.max(1, e.n), 2), max: e.max, atCapPct: round(100 * e.atCap / Math.max(1, e.n), 1), zeroPct: round(100 * e.zero / Math.max(1, e.n), 1) }]))])),
    events: evCount,
  };
  if (out) fs.writeFileSync(out, JSON.stringify({ summary, actions }, null, 2));
  return summary;
}

const s = run();
console.log(JSON.stringify(s.years, null, 0).replace(/\},\{/g, '},\n{'));
console.log('final', JSON.stringify(s.final));
console.log('deliveries', JSON.stringify(s.deliveries));
for (const [t, b] of Object.entries(s.buckets)) {
  const pct = Object.fromEntries(Object.entries(b.states).sort((a, c) => c[1] - a[1]).map(([k, v]) => [k, Math.round(1000 * v / b.totalSeconds) / 10]));
  console.log(t, 'buildings', JSON.stringify(b.buildings), 'completeSeconds', b.totalSeconds, 'pct', JSON.stringify(pct));
}
for (const [t, ks] of Object.entries(s.inputSamples)) console.log('inputs', t, JSON.stringify(ks));
console.log('events', JSON.stringify(s.events));
console.log('milestones', JSON.stringify(s.milestones));
console.log('actions', s.actionTotal, JSON.stringify(s.actionCounts));
