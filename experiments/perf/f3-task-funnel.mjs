// F3 36×36 合法 32 人存档的只读任务漏斗：统计食物拾取入口在修复预检查之后，
// 批次候选、交付站位查询、可达性搜索和最终认领各自调用多少次、耗时与重复程度。
// 只在内存源码给预检查的 stockpileApproach 调用加 _pc 标记，不改生产文件或模拟行为。
//
// 用法：
//   node experiments/perf/f3-task-funnel.mjs --seconds=20 --out=experiments/fixtures/perf-f3-task-funnel/summary.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import inspector from 'node:inspector';
import {bootGame} from '../game-api.mjs';
import {makeF3SourcePatch} from './f3-wilderness-source.mjs';

const args = process.argv.slice(2);
const param = k => args.find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const fixturePath = param('fixture') || path.resolve(import.meta.dirname, '../fixtures/wilderness/f3-mid719-32.json');
const seconds = Number(param('seconds') || 20);
const memoMode = param('memo') || 'shared';
const outPath = param('out') || path.resolve(import.meta.dirname, '../fixtures/perf-f3-task-funnel/summary.json');
const raw = fs.readFileSync(fixturePath, 'utf8');
let savedSeed = null;
try {
  const doc = JSON.parse(raw);
  savedSeed = doc.world?.seed ?? doc.seed ?? null;
} catch {}
const seed = Number(param('seed') || savedSeed || 719);
const useF3Patch = param('f3') !== undefined
  ? param('f3') !== '0'
  : path.basename(fixturePath).includes('f3-mid719');
const f3Size = Number(param('map') || 36);
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

const tagPrecheck = src => {
  const helperNeedle = '()=>!!stockpileApproach({x:l.x,z:l.z,lot:l})';
  if (src.includes('function foodPickupApproachAvailable') && src.includes(helperNeedle)) {
    if (memoMode === 'off') {
      // Reconstruct the pre-memo source for funnel comparison: raw precheck per villager.
      const oldCall = 'if(l.foodKind&&!l.dest&&!l.mill&&!foodPickupApproachAvailable(l))continue;';
      const rawCall = 'if(l.foodKind&&!l.dest&&!l.mill&&!stockpileApproach({x:l.x,z:l.z,lot:l,_pc:1}))continue;';
      const n = src.split(oldCall).length - 1;
      if (n !== 2) throw new Error('expected 2 foodPickupApproachAvailable anchors, got ' + n);
      return src.split(oldCall).join(rawCall);
    }
    const tagged = '()=>!!stockpileApproach({x:l.x,z:l.z,lot:l,_pc:1})';
    return src.replace(helperNeedle, tagged);
  }
  const needle = 'if(l.foodKind&&!l.dest&&!l.mill&&!stockpileApproach({x:l.x,z:l.z,lot:l}))continue;';
  const count = src.split(needle).length - 1;
  if (count !== 2) throw new Error('expected 2 food precheck anchors, got ' + count);
  const repl = memoMode === 'shared'
    ? "if(l.foodKind&&!l.dest&&!l.mill&&!memoDispatchRead('foodPickupApproach:'+l.id,()=>stockpileApproach({x:l.x,z:l.z,lot:l,_pc:1})))continue;"
    : 'if(l.foodKind&&!l.dest&&!l.mill&&!stockpileApproach({x:l.x,z:l.z,lot:l,_pc:1}))continue;';
  return src.split(needle).join(repl);
};

const entryNames = [
  'offerPickup', 'offerPickupScan', 'offerConstruction', 'offerSiteSupply', 'offerRoadJob',
  'assignProduction', 'chooseIdleTask', 'assignIdle', 'productionQueue', 'productionQueueImpl',
  'productionCandidates', 'offerBuildingInputSupply', 'offerBuildingInputLot', 'offerResidentialFuelSupply',
  'buildingInputSupplyCandidates', 'residentialFuelCandidates', 'productionJobOpen', 'productionJobStopped',
  'forestryCandidates', 'forestryPlan', 'lumberApproach', 'validTree', 'forestWork', 'memoForestWork',
  'buildingApproach', 'buildingWorkerApproachPruned', 'siteApproach', 'rockApproach', 'clearingApproach',
  'pickupRoute', 'reserveLot', 'findPath'
];
const entryHooks = entryNames.map((name, i) => `
 if(typeof ${name}==='function'){
  const _w${i}=${name};
  ${name}=function(...a){
   const _t=performance.now();
   P.entries[${JSON.stringify(name)}].calls++;
   const r=_w${i}.apply(this,a);
   P.entries[${JSON.stringify(name)}].ms+=performance.now()-_t;
   if(r===true)P.entries[${JSON.stringify(name)}].truthy++;
   else if(r===false)P.entries[${JSON.stringify(name)}].falsy++;
   else if(Array.isArray(r)){if(r.length)P.entries[${JSON.stringify(name)}].truthy++;else P.entries[${JSON.stringify(name)}].falsy++;}
   else if(r&&typeof r==='object')P.entries[${JSON.stringify(name)}].truthy++;
   return r;
  };
 }`).join('\n');

