// 默认岗位 vs 提高岗位的合成承压诊断：每游戏秒墙钟、空闲尝试与任务失败分类。
// 仅测 CPU/调度行为，不代表合法经济可持续性。
// 用法：node experiments/perf/idle-retry-probe.mjs --pops=500 --seconds=3 --staff=default --out=/tmp/idle.json
import fs from 'node:fs';
import inspector from 'node:inspector';
import path from 'node:path';
import crypto from 'node:crypto';
import {bootGame} from '../game-api.mjs';
import {incomingIndexPatch} from './incoming-index-patch.mjs';
import {woodQueryCachePatch} from './wood-query-cache-patch.mjs';
import {idleBackoffPatch} from './idle-backoff-patch.mjs';

const args = process.argv.slice(2);
const param = (k, d) => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=').slice(1).join('=') : d; };
const pops = param('pops', '500').split(',').map(Number).filter(n => Number.isFinite(n) && n > 0);
const seconds = Number(param('seconds', '2'));
const staffMode = param('staff', 'default');
if (!['default', 'raised'].includes(staffMode)) throw new Error('--staff must be default or raised');
const outPath = param('out', '/tmp/idle-retry-probe.json');
const profileSteady = param('profileSteady', '');
const completeAll = param('completeAll', '0') === '1';
// P6: explicit burst of real near-completion construction sites.  Default 0
// leaves the historical seedBuild/completeAll path byte-for-byte behaviorally
// unchanged; --unfinished is an alias used by the acceptance wording.
const nearComplete = Number(param('nearComplete', param('unfinished', '0')));
const nearProgress = Number(param('nearProgress', '0.72'));
const materialRatio = Number(param('materialRatio', '0.35'));
const carrierFraction = Number(param('carrierFraction', '0.55'));
const cacheOff = param('cacheOff', '0') === '1';
const worldSize = Number(param('size', '64'));
if (!Number.isInteger(worldSize) || worldSize < 36) throw new Error('--size must be integer >= 36');
const verifyIndex = param('verifyIndex', '0') === '1';
const opt = param('opt', '');
const optParts = opt ? opt.split('+') : [];
for (const p of optParts) if (!['incomingIndex', 'woodCache', 'backoff1', 'backoff2'].includes(p)) throw new Error('unknown --opt=' + opt);
const OPT_PATCH = optParts.map(p => p === 'incomingIndex' ? incomingIndexPatch() : p === 'woodCache' ? woodQueryCachePatch() : p === 'backoff1' ? idleBackoffPatch(1) : p === 'backoff2' ? idleBackoffPatch(2) : '').join('\n');
const DT = 0.05;

