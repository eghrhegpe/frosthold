// 合法 50→100 人综合经营实验（起点：food-growth-50 的 53 人合法稳定存档 t6480，22×22，seed2027）。
// 只用公开 GameAPI（legalActions / sites / explain / execute / advance / observe）扩建：
// 住房、耕地、粮仓、劈柴场、护林小屋、采集小屋、矿场、铁匠铺、采石场、工业堆场与道路。
// 不注入资源、不 spawnVillager、不 seedBuild、不改生产/配方/派工规则。
// 工业堆场只读探针仅统计真实入库/出库/绑定次数，不改变行为。
//
// 用法：
//   node experiments/legal-growth-50-100.mjs [--seconds=3600] [--target=100] [--out=...] [--no-ledger]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args = process.argv.slice(2);
const param = k => args.find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const flag = k => args.includes('--' + k);
const fixturePath = param('fixture') || path.resolve(import.meta.dirname, 'fixtures/food-growth-50/saves/pop50-stable-3y-save-t6480.json');
const seconds = Number(param('seconds') || 3600);
const target = Number(param('target') || 100);
const decisionEvery = Number(param('decision') || 5);
const stableYears = Number(param('stable-years') || 3);
const YEAR = 360;
const seed = Number(param('seed') || 2027);
const outPath = param('out') || path.resolve(import.meta.dirname, 'fixtures/legal-growth-50-100/result.json');
const useLedger = !flag('no-ledger');
const raw = fs.readFileSync(fixturePath, 'utf8');
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

const probePatch = `
(()=>{
 const P={whAdd:{wood:0,stone:0,ore:0},whTake:{wood:0,stone:0,ore:0},whBindCount:0};
 const _a=industrialWarehouseAdd;
 industrialWarehouseAdd=function(b,kind,amount){const r=_a.apply(this,arguments);if(r>0&&kind in P.whAdd)P.whAdd[kind]+=r;return r;};
 const _t=industrialWarehouseTake;
 industrialWarehouseTake=function(store,kind,amount){const r=_t.apply(this,arguments);if(r>0&&store&&kind in P.whTake)P.whTake[kind]+=r;return r;};
 const _b=industrialBindDestination;
 industrialBindDestination=function(lot,store){const r=_b.apply(this,arguments);if(store&&store.type==='warehouse')P.whBindCount++;return r;};
 globalThis.__experimentProbe=P;return P;
})();
`;

const tBoot0 = performance.now();
const ledger = useLedger ? makeLaborLedger() : false;
const {sim, api} = bootGame(seed, {challenge: true, tutorial: false, nativeRaw: raw, experimentPatch: probePatch, ledger});
const bootMs = Math.round(performance.now() - tBoot0);
const probe = sim.experimentProbe;
const startObs = api.observe();
const initialIds = new Set(startObs.buildings.map(b => b.id));
const init = {
  time: round(startObs.time), year: startObs.year, season: startObs.seasonIndex, seasonTime: round(startObs.seasonTime, 1),
  seed, map: `${sim.GRID_W}x${sim.GRID_H}`,
  pop: startObs.population.count, cap: startObs.population.cap, health: round(startObs.population.health, 1),
  food: round(startObs.resources.food), wood: round(startObs.resources.wood), stone: round(startObs.resources.stone),
  tools: startObs.tools.stock, toolPosts: startObs.tools.posts, toolCoverage: round(startObs.tools.coverage, 3),
  storageUsed: round(startObs.storage.used), storageCap: round(startObs.storage.cap),
  firewoodHousing: round(startObs.firewood.housingStock), firewoodTarget: round(startObs.firewood.winterTarget),
  firewoodCoverage: round(startObs.firewood.coverage, 3), counts: countsOf(startObs),
};

const log = []; const actions = []; const failures = []; const samples = []; const milestones = {}; const actionCosts = {};
let warehouseId = null, warehouseDoneAt = null, warehouseWoodClosed = false, roadPlanned = false;
let lastDecision = -Infinity;
let lastSample = -Infinity;
let lastProgress = -Infinity;
let lastPopSeen = startObs.population.count, lastPopChangeTime = startObs.time;
let stopReason = 'max_seconds';
let observeMs = 0, advanceMs = 0, decideMs = 0, snapshotMs = 0;

