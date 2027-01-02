// 采集业实测：工具/升级、共享森林额度、以及大图（36×36）上的劳力/额度关系。
// 所有动作均走 GameAPI 合法动作（build/clearCells/setActive/upgradeGather/advance），不注入资源或状态。
//
// 用法：
//   node experiments/gather-capacity.mjs                      # 全部套件
//   node experiments/gather-capacity.mjs --suite=fresh        # 36×36 新图 1 vs 2 座相邻采集营地
//   node experiments/gather-capacity.mjs --suite=pop32        # 36×36 合法 32 人存档：升级前后（满工具）
//   node experiments/gather-capacity.mjs --suite=pop53        # 22×22 合法 53 人存档：低额度营地 升级前后
//   node experiments/gather-capacity.mjs --json=out.json
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const i = a.indexOf('=');
  return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const suites = args.suite ? String(args.suite).split(',') : ['fresh', 'pop32', 'pop53'];
const freshSeeds = args.seeds ? String(args.seeds).split(',').map(Number) : [11, 23];
const pop32Save = 'experiments/fixtures/wilderness/f3-mid719-32.json';
const pop53Save = 'experiments/fixtures/food-growth-50/saves/pop50-stable-3y-save-t6480.json';

const round = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n;
const foodDelivered = sim => Number(sim.deliveries.food || 0);

function buildingById(obs, id){ return obs.buildings.find(b => b.id === id); }
function campStats(sim, id){
  const b = sim.buildings.find(x => x.id === id);
  if(!b) return null;
  const s = sim.forageRangeStats(b);
  return {forestCells: s.forestCells, matureTrees: s.matureTrees, seasonCapacity: round(s.seasonCapacity), seasonUsed: round(s.seasonUsed), seasonRemaining: round(s.seasonRemaining)};
}

// 只停掉其它“产粮建筑”（耕地与其它采集营地），保留仓储/搬运/住房/道路等物流链，
// 避免把整村物流一起停掉导致“等待搬运”失真。
function isolateFoodProducer(api, keepGatherId){
  const o = api.observe();
  let off = 0;
  for(const b of o.buildings){
    if(!b.active) continue;
    const isOtherGather = b.type === 'gather' && b.id !== keepGatherId;
    const isPlot = b.type === 'plot';
    if(!isOtherGather && !isPlot) continue;
    const r = api.execute({type: 'setActive', buildingId: b.id, active: false});
    if(r?.ok) off++;
  }
  return off;
}

function advanceUntil(api, sim, tEnd, step = 5){
  for(let guard = 0; guard < 100000; guard++){
    const o = api.observe();
    if(o.time >= tEnd - 1e-4) break;
    const dt = Math.max(1, Math.min(step, Math.round(tEnd - o.time)));
    const r = api.execute({type: 'advance', seconds: dt});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
  }
}

// ---------- Suite fresh：36×36 新图、零库存、5 人，1 座 vs 2 座相邻采集营地 ----------
function runFresh(seed, camps){
  const {api, sim} = bootGame(seed);
  let o = api.observe();
  let first = null, second = null, cleared = false;
  const place = (near) => {
    const sites = api.sites('gather', 60);
    if(!sites.length) return null;
    const s = near
      ? sites.slice().sort((a, b) => Math.hypot(a[0] - near[0], a[1] - near[1]) - Math.hypot(b[0] - near[0], b[1] - near[1]))[0]
      : sites[0];
    return api.execute({type: 'build', building: 'gather', x: s[0], z: s[1], rot: s[2]});
  };
  const r1 = place(null);
  if(!r1?.ok) throw new Error('place first gather failed: ' + JSON.stringify(r1));
  while(o.time < 460){
    api.advance(1);
    o = api.observe();
    const gs = o.buildings.filter(b => b.type === 'gather');
    if(!first && gs[0]?.complete) first = [gs[0].x, gs[0].z];
    if(camps === 2 && !second && o.time >= 32 && gs.length < 2 && first){
      if(!cleared && o.wood.available < 3){
        const cs = api.clearingSites('fell', 5);
        if(cs.length >= 2){
          const r = api.execute({type: 'clearCells', tool: 'fell', cells: [{x: cs[0].x, z: cs[0].z}, {x: cs[1].x, z: cs[1].z}]});
          if(r?.ok) cleared = true;
        }
      } else if(o.wood.available >= 3 && gs[0]?.complete){
        const r = place(first);
        if(r?.ok) second = [r.result.x, r.result.z];
      }
    }
  }
  o = api.observe();
  const gs = sim.buildings.filter(b => b.type === 'gather');
  return {
    seed, camps,
    time: round(o.time),
    gatherBuilt: gs.length,
    deliveredFood: round(foodDelivered(sim)),
    perCampFood: round(foodDelivered(sim) / Math.max(1, gs.length)),
    pop: o.population.count,
    foodStock: round(o.resources.food),
    health: round(o.population.health),
    campsDetail: gs.map(b => {
      const st = sim.forageRangeStats(b);
      const ob = buildingById(o, b.id);
      return {id: b.id, x: b.x, z: b.z, frontier: !!b.frontierCamp, complete: b.progress >= 1, crew: ob?.crew, seasonCapacity: round(st.seasonCapacity), seasonUsed: round(st.seasonUsed), seasonRemaining: round(st.seasonRemaining)};
    }),
  };
}