const PROBE = `
globalThis.__idleStats = {
 attempts:0, assigned:0, failed:0, tasks:{}, taskFail:{}, taskOk:{}, taskMs:{},
 calls:{productionQueue:0, assignProduction:0, assignProductionFail:0, productionQueueNonEmpty:0,
   offerBuildingInputSupply:0, offerBuildingInputSupplyFail:0, offerPickup:0, offerConstruction:0,
   offerResidentialFuelSupply:0, offerRoadJob:0, offerMillSupply:0, assignIdleForced:0},
 queries:{storageCanStoreLot:0, storageRoom:0, storageLocalRoom:0, storageGlobalRoomForLot:0, reservedFood:0, granaries:0, hasRoom:0},
 reachableApproach:0, findPath:0, buildingWantsInputSupply:0, buildingWantsInputSupplyFalse:0,
};
{
 const S = __idleStats;
 const wrapBool=(name, key, fn)=>{ const orig=fn; return function(...a){ const r=orig.apply(this,a); S.calls[key]=(S.calls[key]||0)+1; if(name==='offerBuildingInputSupply'&&!r)S.calls.offerBuildingInputSupplyFail++; return r; }; };
 for (const k of Object.keys(taskOffers)) {
  const orig = taskOffers[k];
  taskOffers[k] = function(v, board, tried) {
   const t0 = performance.now();
   const r = orig.apply(this, arguments);
   S.taskMs[k] = (S.taskMs[k] || 0) + performance.now() - t0;
   S.tasks[k] = (S.tasks[k] || 0) + 1;
   if (r) S.taskOk[k] = (S.taskOk[k] || 0) + 1; else S.taskFail[k] = (S.taskFail[k] || 0) + 1;
   return r;
  };
 }
 const origAssignIdle = assignIdle;
 assignIdle = function(v, board) {
  S.attempts++;
  const r = origAssignIdle.apply(this, arguments);
  if (r) S.assigned++; else S.failed++;
  return r;
 };
 const origPQ = productionQueue;
 productionQueue = function(...a) {
  const r = origPQ.apply(this, a);
  S.calls.productionQueue++;
  if (r && r.length) S.calls.productionQueueNonEmpty++;
  return r;
 };
 const origAP = assignProduction;
 assignProduction = function(...a) {
  const r = origAP.apply(this, a); S.calls.assignProduction++; if (!r) S.calls.assignProductionFail++; return r;
 };
 const origOffer = offerBuildingInputSupply;
 offerBuildingInputSupply = function(...a) {
  const r = origOffer.apply(this, a); S.calls.offerBuildingInputSupply++; if (!r) S.calls.offerBuildingInputSupplyFail++; return r;
 };
 const wrapOffer = (k, fn) => function(...a) {
  const r = fn.apply(this, a); S.calls[k] = (S.calls[k] || 0) + 1; return r;
 };
 offerPickup = wrapOffer('offerPickup', offerPickup);
 offerConstruction = wrapOffer('offerConstruction', offerConstruction);
 offerResidentialFuelSupply = wrapOffer('offerResidentialFuelSupply', offerResidentialFuelSupply);
 offerRoadJob = wrapOffer('offerRoadJob', offerRoadJob);
 offerMillSupply = wrapOffer('offerMillSupply', offerMillSupply);
 const origRA = reachableApproach;
 reachableApproach = function(...a) { S.reachableApproach++; return origRA.apply(this, a); };
 p2.__r4Profile = {
  reachableCalls:0, reachableEmpty:0, reachableCandidates:0, reachableMs:0,
  buildingCalls:0, buildingMs:0, buildingNull:0, buildingReachableMs:0,
  lumberCalls:0, lumberMs:0, lumberNull:0,
  workSpotsCalls:0, workSpotsMs:0, accessCellsCalls:0, accessCellsMs:0
 };
 const P4 = p2.__r4Profile;
 const timed = (key, fn, nullKey) => function(...args) {
  const t0 = performance.now();
  const r = fn.apply(this, args);
  P4[key+'Ms'] += performance.now()-t0;
  P4[key+'Calls']++;
  if (nullKey && r == null) P4[nullKey]++;
  return r;
 };
 const origRA4 = reachableApproach;
 reachableApproach = function(...a) {
  const n = Array.isArray(a[1]) ? a[1].length : 0;
  P4.reachableCalls++; P4.reachableCandidates += n; if (!n) P4.reachableEmpty++;
  const t0 = performance.now(); const r = origRA4.apply(this, a); P4.reachableMs += performance.now()-t0;
  return r;
 };
 buildingApproach = timed('building', buildingApproach, 'buildingNull');
 lumberApproach = timed('lumber', lumberApproach, 'lumberNull');
 workSpots = timed('workSpots', workSpots);
 buildingAccessCells = timed('accessCells', buildingAccessCells);
 const origFP = findPath;
 findPath = function(...a) { S.findPath++; return origFP.apply(this, a); };
 const origWants = buildingWantsInputSupply;
 buildingWantsInputSupply = function(...a) { const r=origWants.apply(this,a); S.buildingWantsInputSupply++; if(!r)S.buildingWantsInputSupplyFalse++; return r; };
 const wrapQuery = (key, fn) => function(...a) { S.queries[key] = (S.queries[key] || 0) + 1; return fn.apply(this, a); };
 storageCanStoreLot = wrapQuery('storageCanStoreLot', storageCanStoreLot);
 storageRoom = wrapQuery('storageRoom', storageRoom);
 storageLocalRoom = wrapQuery('storageLocalRoom', storageLocalRoom);
 storageGlobalRoomForLot = wrapQuery('storageGlobalRoomForLot', storageGlobalRoomForLot);
 reservedFood = wrapQuery('reservedFood', reservedFood);
 granaries = wrapQuery('granaries', granaries);
 hasRoom = wrapQuery('hasRoom', hasRoom);
}
p2.__idleStats = globalThis.__idleStats;
`;

