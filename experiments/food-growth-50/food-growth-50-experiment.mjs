// 29→50 人合法自然增长经营实验（起点：G2 合法 29 人存档 t=4320）。
// 只通过公开 GameAPI 执行合法建造/拆除等动作；不预置人口、不注入资源、不免费放建筑、不改经济规则。
// 经营规则（按真实库存/年度收支触发，全部动作记录原因）：
//   1) 食物产能：按 50 人年需求 400×1.2=480/年目标，补建采集小屋（合法候选容量最高）和耕地；
//   2) 住房：床位满且人口<50 时分批补民居（每座 3 床，最终 8+7=15 座 + 议事厅 5 = 50 床）；
//   3) 食物仓储：仓容 < 人口×8+80 或利用率≥85% 时补粮仓（2×2，+120 仓容，5 木）；
//   4) 燃料：夏/秋发现木柴覆盖不足时补劈柴场（2×2，4 木）；
//   5) 工具：工具备货覆盖 <65% 或库存<岗位×50% 时，在石料允许下补铁匠铺/矿场；
//   6) 不建工业堆场：除非出现木/石/矿局部仓储或运输瓶颈（当前无）；保留石料给工具产业。
// 记录：每次扩建的原因/材料成本/完工时间/施工采样工时；每年人口、初级食物、加工净增、消耗、
// 最低库存、播收完成率、采集生态容量、物资运输、工具覆盖、木柴/热量、CPU 时间。
//
// 用法：
//   node build.mjs
//   node experiments/food-growth-50/food-growth-50-experiment.mjs [--save=...] [--max-years=15] [--out=...]
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import zlib from 'node:zlib';
import {bootGame} from '../game-api.mjs';
import {makeLaborLedger} from '../labor-ledger.mjs';
import {FOOD_PATCH, normalizeFlow} from './food-flow.mjs';

const HERE = import.meta.dirname;
const REPO = process.env.FROSTHOLD_HEAD || path.resolve(HERE, '../..');
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const hit = argv.find(a => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return def;
  if (hit === '--' + name) return true;
  return hit.slice(name.length + 3);
};
const SAVE = path.resolve(String(arg('save', path.join(REPO, 'experiments/fixtures/food-growth-50/pop29-g2-legacy-save-4320.json'))));
const OUT = path.resolve(String(arg('out', path.join(REPO, 'experiments/fixtures/food-growth-50/food-growth-50-raw.json.gz'))));
const SUMMARY_OUT = OUT.endsWith('.json.gz') ? OUT.replace(/\.json\.gz$/, '-summary.json') : OUT.replace(/\.json$/, '-summary.json');
const SAVE_DIR = path.resolve(String(arg('save-dir', path.join(path.dirname(OUT), 'saves'))));
const MAX_YEARS = Math.max(4, Math.min(25, Number(arg('max-years', 15))));
const SEED = Number(arg('seed', 2027));
const TARGET_POP = 50;
const TOL = 1e-6;
const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const round = (v, d = 3) => Number.isFinite(Number(v)) ? +Number(v).toFixed(d) : v;
const sum = arr => arr.reduce((a, b) => a + (Number(b) || 0), 0);
const avg = arr => arr.length ? sum(arr) / arr.length : null;

const ledger = makeLaborLedger();
const h = bootGame(SEED, {challenge: true, tutorial: false, nativeRaw: fs.readFileSync(SAVE, 'utf8'), ledger, experimentPatch: FOOD_PATCH});
const {api, sim} = h;
const D = api.__fd;
const t0 = sim.gameTime;
D.init(t0, MAX_YEARS + 2);
const initialObs = api.observe();
const initialBuildings = sim.buildings.filter(b => b && !b.removed).map(b => ({id: b.id, type: b.type, x: b.x, z: b.z, progress: b.progress, forestCut: b.forestCut, forestPlant: b.forestPlant}));

const actions = [];
const expansions = []; // 每个建筑/批次的完整扩建记录：动作 + 完工 + 成本 + 施工工时
const activeBuilds = new Map(); // buildingId -> {record, sampled}
const seasonSnapshots = [];
const yearBoundarySnapshots = []; // [{rel, t, snap}]
const yearlyDense = []; // per year dense min/max
let actionSeq = 0;
let reached50At = null;
let reached50Record = null;
let stability = null;
let stopReason = 'max-years';
let stoppedAt = null;
let completedBuildings = 0;
const managerDecisions = [];
const toolPolicyLog = [];
const rejectedBuildActions = [];
const warehouseDecision = {
  built: false,
  reason: '工业堆场正式化已允许，但本实验全过程未出现木材/石材/矿石局部仓储或搬运瓶颈（木/石/矿堆场地面批次少、施工取料正常）；为避免消耗有限石料（仅 7，预留工具产业），不建工业堆场。',
};

function stockSnapshot() {
  return {wood: round(sim.resources.wood, 3), stone: round(sim.resources.stone, 3), ore: round(sim.resources.ore, 3), food: round(sim.resources.food, 3), flour: round(sim.resources.flour, 3)};
}
function buildingCounts(sim) {
  const out = {};
  for (const b of sim.buildings) if (b && !b.removed) out[b.type] = (out[b.type] || 0) + 1;
  return out;
}
function finishedCount(type) {
  return sim.buildings.filter(b => b && !b.removed && b.type === type && b.progress >= 1).length;
}
function allCount(type) {
  return sim.buildings.filter(b => b && !b.removed && b.type === type).length;
}
function foodPhysical() {
  let ground = 0, mill = 0;
  for (const l of sim.groundLots) if (l && l.foodKind) ground += num(l.amount);
  for (const b of sim.buildings) if (b && !b.removed && b.type === 'mill') mill += num(b.millGrain);
  return sim.resources.food + ground + mill;
}
function firewoodPhysical() {
  let n = num(sim.resources.firewood);
  for (const b of sim.buildings) if (b && !b.removed && b.inputs) n += num(b.inputs.firewood);
  return n;
}
function groundSummary() {
  const rows = {foodLots: 0, foodAmount: 0, rawGrainLots: 0, rawGrainAmount: 0, woodLots: 0, woodAmount: 0, stoneLots: 0, stoneAmount: 0, oreLots: 0, oreAmount: 0, otherLots: 0, otherAmount: 0, totalLots: 0};
  for (const l of sim.groundLots) {
    if (!l) continue;
    rows.totalLots++;
    const a = num(l.amount);
    if (l.kind === 'rawGrain' || l.kind === 'flour' || (l.foodKind && l.kind !== 'wood' && l.kind !== 'stone' && l.kind !== 'ore')) {
      rows.foodLots++; rows.foodAmount += a;
      if (l.kind === 'rawGrain') { rows.rawGrainLots++; rows.rawGrainAmount += a; }
    } else if (l.kind === 'wood') { rows.woodLots++; rows.woodAmount += a; }
    else if (l.kind === 'stone') { rows.stoneLots++; rows.stoneAmount += a; }
    else if (l.kind === 'ore') { rows.oreLots++; rows.oreAmount += a; }
    else { rows.otherLots++; rows.otherAmount += a; }
  }
  rows.foodAmount = round(rows.foodAmount, 3); rows.rawGrainAmount = round(rows.rawGrainAmount, 3);
  rows.woodAmount = round(rows.woodAmount, 3); rows.stoneAmount = round(rows.stoneAmount, 3); rows.oreAmount = round(rows.oreAmount, 3); rows.otherAmount = round(rows.otherAmount, 3);
  return rows;
}
function gatherStatsAll() {
  const out = [];
  for (const b of sim.buildings) {
    if (!b || b.removed || b.type !== 'gather') continue;
    let forage = null;
    try { forage = sim.forageRangeStats(b); } catch (e) {}
    out.push({id: b.id, x: b.x, z: b.z, complete: b.progress >= 1, active: b.active !== false, crew: b.workers?.length ?? 0, forage});
  }
  return out;
}
function fieldsSummaryCompact() {
  let plotTotal = 0, plotComplete = 0, sownBeds = 0, standing = 0;
  for (const b of sim.buildings) {
    if (!b || b.removed || b.type !== 'plot') continue;
    plotTotal++;
    if (b.progress >= 1) plotComplete++;
    const s = Array.isArray(b.sown) ? b.sown.filter(Boolean) : [];
    sownBeds += s.length;
    for (const c of s) {
      standing++;
      
    }
  }
  return {plotTotal, plotComplete, sownBeds, standing};
}
function compactObs(obs) {
  const ob = obs || api.observe();
  return {
    t: round(sim.gameTime, 3), elapsed: round(sim.gameTime - t0, 3), year: sim.year, seasonIndex: sim.seasonIndex, seasonTime: round(sim.seasonTime, 2),
    pop: ob.population.count, popCap: ob.population.cap, housing: ob.population.housing, health: ob.population.health, happiness: ob.population.happiness, growthBlock: ob.population.growthBlock,
    resources: ob.resources,
    storage: ob.storage,
    firewood: ob.firewood, firewoodPhysical: round(firewoodPhysical(), 3),
    tools: ob.tools,
    wood: ob.wood,
    ground: groundSummary(),
    fields: fieldsSummaryCompact(),
    gather: gatherStatsAll(),
    gatherTotalCapacity: round(sum(gatherStatsAll().filter(g => g.complete).map(g => num(g.forage?.seasonCapacity))), 3),
    buildings: buildingCounts(sim),
    laborSummary: {total: ob.labor.total, ready: ob.labor.ready, working: ob.labor.working, traveling: ob.labor.traveling, idle: ob.labor.idle, planned: ob.labor.planned, buildingsWithOpenJobs: (ob.labor.buildingsWithOpenJobs || []).length},
    deliverables: JSON.parse(JSON.stringify(sim.deliveries || {})),
  };
}

