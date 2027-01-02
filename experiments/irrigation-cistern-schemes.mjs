// 蓄水井原型：32 人合法存档三方案（+无井对照）全年对照。
// 输入为既有合法经营存档（seed77，32人/32畦/第13年春），仅通过公开 GameAPI
// 春季合法建井/原地升级；不注入资源、不改初始库存。结果写入 JSON 供参数决策。
import fs from 'node:fs';
import path from 'node:path';
import { bootGame } from './game-api.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SAVE_PATH = path.join(ROOT, 'experiments/fixtures/warehouse-fixture-seed77-12y.json');
const OUT_PATH = path.join(ROOT, 'experiments/fixtures/irrigation-cistern-2027-01-02.json');
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const DT = 0.05;
const HORIZON = 360; // one full year: spring y13 -> spring y14
const BEST_SITE = [-2, 7, 0];
const SECOND_SITE = [-2, -3, 0];
const BUCKETS = ['sow', 'irrigate', 'harvest', 'mill', 'haul', 'construction', 'production', 'otherWork', 'idle', 'other'];
const PROBE = 'globalThis.__experimentProbe={irrigationRadiusFor,fieldHasIrrigation,irrigationCoveredFields,irrigationCoveredBeds,irrigationWells,wellUpgrade,isField,farmBeds,fieldAction,buildingDefs};';

function instrumentSource(source, sandbox, harvests) {
  const anchor = 'const amount=+(fieldCrop.yield*irrigationYieldMult(crop)*p2.fieldYieldMult(v,b)).toFixed(2);';
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) throw new Error('irrigation harvest anchor changed');
  sandbox.__irrigHarvest = harvests;
  const injected = anchor + '\nglobalThis.__irrigHarvest.push({time:gameTime,year,season:seasonIndex,seasonTime,buildingId:b.id,bed:v.bed,cropId:crop&&crop.id,irrigated:!!(crop&&crop.irrigated),amount});';
  return source.slice(0, at) + injected + source.slice(at + anchor.length);
}

function bucketOf(sim, v) {
  const st = v.state, job = v.job;
  if (st === 'idle' || st === 'wandering') return 'idle';
  if (st === 'toWork' || st === 'working') {
    const t = job && job.type;
    if (t === 'plot' || t === 'farm') {
      const a = v.farmAction || (t === 'plot' && Number.isInteger(v.bed) && job.sown && sim.fieldAction ? sim.fieldAction(job, v.bed) : null);
      if (a === 'sow' || a === 'irrigate' || a === 'harvest') return a;
      return 'otherWork';
    }
    if (t === 'mill') return 'mill';
    if (t === 'well') return 'construction';
    if (t === 'lumber' || t === 'hunter' || t === 'fisher' || t === 'gather' || t === 'stonePit' || t === 'miner') return 'production';
    if (t) return 'production';
    return 'other';
  }
  if (st === 'toBuild' || st === 'building' || st === 'clearingSite' || st === 'toRoad' || st === 'workingRoad' || st === 'toRock' || st === 'workingRock') return 'construction';
  if (st === 'toPickup' || st === 'return' || st === 'toSupply' || st === 'toSite') return 'haul';
  return 'other';
}

function coverage(p, sim) {
  const fields = sim.buildings.filter(b => p.isField(b) && !b.removed && (b.progress >= 1) && b.active !== false);
  const covered = fields.filter(b => p.fieldHasIrrigation(b));
  return {
    totalFields: fields.length,
    totalBeds: fields.reduce((n, b) => n + p.farmBeds(b), 0),
    coveredFields: covered.length,
    coveredBeds: covered.reduce((n, b) => n + p.farmBeds(b), 0),
    coveredFieldIds: covered.map(b => b.id),
  };
}

