#!/usr/bin/env node
// Verification and survey for the standalone F4 terrain field prototype.
// Run: node experiments/verify-f4-terrain.mjs [--seeds=200] [--out-json=path]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const F = require('./f4-terrain-core.js');
const SIZES = F.F4_SIZES;
const PRESETS = [2027, 11, 37, 719, 2028];

let seedCount = 200, outJson = null;
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--seeds=')) seedCount = Number(arg.slice(8));
  if (arg.startsWith('--out-json=')) outJson = path.resolve(arg.slice(11));
}

let checks = 0;
function assert(cond, msg) { checks++; if (!cond) throw new Error('ASSERT FAILED: ' + msg); }
const rng = a => ({ min: Math.min(...a), max: Math.max(...a), mean: a.reduce((x, y) => x + y, 0) / a.length });

// 0. Source parity: mirrored economy constants still match the live game formulas.
const srcRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
const srcText = (name) => fs.readFileSync(path.join(srcRoot, name), 'utf8');
const parity = [
  ['forage policy', /perTreeSeasonYield:\.5,perCellSeasonYield:1/, '00-scenario.js'],
  ['forage radius', /const FOREST_FOOD_RADIUS=15;/, '48-first-30.js'],
  ['gather habitat rule', /forestHabitatCount\(x,z\)<3/, '10-defs-buildings.js'],
  ['clear tree wood', /const CLEAR_TREE_WOOD=1;/, '31-placement.js'],
  ['tree lumber yield', /function treeLumberYield\(p\)\{return 1\}/, '00-scene.js'],
  ['depot center', /const depotCenter=\{x:1\.8,z:1\.8\};/, '10-defs-buildings.js'],
  ['gather cost 3 wood 2x2', /gather:\{label:'采集小屋',cost:\{wood:3\},w:2,d:2/, '10-defs-buildings.js'],
  ['lumber cost 4 wood 2x2', /lumber:\{label:'护林小屋',cost:\{wood:4\},w:2,d:2/, '10-defs-buildings.js'],
  ['house cost 7 wood 2x2 beds 3', /house:\{label:'民居',beds:3,cost:\{wood:7\},w:2,d:2/, '10-defs-buildings.js'],
  ['farm cost 9 wood 3x3 yield 8', /farm:\{walkCost:1\.6,label:'农田',cost:\{wood:9\},w:3,d:3/, '10-defs-buildings.js'],
  ['barley yield 8', /barley:\{label:'大麦',goods:'rawGrain',yield:8,/, '16-fields.js'],
  ['season seconds 90', /const FARM_SEASON_SECONDS=90;/, '16-fields.js'],
  ['ration rates', /rationRateOther:1\.6\/FARM_SEASON_SECONDS,\s*\/\/ 非冬[^\n]*\n\s*rationRateWinter:3\.2\/FARM_SEASON_SECONDS/, '49-economy.js'],
  ['growth reserve 10', /const NATURAL_GROWTH_MIN_FOOD=20,GROWTH_FOOD_RESERVE=10,/, '35-hud.js'],
];
for (const [label, re, file] of parity) {
  assert(re.test(srcText(file)), `game rule parity drift: ${label} in src/${file}`);
}

// 1. Nested consistency across all sizes, including tree positions and species.
const nestedSeeds = [0, 1, 7, 11, 37, 42, 123, 490, 719, 2027, 2028, 65535, 4294967295];
for (const seed of nestedSeeds) {
  const r = F.checkNested(seed, SIZES);
  assert(r.all, `nested consistency seed=${seed}: ${JSON.stringify(r.equal)}`);
}
// nestedKey must compare the complete tile payload (minus local array indices).
{
  const t = F.generateMap(2027, 44).cells.find(c => Math.abs(c.wx) <= 11 && Math.abs(c.wz) <= 11);
  const comp = F.comparableTile(t);
  for (const k of ['elevation', 'moisture', 'mineral', 'forestScore', 'rockScore', 'riverCenterDist', 'riverEdge', 'halfWidth', 'trees']) {
    assert(Object.hasOwn(comp, k), `nestedKey / comparableTile missing field ${k}`);
  }
  assert(!Object.hasOwn(comp, 'x') && !Object.hasOwn(comp, 'z'), 'comparableTile should exclude local indices x,z');
  for (const k of ['elevation', 'riverCenterDist', 'riverEdge', 'halfWidth']) {
    const mutated = F.comparableTile(t); mutated[k] = mutated[k] + 0.12345;
    assert(F.nestedKey(mutated) !== F.nestedKey(t), `nestedKey ignores field ${k}`);
  }
  const mutatedScale = F.comparableTile(t); mutatedScale.trees = mutatedScale.trees.map((tr, i) => i ? tr : { ...tr, scale: tr.scale + 0.01 });
  assert(F.nestedKey(mutatedScale) !== F.nestedKey(t), 'nestedKey ignores tree scale');
}
// F4 size contract: even multiples of 11 only; 36 and odd sizes are rejected.
for (const bad of [36, 132 - 1, 21, 55]) {
  let threw = false; try { F.generateMap(1, bad); } catch (e) { threw = e instanceof RangeError; }
  assert(threw, `F4 should reject size ${bad}`);
}
for (const n of SIZES) assert(F.generateMap(1, n).cells.length === n * n, `valid F4 size ${n}`);

// 2. Initial 22x22 audit across many seeds (water/forest/trees/rock/grass/plaza/river gap).
const auditFailures = [];
const starterStats = { water: [], forest: [], trees: [], rock: [], grass: [], plazaRiverGap: [] };
const econFailures = [], econBlockers = {}, econStats = {
  campCapacity: [], campDistance: [], clearWood: [], arableGrassComponent: [], grassFarm3x3Sites: [],
  clearableFarm3x3Sites: [], reachableRockCells: [], unreachableRockCells: [], legalHouseSites: [], grassHouseSites: [],
};
for (let seed = 0; seed < seedCount; seed++) {
  const m = F.generateMap(seed, 22);
  const a = F.starterAudit(m);
  if (!a.pass) auditFailures.push({ seed, counts: a.counts, gap: a.plazaRiverMinDist });
  for (const k of ['water', 'forest', 'trees', 'rock', 'grass']) starterStats[k].push(a.counts[k]);
  starterStats.plazaRiverGap.push(a.plazaRiverMinDist);
  const e = F.economicAudit(m);
  assert(e.size === 484 && e.bestForageCamp && e.bestForageCamp.seasonCapacity > 0, `economic audit shape seed=${seed}`);
  assert(e.ready === (e.blockers.length === 0), `economic ready/blockers seed=${seed}`);
  if (!e.ready) { econFailures.push({ seed, blockers: e.blockers }); for (const b of e.blockers) econBlockers[b] = (econBlockers[b] || 0) + 1; }
  econStats.campCapacity.push(e.bestForageCamp.seasonCapacity);
  econStats.campDistance.push(e.bestForageCamp.distanceToDepot);
  econStats.clearWood.push(e.clearWood);
  econStats.arableGrassComponent.push(e.largestArableGrassComponent);
  econStats.grassFarm3x3Sites.push(e.grassFarm3x3Sites);
  econStats.clearableFarm3x3Sites.push(e.clearableFarm3x3Sites);
  econStats.reachableRockCells.push(e.reachableRockCells);
  econStats.unreachableRockCells.push(e.unreachableRockCells);
  econStats.legalHouseSites.push(e.legalHouseSites);
  econStats.grassHouseSites.push(e.grassHouseSites);
}
assert(auditFailures.length === 0, `${auditFailures.length}/${seedCount} starters failed: ${JSON.stringify(auditFailures.slice(0, 3))}`);
for (const k of ['water', 'forest', 'trees', 'rock', 'grass', 'plazaRiverGap']) assert(starterStats[k].length === seedCount, 'starter stats length');
assert(econFailures.length === 0, `${econFailures.length}/${seedCount} economic pre-screens blocked: ${JSON.stringify(econFailures.slice(0, 3))}`);

// 3. Presets must all pass and have nested maps.
for (const seed of PRESETS) {
  const m = F.generateMap(seed, 132);
  assert(F.starterAudit(m).pass, `preset ${seed} audit`);
  assert(F.checkNested(seed, SIZES).all, `preset ${seed} nested`);
  assert(F.summarizeMap(m).total === 132 * 132, '132 cell count');
}

// 4. Larger maps only add cells; counts non-decreasing and terrain is not empty.
const dist = {};
for (const n of SIZES) dist[n] = { forestPct: [], rockPct: [], waterPct: [], trees: [], grassPct: [], quadForest: [], quadRock: [], quadWater: [] };
const timingSamples = Object.fromEntries(SIZES.map(n => [n, []]));
for (let seed = 0; seed < 40; seed++) {
  let prevTotal = 0;
  for (const n of SIZES) {
    const t0 = performance.now();
    const m = F.generateMap(seed, n);
    timingSamples[n].push(performance.now() - t0);
    const s = F.summarizeMap(m);
    assert(s.total === n * n, `total ${n}`);
    assert(s.total > prevTotal, `size grows ${n}`);
    assert(s.water > 0 && s.forest > 0 && s.trees > 0 && s.rock > 0 && s.grass > 0, `non-empty terrain seed=${seed} n=${n}`);
    const pctSum = s.forestPct + s.rockPct + s.waterPct + s.grass / s.total * 100;
    assert(Math.abs(pctSum - 100) < 0.01, `pct sum seed=${seed} n=${n}: ${pctSum}`);
    prevTotal = s.total;
    dist[n].forestPct.push(s.forestPct); dist[n].rockPct.push(s.rockPct);
    dist[n].waterPct.push(s.waterPct); dist[n].trees.push(s.trees); dist[n].grassPct.push(s.grass / s.total * 100);
    if (n === 22) {
      const quads = F.initialTerritoryQuadrants(m);
      assert(quads.length === 4 && quads.every(q => q.counts.total === 121), `quadrants 121 seed=${seed}`);
      assert(quads.reduce((a, q) => a + q.counts.total, 0) === 484, 'quadrant sum');
      for (const q of quads) { dist[n].quadForest.push(q.counts.forest); dist[n].quadRock.push(q.counts.rock); dist[n].quadWater.push(q.counts.water); }
    }
  }
}
// initial territory quadrants for larger maps are identical because they are central crops; spot-check
for (const seed of PRESETS) {
  const q22 = JSON.stringify(F.initialTerritoryQuadrants(F.generateMap(seed, 22)).map(q => q.counts));
  for (const n of [44, 66, 132]) {
    const qn = JSON.stringify(F.initialTerritoryQuadrants(F.generateMap(seed, n)).map(q => q.counts));
    assert(q22 === qn, `initial territory quadrants nested seed=${seed} n=${n}`);
  }
}
// 11x11 territory grid: identity by world coordinate, count matches area, initial 4 blocks are central 2x2.
assert(F.territoryCoord(-10.5, -0.5).tx === -1 && F.territoryCoord(0.5, 10.5).tz === 0, 'territory floor(world/11)');
assert(F.territoryKey(-11, 0) === '-1,0' && F.territoryKey(10.99, -0.01) === '0,-1', 'territory boundary keys');
for (const n of SIZES) {
  const m = F.generateMap(2027, n);
  const blocks = F.territoryBlocks(m);
  const expected = (n / 11) * (n / 11);
  assert(blocks.length === expected, `territory count ${n}: ${blocks.length} != ${expected}`);
  assert(blocks.every(b => b.total === 121), `territory block 121 cells n=${n}`);
  const initial = F.initialTerritoryBlocks(n / 11).map(i => blocks[i]);
  assert(initial.length === 4 && initial.every(b => b.total === 121), `initial territory blocks n=${n}`);
  const q = F.initialTerritoryQuadrants(m);
  for (const qq of q) {
    const blk = blocks.find(b => b.tx === qq.tx && b.tz === qq.tz);
    assert(blk && JSON.stringify(blk) && blk.forest === qq.counts.forest && blk.rock === qq.counts.rock && blk.water === qq.counts.water, `quadrant matches territory block ${qq.key} n=${n}`);
  }
}

// 5. Seed sensitivity: same coordinate changes with a different seed, stays same across sizes.
for (const [wx, wz] of [[0.5, 0.5], [12.5, -23.5], [-40.5, 47.5]]) {
  const a = F.generateMap(11, 132).cells.find(c => c.wx === wx && c.wz === wz);
  const b = F.generateMap(12, 132).cells.find(c => c.wx === wx && c.wz === wz);
  assert(a && b && F.nestedKey(a) !== F.nestedKey(b), `seed sensitivity at ${wx},${wz}`);
}
// 6. map is a pure function: regenerating same seed is byte-identical.
assert(JSON.stringify(F.generateMap(2027, 44)) === JSON.stringify(F.generateMap(2027, 44)), 'deterministic regenerate');

const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const timing = Object.fromEntries(SIZES.map(n => [n, { minMs: Math.min(...timingSamples[n]), medianMs: median(timingSamples[n]), maxMs: Math.max(...timingSamples[n]) }]));

const survey = {
  generator: F.VERSION,
  generatedAt: new Date().toISOString(),
  checks,
  seedCount,
  nestedSeeds,
  presets: PRESETS,
  parityChecks: parity.map(p => p[0]),
  starterAudit: {
    passed: seedCount - auditFailures.length, total: seedCount,
    stats: Object.fromEntries(['water', 'forest', 'trees', 'rock', 'grass', 'plazaRiverGap'].map(k => [k, rng(starterStats[k])])),
  },
  economicAudit: {
    passed: seedCount - econFailures.length, total: seedCount, blockers: econBlockers,
    stats: Object.fromEntries(Object.keys(econStats).map(k => [k, rng(econStats[k])])),
  },
  distributionOver40Seeds: Object.fromEntries(SIZES.map(n => [n, {
    forestPct: rng(dist[n].forestPct), rockPct: rng(dist[n].rockPct), waterPct: rng(dist[n].waterPct),
    trees: rng(dist[n].trees), grassPct: rng(dist[n].grassPct),
    ...(n === 22 ? { quadrantForest: { min: Math.min(...dist[n].quadForest), max: Math.max(...dist[n].quadForest) }, quadrantRock: { min: Math.min(...dist[n].quadRock), max: Math.max(...dist[n].quadRock) }, quadrantWater: { min: Math.min(...dist[n].quadWater), max: Math.max(...dist[n].quadWater) } } : {}),
  }])),
  timing,
  presetDetails: Object.fromEntries(PRESETS.map(seed => {
    const m = F.generateMap(seed, 22);
    return [seed, { audit: F.starterAudit(m), economicAudit: F.economicAudit(m), maps: Object.fromEntries(SIZES.map(n => {
      const s = F.summarizeMap(F.generateMap(seed, n));
      return [n, { total: s.total, grass: s.grass, forest: s.forest, rock: s.rock, water: s.water, trees: s.trees, oak: s.oak, pine: s.pine }];
    })), quadrants: F.initialTerritoryQuadrants(m).map(q => ({ key: q.key, label: q.label, counts: q.counts })) }];
  })),
};

console.log(JSON.stringify({
  ok: true, generator: F.VERSION, checks, seedCount,
  nestedSeeds: nestedSeeds.length, auditPassed: `${seedCount - auditFailures.length}/${seedCount}`,
  starterStats: survey.starterAudit.stats,
  economicAudit: survey.economicAudit,
  distributionHint: Object.fromEntries(SIZES.map(n => [n, {
    forestPct: dist[n].forestPct.length ? [rng(dist[n].forestPct).min.toFixed(1), rng(dist[n].forestPct).max.toFixed(1), rng(dist[n].forestPct).mean.toFixed(1)] : [],
    rockPct: [rng(dist[n].rockPct).min.toFixed(1), rng(dist[n].rockPct).max.toFixed(1), rng(dist[n].rockPct).mean.toFixed(1)],
    trees: [Math.round(rng(dist[n].trees).min), Math.round(rng(dist[n].trees).max), Math.round(rng(dist[n].trees).mean)],
  }])),
  timing,
}, null, 2));
if (outJson) { fs.mkdirSync(path.dirname(outJson), { recursive: true }); fs.writeFileSync(outJson, JSON.stringify(survey, null, 2)); console.log('wrote ' + outJson); }
