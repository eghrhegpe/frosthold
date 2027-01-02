// 采集升级四臂实验：近仓/远仓 × 普通/升级，固定人口、工具实际覆盖、森林与营地。
//
// 场景：36×36 合法 32 人存档 f3-mid719-32.json（seed719，t=9150，pop32，tools13）。
// 固定 29 号营地（10,11）与其森林；隔离耕地与 2 号营地，只留 29 号营地供粮。
// 近仓臂：在 (8,7) 建粮仓（距营地中心约 4.5 格，实测不减少 29 号营地林格/季额度）；
// 远仓臂：不建近仓，沿用原村粮仓 (5,1) 与中央堆场。
// 两条升级臂：t=9152 对 29 号营地执行 upgradeGather（施工期照常采集）。
// 默认预热到 t=9270 后测 360 秒（t=9270→9630，冬春夏秋一个完整年度）；升级与近仓均已完工。
// 共同条件：同一 32 人存档、29 号营地位置与林格、工具库存/岗位/实际覆盖、季节起始时间相同；
// 近仓臂只在 (8,7) 增建粮仓（实测不改变 29 号营地 forestCells/seasonCapacity），远仓臂沿用原粮仓与中央堆场。
// 注意：采集工每批入库后会 release 再派工，工人身份会轮换；人秒按参与 29 号营地生产/搬运的所有村民累计。
//
// 人秒口径（只读探针，不改游戏规则）：在实验宿主里给 stepVillagersImpl 和 finishLot 注入只读采样。
// - work：29 号营地当班工人 state=working；
// - walk：29 号营地当班工人 state=toWork；
// - pickup：搬运工 state=toPickup 且批次 source=gather、来源营地为 29 号；
// - deliver：搬运工 state=return 且批次 source=gather、来源营地为 29 号；
// - gatherDelivered：finishLot 实际入库的来自 29 号营地的食物量（按 finishLot 前后批次余量差）。
// 批次号用 forageRangeStats(camp).seasonUsed 增量核对。
//
// 用法：node experiments/gather-upgrade-four-arm.mjs [--json=out.json] [--smoke]
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const i = a.indexOf('=');
  return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const savePath = 'experiments/fixtures/wilderness/f3-mid719-32.json';
const seed = 719;
const saveTime = 9150;
const warmup = args.warmup != null ? Number(args.warmup) : (args.smoke ? 120 : 120);
const windowSec = args.window != null ? Number(args.window) : (args.smoke ? 30 : 360);
const targetCampId = 29;
const nearGranarySite = [8, 7, 0];

const round = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;

function advanceUntil(api, tEnd, step = 5){
  for(let guard = 0; guard < 100000; guard++){
    const o = api.observe();
    if(o.time >= tEnd - 1e-4) break;
    const dt = Math.max(1, Math.min(step, Math.round(tEnd - o.time)));
    const r = api.execute({type: 'advance', seconds: dt});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
  }
}

