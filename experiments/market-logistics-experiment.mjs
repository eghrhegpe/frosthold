// 市集物流四臂实验（实验 B）：
// 固定合法 32 人 F4 存档与生产规模，只通过实验补丁改变市集认领策略，不改生产代码/产量/市集倍率。
//
// 四臂（全部在同一合法点位建同一座市集并承担相同建造开销；完成后无市集臂立即停用）：
//   no_market    市集完工即停用（对照，不含小贩）
//   normal       当前主线行为：每 tick 开头在岗小贩先于普通劳力认领 + 推车 2.5× 移速
//   cart_priority 普通劳力不在新食物批次掉落当 tick 抢领，留到下一 tick 由在岗小贩先挑
//   cart_instant  食物批次掉落当 tick 立即让空闲在岗小贩优先认领，再释放/派工其他人
//
// 观察口径（只读探针）：
// - 生产端：农田 rawGrain 掉落事件（批次数、数量、年份）
// - 地面批次：rawGrain 未认领/已认领/已抱起 数量与总量、全地面批次、每 10 秒时间序列
// - 运输端：市集小贩在岗/无货空转人秒、推车与普通搬运的 toPickup/return 人秒、按批次首末时间；
//           finishLot 前后批次余量差作为入库交付量，按 carrier=cart/foot 拆分
// - 仓配端：全村 stored food、foodCap、口粮消耗（p2.food.consume 返回值）、年末库存
//
// 用法：
//   node experiments/market-logistics-experiment.mjs --only=normal --years=2 --out=/tmp/one.json
//   node experiments/market-logistics-experiment.mjs --years=2 --out=experiments/fixtures/logistics-2027-01-02/market-logistics-arms.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {bootGame} from './game-api.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.resolve(import.meta.dirname, 'fixtures/f4-medium/seed2027-32-baseline.json');
const BASE_RAW = fs.readFileSync(FIXTURE, 'utf8');
const MARKET_SITE = {x: 2, z: -5, rot: 0};
const WARMUP_SEC = 120;
const DEFAULT_YEARS = 2;
const ARM_SPECS = {
  no_market: {mode: 'none', marketActive: false, label: '无市集（市集完工即停用）'},
  normal: {mode: 'normal', marketActive: true, label: '普通市集（当前主线）'},
  cart_priority: {mode: 'priority', marketActive: true, label: '市集推车优先认领（普通劳力新食物批次延后到下一 tick）'},
  cart_instant: {mode: 'instant', marketActive: true, label: '市集推车即时认领新掉落食物批次'},
};
const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const i = a.indexOf('=');
  return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const round = (v, d = 3) => Number.isFinite(Number(v)) ? Number(Number(v).toFixed(d)) : v;
const median = list => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const mean = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;

