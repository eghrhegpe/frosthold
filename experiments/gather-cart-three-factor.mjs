// 采集物流三因素实验：仓距（近/远）× 搬运方式（普通/市集推车）× 采集营地（普通/升级）。
//
// 两个合法存档预设：
//   --preset=clean（默认）：22×22 25 人 pop25-legal-save-3240.json（seed2027，t=3240，石7，木159，无农田积压）；
//     目标 34 号采集营地 (6,10)，近仓 (4,10)，市集 (7,-5)，默认预热 240 秒后测量。
//   --preset=wild：36×36 32 人 f3-mid719-32.json（seed719，t=9150，石6；含 307 条历史农田在途批次，会抢占推车）；
//     目标 29 号采集营地 (10,11)，近仓 (8,7)，市集 (-6,-1)，默认预热 120 秒后测量。
// 隔离：停用其他采集营地、全部耕地与伐木营地（避免小图森林被伐木持续消耗），只留目标营地供粮。
// 所有臂都在同一市集点位建市集（7木3石），使建筑占地与材料支出一致；普通搬运臂在市集完工后立即停用，
// 市集推车臂保留默认 2 名小贩。近仓臂建粮仓（5木），远仓臂沿用原粮仓/中央堆场。
// 升级臂对目标营地执行 upgradeGather（2石）；为避开“生产工人已占 site.workers 时升级施工不推进”的既有机制，
// 所有建造/升级动作都在推进时间之前下达。
//
// 口径（只读探针，不改生产规则）：给 stepVillagersImpl 和 finishLot 注入只读采样。
// - work/walk：目标营地当班工人 working / toWork；
// - pickup/deliver：搬运来源为目标营地新批次的 toPickup / return，按搬运者 job.type==='market' 与 v.lot
//   （与 villagerUsesCart(v) 同口径）拆成 cart（推车）与 foot（普通）；
// - 单趟耗时：按批次 id 逐 tick 累计 toPickup 秒数与 return 秒数，只统计测量窗口内新产并完成的批次；
// - 主吞吐指标：finishLot 前后批次余量差，只计 lot.since >= measureStart 的目标营地新批次（deliveredFood / deliveredLots）；
// - seasonUsed 增量只作配额余量辅助参考；其跨季/小图口径与实际入库批次不严格 1:1，不用于主结论。
//
// 调度对照（--dispatch=old|same-tick，默认 old）：old 保持主线现行认领顺序；same-tick 仅通过只读实验
// sourcePatch 在 dropGoods 掉落新采集粮批次的同一 tick 内、释放生产工人之前，让在岗未携货的市集小贩
// 优先 offerPickup（等价于主线“下一 tick 市集优先”提前到掉落当前 tick；不改主线源码/规则）。
// 额外观测：全村餐饮入库 allDeliveredFood/allDeliveredLots（finishLot 所有食物类批次），
// foodStockStart/End，普通村民承运人秒 pickupFoot+deliverFoot，推车承运占比。
//
// 用法：node experiments/gather-cart-three-factor.mjs [--preset=clean|wild] [--dispatch=old|same-tick]
//        [--json=out.json] [--only=arm1,arm2] [--warmup=240] [--window=1080] [--smoke]
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const i = a.indexOf('=');
  return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const presets = {
  wild: {
    savePath: 'experiments/fixtures/wilderness/f3-mid719-32.json', seed: 719, saveTime: 9150, targetCampId: 29,
    nearGranarySite: [8, 7, 0], marketSite: [-6, -1, 0],
    note: '36x36/32人合法存档；含307条历史农田在途批次，会抢占市集搬运工',
  },
  clean: {
    savePath: 'experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json', seed: 2027, saveTime: 3240, targetCampId: 34,
    nearGranarySite: [4, 10, 0], marketSite: [7, -5, 0],
    note: '22x22/25人合法存档；仅5条木柴/木材在途，无农田积压',
  },
};
const dispatchMode = args.dispatch || 'old';
if(!['old','same-tick'].includes(dispatchMode)) throw new Error('unknown dispatch: ' + dispatchMode);
const traceEnabled = !!args.trace;
const preset = presets[args.preset || 'clean'];
if(!preset) throw new Error('unknown preset: ' + args.preset);
const savePath = preset.savePath;
const seed = preset.seed;
const saveTime = preset.saveTime;
const warmup = args.warmup != null ? Number(args.warmup) : ((args.preset || 'clean') === 'clean' ? 240 : 120);
const windowSec = args.window != null ? Number(args.window) : (args.smoke ? 30 : 360);
const targetCampId = preset.targetCampId;
const nearGranarySite = preset.nearGranarySite;
const marketSite = preset.marketSite;

