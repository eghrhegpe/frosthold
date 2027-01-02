// Research-only trial: mature-tree wood yield arms A-D on seed 7.
// Run: node experiments/tree-yield-trial.mjs [--seed=7] [--out=/tmp/tree-yield-trial.json]
// Keeps growth (oak 6 / pine 4 seasons), forestry reserve/tokens, forage quota and all other rules intact.
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';
import { treeYieldPatch, YIELD_ARMS } from './tree-yield-patches.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const a = args.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def; };
const SEED = Number(arg('seed', 7));
const OUT = arg('out', '/tmp/tree-yield-trial.json');
const R = (v, d = 3) => Number.isFinite(Number(v)) ? Number(Number(v).toFixed(d)) : v;
const CAMP = [2, 3], CAMP_RADIUS = 4.5;
let curSim = null;

function boot(arm) {
  const h = bootGame(SEED, {
    tutorial: false,
    sourcePatch: (src) => treeYieldPatch(src, arm),
    experimentPatch: `globalThis.__treeYieldLog=[];globalThis.__experimentProbe={get cuts(){return globalThis.__treeYieldLog},reset(){globalThis.__treeYieldLog.length=0}};`,
  });
  curSim = h.sim; return h;
}
const building = (o, id) => o.buildings.find(b => b.id === id);
function campStats(api, id) {
  const o = api.observe(), b = building(o, id), f = b?.forage || {};
  return { t: R(o.time, 2), year: o.year, season: o.season, seasonTime: R(o.seasonTime, 2), wood: R(o.resources.wood), food: R(o.resources.food),
    forestCells: f.forestCells, matureTrees: f.matureTrees, seasonCapacity: R(f.seasonCapacity), seasonUsed: R(f.seasonUsed), seasonRemaining: R(f.seasonRemaining) };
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
function liveRangeCellKeys(sim, center = CAMP) {
  const keys = new Set();
  for (let i = 0; i < sim.treeRecords.length; i++) {
    const p = sim.treeRecords[i]; if (!p || p.cell === undefined || sim.removedTrees.has(i)) continue;
    if (Math.hypot(p.x - center[0], p.z - center[1]) <= CAMP_RADIUS - 0.05) keys.add(p.cell);
  }
  return keys;
}
function treeInCamp(sim, id, center = CAMP) { const p = sim.treeRecords[id]; return !!p && Math.hypot(p.x - center[0], p.z - center[1]) <= CAMP_RADIUS - 0.05; }
function ledger() {
  const st = curSim?.resources?.forestForage; if (!st || !st.used) return null;
  const ids = Object.keys(st.used).map(Number).filter(Number.isFinite);
  return { key: st.key, usedTreeIds: ids.length, usedSum: R(ids.reduce((s, i) => s + (st.used[i] || 0), 0)), huts: { ...(st.huts || {}) } };
}

const report = { seed: SEED, camp: CAMP, campRadius: CAMP_RADIUS, source: {}, arms: {} };
try { const { execFileSync } = await import('node:child_process'); report.source.head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim(); } catch {}

for (const arm of Object.keys(YIELD_ARMS)) {
  const armOut = { label: arm, cfg: YIELD_ARMS[arm] };
  try {
    const h = boot(arm); const { api, sim } = h; const probe = sim.experimentProbe;
    // 1) Free starting gather camp; keep it paused so the forest is only harvested by the lumber hut.
    const rc = api.execute({ type: 'build', building: 'gather', x: CAMP[0], z: CAMP[1], rot: 0 });
    if (!rc.ok) throw new Error('camp build ' + JSON.stringify(rc));
    const campId = rc.result.buildingId;
    advanceUntil(api, o => building(o, campId)?.complete === true, { maxSeconds: 30, step: 0.25, label: 'camp complete' });
    api.execute({ type: 'setActive', buildingId: campId, active: false });
    const initial = campStats(api, campId);
    // 2) Obtain 4 wood legally by felling two cells outside the camp's 4.5 forest-food range.
    const inKeys = liveRangeCellKeys(sim);
    const quotes = api.clearingSites('fell', 400).filter(s => s.wood >= 2 && !inKeys.has(s.z * 22 + s.x))
      .map(s => { const t = sim.grid[s.z * 22 + s.x]; return { ...s, d: Math.hypot(t.wx - CAMP[0], t.wz - CAMP[1]) }; }).sort((a, b) => a.d - b.d);
    const far = [quotes[0], quotes[1]];
    if (!far[0] || !far[1]) throw new Error('not enough outside fell cells');
    const farOut = [];
    for (const c of far) {
      const rr = api.execute({ type: 'clearCells', tool: 'fell', cells: [{ x: c.x, z: c.z }] });
      if (!rr.ok) throw new Error('far fell ' + JSON.stringify(rr));
      const done = waitCleared(api, c, 320);
      farOut.push({ x: c.x, z: c.z, woodQuote: c.wood, clearedAt: R(done.observation.time, 2) });
    }
    const gotWood = advanceUntil(api, o => o.resources.wood >= 4, { maxSeconds: 120, step: 1, label: 'wood>=4' });
    if (gotWood.timedOut) throw new Error('timeout waiting 4 wood, have ' + gotWood.observation.resources.wood);
    // 3) Build the lumber hut at the in-camp site with the largest footprint overlap; wait until complete.
    const sites = api.sites('lumber', 80).map(s => {
      const fp = sim.footprintCells('lumber', s[0], s[1], s[2] || 0).filter(Boolean);
      return { x: s[0], z: s[1], rot: s[2] || 0, d: R(Math.hypot(s[0] - CAMP[0], s[1] - CAMP[1])), footprint: fp.length, inRangeCells: fp.filter(t => inKeys.has(t.z * 22 + t.x)).length };
    }).filter(s => s.d <= CAMP_RADIUS && s.inRangeCells > 0).sort((a, b) => b.inRangeCells - a.inRangeCells || a.d - b.d);
    const site = sites[0]; if (!site) throw new Error('no in-range lumber site');
    const rb = api.execute({ type: 'build', building: 'lumber', x: site.x, z: site.z, rot: site.rot });
    if (!rb.ok) throw new Error('lumber build ' + JSON.stringify(rb));
    const lumberId = rb.result.buildingId;
    const built = advanceUntil(api, o => building(o, lumberId)?.complete === true, { maxSeconds: 420, step: 0.5, label: 'lumber complete' });
    if (built.timedOut) throw new Error('lumber construction timeout');
    const prePauseCuts = probe.cuts.slice();
    // Pause immediately and configure pure cutting (no planting) so production is measured from a clean baseline.
    api.execute({ type: 'setActive', buildingId: lumberId, active: false });
    probe.reset();
    api.execute({ type: 'setStaff', buildingId: lumberId, limit: 2 });
    api.execute({ type: 'setForestOption', buildingId: lumberId, key: 'cut', enabled: true });
    api.execute({ type: 'setForestOption', buildingId: lumberId, key: 'plant', enabled: false });
    const baseline = campStats(api, campId);
    const baselineTrees = { live: sim.treeRecords.filter((p, i) => p && !sim.removedTrees.has(i)).length, stumps: sim.stumps.size, saplings: sim.saplingIds.size };
    armOut.setup = { farFell: farOut, site, footprint: site.footprint, inRangeCells: site.inRangeCells, prePauseCuts: prePauseCuts.length,
      constructionClearedWood: R(baseline.wood - (gotWood.observation.resources.wood - 4)), baseline, baselineTrees, initial };

    // 4) Cut-only phase: reach +9 and +18 wood delivered.
    const startWood = baseline.wood, t0 = api.observe().time;
    const tA = api.execute({ type: 'setActive', buildingId: lumberId, active: true }); if (!tA.ok) throw new Error('activate ' + JSON.stringify(tA));
    const marks = {};
    for (const goal of [9, 18]) {
      const res = advanceUntil(api, o => o.resources.wood >= startWood + goal - 1e-6, { maxSeconds: 900, step: 0.25, label: `wood+${goal}` });
      const cuts = probe.cuts.slice();
      const o = res.observation;
      marks['plus' + goal] = { reached: !res.timedOut, t: R(o.time, 2), elapsedFromActivate: R(o.time - t0, 2), waitSeconds: R(res.seconds, 2),
        wood: R(o.resources.wood), stockDelta: R(o.resources.wood - startWood), cutsDone: cuts.length,
        woodFromCuts: R(cuts.reduce((s, c) => s + c.wood, 0)), campsStats: campStats(api, campId) };
      if (res.timedOut) break;
    }
    api.execute({ type: 'setActive', buildingId: lumberId, active: false });
    const cutEvents = probe.cuts.slice();
    const postCut = campStats(api, campId);
    const cutSummary = {
      totalCuts: cutEvents.length,
      bySpecies: cutEvents.reduce((m, c) => { const k = c.species || 'unknown'; m[k] = (m[k] || 0) + 1; return m; }, {}),
      inCampRangeCuts: cutEvents.filter(c => treeInCamp(sim, c.id)).length,
      outCampRangeCuts: cutEvents.filter(c => !treeInCamp(sim, c.id)).length,
      woodLoggedSum: R(cutEvents.reduce((s, c) => s + c.wood, 0)),
      firstCutAt: cutEvents[0] ? R(cutEvents[0].t - t0, 2) : null,
      lastCutAt: cutEvents.at(-1) ? R(cutEvents.at(-1).t - t0, 2) : null,
      stumpCountAfterCut: sim.stumps.size, saplingsAfterCut: sim.saplingIds.size,
    };
    armOut.cutPhase = { startWood: R(startWood), marks, postCut, summary: cutSummary, campForageLoss: R(postCut.seasonCapacity - baseline.seasonCapacity) };

    // 5) Replant phase: cut off, plant on; measure time until all stumps replanted, then until mature/capacity returns to baseline.
    if (cutEvents.length) {
      const rp = api.execute({ type: 'setForestOption', buildingId: lumberId, key: 'cut', enabled: false });
      const pp = api.execute({ type: 'setForestOption', buildingId: lumberId, key: 'plant', enabled: true });
      api.execute({ type: 'setStaff', buildingId: lumberId, limit: 2 });
      const tPlantStart = api.observe().time;
      api.execute({ type: 'setActive', buildingId: lumberId, active: true });
      const plantedDone = advanceUntil(api, () => sim.stumps.size === 0, { maxSeconds: 900, step: 0.5, label: 'stumps replanted' });
      const atReplant = campStats(api, campId);
      const tReplant = R(plantedDone.observation.time - tPlantStart, 2);
      // Leave plant enabled and let forestry staff finish filling; capacity recovery requires saplings to mature.
      const recovered = advanceUntil(api, o => { const b = building(o, campId)?.forage || {}; return b.matureTrees >= baseline.matureTrees && b.seasonCapacity >= baseline.seasonCapacity - 1e-7; }, { maxSeconds: 1800, step: 1, label: 'forage capacity recovered' });
      api.execute({ type: 'setActive', buildingId: lumberId, active: false });
      const end = campStats(api, campId);
      armOut.replantRecovery = { replantStumpsDone: !plantedDone.timedOut, replantSeconds: tReplant, atReplant,
        recovered: !recovered.timedOut, totalSecondsFromPlantStart: R(recovered.observation.time - tPlantStart, 2), waitSeconds: R(recovered.seconds, 2),
        end, target: { matureTrees: baseline.matureTrees, seasonCapacity: baseline.seasonCapacity },
        treeEnd: { live: sim.treeRecords.filter((p, i) => p && !sim.removedTrees.has(i)).length, stumps: sim.stumps.size, saplings: sim.saplingIds.size } };
    }
  } catch (e) {
    armOut.error = String(e && e.stack || e).split('\n').slice(0, 3).join(' | ');
  }
  report.arms[arm] = armOut;
  console.log(arm, armOut.error || JSON.stringify({ baseline: armOut.setup?.baseline, cut: armOut.cutPhase?.summary, marks: armOut.cutPhase?.marks && Object.fromEntries(Object.entries(armOut.cutPhase.marks).map(([k, v]) => [k, { reached: v.reached, elapsed: v.elapsedFromActivate, cuts: v.cutsDone, wood: v.stockDelta }])), recovery: armOut.replantRecovery && { replant: armOut.replantRecovery.replantSeconds, recovered: armOut.replantRecovery.recovered, total: armOut.replantRecovery.totalSecondsFromPlantStart, end: { mature: armOut.replantRecovery.end.matureTrees, cap: armOut.replantRecovery.end.seasonCapacity } } }));
}
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log('WROTE', OUT);