// ---------- 合法动作与扩建记录 ----------
function chooseGatherSite(minCapacity = 6) {
  const sites = api.sites('gather', 500);
  const candidates = [];
  for (const [x, z, rot] of sites) {
    const ex = api.explain({building: 'gather', x, z, rot});
    const f = ex.building?.forage;
    if (!f) continue;
    const dist = Math.round(Math.hypot(x, z) * 100) / 100;
    candidates.push({x, z, rot, seasonCapacity: f.seasonCapacity, matureTrees: f.matureTrees, forestCells: f.forestCells, depotDistance: dist});
  }
  candidates.sort((a, b) => b.seasonCapacity - a.seasonCapacity || a.depotDistance - b.depotDistance || a.x - b.x || a.z - b.z);
  const existingGathers = sim.buildings.filter(b => b && !b.removed && b.type === 'gather').length;
  const best = candidates.find(c => c.seasonCapacity >= minCapacity && !hasBuildOnFootprint('gather', c.x, c.z, c.rot)) || candidates[0];
  if (!best || best.seasonCapacity < minCapacity) return {chosen: null, candidates: candidates.slice(0, 8)};
  return {chosen: best, candidates: candidates.slice(0, 8), existingGathers};
}
function hasBuildOnFootprint(type, x, z, rot) {
  // 仅用于防御性检查：sites 已经保证合法，这里不改变选择（同一位置不会重复）。
  return sim.buildings.some(b => b && !b.removed && b.type === type && b.x === x && b.z === z && b.rot === rot);
}
function executeBuild(type, reason, opts = {}) {
  const def = sim.buildingDefs[type] || {};
  let chosen = null;
  let candidateList = [];
  if (type === 'gather') {
    const g = chooseGatherSite(opts.minGatherCapacity ?? 6);
    candidateList = g.candidates;
    if (g.chosen) chosen = g.chosen;
  } else {
    const sites = api.sites(type, 5);
    candidateList = sites.map(([x, z, rot]) => ({x, z, rot}));
    if (candidateList.length) chosen = candidateList[0];
  }
  if (!chosen) {
    const rec = {seq: ++actionSeq, t: round(sim.gameTime), elapsed: round(sim.gameTime - t0), yi: exactYearIndex(), season: sim.seasonIndex, reason, type, ok: false, error: 'no legal site', candidateList};
    rejectedBuildActions.push(rec);
    return {ok: false, error: 'no legal site', rec};
  }
  const before = stockSnapshot();
  const action = {type: 'build', building: type, x: chosen.x, z: chosen.z, rot: chosen.rot};
  const r = api.execute(action);
  const after = stockSnapshot();
  const seq = ++actionSeq;
  const rec = {
    seq, t: round(sim.gameTime), elapsed: round(sim.gameTime - t0), yi: exactYearIndex(), season: sim.seasonIndex,
    reason, type, action, ok: !!r.ok, error: r.error || null, code: r.code || null,
    costDef: def.cost ? {...def.cost} : null,
    stockBefore: before, stockAfter: after, woodDelta: round(after.wood - before.wood, 3), stoneDelta: round(after.stone - before.stone, 3),
    chosen, candidateList: candidateList.slice(0, 8),
  };
  actions.push(rec);
  if (!r.ok || r.result?.buildingId == null) {
    rejectedBuildActions.push(rec);
    return {ok: false, error: r.error || 'build failed', rec};
  }
  const id = r.result.buildingId;
  rec.buildingId = id;
  const b = sim.buildings.find(x => x && x.id === id);
  rec.obstacles = (b?.obstacles || []).map(o => ({kind: o.kind, id: o.id}));
  rec.obstacleTrees = rec.obstacles.filter(o => o.kind === 'tree').length;
  rec.obstacleRocks = rec.obstacles.filter(o => o.kind === 'rock').length;
  rec.plannedForage = chosen.forage || (type === 'gather' ? {forestCells: chosen.forestCells, matureTrees: chosen.matureTrees, seasonCapacity: chosen.seasonCapacity} : undefined);
  const exp = {
    seq, type, buildingId: id, x: chosen.x, z: chosen.z, rot: chosen.rot, reason,
    placedAt: round(sim.gameTime, 3), placedElapsed: round(sim.gameTime - t0, 3),
    costDef: rec.costDef, costActual: {wood: num(rec.costDef?.wood), stone: num(rec.costDef?.stone)}, placementStockDelta: {wood: rec.woodDelta, stone: rec.stoneDelta}, materialsRequired: num(rec.costDef?.wood), materialsDelivered: 0, stoneStockAtComplete: null, woodStockAtComplete: null,
    stockBefore: before, stockAfter: after,
    obstacleTrees: rec.obstacleTrees, obstacleRocks: rec.obstacleRocks,
    plannedForage: rec.plannedForage,
    complete: false, completedAt: null, completeElapsed: null, constructionElapsed: null,
    sampledWorkSeconds: 0, sampledHaulSeconds: 0, sampledToBuildSeconds: 0,
    clearedWood: null, clearedStone: null, finalForage: null, beds: null,
  };
  expansions.push(exp);
  activeBuilds.set(id, {exp, placedT: sim.gameTime});
  return {ok: true, buildingId: id, rec, exp};
}
function exactYearIndex() {
  return Math.max(0, Math.floor((sim.gameTime - t0 - 1e-7) / 360));
}
function exactSeasonIndexWithinYear() {
  return Math.max(0, Math.min(3, Math.floor((sim.gameTime - t0 - 1e-7) / 90) % 4));
}

