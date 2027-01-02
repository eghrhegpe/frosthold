// 22×22 高密度住宅合法性实验（起点：合法 53→77 期末存档，77/77，24 座民居）。
// 只用公开 GameAPI：检查并执行现有 upgradeHouse（民居→石基住宅，8 石，3→5 床），
// 必要时在生长季补 1×1 耕地，不新增 2×2 建筑、不扩图、不注入资源、不改规则。
// 自动终止：达到目标人口 100；连续 3 个完整年度无人口增长且无待完工升级/住房；
// 或结构瓶颈后，在满员状态跨过 3 个日历年边界（严格满员后 3 个完整日历年）再停。
//
// 用法：
//   node experiments/legal-growth-77-highdensity.mjs [--seconds=3600] [--target=100] [--out=...] [--final-save=...] [--no-ledger]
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
const fixturePath = param('fixture') || path.resolve(import.meta.dirname, 'fixtures/legal-growth-50-100/final-save.json');
const seconds = Number(param('seconds') || 3600);
const target = Number(param('target') || 100);
const decisionEvery = Number(param('decision') || 5);
const seed = Number(param('seed') || 2027);
const outPath = param('out') || path.resolve(import.meta.dirname, 'fixtures/legal-growth-77-highdensity/result.json');
const useLedger = !flag('no-ledger');
const raw = fs.readFileSync(fixturePath, 'utf8');
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;
const YEAR = 360;

const tBoot0 = performance.now();
const ledger = useLedger ? makeLaborLedger() : false;
const {sim, api} = bootGame(seed, {challenge: true, tutorial: false, nativeRaw: raw, ledger});
const bootMs = Math.round(performance.now() - tBoot0);
const startObs = api.observe();
const initHouses = startObs.buildings.filter(b => b.type === 'house');
const startUpgradeLegal = api.legalActions({types: ['upgradeHouse']}).actions || [];
const accessibleHouseIds = new Set();
const inaccessibleHouses = [];
for (const b of initHouses) {
  const ex = api.explain({building: 'house', x: b.x, z: b.z, rot: b.rot || 0});
  const acc = ex.building?.constructionExteriorAccess || {};
  if ((acc.villageReachable || 0) > 0 && (acc.exteriorWalkable || 0) > 0) accessibleHouseIds.add(b.id);
  else inaccessibleHouses.push({id: b.id, x: b.x, z: b.z, exteriorWalkable: acc.exteriorWalkable || 0, villageReachable: acc.villageReachable || 0});
}
const init = {
  time: round(startObs.time), year: startObs.year, season: startObs.seasonIndex, seasonTime: round(startObs.seasonTime, 1),
  seed, map: `${sim.GRID_W}x${sim.GRID_H}`,
  pop: startObs.population.count, cap: startObs.population.cap, health: round(startObs.population.health, 1),
  food: round(startObs.resources.food), wood: round(startObs.resources.wood), stone: round(startObs.resources.stone),
  storageUsed: round(startObs.storage.used), storageCap: round(startObs.storage.cap),
  firewoodHousing: round(startObs.firewood.housingStock), firewoodTarget: round(startObs.firewood.winterTarget),
  firewoodCoverage: round(startObs.firewood.coverage, 3), counts: countsOf(startObs),
  houses: initHouses.length, upgradableHouses: startUpgradeLegal.filter(a => a.allowed).length,
  accessibleHouses: accessibleHouseIds.size, inaccessibleHouses,
  upgradeCostStone: startUpgradeLegal.find(a => a.allowed)?.cost?.stone ?? null,
  houseSites: api.sites('house', 50).length, plotSites: api.sites('plot', 50).length,
  stonePits: startObs.buildings.filter(b => b.type === 'stonePit').map(b => ({id: b.id, status: b.status, production: b.production?.label, reason: b.production?.reason})),
  stonePitSites: api.sites('stonePit', 50).length,
};