const round = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
const median = arr => { if(!arr.length) return null; const s=[...arr].sort((a,b)=>a-b); return s[Math.floor(s.length/2)]; };

function makeGatherProbe(){
  const sec = {work: 0, walk: 0, pickup: 0, deliver: 0, pickupCart: 0, pickupFoot: 0, deliverCart: 0, deliverFoot: 0, cartAny: 0, marketWorking: 0};
  const stores = {};
  const workers = {};
  const trips = new Map();
  const cartWorkerIds = new Set();
  const completedTripSeconds = {cart: {pickup: [], deliver: []}, foot: {pickup: [], deliver: []}};
  let sim = null, counting = false, campX = 0, campZ = 0, pending = null;
  let deliveredFood = 0, deliveredLots = 0, measureStart = 0;
  let allDeliveredFood = 0, allDeliveredLots = 0;
  const deliveryEvents = [];
  const allBySourceKind = {};
  const traceEvents = [], tracePopSamples = [];
  const tracePrev = new Map(), dropById = new Map();
  let lastPopSample = -1e9;
  const probe = {
    counting: false,
    debugPriority: {drops:0, marketSamples:0, states:{}, tried:0, won:0},
    bind(s){
      sim = s;
      const camp = s.buildings.find(b => b.id === targetCampId);
      campX = camp.x; campZ = camp.z;
    },
    start(t){ counting = true; probe.counting = true; measureStart = t; },
    stop(){ counting = false; probe.counting = false; },
    onDrop(b, l, v){
      if(!traceEnabled || !sim) return;
      const idx = sim.villagers.indexOf(v);
      const now = round(Number(sim.gameTime) || 0);
      const market = [];
      let idleOthers = 0;
      for(let i = 0; i < sim.villagers.length; i++){
        const w = sim.villagers[i];
        if(w !== v && w.state === 'idle' && !w.lot && w.job == null) idleOthers++;
        if(w.job?.type === 'market') market.push({v: 'v' + i, state: w.state, lot: w.lot ? w.lot.id : null, active: w.job.active !== false});
      }
      dropById.set(l.id, {t: now, worker: 'v' + idx});
      traceEvents.push({t: now, type: 'drop', lotId: l.id, worker: 'v' + idx, amount: round(l.amount), x: round(v.x, 2), z: round(v.z, 2), lotX: round(l.x, 2), lotZ: round(l.z, 2), idleOthers, market});
    },
    tick(dt){
      if(!sim) return;
      if(traceEnabled){
        const now = round(Number(sim.gameTime) || 0);
        if(now - lastPopSample >= 60){
          lastPopSample = now;
          tracePopSamples.push({t: now, villagers: sim.villagers.length, food: round(Number(sim.resources?.food) || 0)});
        }
        for(let i = 0; i < sim.villagers.length; i++){
          const v = sim.villagers[i];
          const id = 'v' + i;
          const onCamp = v.job && v.job.type === 'gather' && v.job.id === targetCampId;
          const campCat = onCamp ? (v.state === 'toWork' ? 'toWork' : v.state === 'working' ? 'working' : v.state) : 'none';
          const lotId = v.lot ? v.lot.id : null;
          const prev = tracePrev.get(id) || {camp: 'none', lot: null};
          if(campCat !== prev.camp && (campCat !== 'none' || prev.camp !== 'none')){
            traceEvents.push({t: now, type: 'camp', v: id, from: prev.camp, to: campCat, x: round(v.x, 2), z: round(v.z, 2), job: v.job?.type || null});
          }
          if(lotId !== prev.lot){
            const l = v.lot;
            if(l && l.source === 'gather' && l.fx === campX && l.fz === campZ){
              const d = dropById.get(l.id);
              traceEvents.push({t: now, type: 'claim', v: id, lotId: l.id, cart: !!(v.job?.type === 'market'), state: v.state, x: round(v.x, 2), z: round(v.z, 2), delay: d ? round(now - d.t) : null});
            }
            prev.lot = lotId;
          }
          prev.camp = campCat;
          tracePrev.set(id, prev);
        }
      }
      if(!counting) return;
      for(const v of sim.villagers){
        const isMarketJob = v.job && v.job.type === 'market';
        const isCart = isMarketJob && !!v.lot;
        if(isMarketJob){ sec.marketWorking += dt; cartWorkerIds.add('v' + sim.villagers.indexOf(v)); }
        if(isCart) sec.cartAny += dt;
        const onCamp = v.job && v.job.type === 'gather' && v.job.id === targetCampId;
        const lot = v.lot;
        const isOurLot = lot && lot.source === 'gather' && lot.fx === campX && lot.fz === campZ;
        let cat = null;
        if(isOurLot && v.state === 'toPickup') cat = 'pickup';
        else if(isOurLot && v.state === 'return') cat = 'deliver';
        else if(onCamp && v.state === 'working') cat = 'work';
        else if(onCamp && v.state === 'toWork') cat = 'walk';
        if(cat){
          sec[cat] += dt;
          if(cat === 'pickup' || cat === 'deliver'){
            const suffix = isCart ? 'Cart' : 'Foot';
            sec[cat + suffix] += dt;
            const id = lot.id;
            let tr = trips.get(id);
            if(!tr){ tr = {carrier: isCart ? 'cart' : 'foot', pickup: 0, deliver: 0, completed: false}; trips.set(id, tr); }
            if(cat === 'pickup') tr.pickup += dt; else tr.deliver += dt;
          }
          const id = 'v' + sim.villagers.indexOf(v); const row = workers[id] ??= {work: 0, walk: 0, pickup: 0, deliver: 0};
          row[cat] += dt;
        }
      }
    },
    beforeFinish(v, now){
      const l = v.lot;
      if(!l){ pending = null; return; }
      pending = {
        ours: counting && l.source === 'gather' && l.fx === campX && l.fz === campZ && (l.since ?? 0) >= measureStart,
        before: Number(l.amount) || 0, since: Number(l.since) || 0, lotRef: l,
        cart: !!(v.job && v.job.type === 'market' && v.lot),
        store: l.store ? (l.store.type + '#' + l.store.id) : 'central', lotId: l.id,
        kind: l.kind || null, foodKind: l.foodKind || null, source: l.source || null,
        t: Number(now) || 0,
      };
    },
    afterFinish(v){
      if(!pending) return;
      const after = Number(pending.lotRef.amount) || 0;
      const gain = Math.max(0, pending.before - after);
      const foodKinds = ['food','flour','rawGrain','hunter'];
      if(gain > 1e-9 && foodKinds.includes(pending.kind)){
        allDeliveredFood += gain; allDeliveredLots += 1;
        const key = [pending.kind, pending.foodKind || '', pending.source || '', pending.store].join('|');
        allBySourceKind[key] = round((allBySourceKind[key] || 0) + gain);
        if(traceEnabled) traceEvents.push({t: round(pending.t), type: 'deliver', v: 'v' + sim.villagers.indexOf(v), lotId: pending.lotId, carrier: pending.cart ? 'cart' : 'foot', kind: pending.kind, foodKind: pending.foodKind, source: pending.source, store: pending.store, gain: round(gain)});
      }
      if(pending.ours && gain > 1e-9){
        deliveredFood += gain; deliveredLots += 1;
        stores[pending.store] = (stores[pending.store] || 0) + 1;
        deliveryEvents.push({t: round(pending.t), store: pending.store, carrier: pending.cart ? 'cart' : 'foot', amount: round(gain)});
        const tr = trips.get(pending.lotId);
        if(tr && !tr.completed){
          tr.completed = true;
          completedTripSeconds[tr.carrier].pickup.push(tr.pickup);
          completedTripSeconds[tr.carrier].deliver.push(tr.deliver);
        }
      }
      pending = null;
    },
    snapshot(){
      const workersOut = {};
      for(const [k, row] of Object.entries(workers)) workersOut[k] = Object.fromEntries(Object.entries(row).map(([kk, vv]) => [kk, round(vv, 2)]));
      const tripStats = {};
      for(const c of ['cart', 'foot']){
        const p = completedTripSeconds[c].pickup, d = completedTripSeconds[c].deliver;
        tripStats[c] = {
          completedTrips: p.length,
          pickupMean: p.length ? round(p.reduce((a, b) => a + b, 0) / p.length) : null,
          pickupMedian: p.length ? round(median(p)) : null,
          deliverMean: d.length ? round(d.reduce((a, b) => a + b, 0) / d.length) : null,
          deliverMedian: d.length ? round(median(d)) : null,
        };
      }
      return {sec: {...sec}, deliveredFood: round(deliveredFood), deliveredLots, allDeliveredFood: round(allDeliveredFood), allDeliveredLots, allBySourceKind: {...allBySourceKind}, stores: {...stores}, workers: workersOut, tripStats, cartWorkerIds: [...cartWorkerIds], deliveryEvents, debugPriority: probe.debugPriority, traceEvents, tracePopSamples};
    },
  };
  return probe;
}

