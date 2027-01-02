// Research-only trial: expand gather/forestry management radii on seed 7.
// Run: node experiments/radius-trial.mjs [--seed=7] [--out=/tmp/radius-trial.json]
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';
import { radiusPatch, RADIUS_ARMS } from './radius-patches.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const a = args.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def; };
const SEED = Number(arg('seed', 7));
const OUT = arg('out', '/tmp/radius-trial.json');
const R = (v, d = 3) => Number.isFinite(Number(v)) ? Number(Number(v).toFixed(d)) : v;
const CAMP = [2, 3];
const LUMBER_SITE = { x: 1, z: 6, rot: 0 };
let curSim = null;

function boot(arm) {
  const h = bootGame(SEED, { tutorial: false, sourcePatch: (src) => radiusPatch(src, arm) });
  curSim = h.sim; return h;
}
const building = (o, id) => o.buildings.find(b => b.id === id);
function stats(api, id) {
  const o = api.observe(), b = building(o, id), f = b?.forage || {};
  return { t: R(o.time, 2), year: o.year, season: o.season, seasonTime: R(o.seasonTime, 2), wood: R(o.resources.wood), food: R(o.resources.food),
    forestCells: f.forestCells, matureTrees: f.matureTrees, seasonCapacity: R(f.seasonCapacity), seasonUsed: R(f.seasonUsed), seasonRemaining: R(f.seasonRemaining), crew: b?.crew, jobLimit: b?.jobLimit };
}
function advance(api, seconds, step = 1) { let left = seconds; while (left > 1e-9) { const s = Math.min(step, left); const r = api.advance(s); if (!r.ok) throw new Error('advance ' + JSON.stringify(r)); left -= s; } }
function advanceUntil(api, pred, { maxSeconds = 300, step = 0.25, label = '' } = {}) {
  let t = 0;
  while (t < maxSeconds - 1e-9) { const s = Math.min(step, maxSeconds - t); const r = api.advance(s); if (!r.ok) throw new Error('advance failed ' + JSON.stringify(r)); t += s; const o = api.observe(); if (pred(o)) return { seconds: t, observation: o }; }
  return { seconds: t, observation: api.observe(), timedOut: true };
}
function waitCleared(api, cell, maxSeconds = 320) {
  return advanceUntil(api, () => !(api.observe().clearing || []).some(c => c.x === cell.x && c.z === cell.z), { maxSeconds, step: 1, label: 'clearing' });
}
function liveRangeCellKeys(sim, center = CAMP, radius = 4.5) {
  const keys = new Set();
  for (let i = 0; i < sim.treeRecords.length; i++) {
    const p = sim.treeRecords[i]; if (!p || p.cell === undefined || sim.removedTrees.has(i)) continue;
    if (Math.hypot(p.x - center[0], p.z - center[1]) <= radius - 0.05) keys.add(p.cell);
  }
  return keys;
}
function setupToLumber(api, sim, armCfg) {
  // Free camp, pause immediately after completion.
  const rc = api.execute({ type: 'build', building: 'gather', x: CAMP[0], z: CAMP[1], rot: 0 });
  if (!rc.ok) throw new Error('camp build ' + JSON.stringify(rc));
  const campId = rc.result.buildingId;
  advanceUntil(api, o => building(o, campId)?.complete === true, { maxSeconds: 30, step: 0.25, label: 'camp complete' });
  api.execute({ type: 'setActive', buildingId: campId, active: false });
  const initial = stats(api, campId);
  // Outside felling for 4 wood: fixed far cells shared by every arm (both >16 cells from camp,
  // so they cannot affect the gather/forestry coverage under any tested radius).
  const quotes = api.clearingSites('fell', 400); const qBy = new Map(quotes.map(q => [q.x + ',' + q.z, q]));
  const far = [[12, 19], [9, 18]].map(([x, z]) => { const q = qBy.get(x + ',' + z); if (!q) throw new Error('fixed far cell unavailable ' + x + ',' + z); return { ...q, x, z }; });
  for (const c of far) {
    const rr = api.execute({ type: 'clearCells', tool: 'fell', cells: [{ x: c.x, z: c.z }] });
    if (!rr.ok) throw new Error('far fell ' + JSON.stringify(rr));
    waitCleared(api, c, 320);
  }
  const got = advanceUntil(api, o => o.resources.wood >= 4, { maxSeconds: 120, step: 1, label: 'wood>=4' });
  if (got.timedOut) throw new Error('timeout waiting 4 wood');
  // Fixed footprint site (1,6) rot 0: 4 in-camp cells / 10 trees cleared during construction.
  const rb = api.execute({ type: 'build', building: 'lumber', x: LUMBER_SITE.x, z: LUMBER_SITE.z, rot: LUMBER_SITE.rot });
  if (!rb.ok) throw new Error('lumber build ' + JSON.stringify(rb));
  const lumberId = rb.result.buildingId;
  const built = advanceUntil(api, o => building(o, lumberId)?.complete === true, { maxSeconds: 480, step: 0.5, label: 'lumber complete' });
  if (built.timedOut) throw new Error('lumber construction timeout');
  api.execute({ type: 'setActive', buildingId: lumberId, active: false });
  api.execute({ type: 'setStaff', buildingId: lumberId, limit: 2 });
  api.execute({ type: 'setForestOption', buildingId: lumberId, key: 'cut', enabled: true });
  api.execute({ type: 'setForestOption', buildingId: lumberId, key: 'plant', enabled: false });
  return { campId, lumberId, initial, farFell: far.map(c => ({ x: c.x, z: c.z, wood: c.wood })) };
}
function campForageLoss(before, after) {
  return { cells: after.forestCells - before.forestCells, matureTrees: after.matureTrees - before.matureTrees, capacity: R(after.seasonCapacity - before.seasonCapacity), capacityPct: before.seasonCapacity > 0 ? R((after.seasonCapacity - before.seasonCapacity) / before.seasonCapacity * 100, 1) : null };
}