function countsOf(o) {
  const c = {};
  for (const b of o.buildings) { const k = b.type + (b.complete ? '' : '_pending'); c[k] = (c[k] || 0) + 1; }
  return c;
}
function hasPending(o, type) { return o.buildings.some(b => !b.complete && b.type === type); }
function nonPlotPending(o) { return o.buildings.filter(b => !b.complete && b.type !== 'plot'); }
function act(a, why) {
  const r = api.execute(a);
  const rec = {t: round(sim.gameTime), why, action: a, ok: !!r.ok, error: r.ok ? null : r.error, result: r.ok ? r.result : null};
  actions.push(rec);
  if (!r.ok) failures.push(rec);
  else if (a.type === 'build') {
    const c = sim.buildingDefs[a.building]?.cost || {};
    for (const [k, v] of Object.entries(c)) actionCosts[k] = (actionCosts[k] || 0) + (Number(v) || 0);
  }
  return r;
}
function pickSite(o, type, near, preferGather) {
  const list = api.sites(type, 500);
  if (!list.length) return null;
  if (type === 'gather' && preferGather) {
    let best = null;
    for (const [x, z, rot] of list) {
      const ex = api.explain({building: 'gather', x, z, rot});
      const f = ex.building?.forage;
      if (!f) continue;
      const d = Math.hypot(x, z);
      const cand = {x, z, rot: rot ?? 0, seasonCapacity: f.seasonCapacity, matureTrees: f.matureTrees, forestCells: f.forestCells, d};
      if (!best || cand.seasonCapacity > best.seasonCapacity || (cand.seasonCapacity === best.seasonCapacity && cand.d < best.d)) best = cand;
    }
    if (best) return best;
  }
  const out = list.map(([x, z, rot]) => ({x, z, rot: rot ?? 0, d: near ? Math.hypot(x - near.x, z - near.z) : Math.hypot(x, z)}))
    .sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
  const c = out[0];
  return {x: c.x, z: c.z, rot: c.rot, d: round(c.d)};
}
function tryBuild(o, type, why, near, preferGather = false) {
  const cost = sim.buildingDefs[type]?.cost || {};
  if (o.resources.wood < (cost.wood || 0) || o.resources.stone < (cost.stone || 0)) return false;
  const s = pickSite(o, type, near, preferGather);
  if (!s) { log.push({t: round(o.time), type, skip: 'no legal site'}); return false; }
  const r = act({type: 'build', building: type, x: s.x, z: s.z, rot: s.rot}, why);
  if (r.ok) log.push({t: round(o.time), built: type, id: r.result?.buildingId, x: s.x, z: s.z, why, site: s});
  return r.ok;
}
function applyWarehouse(o) {
  if (!warehouseId) {
    const w = o.buildings.filter(b => b.type === 'warehouse' && !initialIds.has(b.id)).sort((a, b) => a.id - b.id)[0];
    if (w) warehouseId = w.id;
  }
  const w = o.buildings.find(b => b.id === warehouseId);
  if (!w || !w.complete) return;
  if (warehouseDoneAt === null) warehouseDoneAt = round(o.time);
  if (!warehouseWoodClosed) {
    const r = act({type: 'setWarehouseAccept', buildingId: warehouseId, kind: 'wood', enabled: false}, '仓库作为矿石/石材/工具产业专用仓：关闭木材接收，保留石/矿');
    if (r.ok) { warehouseWoodClosed = true; log.push({t: round(o.time), warehouseClosedWood: warehouseId}); }
  }
  if (!roadPlanned && warehouseWoodClosed) {
    roadPlanned = true;
    const cells = [];
    const W = sim.GRID_W, H = sim.GRID_H;
    for (const [dx, dz] of [[3, 0], [4, 0], [5, 0], [5, -1], [5, -2]]) {
      const gx = Math.round(w.x + dx + W / 2), gz = Math.round(w.z + dz + H / 2);
      if (gx < 0 || gz < 0 || gx >= W || gz >= H) continue;
      const t = sim.grid[gz * W + gx];
      if (t && sim.roadLand(t) && !t.build && !t.road) cells.push({x: t.x, z: t.z});
    }
    if (cells.length >= 2) {
      const r = act({type: 'planRoad', cells}, '仓库/工业区旁合法短道路：验证道路进入同一经营过程');
      log.push({t: round(o.time), roadPlan: cells.length, ok: r.ok, error: r.ok ? null : r.error, want: cells});
    } else log.push({t: round(o.time), roadPlan: 0, skip: 'no consecutive roadLand near warehouse'});
  }
}
function summary(o, tag) {
  const c = countsOf(o); const w = o.buildings.find(b => b.id === warehouseId);
  return {
    tag, t: round(o.time), year: o.year, season: o.seasonIndex, seasonTime: round(o.seasonTime, 1),
    pop: o.population.count, cap: o.population.cap, health: round(o.population.health, 1), happiness: round(o.population.happiness, 1),
    growthBlock: o.population.growthBlock?.code,
    food: round(o.resources.food), wood: round(o.resources.wood), stone: round(o.resources.stone), ore: round(o.resources.ore), tools: round(o.tools.stock),
    toolCoverage: round(o.tools.coverage, 3), toolPosts: o.tools.posts, toolWearRemaining: round(o.tools.wearRemainingToLoss, 1),
    storageUsed: round(o.storage.used), storageCap: round(o.storage.cap), storageUtil: round(o.storage.utilization, 3),
    firewoodHousing: round(o.firewood.housingStock), firewoodTarget: round(o.firewood.winterTarget), firewoodCoverage: round(o.firewood.coverage, 3), firewoodShortfall: round(o.firewood.shortfall),
    annualFoodDemand: round(o.needs.annualFoodDemand, 1), foodOutlookSafe: !!o.needs.foodOutlook?.safe, foodOutlookMin: round(o.needs.foodOutlook?.minStock, 1),
    labor: o.labor, counts: c,
    warehouse: w && w.complete ? {id: w.id, x: w.x, z: w.z, stored: w.warehouse?.stored, reserved: w.warehouse?.reserved, room: w.warehouse?.room, items: w.warehouse?.items, accept: w.warehouse?.accept} : null,
    whFlow: probe ? {add: {...probe.whAdd}, take: {...probe.whTake}, binds: probe.whBindCount} : null,
    roads: o.roads,
  };
}
function decide(o) {
  applyWarehouse(o);
  const c = countsOf(o), pop = o.population.count, cap = o.population.cap;
  const done = t => c[t] || 0, pend = o.buildings.filter(b => !b.complete);
  const pendingPlots = pend.filter(b => b.type === 'plot').length;
  const safe = !!o.needs.foodOutlook?.safe, food = Number(o.resources.food) || 0, annual = Number(o.needs.annualFoodDemand) || 1;
  const fuel = Number(o.firewood.coverage) || 0, health = Number(o.population.health) || 0, wood = Number(o.resources.wood) || 0, stone = Number(o.resources.stone) || 0;
  const idle = Number(o.labor?.idle) || 0;
  const season = Number(o.seasonIndex) || 0;
  const nonPlot = nonPlotPending(o);
  const anyNonPlotPending = nonPlot.length > 0;
  const plantingSeason = season <= 1 || (season === 2 && Number(o.seasonTime || 0) < 35);
  const houseSeason = season <= 1 || (season === 2 && Number(o.seasonTime || 0) < 35);

  // 1) 燃料安全：随人口/床位扩劈柴能力；先用最少必需施工保护冬春交替的燃料恢复。
  const wantWoodcutter = Math.max(3, Math.ceil(cap / 15));
  if (!anyNonPlotPending && done('woodcutter') < wantWoodcutter && wood >= 20 && (fuel < 1.30 || cap >= 50)) {
    if (tryBuild(o, 'woodcutter', `床位${cap}，冬柴目标${round(annual ? o.firewood.winterTarget : 0)}；扩充劈柴能力`, null)) return 'woodcutter';
  }
  // 2) 耕地优先：只在生长季、燃料恢复后、有闲余劳动力时小步扩田；冬季/燃料低谷不抢修建。
  const desiredPlots = Math.min(130, Math.ceil(cap * 1.08) + ((food < annual * 0.7 && plantingSeason) ? 5 : 0));
  if (plantingSeason && fuel >= 0.05 && !hasPending(o, 'house') && (done('plot') + pendingPlots) < desiredPlots && pendingPlots < 3 && idle >= 6 && wood >= 10 && o.storage.utilization < 0.88) {
    if (tryBuild(o, 'plot', `床位${cap}→目标耕地${desiredPlots}（现${done('plot')}）；生长季同步扩田`, {x: 0, z: 0})) return 'plot';
  }
  // 2) 住房优先：床位满、口粮/健康/柴覆盖达标且无其他工地时扩一间（+3床，7木）。
  //    放在非农田施工之前，避免采石场/粮仓/堆场前置于住房而错过夏秋增长窗口。
  const houseFoodFloor = Math.max(120, annual * 0.5);
  // 春季木柴库存天然处于低谷（冬末燃尽）；只要劈柴场数量已覆盖新增床位需求，就允许扩房，
  // 由春/夏/秋三季把木柴补回冬柴目标，避免每座房子都被迫等到夏季而全年只能扩一座。
  const fuelOk = fuel >= 0.85 || (season <= 1 && health >= 70 && food >= houseFoodFloor && done('woodcutter') >= Math.ceil(cap / 15));
  const houseGate = cap < target && pop >= cap - 1 && !hasPending(o, 'house') && nonPlot.length === 0 && pendingPlots === 0
    && houseSeason && food >= houseFoodFloor && health >= 55 && fuelOk && wood >= 22;
  if (houseGate) {
    if (tryBuild(o, 'house', `人口${pop}/${cap}，口粮${round(food)}、健康${round(health, 1)}、柴覆盖${round(fuel, 2)}；合法扩房`, null)) return 'house';
  }
  // 3) 采石场：起步石料仅2，合法建采石场，为堆场/矿场/铁匠铺提供真实石材。
  if (stone < 9 && done('stonePit') === 0 && !anyNonPlotPending && wood >= 10) {
    if (tryBuild(o, 'stonePit', '石料仅2：建采石场支撑堆场与工具产业扩产', null)) return 'stonePit';
  }
  // 3) 工业堆场：人口/工业扩大后合法落地（8木5石），完工后关木材接收并铺合法短道路。
  if (done('warehouse') === 0 && !anyNonPlotPending && pop >= Math.min(55, target - 2) && wood >= 25 && stone >= 10) {
    const bs = o.buildings.find(b => b.type === 'blacksmith' && b.complete) || {x: 0, z: 0};
    const mn = o.buildings.find(b => b.type === 'mine' && b.complete) || {x: 0, z: 0};
    if (tryBuild(o, 'warehouse', '工业区综合试点：合法工业堆场，服务矿场—铁匠铺物料周转', {x: (bs.x + mn.x) / 2, z: (bs.z + mn.z) / 2})) return 'warehouse';
  }
  // 4) 粮仓：为增长中的口粮仓储提前扩仓（每座+120仓容，5木）。
  const wantStorage = Math.max(pop, 60) * 8 + 80;
  if (!anyNonPlotPending && wood >= 20 && (o.storage.cap < wantStorage || o.storage.utilization >= 0.82)) {
    if (tryBuild(o, 'granary', `人口${pop}，仓容${round(o.storage.cap)}/${round(wantStorage)}目标；扩粮仓`, null)) return 'granary';
  }
  // 5) 工具产业：石材允许时补第二矿场、第三铁匠铺，支撑人口翻倍后的工具需求。
  if (!anyNonPlotPending && cap >= 62 && done('mine') < 2 && wood >= 20 && stone >= 10) {
    const near = o.buildings.find(b => b.type === 'mine' && b.complete) || {x: 0, z: 0};
    if (tryBuild(o, 'mine', `床位${cap}；第二矿场补充工具产业矿石`, near)) return 'mine2';
  }
  if (!anyNonPlotPending && cap >= 72 && done('blacksmith') < 3 && wood >= 30 && stone >= 10) {
    const near = o.buildings.find(b => b.type === 'blacksmith' && b.complete) || {x: 0, z: 0};
    if (tryBuild(o, 'blacksmith', `床位${cap}；第三铁匠铺支撑工具需求`, near)) return 'blacksmith3';
  }
  // 6) 林业：人口增长后适度补护林能力，保证木材长期供给（现有3座，木材550）。
  const wantLumber = cap >= 85 ? 5 : cap >= 65 ? 4 : 3;
  if (!anyNonPlotPending && done('lumber') < wantLumber && wood >= 25) {
    if (tryBuild(o, 'lumber', `床位${cap}；扩充林业能力`, null)) return 'lumber';
  }
  // 7) 采集：森林被耕地/住房占用后补全年采集（仅出生年或食物边际不足时）。
  const wantGather = cap >= 60 ? 4 : 3;
  if (!anyNonPlotPending && done('gather') < wantGather && wood >= 25 && o.storage.utilization < 0.88 && (food < annual * 0.85 || cap >= 80)) {
    if (tryBuild(o, 'gather', `人口${pop}；补全年采集来源`, null, true)) return 'gather';
  }
  return null;
}