function makeSourcePatch(probe, dispatch='old'){
  return function(source, sandbox){
    sandbox.__gatherCartProbe = probe;
    sandbox.__gatherCartSameTickPriority = dispatch === 'same-tick';
    const stepAnchor = 'function stepVillagersImpl(dt){';
    if(source.indexOf(stepAnchor) < 0 || source.indexOf(stepAnchor) !== source.lastIndexOf(stepAnchor)) throw new Error('stepVillagersImpl anchor changed');
    source = source.replace(stepAnchor, stepAnchor + '\n if(globalThis.__gatherCartProbe)globalThis.__gatherCartProbe.tick(dt);');
    const finishAnchor = '     finishLot(v);';
    if(source.indexOf(finishAnchor) < 0 || source.indexOf(finishAnchor) !== source.lastIndexOf(finishAnchor)) throw new Error('finishLot anchor changed');
    source = source.replace(finishAnchor, '     if(globalThis.__gatherCartProbe)globalThis.__gatherCartProbe.beforeFinish(v, typeof gameTime === \'number\' ? gameTime : 0);\n' + finishAnchor + '\n     if(globalThis.__gatherCartProbe)globalThis.__gatherCartProbe.afterFinish(v);');
    if(dispatch === 'same-tick' || traceEnabled){
      const dropAnchor = ' syncDrops();\n if(keepWorker)return;\n releaseVillager(v);';
      if(source.indexOf(dropAnchor) < 0 || source.indexOf(dropAnchor) !== source.lastIndexOf(dropAnchor)) throw new Error('dropGoods anchor changed');
      const traceHook = `\n if(globalThis.__gatherCartProbe && b?.type === 'gather' && kind === 'food') globalThis.__gatherCartProbe.onDrop(b, l, v);`;
      const priorityPatch = dispatch === 'same-tick' ? `
 if(globalThis.__gatherCartSameTickPriority && b?.type === 'gather' && kind === 'food' && !keepWorker && l.amount > 0 && !l.worker){
  const __dbg = globalThis.__gatherCartProbe?.counting ? globalThis.__gatherCartProbe.debugPriority : null;
  if(__dbg){
   __dbg.drops++;
   for(const w of villagers){ if(w.job?.type === 'market'){ __dbg.marketSamples++; const k = w.state + '/' + (w.lot ? 'lot' : 'free') + '/' + w.job.active; __dbg.states[k] = (__dbg.states[k] || 0) + 1; } }
  }
  for(const w of villagers){
   if(w === v || w.state !== 'working' || w.job?.type !== 'market' || w.job.active === false || w.job.removed) continue;
   if(__dbg) __dbg.tried++;
   const market = w.job, retry = w.pickupRetry;
   w.pickupRetry = 0; // 新批次掉落属于新的认领事件，不受本 tick 稍早失败写入的 pickupRetry 阻挡
   if(offerPickup(w, [l], new Set(), false)){ w.job = market; invalidateDispatchRoleCounts(); if(__dbg) __dbg.won++; break; }
   w.pickupRetry = retry;
  }
 }` : '';
      const dropPatch = ` syncDrops();${traceHook}${priorityPatch}
 if(keepWorker)return;
 releaseVillager(v);`;
      source = source.replace(dropAnchor, dropPatch);
    }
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
    const isLumber = b.type === 'lumber';
    if(!isOtherGather && !isPlot && !isLumber) continue;
    const r = api.execute({type: 'setActive', buildingId: b.id, active: false});
    if(r?.ok) off++; else failed++;
  }
  return {off, failed};
}