// This instrumentation is installed only when the P6 construction burst is
// requested.  It observes the real task-offer/withdraw paths; it does not alter
// routing, material accounting, staffing, or completion logic.
const NEAR_PROBE = nearComplete > 0 ? `
;(function(){
 const S = globalThis.__idleStats;
 if (!S || S.__nearWrapped) return;
 S.__nearWrapped = true;
 S.calls.offerSiteSupply = 0;
 S.calls.offerSiteSupplySuccess = 0;
 S.calls.constructionWoodWithdraw = 0;
 S.constructionWoodWithdrawAmount = 0;
 S.calls.constructionTaskOffer = 0;

 if (typeof taskOffers !== 'undefined' && taskOffers.construction && !taskOffers.construction.__p6Wrapped) {
   const origConstruction = taskOffers.construction;
   taskOffers.construction = function(...args) {
     S.calls.constructionTaskOffer++;
     return origConstruction.apply(this, arguments);
   };
   taskOffers.construction.__p6Wrapped = true;
 }

 if (typeof offerSiteSupply === 'function' && !offerSiteSupply.__p6Wrapped) {
   const origOfferSiteSupply = offerSiteSupply;
   offerSiteSupply = function(...args) {
     const ok = origOfferSiteSupply.apply(this, arguments);
     S.calls.offerSiteSupply++;
     if (ok) S.calls.offerSiteSupplySuccess++;
     return ok;
   };
   offerSiteSupply.__p6Wrapped = true;
 }

 if (typeof woodPolicy !== 'undefined' && woodPolicy.withdrawForBuilding && !woodPolicy.withdrawForBuilding.__p6Wrapped) {
   const origWithdraw = woodPolicy.withdrawForBuilding;
   woodPolicy.withdrawForBuilding = function(...args) {
     const amount = origWithdraw.apply(this, arguments);
     if (amount > 0) {
       S.calls.constructionWoodWithdraw++;
       S.constructionWoodWithdrawAmount += amount;
     }
     return amount;
   };
   woodPolicy.withdrawForBuilding.__p6Wrapped = true;
 }
})();
` : '';

const patchWorld = src => src.replace('WORLD_MAX_SIZE=36', 'WORLD_MAX_SIZE=' + worldSize);

function buildTown(sim, N, staffMode) {
  const GW = sim.GRID_W, GH = sim.GRID_H, HW = sim.HALF_W, HZ = sim.HALF_Z;
  const used = new Set();
  const findSpot = () => {
    for (let gz = 2; gz < GH - 3; gz += 3) for (let gx = 2; gx < GW - 3; gx += 3) {
      let ok = true;
      for (let dz = 0; dz < 2 && ok; dz++) for (let dx = 0; dx < 2; dx++) {
        const x = gx + dx, z = gz + dz, t = sim.grid[z * GW + x];
        if (!t || t.type === 'water' || t.type === 'rock' || t.build || used.has(x + ',' + z)) { ok = false; break; }
      }
      if (ok) {
        for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) used.add((gx + dx) + ',' + (gz + dz));
        return [gx + 1 - HW, gz + 1 - HZ];
      }
    }
    return null;
  };
  const counts = {
    house: Math.ceil(N / 3), gather: Math.max(2, Math.ceil(N / 15)), lumber: Math.max(1, Math.ceil(N / 20)),
    woodcutter: Math.max(1, Math.ceil(N / 30)), mine: Math.max(1, Math.ceil(N / 40)), blacksmith: Math.max(1, Math.ceil(N / 45)),
    mill: 1, bakery: 1, granary: Math.max(2, Math.ceil(N / 100)), barn: Math.max(1, Math.ceil(N / 150)),
  };
  const jobTypes = new Set(['gather', 'lumber', 'woodcutter', 'mine', 'blacksmith', 'mill', 'bakery']);
  const totalJobBuildings = Object.entries(counts).filter(([t]) => jobTypes.has(t)).reduce((n, [, v]) => n + v, 0);
  const perJobSlots = Math.max(1, Math.ceil(N / totalJobBuildings) + 3);
  const placed = {}, limited = {};
  let totalBuildings = 0, defaultJobSlots = 0;
  for (const [type, n] of Object.entries(counts)) {
    placed[type] = 0;
    for (let i = 0; i < n; i++) {
      const s = findSpot();
      if (!s) { limited[type] = (limited[type] || 0) + 1; continue; }
      sim.seedBuild(type, s[0], s[1]);
      const b = sim.buildings.at(-1);
      if (jobTypes.has(type)) {
        if (Number.isFinite(Number(b.staffLimit))) defaultJobSlots += Number(b.staffLimit);
        if (staffMode === 'raised') b.staffLimit = perJobSlots;
      }
      placed[type]++; totalBuildings++;
    }
  }
  while (sim.villagers.length < N) sim.spawnVillager();
  Object.assign(sim.resources, {food: 1e6, wood: 1e4, stone: 1e4, tools: 100, firewood: 1e4});
  return {counts, placed, limited, totalBuildings, perJobSlots, defaultJobSlots, staffMode,
    grid: {w: GW, h: GH}, trees: sim.treeRecords?.length ?? null, initialBuildings: sim.buildings.length, population: sim.villagers.length};
}

