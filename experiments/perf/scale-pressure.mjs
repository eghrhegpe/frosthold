// 64×64 实验世界 + 合成大人口承压基准（只测 CPU/查询成本，不代表经济可持续性）。
// 用法：node experiments/perf/scale-pressure.mjs --pops=50,100,200,500 --seconds=30 --out=experiments/fixtures/scale-query-2027-01-02/scale-pressure.json
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootGame} from '../game-api.mjs';
import {resolveCachePatch} from './resolve-cache-patch.mjs';
import {prodTargetsCachePatch} from './prod-targets-cache-patch.mjs';
import {woodQueryCachePatch} from './wood-query-cache-patch.mjs';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const param = (k, d) => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=').slice(1).join('=') : d; };
const pops = param('pops', '50,100,200,500').split(',').map(Number).filter(n => Number.isFinite(n) && n > 0);
const seconds = Number(param('seconds', '30'));
const outPath = param('out', 'experiments/fixtures/scale-query-2027-01-02/scale-pressure.json');
const opt = param('opt', '');
if (opt && !['resolveCache', 'prodTargetsCache', 'woodCache'].includes(opt)) throw new Error('unknown --opt=' + opt);
const OPT_PATCH = opt === 'resolveCache' ? resolveCachePatch() : opt === 'prodTargetsCache' ? prodTargetsCachePatch() : opt === 'woodCache' ? woodQueryCachePatch() : '';
const DT = 0.05;

const QUERY_PROBE = `
globalThis.__scaleStats = {calls:{}, lotsScanned:{}};
{
 const S = __scaleStats;
 const origPT = productionTargets;
 productionTargets = function(...a) { S.calls.productionTargets = (S.calls.productionTargets||0)+1; return origPT.apply(this, a); };
 const origPQ = productionQueue;
 productionQueue = function(...a) { S.calls.productionQueue = (S.calls.productionQueue||0)+1; return origPQ.apply(this, a); };
 const origBI = buildingInputIncoming;
 buildingInputIncoming = function(...a) { S.calls.buildingInputIncoming = (S.calls.buildingInputIncoming||0)+1; S.lotsScanned.buildingInputIncoming = (S.lotsScanned.buildingInputIncoming||0)+groundLots.length; return origBI.apply(this, a); };
 const origBIT = buildingInputIncomingTotal;
 buildingInputIncomingTotal = function(...a) { S.calls.buildingInputIncomingTotal = (S.calls.buildingInputIncomingTotal||0)+1; S.lotsScanned.buildingInputIncomingTotal = (S.lotsScanned.buildingInputIncomingTotal||0)+groundLots.length; return origBIT.apply(this, a); };
 const origFP = findPath;
 findPath = function(...a) { S.calls.findPath = (S.calls.findPath||0)+1; return origFP.apply(this, a); };
 const origRA = reachableApproach;
 reachableApproach = function(...a) { S.calls.reachableApproach = (S.calls.reachableApproach||0)+1; return origRA.apply(this, a); };
 const origOS = offerBuildingInputSupply;
 offerBuildingInputSupply = function(...a) { S.calls.offerBuildingInputSupply = (S.calls.offerBuildingInputSupply||0)+1; return origOS.apply(this, a); };
}
p2.__scaleStats = globalThis.__scaleStats;
`;

const patch64 = src => src.replace('WORLD_MAX_SIZE=36', 'WORLD_MAX_SIZE=64');

function buildTown(g, N) {
  const {sim} = g;
  const GW = sim.GRID_W, GH = sim.GRID_H, HW = sim.HALF_W, HZ = sim.HALF_Z;
  const used = new Set();
  const findSpot = () => {
    for (let gz = 2; gz < GH - 3; gz += 3) for (let gx = 2; gx < GW - 3; gx += 3) {
      let ok = true;
      for (let dz = 0; dz < 2 && ok; dz++) for (let dx = 0; dx < 2; dx++) {
        const x = gx + dx, z = gz + dz, t = sim.grid[z * GW + x];
        if (!t || t.type === 'water' || t.type === 'rock' || t.build || used.has(x + ',' + z)) { ok = false; break; }
      }
      if (ok) {
        for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) used.add((gx + dx) + ',' + (gz + dz));
        return [gx + 1 - HW, gz + 1 - HZ];
      }
    }
    return null;
  };
  const counts = {
    house: Math.ceil(N / 3),
    gather: Math.max(2, Math.ceil(N / 15)),
    lumber: Math.max(1, Math.ceil(N / 20)),
    woodcutter: Math.max(1, Math.ceil(N / 30)),
    mine: Math.max(1, Math.ceil(N / 40)),
    blacksmith: Math.max(1, Math.ceil(N / 45)),
    mill: 1, bakery: 1,
    granary: Math.max(2, Math.ceil(N / 100)),
    barn: Math.max(1, Math.ceil(N / 150)),
  };
  const jobTypes = new Set(['gather', 'lumber', 'woodcutter', 'mine', 'blacksmith', 'mill', 'bakery']);
  const totalJobBuildings = Object.entries(counts).filter(([t]) => jobTypes.has(t)).reduce((n, [, v]) => n + v, 0);
  const perJobSlots = Math.max(1, Math.ceil(N / totalJobBuildings) + 3);
  const placed = {}, limited = {};
  let totalBuildings = 0;
  for (const [type, n] of Object.entries(counts)) {
    placed[type] = 0;
    for (let i = 0; i < n; i++) {
      const s = findSpot();
      if (!s) { limited[type] = (limited[type] || 0) + 1; continue; }
      sim.seedBuild(type, s[0], s[1]);
      const b = sim.buildings.at(-1);
      if (jobTypes.has(type)) b.staffLimit = perJobSlots;
      placed[type]++; totalBuildings++;
    }
  }
  while (sim.villagers.length < N) sim.spawnVillager();
  Object.assign(sim.resources, {food: 1e6, wood: 1e4, stone: 1e4, tools: 100, firewood: 1e4});
  return {counts, placed, limited, totalBuildings, perJobSlots, grid: {w: GW, h: GH}, trees: sim.treeRecords?.length ?? null,
    initialBuildings: sim.buildings.length, population: sim.villagers.length};
}