function makeProbe() {
  const P = {
    sec: {
      cartHaul: 0, cartToPickup: 0, cartReturn: 0,
      footHaul: 0, footToPickup: 0, footReturn: 0,
      marketOnDuty: 0, marketNoLot: 0, marketWorkingNoLot: 0,
      farm: 0, construction: 0, otherJob: 0, toWork: 0, idle: 0,
    },
    harvestEvents: [],
    deliveryEvents: [],
    consumeEvents: [],
    tracks: new Map(),
    pending: null,
    snapshots: [],
    delivered: {
      fieldRawGrain: 0, fieldRawGrainLots: 0, fieldRawGrainByCart: 0, fieldRawGrainByFoot: 0,
      fieldRawGrainLotsByCart: 0, fieldRawGrainLotsByFoot: 0,
      allRawGrain: 0, allFood: 0, allFoodByCart: 0, allFoodByFoot: 0,
      otherRawGrain: 0,
    },
    trips: {cart: [], foot: []},
    measurementStart: Infinity,
    instantClaims: 0,
    _sim: null,
    lastSnap: -Infinity,
    snapInterval: 10,
  };
  let sim = null;
  P.bind = s => { sim = s; };
  P.track = (lot, patch = {}) => {
    if (!lot) return null;
    let tr = P.tracks.get(lot.id);
    if (!tr) {
      tr = {id: lot.id, kind: lot.kind, foodKind: lot.foodKind || null, source: lot.source || null,
        since: Number(lot.since) || 0, initialAmount: Number(lot.amount) || 0,
        reservedAt: null, pickedAt: null, deliveredAt: null, completedAt: null, droppedAt: null,
        carrier: null, pickupSec: 0, deliverSec: 0, deliveredAmount: 0, completed: false};
      P.tracks.set(lot.id, tr);
    }
    Object.assign(tr, patch);
    return tr;
  };
  P.armStart = t => {
    P.measurementStart = t;
    P.lastSnap = -Infinity;
    P.harvestEvents.length = 0; P.deliveryEvents.length = 0; P.consumeEvents.length = 0;
    P.tracks.clear(); P.pending = null; P.snapshots.length = 0;
    for (const k of Object.keys(P.sec)) P.sec[k] = 0;
    for (const k of Object.keys(P.delivered)) P.delivered[k] = 0;
    P.instantClaims = 0;
    P.forceSnapshot('start');
  };
  P.onDrop = (v, b, kind, amount, lots, newLots) => {
    if (!newLots || !newLots.length) return;
    const isField = b && (b.type === 'plot' || b.type === 'farm' || b.source === 'harvest');
    for (const l of newLots) {
      const tr = P.track(l, {droppedAt: Number(sim?.gameTime) || 0});
      if (!isField || kind !== 'rawGrain') continue;
      P.harvestEvents.push({t: round(tr.droppedAt, 2), year: sim?.year ?? null, season: sim?.seasonIndex ?? null,
        lotId: l.id, amount: Number(l.amount) || 0, fx: l.fx, fz: l.fz});
    }
  };
  P.beforeFinish = v => {
    const l = v?.lot;
    if (!l) { P.pending = null; return; }
    const isCart = !!(v.job && v.job.type === 'market' && v.lot);
    P.pending = {lot: l, id: l.id, kind: l.kind, foodKind: l.foodKind || null, source: l.source || null,
      before: Number(l.amount) || 0, isCart, t: Number(sim?.gameTime) || 0, year: sim?.year ?? null,
      store: l.store ? (l.store.type + '#' + l.store.id) : 'central'};
  };
  P.afterFinish = v => {
    const pd = P.pending;
    P.pending = null;
    if (!pd) return;
    const l = pd.lot;
    const after = Number(l.amount) || 0;
    const gain = Math.max(0, pd.before - after);
    if (gain <= 1e-9) return;
    const tr = P.track(l, {reservedAt: P.tracks.get(pd.id)?.reservedAt ?? pd.t, carrier: P.tracks.get(pd.id)?.carrier || (pd.isCart ? 'cart' : 'foot')});
    tr.deliveredAmount = round((tr.deliveredAmount || 0) + gain, 4);
    const ev = {t: round(pd.t, 2), year: pd.year, id: pd.id, kind: pd.kind, foodKind: pd.foodKind,
      source: pd.source, amount: gain, carrier: pd.isCart ? 'cart' : 'foot', store: pd.store};
    P.deliveryEvents.push(ev);
    const isFieldRaw = pd.kind === 'rawGrain' && (pd.source === 'plot' || pd.source === 'farm');
    if (isFieldRaw) {
      P.delivered.fieldRawGrain += gain; P.delivered.fieldRawGrainLots += 1;
      if (pd.isCart) {
        P.delivered.fieldRawGrainByCart += gain; P.delivered.fieldRawGrainLotsByCart += 1;
      } else {
        P.delivered.fieldRawGrainByFoot += gain; P.delivered.fieldRawGrainLotsByFoot += 1;
      }
    } else if (pd.kind === 'rawGrain') P.delivered.otherRawGrain += gain;
    if (pd.kind === 'rawGrain') P.delivered.allRawGrain += gain;
    if (pd.foodKind) {
      P.delivered.allFood += gain;
      if (pd.isCart) P.delivered.allFoodByCart += gain; else P.delivered.allFoodByFoot += gain;
    }
    const del = groundLotsGone(l, after);
    if (del) {
      tr.completed = true;
      tr.deliveredAt = round(pd.t, 2);
      tr.completedAt = round(pd.t, 2);
      tr.carrier = tr.carrier || (pd.isCart ? 'cart' : 'foot');
    }
  };
  function groundLotsGone(l, after) { return after < 1e-8; }
  P.snapshot = (label = null) => {
    if (!sim) return null;
    const lots = sim.groundLots || [];
    let rawU = 0, rawA = 0, rawC = 0, rawUn = 0, rawAn = 0, rawCn = 0;
    let rawEligibleLots = 0, rawEligibleAmount = 0, rawRoomSample = null;
    let foodU = 0, foodA = 0, foodC = 0, all = 0, allN = 0;
    for (const l of lots) {
      const amt = Number(l.amount) || 0;
      all += amt; allN++;
      if (l.kind === 'rawGrain') {
        if (l.worker?.carry) { rawC += amt; rawCn++; }
        else if (l.worker) { rawA += amt; rawAn++; }
        else {
          rawU += amt; rawUn++;
          if (typeof P.vmRawRoom === 'function' && rawRoomSample == null) { try { rawRoomSample = Number(P.vmRawRoom(l)); } catch {} }
          let ok = false;
          if (typeof P.vmHasRoom === 'function') { try { ok = !!P.vmHasRoom(l); } catch {} }
          if (ok) { rawEligibleLots++; rawEligibleAmount += amt; }
        }
      }
      if (l.foodKind) {
        if (l.worker?.carry) foodC += amt;
        else if (l.worker) foodA += amt;
        else foodU += amt;
      }
    }
    const mb = sim.buildings.find(b => b.type === 'market' && b.x === MARKET_SITE.x && b.z === MARKET_SITE.z);
    const res = sim.resources || {};
    let stored = null, cap = null;
    try { stored = Number(res.food ?? null); } catch {}
    try { cap = typeof sim.foodCap === 'function' ? Number(sim.foodCap()) : null; } catch {}
    return {
      label, t: round(sim.gameTime, 2), year: sim.year, season: sim.seasonIndex, seasonTime: round(sim.seasonTime, 2),
      rawGrainUnassigned: round(rawU), rawGrainUnassignedLots: rawUn,
      rawGrainAssigned: round(rawA), rawGrainAssignedLots: rawAn,
      rawGrainCarrying: round(rawC), rawGrainCarryingLots: rawCn,
      rawGrainTotal: round(rawU + rawA + rawC), rawGrainTotalLots: rawUn + rawAn + rawCn,
      rawEligibleLots, rawEligibleAmount: round(rawEligibleAmount),
      rawStorageRoomSample: rawRoomSample == null ? null : round(rawRoomSample),
      foodRoomNow: typeof P.vmFoodRoom === 'function' ? round(P.vmFoodRoom()) : null,
      foodReserved: typeof P.vmReservedFood === 'function' ? round(P.vmReservedFood()) : null,
      foodGroundUnassigned: round(foodU), foodGroundAssigned: round(foodA), foodGroundCarrying: round(foodC),
      groundAll: round(all), groundAllLots: allN,
      storedFood: round(stored), foodCap: cap,
      grain: round(res.foodTypes?.grain ?? null), wood: round(res.wood ?? null), stone: round(res.stone ?? null),
      market: mb ? {id: mb.id, active: mb.active !== false, complete: mb.progress >= 1, workers: (mb.workers || []).length,
        staffLimit: mb.staffLimit, progress: round(mb.progress ?? 0)} : null,
      villagers: sim.villagers.length,
      states: sim.villagers.reduce((m, v) => {
        const k = v.state + '|' + (v.job?.type || '-'); m[k] = (m[k] || 0) + 1; return m;
      }, {}),
    };
  };
  P.forceSnapshot = label => {
    const s = P.snapshot(label);
    if (s) P.snapshots.push(s);
    return s;
  };
  P.tick = dt => {
    if (!sim) return;
    const t = Number(sim.gameTime) || 0;
    const measuring = t >= P.measurementStart - 1e-9;
    if (measuring) {
      for (const v of sim.villagers) {
        const jobType = v.job?.type;
        const isMarket = jobType === 'market';
        const lot = v.lot;
        const isCartLot = !!(isMarket && lot);
        if (isMarket) {
          P.sec.marketOnDuty += dt;
          if (!lot) {
            P.sec.marketNoLot += dt;
            if (v.state === 'working') P.sec.marketWorkingNoLot += dt;
          }
        }
        if (lot) {
          P.track(lot, {carrier: P.tracks.get(lot.id)?.carrier || (isCartLot ? 'cart' : 'foot')});
          const tr = P.tracks.get(lot.id);
          if (tr && tr.reservedAt == null) tr.reservedAt = round(t, 2);
          if (v.state === 'toPickup') {
            if (isCartLot) { P.sec.cartHaul += dt; P.sec.cartToPickup += dt; }
            else { P.sec.footHaul += dt; P.sec.footToPickup += dt; }
            if (tr) tr.pickupSec = round((tr.pickupSec || 0) + dt, 3);
          } else if (v.state === 'return') {
            if (isCartLot) { P.sec.cartHaul += dt; P.sec.cartReturn += dt; }
            else { P.sec.footHaul += dt; P.sec.footReturn += dt; }
            if (tr) {
              tr.deliverSec = round((tr.deliverSec || 0) + dt, 3);
              if (tr.pickedAt == null) tr.pickedAt = round(t, 2);
            }
          }
        } else if (v.state === 'working') {
          if (jobType === 'plot' || jobType === 'farm' || (v.job && Array.isArray(v.job.sown))) P.sec.farm += dt;
          else P.sec.otherJob += dt;
        } else if (v.state === 'building' || v.state === 'clearingSite' || v.state === 'workingRock' || v.state === 'workingRoad') {
          P.sec.construction += dt;
        } else if (v.state === 'idle') P.sec.idle += dt;
        else if (v.state === 'toWork' || v.state === 'toBuild' || v.state === 'toSite' || v.state === 'toSupply' || v.state === 'toRock' || v.state === 'toRoad') P.sec.toWork += dt;
      }
      if (t - P.lastSnap >= P.snapInterval - 1e-9) {
        P.lastSnap = t;
        const s = P.snapshot(null);
        if (s) P.snapshots.push(s);
      }
    }
    // 兜底：地面批次被移除时关闭轨迹（例如其他路径清空）。
    if (measuring && sim.groundLots) {
      const ids = new Set(sim.groundLots.map(l => l.id));
      for (const tr of P.tracks.values()) {
        if (!tr.completed && tr.droppedAt != null && !ids.has(tr.id)) {
          const at = t;
          tr.completed = true; tr.deliveredAt = tr.deliveredAt ?? round(at, 2); tr.completedAt = round(at, 2);
        }
      }
    }
  };
  P.finish = () => {
    const start = P.snapshots.find(s => s.label === 'start') || P.snapshots[0];
    const end = P.snapshot('end');
    if (end) P.snapshots.push(end);
    const series = P.snapshots.filter(s => s && s.label !== 'start');
    const inWindow = e => e.t >= P.measurementStart - 1e-6 || e.year >= (start?.year ?? -Infinity);
    const tracks = [...P.tracks.values()].filter(tr => tr.droppedAt != null && tr.droppedAt >= P.measurementStart - 1e-6);
    const completed = tracks.filter(tr => tr.completed);
    const pending = tracks.filter(tr => !tr.completed);
    const waitBeforePick = completed.filter(tr => tr.pickedAt != null).map(tr => tr.pickedAt - tr.since);
    const deliverLag = completed.filter(tr => tr.deliveredAt != null).map(tr => tr.deliveredAt - tr.since);
    const rawSeries = series.length ? series : (end ? [end] : []);
    const peak = rawSeries.reduce((m, s) => Math.max(m, s?.rawGrainTotal || 0), 0);
    const peakUn = rawSeries.reduce((m, s) => Math.max(m, s?.rawGrainUnassigned || 0), 0);
    const eligibleSeries = rawSeries.map(s => s?.rawEligibleLots ?? 0);
    const rawSeriesWithEligibility = rawSeries.filter(s => s && s.rawGrainUnassignedLots > 0);
    const meanEligibleRawLots = mean(rawSeriesWithEligibility.map(s => s.rawEligibleLots));
    const meanUnassignedRawLots = mean(rawSeriesWithEligibility.map(s => s.rawGrainUnassignedLots));
    const consumedTotal = P.consumeEvents.reduce((n, e) => n + e.amount, 0);
    const years = {};
    for (const e of P.harvestEvents) {
      const y = e.year ?? '?';
      years[y] ??= {harvestRawGrain: 0, harvestLots: 0, deliveredFieldRawGrain: 0, deliveredFieldByCart: 0, deliveredFieldByFoot: 0, consumed: 0};
      years[y].harvestRawGrain += e.amount; years[y].harvestLots += 1;
    }
    for (const e of P.deliveryEvents) {
      if (e.kind !== 'rawGrain' || !(e.source === 'plot' || e.source === 'farm')) continue;
      const y = e.year ?? '?';
      years[y] ??= {harvestRawGrain: 0, harvestLots: 0, deliveredFieldRawGrain: 0, deliveredFieldByCart: 0, deliveredFieldByFoot: 0, consumed: 0};
      years[y].deliveredFieldRawGrain += e.amount;
      if (e.carrier === 'cart') years[y].deliveredFieldByCart += e.amount; else years[y].deliveredFieldByFoot += e.amount;
    }
    for (const e of P.consumeEvents) {
      const y = e.year ?? '?';
      years[y] ??= {harvestRawGrain: 0, harvestLots: 0, deliveredFieldRawGrain: 0, deliveredFieldByCart: 0, deliveredFieldByFoot: 0, consumed: 0};
      years[y].consumed += e.amount;
    }
    for (const y of Object.keys(years)) for (const [k, v] of Object.entries(years[y])) years[y][k] = round(v);
    const totalFieldDel = P.delivered.fieldRawGrain;
    const totalFoodDel = P.delivered.allFood;
    const totalHaul = P.sec.cartHaul + P.sec.footHaul;
    return {
      measurementStart: round(P.measurementStart, 2),
      start, end,
      snapshots: P.snapshots,
      harvestEvents: P.harvestEvents,
      deliveryEvents: P.deliveryEvents,
      consumeEvents: P.consumeEvents,
      years,
      sec: Object.fromEntries(Object.entries(P.sec).map(([k, v]) => [k, round(v)])),
      delivered: Object.fromEntries(Object.entries(P.delivered).map(([k, v]) => [k, round(v)])),
      instantClaims: P.instantClaims,
      derived: {
        harvestRawGrain: round(P.harvestEvents.reduce((n, e) => n + e.amount, 0)),
        harvestLots: P.harvestEvents.length,
        rawGrainDelivered: round(totalFieldDel),
        rawGrainCartShare: totalFieldDel > 0 ? round(P.delivered.fieldRawGrainByCart / totalFieldDel, 4) : null,
        rawGrainLotCartShare: P.delivered.fieldRawGrainLots > 0 ? round(P.delivered.fieldRawGrainLotsByCart / P.delivered.fieldRawGrainLots, 4) : null,
        allFoodDeliveredByCartShare: totalFoodDel > 0 ? round(P.delivered.allFoodByCart / totalFoodDel, 4) : null,
        cartHaulShare: totalHaul > 0 ? round(P.sec.cartHaul / totalHaul, 4) : null,
        cartOnDutyIdleShare: P.sec.marketOnDuty > 0 ? round(P.sec.marketNoLot / P.sec.marketOnDuty, 4) : null,
        backlogChange: start && end ? round(end.rawGrainTotal - start.rawGrainTotal) : null,
        peakRawGrainBacklog: round(peak),
        peakUnassignedRawGrain: round(peakUn),
        meanEligibleRawLots: meanEligibleRawLots == null ? null : round(meanEligibleRawLots, 2),
        meanUnassignedRawLots: meanUnassignedRawLots == null ? null : round(meanUnassignedRawLots, 2),
        meanEligibleRawShare: meanUnassignedRawLots > 0 ? round(meanEligibleRawLots / meanUnassignedRawLots, 4) : null,
        minEligibleRawLots: eligibleSeries.length ? Math.min(...eligibleSeries) : null,
        maxEligibleRawLots: eligibleSeries.length ? Math.max(...eligibleSeries) : null,
        consumedTotal: round(consumedTotal),
        foodBalanceResidual: start && end ? round((end.storedFood - start.storedFood) + consumedTotal - P.delivered.allFood) : null,
        newLotsCompleted: completed.length,
        newLotsPending: pending.length,
        meanWaitBeforePick: waitBeforePick.length ? round(mean(waitBeforePick)) : null,
        medianWaitBeforePick: waitBeforePick.length ? round(median(waitBeforePick)) : null,
        meanHarvestToDeliver: deliverLag.length ? round(mean(deliverLag)) : null,
        medianHarvestToDeliver: deliverLag.length ? round(median(deliverLag)) : null,
      },
      newLotTripStats: {
        cart: {completed: completed.filter(tr => tr.carrier === 'cart').length},
        foot: {completed: completed.filter(tr => tr.carrier !== 'cart').length},
      },
    };
  };
  return P;
}