function runArm(arm, dispatch='old'){
  const raw = fs.readFileSync(savePath, 'utf8');
  const probe = makeGatherProbe();
  const {api, sim} = bootGame(seed, {nativeRaw: raw, sourcePatch: makeSourcePatch(probe, dispatch)});
  probe.bind(sim);
  // 先下达建造/升级，再推进时间：升级施工入口与生产岗位共用 site.workers，
  // 若目标营地已先被派满生产工人，offerConstruction 会跳过它（既有机制；脚本在此避开）。
  const camp0 = sim.buildings.find(b => b.id === targetCampId);
  const stats0 = sim.forageRangeStats(camp0);
  const iso = isolateOnlyCamp(api, targetCampId);
  // 所有臂都建同一座市集，保证建筑占地/材料支出/施工行为一致；普通搬运臂完工后停用。
  const marketBuild = api.execute({type: 'build', building: 'market', x: marketSite[0], z: marketSite[1], rot: marketSite[2]});
  if(!marketBuild?.ok) throw new Error('market build failed: ' + JSON.stringify(marketBuild));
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
  const tMeasureStart = saveTime + warmup;
  const marketState = {completedAt: null, deactivatedAt: null};
  let marketId = null;
  while(api.observe().time < tMeasureStart - 1e-4){
    const o = api.observe();
    const dt = Math.max(1, Math.min(2, Math.round(tMeasureStart - o.time)));
    const r = api.execute({type: 'advance', seconds: dt});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
    const ob = api.observe();
    if(arm.upgraded && upgrade.completedAt == null){
      const cb = ob.buildings.find(b => b.id === targetCampId);
      if(cb?.variant === 'sortingShelf') upgrade.completedAt = round(ob.time);
    }
    const mb = ob.buildings.find(b => b.type === 'market' && b.x === marketSite[0] && b.z === marketSite[1]);
    if(mb){ marketId = mb.id; if(mb.complete && marketState.completedAt == null) marketState.completedAt = round(ob.time); }
    if(!arm.cart && mb?.complete && marketState.deactivatedAt == null){
      const off = api.execute({type: 'setActive', buildingId: mb.id, active: false});
      if(!off?.ok) throw new Error('market deactivate failed: ' + JSON.stringify(off));
      marketState.deactivatedAt = round(api.observe().time);
    }
  }
  const oWarm = api.observe();
  const obWarm = oWarm.buildings.find(b => b.id === targetCampId);
  if(arm.upgraded && obWarm?.variant !== 'sortingShelf') throw new Error('upgrade not completed by measurement start');
  if(arm.near){
    const ng = oWarm.buildings.find(b => b.type === 'granary' && b.x === nearGranarySite[0] && b.z === nearGranarySite[1]);
    if(!ng || !ng.complete) throw new Error('near granary not complete by measurement start: ' + JSON.stringify(ng));
  }
  const mbWarm = oWarm.buildings.find(b => b.type === 'market' && b.x === marketSite[0] && b.z === marketSite[1]);
  if(!mbWarm || !mbWarm.complete) throw new Error('market not complete by measurement start: ' + JSON.stringify(mbWarm));
  if(arm.cart && (!(mbWarm.crew > 0) || !mbWarm.active)) throw new Error('cart market not staffed/active at warmup: ' + JSON.stringify(mbWarm));
  if(!arm.cart && mbWarm.active) throw new Error('foot arm market still active');
  const statsWarm = sim.forageRangeStats(camp0);
  const toolsWarm = {stock: oWarm.tools.stock, posts: oWarm.tools.posts, actualUsers: oWarm.tools.actualUsers, actualCoverage: round(oWarm.tools.actualCoverage, 3), actualMult: round(oWarm.tools.actualMult, 3)};
  const marketWarm = {id: mbWarm.id, active: mbWarm.active, crew: mbWarm.crew, staffLimit: mbWarm.staffLimit, completedAt: marketState.completedAt, deactivatedAt: marketState.deactivatedAt};

  const foodStockStart = Number(oWarm.resources.food) || 0;
  probe.start(tMeasureStart);
  let lastUsed = sim.forageRangeStats(camp0).seasonUsed;
  let batches = 0;
  let seasonResets = 0;
  const tEnd = tMeasureStart + windowSec;
  while(api.observe().time < tEnd - 1e-4){
    const o = api.observe();
    const dt = Math.max(1, Math.min(1, Math.round(tEnd - o.time)));
    const r = api.execute({type: 'advance', seconds: dt});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
    const used = sim.forageRangeStats(camp0).seasonUsed;
    if(used + 1e-9 >= lastUsed) batches += used - lastUsed; else { batches += used; seasonResets++; }
    lastUsed = used;
  }
  probe.stop();
  const oEnd = api.observe();
  const obEnd = oEnd.buildings.find(b => b.id === targetCampId);
  const mbEnd = oEnd.buildings.find(b => b.type === 'market' && b.x === marketSite[0] && b.z === marketSite[1]);
  const p = probe.snapshot();
  const statsEnd = sim.forageRangeStats(camp0);
  const sumBatches = p.tripStats.cart.completedTrips + p.tripStats.foot.completedTrips;
  return {
    arm: arm.name, dispatch, near: arm.near, cart: arm.cart, upgraded: arm.upgraded,
    isolated: iso,
    campStart: {x: camp0.x, z: camp0.z, forestCells: stats0.forestCells, seasonCapacity: round(stats0.seasonCapacity)},
    nearGranaryBuilt: granaryBuild ? granaryBuild.result : null,
    marketBuilt: marketBuild.result,
    upgrade,
    marketWarm,
    warmupEnd: {time: round(oWarm.time), season: oWarm.season, campVariant: obWarm.variant, cycleMultiplier: obWarm.cycleMultiplier, crew: obWarm.crew, campCapacity: round(statsWarm.seasonCapacity), forestCells: statsWarm.forestCells},
    toolsAtWarmup: toolsWarm,
    window: {from: round(tMeasureStart), to: round(oEnd.time), seconds: windowSec, endSeason: oEnd.season},
    batchesGathered: round(batches),
    seasonResets,
    campEnd: {seasonCapacity: round(statsEnd.seasonCapacity), seasonUsed: round(statsEnd.seasonUsed), seasonRemaining: round(statsEnd.seasonRemaining), crew: obEnd.crew, status: obEnd.status, variant: obEnd.variant},
    marketEnd: {active: mbEnd?.active, crew: mbEnd?.crew, staffLimit: mbEnd?.staffLimit},
    personSeconds: {
      work: round(p.sec.work), walk: round(p.sec.walk), pickup: round(p.sec.pickup), deliver: round(p.sec.deliver),
      pickupCart: round(p.sec.pickupCart), pickupFoot: round(p.sec.pickupFoot),
      deliverCart: round(p.sec.deliverCart), deliverFoot: round(p.sec.deliverFoot),
      cartAny: round(p.sec.cartAny), marketWorking: round(p.sec.marketWorking),
    },
    workers: p.workers,
    cartWorkerIds: p.cartWorkerIds,
    deliveredFood: p.deliveredFood,
    deliveredLots: p.deliveredLots,
    allDeliveredFood: p.allDeliveredFood,
    allDeliveredLots: p.allDeliveredLots,
    foodStockStart: round(foodStockStart),
    ordinaryCarrierSeconds: round(p.sec.pickupFoot + p.sec.deliverFoot),
    allBySourceKind: p.allBySourceKind,
    villagerCountEnd: sim.villagers.length,
    deliveryLotsByCarrier: {cart: p.tripStats.cart.completedTrips, foot: p.tripStats.foot.completedTrips},
    deliveryEvents: p.deliveryEvents,
    debugPriority: p.debugPriority,
    ...(traceEnabled ? {trace: {popSamples: p.tracePopSamples, events: p.traceEvents}} : {}),
    tripStats: p.tripStats,
    deliveryStores: p.stores,
    popEnd: oEnd.population.count,
    foodStockEnd: round(oEnd.resources.food),
  };
}

