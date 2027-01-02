#!/usr/bin/env node
// P6 W-series: synthetic equivalent storage-fact scaling probe.
//
// The main branch has no industrial warehouse building yet.  This experiment
// deliberately adds N real completed granary-shaped storage facts through the
// existing seedBuild/storageFacts path and feeds injected food batches through
// the real reserve/finish/query paths.  It measures CPU/query complexity and
// claim throughput only: it is NOT evidence that industrial yards improve
// industrial logistics, capacity, or economy.  Those benefits require a legal
// growth save and the separate industrial-warehouse design/prototype.
//
// Usage:
//   node experiments/perf/w-storage-scale-probe.mjs --point=W4 \
//     --out=experiments/fixtures/perf-p6-2027-01-02/runs/W4.json
//   node experiments/perf/w-storage-scale-probe.mjs \
//     --pop=500 --lots=1000 --yards=20 --seconds=20 --size=64 --out=/tmp/w.json

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../game-api.mjs';
import {
  R6_SEED,
  buildPressureTown,
  completeAllBuildings,
  createInjectedLots,
  forceIdleHaulWorkers,
  reassertUnassignedHaulWorkers,
  hashSave,
  makeBootSource,
  runTicks,
  summarizeLotEvents,
  finalState,
  writeJson,
} from './r6-fixture-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    const key = eq >= 0 ? a.slice(2, eq) : a.slice(2);
    args[key] = eq >= 0 ? a.slice(eq + 1) : true;
  }
  return args;
}

const args = parseArgs(process.argv);
const POINTS = {
  W0: { pop: 500, lots: 1000, yards: 0, seconds: 20, size: 64 },
  W1: { pop: 500, lots: 1000, yards: 1, seconds: 20, size: 64 },
  W2: { pop: 500, lots: 1000, yards: 5, seconds: 20, size: 64 },
  W3: { pop: 500, lots: 1000, yards: 10, seconds: 20, size: 64 },
  W4: { pop: 500, lots: 1000, yards: 20, seconds: 20, size: 64 },
  W5: { pop: 1000, lots: 2000, yards: 20, seconds: 30, size: 96 },
};
const point = String(args.point || 'W4');
const plan = POINTS[point] || {
  pop: Number(args.pop ?? 500),
  lots: Number(args.lots ?? 1000),
  yards: Number(args.yards ?? 0),
  seconds: Number(args.seconds ?? 20),
  size: Number(args.size ?? 64),
};
const pop = Number(args.pop ?? plan.pop);
const lotCount = Number(args.lots ?? plan.lots);
const yardCount = Number(args.yards ?? plan.yards);
const seconds = Number(args.seconds ?? plan.seconds);
const size = Number(args.size ?? plan.size);
const outPath = args.out ? path.resolve(REPO_ROOT, String(args.out)) : null;

const W_INSTRUMENT = `
;(function(){
  if (globalThis.__wStorage) return;
  const W = globalThis.__wStorage = {
    factBuilds: 0, factBuildMs: 0, factMaxBuildMs: 0,
    scanCalls: 0, scanElements: 0,
    roomCalls: 0, roomZeroCalls: 0,
    reset(){
      this.factBuilds=0; this.factBuildMs=0; this.factMaxBuildMs=0;
      this.scanCalls=0; this.scanElements=0;
      this.roomCalls=0; this.roomZeroCalls=0;
    }
  };
  if (typeof p2 !== 'undefined' && p2) p2.__wStorage = W;
  const origBuild = buildStorageFacts;
  buildStorageFacts = function(...a){
    const t0 = performance.now();
    const facts = origBuild.apply(this, a);
    const ms = performance.now() - t0;
    W.factBuilds++;
    W.factBuildMs += ms;
    W.factMaxBuildMs = Math.max(W.factMaxBuildMs, ms);
    return facts;
  };
  const origScan = granariesScan;
  granariesScan = function(...a){
    const list = origScan.apply(this, a);
    W.scanCalls++;
    W.scanElements += list.length;
    return list;
  };
  const origRoom = storageRoom;
  storageRoom = function(...a){
    const room = origRoom.apply(this, a);
    W.roomCalls++;
    if (!(room > 0)) W.roomZeroCalls++;
    return room;
  };
})();
`;

function installYards(sim, count) {
  const gw = sim.GRID_W;
  const gh = sim.GRID_H;
  const hw = sim.HALF_W;
  const hz = sim.HALF_Z;
  const grid = sim.grid;
  const cells = [];
  for (let z = 2; z < gh - 3; z++) {
    for (let x = 2; x < gw - 3; x++) {
      let ok = true;
      for (let dz = 0; dz < 2 && ok; dz++) {
        for (let dx = 0; dx < 2; dx++) {
          const t = grid[(z + dz) * gw + (x + dx)];
          if (!t || t.build || t.type === 'water' || t.type === 'rock' || t.type === 'forest') {
            ok = false;
            break;
          }
        }
      }
      if (ok) cells.push({ x: x + 1 - hw, z: z + 1 - hz });
    }
  }
  // Deterministic spread: take cells at evenly spaced strides rather than all
  // adjacent first-row cells.  The first rows still remain reproducible.
  const stride = Math.max(1, Math.floor(cells.length / Math.max(1, count * 2)));
  const selected = [];
  for (let i = 0; i < cells.length && selected.length < count; i += stride) {
    selected.push(cells[i]);
  }
  if (selected.length < count) {
    throw new Error(`not enough clear 2x2 cells for ${count} synthetic yards: ${selected.length}`);
  }
  const yards = [];
  for (const spot of selected) {
    sim.seedBuild('granary', spot.x, spot.z);
    const b = sim.buildings.at(-1);
    b._r6SyntheticIndustrialYard = true;
    b._r6EquivalentStorageFact = true;
    b._r6SyntheticPurpose = 'compute-complexity-only; food-storage-shaped fact, not an industrial warehouse';
    yards.push({ id: b.id, x: b.x, z: b.z, type: b.type });
  }
  return { requested: count, placed: yards.length, yards };
}