const actions = []; const failures = []; const samples = []; const milestones = {}; const upgradeLog = []; const plotLog = [];
let lastDecision = -Infinity, lastSample = -Infinity, lastProgress = -Infinity;
let lastPopChangeTime = startObs.time, lastPopSeen = startObs.population.count;
let upgradesStarted = 0, upgradesCompleted = 0, stoneSpentOnUpgrades = 0;
let lastRound = null;
let stopReason = 'max_seconds';
let observeMs = 0, advanceMs = 0, decideMs = 0, snapshotMs = 0;
let structuralDetectedTime = null, structuralDetail = null, structuralStableLogged = false;
let fullCapSince = null, fullCapYearTransitions = 0, fullCapLastYear = startObs.year;

function countsOf(o) {
  const c = {};
  for (const b of o.buildings) { const k = b.type + (b.complete ? '' : '_pending'); c[k] = (c[k] || 0) + 1; }
  return c;
}
function houseStats(o) {
  const houses = o.buildings.filter(b => b.type === 'house');
  return {
    houses: houses.length,
    stoneHouses: houses.filter(b => b.variant === 'stone').length,
    upgrading: houses.filter(b => b.upgradeProgress != null && b.variant !== 'stone').length,
    woodenFull: houses.filter(b => b.variant !== 'stone' && b.complete && b.upgradeProgress == null).length,
    totalBeds: houses.reduce((n, b) => n + (b.beds || 0), 0),
  };
}
function act(a, why) {
  const before = sim.gameTime;
  const r = api.execute(a);
  const rec = {t: round(before), why, action: a, ok: !!r.ok, error: r.ok ? null : r.error, result: r.ok ? r.result : null};
  actions.push(rec);
  if (!r.ok) failures.push(rec);
  return rec;
}
function pickSite(type, near) {
  const list = api.sites(type, 500);
  if (!list.length) return null;
  const out = list.map(([x, z, rot]) => ({x, z, rot: rot ?? 0, d: near ? Math.hypot(x - near.x, z - near.z) : Math.hypot(x, z)}))
    .sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
  return out[0];
}
function summary(o, tag) {
  const hs = houseStats(o);
  return {
    tag, t: round(o.time), year: o.year, season: o.seasonIndex, seasonTime: round(o.seasonTime, 1),
    pop: o.population.count, cap: o.population.cap, health: round(o.population.health, 1), happiness: round(o.population.happiness, 1),
    growthBlock: o.population.growthBlock?.code,
    food: round(o.resources.food), wood: round(o.resources.wood), stone: round(o.resources.stone), ore: round(o.resources.ore), tools: round(o.tools.stock),
    toolCoverage: round(o.tools.coverage, 3), toolPosts: o.tools.posts,
    storageUsed: round(o.storage.used), storageCap: round(o.storage.cap), storageUtil: round(o.storage.utilization, 3),
    firewoodHousing: round(o.firewood.housingStock), firewoodTarget: round(o.firewood.winterTarget), firewoodCoverage: round(o.firewood.coverage, 3), firewoodShortfall: round(o.firewood.shortfall),
    annualFoodDemand: round(o.needs.annualFoodDemand, 1), foodOutlookSafe: !!o.needs.foodOutlook?.safe, foodOutlookMin: round(o.needs.foodOutlook?.minStock, 1),
    labor: o.labor, counts: countsOf(o), houseStats: hs,
    warehouses: o.buildings.filter(b => b.type === 'warehouse' && b.complete).map(b => ({id: b.id, stored: b.warehouse?.stored, items: b.warehouse?.items, accept: b.warehouse?.accept})),
  };
}