function runArm({ id, plan }) {
  const raw = fs.readFileSync(SAVE_PATH, 'utf8');
  const harvests = [];
  const { sim, api } = bootGame(77, {
    nativeRaw: raw,
    experimentPatch: PROBE,
    sourcePatch: (s, sb) => instrumentSource(s, sb, harvests),
  });
  const p = sim.experimentProbe;
  let wearTotal = 0; const wearBy = {};
  if (sim.p2 && typeof sim.p2.afterCycle === 'function') {
    const orig = sim.p2.afterCycle;
    sim.p2.afterCycle = function (v, b, wear, action) {
      if (wear > 0) {
        wearTotal += wear;
        const k = v && v.farmAction ? `field:${v.farmAction}` : (b && b.type || 'unknown');
        wearBy[k] = (wearBy[k] || 0) + wear;
      }
      return orig.call(this, v, b, wear, action);
    };
  }
  const start = {
    year: sim.year, season: SEASONS[sim.seasonIndex], seasonTime: sim.seasonTime, gameTime: sim.gameTime,
    population: sim.villagers.length, workers: sim.villagers.filter(v => sim.readyWorker(v)).length,
    plots: sim.buildings.filter(b => b.type === 'plot').length, wells: sim.buildings.filter(b => b.type === 'well' && !b.removed).length,
    wood: sim.resources.wood, stone: sim.resources.stone, tools: sim.resources.tools, toolWear: sim.resources.toolWear,
    food: sim.resources.food, grain: sim.resources.foodTypes?.grain || 0, health: sim.resources.health, happiness: sim.resources.happiness,
    coverage: coverage(p, sim),
    farmReserve: sim.workOptions?.farmReserve === true,
  };
  const actions = [];
  const actionLog = [];
  const upgradeState = { scheduled: false, started: false, completed: false, startedAt: null, completedAt: null, duringSamples: [] };
  const wellCompletionLog = [];
  const wellsTracked = new Map();
  const seasonSnapshots = {};
  const coverageLog = [];

  function doAction(label, action) {
    const before = { wood: sim.resources.wood, stone: sim.resources.stone, tools: sim.resources.tools };
    const result = api.execute(action);
    const after = { wood: sim.resources.wood, stone: sim.resources.stone, tools: sim.resources.tools };
    const entry = {
      label, time: +sim.gameTime.toFixed(2), year: sim.year, season: SEASONS[sim.seasonIndex],
      action, ok: result?.ok === true, reason: result?.reason || result?.error || null,
      resourcesBefore: before, resourcesAfter: after,
      spent: { wood: +(before.wood - after.wood).toFixed(2), stone: +(before.stone - after.stone).toFixed(2) },
    };
    actions.push({ label, ok: entry.ok, reason: entry.reason });
    actionLog.push(entry);
    return result;
  }

  function doPlannedActions() {
    for (const step of plan) {
      if (step.kind === 'build') {
        const r = doAction(`build ${step.building || 'well'} @${step.x},${step.z}`, { type: 'build', building: step.building || 'well', x: step.x, z: step.z, rot: step.rot || 0 });
        if (r?.ok) {
          const bid = r.buildingId ?? r.id ?? sim.buildings.filter(b => b.type === 'well').at(-1)?.id;
          if (bid != null) { const w = sim.buildings.find(b => b.id === bid); if (w) wellsTracked.set(bid, { ...wellsTracked.get(bid), buildStep: step, upgradeStep: step.upgrade ? true : false }); }
        }
      }
    }
    // 升级不能与建井同刻执行：由主循环在施工完成后自动发出合法 upgradeWell。
    if (plan.some(s => s.upgrade)) upgradeState.scheduled = true;
  }

  function wellSnapshot(w) {
    return { id: w.id, type: w.type, variant: w.variant ?? null, radius: p.irrigationRadiusFor(w), progress: +(w.progress || 0).toFixed(3), upgradeProgress: w.upgradeProgress == null ? null : +w.upgradeProgress.toFixed(3), active: w.active !== false, removed: !!w.removed, x: w.x, z: w.z, occupiedCells: p.buildingDefs[w.type].w * p.buildingDefs[w.type].d, coveredBedsAlone: p.irrigationCoveredFields(w).reduce((n, b) => n + p.farmBeds(b), 0) };
  }

  doPlannedActions();
  const season = () => ({ year: sim.year, season: SEASONS[sim.seasonIndex], labor: Object.fromEntries(BUCKETS.map(k => [k, 0])), personSeconds: 0 });
  let cur = season();
  const periods = [];
  const flush = () => { if (cur.personSeconds > 0) periods.push(cur); cur = season(); };
  const planted = new Set(), irrigated = new Set();
  let lastRegularSample = -Infinity;
  const irrigationSamples = [];
  let seasonKey = `${sim.year}-${SEASONS[sim.seasonIndex]}`;
  let lastCovKey = null;

  function recordCoverage(tag) {
    const c = coverage(p, sim);
    const wells = sim.buildings.filter(b => b.type === 'well' && !b.removed).map(wellSnapshot);
    const entry = { tag, time: +sim.gameTime.toFixed(2), year: sim.year, season: SEASONS[sim.seasonIndex], gameTime: +sim.gameTime.toFixed(2), ...c, wells };
    coverageLog.push(entry);
    return entry;
  }

  function sampleCounts() {
    for (const b of sim.buildings) {
      if (b.type === 'well' && !b.removed && b.progress >= 1 && !wellCompletionLog.some(x => x.id === b.id)) {
        wellCompletionLog.push({ id: b.id, time: +sim.gameTime.toFixed(2), year: sim.year, season: SEASONS[sim.seasonIndex], radiusAtCompletion: p.irrigationRadiusFor(b), variant: b.variant ?? null });
      }
      if (!b.sown) continue;
      for (let bed = 0; bed < b.sown.length; bed++) {
        const c = b.sown[bed];
        if (!c) continue;
        const key = (c.batchId ?? `${b.id}:${bed}:${c.id}`) + ':' + (c.id || '');
        planted.add(key);
        if (c.irrigated) irrigated.add(key);
      }
    }
  }

  function recordSeasonStart() {
    const key = `${sim.year}-${SEASONS[sim.seasonIndex]}`;
    if (seasonSnapshots[key]) return;
    const snap = recordCoverage(`start:${key}`);
    seasonSnapshots[key] = snap;
    if (SEASONS[sim.seasonIndex] === 'autumn') {
      // 上一季（夏季）结束时已标记灌溉的作物畦数（去重批次）。
      const batchKeys = new Set(), irrKeys = new Set();
      let sownBeds = 0;
      for (const b of sim.buildings) {
        if (!b.sown) continue;
        for (const c of b.sown) {
          if (!c || !c.id) continue;
          const k = (c.batchId ?? `${b.id}:${c.id}`) + ':' + c.id;
          batchKeys.add(k); sownBeds++;
          if (c.irrigated) irrKeys.add(k);
        }
      }
      snap.summerEnd = { sownBeds, uniqueCrops: batchKeys.size, irrigatedCrops: irrKeys.size };
    }
  }

  for (let step = 0; step < Math.round(HORIZON / DT); step++) {
    if (sim.year !== cur.year || SEASONS[sim.seasonIndex] !== cur.season) flush();
    recordSeasonStart();
    for (const v of sim.villagers) {
      if (!sim.readyWorker(v)) continue;
      cur.labor[bucketOf(sim, v)] += DT;
      cur.personSeconds += DT;
    }
    sim.stepWorld(DT);
    // 合法升级：等普通水井建成后，以真实玩家入口发出 upgradeWell。
    if (upgradeState.scheduled && !upgradeState.started) {
      const w = sim.buildings.find(b => b.type === 'well' && wellsTracked.get(b.id)?.upgradeStep && !b.removed);
      if (w && w.progress >= 1 && w.upgradeProgress == null && w.active !== false && !w.variant) {
        const r = doAction(`upgrade well #${w.id} @${w.x},${w.z}`, { type: 'upgradeWell', buildingId: w.id });
        if (r?.ok) { upgradeState.started = true; upgradeState.startedAt = +sim.gameTime.toFixed(2); upgradeState.upgradeWellId = w.id; }
      }
    }
    // 升级施工中采样：验证施工期间半径仍为 3。
    if (upgradeState.started && !upgradeState.completed) {
      const w = sim.buildings.find(b => b.id === upgradeState.upgradeWellId);
      if (w && w.upgradeProgress != null) {
        if (upgradeState.duringSamples.length === 0 || sim.gameTime - upgradeState.duringSamples.at(-1).time >= 5 - 1e-9) {
          const c = coverage(p, sim);
          upgradeState.duringSamples.push({ time: +sim.gameTime.toFixed(2), season: SEASONS[sim.seasonIndex], upgradeProgress: +w.upgradeProgress.toFixed(3), radius: p.irrigationRadiusFor(w), coveredFields: c.coveredFields, coveredBeds: c.coveredBeds, variant: w.variant ?? null });
        }
      } else if (w && w.variant === p.wellUpgrade.variant) {
        upgradeState.completed = true;
        upgradeState.completedAt = +sim.gameTime.toFixed(2);
        upgradeState.completedSeason = SEASONS[sim.seasonIndex];
        upgradeState.completionRadius = p.irrigationRadiusFor(w);
        recordCoverage('upgrade-complete');
      }
    }
    if (sim.year !== cur.year || SEASONS[sim.seasonIndex] !== cur.season) flush();
    sampleCounts();
    if (SEASONS[sim.seasonIndex] === 'summer' && sim.gameTime - lastRegularSample >= 15 - 1e-9) {
      const c = coverage(p, sim);
      irrigationSamples.push({ t: +sim.gameTime.toFixed(1), planted: planted.size, irrigated: irrigated.size, coveredFields: c.coveredFields, coveredBeds: c.coveredBeds });
      lastRegularSample = sim.gameTime;
    }
  }
  recordSeasonStart();
  flush();
  const endCoverage = recordCoverage('end');
  const endWells = sim.buildings.filter(b => b.type === 'well' && !b.removed).map(wellSnapshot);

  const harvestBySeason = {};
  for (const h of harvests) {
    const k = `${h.year}-${SEASONS[h.season]}`;
    const o = harvestBySeason[k] || (harvestBySeason[k] = { count: 0, amount: 0, irrigatedCount: 0, irrigatedAmount: 0, regularCount: 0, regularAmount: 0, byCrop: {} });
    o.count++; o.amount += h.amount;
    if (h.irrigated) { o.irrigatedCount++; o.irrigatedAmount += h.amount; } else { o.regularCount++; o.regularAmount += h.amount; }
    const c = o.byCrop[h.cropId] || (o.byCrop[h.cropId] = { count: 0, amount: 0, irrigatedCount: 0, irrigatedAmount: 0 });
    c.count++; c.amount += h.amount;
    if (h.irrigated) { c.irrigatedCount++; c.irrigatedAmount += h.amount; }
  }
  const roundObj = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v]));
  const periodSummary = periods.map(pd => ({ year: pd.year, season: pd.season, personSeconds: +pd.personSeconds.toFixed(2), labor: roundObj(Object.fromEntries(Object.entries(pd.labor).filter(([, v]) => v > 0.005))) }));
  const summerPeriods = periodSummary.filter(x => x.season === 'summer');
  const springPeriods = periodSummary.filter(x => x.season === 'spring');
  const sumPeriods = (arr) => arr.reduce((acc, x) => { acc.personSeconds += x.personSeconds; for (const [k, v] of Object.entries(x.labor)) acc.labor[k] = (acc.labor[k] || 0) + v; return acc; }, { personSeconds: 0, labor: {} });
  const summer = sumPeriods(summerPeriods); summer.personSeconds = +summer.personSeconds.toFixed(2); summer.labor = roundObj(summer.labor);
  const spring = sumPeriods(springPeriods); spring.personSeconds = +spring.personSeconds.toFixed(2); spring.labor = roundObj(spring.labor);

  const totalSpent = actionLog.reduce((a, x) => ({ wood: +(a.wood + x.spent.wood).toFixed(2), stone: +(a.stone + x.spent.stone).toFixed(2) }), { wood: 0, stone: 0 });
  const nominalCost = plan.reduce((a, step) => {
    if (step.kind === 'build') return { wood: a.wood + (p.buildingDefs.well.cost.wood || 0), stone: a.stone + (p.buildingDefs.well.cost.stone || 0) };
    return a;
  }, { wood: 0, stone: 0 });
  if (plan.some(s => s.upgrade)) nominalCost.stone += p.wellUpgrade.stone;
  const woodCostInMaterials = plan.filter(s => s.kind === 'build').length * (p.buildingDefs.well.cost.wood || 0);
  const end = {
    year: sim.year, season: SEASONS[sim.seasonIndex], seasonTime: +sim.seasonTime.toFixed(1), gameTime: +sim.gameTime.toFixed(1),
    population: sim.villagers.length, plots: sim.buildings.filter(b => b.type === 'plot').length,
    wellsCompleted: wellCompletionLog.length, wells: sim.buildings.filter(b => b.type === 'well' && !b.removed).length,
    wood: +sim.resources.wood.toFixed(1), stone: +sim.resources.stone.toFixed(1), tools: +sim.resources.tools.toFixed(2), toolWear: +(sim.resources.toolWear || 0).toFixed(2),
    food: +sim.resources.food.toFixed(1), grain: +(sim.resources.foodTypes?.grain || 0).toFixed(1), flour: +(sim.resources.foodTypes?.flour || 0).toFixed(1),
    health: +(sim.resources.health || 0).toFixed(1), happiness: +(sim.resources.happiness || 0).toFixed(1),
    plantedUnique: planted.size, irrigatedPlantedUnique: irrigated.size,
    wearTotal: +wearTotal.toFixed(2), wearBy: roundObj(wearBy),
  };
  const autumn = harvestBySeason['13-autumn'] || null;
  return {
    id, plan,
    start, actions, actionLog, totalSpent, nominalCost, immediateStoneSpent: totalSpent.stone, woodCostDeliveredAsMaterials: woodCostInMaterials,
    upgrade: upgradeState.started ? { startedAt: upgradeState.startedAt, completedAt: upgradeState.completedAt, completedSeason: upgradeState.completedSeason || null, completionRadius: upgradeState.completionRadius ?? null, duringSamples: upgradeState.duringSamples } : null,
    wellCompletionLog, wells: endWells, land: { wellOccupiedCells: endWells.reduce((n, w) => n + w.occupiedCells, 0), upgradedCells: endWells.filter(w => w.variant === 'cistern').length, upgradeAddedCells: 0 },
    coverage: { before: start.coverage, afterActions: coverageLog[0] || null, startSummer: seasonSnapshots['13-summer'] || null, startAutumn: seasonSnapshots['13-autumn'] || null, end: endCoverage },
    seasonSnapshots, coverageLog, summer, spring, periods: periodSummary,
    harvestBySeason, autumn, summerIrrigationSamples: irrigationSamples, harvestEvents: harvests.map(h => ({ ...h, amount: +h.amount.toFixed(2) })), end,
  };
}

