// Short single-season probe for the rated-capacity review (research only; never changes production defaults).
// Isolates one gather/lumber hut with two dedicated workers next to it, full tools, ample food/wood.
// Storage is deliberately full so the two post workers do not self-haul their drops: we measure
// post work, walking to work stations, ecological/token waiting and output, not hauling logistics.
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';

const BASE = { forestry: 4.8, gather: 4.5 };
const DURATION = 89.9;
const DT = 0.05;

function mustReplace(source, find, replacement) {
  const parts = source.split(find);
  if (parts.length !== 2) throw new Error(`patch anchor must occur once, got ${parts.length - 1}: ${find.slice(0, 80)}`);
  return parts[0] + replacement + parts[1];
}

export function makeRatedProbePatch({ forestry = BASE.forestry, gather = BASE.gather, ratedCap = null } = {}) {
  return (source) => {
    let s = mustReplace(source, 'const FORESTRY_RADIUS=4.8;', `const FORESTRY_RADIUS=${forestry};`);
    s = mustReplace(s, 'const FOREST_FOOD_RADIUS=4.5;', `const FOREST_FOOD_RADIUS=${gather};`);
    if (ratedCap != null) {
      // Counterfactual fixed rated cap: token supply = min(ratedCap, mature/6) per season.
      // Reuses the existing harvest token ledger; it is NOT a proposed production value.
      const expr = '(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,mature)';
      const repl = `(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,Math.min(mature,${ratedCap * 6}))`;
      const parts = s.split(expr);
      if (parts.length < 2) throw new Error('rated cap patch anchor missing');
      s = parts.join(repl);
    }
    // Research isolation: storage stays full so these two post workers never self-haul.
    // Ignore the local output-buffer pause in this probe only; otherwise gather stops after
    // one unhauled batch per worker. Output buffering/hauling is a separate constraint.
    s = 'globalThis.__ratedProbeIgnoreOutputBuffer=true;\n' + s;
    s = mustReplace(s, 'function buildingOutputFull(b) {\n', 'function buildingOutputFull(b) {\n if(globalThis.__ratedProbeIgnoreOutputBuffer)return false;\n');
    // Tag failed approaches only for measurement: distinguish token exhaustion from reserve hold.
    const marker = ' const plan=forestryPlan(b,v,false,raw);\n';
    s = mustReplace(s, marker, marker +
      ' if(plan.tokens<1&&raw.cut.length>plan.reserve)v.__quotaBlockedAt=gameTime;\n' +
      ' if(!plan.cutAllowed&&raw.cut.length>0&&raw.cut.length<=plan.reserve)v.__reserveBlockedAt=gameTime;\n');
    return s;
  };
}

function scanSites(seed, kind, target) {
  const { sim } = bootGame(seed, { tutorial: false });
  const best = [];
  for (let z = -10; z <= 10; z++) for (let x = -10; x <= 10; x++) {
    if (!sim.canPlace(kind, x, z, 0)) continue;
    const value = kind === 'lumber'
      ? sim.forestMatureIn({ x, z })
      : sim.forageRangeStats({ x, z }).seasonCapacity;
    best.push({ x, z, value, dist: Math.hypot(x, z) });
  }
  if (!best.length) throw new Error(`no legal ${kind} sites for seed ${seed}`);
  // Prefer closest to the density target; break ties by distance to map centre.
  best.sort((a, b) => Math.abs(a.value - target) - Math.abs(b.value - target) || a.dist - b.dist);
  const s = best[0];
  return { x: s.x, z: s.z, scanValue: +Number(s.value).toFixed(2), scanKind: kind === 'lumber' ? 'mature4.8' : 'capacity4.5' };
}

function freeCellsNear(sim, hut) {
  const W = Math.round(Math.sqrt(sim.grid.length));
  const cells = [];
  for (const t of sim.grid) {
    if (!t || t.build || t.type === 'water' || t.type === 'rock') continue;
    const d = Math.hypot(t.wx - hut.x, t.wz - hut.z);
    if (d < 2.2 || d > 4.5) continue;
    cells.push({ x: t.wx, z: t.wz, d });
  }
  cells.sort((a, b) => a.d - b.d);
  if (cells.length < 2) throw new Error('no free worker cells near hut');
  return cells.slice(0, 2);
}

