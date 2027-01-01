// 铁匠铺补料瓶颈因果探针（只加实验观测，不改生产规则/构建产物）。
// 用法：node experiments/smithy/refill-bottleneck-probe.mjs
// 产物：experiments/fixtures/perf-refill-2027-01-02/refill-bottleneck-real.json
// 1) 在 P30-industry 快照上真实升级分料架并推进 300 游戏秒，记录每次 offerBuildingInputSupply
//    调用时的候选约束、每次 offerBuildingInputLot 的实际领取量/限制原因、每次 finishLot 的交付。
// 2) 固定供需的隔离夹具，逐项切换 C/S/D/F/在途约束，确认每种限制因素的可观测签名。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootGame} from '../game-api.mjs';
import {createWorld, loadSnapshotFile} from '../harness/world.mjs';
import {scenarioPath} from '../harness/scenarios.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT_DIR = path.join(ROOT, 'experiments/fixtures/perf-refill-2027-01-02');
const DURATION = 300;

const PROBE = `
globalThis.__refillProbe = {calls: [], lots: [], deliveries: [], seq: 0, current: null};
{
 const r2 = v => Math.round((Number(v)||0)*100)/100;
 const factsOf = (b, key) => {
  const entries = buildingInputEntries(b.type, b.variant);
  const entry = entries.find(e => e.key === key);
  if (!entry) return null;
  const local = buildingInputStock(b, key) || 0;
  const incoming = buildingInputIncoming(b, key);
  const room = buildingInputRoom(b, key);
  const have = local + incoming;
  const refill = entry.refill || entry.batch;
  const stock = key === 'ore' ? (Number(resources.ore)||0)
   : key === 'wood' ? woodPolicy.available()
   : key === 'flour' ? p2.flour.total()
   : key === 'firewood' ? firewoodHousingStock()
   : (Number(resources[key])||0);
  const order = Math.min(refill, room, key === 'wood' ? woodcutterOrderNeed(b) : Infinity);
  const wants = typeof buildingWantsInputSupply === 'function' ? buildingWantsInputSupply(b) : null;
  const outputFull = typeof buildingOutputFull === 'function' ? buildingOutputFull(b) : null;
  return {key, bat:entry.batch, need:entry.need, cap:entry.capacity, refill, local:r2(local), incoming:r2(incoming), room:r2(room), have:r2(have), stock:r2(stock), order:r2(order), wants, outputFull, primary:!!entry.primary};
 };
 const origSupply = offerBuildingInputSupply;
 offerBuildingInputSupply = function(v, targets, tried, urgent = false) {
  const id = ++__refillProbe.seq;
  const bs = (targets||[]).filter(b => b && b.type === 'blacksmith' && !b.removed && b.progress >= 1);
  const rows = bs.map(b => ({
   id:b.id, variant:b.variant||null, active:b.active!==false, staffLimit:b.staffLimit??1,
   workers:b.workers?.length||0, progress:r2(b.progress),
   entries:buildingInputEntries(b.type,b.variant).map(e => factsOf(b, e.key)),
  }));
  if (rows.length) __refillProbe.calls.push({id, t:r2(gameTime), villagerIdx:v?villagers.indexOf(v):-1, urgent:!!urgent, targetCount:(targets||[]).length, blacksmiths:rows});
  const prev = __refillProbe.current;
  __refillProbe.current = {id, urgent:!!urgent, villagerIdx:v?villagers.indexOf(v):-1};
  const r = origSupply.apply(this, arguments);
  __refillProbe.current = prev;
  return r;
 };
 const origLot = offerBuildingInputLot;
 offerBuildingInputLot = function(v, b, key) {
  const ctx = __refillProbe.current || {id:null, urgent:null, villagerIdx:v?villagers.indexOf(v):-1};
  const before = b && b.type === 'blacksmith' ? factsOf(b, key) : null;
  const lot = origLot.apply(this, arguments);
  if (before) {
   const amount = lot ? r2(lot.amount) : 0;
   let reason = 'claimed';
   if (!lot) {
    if (before.wants === false) reason = 'demand_satisfied_or_stopped';
    else if (before.room + 1e-9 < before.bat) reason = 'room_below_batch';
    else if (before.stock + 1e-9 < before.bat) reason = 'global_stock_below_batch';
    else if (before.order <= 1e-8) reason = 'order_zero';
    else reason = 'route_or_reserve_failed';
   } else if (before.refill > before.bat && amount < before.refill) {
    if (before.room < before.refill - 1e-6) reason = 'room_limited';
    else if (before.stock < before.refill - 1e-6) reason = 'supply_fallback_batch';
    else reason = 'other_limited';
   }
   __refillProbe.lots.push({
    callId:ctx.id, t:r2(gameTime), villagerIdx:v?villagers.indexOf(v):-1, destId:b.id, variant:b.variant||null,
    key, urgent:ctx.urgent, amount, reason,
    before, lotId:lot?.id??null, source:lot?{x:r2(lot.x),z:r2(lot.z)}:null,
    distCarrierToDest:r2(Math.hypot((v?.x??b.x)-b.x, (v?.z??b.z)-b.z)),
    distSourceToDest:lot?r2(Math.hypot(lot.x-b.x, lot.z-b.z)):null,
   });
   if (lot) lot.__probeDecisionT = gameTime;
  }
  return lot;
 };
 const origFinish = finishLot;
 finishLot = function(v) {
  const l = v?.lot;
  if (l && l.dest && l.dest.type === 'blacksmith') {
   __refillProbe.deliveries.push({
    t:r2(gameTime), lotId:l.id, villagerIdx:villagers.indexOf(v), destId:l.dest.id, key:l.destKey||l.kind,
    amount:r2(l.amount), decisionT:l.__probeDecisionT!=null?r2(l.__probeDecisionT):null,
    waitSec:l.__probeDecisionT!=null?r2(gameTime-l.__probeDecisionT):null,
    distSourceToDest:r2(Math.hypot(l.x-l.dest.x,l.z-l.dest.z)),
   });
  }
  return origFinish.apply(this, arguments);
 };
}
p2.__refillProbe = globalThis.__refillProbe;
`;

