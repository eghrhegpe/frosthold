// 灌溉原型：合法中后期存档四季劳动与产量对照。
// 输入夹具是既有合法经营存档（seed77 32人/32畦/第13年春），只通过公开 GameAPI
// 切换固定农职与合法建水井；不注入资源、不改初始库存。结果写入 JSON，供参数决策。
import fs from 'node:fs';
import path from 'node:path';
import { bootGame } from './game-api.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SAVE_PATH = path.join(ROOT, 'experiments/fixtures/warehouse-fixture-seed77-12y.json');
const OUT_PATH = path.join(ROOT, 'experiments/fixtures/irrigation-seasonal-2027-01-02.json');
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const DT = 0.05;
const HORIZON = 360; // one full year: spring y13 -> spring y14
const WELL_SITES = [[-2, 7, 0], [-2, -3, 0]];
const BUCKETS = ['sow', 'irrigate', 'harvest', 'mill', 'haul', 'construction', 'production', 'otherWork', 'idle', 'other'];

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

function runArm({ id, wells, farmReserve }) {
  const raw = fs.readFileSync(SAVE_PATH, 'utf8');
  const harvests = [];
  const { sim, api } = bootGame(77, {
    nativeRaw: raw,
    experimentPatch: `globalThis.__irrigationExperiment = { id: ${JSON.stringify(id)} };`,
    sourcePatch: (s, sb) => instrumentSource(s, sb, harvests),
  });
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
    year: sim.year, season: sim.seasonIndex, seasonTime: sim.seasonTime, gameTime: sim.gameTime,
    population: sim.villagers.length, workers: sim.villagers.filter(v => sim.readyWorker(v)).length,
    plots: sim.buildings.filter(b => b.type === 'plot').length,
    wood: sim.resources.wood, stone: sim.resources.stone, tools: sim.resources.tools, toolWear: sim.resources.toolWear,
    food: sim.resources.food, grain: sim.resources.foodTypes?.grain || 0, health: sim.resources.health, happiness: sim.resources.happiness,
  };
  const actions = [];
  if (farmReserve) actions.push({ label: 'farmReserve on', result: api.execute({ type: 'setWorkOption', key: 'farmReserve', enabled: true }) });
  if (wells) for (const [x, z, rot] of WELL_SITES) {
    actions.push({ label: `build well @${x},${z}`, result: api.execute({ type: 'build', building: 'well', x, z, rot }) });
  }
  const season = () => ({ year: sim.year, season: SEASONS[sim.seasonIndex], labor: Object.fromEntries(BUCKETS.map(k => [k, 0])), personSeconds: 0 });
  let cur = season();
  const periods = [];
  const flush = () => { if (cur.personSeconds > 0) periods.push(cur); cur = season(); };
  const planted = new Set(), irrigated = new Set(), wellsCompleted = new Set();
  let harvestBefore = 0;
  const summerSamples = [];
  let lastSample = -Infinity;

  function sampleCounts() {
    for (const b of sim.buildings) {
      if (b.type === 'well' && !b.removed && b.progress >= 1 && b.active !== false && !wellsCompleted.has(b.id)) wellsCompleted.add(b.id);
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

  for (let step = 0; step < Math.round(HORIZON / DT); step++) {
    const yBefore = sim.year, sBefore = sim.seasonIndex;
    if (sim.year !== cur.year || SEASONS[sim.seasonIndex] !== cur.season) flush();
    for (const v of sim.villagers) {
      if (!sim.readyWorker(v)) continue;
      cur.labor[bucketOf(sim, v)] += DT;
      cur.personSeconds += DT;
    }
    sim.stepWorld(DT);
    if (sim.year !== cur.year || SEASONS[sim.seasonIndex] !== cur.season) { flush(); }
    sampleCounts();
    if (SEASONS[sim.seasonIndex] === 'summer' && sim.gameTime - lastSample >= 15 - 1e-9) {
      summerSamples.push({ t: +sim.gameTime.toFixed(1), planted: planted.size, irrigated: irrigated.size, wells: wellsCompleted.size, food: +sim.resources.food.toFixed(1) });
      lastSample = sim.gameTime;
    }
  }
  flush();
  // final partial season already flushed above on next loop? flush captures it.

  const harvested = harvests.filter(h => h.year === 13 || h.year === 12); // horizon starting y13
  const harvestBySeason = {};
  for (const h of harvests) {
    const k = `${h.year}-${SEASONS[h.season]}`;
    const o = harvestBySeason[k] || (harvestBySeason[k] = { count: 0, amount: 0, irrigatedCount: 0, irrigatedAmount: 0, byCrop: {} });
    o.count++; o.amount += h.amount;
    if (h.irrigated) { o.irrigatedCount++; o.irrigatedAmount += h.amount; }
    const c = o.byCrop[h.cropId] || (o.byCrop[h.cropId] = { count: 0, amount: 0, irrigatedCount: 0, irrigatedAmount: 0 });
    c.count++; c.amount += h.amount;
    if (h.irrigated) { c.irrigatedCount++; c.irrigatedAmount += h.amount; }
  }
  const end = {
    year: sim.year, season: SEASONS[sim.seasonIndex], seasonTime: +sim.seasonTime.toFixed(1), gameTime: +sim.gameTime.toFixed(1),
    population: sim.villagers.length, plots: sim.buildings.filter(b => b.type === 'plot').length,
    wellsCompleted: wellsCompleted.size, wellsBuilt: sim.buildings.filter(b => b.type === 'well').length,
    wood: +sim.resources.wood.toFixed(1), stone: +sim.resources.stone.toFixed(1), tools: +sim.resources.tools.toFixed(2), toolWear: +(sim.resources.toolWear || 0).toFixed(2),
    food: +sim.resources.food.toFixed(1), grain: +(sim.resources.foodTypes?.grain || 0).toFixed(1), flour: +(sim.resources.foodTypes?.flour || 0).toFixed(1),
    health: +(sim.resources.health || 0).toFixed(1), happiness: +(sim.resources.happiness || 0).toFixed(1),
    plantedUnique: planted.size, irrigatedPlantedUnique: irrigated.size,
    wearTotal: +wearTotal.toFixed(2), wearBy: Object.fromEntries(Object.entries(wearBy).map(([k, v]) => [k, +v.toFixed(2)])),
  };
  return {
    id, wells, farmReserve, start, actions: actions.map(a => ({ label: a.label, ok: a.result?.ok, reason: a.result?.reason || a.result?.error })), end,
    periods, harvestBySeason, summerSamples, harvestEvents: harvests.map(h => ({ ...h, amount: +h.amount.toFixed(2) })),
  };
}

const arms = [
  { id: 'baseline_no_wells_farm_off', wells: false, farmReserve: false },
  { id: 'wells_farm_off', wells: true, farmReserve: false },
  { id: 'baseline_no_wells_farm_on', wells: false, farmReserve: true },
  { id: 'wells_farm_on', wells: true, farmReserve: true },
];
const results = arms.map(runArm);
fs.writeFileSync(OUT_PATH, JSON.stringify({ generatedAt: new Date().toISOString(), save: path.relative(ROOT, SAVE_PATH), horizonSeconds: HORIZON, dt: DT, wellSites: WELL_SITES, results }, null, 2) + '\n');
for (const r of results) {
  console.log('\n==', r.id, '==');
  console.log('actions', JSON.stringify(r.actions));
  console.log('start pop/plots', r.start.population, r.start.plots, 'wood/stone', r.start.wood, r.start.stone, 'tools', r.start.tools);
  console.log('end', JSON.stringify(r.end));
  for (const p of r.periods) console.log(` ${p.year}-${p.season}`, Object.fromEntries(Object.entries(p.labor).filter(([,v])=>v>0.05).map(([k,v])=>[k, +v.toFixed(1)])));
  console.log('harvest', JSON.stringify(r.harvestBySeason));
}
console.log('written', OUT_PATH);