function stopCheck(now) {
  if (now.population.count >= target) return 'target_reached';
  const pending = now.buildings.filter(b => !b.complete || b.upgradeProgress != null);
  const pendingHouse = pending.some(b => b.type === 'house');
  const pendingUpgrade = pending.some(b => b.upgradeProgress != null);
  if (now.population.count < target && now.time - lastPopChangeTime >= stableYears * YEAR && !pendingHouse && !pendingUpgrade) return `stagnant_${stableYears}_years`;
  if (now.population.count < target && now.population.cap <= now.population.count && !pendingHouse && !pendingUpgrade) {
    const houseSites = api.sites('house', 1).length;
    const legalUp = (api.legalActions({types: ['upgradeHouse']}).actions || []);
    const allowedUp = legalUp.filter(a => a.allowed).length;
    const woodenHouses = now.buildings.filter(b => b.type === 'house' && b.variant !== 'stone').length;
    if (houseSites === 0 && allowedUp === 0 && woodenHouses === 0) return 'no_legal_growth_avenue';
  }
  return null;
}
const t0 = performance.now();
const startTime = startObs.time;
let ended = false;
while (Math.abs(sim.gameTime - startTime) < seconds - 1e-6 && !ended) {
  const tO0 = performance.now();
  const o = api.observe();
  observeMs += performance.now() - tO0;
  if (o.population.count !== lastPopSeen) { lastPopSeen = o.population.count; lastPopChangeTime = o.time; }
  if (o.time - lastDecision >= decisionEvery - 1e-9) {
    lastDecision = o.time;
    const tD0 = performance.now(); decide(o); decideMs += performance.now() - tD0;
  }
  const step = Math.min(5, seconds - (sim.gameTime - startTime));
  const tA0 = performance.now();
  const r = api.advance(step); advanceMs += performance.now() - tA0;
  assert.ok(r.ok, JSON.stringify(r));
  const tO1 = performance.now();
  const now = api.observe();
  observeMs += performance.now() - tO1;
  if (now.population.count !== lastPopSeen) { lastPopSeen = now.population.count; lastPopChangeTime = now.time; }
  if (now.population.count >= 50 && !milestones['50']) milestones['50'] = {...summary(now, 'milestone-50')};
  if (now.population.count >= 100 && !milestones['100']) {
    milestones['100'] = {...summary(now, 'milestone-100')};
    console.error('MILESTONE 100 t', round(now.time), 'wall', Math.round((performance.now() - t0) / 1000));
    try {
      const snap100 = api.snapshot();
      const dir = path.dirname(outPath);
      fs.mkdirSync(dir, {recursive: true});
      fs.writeFileSync(path.join(dir, 'reached-100-save.json'), snap100.raw);
    } catch (e) { console.error('milestone save failed', e.message); }
  }
  if (now.time - lastSample >= 30 - 1e-9) {
    lastSample = now.time; samples.push(summary(now, 'sample'));
    if (now.time - lastProgress >= 60 - 1e-9) {
      lastProgress = now.time;
      console.error('PROGRESS t', round(now.time), 'Y', now.year, 'S', now.seasonIndex, Math.round(now.seasonTime), 'pop', now.population.count + '/' + now.population.cap,
        'food', round(now.resources.food), 'wood', round(now.resources.wood), 'stone', round(now.resources.stone), 'tools', round(now.tools.stock),
        'fuel', round(now.firewood.coverage, 2), 'safe', !!now.needs.foodOutlook?.safe, 'idle', now.labor.idle, 'acts', actions.length, 'wall', Math.round((performance.now() - t0) / 1000));
    }
  }
  if (target <= 50 && now.population.count >= 50 && now.time - startTime > 120) { stopReason = 'target_reached_stable_120s'; ended = true; }
  else {
    const sr = stopCheck(now);
    if (sr) { stopReason = sr; ended = true; }
  }
  if (target <= 100 && now.population.count >= 100) { stopReason = 'target_reached'; ended = true; }
}
const simEnd = performance.now();
const end = api.observe();
samples.push(summary(end, 'final'));
const endSummary = summary(end, 'final');
let snapshot = null, finalSavePath = null;
const tS0 = performance.now();
try {
  const s = api.snapshot();
  snapshot = {rawSHA: crypto.createHash('sha256').update(s.raw).digest('hex'), bytes: s.raw.length};
  if (param('final-save')) { finalSavePath = path.resolve(param('final-save')); fs.mkdirSync(path.dirname(finalSavePath), {recursive: true}); fs.writeFileSync(finalSavePath, s.raw); }
} catch (e) { snapshot = {error: e.message}; }
snapshotMs = Math.round(performance.now() - tS0);
const ledgerStart = performance.now();
let laborLedger = null;
if (useLedger) {
  const led = ledger.result();
  const roles = {};
  for (const p of led.periods) for (const [role, row] of Object.entries(p.byRole || {})) {
    const d = roles[role] ??= {work: 0, walk: 0, haul: 0, wait: 0, idle: 0, other: 0};
    for (const k of Object.keys(d)) d[k] += Number(row[k]) || 0;
  }
  const sectorOf = role => {
    const x = String(role);
    if (x.startsWith('transport:') || x.startsWith('input:')) return '物流搬运';
    if (x.startsWith('construction')) return '建设';
    if (x === 'no-task') return '空闲';
    if (x === 'farm' || x === 'plot') return '农业';
    if (['gather', 'hunter', 'fisher', 'forage'].includes(x)) return '采集';
    if (x === 'lumber' || x === 'woodcutter') return '林业';
    if (x === 'mine' || x === 'blacksmith' || x === 'stonePit') return '矿冶工具';
    if (['mill', 'bakery', 'tailor'].includes(x)) return '加工';
    if (x === 'hall') return '建设与服务';
    return '其他';
  };
  const sectors = {};
  for (const [role, row] of Object.entries(roles)) {
    const k = sectorOf(role); const d = sectors[k] ??= {work: 0, walk: 0, haul: 0, wait: 0, idle: 0, other: 0};
    for (const c of Object.keys(d)) d[c] += row[c];
  }
  const rv = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([c, n]) => [c, round(n, 1)]))]));
  laborLedger = {roles: rv(roles), sectors: rv(sectors), closure: round(led.periods.reduce((n, p) => n + (Number(p.populationSeconds) || 0), 0), 1)};
}
const ledgerMs = Math.round(performance.now() - ledgerStart);
const wallMs = Math.round(simEnd - t0);
const result = {
  kind: 'frosthold-legal-growth-50-100-pilot', legal: true,
  fixture: {path: path.basename(fixturePath), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
  runtime: {build: 'node experiments/legal-growth-50-100.mjs', ledger: useLedger, bootMs, simLoopMs: wallMs, wallMs: Math.round(simEnd - tBoot0), bootWallMs: bootMs, observeMs: Math.round(observeMs), advanceMs: Math.round(advanceMs), decideMs: Math.round(decideMs), snapshotMs, ledgerMs},
  rule: 'Public GameAPI only: legalActions/sites/explain/execute/advance/observe; no resource injection, no spawnVillager, no seedBuild, no rule mutation. Warehouse counters are read-only probes around production functions.',
  target, seconds, decisionEvery, start: init, milestones,
  actionCosts: Object.fromEntries(Object.entries(actionCosts).map(([k, v]) => [k, round(v)])),
  successfulActions: actions.filter(a => a.ok).length, failedActions: failures.length,
  buildingCounts: endSummary.counts,
  actionLog: actions.map(a => ({t: a.t, why: a.why, type: a.action.type, building: a.action.building || null, kind: a.action.kind || null, x: a.action.x ?? null, z: a.action.z ?? null, cells: a.action.cells?.length ?? null, ok: a.ok, error: a.error})),
  failures: failures.map(a => ({t: a.t, action: a.action, error: a.error})),
  roadLog: log.filter(x => x.roadPlan !== undefined),
  sitesLog: log.filter(x => x.built),
  sampleCount: samples.length,
  samples: samples.filter((s, i) => i % 2 === 0 || ['mc', 'final'].includes(s.tag)),
  laborLedger, final: endSummary, snapshot, finalSavePath,
  outcome: {reached50: true, reached100: !!milestones['100'], finalPop: end.population.count, finalCap: end.population.cap, stopReason, warehouseId, warehouseDoneAt, warehouseWoodClosed, roadPlanned},
};
fs.mkdirSync(path.dirname(outPath), {recursive: true});
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({...result, actionLog: undefined, failures: undefined, sitesLog: undefined, samples: undefined, snapshot: undefined, laborLedger: undefined, final: {...result.final, labor: undefined}}, null, 2));
console.log('wrote', outPath, 'wallMs', wallMs, 'ledgerMs', ledgerMs);
if (process.env.LG_STRICT && target <= 100 && end.population.count < target) process.exitCode = 2;