function suiteFresh(){
  const rows = [];
  for(const seed of freshSeeds){
    rows.push(runFresh(seed, 1));
    rows.push(runFresh(seed, 2));
  }
  return rows;
}

// ---------- Suite pop32：36×36 合法 32 人存档，满工具，升级一个劳力受限营地 ----------
function runUpgradeArm(savePath, seed, saveTime, targetId, {warmup, window, upgraded}){
  const raw = fs.readFileSync(savePath, 'utf8');
  const {api, sim} = bootGame(seed, {nativeRaw: raw});
  api.advance(2);
  let o = api.observe();
  const beforeTools = {stock: o.tools.stock, posts: o.tools.posts, coverage: round(o.tools.coverage, 3)};
  const off = isolateFoodProducer(api, targetId);
  let upgrade = null;
  if(upgraded){
    const r = api.execute({type: 'upgradeGather', buildingId: targetId});
    if(!r?.ok) throw new Error('upgradeGather failed: ' + JSON.stringify(r));
    upgrade = {startedAt: round(api.observe().time), completedAt: null};
  }
  if(upgraded){
    while(api.observe().time < saveTime + warmup - 1e-4){
      const o = api.observe();
      const dt = Math.max(1, Math.min(5, Math.round(saveTime + warmup - o.time)));
      const r = api.execute({type: 'advance', seconds: dt});
      if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
      if(upgrade.completedAt == null && buildingById(api.observe(), targetId)?.variant === 'sortingShelf') upgrade.completedAt = round(api.observe().time);
    }
    upgrade.doneAtWarmup = buildingById(api.observe(), targetId)?.variant === 'sortingShelf';
    if(upgrade.doneAtWarmup && upgrade.completedAt == null) upgrade.completedAt = '<=warmup-end';
  } else {
    advanceUntil(api, sim, saveTime + warmup, 5);
  }
  const oWarm = api.observe();
  const f0 = foodDelivered(sim);
  const t0 = oWarm.time;
  const camp0 = sim.buildings.find(x => x.id === targetId);
  let lastUsed = sim.forageRangeStats(camp0).seasonUsed;
  let batches = 0;
  let seasonResets = 0;
  for(let guard = 0; guard < 10000; guard++){
    const cur = api.observe();
    if(cur.time >= saveTime + warmup + window - 1e-4) break;
    const dt = Math.max(1, Math.min(5, Math.round(saveTime + warmup + window - cur.time)));
    const r = api.execute({type: 'advance', seconds: dt});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
    const used = sim.forageRangeStats(camp0).seasonUsed;
    if(used + 1e-9 >= lastUsed) batches += used - lastUsed;
    else { batches += used; seasonResets++; }
    lastUsed = used;
  }
  const oEnd = api.observe();
  const obEnd = buildingById(oEnd, targetId);
  return {
    upgraded,
    targetId,
    isolatedBuildingsOff: off,
    toolsBefore: beforeTools,
    toolsActualAtWarmup: {actualUsers: oWarm.tools.actualUsers, actualCoverage: round(oWarm.tools.actualCoverage, 3), actualMult: round(oWarm.tools.actualMult, 3)},
    window: {from: round(t0), to: round(oEnd.time), seconds: window},
    upgrade,
    batchesGathered: round(batches, 2),
    seasonResets,
    deliveredFoodDelta: round(foodDelivered(sim) - f0),
    campEnd: campStats(sim, targetId),
    campCrewEnd: obEnd?.crew,
    campStatusEnd: obEnd?.status,
    variantEnd: obEnd?.variant,
    cycleMultiplier: obEnd?.cycleMultiplier,
    popEnd: oEnd.population.count,
    foodStockEnd: round(oEnd.resources.food),
  };
}