function topEntries(map, limit = 12) {
  return Object.entries(map || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

function summarizeCache(sim) {
  const stats = sim.p2?.dispatchCache?.stats?.() || null;
  return {
    dirtyCalls: stats?.dirtyCalls ?? null,
    dirtyActiveCalls: stats?.dirtyActiveCalls ?? null,
    dirtyBySource: stats?.dirtyBySource ?? {},
    clearsBySource: stats?.clearsBySource ?? {},
    memoHits: stats?.memoHits ?? null,
    memoMisses: stats?.memoMisses ?? null,
    memoHitTopKeys: topEntries(stats?.memoHitByKey),
    memoMissTopKeys: topEntries(stats?.memoMissByKey),
  };
}

async function main() {
  const bootStartedAt = new Date().toISOString();
  const tBoot0 = performance.now();
  const boot = bootGame(R6_SEED, {
    tutorial: false,
    search: `?new=1&seed=${R6_SEED}&size=${size}&tutorial=0`,
    sourcePatch: makeBootSource({ size, storageCapacity: 1_000_000 }),
    experimentPatch: W_INSTRUMENT,
  });
  const sim = boot.sim;
  const bootMs = performance.now() - tBoot0;

  const tSetup0 = performance.now();
  const town = buildPressureTown(sim, pop, 'default', { resources: 'pressure' });
  completeAllBuildings(sim);
  const baselineGranaries = sim.granaries().length;
  const yards = installYards(sim, yardCount);
  // Rebuild shared facts after adding the experimental storage sources.
  sim.markDispatchDirty('w-install-synthetic-yards');
  sim.storageFacts();
  forceIdleHaulWorkers(sim);

  const w = sim.p2.__wStorage;
  w.reset();
  sim.p2.dispatchCache.resetStats?.();

  const lots = createInjectedLots(sim, { count: lotCount, amount: 0.01 });

  // Explicit full-candidate sweep.  This calls the real per-store room query
  // for every current storage fact; it does not copy storage/room algorithms.
  // Natural reserve queries may short-circuit on the first eligible store, so
  // this separate sweep is the worst-case N-scaling probe.
  const sweepLot = { id: 'w-sweep-lot', kind: 'food', foodKind: 'grain', amount: 0.01 };
  const stores = sim.granaries();
  const sweepT0 = performance.now();
  let sweepRoomTrue = 0;
  let sweepRoomZero = 0;
  for (const store of stores) {
    if (sim.storageRoom(store, sweepLot) > 0) sweepRoomTrue++;
    else sweepRoomZero++;
  }
  const sweepMs = performance.now() - sweepT0;

  const metrics = runTicks(sim, seconds, {
    onBeforeTick: () => reassertUnassignedHaulWorkers(sim),
  });
  const setupMs = performance.now() - tSetup0;

  const lotEvents = summarizeLotEvents(sim, {
    createdCount: lots.created,
    initialRoomTrue: lots.initialRoomTrue,
    initialRoomFalse: lots.initialRoomFalse,
  });
  // The event stream is diagnostic-only and can be >1000 entries; aggregate
  // counters are retained in the saved fixture.
  delete lotEvents.events;
  const cache = summarizeCache(sim);
  const queries = { ...sim.p2.__r6Stats.queries };
  const calls = { ...sim.p2.__r6Stats.calls };
  const final = finalState(sim);
  const saveDigest = hashSave(sim);

  const result = {
    scenario: 'W',
    point,
    generatedAt: new Date().toISOString(),
    bootStartedAt,
    note: 'Synthetic granary-shaped storage facts for query-complexity measurement only. They do not prove industrial warehouse economics or logistics benefits; no src/ storage/logistics algorithm was changed and no query implementation was copied.',
    params: {
      seed: R6_SEED,
      size,
      population: pop,
      batches: lotCount,
      syntheticIndustrialYards: yardCount,
      seconds,
      storageCapacityPerFact: 1_000_000,
      batchAmount: 0.01,
    },
    town: {
      counts: town.counts,
      placed: town.placed,
      requestedBuildings: Object.values(town.counts).reduce((a, b) => a + b, 0),
      baselineGranaries,
      syntheticYardsPlaced: yards.placed,
      syntheticYards: yards.yards,
      totalStorageFacts: stores.length,
    },
    metrics: {
      ...metrics,
      tickMs: undefined,
      bootMs,
      setupMs,
      p50TickMs: metrics.p50TickMs,
    },
    storage: {
      ...w,
      factBuildAvgMs: w.factBuilds ? w.factBuildMs / w.factBuilds : 0,
      scanElementsAvgPerCall: w.scanCalls ? w.scanElements / w.scanCalls : 0,
      explicitSweep: {
        storeCount: stores.length,
        calls: stores.length,
        roomTrue: sweepRoomTrue,
        roomZero: sweepRoomZero,
        totalMs: +sweepMs.toFixed(3),
        avgMsPerStore: stores.length ? sweepMs / stores.length : null,
      },
    },
    cache,
    queries,
    calls,
    lots: lotEvents,
    final,
    saveDigest,
  };

  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
  }
  process.stdout.write(JSON.stringify(result) + '\n');
}

main().catch((error) => {
  const payload = { scenario: 'W', point, error: error?.stack || String(error), at: new Date().toISOString() };
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n');
  }
  console.error(payload.error);
  process.exitCode = 1;
});
