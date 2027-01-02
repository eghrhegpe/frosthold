// First-year opening probe through the *production* entry (?new=1&size=36),
// using only public GameAPI actions (build/observe/advance). No source patch.
//   node experiments/f3-production-first-year.mjs [--seeds=1,2,719] [--size=36] [--out=...]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootGame } from './game-api.mjs';

const arg = (name, fallback = '') => {
  const hit = process.argv.slice(2).find(a => a === `--${name}` || a.startsWith(`--${name}=`));
  return hit == null ? fallback : hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : '1';
};
const seeds = arg('seeds', '1,2,719').split(',').map(Number).filter(Number.isFinite);
const size = Number(arg('size', '36'));
const seconds = Number(arg('seconds', '360'));
const outPath = arg('out', '');
const here = fileURLToPath(new URL('.', import.meta.url));

function nearSites(sim, api, type) {
  const out = [];
  const anchors = api.sites(type, sim.grid.length * 4);
  const seen = new Set();
  for (const [x, z, rot0] of anchors) {
    if (Math.hypot(x, z) > 8) continue;
    const groups = new Map();
    for (let rot = 0; rot < 4; rot++) {
      if (!sim.canPlace(type, x, z, rot)) continue;
      const cells = sim.footprintCells(type, x, z, rot);
      const ids = cells.map(t => t.z * sim.GRID_W + t.x).sort((a, b) => a - b);
      const key = ids.join(',');
      if (!groups.has(key)) groups.set(key, { rot, cells });
      groups.get(key).rot = rot;
    }
    for (const g of groups.values()) {
      const footprint = new Set(g.cells.map(t => t.z * sim.GRID_W + t.x));
      const k = `${type}:${[...footprint].sort((a, b) => a - b).join(',')}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const ex = api.explain({ building: type, x, z, rot: g.rot }).building || {};
      const footprintTrees = sim.treeRecords.filter(p => footprint.has(p.cell) && !sim.removedTrees.has(p.id) && !sim.stumps.has(p.id)).length;
      out.push({
        x, z, rot: g.rot, footprint, footprintTrees,
        seasonCapacity: ex.forage?.seasonCapacity ?? 0,
        workable: (ex.forestry?.matureTrees ?? 0) || (ex.forestry?.cutCandidates ?? 0),
        matureTrees: ex.forestry?.matureTrees ?? 0,
      });
    }
  }
  return out;
}

function run(seed) {
  const search = `?new=1&seed=${seed}&size=${size}&tutorial=0`;
  const { sim, api } = bootGame(seed, { search });
  const obs0 = api.observe();
  const allGS = nearSites(sim, api, 'gather');
  const woodGS = allGS.filter(s => s.footprintTrees >= 4);
  const gatherSites = (woodGS.length ? woodGS : allGS).sort((a, b) =>
    b.seasonCapacity - a.seasonCapacity || b.footprintTrees - a.footprintTrees || a.x - b.x || a.z - b.z);
  const gsite = gatherSites[0];
  let gatherId = null, lumberId = null, lumberAt = null, lumberWorkable = null, error = null;
  const curve = [];
  if (gsite) {
    const r = api.execute({ type: 'build', building: 'gather', x: gsite.x, z: gsite.z, rot: gsite.rot });
    if (r.ok) gatherId = r.result.buildingId; else error = 'gather build failed: ' + JSON.stringify(r);
  }
  let minFood = Infinity, minPop = Infinity, minWood = Infinity;
  for (let t = 0; t <= seconds; t += 5) {
    if (t > 0) { const r = api.advance(5); if (!r.ok) error = error || 'advance failed'; }
    const obs = api.observe();
    const gb = gatherId ? sim.buildings.find(b => b.id === gatherId) : null;
    if (t > 0 && !lumberId && gb && gb.progress >= 1 && obs.resources.wood >= 4) {
      const gfp = gsite?.footprint || new Set();
      const ls = nearSites(sim, api, 'lumber')
        .filter(s => ![...s.footprint].some(k => gfp.has(k)))
        .sort((a, b) => b.workable - a.workable || a.x - b.x || a.z - b.z)[0];
      if (ls) {
        const r = api.execute({ type: 'build', building: 'lumber', x: ls.x, z: ls.z, rot: ls.rot });
        if (r.ok) { lumberId = r.result.buildingId; lumberAt = t; lumberWorkable = ls.workable; }
        else error = 'lumber build failed: ' + JSON.stringify(r);
      }
    }
    const pop = sim.villagers.length, food = obs.resources.food, wood = obs.resources.wood;
    if (t >= 30) minFood = Math.min(minFood, food);
    minPop = Math.min(minPop, pop); minWood = Math.min(minWood, wood);
    if (t % 30 === 0) curve.push({ t, food: +food.toFixed(2), wood: +wood.toFixed(2), pop, deliveredFood: sim.deliveries.food ?? 0, deliveredWood: sim.deliveries.wood ?? 0, gatherDone: !!gb && gb.progress >= 1, lumberDone: !!lumberId && sim.buildings.find(b => b.id === lumberId)?.progress >= 1 });
  }
  const obs = api.observe(), lb = lumberId ? sim.buildings.find(b => b.id === lumberId) : null;
  const gb = gatherId ? sim.buildings.find(b => b.id === gatherId) : null;
  return {
    seed, size, terrainVersion: obs.terrainVersion, mode: 'production-minimal-opening',
    policy: 'near-best gather with >=4 footprint trees (else near-best); when wood>=4 build near-best non-overlap lumber; no roads/extra buildings; ' + seconds + 's',
    gatherSite: gsite ? { x: gsite.x, z: gsite.z, cap: gsite.seasonCapacity, footprintTrees: gsite.footprintTrees } : null,
    gatherBuilt: !!gatherId, gatherComplete: !!gb && gb.progress >= 1,
    lumberBuilt: !!lumberId, lumberAt, lumberWorkable, lumberComplete: !!lb && lb.progress >= 1,
    finalFood: +obs.resources.food.toFixed(2), finalWood: +obs.resources.wood.toFixed(2), finalPop: sim.villagers.length,
    minFood: +minFood.toFixed(2), minWood: +minWood.toFixed(2), minPop,
    deliveredFood: sim.deliveries.food ?? 0, deliveredWood: sim.deliveries.wood ?? 0,
    finalHealth: obs.population?.health ?? null, error, curve,
  };
}

const rows = seeds.map(run);
const out = {
  schema: 'frosthold-f3-production-first-year-v1', source: here, seeds, size, seconds, rows,
  summary: {
    terrainVersion2: rows.every(r => r.terrainVersion === 2),
    surviving: rows.filter(r => r.minPop >= 5 && r.finalPop >= 5).length,
    gatherComplete: rows.filter(r => r.gatherComplete).length,
    lumberComplete: rows.filter(r => r.lumberComplete).length,
    errors: rows.filter(r => r.error).map(r => ({ seed: r.seed, error: r.error })),
  },
};
out.pass = out.summary.terrainVersion2 && out.summary.surviving === rows.length && out.summary.gatherComplete === rows.length && out.summary.lumberComplete === rows.length && out.summary.errors.length === 0;
if (outPath) fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
if (!out.pass) process.exit(1);