function runOne(N, sec) {
  const tBoot = performance.now();
  const g = bootGame(77, {tutorial: false, search: '?new=1&seed=77&size=64&tutorial=0', sourcePatch: patch64, experimentPatch: QUERY_PROBE + '\n' + OPT_PATCH});
  const bootMs = performance.now() - tBoot;
  const materialVersion = g.sim.materialVersion;
  if (materialVersion !== 2) throw new Error('synthetic pressure benchmark requires material v2; got ' + materialVersion);
  const tSetup = performance.now();
  const town = buildTown(g, N);
  const setupMs = performance.now() - tSetup;
  const {sim} = g;
  const stats = sim.p2.__scaleStats;
  const ticks = Math.round(sec / DT);
  const tickMs = [];
  const t0 = performance.now();
  let firstTickMs = null;
  for (let i = 0; i < ticks; i++) {
    const a = performance.now();
    sim.stepWorld(DT);
    const ms = performance.now() - a;
    tickMs.push(ms);
    if (i === 0) firstTickMs = ms;
  }
  const totalMs = performance.now() - t0;
  const rawSave = sim.save();
  const saveObj = JSON.parse(rawSave); delete saveObj.savedAt; if (saveObj.world) delete saveObj.world.id;
  const saveDigest = crypto.createHash('sha256').update(JSON.stringify(saveObj)).digest('hex').slice(0, 16);
  const states = {};
  for (const v of sim.villagers) states[v.state] = (states[v.state] || 0) + 1;
  const sorted = [...tickMs].sort((a, b) => a - b);
  const q = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  return {
    targetPop: N, seconds: sec, ticks, materialVersion, saveDigest, bootMs: +bootMs.toFixed(1), setupMs: +setupMs.toFixed(1),
    totalMs: +totalMs.toFixed(1), perTickMs: +(totalMs / ticks).toFixed(3),
    perPopTickMicros: +(totalMs / ticks / N * 1000).toFixed(2),
    perPopSecondMs: +(totalMs / (N * sec)).toFixed(3),
    firstTickMs: +firstTickMs.toFixed(1), medianTickMs: +q(0.5).toFixed(3), p95TickMs: +q(0.95).toFixed(3), maxTickMs: +sorted.at(-1).toFixed(1),
    town, final: {time: +sim.gameTime.toFixed(2), pop: sim.villagers.length, idle: states.idle || 0, states, buildings: sim.buildings.length,
      groundLots: sim.groundLots.length, food: Math.round(sim.resources.food), wood: Math.round(sim.resources.wood)},
    query: {calls: {...stats.calls}, lotsScanned: {...stats.lotsScanned}, prodTargetsCache: sim.p2.__prodTargetsCacheStats || null,
      callsPerTick: Object.fromEntries(Object.entries(stats.calls).map(([k, v]) => [k, +(v / ticks).toFixed(2)])),
      callsPerPopTick: Object.fromEntries(Object.entries(stats.calls).map(([k, v]) => [k, +(v / ticks / N).toFixed(3)])),
      woodCache: sim.p2.__woodQueryCacheStats || null},
  };
}

const results = [];
for (const N of pops) {
  console.log('running N=' + N + ' seconds=' + seconds);
  const r = runOne(N, seconds);
  results.push(r);
  console.log('N=' + N, JSON.stringify({totalMs: r.totalMs, perTickMs: r.perTickMs, perPopTickMicros: r.perPopTickMicros, firstTickMs: r.firstTickMs, p95: r.p95TickMs, idle: r.final.idle, calls: r.query.calls}));
}
fs.mkdirSync(path.dirname(path.resolve(outPath)), {recursive: true});
fs.writeFileSync(path.resolve(outPath), JSON.stringify({
  note: 'Synthetic pressure benchmark on an experimental 64x64 world (WORLD_MAX_SIZE patched in memory only). Buildings are seeded via sim.seedBuild and staffLimit is raised so all synthetic villagers can be employed; resources are seeded high. This measures CPU/query scaling, NOT legal economic sustainability.',
  builtAt: new Date().toISOString(), materialVersion: 2, seconds, dt: DT, pops, opt: opt || null, results,
}, null, 2) + '\n');
console.log('wrote', outPath);