function summarize(rows) {
  const by = (key) => {
    const out = {};
    for (const r of rows) {
      const k = typeof key === 'function' ? key(r) : r[key];
      out[k] = (out[k] || 0) + 1;
    }
    return out;
  };
  return {
    total: rows.length,
    byReason: by('reason'),
    byKey: by('key'),
    byVariant: by(r => r.variant || 'plain'),
    amounts: rows.reduce((o, r) => { const k = `${r.key}:${r.amount}`; o[k] = (o[k] || 0) + 1; return o; }, {}),
  };
}

// ---------- 1) 真实 P30-industry 快照，升级分料架，推进 300s ----------
async function runReal() {
  const w = createWorld({seed: 37, historicalFrontierFixture: true, tutorial: false, experimentPatch: PROBE});
  const snap = loadSnapshotFile(scenarioPath('P30-industry', 37));
  w.restore(snap);
  const b = w.sim.buildings.find(x => x.type === 'blacksmith' && x.progress >= 1);
  if (!b) throw new Error('P30 快照缺少已完工铁匠铺');
  const startTime = w.sim.gameTime;
  const before = w.metrics();
  const upgrade = w.api.execute({type: 'upgradeBlacksmith', buildingId: b.id});
  if (!upgrade.ok) throw new Error('upgradeBlacksmith failed: ' + JSON.stringify(upgrade));
  let upgradeDoneAt = null;
  for (let i = 0; i < 120 && !upgradeDoneAt; i++) {
    w.advance(1);
    if (b.variant === 'sortingRack') upgradeDoneAt = w.sim.gameTime;
  }
  const remaining = Math.max(0, startTime + DURATION - w.sim.gameTime);
  if (remaining > 0) w.advance(remaining);
  const after = w.metrics();
  const calls = w.sim.p2.__refillProbe.calls;
  const callSummary = {
    total: calls.length, urgent: calls.filter(c => c.urgent).length, supply: calls.filter(c => !c.urgent).length,
    distinctTimes: new Set(calls.map(c => c.t)).size,
    distinctVillagers: new Set(calls.map(c => c.villagerIdx)).size,
    entriesPerCallAvg: calls.length ? Math.round(calls.reduce((n, c) => n + c.blacksmiths.reduce((m, b) => m + b.entries.length, 0), 0) / calls.length * 100) / 100 : 0,
  };
  return {
    callSummary,
    scenario: 'P30-industry', seed: 37, duration: DURATION, startTime, endTime: w.sim.gameTime,
    upgradeDoneAt, blacksmithId: b.id, finalVariant: b.variant,
    initial: {pop: before.population, tools: before.tools, ore: before.resources?.ore, wood: before.resources?.wood},
    final: {pop: after.population, tools: after.tools, ore: after.resources?.ore, wood: after.resources?.wood},
    calls: w.sim.p2.__refillProbe.calls,
    lots: w.sim.p2.__refillProbe.lots,
    deliveries: w.sim.p2.__refillProbe.deliveries,
  };
}