function decide(o) {
  const tD0 = performance.now();
  lastRound = {t: round(o.time), upgradesStarted: 0, plotsStarted: 0, skip: []};
  const hs = houseStats(o);
  const pop = o.population.count, cap = o.population.cap;
  const wood = Number(o.resources.wood) || 0, health = Number(o.population.health) || 0;
  const fuel = Number(o.firewood.coverage) || 0, food = Number(o.resources.food) || 0;
  const annual = Number(o.needs.annualFoodDemand) || 1;
  const season = Number(o.seasonIndex) || 0;
  const idle = Number(o.labor?.idle) || 0;
  const plantingSeason = season <= 1 || (season === 2 && Number(o.seasonTime || 0) < 35);
  const desiredCap = target + 1; // 留 1 床余量，避免 100/100 与增长判定边界混淆

  // 1) 现有民居原地升级：允许并行排产（每座仍需村民施工，升级期间可正常居住）。
  //    投影床位 = 当前床位 + 在建升级×2；只排到目标床位+1，避免顺带升满 24 座改变问题边界。
  let projectedCap = cap + hs.upgrading * 2;
  while (projectedCap < desiredCap) {
    const legal = (api.legalActions({types: ['upgradeHouse']}).actions || []);
    const allowedAll = legal.filter(a => a.allowed);
    const allowed = allowedAll.filter(a => accessibleHouseIds.has(a.buildingId));
    lastRound.upgradeLegal = legal.length;
    lastRound.upgradeAllowed = allowedAll.length;
    if (!allowed.length) { lastRound.skip.push(allowedAll.length ? 'upgrade_candidates_inaccessible' : 'upgrade_not_allowed_or_insufficient_stone'); break; }
    const cand = allowed[0];
    const beforeStone = o.resources.stone;
    const r = act({type: 'upgradeHouse', buildingId: cand.buildingId}, `高密度住宅：原地升级为${cand.effect || '石基住宅'}（耗${cand.cost?.stone ?? 8}石）`);
    if (!r.ok) break;
    upgradesStarted++;
    stoneSpentOnUpgrades += r.result?.stone ?? cand.cost?.stone ?? 0;
    upgradeLog.push({t: round(sim.gameTime), buildingId: cand.buildingId, stone: r.result?.stone ?? cand.cost?.stone ?? 8, stoneBeforeCentral: round(beforeStone), capBefore: cap, projectedCap});
    lastRound.upgradesStarted++;
    projectedCap += 2;
  }

  // 2) 1×1 耕地：无 2×2 合法落点后，唯一还能用现有合法动作增加的粮食来源；按床位目标 1.08 倍补田。
  const pendingPlots = o.buildings.filter(b => b.type === 'plot' && !b.complete).length;
  const donePlots = o.buildings.filter(b => b.type === 'plot' && b.complete).length;
  const desiredPlots = Math.min(130, Math.ceil(cap * 1.08));
  if (plantingSeason && fuel >= 0.05 && idle >= 6 && wood >= 10 && o.storage.utilization < 0.88
      && donePlots + pendingPlots < desiredPlots && pendingPlots < 3) {
    const site = pickSite('plot', {x: 0, z: 0});
    if (site) {
      const r = act({type: 'build', building: 'plot', x: site.x, z: site.z, rot: site.rot}, `高密度扩张：补 1×1 耕地（现有${donePlots}+在建${pendingPlots}/${desiredPlots}）`);
      if (r.ok) { plotLog.push({t: round(sim.gameTime), x: site.x, z: site.z, id: r.result?.buildingId}); lastRound.plotsStarted++; }
    } else lastRound.skip.push('no_plot_site');
  }
  decideMs += performance.now() - tD0;
  return lastRound;
}

