#!/usr/bin/env node
// Verification and survey for the standalone F4 terrain field prototype.
// Run: node experiments/verify-f4-terrain.mjs [--seeds=200] [--out-json=path]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const F = require('./f4-terrain-core.js');
const SIZES = [22, 36, 66, 132];
const PRESETS = [2027, 11, 37, 719, 2028];

let seedCount = 200, outJson = null;
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--seeds=')) seedCount = Number(arg.slice(8));
  if (arg.startsWith('--out-json=')) outJson = path.resolve(arg.slice(11));
}

let checks = 0;
function assert(cond, msg) { checks++; if (!cond) throw new Error('ASSERT FAILED: ' + msg); }
const rng = a => ({ min: Math.min(...a), max: Math.max(...a), mean: a.reduce((x, y) => x + y, 0) / a.length });

// 1. Nested consistency across all sizes, including tree positions and species.
const nestedSeeds = [0, 1, 7, 11, 37, 42, 123, 490, 719, 2027, 2028, 65535, 4294967295];
for (const seed of nestedSeeds) {
  const r = F.checkNested(seed, SIZES);
  assert(r.all, `nested consistency seed=${seed}: ${JSON.stringify(r.equal)}`);
}

// 2. Initial 22x22 audit across many seeds (water/forest/trees/rock/grass/plaza/river gap).
const auditFailures = [];
const starterStats = { water: [], forest: [], trees: [], rock: [], grass: [], plazaRiverGap: [] };
for (let seed = 0; seed < seedCount; seed++) {
  const m = F.generateMap(seed, 22);
  const a = F.starterAudit(m);
  if (!a.pass) auditFailures.push({ seed, counts: a.counts, gap: a.plazaRiverMinDist });
  for (const k of ['water', 'forest', 'trees', 'rock', 'grass']) starterStats[k].push(a.counts[k]);
  starterStats.plazaRiverGap.push(a.plazaRiverMinDist);
}
assert(auditFailures.length === 0, `${auditFailures.length}/${seedCount} starters failed: ${JSON.stringify(auditFailures.slice(0, 3))}`);
for (const k of ['water', 'forest', 'trees', 'rock', 'grass', 'plazaRiverGap']) assert(starterStats[k].length === seedCount, 'starter stats length');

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
  for (const n of [36, 66, 132]) {
    const qn = JSON.stringify(F.initialTerritoryQuadrants(F.generateMap(seed, n)).map(q => q.counts));
    assert(q22 === qn, `initial territory quadrants nested seed=${seed} n=${n}`);
  }
}

// 5. Seed sensitivity: same coordinate changes with a different seed, stays same across sizes.
for (const [wx, wz] of [[0.5, 0.5], [12.5, -23.5], [-40.5, 47.5]]) {
  const a = F.generateMap(11, 132).cells.find(c => c.wx === wx && c.wz === wz);
  const b = F.generateMap(12, 132).cells.find(c => c.wx === wx && c.wz === wz);
  assert(a && b && F.nestedKey(a) !== F.nestedKey(b), `seed sensitivity at ${wx},${wz}`);
}
// 6. map is a pure function: regenerating same seed is byte-identical.
assert(JSON.stringify(F.generateMap(2027, 36)) === JSON.stringify(F.generateMap(2027, 36)), 'deterministic regenerate');

const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const timing = Object.fromEntries(SIZES.map(n => [n, { minMs: Math.min(...timingSamples[n]), medianMs: median(timingSamples[n]), maxMs: Math.max(...timingSamples[n]) }]));

const survey = {
  generator: F.VERSION,
  generatedAt: new Date().toISOString(),
  checks,
  seedCount,
  nestedSeeds,
  presets: PRESETS,
  starterAudit: {
    passed: seedCount - auditFailures.length, total: seedCount,
    stats: Object.fromEntries(['water', 'forest', 'trees', 'rock', 'grass', 'plazaRiverGap'].map(k => [k, rng(starterStats[k])])),
  },
  distributionOver40Seeds: Object.fromEntries(SIZES.map(n => [n, {
    forestPct: rng(dist[n].forestPct), rockPct: rng(dist[n].rockPct), waterPct: rng(dist[n].waterPct),
    trees: rng(dist[n].trees), grassPct: rng(dist[n].grassPct),
    ...(n === 22 ? { quadrantForest: { min: Math.min(...dist[n].quadForest), max: Math.max(...dist[n].quadForest) }, quadrantRock: { min: Math.min(...dist[n].quadRock), max: Math.max(...dist[n].quadRock) }, quadrantWater: { min: Math.min(...dist[n].quadWater), max: Math.max(...dist[n].quadWater) } } : {}),
  }])),
  timing,
  presetDetails: Object.fromEntries(PRESETS.map(seed => {
    const m = F.generateMap(seed, 22);
    return [seed, { audit: F.starterAudit(m), maps: Object.fromEntries(SIZES.map(n => {
      const s = F.summarizeMap(F.generateMap(seed, n));
      return [n, { total: s.total, grass: s.grass, forest: s.forest, rock: s.rock, water: s.water, trees: s.trees, oak: s.oak, pine: s.pine }];
    })), quadrants: F.initialTerritoryQuadrants(m).map(q => ({ key: q.key, label: q.label, counts: q.counts })) }];
  })),
};

console.log(JSON.stringify({
  ok: true, generator: F.VERSION, checks, seedCount,
  nestedSeeds: nestedSeeds.length, auditPassed: `${seedCount - auditFailures.length}/${seedCount}`,
  starterStats: survey.starterAudit.stats,
  distributionHint: Object.fromEntries(SIZES.map(n => [n, {
    forestPct: dist[n].forestPct.length ? [rng(dist[n].forestPct).min.toFixed(1), rng(dist[n].forestPct).max.toFixed(1), rng(dist[n].forestPct).mean.toFixed(1)] : [],
    rockPct: [rng(dist[n].rockPct).min.toFixed(1), rng(dist[n].rockPct).max.toFixed(1), rng(dist[n].rockPct).mean.toFixed(1)],
    trees: [Math.round(rng(dist[n].trees).min), Math.round(rng(dist[n].trees).max), Math.round(rng(dist[n].trees).mean)],
  }])),
  timing,
}, null, 2));
if (outJson) { fs.mkdirSync(path.dirname(outJson), { recursive: true }); fs.writeFileSync(outJson, JSON.stringify(survey, null, 2)); console.log('wrote ' + outJson); }
