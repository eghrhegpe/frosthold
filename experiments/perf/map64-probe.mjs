// 64×64 实验世界地图生成/放置/寻路成本对比（只读实验，不改生产尺寸上限）。
// 用法：node experiments/perf/map64-probe.mjs --out=experiments/fixtures/scale-query-2027-01-02/map64.json
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootGame} from '../game-api.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=').slice(1).join('=') : d; };
const outPath = arg('out', path.join(ROOT, 'experiments/fixtures/scale-query-2027-01-02/map64.json'));
const patch64 = src => src.replace('WORLD_MAX_SIZE=36', 'WORLD_MAX_SIZE=64');
const EXPOSE = `p2.__mapProbe={findPath, reachableApproach, walkable};`;

function probe(size, patched) {
  const search = `?new=1&seed=77&size=${size}&tutorial=0`;
  const t0 = performance.now();
  const g = bootGame(77, {tutorial: false, search, sourcePatch: patched ? patch64 : undefined, experimentPatch: EXPOSE});
  const bootMs = performance.now() - t0;
  const sim = g.sim, MP = sim.p2.__mapProbe;
  const GW = sim.GRID_W, GH = sim.GRID_H, HW = sim.HALF_W, HZ = sim.HALF_Z;
  let water = 0, rock = 0, buildable = 0;
  const cells = [];
  for (let z = 0; z < GH; z++) for (let x = 0; x < GW; x++) {
    const t = sim.grid[z * GW + x];
    if (!t) continue;
    if (t.type === 'water') water++;
    else if (t.type === 'rock') rock++;
    if (MP.walkable(x, z)) cells.push([x - HW + 0.5, z - HZ + 0.5]);
  }
  // Legal 2x2 house placement scan using real canPlace rules.
  let legalHouseSites = 0;
  const can = typeof sim.canPlace === 'function' ? sim.canPlace : null;
  if (can) for (let z = 2; z < GH - 2; z += 2) for (let x = 2; x < GW - 2; x += 2) {
    try { if (can('house', x + 1 - HW, z + 1 - HZ, 0)) legalHouseSites++; } catch (e) {}
  }
  // Deterministic far-apart pathfinding sample: pair walkable cells across map.
  let seed = 123456789;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pairs = [];
  for (let i = 0; i < 200 && cells.length > 10; i++) {
    const a = cells[Math.floor(rnd() * cells.length)];
    // pick a far random cell to stress long paths
    let b = cells[Math.floor(rnd() * cells.length)], best = Math.hypot(a[0] - b[0], a[1] - b[1]);
    for (let k = 0; k < 8; k++) { const c = cells[Math.floor(rnd() * cells.length)]; const d = Math.hypot(a[0] - c[0], a[1] - c[1]); if (d > best) { best = d; b = c; } }
    pairs.push([a, b, best]);
  }
  let pathTotalMs = 0, pathSteps = 0, hits = 0, fails = 0;
  for (const [a, b] of pairs) {
    const s = performance.now();
    const p = MP.findPath(a[0], a[1], b[0], b[1]);
    pathTotalMs += performance.now() - s;
    if (p && p.length) { hits++; pathSteps += p.length; } else fails++;
  }
  return {
    size, actual: {w: GW, h: GH}, bootMs: +bootMs.toFixed(1),
    tiles: GW * GH, water, rock, walkableCells: cells.length, trees: sim.treeRecords?.length ?? null,
    legalHouseSites2x2Step2: can ? legalHouseSites : null,
    pathfinding: {calls: pairs.length, hits, fails, avgSteps: +(pathSteps / Math.max(1, hits)).toFixed(1),
      totalMs: +pathTotalMs.toFixed(1), avgMs: +(pathTotalMs / pairs.length).toFixed(3),
      avgGeomDist: +(pairs.reduce((n, p) => n + p[2], 0) / pairs.length).toFixed(2)},
  };
}

const out = {note: 'Experimental 64x64 world via in-memory WORLD_MAX_SIZE patch (src unchanged). 22x22 is the production default; pathfinding sample uses 200 deterministic far pairs on walkable cells.',
  results: [probe(22, false), probe(36, false), probe(64, true)]};
fs.mkdirSync(path.dirname(path.resolve(outPath)), {recursive: true});
fs.writeFileSync(path.resolve(outPath), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