function runOne({ kind, seed, site, forestry, gather, ratedCap = null, duration = DURATION }) {
  const patch = makeRatedProbePatch({ forestry, gather, ratedCap });
  const { sim } = bootGame(seed, { tutorial: false, sourcePatch: patch });
  // Clear/disable all pre-existing buildings, then place only the building under test.
  for (const b of sim.buildings) { b.active = false; b.workers = []; b.deliveryWorkers = []; }
  sim.seedBuild(kind, site.x, site.z);
  const hut = sim.buildings.at(-1);
  for (const b of sim.buildings) {
    if (b === hut) continue;
    b.active = false; b.workers = []; b.deliveryWorkers = [];
  }
  hut.active = true; hut.progress = 1; hut.staffLimit = 2; hut.workers = []; hut.deliveryWorkers = [];
  hut.stopAt = null; hut.priority = 1; hut.removed = false;
  if (kind === 'lumber') {
    hut.forestCut = true; hut.forestPlant = false;
    delete hut.forestCutTokens; delete hut.forestCutClock;
  }
  // Ample inputs/tools and full storage (so drops are not self-hauled by the two post workers).
  Object.assign(sim.resources, {
    wood: 1e6, food: 1e6, firewood: 1e6, stone: 1e6, flour: 1e6, ore: 1e3,
    tools: 10, toolWear: 0, health: 100, happiness: 100, leather: 100, clothes: 100,
  });
  sim.raidTimer = 1e9;

  const [spot0, spot1] = freeCellsNear(sim, hut);
  const workers = sim.villagers.slice(0, 2);
  for (let i = 0; i < sim.villagers.length; i++) {
    const v = sim.villagers[i];
    v.job = null; v.state = 'idle'; v.path = []; v.retryAt = 1e9; v.readyAt = 1e9;
    v.workers = undefined; v.post = null; v.farmPost = null; v.wandering = false;
    v.treeId = null; v.planting = false; v.carry = null; v.carryAmount = 0; v.carryLeather = 0;
    if (v.cargo) v.cargo.visible = false;
    delete v.__quotaBlockedAt; delete v.__reserveBlockedAt; delete v.workCycleBasis; delete v.wait;
  }
  workers.forEach((v, i) => {
    const s = i === 0 ? spot0 : spot1;
    v.readyAt = 0; v.retryAt = 0; v.state = 'idle'; v.job = null; v.path = [];
    v.x = s.x; v.z = s.z; v.tx = s.x; v.tz = s.z; v.wait = 0; v.wandering = false;
    v.health = 100; v.happiness = 100;
  });
  sim.setSeasonForWorkTest(0); sim.setSeasonTimeForWorkTest(0); sim.setTimeForWorkTest(0);

  const mature0 = kind === 'lumber' ? sim.forestMatureIn(hut) : null;
  const stats0 = kind === 'gather' ? sim.forageRangeStats(hut) : null;
  const stumps0 = sim.stumps.size;
  const stats = { work: 0, travel: 0, quotaWait: 0, reserveWait: 0, otherIdle: 0, other: 0 };
  let steps = 0;
  while (sim.gameTime + DT < duration) {
    sim.stepWorld(DT);
    steps++;
    if (sim.seasonIndex !== 0) break;
    const remaining = kind === 'gather' ? sim.forageRangeStats(hut).seasonRemaining : null;
    for (const v of workers) {
      if (v.state === 'working' && v.job === hut) {
        // A gather worker that runs out of quota mid-cycle keeps its paid partial work
        // and stays in `working` with no further progress until quota returns; count
        // that frozen time as quota waiting rather than productive work.
        if (kind === 'gather' && remaining <= 1e-6) stats.quotaWait += DT;
        else stats.work += DT;
      }
      else if (['toWork', 'return', 'toPickup', 'toSupply', 'toSite', 'toBuild', 'toRock', 'toRoad'].includes(v.state)) stats.travel += DT;
      else if (v.state === 'working') stats.other += DT;
      else if (v.state === 'idle') {
        if (kind === 'lumber') {
          if (sim.gameTime - (v.__quotaBlockedAt ?? -99) <= 2.25) stats.quotaWait += DT;
          else if (sim.gameTime - (v.__reserveBlockedAt ?? -99) <= 2.25) stats.reserveWait += DT;
          else stats.otherIdle += DT;
        } else if (remaining <= 1e-6) stats.quotaWait += DT;
        else stats.otherIdle += DT;
      } else stats.other += DT;
    }
  }
  const stats1 = kind === 'gather' ? sim.forageRangeStats(hut) : null;
  const cuts = sim.stumps.size - stumps0;
  const gatherOutput = kind === 'gather' ? +(stats1.seasonUsed - stats0.seasonUsed).toFixed(3) : null;
  const out = {
    kind, seed, site: { x: site.x, z: site.z }, arm: { forestry, gather, ratedCap },
    duration: +sim.gameTime.toFixed(2), steps,
    initial: kind === 'lumber'
      ? { mature: mature0 }
      : { capacity: +stats0.seasonCapacity.toFixed(3), matureTrees: stats0.matureTrees, forestCells: stats0.forestCells },
    final: kind === 'lumber'
      ? { mature: sim.forestMatureIn(hut), tokens: +(hut.forestCutTokens ?? 0).toFixed(3) }
      : { capacity: +stats1.seasonCapacity.toFixed(3), remaining: +stats1.seasonRemaining.toFixed(3), used: +stats1.seasonUsed.toFixed(3) },
    output: kind === 'lumber' ? cuts : gatherOutput,
    workerSeconds: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, +v.toFixed(2)])),
    workPerOutputSec: kind === 'lumber' && cuts > 0 ? +(stats.work / cuts).toFixed(2) : null,
    workerStates: workers.map(v => ({ state: v.state, job: v.job?.type ?? null, retryAt: +(v.retryAt ?? 0).toFixed(2), lastBlockReason: v.lastBlockReason ?? null })),
  };
  return out;
}