const probePatch = `
(()=>{
 const P={
  stockpile:{calls:0,precheckCalls:0,precheckNull:0,precheckOk:0,precheckMs:0,otherCalls:0,otherNull:0,otherOk:0,otherMs:0,lotFakeCalls:0,villagerCalls:0},
  reachable:{calls:0,prunedCalls:0,reachableMs:0,prunedMs:0,legacyCalls:0},
  workSpots:{calls:0,ms:0},freeStation:{calls:0,ms:0},
  pickupEligibleLots:{calls:0,totalReturned:0,empty:0},
  pickupRoute:{calls:0,nonNull:0},
  reserveLot:{calls:0,ok:0,fail:0},
  precheckKeys:{},precheckLotKeys:{},precheckTicks:{},
  entries:{${entryNames.map(n => JSON.stringify(n) + ':{calls:0,truthy:0,falsy:0,ms:0}').join(',')}}
 };
 const origStockpile=stockpileApproach;
 stockpileApproach=function(v,...rest){
  const t=performance.now();
  const lot=v&&v.lot;
  const isFake=!!(v&&v.id===undefined&&v.state===undefined&&lot);
  const isPre=!!(v&&v._pc);
  const r=origStockpile.call(this,v,...rest);
  const dt=performance.now()-t;
  P.stockpile.calls++;
  if(isPre){
   P.stockpile.precheckCalls++;P.stockpile.precheckMs+=dt;
   if(r)P.stockpile.precheckOk++;else P.stockpile.precheckNull++;
   const base=lot.id+'|'+Math.floor(lot.x*100)+','+Math.floor(lot.z*100);
   const k=gameTime+'|'+base;
   P.precheckKeys[k]=(P.precheckKeys[k]||0)+1;
   P.precheckLotKeys[base]=(P.precheckLotKeys[base]||0)+1;
   P.precheckTicks[gameTime]=1;
  }else{
   P.stockpile.otherCalls++;P.stockpile.otherMs+=dt;
   if(r)P.stockpile.otherOk++;else P.stockpile.otherNull++;
   if(isFake)P.stockpile.lotFakeCalls++;else P.stockpile.villagerCalls++;
  }
  return r;
 };
 const origRa=reachableApproach;
 reachableApproach=function(...a){
  P.reachable.calls++;
  const t=performance.now();const r=origRa.apply(this,a);P.reachable.reachableMs+=performance.now()-t;return r;
 };
 const origRap=reachableApproachPruned;
 reachableApproachPruned=function(...a){
  P.reachable.prunedCalls++;
  const t=performance.now();const r=origRap.apply(this,a);P.reachable.prunedMs+=performance.now()-t;return r;
 };
 const origWs=workSpots;
 workSpots=function(...a){P.workSpots.calls++;const t=performance.now();const r=origWs.apply(this,a);P.workSpots.ms+=performance.now()-t;return r;};
 const origFs=freeStation;
 freeStation=function(...a){P.freeStation.calls++;const t=performance.now();const r=origFs.apply(this,a);P.freeStation.ms+=performance.now()-t;return r;};
 P.resetReasons={};
 if(typeof resetWorkStationIndex==='function'){
  const origRw=resetWorkStationIndex;
  resetWorkStationIndex=function(reason='topology'){P.resetReasons[reason]=(P.resetReasons[reason]||0)+1;return origRw(reason);};
 }
 P.depot={guardCalls:0,guardMs:0,sigCalls:0,sigMs:0,heatFactsCalls:0,heatFactsMs:0,homeReachableCalls:0};
 if(typeof depotGuardState==='function'){
  const origDgs=depotGuardState;
  depotGuardState=function(...a){P.depot.guardCalls++;const t=performance.now();const r=origDgs.apply(this,a);P.depot.guardMs+=performance.now()-t;return r;};
 }
 if(typeof depotComputeSignature==='function'){
  const origDcs=depotComputeSignature;
  depotComputeSignature=function(...a){P.depot.sigCalls++;const t=performance.now();const r=origDcs.apply(this,a);P.depot.sigMs+=performance.now()-t;return r;};
 }
 if(typeof heatingHeatFacts==='function'){
  const origHhf=heatingHeatFacts;
  heatingHeatFacts=function(...a){P.depot.heatFactsCalls++;const t=performance.now();const r=origHhf.apply(this,a);P.depot.heatFactsMs+=performance.now()-t;return r;};
 }
 if(typeof heatingHomeReachable==='function'){
  const origHhr=heatingHomeReachable;
  heatingHomeReachable=function(...a){P.depot.homeReachableCalls++;return origHhr.apply(this,a);};
 }
 if(typeof pickupEligibleLots==='function'){
  const origPel=pickupEligibleLots;
  pickupEligibleLots=function(...a){P.pickupEligibleLots.calls++;const r=origPel.apply(this,a);const n=Array.isArray(r)?r.length:0;P.pickupEligibleLots.totalReturned+=n;if(!n)P.pickupEligibleLots.empty++;return r;};
 }
 if(typeof pickupRoute==='function'){
  const origPr=pickupRoute;
  pickupRoute=function(...a){P.pickupRoute.calls++;const r=origPr.apply(this,a);if(r)P.pickupRoute.nonNull++;return r;};
 }
 if(typeof reserveLot==='function'){
  const origRl=reserveLot;
  reserveLot=function(...a){P.reserveLot.calls++;const r=origRl.apply(this,a);if(r)P.reserveLot.ok++;else P.reserveLot.fail++;return r;};
 }
 ${entryHooks}
 // taskOffers 在模块初始化时直接捕获了部分函数引用（如 construction），
 // 用动态转发替换，确保入口探针统计到真实调度调用而不漏计。
 if(typeof taskOffers==='object'&&taskOffers&&typeof taskOffers.construction==='function'){
  taskOffers.construction=(...a)=>offerConstruction(...a);
 }
 globalThis.__experimentProbe=P;return P;
})();
`;