const allArms = [];
for(const near of [true, false]) for(const cart of [false, true]) for(const upgraded of [false, true]){
  allArms.push({name: `${near ? 'near' : 'far'}-${cart ? 'cart' : 'foot'}-${upgraded ? 'upgraded' : 'normal'}`, near, cart, upgraded});
}
const only = args.only ? String(args.only).split(',') : null;
const arms = only ? allArms.filter(a => only.includes(a.name)) : allArms;
const results = [];
for(const arm of arms){
  const t0 = Date.now();
  const r = runArm(arm, dispatchMode);
  r.elapsedMs = Date.now() - t0;
  r.workSecondsPerBatch = r.deliveredLots ? round(r.personSeconds.work / r.deliveredLots, 2) : null;
  results.push(r);
  const deliveredTotal = r.deliveryLotsByCarrier.cart + r.deliveryLotsByCarrier.foot;
  const cartPct = deliveredTotal ? round(r.deliveryLotsByCarrier.cart / deliveredTotal * 100, 1) : null;
  console.log(`== ${r.arm} (${(r.elapsedMs / 1000).toFixed(0)}s) batches ${r.batchesGathered} delivered ${r.deliveredFood} lots ${r.deliveredLots} cartShare ${cartPct}% work ${r.personSeconds.work}s walk ${r.personSeconds.walk}s pickup ${r.personSeconds.pickup}s(cart ${r.personSeconds.pickupCart}/foot ${r.personSeconds.pickupFoot}) deliver ${r.personSeconds.deliver}s(cart ${r.personSeconds.deliverCart}/foot ${r.personSeconds.deliverFoot}) work/batch ${r.workSecondsPerBatch}s stores ${JSON.stringify(r.deliveryStores)}`);
}