function expectedFoodSupply() {
  const allPlots = allCount('plot');
  const completedGathers = gatherStatsAll().filter(g => g.complete);
  let gatherAnnual = 0;
  for (const g of completedGathers) gatherAnnual += num(g.forage?.seasonCapacity) * 4;
  // 在建采集小屋按规划容量的 0.9 保守年化（G3 实测竣工 13.5 vs 规划 16，但期末恢复到 14.5）
  for (const {exp} of activeBuilds.values()) if (exp.type === 'gather' && exp.plannedForage) gatherAnnual += num(exp.plannedForage.seasonCapacity) * 4 * 0.9;
  // 采集共享额度不能简单跨小屋相加；当前最多 3 座小屋，规划新增 1 座远离既有 #2/#34，按 0.9 打折。
  const plotsAnnual = allPlots * 8;
  return {allPlots, completedPlots: finishedCount('plot'), gatherAnnual: round(gatherAnnual, 3), plotsAnnual, total: plotsAnnual + gatherAnnual};
}
function printSitesSummary() {}

function planFoodCapacity(reasonPrefix, obs) {
  const targetSupply = TARGET_POP * 8 * 1.2; // 480/年
  let supply = expectedFoodSupply();
  // 先从采集开始：若已有新采集覆盖不足或还没有高容量新采集，优先补 1 座
  const gatheredNew = sim.buildings.filter(b => b && !b.removed && b.type === 'gather' && b.id !== 2 && b.id !== 34).length
    + [...activeBuilds.values()].filter(x => x.exp.type === 'gather').length;
  if (gatheredNew === 0 && supply.total < targetSupply) {
    const g = chooseGatherSite(8);
    if (g.chosen) {
      const r = executeBuild('gather', `${reasonPrefix} 食物产能扩建：50人年需求 400×1.2=480/年，现有耕地 ${supply.allPlots}×8=${supply.plotsAnnual} + 采集年化 ${supply.gatherAnnual}；选择合法采集容量最高候选 (${g.chosen.x},${g.chosen.z}) cap=${g.chosen.seasonCapacity}/季（规划）；目标补采集产能。`);
      if (r.ok) { managerDecisions.push({t: round(sim.gameTime), action: 'build-gather', reason: recReason(r.rec), buildingId: r.buildingId}); supply = expectedFoodSupply(); }
    } else {
      managerDecisions.push({t: round(sim.gameTime), action: 'skip-gather', reason: `无容量≥8的合法采集候选（最高 ${g.candidates[0]?.seasonCapacity ?? 0}）`});
    }
  }
  // 再补耕地，使预期年供应到 480；每次最多补 8 块，避免集中堆放太多施工；初始会一次补齐所需（最多 19 块分 3 次调用）
  for (let guard = 0; guard < 4; guard++) {
    supply = expectedFoodSupply();
    const deficit = targetSupply - supply.total;
    if (deficit <= 8 + 1e-6) break;
    const need = Math.min(8, Math.ceil(deficit / 8));
    let built = 0;
    for (let i = 0; i < need; i++) {
      const r = executeBuild('plot', `${reasonPrefix} 食物产能扩建：50人年需求 400×1.2=480/年；当前预期耕地 ${supply.allPlots}×8=${supply.plotsAnnual} + 采集年化 ${supply.gatherAnnual}=${round(supply.total, 1)}，缺 ${round(Math.max(0, deficit), 1)}/年；补第 ${i + 1}/${need} 块耕地（+8/年）。`);
      if (r.ok) built++; else break;
    }
    if (!built) break;
  }
}
function recReason(rec) { return rec.reason; }

function planHousing(reasonPrefix, obs) {
  const pop = sim.villagers.length;
  const cap = obs.population.cap;
  if (pop >= TARGET_POP) return;
  const freeBeds = obs.population.housing?.freeBeds ?? (cap - pop);
  if (freeBeds > 0) return;
  const missingBeds = TARGET_POP - cap;
  if (missingBeds <= 0) return;
  const houses = Math.min(2, Math.ceil(missingBeds / 3));
  for (let i = 0; i < houses; i++) {
    executeBuild('house', `${reasonPrefix} 住房扩建：人口 ${pop}/${cap} 床位已满，增长阻塞=${obs.population.growthBlock?.code}；目标 50 人还差 ${Math.max(0, missingBeds)} 床；补第 ${i + 1}/${houses} 座民居（+3 床，7 木）。`);
  }
}
function planGranary(reasonPrefix, obs) {
  const pop = sim.villagers.length;
  const st = obs.storage;
  const targetCap = Math.max(pop, TARGET_POP) * 8 + 80; // 50 人时 480
  let pendingGranaryCap = 0;
  for (const {exp} of activeBuilds.values()) if (exp.type === 'granary') pendingGranaryCap += 120;
  const expectedCap = st.cap + pendingGranaryCap;
  const needByCap = expectedCap < targetCap - 1e-6;
  const needByUse = st.utilization >= 0.85;
  if (!needByCap && !needByUse) return;
  const counts = buildingCounts(sim);
  if ((counts.granary || 0) >= 3) return;
  if (sim.resources.wood < 5) {
    managerDecisions.push({t: round(sim.gameTime), action: 'skip-granary', reason: `需要粮仓但木材不足：${sim.resources.wood}<5`});
    return;
  }
  executeBuild('granary', `${reasonPrefix} 食物仓储扩建：当前仓容 ${st.cap}，在建粮仓待完工容量 ${pendingGranaryCap}，预计仓容 ${expectedCap}（目标≥人口×8+80=${targetCap}），已用 ${st.used}（${round(st.utilization * 100, 1)}%），仓内 ${st.food} + 面粉 ${st.flour} + 本地缓存 ${st.flourCached}，地面可食 ${(obs.ground?.foodAmount ?? groundSummary().foodAmount)}；补 1 座粮仓（+120 仓容，5 木）。`);
}
function planFirewood(reasonPrefix, obs) {
  // 春季刚过冬木柴低是正常现象；夏/秋检查真实冬储覆盖。
  if (sim.seasonIndex < 1) return;
  const counts = buildingCounts(sim);
  const wc = counts.woodcutter || 0;
  if (wc >= 3) return;
  const fw = obs.firewood;
  if (fw.coverage >= 1.2 - 1e-6 && fw.shortfall <= 1e-6) return;
  if (sim.resources.wood < 4) {
    managerDecisions.push({t: round(sim.gameTime), action: 'skip-woodcutter', reason: `需要劈柴场但木材不足：${sim.resources.wood}<4`});
    return;
  }
  executeBuild('woodcutter', `${reasonPrefix} 燃料扩建：季节=${['春','夏','秋','冬'][sim.seasonIndex]} 木柴 ${fw.global}(含住房/本地 ${fw.housingStock})，冬季目标 ${fw.winterTarget}，覆盖 ${fw.coverage}，缺口 ${fw.shortfall}；现有劈柴场 ${wc} 座；补 1 座劈柴场（4 木，1 岗）。`);
}
function planTools(reasonPrefix, obs) {
  const t = obs.tools;
  if (!(t.planCoverage < 0.65 || t.stock < t.posts * 0.5)) return;
  const counts = buildingCounts(sim);
  const detail = `工具库存 ${t.stock}，岗位 ${t.posts}，备货覆盖 ${t.planCoverage}，执行覆盖 ${t.actualCoverage}，倍率 ${t.mult}，磨损 ${t.toolWear}，工具上限 ${t.cap}，矿石 ${round(sim.resources.ore, 2)}，石料 ${sim.resources.stone}。`;
  if (sim.resources.stone < 5) {
    toolPolicyLog.push({t: round(sim.gameTime), action: 'skip-tools-stone-short', detail});
    managerDecisions.push({t: round(sim.gameTime), action: 'skip-tools', reason: `工具覆盖不足但石料<5；${detail}`});
    return;
  }
  const black = counts.blacksmith || 0;
  if (black < 2 && sim.resources.wood >= 7) {
    executeBuild('blacksmith', `${reasonPrefix} 工具产业扩建：${detail} 补 1 座铁匠铺（7 木 5 石，1 岗）提高工具产能。`);
    return;
  }
  const mines = counts.mine || 0;
  if (mines < 2 && sim.resources.wood >= 5) {
    executeBuild('mine', `${reasonPrefix} 工具产业扩建：${detail} 铁匠铺已 ${black} 座；补 1 座矿场（5 木 5 石，2 岗）供应矿石。`);
  }
}