function stopCheck(now) {
  if (now.population.count >= target) return 'target_reached';
  const hs = houseStats(now);
  const pendingBuild = now.buildings.some(b => !b.complete && (b.type === 'house' || b.type === 'plot'));
  const pendingUpgrade = hs.upgrading > 0;
  if (now.population.count >= target) return 'target_reached';
  if (now.time - lastPopChangeTime >= 3 * YEAR && !pendingBuild && !pendingUpgrade) return 'stagnant_3_years';
  if (!pendingBuild && !pendingUpgrade && now.population.cap < target && !structuralDetectedTime) {
    const legalUp = (api.legalActions({types: ['upgradeHouse']}).actions || []);
    const allowedUp = legalUp.filter(a => a.allowed && accessibleHouseIds.has(a.buildingId)).length;
    const houseSites = api.sites('house', 1).length;
    const stonePitSites = api.sites('stonePit', 1).length;
    const productivePits = now.buildings.filter(b => b.type === 'stonePit' && b.complete && (b.production?.limit || 0) > 0).length;
    const totalStone = Number(now.resources.stone) || 0;
    const minUpgradeStone = 8;
    // 结构瓶颈：无待完工升级/住房，石头不足以继续升级，现有采石场全部停产（耗尽），
    // 且无合法 2×2 采石场落点；同时也没有合法新住房落点，无法继续扩床或产石。
    if (allowedUp === 0 && hs.upgrading === 0 && houseSites === 0 && totalStone < minUpgradeStone
        && productivePits === 0 && stonePitSites === 0) {
      structuralDetectedTime = now.time;
      structuralDetail = {
        t: round(now.time), pop: now.population.count, cap: now.population.cap,
        totalStone: round(totalStone), accessibleWoodenHouses: hs.woodenFull - inaccessibleHouses.length,
        inaccessibleHouses: inaccessibleHouses.length, houseSites, stonePitSites, productivePits,
        reason: 'stone_exhausted_no_new_pit_site_and_no_house_site',
      };
      console.error('STRUCTURAL BOTTLENECK', JSON.stringify(structuralDetail), 'verify 3 full years, t', round(now.time + 3 * YEAR));
    } else if (allowedUp === 0 && houseSites === 0 && hs.woodenFull === 0 && stonePitSites === 0
               && now.population.cap + hs.upgrading * 2 < target) {
      structuralDetectedTime = now.time;
      structuralDetail = {t: round(now.time), pop: now.population.count, cap: now.population.cap, reason: 'no_beds_and_no_expansion_avenue'};
    }
  }
  // 严格稳定性口径：必须是满员状态跨过 3 个日历年边界，不能只按下限时间差 1080 秒。
  if (now.population.count >= now.population.cap) {
    if (fullCapSince == null) fullCapSince = now.time;
    if (now.year !== fullCapLastYear) {
      fullCapLastYear = now.year;
      fullCapYearTransitions++;
    }
  } else {
    fullCapSince = null;
    fullCapYearTransitions = 0;
    fullCapLastYear = now.year;
  }
  if (structuralDetectedTime != null) {
    if (now.time - structuralDetectedTime >= 3 * YEAR && fullCapSince != null && fullCapYearTransitions >= 3) {
      return 'structural_bottleneck_stable_3_full_calendar_years';
    }
    if (!structuralStableLogged && structuralDetail && now.population.count >= now.population.cap) {
      structuralStableLogged = true;
      console.error('STRUCTURAL CAP FULL', now.population.count + '/' + now.population.cap, 't', round(now.time), 'stone', round(now.resources.stone));
    }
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
  if (o.time - lastDecision >= decisionEvery - 1e-9) { lastDecision = o.time; decide(o); }
  const step = Math.min(5, seconds - (sim.gameTime - startTime));
  const tA0 = performance.now();
  const r = api.advance(step); advanceMs += performance.now() - tA0;
  assert.ok(r.ok, JSON.stringify(r));
  const tO1 = performance.now();
  const now = api.observe();
  observeMs += performance.now() - tO1;
  if (now.population.count !== lastPopSeen) { lastPopSeen = now.population.count; lastPopChangeTime = now.time; }
  const hs = houseStats(now);
  if (hs.stoneHouses > upgradesCompleted) {
    upgradesCompleted = hs.stoneHouses;
    console.error('UPGRADE completed count', upgradesCompleted, 't', round(now.time), 'cap', now.population.cap, 'stone', round(now.resources.stone), 'wall', Math.round((performance.now() - t0) / 1000));
  }
  for (const p of [80, 85, 90, 95, 100]) {
    if (now.population.count >= p && !milestones['pop' + p]) {
      milestones['pop' + p] = summary(now, 'milestone-' + p);
      console.error('MILESTONE pop', p, 't', round(now.time), 'cap', now.population.cap);
    }
  }
  if (now.population.cap >= 101 && !milestones.cap101) milestones.cap101 = summary(now, 'milestone-cap101');
  if (now.time - lastSample >= 30 - 1e-9) {
    lastSample = now.time;
    samples.push(summary(now, 'sample'));
    if (now.time - lastProgress >= 60 - 1e-9) {
      lastProgress = now.time;
      const hsNow = houseStats(now);
      console.error('PROGRESS t', round(now.time), 'Y', now.year, 'S', now.seasonIndex, Math.round(now.seasonTime), 'pop', now.population.count + '/' + now.population.cap,
        'stoneHouses', hsNow.stoneHouses, 'upgrading', hsNow.upgrading, 'stone', round(now.resources.stone), 'food', round(now.resources.food),
        'fuel', round(now.firewood.coverage, 2), 'storage', round(now.storage.utilization, 2), 'idle', now.labor.idle,
        'acts', actions.length, 'wall', Math.round((performance.now() - t0) / 1000));
    }
  }
  const sr = stopCheck(now);
  if (sr) { stopReason = sr; ended = true; }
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
  const rv = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([c, n]) => [c, round(n, 1)]))]));
  laborLedger = {roles: rv(roles), closure: round(led.periods.reduce((n, p) => n + (Number(p.populationSeconds) || 0), 0), 1)};
}
const ledgerMs = Math.round(performance.now() - ledgerStart);
const wallMs = Math.round(simEnd - t0);
const result = {
  kind: 'frosthold-legal-highdensity-77-100', legal: true,
  fixture: {path: path.basename(fixturePath), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
  runtime: {build: 'node experiments/legal-growth-77-highdensity.mjs', ledger: useLedger, bootMs, simLoopMs: wallMs, wallMs: Math.round(simEnd - tBoot0), observeMs: Math.round(observeMs), advanceMs: Math.round(advanceMs), decideMs: Math.round(decideMs), snapshotMs, ledgerMs},
  rule: 'Public GameAPI only: legalActions/sites/execute/advance/observe; existing upgradeHouse action only; no resource injection, no spawnVillager, no seedBuild, no rule mutation, no map expansion, no new housing mechanics.',
  target, seconds, decisionEvery, start: init, stopReason, milestones, upgradeLog, plotLog,
  successfulActions: actions.filter(a => a.ok).length, failedActions: failures.length,
  buildingCounts: endSummary.counts,
  actionLog: actions.map(a => ({t: a.t, why: a.why, type: a.action.type, building: a.action.building || null, buildingId: a.action.buildingId ?? null, x: a.action.x ?? null, z: a.action.z ?? null, ok: a.ok, error: a.error})),
  failures: failures.map(a => ({t: a.t, action: a.action, error: a.error})),
  actionsOutcome: {upgradesStarted, upgradesCompleted, stoneSpentOnUpgrades: round(stoneSpentOnUpgrades), plotsStarted: plotLog.length},
  structure: {accessibleHouses: accessibleHouseIds.size, inaccessibleHouses, structuralDetail, structuralDetectedTime: structuralDetectedTime == null ? null : round(structuralDetectedTime), stability: {fullCapSince: fullCapSince == null ? null : round(fullCapSince), fullCapYearTransitions, strictFullCalendarYearsVerified: fullCapSince != null && fullCapYearTransitions >= 3}},
  sampleCount: samples.length, samples,
  laborLedger, final: endSummary, snapshot, finalSavePath,
  outcome: {
    goalReached: end.population.count >= target, reached100: end.population.count >= 100,
    finalPop: end.population.count, finalCap: end.population.cap, finalStoneHouses: endSummary.houseStats.stoneHouses,
    upgradesStarted, upgradesCompleted, stoneSpentOnUpgrades: round(stoneSpentOnUpgrades),
    remainingHouseSites: api.sites('house', 50).length, remainingPlotSites: api.sites('plot', 50).length,
    stopReason,
  },
};
fs.mkdirSync(path.dirname(outPath), {recursive: true});
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({...result, actionLog: undefined, failures: undefined, plotLog: undefined, samples: undefined, snapshot: undefined, laborLedger: undefined, final: {...result.final, labor: undefined}}, null, 2));
console.log('wrote', outPath, 'wallMs', wallMs, 'timing', JSON.stringify(result.runtime));
if (process.env.HD_STRICT && end.population.count < target) process.exitCode = 2;