async function runOne(N, sec) {
  const tBoot = performance.now();
  const g = bootGame(77, {tutorial: false, search: '?new=1&seed=77&size=' + worldSize + '&tutorial=0', sourcePatch: patchWorld, experimentPatch: PROBE + '\n' + NEAR_PROBE + '\n' + OPT_PATCH});
  const bootMs = performance.now() - tBoot;
  if (cacheOff) g.sim.p2.dispatchCache?.setDisabled(true);
  const materialVersion = g.sim.materialVersion;
  if (materialVersion !== 2) throw new Error('synthetic pressure benchmark requires material v2; got ' + materialVersion);
  const tSetup = performance.now();
  const town = buildTown(g.sim, N, staffMode);
  if (completeAll) {
    for (const b of g.sim.buildings) if (b.progress < 1) { b.progress = 1; b.stage = 'complete'; if (b.site) { b.site = null; } }
    town.completedForTest = g.sim.buildings.filter(b => b.progress < 1).length;
  }
  const initialIncompleteBuildings = g.sim.buildings.filter(b => b.progress < 1 || b.upgradeProgress != null).length;
  let constructionFixture = null;
  if (nearComplete > 0) {
    constructionFixture = g.sim.prepareNearCompleteBuildings(nearComplete, {
      progress: nearProgress,
      materialRatio,
      carrierFraction,
    });
    constructionFixture.initialIncompleteBuildings = initialIncompleteBuildings;
  }
  const setupMs = performance.now() - tSetup;
  const {sim} = g;
  const stats = sim.p2.__idleStats;
  const nearSites = constructionFixture
    ? sim.buildings.filter(b => b._r6NearComplete)
    : [];
  const nearWatch = nearSites.map(b => ({
    id: b.id,
    delivered: b.materialsDelivered || 0,
    progress: b.progress || 0,
    completed: false,
  }));
  let constructionMaterialEvents = 0;
  let constructionMaterialAmount = 0;
  let constructionCompletions = 0;
  const cacheStats = sim.p2.dispatchCache?.resetStats?.() || null;
  const ticks = Math.round(sec / DT), ticksPerSec = Math.round(1 / DT);
  const perSecondMs = [];
  let bucket = 0, tickMs = [];
  const tickStatKeys = ['dirtyCalls', 'memoHits', 'memoMisses', 'storageCanStoreLot', 'storageRoom', 'storageLocalRoom', 'storageGlobalRoomForLot', 'reservedFood', 'granaries', 'hasRoom', 'offerPickup', 'attempts', 'failed'];
  const snapTickStats = () => ({
    dirtyCalls: cacheStats?.dirtyCalls || 0,
    memoHits: cacheStats?.memoHits || 0,
    memoMisses: cacheStats?.memoMisses || 0,
    storageCanStoreLot: stats.queries.storageCanStoreLot || 0,
    storageRoom: stats.queries.storageRoom || 0,
    storageLocalRoom: stats.queries.storageLocalRoom || 0,
    storageGlobalRoomForLot: stats.queries.storageGlobalRoomForLot || 0,
    reservedFood: stats.queries.reservedFood || 0,
    granaries: stats.queries.granaries || 0,
    hasRoom: stats.queries.hasRoom || 0,
    offerPickup: stats.calls.offerPickup || 0,
    attempts: stats.attempts || 0,
    failed: stats.failed || 0,
  });
  let prevTickSnap = snapTickStats();
  const perTickSamples = {};
  const perSecondQueries = [];
  let secQueries = {groundLots:0, hasRoom:0, storageCanStoreLot:0, storageRoom:0, reservedFood:0, dirtyCalls:0};
  let session = null;
  const post = (method, params = {}) => new Promise((resolve, reject) => session.post(method, params, (err, res) => err ? reject(err) : resolve(res)));
  let verifyBad = null;
  for (let i = 0; i < ticks; i++) {
    if (i === 1 && profileSteady) {
      session = new inspector.Session(); session.connect();
      await post('Profiler.enable'); await post('Profiler.start');
    }
    const a = performance.now();
    sim.stepWorld(DT);
    const ms = performance.now() - a;
    for (const watch of nearWatch) {
      const b = sim.buildings.find(x => x.id === watch.id);
      if (!b) continue;
      const delivered = b.materialsDelivered || 0;
      if (delivered > watch.delivered) {
        constructionMaterialEvents++;
        constructionMaterialAmount += delivered - watch.delivered;
      }
      if (!watch.completed && (b.progress || 0) >= 1) {
        constructionCompletions++;
        watch.completed = true;
      }
      watch.delivered = delivered;
      watch.progress = b.progress || 0;
    }
    const nowSnap = snapTickStats();
    const delta = {};
    for (const k of tickStatKeys) {
      if (!perTickSamples[k]) perTickSamples[k] = [];
      delta[k] = nowSnap[k] - prevTickSnap[k];
      perTickSamples[k].push(delta[k]);
    }
    prevTickSnap = nowSnap;
    secQueries.hasRoom += delta.hasRoom || 0;
    secQueries.storageCanStoreLot += delta.storageCanStoreLot || 0;
    secQueries.storageRoom += delta.storageRoom || 0;
    secQueries.reservedFood += delta.reservedFood || 0;
    secQueries.dirtyCalls += delta.dirtyCalls || 0;
    tickMs.push(ms);
    bucket += ms;
    if (verifyIndex && sim.p2.__incomingIndex) { const v = sim.p2.__incomingIndex.verify(); if (!v.ok && !verifyBad) verifyBad = {tick: i, ...v}; }
    if ((i + 1) % ticksPerSec === 0) {
      perSecondMs.push({gameSecond: (i + 1) / ticksPerSec, ms: +bucket.toFixed(1), ticks: ticksPerSec});
      perSecondQueries.push({gameSecond: (i + 1) / ticksPerSec, ...secQueries, groundLots: sim.groundLots.length});
      secQueries = {groundLots:0, hasRoom:0, storageCanStoreLot:0, storageRoom:0, reservedFood:0, dirtyCalls:0};
      bucket = 0;
    }
  }
  if (session) {
    const {profile} = await post('Profiler.stop');
    session.disconnect();
    fs.mkdirSync(path.dirname(path.resolve(profileSteady)), {recursive: true});
    fs.writeFileSync(path.resolve(profileSteady), JSON.stringify(profile));
  }
  if (bucket > 0 || ticks % ticksPerSec !== 0) perSecondMs.push({gameSecond: +(ticks * DT).toFixed(2), ms: +bucket.toFixed(1), ticks: ticks % ticksPerSec || ticksPerSec});
  const states = {};
  for (const v of sim.villagers) states[v.state] = (states[v.state] || 0) + 1;
  let constructionObservation = null;
  if (constructionFixture) {
    const endStages = {};
    let endDelivered = 0, endRemaining = 0, endInTransit = 0, endIncompleteSelected = 0;
    const endSites = nearSites.map((b) => {
      const stage = b.stage || (b.progress >= 1 ? 'complete' : 'unknown');
      endStages[stage] = (endStages[stage] || 0) + 1;
      const delivered = b.materialsDelivered || 0;
      const required = b.materialsRequired || 0;
      endDelivered += delivered;
      endInTransit += b.materialsInTransit || 0;
      endRemaining += Math.max(0, required - delivered - (b.materialsInTransit || 0));
      if (b.progress < 1 || b.upgradeProgress != null) endIncompleteSelected++;
      return {id:b.id,type:b.type,progress:+Number(b.progress).toFixed(4),stage,delivered,required,
        inTransit:b.materialsInTransit||0,workers:b.workers?.length||0,deliveryWorkers:b.deliveryWorkers?.length||0};
    });
    constructionObservation = {
      ...constructionFixture,
      endIncompleteSelected,
      endStages,
      endDelivered,
      endMaterialsInTransit: endInTransit,
      endRemainingWood: endRemaining,
      materialDeliveryEvents: constructionMaterialEvents,
      materialDeliveredAmount: +constructionMaterialAmount.toFixed(3),
      constructionCompletions,
      endSites,
    };
  }
  sim.save();
  const rawSave = sim.savedRaw;
  let saveDigest = null, saveNote = null;
  try {
    const obj = JSON.parse(rawSave); delete obj.savedAt; if (obj.world) delete obj.world.id;
    saveDigest = crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 16);
  } catch (e) { saveNote = String(e.message || e); }
  const sorted = [...tickMs].sort((a, b) => a - b);
  const q = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  const perTickStats = {};
  for (const [k, arr] of Object.entries(perTickSamples)) {
    const s2 = [...arr].sort((a, b) => a - b);
    perTickStats[k] = {total: arr.reduce((a, b) => a + b, 0), avg: +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2),
      max: s2.at(-1) || 0, p95: s2[Math.min(s2.length - 1, Math.floor(s2.length * 0.95))] || 0};
  }
  return {
    targetPop: N, seconds: sec, ticks, staffMode, materialVersion, bootMs: +bootMs.toFixed(1), setupMs: +setupMs.toFixed(1),
    totalMs: +tickMs.reduce((a, b) => a + b, 0).toFixed(1),
    perTickMs: +(tickMs.reduce((a, b) => a + b, 0) / ticks).toFixed(3),
    firstTickMs: +tickMs[0].toFixed(1), p95TickMs: +q(0.95).toFixed(3), maxTickMs: +sorted.at(-1).toFixed(1),
    perSecondMs, perSecondQueries,
    incompleteBuildings: sim.buildings.filter(b => b.progress < 1 || b.upgradeProgress != null).length,
    construction: constructionObservation,
    town, final: {time: +sim.gameTime.toFixed(2), pop: sim.villagers.length, idle: states.idle || 0, states,
      buildings: sim.buildings.length, groundLots: sim.groundLots.length, food: Math.round(sim.resources.food), wood: Math.round(sim.resources.wood)},
    cacheOff, worldSize, saveDigest, saveNote, verifyBad, stats, cacheStats: sim.p2.dispatchCache?.stats?.() || null, reachabilityStats: sim.p2.reachability?.stats?.() || null, jobPruneStats: sim.p2.jobPrune?.stats?.() || null, idleTaskFactsStats: sim.p2.idleTaskFacts?.stats?.() || null, r4Profile: sim.p2.__r4Profile || null, perTickStats, incomingIndex: sim.p2.__incomingIndexStats || null, woodCache: sim.p2.__woodQueryCacheStats || null, idleBackoff: sim.p2.__idleBackoffStats || null,
  };
}

const results = [];
for (const N of pops) {
  console.log('running N=' + N + ' seconds=' + seconds + ' staff=' + staffMode);
  const r = await runOne(N, seconds);
  results.push(r);
  console.log('N=' + N, JSON.stringify({totalMs: r.totalMs, firstTickMs: r.firstTickMs, perSecondMs: r.perSecondMs, idle: r.final.idle,
    attempts: r.stats.attempts, assigned: r.stats.assigned, failed: r.stats.failed, tasks: r.stats.tasks, taskFail: r.stats.taskFail,
    calls: r.stats.calls, reachableApproach: r.stats.reachableApproach, findPath: r.stats.findPath}));
}
fs.mkdirSync(path.dirname(path.resolve(outPath)), {recursive: true});
fs.writeFileSync(path.resolve(outPath), JSON.stringify({
  note: 'Synthetic 64x64 pressure world. Used only to inspect default-staff idle retry scheduling; NOT legal economic sustainability.',
  completeAll,
  nearComplete,
  nearProgress,
  materialRatio,
  carrierFraction,
  builtAt: new Date().toISOString(), materialVersion: 2, seconds, dt: DT, staffMode, opt: opt || null, pops, results,
}, null, 2) + '\n');
console.log('wrote', outPath);