const f3Patch = useF3Patch ? makeF3SourcePatch(f3Size) : null;
const sourcePatch = f3Patch ? (src, sandbox) => tagPrecheck(f3Patch(src, sandbox)) : tagPrecheck;

const tBoot0 = performance.now();
const probeEnabled = param('probe') !== 'off';
const {sim, api} = bootGame(seed, {nativeRaw: raw, tutorial: false, sourcePatch, ...(probeEnabled ? {experimentPatch: probePatch} : {})});
const bootMs = Math.round(performance.now() - tBoot0);
const start = api.observe();
sim.p2?.dispatchCache?.resetStats?.();
sim.p2?.idleTaskFacts?.resetStats?.();
sim.p2?.reachability?.resetStats?.();
const profilePath = param('profile') || null;
let cpuProfile = null;
const t0 = performance.now();
if (profilePath) {
  const session = new inspector.Session();
  session.connect();
  const post = (method, params = {}) => new Promise((resolve, reject) => session.post(method, params, (err, res) => err ? reject(err) : resolve(res)));
  await post('Profiler.enable');
  await post('Profiler.setSamplingInterval', { interval: 1000 });
  await post('Profiler.start');
  const adv = api.advance(seconds);
  const { profile } = await post('Profiler.stop');
  session.disconnect();
  fs.mkdirSync(path.dirname(path.resolve(profilePath)), { recursive: true });
  fs.writeFileSync(path.resolve(profilePath), JSON.stringify(profile));
  cpuProfile = { path: profilePath, nodes: profile.nodes?.length ?? 0 };
  if (!adv.ok) throw new Error('advance failed: ' + JSON.stringify(adv));
  var advResult = adv;
} else {
  var advResult = api.advance(seconds);
}
const adv = advResult;
const advanceMs = Math.round(performance.now() - t0);
if (!adv.ok) throw new Error('advance failed: ' + JSON.stringify(adv));
const end = api.observe();
const snap = api.snapshot();
const savedJson = JSON.parse(snap.raw);
delete savedJson.savedAt;
const snapshotSHA = crypto.createHash('sha256').update(JSON.stringify(savedJson)).digest('hex');
const stateDigest = crypto.createHash('sha256').update(JSON.stringify({
  time: end.time, pop: end.population.count, cap: end.population.cap,
  food: round(end.resources.food, 4), wood: round(end.resources.wood, 4), stone: round(end.resources.stone, 4),
  tools: end.tools.stock, buildings: end.buildings.map(b => [b.id, b.type, b.x, b.z, b.complete, b.progress, b.variant || null, b.upgradeProgress ?? null]),
  resources: end.resources,
})).digest('hex');
if (!probeEnabled) {
  const result = {
    kind: 'frosthold-task-funnel', seconds, seed, memoMode, useF3Patch, probe: 'off',
    fixture: {path: path.basename(fixturePath), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
    map: `${sim.GRID_W}x${sim.GRID_H}`,
    runtime: {bootMs, advanceMs, totalMs: Math.round(performance.now() - tBoot0), cpuProfile},
    start: {time: round(start.time), pop: start.population.count, cap: start.population.cap},
    end: {time: round(end.time), pop: end.population.count, cap: end.population.cap, food: round(end.resources.food), wood: round(end.resources.wood), stone: round(end.resources.stone), tools: end.tools.stock},
    snapshotSHA, stateDigest
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} else {
const P = sim.experimentProbe;
const preKeys = Object.keys(P.precheckKeys);
let maxRepeat = 0;
for (const k of preKeys) { const n = P.precheckKeys[k]; if (n > maxRepeat) maxRepeat = n; }
const lotKeys = Object.keys(P.precheckLotKeys);
let maxLotRepeat = 0;
for (const k of lotKeys) { const n = P.precheckLotKeys[k]; if (n > maxLotRepeat) maxLotRepeat = n; }
const precheckKeySummary = {
  uniqueKeys: preKeys.length, maxRepeat, repeatedKeys: preKeys.filter(k => P.precheckKeys[k] > 1).length,
  uniqueLotKeys: lotKeys.length, maxLotRepeat, repeatedLotKeys: lotKeys.filter(k => P.precheckLotKeys[k] > 1).length,
  uniqueTicks: Object.keys(P.precheckTicks).length
};
delete P.precheckKeys; delete P.precheckLotKeys; delete P.precheckTicks;
const st = P.stockpile, rc = P.reachable;
const reachStats = sim.p2?.reachability?.stats ? sim.p2.reachability.stats() : null;
const dispatchStats = sim.p2?.dispatchCache?.stats ? sim.p2.dispatchCache.stats() : null;
const idleFacts = sim.p2?.idleTaskFacts?.stats ? sim.p2.idleTaskFacts.stats() : null;
const result = {
  kind: 'frosthold-task-funnel', seconds, seed, memoMode, useF3Patch,
  fixture: {path: path.basename(fixturePath), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
  map: `${sim.GRID_W}x${sim.GRID_H}`,
  runtime: {bootMs, advanceMs, totalMs: Math.round(performance.now() - tBoot0), cpuProfile},
  stockpileApproach: {
    calls: st.calls,
    precheckCalls: st.precheckCalls, precheckNull: st.precheckNull, precheckOk: st.precheckOk, precheckMs: round(st.precheckMs, 1),
    otherCalls: st.otherCalls, otherNull: st.otherNull, otherOk: st.otherOk, otherMs: round(st.otherMs, 1),
    lotFakeCalls: st.lotFakeCalls, villagerCalls: st.villagerCalls,
    ...precheckKeySummary
  },
  reachableApproach: {
    calls: rc.calls, prunedCalls: rc.prunedCalls,
    reachableMs: round(rc.reachableMs, 1), prunedMs: round(rc.prunedMs, 1),
    stats: reachStats
  },
  workSpots: {calls: P.workSpots.calls, ms: round(P.workSpots.ms, 1)},
  freeStation: {calls: P.freeStation.calls, ms: round(P.freeStation.ms, 1)},
  depot: {...P.depot, guardMs: round(P.depot.guardMs,1), sigMs: round(P.depot.sigMs,1), heatFactsMs: round(P.depot.heatFactsMs,1)},
  resetReasons: P.resetReasons,
  pickupEligibleLots: P.pickupEligibleLots,
  pickupRoute: P.pickupRoute,
  reserveLot: P.reserveLot,
  entries: Object.fromEntries(Object.entries(P.entries).map(([k, v]) => [k, {...v, ms: round(v.ms, 1)}])),
  dispatchStats, idleFacts,
  start: {time: round(start.time), pop: start.population.count, cap: start.population.cap},
  end: {time: round(end.time), pop: end.population.count, cap: end.population.cap, food: round(end.resources.food), wood: round(end.resources.wood), stone: round(end.resources.stone), tools: end.tools.stock},
  snapshotSHA, stateDigest
};
fs.mkdirSync(path.dirname(outPath), {recursive: true});
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
}