function makeGatherProbe(){
  const sec = {work: 0, walk: 0, pickup: 0, deliver: 0, otherBusy: 0};
  const stores = {};
  const workers = {};
  const events = [];
  let sim = null, counting = false, campX = 0, campZ = 0, pending = null;
  let deliveredFood = 0, deliveredLots = 0, measureStart = 0;
  const probe = {
    bind(s){
      sim = s;
      const camp = s.buildings.find(b => b.id === targetCampId);
      campX = camp.x; campZ = camp.z;
    },
    start(t){ counting = true; measureStart = t; },
    stop(){ counting = false; },
    tick(dt){
      if(!counting || !sim) return;
      for(const v of sim.villagers){
        const onCamp = v.job && v.job.type === 'gather' && v.job.id === targetCampId;
        const lot = v.lot;
        const isOurLot = lot && lot.source === 'gather' && lot.fx === campX && lot.fz === campZ;
        let cat = null;
        if(isOurLot && v.state === 'toPickup') cat = 'pickup';
        else if(isOurLot && v.state === 'return') cat = 'deliver';
        else if(onCamp && v.state === 'working') cat = 'work';
        else if(onCamp && v.state === 'toWork') cat = 'walk';
        else if(onCamp && v.state !== 'idle') cat = 'otherBusy';
        if(cat){ sec[cat] += dt; const id = 'v' + sim.villagers.indexOf(v); const row = workers[id] ??= {work: 0, walk: 0, pickup: 0, deliver: 0, otherBusy: 0, home: v.homeHouseKey || null}; row[cat] += dt; }
      }
    },
    beforeFinish(v){
      const l = v.lot;
      if(!l) { pending = null; return; }
      pending = {ours: counting && l.source === 'gather' && l.fx === campX && l.fz === campZ && (l.since ?? 0) >= measureStart, before: Number(l.amount) || 0, since: Number(l.since) || 0, lotRef: l, store: l.store ? (l.store.type + '#' + l.store.id) : 'central'};
    },
    afterFinish(v){
      if(!pending) return;
      if(pending.ours){
        // 使用批次对象余量差（finishLot 可能部分入库）
        const after = Number(pending.lotRef.amount) || 0;
        const gain = Math.max(0, pending.before - after);
        if(gain > 1e-9){ deliveredFood += gain; deliveredLots += 1; stores[pending.store] = (stores[pending.store] || 0) + gain; if(events.length < 30) events.push({t: round(sim.gameTime), since: round(pending.since, 2), before: pending.before, after, gain, store: pending.store, lotId: pending.lotRef?.id}); }
      }
      pending = null;
    },
    snapshot(){
      const workersOut = {}; for(const [k, row] of Object.entries(workers)){workersOut[k] = Object.fromEntries(Object.entries(row).map(([kk, vv]) => [kk, round(vv, 1)]));}
      return {sec: {...sec}, deliveredFood: round(deliveredFood), deliveredLots, stores: {...stores}, workers: workersOut, events};
    },
  };
  return probe;
}

function makeSourcePatch(probe){
  return function(source, sandbox){
    sandbox.__gatherUpgradeProbe = probe;
    const stepAnchor = 'function stepVillagersImpl(dt){';
    if(source.indexOf(stepAnchor) < 0 || source.indexOf(stepAnchor) !== source.lastIndexOf(stepAnchor)) throw new Error('stepVillagersImpl anchor changed');
    source = source.replace(stepAnchor, stepAnchor + '\n if(globalThis.__gatherUpgradeProbe)globalThis.__gatherUpgradeProbe.tick(dt);');
    const finishAnchor = '     finishLot(v);';
    if(source.indexOf(finishAnchor) < 0 || source.indexOf(finishAnchor) !== source.lastIndexOf(finishAnchor)) throw new Error('finishLot anchor changed');
    source = source.replace(finishAnchor, '     if(globalThis.__gatherUpgradeProbe)globalThis.__gatherUpgradeProbe.beforeFinish(v);\n' + finishAnchor + '\n     if(globalThis.__gatherUpgradeProbe)globalThis.__gatherUpgradeProbe.afterFinish(v);');
    return source;
  };
}

function isolateOnlyCamp(api, keepId){
  const o = api.observe();
  let off = 0, failed = 0;
  for(const b of o.buildings){
    if(!b.active) continue;
    const isOtherGather = b.type === 'gather' && b.id !== keepId;
    const isPlot = b.type === 'plot';
    if(!isOtherGather && !isPlot) continue;
    const r = api.execute({type: 'setActive', buildingId: b.id, active: false});
    if(r?.ok) off++; else failed++;
  }
  return {off, failed};
}