const arms = [
  { id: 'no_well', plan: [] },
  { id: 'single_well', plan: [{ kind: 'build', building: 'well', x: BEST_SITE[0], z: BEST_SITE[1], rot: BEST_SITE[2] }] },
  { id: 'upgraded_cistern', plan: [{ kind: 'build', building: 'well', x: BEST_SITE[0], z: BEST_SITE[1], rot: BEST_SITE[2], upgrade: true }] },
  { id: 'two_wells', plan: [
    { kind: 'build', building: 'well', x: BEST_SITE[0], z: BEST_SITE[1], rot: BEST_SITE[2] },
    { kind: 'build', building: 'well', x: SECOND_SITE[0], z: SECOND_SITE[1], rot: SECOND_SITE[2] },
  ] },
];
const results = arms.map(runArm);
const byId = Object.fromEntries(results.map(r => [r.id, r]));
const baselineAutumn = byId.no_well?.autumn?.amount || 0;
const baselineEndGrain = byId.no_well?.end?.grain || 0;
for (const r of results) {
  r.autumnDeltaVsNoWell = +((r.autumn?.amount || 0) - baselineAutumn).toFixed(2);
  r.endGrainDeltaVsNoWell = +(r.end.grain - baselineEndGrain).toFixed(2);
  r.summary = {
    id: r.id,
    spent: r.totalSpent,
    nominalCost: r.nominalCost,
    landOccupiedCells: r.land.wellOccupiedCells,
    coveredFieldsAtStartSummer: r.coverage.startSummer?.coveredFields ?? null,
    coveredBedsAtStartSummer: r.coverage.startSummer?.coveredBeds ?? null,
    irrigatedCropsAtSummerEnd: r.coverage.startAutumn?.summerEnd?.irrigatedCrops ?? null,
    autumnHarvestTotal: r.autumn?.amount ?? 0,
    autumnIrrigatedCount: r.autumn?.irrigatedCount ?? 0,
    autumnIrrigatedAmount: r.autumn?.irrigatedAmount ?? 0,
    autumnDeltaVsNoWell: r.autumnDeltaVsNoWell,
    summerIrrigationLaborSec: r.summer.labor.irrigate ?? 0,
    summerTotalLaborSec: r.summer.personSeconds,
    springConstructionLaborSec: r.spring.labor.construction ?? 0,
    upgradeCompletedAt: r.upgrade?.completedAt ?? null,
    upgradeCompletionRadius: r.upgrade?.completionRadius ?? null,
    endGrain: r.end.grain,
    endGrainDeltaVsNoWell: r.endGrainDeltaVsNoWell,
    toolWearTotal: r.end.wearTotal,
  };
}
fs.writeFileSync(OUT_PATH, JSON.stringify({ generatedAt: new Date().toISOString(), save: path.relative(ROOT, SAVE_PATH), horizonSeconds: HORIZON, dt: DT, bestSite: BEST_SITE, secondSite: SECOND_SITE, results }, null, 2) + '\n');
for (const r of results) {
  console.log('\n==', r.id, '==');
  console.log('actions', JSON.stringify(r.actions));
  console.log('cost', JSON.stringify(r.nominalCost), 'immediateStone', r.immediateStoneSpent, 'materialsWood', r.woodCostDeliveredAsMaterials, 'land cells', r.land.wellOccupiedCells);
  console.log('start', `pop=${r.start.population} plots=${r.start.plots} wood=${r.start.wood} stone=${r.start.stone} tools=${r.start.tools}`);
  console.log('upgrade', JSON.stringify(r.upgrade && { startedAt: r.upgrade.startedAt, completedAt: r.upgrade.completedAt, completedSeason: r.upgrade.completedSeason, completionRadius: r.upgrade.completionRadius, duringSamples: r.upgrade.duringSamples.slice(0, 2) }));
  console.log('wellCompletionLog', JSON.stringify(r.wellCompletionLog));
  console.log('coverage startSummer', r.coverage.startSummer && { fields: r.coverage.startSummer.coveredFields, beds: r.coverage.startSummer.coveredBeds, totalFields: r.coverage.startSummer.totalFields, totalBeds: r.coverage.startSummer.totalBeds });
  console.log('summerEnd', JSON.stringify(r.coverage.startAutumn?.summerEnd));
  console.log('summer labor', JSON.stringify(r.summer));
  console.log('spring labor', JSON.stringify(r.spring));
  console.log('autumn', JSON.stringify(r.autumn && { count: r.autumn.count, amount: r.autumn.amount, irrigatedCount: r.autumn.irrigatedCount, irrigatedAmount: r.autumn.irrigatedAmount, regularCount: r.autumn.regularCount, regularAmount: r.autumn.regularAmount }));
  console.log('delta', r.autumnDeltaVsNoWell, 'endGrain', r.end.grain, 'deltaGrain', r.endGrainDeltaVsNoWell, 'toolWear', r.end.wearTotal);
  console.log('end', JSON.stringify({ year: r.end.year, season: r.end.season, wood: r.end.wood, stone: r.end.stone, grain: r.end.grain, food: r.end.food, health: r.end.health, happiness: r.end.happiness }));
  console.log('summary', JSON.stringify(r.summary));
}
console.log('written', OUT_PATH);