function makeSourcePatch(probe, arm) {
  return function (source, sandbox) {
    sandbox.__marketProbe = probe;
    sandbox.__marketExp = {mode: arm.mode};
    const stepAnchor = 'function stepVillagersImpl(dt){';
    if (source.indexOf(stepAnchor) < 0 || source.indexOf(stepAnchor) !== source.lastIndexOf(stepAnchor)) throw new Error('stepVillagersImpl anchor changed');
    source = source.replace(stepAnchor, stepAnchor + '\n if(globalThis.__marketProbe)globalThis.__marketProbe.tick(dt);');
    const finishAnchor = '     finishLot(v);';
    if (source.indexOf(finishAnchor) < 0 || source.indexOf(finishAnchor) !== source.lastIndexOf(finishAnchor)) throw new Error('finishLot anchor changed');
    source = source.replace(finishAnchor,
      '     if(globalThis.__marketProbe)globalThis.__marketProbe.beforeFinish(v);\n' +
      finishAnchor + '\n' +
      '     if(globalThis.__marketProbe)globalThis.__marketProbe.afterFinish(v);');
    const suffix = `
if(globalThis.__marketProbe){
 const __marketOrigDropGoods=dropGoods;
 dropGoods=function(v,b,kind,amount,leather,clearing,keepWorker,foodKind){
  const __marketBeforeCount=groundLots.length;
  const __marketResult=__marketOrigDropGoods.apply(this,arguments);
  const __marketNewLots=groundLots.slice(__marketBeforeCount);
  if(globalThis.__marketExp&&globalThis.__marketExp.mode==='instant'&&__marketNewLots.length){
   const __marketTried=new Set();
   for(const __lot of __marketNewLots){
    if(__lot.worker||!__lot.foodKind)continue;
    for(const __mv of villagers){
     const __m=__mv.job;
     if(__mv.state!=='working'||__m?.type!=='market'||__m.active===false||__m.removed||__mv.lot)continue;
     __mv.pickupRetry=0;
     if(offerPickup(__mv,[__lot],__marketTried,false)){__mv.job=__m;invalidateDispatchRoleCounts();if(globalThis.__marketProbe)globalThis.__marketProbe.instantClaims=(globalThis.__marketProbe.instantClaims||0)+1;break}
    }
   }
  }
  try{globalThis.__marketProbe.onDrop(v,b,kind,amount,groundLots,__marketNewLots)}catch(e){}
  return __marketResult;
 };
 if(globalThis.__marketExp&&globalThis.__marketExp.mode==='priority'){
  const __marketOrigOfferPickup=offerPickup;
  offerPickup=function(v,lots,tried,urgent,foodOnly=false){
   if(v?.job?.type!=='market'&&typeof staffedMarkets==='function'&&staffedMarkets().length>0&&Array.isArray(lots)){
    const __filtered=lots.filter(l=>!(l.foodKind&&l.since===gameTime));
    if(!__filtered.length)return false;
    lots=__filtered;
   }
   return __marketOrigOfferPickup.call(this,v,lots,tried,urgent,foodOnly);
  };
 }
 try{
  globalThis.__marketProbe.vmHasRoom=(l)=>hasRoom(l);
  globalThis.__marketProbe.vmRawRoom=(l)=>storageGlobalRoomForLot(l);
  globalThis.__marketProbe.vmFoodRoom=()=>Math.max(0,foodCap()-storedFood());
  globalThis.__marketProbe.vmReservedFood=()=>reservedFood();
 }catch(e){}
 if(p2&&p2.food&&typeof p2.food.consume==='function'){
  const __marketOrigConsume=p2.food.consume.bind(p2.food);
  p2.food.consume=function(amt,reason){
   const __took=__marketOrigConsume.apply(this,arguments);
   const __n=Number(__took)||0;
   if(__n>0&&globalThis.__marketProbe.consumeEvents&&globalThis.__marketProbe.measuringConsume())globalThis.__marketProbe.consumeEvents.push({t:Math.round(gameTime*100)/100,year:year,amount:__n,reason:String(reason||'daily')});
   return __took;
  };
 }
}
`;
    return source + suffix;
  };
}