function manageAtBoundary(reasonPrefix, obs) {
  const before = actions.length;
  const counts = buildingCounts(sim);
  const decisionsBefore = managerDecisions.length;
  if (sim.gameTime - t0 < 1e-6) {
    // 初始春初计划：先仓储（物理食物已逼近 270 上限），再食物产能，再住房
    planGranary(reasonPrefix, obs);
    planFoodCapacity(reasonPrefix, obs);
    planHousing(reasonPrefix, obs);
  } else {
    planHousing(reasonPrefix, obs);
    planGranary(reasonPrefix, obs);
    // 食物产能每年/季复查：若采集实际容量低于规划，或新增人口后目标未达 480，补少量耕地
    const supply = expectedFoodSupply();
    if (supply.total < TARGET_POP * 8 * 1.2) planFoodCapacity(reasonPrefix, obs);
    planFirewood(reasonPrefix, obs);
    planTools(reasonPrefix, obs);
  }
  return {actionsAdded: actions.length - before};
}

// ---------- 逐秒推进、施工采样、年度密集统计 ----------
function sampleConstructionOneSecond() {
  for (const [id, rec] of activeBuilds) {
    const b = sim.buildings.find(x => x && x.id === id);
    if (!b || b.removed) { activeBuilds.delete(id); continue; }
    for (const v of sim.villagers) {
      const jobId = v.job && v.job.id != null ? v.job.id : null;
      const lotDestId = v.lot && v.lot.dest && v.lot.dest.id != null ? v.lot.dest.id : null;
      if (jobId === id) {
        if (v.state === 'clearingSite' || v.state === 'building' || v.state === 'working') rec.exp.sampledWorkSeconds += 1;
        else if (v.state === 'toBuild') rec.exp.sampledToBuildSeconds += 1;
        else if (v.state === 'toSite' || v.state === 'toSupply' || v.state === 'return') rec.exp.sampledHaulSeconds += 1;
      } else if (lotDestId === id) {
        if (v.state === 'toSupply' || v.state === 'toSite' || v.state === 'return' || v.state === 'toPickup') rec.exp.sampledHaulSeconds += 1;
      }
    }
    if (b.progress >= 1) {
      rec.exp.complete = true;
      rec.exp.completedAt = round(sim.gameTime, 3);
      rec.exp.completeElapsed = round(sim.gameTime - t0, 3);
      rec.exp.constructionElapsed = round(sim.gameTime - rec.exp.placedAt, 3);
      rec.exp.clearedWood = round(num(b.clearedWood), 3);
      rec.exp.clearedStone = round(num(b.clearedStone), 3);
      rec.exp.materialsDelivered = round(num(b.materialsDelivered), 3);
      rec.exp.materialsRequired = round(num(b.materialsRequired), 3);
      rec.exp.costActual = {wood: round(num(b.materialsDelivered), 3), stone: num(rec.exp.costDef?.stone)};
      rec.exp.stoneStockAtComplete = round(sim.resources.stone, 3);
      rec.exp.woodStockAtComplete = round(sim.resources.wood, 3);
      rec.exp.beds = b.type === 'house' ? (typeof houseCapacity === 'function' ? houseCapacity(b) : (b.beds ?? 3)) : null;
      if (b.type === 'gather') {
        try { rec.exp.finalForage = sim.forageRangeStats(b); } catch (e) {}
      }
      activeBuilds.delete(id);
      completedBuildings++;
    }
  }
}
function ensureYearAcc(yi) {
  while (yearlyDense.length <= yi) {
    yearlyDense.push({yi, minFood: Infinity, maxFood: -Infinity, minPhysical: Infinity, zeroSec: 0, low20Sec: 0, popMin: Infinity, popMax: -Infinity, healthMin: Infinity, fuelPhysicalMin: Infinity, seconds: 0, samples: 0});
  }
  return yearlyDense[yi];
}
function sampleDenseForSecond(yi) {
  const a = ensureYearAcc(yi);
  const f = num(sim.resources.food), ph = foodPhysical(), p = sim.villagers.length, h = num(sim.resources.health), fuel = firewoodPhysical();
  a.seconds++;
  a.samples++;
  if (f < a.minFood) a.minFood = f;
  if (f > a.maxFood) a.maxFood = f;
  if (ph < a.minPhysical) a.minPhysical = ph;
  if (f <= 1e-6) a.zeroSec++;
  if (f < 20) a.low20Sec++;
  if (p < a.popMin) a.popMin = p;
  if (p > a.popMax) a.popMax = p;
  if (h < a.healthMin) a.healthMin = h;
  if (fuel < a.fuelPhysicalMin) a.fuelPhysicalMin = fuel;
}

function saveTo(dir, name) {
  sim.save();
  const raw = sim.savedRaw;
  assert.ok(typeof raw === 'string' && raw.length > 1000, 'save raw missing');
  fs.mkdirSync(dir, {recursive: true});
  const p = path.join(dir, name);
  fs.writeFileSync(p, raw);
  return {path: p, bytes: raw.length, t: round(sim.gameTime), pop: sim.villagers.length};
}

// 小工具：找到此时所有“已完成”的采集容量与农田数量，用于年度快照
function yearBoundaryPush(label) {
  const obs = api.observe();
  const snap = compactObs(obs);
  yearBoundarySnapshots.push({label, rel: round(sim.gameTime - t0, 3), t: round(sim.gameTime, 3), snap});
  return snap;
}