const report = { seed: SEED, camp: CAMP, lumberSite: LUMBER_SITE, mapCells: 22 * 22, source: {}, arms: {} };
try { const { execFileSync } = await import('node:child_process'); report.source.head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim(); } catch {}

for (const arm of Object.keys(RADIUS_ARMS)) {
  const cfg = RADIUS_ARMS[arm], out = { cfg };
  try {
    // A. Coverage + placement footprint impact (camp paused; no cutting).
    {
      const { api, sim } = boot(arm); const s = setupToLumber(api, sim, cfg);
      // Lumber range stats after construction, using runtime binding.
      const rb = sim.buildings.find(b => b.id === s.lumberId);
      const lumberMatureInRange = typeof sim.forestMatureIn === 'function' ? sim.forestMatureIn(rb) : (rb ? undefined : null);
      const after = stats(api, s.campId);
      out.coverage = { gatherRadius: cfg.gather, forestryRadius: cfg.forestry, theoreticalGatherCircleArea: R(Math.PI * cfg.gather * cfg.gather, 1), theoreticalForestryCircleArea: R(Math.PI * cfg.forestry * cfg.forestry, 1),
        initial: s.initial, afterLumber: after, lumberMatureInRange, placementImpact: campForageLoss(s.initial, after), farFell: s.farFell };
    }
    // B. Same clean baseline -> cut-only two workers until +9 and +18 wood delivered.
    {
      const { api, sim } = boot(arm); const s = setupToLumber(api, sim, cfg);
      const baseline = stats(api, s.campId);
      const startWood = baseline.wood, t0 = api.observe().time;
      api.execute({ type: 'setActive', buildingId: s.lumberId, active: true });
      const marks = {};
      for (const goal of [9, 18]) {
        const res = advanceUntil(api, o => o.resources.wood >= startWood + goal - 1e-6, { maxSeconds: 1200, step: 0.25, label: `wood+${goal}` });
        const o = res.observation, st = stats(api, s.campId);
        marks['plus' + goal] = { reached: !res.timedOut, elapsedFromActivate: R(o.time - t0, 2), stockDelta: R(o.resources.wood - startWood), camp: st,
          lossFromBaseline: campForageLoss(baseline, st) };
        if (res.timedOut) break;
      }
      api.execute({ type: 'setActive', buildingId: s.lumberId, active: false });
      const postCut = stats(api, s.campId);
      const cutTrees = sim.treeRecords.filter((p, i) => p && !sim.removedTrees.has(i) && false).length; // placeholder; use removed count delta below
      const remainingMatureInLumber = typeof sim.forestMatureIn === 'function' ? sim.forestMatureIn(sim.buildings.find(b => b.id === s.lumberId)) : null;
      out.harvest = { baseline, marks, postCut, postCutLossFromBaseline: campForageLoss(baseline, postCut), remainingMatureInLumber };
    }
  } catch (e) { out.error = String(e && e.stack || e).split('\n').slice(0, 3).join(' | '); }
  report.arms[arm] = out;
  console.log(arm, out.error || JSON.stringify({ cov: out.coverage && { init: out.coverage.initial, after: out.coverage.afterLumber, impact: out.coverage.placementImpact, lumberMatureInRange: out.coverage.lumberMatureInRange }, harvest: out.harvest && { marks: Object.fromEntries(Object.entries(out.harvest.marks).map(([k, v]) => [k, { reached: v.reached, t: v.elapsedFromActivate, wood: v.stockDelta, cap: v.camp.seasonCapacity, loss: v.lossFromBaseline.capacity }])), post: { cap: out.harvest.postCut.seasonCapacity, mature: out.harvest.postCut.matureTrees, lumberMature: out.harvest.remainingMatureInLumber } } }));
}
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log('WROTE', OUT);