function runArm(arm){
  const raw = fs.readFileSync(savePath, 'utf8');
  const probe = makeGatherProbe();
  const {api, sim} = bootGame(seed, {nativeRaw: raw, sourcePatch: makeSourcePatch(probe)});
  probe.bind(sim);
  api.advance(2); // t=9152
  const o0 = api.observe();
  const camp0 = sim.buildings.find(b => b.id === targetCampId);
  const stats0 = sim.forageRangeStats(camp0);
  const iso = isolateOnlyCamp(api, targetCampId);
  let granaryBuild = null;
  if(arm.near){
    granaryBuild = api.execute({type: 'build', building: 'granary', x: nearGranarySite[0], z: nearGranarySite[1], rot: nearGranarySite[2]});
    if(!granaryBuild?.ok) throw new Error('granary build failed: ' + JSON.stringify(granaryBuild));
  }
  let upgrade = null;
  if(arm.upgraded){
    const r = api.execute({type: 'upgradeGather', buildingId: targetCampId});
    if(!r?.ok) throw new Error('upgrade failed: ' + JSON.stringify(r));
    upgrade = {startedAt: round(api.observe().time), completedAt: null};
  }
  // 预热：到 t=saveTime+warmup，确保升级/近仓完工并让工人到位
  const tMeasureStart = saveTime + warmup;
  while(api.observe().time < tMeasureStart - 1e-4){
    const o = api.observe();
    const dt = Math.max(1, Math.min(5, Math.round(tMeasureStart - o.time)));
    const r = api.execute({type: 'advance', seconds: dt});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
    if(arm.upgraded && upgrade.completedAt == null){
      const ob = api.observe().buildings.find(b => b.id === targetCampId);
      if(ob?.variant === 'sortingShelf') upgrade.completedAt = round(api.observe().time);
    }
  }
  const oWarm = api.observe();
  const obWarm = oWarm.buildings.find(b => b.id === targetCampId);
  if(arm.upgraded && obWarm?.variant !== 'sortingShelf') throw new Error('upgrade not completed by measurement start');
  if(arm.near){
    const gs = oWarm.buildings.filter(b => b.type === 'granary');
    const ng = gs.find(b => b.x === nearGranarySite[0] && b.z === nearGranarySite[1]);
    if(!ng || !ng.complete) throw new Error('near granary not complete by measurement start: ' + JSON.stringify(ng));
  }
  const statsWarm = sim.forageRangeStats(camp0);
  const toolsWarm = {stock: oWarm.tools.stock, posts: oWarm.tools.posts, actualUsers: oWarm.tools.actualUsers, actualCoverage: round(oWarm.tools.actualCoverage, 3), actualMult: round(oWarm.tools.actualMult, 3)};
  // 测量窗口（逐 tick 记录采集相关人秒与入库）
  probe.start(tMeasureStart);
  let lastUsed = sim.forageRangeStats(camp0).seasonUsed;
  let batches = 0;
  let seasonResets = 0;
  const tEnd = tMeasureStart + windowSec;
  while(api.observe().time < tEnd - 1e-4){
    const o = api.observe();
    const dt = Math.max(1, Math.min(5, Math.round(tEnd - o.time)));
    const r = api.execute({type: 'advance', seconds: dt});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
    const used = sim.forageRangeStats(camp0).seasonUsed;
    if(used + 1e-9 >= lastUsed) batches += used - lastUsed; else { batches += used; seasonResets++; }
    lastUsed = used;
  }
  probe.stop();
  const oEnd = api.observe();
  const obEnd = oEnd.buildings.find(b => b.id === targetCampId);
  const p = probe.snapshot();
  const statsEnd = sim.forageRangeStats(camp0);
  return {
    arm: arm.name, near: arm.near, upgraded: arm.upgraded,
    isolated: iso,
    campStart: {x: camp0.x, z: camp0.z, forestCells: stats0.forestCells, seasonCapacity: round(stats0.seasonCapacity)},
    nearGranaryBuilt: granaryBuild ? granaryBuild.result : null,
    upgrade,
    warmupEnd: {time: round(oWarm.time), season: oWarm.season, campVariant: obWarm.variant, cycleMultiplier: obWarm.cycleMultiplier, crew: obWarm.crew, campCapacity: round(statsWarm.seasonCapacity), forestCells: statsWarm.forestCells},
    toolsAtWarmup: toolsWarm,
    window: {from: round(tMeasureStart), to: round(oEnd.time), seconds: windowSec, endSeason: oEnd.season},
    batchesGathered: round(batches),
    seasonResets,
    campEnd: {seasonCapacity: round(statsEnd.seasonCapacity), seasonUsed: round(statsEnd.seasonUsed), seasonRemaining: round(statsEnd.seasonRemaining), crew: obEnd.crew, status: obEnd.status, variant: obEnd.variant},
    personSeconds: {work: round(p.sec.work), walk: round(p.sec.walk), pickup: round(p.sec.pickup), deliver: round(p.sec.deliver), otherBusy: round(p.sec.otherBusy)},
    workers: p.workers,
    deliveredFood: p.deliveredFood,
    deliveredLots: p.deliveredLots,
    deliveryEventsSample: p.events,
    deliveryStores: p.stores,
    popEnd: oEnd.population.count,
    foodStockEnd: round(oEnd.resources.food),
  };
}