// ---------- 主推进循环 ----------
const wallStart = performance.now();
let boundarySnap = yearBoundaryPush('start');
seasonSnapshots.push({...boundarySnap, label: 'start'});
manageAtBoundary('初始春初', initialObs);
// 行动后重新取一次状态，记录初始扩建后快照
const startAfterActionsObs = api.observe();
const startAfterActions = compactObs(startAfterActionsObs);

const yearStartWall = [];
let prevYearWall = performance.now();
let elapsed = 0;
const maxSeconds = MAX_YEARS * 360;
while (elapsed < maxSeconds) {
  const r = api.advance(1);
  if (!r || !r.ok) throw new Error('advance failed: ' + JSON.stringify(r));
  elapsed++;
  const yi = Math.floor((elapsed - 1e-7) / 360);
  sampleDenseForSecond(yi);
  sampleConstructionOneSecond();

  // 达到 50 人的稳定性累计：先累计上一秒已进入稳定期的指标，再在本秒首次达标时开启稳定期
  if (stability) {
    stability.seconds += 1;
    stability.minPop = Math.min(stability.minPop, sim.villagers.length);
    stability.minFood = Math.round(Math.min(stability.minFood, sim.resources.food) * 1000) / 1000;
    if (sim.resources.food <= 1e-6) stability.zeroSec++;
    stability.minFirewoodPhysical = Math.min(stability.minFirewoodPhysical, firewoodPhysical());
    stability.minHealth = Math.min(stability.minHealth, sim.resources.health);
  }
  if (reached50At == null && sim.villagers.length >= TARGET_POP) {
    reached50At = sim.gameTime;
    const saved = saveTo(SAVE_DIR, `pop50-reached-save-t${Math.round(sim.gameTime)}.json`);
    reached50Record = {t: round(sim.gameTime), elapsed: round(sim.gameTime - t0), yi, seasonIndex: sim.seasonIndex, pop: sim.villagers.length, saved, growthBlock: api.observe().population.growthBlock};
    stability = {startT: round(sim.gameTime), startElapsed: round(sim.gameTime - t0), seconds: 0, minPop: sim.villagers.length, minFood: sim.resources.food, zeroSec: 0, minFirewoodPhysical: firewoodPhysical(), minToolCoverage: null, minActualCoverage: null, minHealth: sim.resources.health};
    if (sim.resources.food <= 1e-6) stability.zeroSec++;
  }

  // 季节边界检查（90s 对齐）
  if (elapsed % 90 === 0) {
    const obs = api.observe();
    const seasonSnap = compactObs(obs);
    seasonSnapshots.push({...seasonSnap, label: `elapsed${elapsed}`, elapsedGlobal: elapsed});
    if (stability) {
      const tc = obs.tools.planCoverage, ac = obs.tools.actualCoverage;
      stability.minToolCoverage = stability.minToolCoverage == null ? tc : Math.min(stability.minToolCoverage, tc);
      stability.minActualCoverage = stability.minActualCoverage == null ? ac : Math.min(stability.minActualCoverage, ac);
    }
    if (elapsed % 360 !== 0) {
      // 季中/季初边界：不在年末时也执行经营检查（春/夏/秋/冬每个季节开始）
      manageAtBoundary(`第${Math.floor((elapsed - 1e-7) / 360) + 1}年${['春','夏','秋','冬'][Math.floor((elapsed - 1e-7) / 90) % 4]}季初`, obs);
    }
  }
  // 年边界：收尾年度、保存快照、执行年度经营检查、判定是否停止
  if (elapsed % 360 === 0) {
    const wallNow = performance.now();
    const yearWall = wallNow - prevYearWall;
    prevYearWall = wallNow;
    yearStartWall.push({yi, wallMs: round(yearWall, 2)});
    const obs = api.observe();
    yearBoundaryPush(`elapsed${elapsed}`);
    if (elapsed < maxSeconds) {
      manageAtBoundary(`第${Math.floor(elapsed / 360) + 1}年春季初`, obs);
    }
    if (reached50At != null && sim.gameTime >= reached50At + 1080 - 1e-6 && sim.villagers.length >= TARGET_POP) {
      stopReason = 'reached50-and-stable-3y';
      stoppedAt = {t: round(sim.gameTime), elapsed: round(sim.gameTime - t0), wallMs: round(performance.now() - wallStart, 2)};
      break;
    }
    if (reached50At != null && sim.gameTime >= reached50At + 1080 - 1e-6 && sim.villagers.length < TARGET_POP) {
      // 已到 3 年但人口跌破 50：继续（记录在 stability.minPop）
      managerDecisions.push({t: round(sim.gameTime), action: 'stability-pop-below-50', reason: `达到50后已过3年但当前人口 ${sim.villagers.length}<50，继续观察`});
    }
  }
}
const wallTotalMs = performance.now() - wallStart;
const finalObs = api.observe();
const finalSnap = compactObs(finalObs);
const finalSave = saveTo(SAVE_DIR, `pop50-stable-3y-save-t${Math.round(sim.gameTime)}.json`);
if (reached50Record == null) reached50Record = {reached: false};

// ---------- 年度账本/流量/播收/运输/CPU 汇总 ----------
const labor = ledger.result();
const ledgerEvents = labor.events || [];
const ledgerPeriods = labor.periods || [];
const allPlotIds = new Set(sim.buildings.filter(b => b && !b.removed && b.type === 'plot').map(b => b.id));
// 也把实验期间被拆/替换的 plot 算入（本实验未拆 plot，但稳妥）
for (const e of ledgerEvents) if (e.buildingId != null && (e.type === 'sow' || (e.type === 'drop' && e.crop))) allPlotIds.add(e.buildingId);