function suitePop32(){
  // 36×36 合法存档 t=9150（夏）；营地 29 可升级、额度 ~170/季，远离额度上限。
  // 升级改造约 38s 完工；统一在 t=9240 起测 180s（两季），给两条臂相同的稳态窗口。
  const opts = {warmup: 90, window: 180};
  const base = runUpgradeArm(pop32Save, 719, 9150, 29, {...opts, upgraded: false});
  const up = runUpgradeArm(pop32Save, 719, 9150, 29, {...opts, upgraded: true});
  return {baseline: base, upgraded: up};
}

// ---------- Suite pop53：22×22 合法 53 人存档，两座可升级营地的单季基线 ----------
function suitePop53(){
  const raw = fs.readFileSync(pop53Save, 'utf8');
  const j = JSON.parse(raw);
  const time = Math.floor(j.gameTime);
  // 存档 t=6480 为春季开始；统一在 t=6482 隔离目标营地，测到 t=6570（本季结束）。
  // 说明：该存档人口 53、建筑多，单 tick 约 0.5s；升级改造施工在本窗口内无法完工，
  // 因此升级效果只在 36×36 pop32 存档（施工约 40s）上测，本套件只测旧图营地的单季产出与额度。
  const warmup = 2;
  const window = 90 - warmup;
  const opts = {warmup, window, upgraded: false};
  const lowBase = runUpgradeArm(pop53Save, 2027, time, 34, opts);
  const midBase = runUpgradeArm(pop53Save, 2027, time, 56, opts);
  return {lowCap: {baseline: lowBase}, midCap: {baseline: midBase}};
}

const out = {};
if(suites.includes('fresh')) out.fresh = suiteFresh();
if(suites.includes('pop32')) out.pop32 = suitePop32();
if(suites.includes('pop53')) out.pop53 = suitePop53();

if(args.json){
  fs.writeFileSync(args.json, JSON.stringify(out, null, 2));
  console.log('wrote', args.json);
}

function printFresh(rows){
  console.log('\n== fresh 36×36 zero-stock pop5 (t=460, 约1.3年) ==');
  for(const r of rows){
    console.log(`seed ${r.seed} camps ${r.camps}: delivered ${r.deliveredFood} (perCamp ${r.perCampFood}) pop ${r.pop} foodStock ${r.foodStock} health ${r.health} detail ${JSON.stringify(r.campsDetail)}`);
  }
}
function printArm(label, arm){
  console.log(`  ${label}: batchesGathered ${arm.batchesGathered} (deliveredFoodDelta ${arm.deliveredFoodDelta}, resets ${arm.seasonResets}) over ${arm.window.seconds}s [${arm.window.from}→${arm.window.to}], tools ${JSON.stringify(arm.toolsBefore)} actual@warmup ${JSON.stringify(arm.toolsActualAtWarmup)}, upgrade ${JSON.stringify(arm.upgrade)}, end quota ${JSON.stringify(arm.campEnd)}, variant ${arm.variantEnd} mult ${arm.cycleMultiplier}, crew ${arm.campCrewEnd}`);
}
if(out.fresh) printFresh(out.fresh);
if(out.pop32){
  console.log('\n== pop32 36×36 legal save (camp 29, quota ~171.5/season) ==');
  printArm('baseline', out.pop32.baseline);
  printArm('upgraded', out.pop32.upgraded);
  const b = out.pop32.baseline.batchesGathered, u = out.pop32.upgraded.batchesGathered;
  console.log('  batches delta', round(u - b), 'ratio', round(u / Math.max(1e-9, b), 3));
}
if(out.pop53){
  console.log('\n== pop53 22×22 legal save (t6480 spring, baseline only) ==');
  console.log(' lowCap camp34 (quota 12/season):');
  printArm('baseline', out.pop53.lowCap.baseline);
  console.log(' midCap camp56 (quota 24.5/season):');
  printArm('baseline', out.pop53.midCap.baseline);
}