const allArms = [
  {name: 'near-normal', near: true, upgraded: false},
  {name: 'near-upgraded', near: true, upgraded: true},
  {name: 'far-normal', near: false, upgraded: false},
  {name: 'far-upgraded', near: false, upgraded: true},
];
const only = args.only ? String(args.only).split(',') : null;
const arms = only ? allArms.filter(a => only.includes(a.name)) : allArms;
const results = [];
for(const arm of arms){
  const t0 = Date.now();
  const r = runArm(arm);
  r.elapsedMs = Date.now() - t0;
  results.push(r);
  console.log(`== ${r.arm} (${(r.elapsedMs / 1000).toFixed(0)}s) batches ${r.batchesGathered} delivered ${r.deliveredFood} lots ${r.deliveredLots} work ${r.personSeconds.work}s walk ${r.personSeconds.walk}s pickup ${r.personSeconds.pickup}s deliver ${r.personSeconds.deliver}s otherBusy ${r.personSeconds.otherBusy}s variant ${r.campEnd.variant} stores ${JSON.stringify(r.deliveryStores)}`);
}

const byName = Object.fromEntries(results.map(r => [r.arm, r]));
const pct = (a, b) => a && b ? round((a / b - 1) * 100, 1) : null;
const workShare = r => r ? round(r.personSeconds.work / Math.max(1e-9, r.personSeconds.work + r.personSeconds.walk + r.personSeconds.pickup + r.personSeconds.deliver) * 100, 1) : null;
for(const r of results){
  r.workSecondsPerBatch = r.batchesGathered ? round(r.personSeconds.work / r.batchesGathered, 2) : null;
  r.participatingWorkers = Object.keys(r.workers).length;
}
const summary = {
  meta: {save: savePath, seed, warmupSeconds: warmup, windowSeconds: windowSec, campId: targetCampId, nearGranarySite, command: `node experiments/gather-upgrade-four-arm.mjs --warmup=${warmup} --window=${windowSec}`},
  arms: results,
  pairs: {
    nearUpgradeGainPct: pct(byName['near-upgraded']?.batchesGathered, byName['near-normal']?.batchesGathered),
    farUpgradeGainPct: pct(byName['far-upgraded']?.batchesGathered, byName['far-normal']?.batchesGathered),
    nearUpgradeDeliveredGainPct: pct(byName['near-upgraded']?.deliveredFood, byName['near-normal']?.deliveredFood),
    farUpgradeDeliveredGainPct: pct(byName['far-upgraded']?.deliveredFood, byName['far-normal']?.deliveredFood),
    nearNormalVsFarNormalPct: pct(byName['near-normal']?.batchesGathered, byName['far-normal']?.batchesGathered),
    nearNormalDeliveredVsFarNormalPct: pct(byName['near-normal']?.deliveredFood, byName['far-normal']?.deliveredFood),
    nearWorkSharePct: workShare(byName['near-normal']),
    farWorkSharePct: workShare(byName['far-normal']),
  },
};
console.log('\n== summary ==');
console.log(JSON.stringify(summary.pairs, null, 2));
if(args.json){ fs.writeFileSync(args.json, JSON.stringify(summary, null, 2)); console.log('wrote', args.json); }