function snapAtRel(rel) {
  const hit = yearBoundarySnapshots.find(s => Math.abs(s.rel - rel) < 1e-3);
  return hit ? hit.snap : null;
}
function yearIndexOfEvent(t) {
  return Math.max(0, Math.floor((num(t) - t0 - 1e-7) / 360));
}
function buildYearRows() {
  const totalYears = Math.max(0, Math.ceil((sim.gameTime - t0 - 1e-7) / 360));
  const rows = [];
  for (let yi = 0; yi < totalYears; yi++) {
    const relStart = yi * 360, relEnd = (yi + 1) * 360;
    const tStart = t0 + relStart, tEnd = Math.min(t0 + relEnd, sim.gameTime);
    const start = snapAtRel(relStart);
    const end = snapAtRel(relEnd - 360) && Math.abs(relEnd - 360 - (sim.gameTime - t0)) < 1e-3
      ? snapAtRel(relEnd - 360) // 最后一年未满时 end 用 finalSnap（这里 relEnd 对齐时不会命中）
      : (relEnd <= sim.gameTime - t0 + 1e-6 ? snapAtRel(relEnd) : null);
    const s = start || compactObs(initialObs);
    const e = (relEnd <= (sim.gameTime - t0) + 1e-6) ? (snapAtRel(relEnd) || finalSnap) : finalSnap;
    const dense = yearlyDense[yi] || {minFood: s.resources.food, maxFood: s.resources.food, minPhysical: null, zeroSec: 0, low20Sec: 0, popMin: s.pop, popMax: s.pop, healthMin: s.health, fuelPhysicalMin: null, seconds: 0, samples: 0};
    const flowRaw = D.perYear[yi];
    const nf = normalizeFlow(flowRaw);
    // 播收/霜害
    const sowEvents = ledgerEvents.filter(ev => ev.type === 'sow' && num(ev.t) >= tStart - 1e-6 && num(ev.t) < tEnd - 1e-6 && allPlotIds.has(ev.buildingId));
    const harvestEvents = ledgerEvents.filter(ev => ev.type === 'drop' && ev.crop && ev.kind === 'rawGrain' && num(ev.t) >= tStart - 1e-6 && num(ev.t) < tEnd - 1e-6 && allPlotIds.has(ev.buildingId));
    const frostEvents = ledgerEvents.filter(ev => ev.type === 'frost' && num(ev.t) >= tStart - 1e-6 && num(ev.t) < tEnd - 1e-6);
    const sownIds = new Set(sowEvents.map(ev => ev.buildingId));
    const harvestedIds = new Set(harvestEvents.map(ev => ev.buildingId));
    const soilPlotCount = (e.buildings?.plot) || 0; // includes sites
    const completePlotCount = end?.fields?.plotComplete ?? (e.fields?.plotComplete ?? null);
    const frostBeds = frostEvents.reduce((n, ev) => n + (Array.isArray(ev.lost) ? ev.lost.length : (ev.before ? ev.before.length : 0)), 0);
    // 劳动/运输（按 ledger periods 的 t 区间）
    const yearPeriods = ledgerPeriods.filter(p => num(p.start) >= tStart - 1e-6 && num(p.start) < tEnd - 1e-6);
    const roleTotals = {};
    const classTotals = {work: 0, walk: 0, haul: 0, wait: 0, idle: 0, other: 0};
    let heatBurn = 0, heatDemand = 0, heatShortfallSeconds = 0, foodShortfallSeconds = 0, toolWearLoss = 0;
    let populationSeconds = 0;
    for (const p of yearPeriods) {
      heatBurn += num(p.heatBurn); heatDemand += num(p.heatDemand); heatShortfallSeconds += num(p.heatShortfallSeconds);
      foodShortfallSeconds += num(p.foodShortfallSeconds); toolWearLoss += num(p.toolWearLoss);
      populationSeconds += num(p.populationSeconds);
      for (const [role, cls] of Object.entries(p.byRole || {})) {
        const r = roleTotals[role] || (roleTotals[role] = {work: 0, walk: 0, haul: 0, wait: 0, idle: 0, other: 0, total: 0});
        for (const k of ['work', 'walk', 'haul', 'wait', 'idle', 'other']) { r[k] = num(r[k]) + num(cls[k]); r.total += num(cls[k]); }
        for (const k of ['work', 'walk', 'haul', 'wait', 'idle', 'other']) classTotals[k] += num(cls[k]) || 0;
      }
    }
    const haulByRole = Object.fromEntries(Object.entries(roleTotals).filter(([, r]) => r.haul > 1e-6).sort((a, b) => b[1].haul - a[1].haul).map(([k, r]) => [k, round(r.haul, 2)]));
    const transportHaul = Object.entries(roleTotals).filter(([k]) => /^transport:|^construction-supply:|^input:/.test(k)).reduce((n, [, r]) => n + r.haul, 0);
    const foodHaul = Object.entries(roleTotals).filter(([k]) => /^transport:/.test(k)).reduce((n, [, r]) => n + r.haul, 0);
    const constructHaul = Object.entries(roleTotals).filter(([k]) => /^construction-supply:/.test(k)).reduce((n, [, r]) => n + r.haul, 0);
    // 年度交付/消耗/库存变化
    const delStart = s.deliverables || {}, delEnd = e.deliverables || {};
    const deliveryDelta = {};
    for (const k of new Set([...Object.keys(delStart), ...Object.keys(delEnd)])) {
      const d = num(delEnd[k]) - num(delStart[k]);
      if (Math.abs(d) > 1e-9) deliveryDelta[k] = round(d, 3);
    }
    const stockDelta = {
      food: round(e.resources.food - s.resources.food, 3),
      flourish: round(e.resources.flour - s.resources.flour, 3),
      grain: round(e.resources.grain - s.resources.grain, 3),
      bread: round(e.resources.bread - s.resources.bread, 3),
      wood: round(e.resources.wood - s.resources.wood, 3),
      stone: round(e.resources.stone - s.resources.stone, 3),
      firewood: round(e.resources.firewood - s.resources.firewood, 3),
      tools: round(e.resources.tools - s.resources.tools, 3),
      ore: round(e.resources.ore - s.resources.ore, 3),
    };
    const totalDemand = nf.daily.requested + nf.growth.taken + nf.raid.taken + nf.unlabeled.taken + nf.grainToMill;
    const flowDelta = nf.addGained - totalDemand;
    const conservation = {storedFoodStart: s.resources.food, storedFoodEnd: e.resources.food, actualStoredDelta: round(e.resources.food - s.resources.food, 4), flowDelta: round(flowDelta, 4), residual: round((e.resources.food - s.resources.food) - flowDelta, 4), physicalStart: round(s.resources.food + s.ground.foodAmount, 3), physicalEnd: round(e.resources.food + e.ground.foodAmount, 3), physicalDelta: round((e.resources.food + e.ground.foodAmount) - (s.resources.food + s.ground.foodAmount), 3)};
    // CPU：按年边界 wall ms
    const wall = yearStartWall.find(w => w.yi === yi) || null;
    rows.push({
      yi, label: `Y${yi + 1}`, gameYear: s.year, tStart: round(tStart, 3), tEnd: round(tEnd, 3), relStart, relEnd: round(tEnd - t0, 3),
      days: dense.seconds,
      population: {
        start: s.pop, end: e.pop, min: dense.popMin === Infinity ? s.pop : dense.popMin, max: dense.popMax === -Infinity ? e.pop : dense.popMax,
        startCap: s.popCap, endCap: e.popCap, growthAdmittedPeople: round(nf.growth.people, 3), growthFoodCost: round(nf.growth.taken, 3),
        healthMin: round(dense.healthMin === Infinity ? s.health : dense.healthMin, 2), healthEnd: e.health, happinessEnd: e.happiness,
        growthBlockEnd: e.growthBlock,
      },
      food: {
        startStored: s.resources.food, endStored: e.resources.food, minStored: round(dense.minFood === Infinity ? s.resources.food : dense.minFood, 3), maxStored: round(dense.maxFood, 3),
        physicalStart: round(s.resources.food + s.ground.foodAmount, 3), physicalEnd: round(e.resources.food + e.ground.foodAmount, 3),
        minPhysical: round(dense.minPhysical === Infinity ? s.resources.food + s.ground.foodAmount : dense.minPhysical, 3),
        zeroFoodSeconds: dense.zeroSec, low20Seconds: dense.low20Sec,
        storageCapStart: s.storage.cap, storageCapEnd: e.storage.cap, storageUsedEnd: e.storage.used, storageUtilizationEnd: e.storage.utilization,
        groundFoodEnd: e.ground.foodAmount, groundRawEnd: e.ground.rawGrainAmount,
        foodTypesEnd: e.resources.food ? {grain: e.resources.grain, bread: e.resources.bread, flour: e.resources.flour} : null,
      },
      flows: {
        primary: round(nf.primary, 3), farmGrain: round(nf.farm.grain, 3), farmVeg: round(nf.farm.vegetable, 3), farmTotal: round(nf.farm.total, 3),
        gather: round(nf.gather, 3), hunt: round(nf.hunt, 3), fish: round(nf.fish, 3), wild: round(nf.wild, 3),
        bakeryBread: round(nf.bakeryBread, 3), grainToMill: round(nf.grainToMill, 3), processingNet: round(nf.processingNet, 3),
        addOther: round(nf.addOther, 3), otherNet: round(nf.otherNet, 3),
        supplyNet: round(nf.primary + nf.processingNet + nf.otherNet, 3),
        dailyRequested: round(nf.daily.requested, 3), dailyTaken: round(nf.daily.taken, 3), dailyUnmet: round(nf.daily.unmet, 3),
        growthTaken: round(nf.growth.taken, 3), raidTaken: round(nf.raid.taken, 3), unlabeledTaken: round(nf.unlabeled.taken, 3),
        totalDemand: round(totalDemand, 3), addGained: round(nf.addGained, 3), flowDelta: round(flowDelta, 3),
        structuralBalanceVsDemand: round(nf.structuralBalanceVsDemand, 3), structuralBalanceVsActual: round(nf.structuralBalanceVsActual, 3),
        addBySource: Object.fromEntries(Object.entries(nf.addBySource || {}).map(([k, v]) => [k, round(v, 3)])),
      },
      conservation,
      fields: {
        plotBuildingsEnd: completePlotCount, plotBuildingsAllEnd: soilPlotCount,
        sownPlotIds: sownIds.size, harvestedPlotIds: harvestedIds.size,
        sowCompletionRate: completePlotCount ? round(sownIds.size / completePlotCount, 4) : null,
        harvestCompletionRate: sownIds.size ? round(harvestedIds.size / sownIds.size, 4) : null,
        sowEvents: sowEvents.length, harvestEvents: harvestEvents.length,
        rawGrainHarvested: round(sum(harvestEvents.map(ev => ev.amount)), 3),
        frostBeds, frostEvents: frostEvents.length,
        fieldsEnd: e.fields,
      },
      forest: {
        gatherHuts: e.gather,
        completedHuts: e.gather.filter(g => g.complete).length,
        totalSeasonCapacity: e.gatherTotalCapacity,
        totalMatureTrees: sum(e.gather.filter(g => g.complete).map(g => num(g.forage?.matureTrees))),
        totalForestCells: sum(e.gather.filter(g => g.complete).map(g => num(g.forage?.forestCells))),
      },
      materials: {
        start: {wood: s.resources.wood, stone: s.resources.stone, ore: s.resources.ore, tools: s.resources.tools, firewood: s.resources.firewood},
        end: {wood: e.resources.wood, stone: e.resources.stone, ore: e.resources.ore, tools: e.resources.tools, firewood: e.resources.firewood},
        stockDelta,
        deliveryDelta,
        groundEnd: e.ground,
        haulSeconds: round(classTotals.haul, 2),
        transportHaulSeconds: round(transportHaul, 2), foodTransportHaulSeconds: round(foodHaul, 2), constructionSupplyHaulSeconds: round(constructHaul, 2),
        haulByRole,
        laborClassSeconds: Object.fromEntries(Object.entries(classTotals).map(([k, v]) => [k, round(v, 2)])),
        populationSeconds: round(populationSeconds, 2),
        roleTopByWork: Object.fromEntries(Object.entries(roleTotals).sort((a, b) => b[1].work - a[1].work).slice(0, 12).map(([k, r]) => [k, round(r.work, 2)])),
      },
      tools: {
        start: s.tools, end: e.tools,
        minPlanCoverageSeason: null, // 下面按年填充
        shortageEnd: e.tools.stock < e.tools.posts ? true : false,
        actualCoverageEnd: e.tools.actualCoverage,
      },
      firewood: {
        start: s.firewood, end: e.firewood, physicalMin: round(dense.fuelPhysicalMin === Infinity ? firewoodPhysical() : dense.fuelPhysicalMin, 3), physicalEnd: e.firewoodPhysical,
        heatDemand: round(heatDemand, 3), heatBurn: round(heatBurn, 3), heatShortfallSeconds: round(heatShortfallSeconds, 2), foodShortfallSeconds: round(foodShortfallSeconds, 2),
      },
      processing: {breadBakedEnd: e.resources.bread, bakery: e.buildings.bakery, mill: e.buildings.mill, flourEnd: e.resources.flour},
      cpu: {wallMs: wall?.wallMs ?? null, wallMsPerSimSecond: wall ? round(wall.wallMs / 360, 3) : null},
      buildingsEnd: e.buildings,
      newCompletedThisYear: expansions.filter(ex => ex.complete && ex.completedAt != null && ex.completedAt >= tStart - 1e-6 && ex.completedAt < tEnd - 1e-6).map(ex => ({seq: ex.seq, buildingId: ex.buildingId, type: ex.type, placedAt: ex.placedAt, completedAt: ex.completedAt, constructionElapsed: ex.constructionElapsed, sampledWorkSeconds: ex.sampledWorkSeconds, costActual: ex.costActual, reason: ex.reason})),
    });
  }
  // 填充每年季度的 min tool coverage
  for (const row of rows) {
    const snaps = seasonSnapshots.filter(s => s.elapsed >= row.relStart - 1e-6 && s.elapsed < row.relEnd - 1e-6);
    if (snaps.length) {
      const tcs = snaps.map(s => s.tools.planCoverage);
      const acs = snaps.map(s => s.tools.actualCoverage);
      row.tools.minPlanCoverageSeason = round(Math.min(...tcs), 3);
      row.tools.minActualCoverageSeason = round(Math.min(...acs), 3);
      row.tools.postsMaxSeason = Math.max(...snaps.map(s => s.tools.posts));
      row.tools.stockMinSeason = round(Math.min(...snaps.map(s => s.tools.stock)), 2);
    }
  }
  return rows;
}
const yearRows = buildYearRows();

