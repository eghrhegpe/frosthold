// Production terrain-generation verification:
//   node experiments/f3-production-parity.mjs
// Confirms the production 36x36 entry is byte-identical to the calibrated F3
// experiment generator, remains deterministic across boots, and that a
// pre-upgrade 36x36 legacy save (no world.terrainVersion) still loads with its
// original F terrain and tree positions instead of being regenerated as F3.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { bootGame } from './game-api.mjs';
import { makeF3SourcePatch } from './wilderness-variants.mjs';

const file = fileURLToPath(import.meta.url);
const here = fileURLToPath(new URL('.', import.meta.url));
const arg = (name, fallback = '') => {
  const hit = process.argv.slice(2).find(a => a === `--${name}` || a.startsWith(`--${name}=`));
  return hit == null ? fallback : hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : '1';
};
const outPath = arg('out', '');
const seed = Number(arg('seed', '719'));
const size = Number(arg('size', '36'));
const sha = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const gridSig = sim => sim.grid.map(t => [t.x, t.z, t.type, t.rockInitial || 0]);
const treeSig = sim => sim.treeRecords.map(t => [t.id, t.cell, t.x, t.z, t.s]);

const freshSearch = `?new=1&seed=${seed}&size=${size}&tutorial=0`;
const prodA = bootGame(seed, { search: freshSearch });
const prodB = bootGame(seed, { search: freshSearch });
const ref = bootGame(seed, { search: freshSearch, sourcePatch: makeF3SourcePatch(size) });
const prodGrid = gridSig(prodA.sim);
const prodTrees = treeSig(prodA.sim);
const exactParity = JSON.stringify(prodGrid) === JSON.stringify(gridSig(ref.sim)) &&
  JSON.stringify(prodTrees) === JSON.stringify(treeSig(ref.sim));
const deterministic = JSON.stringify(prodGrid) === JSON.stringify(gridSig(prodB.sim)) &&
  JSON.stringify(prodTrees) === JSON.stringify(treeSig(prodB.sim));
const prodObs = prodA.api.observe();
const prodModel = {
  terrainVersion: prodObs.terrainVersion ?? null,
  forestCells: prodA.sim.grid.filter(t => t.type === 'forest').length,
  trees: prodA.sim.treeRecords.length,
  starterBuildings: prodA.sim.buildings.length,
  frontierLayout: prodA.sim.grid.frontierLayoutPlan ?? null,
  gridSha256: sha(prodGrid),
  treeSha256: sha(prodTrees),
};

// Create a pre-upgrade style 36x36 save using the old F generator, then remove
// the newly introduced world.terrainVersion field. This mimics a save written
// before the terrain-version metadata existed.
const legacyH = bootGame(seed, {
  search: freshSearch,
  sourcePatch: src => {
    const needle = 'function defaultTerrainVersion(w,h){return (Number(w)>=36||Number(h)>=36)?TERRAIN_VERSION_F3:TERRAIN_VERSION_LEGACY}';
    if (!src.includes(needle)) throw new Error('defaultTerrainVersion anchor missing');
    return src.replace(needle, 'function defaultTerrainVersion(w,h){return TERRAIN_VERSION_LEGACY}');
  },
});
legacyH.sim.save();
const legacyRawFull = legacyH.sim.savedRaw;
const legacyRaw = JSON.parse(legacyRawFull);
delete legacyRaw.world.terrainVersion;
const legacyGrid = gridSig(legacyH.sim);
const legacyTrees = treeSig(legacyH.sim);
const legacyReload = bootGame(seed, { nativeRaw: JSON.stringify(legacyRaw) });
const legacyLoadOk = !!legacyReload.sim.api &&
  JSON.stringify(gridSig(legacyReload.sim)) === JSON.stringify(legacyGrid) &&
  JSON.stringify(treeSig(legacyReload.sim)) === JSON.stringify(legacyTrees) &&
  legacyReload.sim.api.observe().terrainVersion === 1;
const legacyDiffersFromF3 = JSON.stringify(legacyGrid) !== JSON.stringify(prodGrid);

// Same-seed 22x22 remains on legacy F and still gets the frontier layout.
const d22 = bootGame(seed, { search: `?new=1&seed=${seed}&size=22&tutorial=0` });
const legacy22 = d22.sim.grid.length === 22 * 22 && d22.sim.api.observe().terrainVersion === 1 && !!d22.sim.grid.frontierLayoutPlan;

const out = {
  schema: 'frosthold-f3-production-parity-v1',
  source: file,
  seed, size,
  results: {
    exactParityWithCalibratedF3: exactParity,
    deterministic,
    productionModel: prodModel,
    legacy36: {
      savedWithVersionFieldRemoved: !Object.hasOwn(legacyRaw.world, 'terrainVersion'),
      reloadedOriginalGridAndTrees: legacyLoadOk,
      terrainDiffersFromF3: legacyDiffersFromF3,
      gridSha256: sha(legacyGrid),
      treeSha256: sha(legacyTrees),
    },
    default22: { legacy22 },
  },
  pass: exactParity && deterministic && legacyLoadOk && legacyDiffersFromF3 && legacy22 &&
    prodObs.terrainVersion === 2 && prodModel.forestCells > 0 && prodModel.starterBuildings > 0,
};
if (outPath) fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
if (!out.pass) process.exit(1);