function parseArgs(argv) {
  const a = { out: '/tmp/rated-capacity-probe.json', kinds: ['lumber', 'gather'], seeds: [7, 37, 11] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') a.out = argv[++i];
    else if (argv[i] === '--seed') a.seeds = argv[++i].split(',').map(Number);
    else if (argv[i] === '--only') a.only = argv[++i];
    else if (argv[i] === '--limit') a.limit = Number(argv[++i]);
  }
  return a;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const lumberTargets = [12, 24, 42];
  const gatherTargets = [5, 10, 19];
  const rows = [];
  const sites = {};
  for (const seed of args.seeds) {
    sites[seed] = {};
    for (const kind of args.kinds) {
      const targets = kind === 'lumber' ? lumberTargets : gatherTargets;
      sites[seed][kind] = ['low', 'mid', 'high'].map((label, i) => ({ label, ...scanSites(seed, kind, targets[i]) }));
    }
  }
  const lumberArms = [
    { label: 'R4.8-current', forestry: 4.8, gather: 4.5, ratedCap: null },
    { label: 'R7.0-current', forestry: 7.0, gather: 4.5, ratedCap: null },
    { label: 'R4.8-rated4*', forestry: 4.8, gather: 4.5, ratedCap: 4 },
    { label: 'R4.8-rated6*', forestry: 4.8, gather: 4.5, ratedCap: 6 },
    { label: 'R7.0-rated6*', forestry: 7.0, gather: 4.5, ratedCap: 6 },
  ];
  const gatherArms = [
    { label: 'G4.5', forestry: 4.8, gather: 4.5, ratedCap: null },
    { label: 'G6.0', forestry: 4.8, gather: 6.0, ratedCap: null },
  ];
  let count = 0;
  for (const kind of args.kinds) {
    const arms = kind === 'lumber' ? lumberArms : gatherArms;
    for (const seed of args.seeds) for (const site of sites[seed][kind]) for (const arm of arms) {
      if (args.only && !`${kind}:${seed}:${site.label}:${arm.label}`.includes(args.only)) continue;
      if (args.limit && count >= args.limit) break;
      const r = runOne({ kind, seed, site, forestry: arm.forestry, gather: arm.gather, ratedCap: arm.ratedCap });
      r.site.label = site.label; r.armLabel = arm.label; r.scanValue = site.scanValue;
      rows.push(r); count++;
      console.error(`${r.armLabel} ${kind} seed${seed} ${site.label}(${site.x},${site.z}) init=${kind === 'lumber' ? r.initial.mature : r.initial.capacity} out=${r.output} work=${r.workerSeconds.work} quota=${r.workerSeconds.quotaWait} reserve=${r.workerSeconds.reserveWait} travel=${r.workerSeconds.travel} idle=${r.workerSeconds.otherIdle} end=${workersSummary(r)}`);
    }
  }
  fs.writeFileSync(args.out, JSON.stringify({ generatedAt: new Date().toISOString(), duration: DURATION, dt: DT, rows }, null, 2));
  console.log(`wrote ${rows.length} rows -> ${args.out}`);
}

function workersSummary(r) { return r.workerStates.map(s => `${s.state}${s.job ? '/' + s.job : ''}`).join('|'); }