function runArm(armId, opts = {}) {
  const arm = ARM_SPECS[armId];
  if (!arm) throw new Error('unknown arm ' + armId);
  const years = Number(opts.years ?? DEFAULT_YEARS);
  const warmup = Number(opts.warmup ?? WARMUP_SEC);
  const probe = makeProbe();
  const baseStart = 5760;
  // consume 事件只记录测量窗口；在 probe 上补一个只读判定，由 vm 侧调用。
  probe.measuringConsume = () => probe._simTime() >= probe.measurementStart - 1e-9;
  probe._simTime = () => probe._sim ? probe._sim.gameTime : -Infinity;
  const {api, sim} = bootGame(2027, {nativeRaw: BASE_RAW, sourcePatch: makeSourcePatch(probe, arm)});
  probe.bind(sim);
  probe._sim = sim;
  const actions = [];
  const act = (a, why) => {
    const r = api.execute(a);
    actions.push({t: round(sim.gameTime), why, action: a, ok: !!r.ok, error: r.ok ? null : r.error});
    return r;
  };
  const startObs = api.observe();
  const buildRes = act({type: 'build', building: 'market', x: MARKET_SITE.x, z: MARKET_SITE.z, rot: MARKET_SITE.rot}, 'build-shared-market');
  if (!buildRes.ok) throw new Error('market build failed: ' + buildRes.error);
  const marketId = buildRes.result.buildingId;
  let marketCompletedAt = null, marketDeactivatedAt = null;
  const tStartTarget = baseStart + warmup;
  while (sim.gameTime < tStartTarget - 1e-6) {
    const dt = Math.min(2, tStartTarget - sim.gameTime);
    const r = api.advance(dt);
    if (!r.ok) throw new Error('advance failed: ' + r.error);
    const mb = sim.buildings.find(b => b.id === marketId);
    if (mb && mb.progress >= 1 && marketCompletedAt == null) marketCompletedAt = round(sim.gameTime);
    if (!arm.marketActive && mb && mb.progress >= 1 && mb.active !== false && marketDeactivatedAt == null) {
      const off = act({type: 'setActive', buildingId: marketId, active: false}, 'deactivate-shared-market');
      if (off.ok) marketDeactivatedAt = round(sim.gameTime);
    }
  }
  const mbWarm = sim.buildings.find(b => b.id === marketId);
  if (!mbWarm || mbWarm.progress < 1) throw new Error('market not complete by measurement start: ' + JSON.stringify(mbWarm && {progress: mbWarm.progress, active: mbWarm.active}));
  if (arm.marketActive) {
    // 完工后需要自动分配小贩；若玩家侧尚未派工，给一个极短的最大等待但记录实际启动差异。
    let guard = 0;
    while (sim.gameTime < tStartTarget + 30 && !(mbWarm.workers?.length > 0 && mbWarm.active !== false)) {
      const r = api.advance(1); if (!r.ok) throw new Error('staffing advance failed'); guard++;
      if (mbWarm.workers?.length > 0) break;
    }
  }
  if (!arm.marketActive && mbWarm.active !== false) throw new Error('no_market market still active');
  if (arm.marketActive && !(mbWarm.workers?.length > 0)) throw new Error('market not staffed by start: ' + JSON.stringify({t: sim.gameTime, workers: mbWarm.workers?.length, active: mbWarm.active}));
  const actualMeasureStart = sim.gameTime;
  probe.armStart(actualMeasureStart);
  const tEndTarget = actualMeasureStart + 360 * years;
  while (sim.gameTime < tEndTarget - 1e-6) {
    const dt = Math.min(360, tEndTarget - sim.gameTime);
    const r = api.advance(dt);
    if (!r.ok) throw new Error('advance failed: ' + r.error);
  }
  const endObs = api.observe();
  const summary = probe.finish();
  const mbEnd = sim.buildings.find(b => b.id === marketId);
  return {
    kind: 'market-logistics-arm',
    schema: 1,
    arm: armId, label: arm.label, mode: arm.mode, marketActive: arm.marketActive,
    fixture: path.relative(ROOT, FIXTURE),
    fixtureSha256: crypto.createHash('sha256').update(BASE_RAW).digest('hex'),
    engineSha256: crypto.createHash('sha256').update(fs.readFileSync(path.resolve(ROOT, 'frosthold-threejs.html'))).digest('hex'),
    marketSite: MARKET_SITE, marketId,
    years, warmup, warmupRequestedStart: tStartTarget, measurementStart: round(actualMeasureStart, 2), measurementEnd: round(sim.gameTime, 2),
    marketTimeline: {completedAt: marketCompletedAt, deactivatedAt: marketDeactivatedAt,
      start: {active: mbWarm.active !== false, workers: mbWarm.workers?.length ?? 0, staffLimit: mbWarm.staffLimit, progress: round(mbWarm.progress)},
      end: {active: mbEnd?.active !== false, workers: mbEnd?.workers?.length ?? 0, staffLimit: mbEnd?.staffLimit, progress: round(mbEnd?.progress ?? 0)}},
    startObs: {time: round(startObs.time), year: startObs.year, season: startObs.season, pop: startObs.population.count, food: round(startObs.resources.food), wood: round(startObs.resources.wood), stone: round(startObs.resources.stone)},
    endObs: {time: round(endObs.time), year: endObs.year, season: endObs.season, pop: endObs.population.count, food: round(endObs.resources.food), foodCap: endObs.food?.cap ?? null, wood: round(endObs.resources.wood), stone: round(endObs.resources.stone)},
    actions,
    summary,
  };
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const only = args.only ? String(args.only).split(',').map(s => s.trim()).filter(Boolean) : Object.keys(ARM_SPECS);
  const out = path.resolve(ROOT, String(args.out || 'experiments/fixtures/logistics-2027-01-02/market-logistics-arms.json'));
  const arms = {};
  for (const armId of only) {
    const t0 = Date.now();
    const res = runArm(armId, {years: args.years, warmup: args.warmup});
    arms[armId] = res;
    const d = res.summary.derived;
    console.log(`[${armId}] ${((Date.now() - t0) / 1000).toFixed(1)}s | harvest=${d.harvestRawGrain}/(${d.harvestLots} lots) rawDelivered=${d.rawGrainDelivered} cartShare=${d.rawGrainCartShare} cartHaulShare=${d.cartHaulShare} onDutyNoLot=${res.summary.sec.marketWorkingNoLot}s | backlog ${res.summary.start.rawGrainTotal} -> ${res.summary.end.rawGrainTotal} (peak ${d.peakRawGrainBacklog}) | stored ${res.summary.start.storedFood} -> ${res.summary.end.storedFood}/${res.summary.end.foodCap} | cart=${res.summary.sec.cartHaul}s foot=${res.summary.sec.footHaul}s`);
  }
  const payload = {
    generatedAt: new Date().toISOString(),
    fixture: path.relative(ROOT, FIXTURE),
    fixtureSha256: crypto.createHash('sha256').update(BASE_RAW).digest('hex'),
    engineSha256: crypto.createHash('sha256').update(fs.readFileSync(path.resolve(ROOT, 'frosthold-threejs.html'))).digest('hex'),
    arms,
  };
  fs.mkdirSync(path.dirname(out), {recursive: true});
  fs.writeFileSync(out, JSON.stringify(payload, null, 2));
  console.log('wrote', path.relative(ROOT, out));
}