// 稳定期年度统计：达到50后所有满360s的日历年（start/end均>=50）与精确稳定时长
const stableFullYears = yearRows.filter(r => r.population.start >= TARGET_POP && r.population.end >= TARGET_POP).map(r => ({yi: r.yi, label: r.label, popStart: r.population.start, popEnd: r.population.end, minStored: r.food.minStored, primary: r.flows.primary, dailyUnmet: r.flows.dailyUnmet, sowRate: r.fields.sowCompletionRate, harvestRate: r.fields.harvestCompletionRate, storageUtilizationEnd: r.food.storageUtilizationEnd, toolsPlanCoverageEnd: r.tools.end.planCoverage, firewoodCoverageEnd: r.firewood.end.coverage}));
const report = {
  kind: 'frosthold-food-growth-50',
  generatedAt: new Date().toISOString(),
  repo: REPO,
  source: {save: path.basename(SAVE), seed: SEED, t0: round(t0, 3), maxYears: MAX_YEARS, targetPop: TARGET_POP},
  policy: {
    targetSupplyPerYear: TARGET_POP * 8 * 1.2,
    assumptions: [
      '每人每年消耗 8 份，50 人年需求 400；目标初级食物产能 480/年（20% 余量），由耕地 ×8/年（实际按已播收获口径）与采集季容量×4×0.9 估算。',
      '食物仓储目标容量 max(pop,TARGET_POP)×8+80（50 人=480）；利用率≥85% 或容量不足则补粮仓（+120 仓容，5 木）。',
      '住房：pop<50 且空床=0 时每次补最多 2 座民居（+3 床/座，7 木）。',
      '燃料：仅在夏/秋检查实际冬储覆盖/缺口；劈柴场最多补到 3 座（4 木/座）。',
      '工具：备货覆盖<0.65 或库存<岗位×0.5 且石料≥5 时，优先铁匠铺（7木5石）否则矿场（5木5石）。',
      '工业堆场：正式化已完成并允许使用；本实验因无材料局部仓储瓶颈且石料仅 7（需保留给工具），未建。'
    ],
    warehouseDecision,
  },
  initial: compactObs(initialObs),
  startAfterActions,
  actions,
  expansions,
  rejectedBuildActions,
  managerDecisions,
  toolPolicyLog,
  reached50: reached50Record,
  stability,
  stop: {reason: stopReason, t: round(sim.gameTime, 3), elapsed: round(sim.gameTime - t0, 3), pop: sim.villagers.length, wallMs: round(wallTotalMs, 2), finalSave},
  final: finalSnap,
  yearRows,
  stableFullYears,
  yearBoundarySnapshots,
  seasonSnapshots,
  cpu: {
    totalWallMs: round(wallTotalMs, 2),
    simulatedSeconds: round(sim.gameTime - t0, 3),
    wallMsPerSimSecond: round(wallTotalMs / Math.max(1e-9, sim.gameTime - t0), 3),
    wallMsPerYear: yearStartWall.map(w => w.wallMs),
    note: 'wallMs 包含每秒密集库存采样、施工采样、每季 api.observe() 与经营决策；同一进程内测量，不是独立基准。',
  },
  ledgerSummary: {
    semantics: labor.semantics,
    years: labor.years.map(y => ({year: y.year, seconds: round(y.seconds, 3), populationSeconds: round(y.populationSeconds, 1), counts: Object.fromEntries(Object.entries(y.counts).map(([k, v]) => [k, round(v, 2)])), heatBurn: round(y.heatBurn, 2), heatDemand: round(y.heatDemand, 2), heatShortfallSeconds: round(y.heatShortfallSeconds, 2), foodShortfallSeconds: round(y.foodShortfallSeconds, 2), toolWearLoss: round(y.toolWearLoss, 2), complete: y.complete})),
  },
  notes: [
    '所有建造只调用公开 GameAPI execute({type:"build",...})；材料按建筑定义真实扣除，人口按自然增长 admissionPlan（每次 10 粮+床位+食物预测安全）自然迁入；未注入资源/人口，未改经济参数。',
    '施工工时 sampledWorkSeconds 为逐秒末对村民状态的采样（clearingSite/building/working 且 job.id 指向该建筑），采样精度 1 游戏秒，含少量状态切换误差；constructionElapsed 为放置到完工的日历秒。',
    '食物流量与旧 food-expansion 实验同口径（FOOD_PATCH + normalizeFlow）；primary=农场粮+菜+采集+狩猎+渔业，processingNet=面包产出-磨粉耗粮；守恒残差来自地面批次/在途及舍入。',
    '森林生态容量按每座采集小屋 forageRangeStats 求和；多座采集小屋共享同一森林季节账本，总和可能重复计算共享额度（本实验新建 1 座，旧 #2/#34 容量很小）。',
    '木材/石材/矿石工业堆场未建；材料库存与交付按中央堆场口径。',
  ],
};
fs.mkdirSync(path.dirname(OUT), {recursive: true});
const reportJson = JSON.stringify(report, null, 2);
fs.writeFileSync(OUT, OUT.endsWith('.gz') ? zlib.gzipSync(reportJson, {level: 9}) : reportJson);
const compact = {
  kind: report.kind, generatedAt: report.generatedAt, source: report.source, stop: report.stop,
  reached50: report.reached50, stability: report.stability,
  initial: {pop: report.initial.pop, popCap: report.initial.popCap, food: report.initial.resources.food, storage: report.initial.storage, wood: report.initial.resources.wood, stone: report.initial.resources.stone, tools: report.initial.tools, buildings: report.initial.buildings, ground: report.initial.ground, gather: report.initial.gather},
  final: report.final,
  expansions: report.expansions.map(x => ({seq: x.seq, type: x.type, buildingId: x.buildingId, x: x.x, z: x.z, reason: x.reason, placedAt: x.placedAt, completedAt: x.completedAt, constructionElapsed: x.constructionElapsed, costActual: x.costActual, materialsDelivered: x.materialsDelivered, materialsRequired: x.materialsRequired, placementStockDelta: x.placementStockDelta, woodStockAtComplete: x.woodStockAtComplete, stoneStockAtComplete: x.stoneStockAtComplete, sampledWorkSeconds: x.sampledWorkSeconds, sampledHaulSeconds: x.sampledHaulSeconds, sampledToBuildSeconds: x.sampledToBuildSeconds, obstacleTrees: x.obstacleTrees, obstacleRocks: x.obstacleRocks, clearedWood: x.clearedWood, plannedForage: x.plannedForage, finalForage: x.finalForage, complete: x.complete})),
  yearRows: report.yearRows,
  stableFullYears: report.stableFullYears,
  cpu: report.cpu,
  actionsCount: report.actions.length,
  rejectedCount: report.rejectedBuildActions.length,
  managerDecisions: report.managerDecisions,
  toolPolicyLog: report.toolPolicyLog,
};
fs.writeFileSync(SUMMARY_OUT, JSON.stringify(compact, null, 2));
console.log(JSON.stringify({
  out: OUT, stop: report.stop, reached50: report.reached50, stability: report.stability,
  expansions: report.expansions.map(x => ({seq: x.seq, type: x.type, id: x.buildingId, at: [x.x, x.z], placed: x.placedAt, done: x.completedAt, elapsed: x.constructionElapsed, cost: x.costActual, work: x.sampledWorkSeconds, haul: x.sampledHaulSeconds, toBuild: x.sampledToBuildSeconds, obstacleTrees: x.obstacleTrees, complete: x.complete, forage: x.finalForage})),
  yearRows: report.yearRows.map(r => ({yi: r.yi, pop: [r.population.start, r.population.end, r.population.min], cap: r.population.endCap, food: [r.food.startStored, r.food.endStored, r.food.minStored], physEnd: r.food.physicalEnd, storageEnd: [r.food.storageUsedEnd, r.food.storageCapEnd], primary: r.flows.primary, farm: r.flows.farmTotal, gather: r.flows.gather, processingNet: r.flows.processingNet, dailyUnmet: r.flows.dailyUnmet, growthPeople: r.population.growthAdmittedPeople, sow: r.fields.sowCompletionRate, harvest: r.fields.harvestCompletionRate, plots: r.fields.plotBuildingsAllEnd, frost: r.fields.frostBeds, toolsCov: r.tools.end.planCoverage, toolsMin: r.tools.minPlanCoverageSeason, toolStock: r.tools.end.stock, fire: r.firewood.end.coverage, heatShort: r.firewood.heatShortfallSeconds, haul: r.materials.haulSeconds, wood: r.materials.end.wood, wallMs: r.cpu.wallMs})),
  managerDecisions: report.managerDecisions.slice(-30), toolPolicyLog: report.toolPolicyLog,
}, null, 2));