const byName = Object.fromEntries(results.map(r => [r.arm, r]));
const pct = (a, b) => a && b ? round((a / b - 1) * 100, 1) : null;
const workShare = r => r ? round(r.personSeconds.work / Math.max(1e-9, r.personSeconds.work + r.personSeconds.walk + r.personSeconds.pickup + r.personSeconds.deliver) * 100, 1) : null;
const cartShare = r => { if(!r) return null; const t = r.deliveryLotsByCarrier.cart + r.deliveryLotsByCarrier.foot; return t ? round(r.deliveryLotsByCarrier.cart / t * 100, 1) : null; };
const pairs = {};
for(const near of [true, false]) for(const cart of [false, true]){
  const prefix = `${near ? 'near' : 'far'}-${cart ? 'cart' : 'foot'}`;
  pairs[`${prefix}-upgradeGainPct`] = pct(byName[`${prefix}-upgraded`]?.deliveredFood, byName[`${prefix}-normal`]?.deliveredFood);
}
for(const near of [true, false]) for(const upgraded of [false, true]){
  const prefix = `${near ? 'near' : 'far'}`;
  pairs[`${prefix}-${upgraded ? 'upgraded' : 'normal'}-cartGainPct`] = pct(byName[`${prefix}-cart-${upgraded ? 'upgraded' : 'normal'}`]?.deliveredFood, byName[`${prefix}-foot-${upgraded ? 'upgraded' : 'normal'}`]?.deliveredFood);
}
for(const r of results){ r.cartSharePct = cartShare(r); r.workSharePct = workShare(r); }
const summary = {
  meta: {preset: args.preset || 'clean', dispatch: dispatchMode, note: preset.note, save: savePath, seed, warmupSeconds: warmup, windowSeconds: windowSec, campId: targetCampId, nearGranarySite, marketSite, command: `node experiments/gather-cart-three-factor.mjs --preset=${args.preset || 'clean'} --dispatch=${dispatchMode} --warmup=${warmup} --window=${windowSec}`},
  arms: results,
  pairs,
};
console.log('\n== summary ==');
console.log(JSON.stringify(summary.pairs, null, 2));
if(args.json){ fs.writeFileSync(args.json, JSON.stringify(summary, null, 2)); console.log('wrote', args.json); }