// ---------- 2) 固定供需隔离夹具：单变量切换约束 ----------
const EXPOSE = "p2.__exp={buildingInputEntries,buildingInputRoom,buildingInputIncoming,buildingInputStock,buildingWantsInputSupply,offerBuildingInputSupply,offerBuildingInputLot,woodcutterOrderNeed};";
function findSite(sim, api, type) {
  return api.sites(type, sim.grid.length).filter(([x, z]) => sim.footprintCells(type, x, z, 0).every(t => t.type === 'grass'))
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
}
function resetActor(sim, i) {
  const v = sim.villagers[i % sim.villagers.length];
  v.lot = null; v.path = []; v.state = 'idle'; v.job = null; v.planting = false; v.treeId = undefined;
  return v;
}
function fixture() {
  const {sim, api} = bootGame(37, {experimentPatch: EXPOSE});
  const [x, z] = findSite(sim, api, 'blacksmith');
  sim.seedBuild('blacksmith', x, z);
  const b = sim.buildings.at(-1);
  sim.resources.stone = 2;
  if (!api.execute({type: 'upgradeBlacksmith', buildingId: b.id}).ok) throw new Error('micro upgrade failed');
  for (let i = 0; i < 2000 && !b.variant; i++) sim.stepWorld(.05);
  if (b.variant !== 'sortingRack') throw new Error('micro upgrade did not finish');
  for (const v of sim.villagers) { v.lot = null; v.path = []; v.state = 'idle'; v.job = null; }
  sim.groundLots.length = 0;
  sim.resources.wood = 50; sim.resources.tools = 0;
  b.inputs = {ore: 0, wood: 0};
  return {sim, api, b};
}
const micro = [];
function microCase(name, setup, invoke) {
  const {sim, b} = fixture();
  setup(sim, b);
  const exp = sim.p2.__exp;
  const ore = exp.buildingInputEntries(b.type, b.variant).find(e => e.key === 'ore');
  const pre = {
    oreStock: Number(sim.resources.ore) || 0,
    local: exp.buildingInputStock(b, 'ore') || 0,
    incoming: exp.buildingInputIncoming(b, 'ore'),
    room: exp.buildingInputRoom(b, 'ore'),
  };
  const out = invoke(sim, b);
  micro.push({
    name, refill: ore.refill, batch: ore.batch, need: ore.need, capacity: ore.capacity,
    oreStock: pre.oreStock, local: pre.local, incoming: pre.incoming, room: pre.room,
    afterStock: Number(sim.resources.ore) || 0,
    amount: out.amount ?? null, accepted: out.accepted ?? null, reason: out.reason,
    lots: sim.groundLots.filter(l => l.dest === b && l.kind === 'ore').map(l => ({amount: l.amount, id: l.id})),
  });
}
const claim = (sim, b, vIndex = 0, urgent = false) => {
  const v = resetActor(sim, vIndex);
  const tried = new Set();
  const lot = urgent ? (sim.offerBuildingInputLot(v, b, 'ore')) : null;
  if (!urgent) {
    const ok = sim.p2.__exp.offerBuildingInputSupply(v, [b], tried, false);
    const got = sim.groundLots.find(l => l.worker === v && l.dest === b && l.kind === 'ore');
    return got ? {amount: got.amount, accepted: ok} : {amount: 0, accepted: false, reason: 'skipped'};
  }
  return lot ? {amount: lot.amount, accepted: true} : {amount: 0, accepted: false, reason: 'skipped'};
};
microCase('C-available_supply_full_refill', (sim, b) => { sim.resources.ore = 20; }, (sim, b) => claim(sim, b));
microCase('S-supply_3_between_batch2_and_refill4', (sim, b) => { sim.resources.ore = 3; }, (sim, b) => claim(sim, b));
microCase('F-room_2_due_to_local6', (sim, b) => { sim.resources.ore = 20; b.inputs.ore = 6; }, (sim, b) => claim(sim, b));
microCase('R-intransit_4_plus_local2_room2', (sim, b) => {
  sim.resources.ore = 20; b.inputs.ore = 2;
  const v = resetActor(sim, 0); sim.offerBuildingInputLot(v, b, 'ore'); resetActor(sim, 0);
}, (sim, b) => {
  // 第一次在 setup 已占 4 在途；现在 local2+incoming4 => room2，再多一名只能领 2
  sim.resources.ore = 20;
  return claim(sim, b, 1);
});
microCase('D-demand_already_met_tools_cap', (sim, b) => {
  sim.resources.ore = 20; sim.resources.tools = 1000;
}, (sim, b) => {
  const v = resetActor(sim, 0); const tried = new Set();
  const ok = sim.p2.__exp.offerBuildingInputSupply(v, [b], tried, false);
  const got = sim.groundLots.find(l => l.worker === v && l.dest === b && l.kind === 'ore');
  return got ? {amount: got.amount, accepted: ok} : {amount: 0, accepted: false, reason: 'wants_supply_false'};
});
microCase('D-urgent_has_need_skips_refill', (sim, b) => {
  sim.resources.ore = 20; b.inputs.ore = 2;
}, (sim, b) => {
  const v = resetActor(sim, 0); const tried = new Set();
  const ok = sim.p2.__exp.offerBuildingInputSupply(v, [b], tried, true);
  const got = sim.groundLots.find(l => l.worker === v && l.dest === b && l.kind === 'ore');
  return got ? {amount: got.amount, accepted: ok} : {amount: 0, accepted: false, reason: 'urgent_need_already_met'};
});
microCase('D-supply_nonurgent_local2_claims_full', (sim, b) => {
  sim.resources.ore = 20; b.inputs.ore = 2;
}, (sim, b) => {
  const v = resetActor(sim, 0); const tried = new Set();
  const ok = sim.p2.__exp.offerBuildingInputSupply(v, [b], tried, false);
  const got = sim.groundLots.find(l => l.worker === v && l.dest === b && l.kind === 'ore');
  return got ? {amount: got.amount, accepted: ok} : {amount: 0, accepted: false, reason: 'skipped'};
});

const real = await runReal();
fs.mkdirSync(OUT_DIR, {recursive: true});
const outFile = path.join(OUT_DIR, 'refill-bottleneck-real.json');
fs.writeFileSync(outFile, JSON.stringify({
  meta: {source: 'P30-industry seed37 upgraded sortingRack blacksmith', duration: DURATION, productionSrcChanged: false,
    model: 'Q=min(C,S,D,F,R); C=refill capacity, S=global stock, D=demand/need, F=local+incoming room, R=reserve/route'},
  real: {...real, calls: undefined, summary: summarize(real.lots)},
  micro,
}, null, 2) + '\n');
console.log('wrote', outFile);
console.log('REAL', JSON.stringify({upgradeDoneAt: real.upgradeDoneAt, finalVariant: real.finalVariant, lots: summarize(real.lots), deliveries: real.deliveries.length, calls: real.calls.length}));
console.log('MICRO', JSON.stringify(micro.map(m => ({name: m.name, amount: m.amount, reason: m.reason, local: m.local, incoming: m.incoming, room: m.room, stock: m.oreStock}))));
