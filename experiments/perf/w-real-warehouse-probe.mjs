#!/usr/bin/env node
// P6b W-series: REAL industrial warehouses (src/26-industrial-warehouse.js).
//
// The earlier P6 W0-W5 probe used granary-shaped synthetic storage facts
// because main had no warehouse.  This probe places the real `warehouse`
// building, injects transportable wood/stone/ore ground batches, and lets the
// existing reserve/stockpile/pathfinding/finish path run.
//
// Important scope:
// * Warehouse placement uses the public GameAPI build action when
//   --build-mode=legal (default), so placement validates legality and charges
//   the immediate stone cost.  The completed state is then forced by the
//   experiment-only completion helper; construction labor/material delivery
//   is deliberately excluded from the measured window.  --build-mode=seed is
//   the older immediate-completed seedBuild fixture and does not charge cost.
// * Injected batches are synthetic production output; this measures query and
//   haul-path complexity, NOT industrial warehouse economic benefit.  Economic
//   claims require a legal growth save and the separate economic experiments.
// * No src/ storage, logistics, pathfinding, cache or economy algorithm is
//   modified.  Wrappers only observe existing functions.
//
// Usage:
//   node experiments/perf/w-real-warehouse-probe.mjs --point=W4 \
//     --out=experiments/fixtures/perf-p6b-2027-01-02/runs/W4.json
//   node experiments/perf/w-real-warehouse-probe.mjs \
//     --pop=500 --lots=1000 --yards=20 --seconds=20 --size=64 \
//     --build-mode=legal --out=/tmp/w-real.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../game-api.mjs';
import {
  R6_SEED,
  buildPressureTown,
  completeAllBuildings,
  forceIdleHaulWorkers,
  reassertUnassignedHaulWorkers,
  hashSave,
  makeBootSource,
  runTicks,
  summarizeLotEvents,
  finalState,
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
const buildMode = String(args['build-mode'] || 'legal');
const batchAmount = Number(args['batch-amount'] ?? 2);
const outPath = args.out ? path.resolve(REPO_ROOT, String(args.out)) : null;

// This patch is appended after the R6 probe.  It wraps only existing global
// functions and records call counts, scanned collection sizes and timings.
const W_INSTRUMENT = `
;(function(){
  if (globalThis.__wReal) return;
  const W = globalThis.__wReal = {
    reset(){
      for (const k of Object.keys(this)) {
        if (k === 'reset' || k === 'kindSuccess' || k === 'kindAttempts' || k === 'sourceTop') continue;
        if (typeof this[k] === 'number') this[k] = 0;
      }
      this.kindAttempts = {wood:0, stone:0, ore:0};
      this.kindSuccess = {wood:0, stone:0, ore:0};
      this.stockpileStoreKinds = {warehouse:0, central:0, other:0, null:0};
      this.stockpileByKind = {wood:{calls:0,wh:0,central:0,null:0},stone:{calls:0,wh:0,central:0,null:0},ore:{calls:0,wh:0,central:0,null:0}};
    },
    warehouseCalls:0, warehouseElements:0, activeCalls:0, activeElements:0,
    reservedCalls:0, reservedElements:0, reservedMs:0,
    roomCalls:0, roomMs:0, roomZero:0, roomWarehouseCalls:0, roomWarehouseMs:0,
    pickSourceCalls:0, pickSourceMs:0, pickSourceNull:0,
    stockpileCalls:0, stockpileMs:0, stockpileNull:0,
    reachableCalls:0, reachableMs:0, reachableNull:0,
    canStoreCalls:0, canStoreFalse:0, canStoreMs:0,
    foodRoomCalls:0, foodRoomFalse:0, foodRoomMs:0,
    hasRoomCalls:0, hasRoomFalse:0, hasRoomMs:0,
    reservedFoodCalls:0, reservedFoodMs:0,
    granariesCalls:0, granariesElements:0, granariesScanCalls:0, granariesScanElements:0,
    factBuilds:0, factBuildMs:0, factMaxBuildMs:0,
    reserveAttempts:0, reserveSuccess:0, reserveFail:0,
    finishCalls:0, finishInjected:0,
    kindAttempts:{wood:0,stone:0,ore:0}, kindSuccess:{wood:0,stone:0,ore:0},
    stockpileStoreKinds:{warehouse:0,central:0,other:0,null:0},
    stockpileByKind:{wood:{calls:0,wh:0,central:0,null:0},stone:{calls:0,wh:0,central:0,null:0},ore:{calls:0,wh:0,central:0,null:0}},
    explicit: {sweeps:0, roomCalls:0, roomMs:0, pickCalls:0, pickMs:0},
  };

  function timed(name, counter, msCounter, falseCounter) {
    const orig = globalThis[name];
    if (typeof orig !== 'function' || orig.__wRealWrapped) return;
    const wrapped = function(...a) {
      const t0 = performance.now();
      let result;
      try { result = orig.apply(this, a); }
      finally {
        const ms = performance.now() - t0;
        W[counter]++;
        if (msCounter) W[msCounter] += ms;
      }
      if (falseCounter && result === false) W[falseCounter]++;
      return result;
    };
    wrapped.__wRealWrapped = true;
    globalThis[name] = wrapped;
  }

  timed('industrialWarehouses', 'warehouseCalls', null);
  // industrialWarehouses returns an array; separately count building scans.
  const origWh = industrialWarehouses;
  industrialWarehouses = function(...a){
    const r = origWh.apply(this,a);
    W.warehouseElements += buildings.length;
    return r;
  };
  const origActive = industrialWarehouseActive;
  industrialWarehouseActive = function(...a){
    const r = origActive.apply(this,a);
    W.activeCalls++; W.activeElements += buildings.length;
    return r;
  };

  const origReserved = industrialWarehouseReservedTotal;
  industrialWarehouseReservedTotal = function(...a){
    const t0=performance.now();
    const r=origReserved.apply(this,a);
    W.reservedCalls++; W.reservedMs += performance.now()-t0;
    W.reservedElements += groundLots.length;
    return r;
  };

  const origRoom = industrialWarehouseRoom;
  industrialWarehouseRoom = function(...a){
    const t0=performance.now();
    const r=origRoom.apply(this,a);
    const ms=performance.now()-t0;
    W.roomCalls++; W.roomMs += ms;
    if (!(r > 0)) W.roomZero++;
    if (a[0] && a[0].type === 'warehouse') { W.roomWarehouseCalls++; W.roomWarehouseMs += ms; }
    return r;
  };

  const origPick = industrialPickSource;
  industrialPickSource = function(...a){
    const t0=performance.now();
    const r=origPick.apply(this,a);
    W.pickSourceCalls++; W.pickSourceMs += performance.now()-t0;
    if (!r) W.pickSourceNull++;
    return r;
  };

  const origStock = stockpileApproach;
  stockpileApproach = function(v, anyStore){
    const t0=performance.now();
    const r=origStock.apply(this, arguments);
    const ms=performance.now()-t0;
    W.stockpileCalls++; W.stockpileMs += ms;
    if (!r) W.stockpileNull++;
    const kind = v?.lot?.kind;
    if (kind === 'wood' || kind === 'stone' || kind === 'ore') {
      const k = W.stockpileByKind[kind];
      k.calls++;
      const storeType = r?.store?.type;
      if (storeType === 'warehouse') { k.wh++; W.stockpileStoreKinds.warehouse++; }
      else if (r?.store === null || r?.store === undefined) { k.central++; W.stockpileStoreKinds.central++; }
      else if (r?.store) { k.other++; W.stockpileStoreKinds.other++; }
      else { k.null++; W.stockpileStoreKinds.null++; }
    }
    return r;
  };

  const origReach = reachableApproach;
  reachableApproach = function(...a){
    const t0=performance.now();
    const r=origReach.apply(this,a);
    W.reachableCalls++; W.reachableMs += performance.now()-t0;
    if (!r) W.reachableNull++;
    return r;
  };

  timed('storageCanStoreLot', 'canStoreCalls', 'canStoreMs', 'canStoreFalse');
  timed('storageRoom', 'foodRoomCalls', 'foodRoomMs', 'foodRoomFalse');
  timed('hasRoom', 'hasRoomCalls', 'hasRoomMs', 'hasRoomFalse');
  timed('reservedFood', 'reservedFoodCalls', 'reservedFoodMs');
  timed('granaries', 'granariesCalls', null);

  const origGranariesScan = granariesScan;
  granariesScan = function(...a){
    const r=origGranariesScan.apply(this,a);
    W.granariesScanCalls++; W.granariesScanElements += r.length;
    return r;
  };
  const origGranaries = granaries;
  granaries = function(...a){
    const r=origGranaries.apply(this,a);
    W.granariesElements += Array.isArray(r) ? r.length : 0;
    return r;
  };

  const origBuildFacts = buildStorageFacts;
  buildStorageFacts = function(...a){
    const t0=performance.now();
    const r=origBuildFacts.apply(this,a);
    const ms=performance.now()-t0;
    W.factBuilds++; W.factBuildMs += ms; W.factMaxBuildMs=Math.max(W.factMaxBuildMs,ms);
    return r;
  };

  const origReserveLot = reserveLot;
  reserveLot = function(v,l,...rest){
    const ok=origReserveLot.call(this,v,l,...rest);
    if (l && l._wInjected) {
      W.reserveAttempts++;
      if (ok) { W.reserveSuccess++; const k=l.kind; if(W.kindSuccess[k]!=null) W.kindSuccess[k]++; }
      else { W.reserveFail++; }
      const k=l.kind;
      if(W.kindAttempts[k]!=null) W.kindAttempts[k]++;
    }
    return ok;
  };

  const origFinish = finishLot;
  finishLot = function(v){
    const injected=!!v?.lot?._wInjected;
    const r=origFinish.apply(this,arguments);
    W.finishCalls++;
    if (injected) W.finishInjected++;
    return r;
  };

  if (typeof p2 !== 'undefined' && p2) p2.__wReal = W;
  if (globalThis.__gameApi) globalThis.__gameApi.__wReal = W;
})();
`;

function topEntries(map, limit = 12) {
  return Object.entries(map || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

function nextWarehouseSite(sim, api) {
  // Use GameAPI's own legal-site scan.  It understands 3x3 integer anchors,
  // footprint/access/seal rules and is invalidated after each placement.
  const sites = api.sites('warehouse', 240);
  for (const s of sites) {
    const [x, z, rot = 0] = s;
    if (sim.canPlace('warehouse', x, z, rot)) return { x, z, rot };
  }
  throw new Error(`no legal warehouse site returned by GameAPI (${sites.length} candidates)`);
}

function placeWarehouses(sim, api, count, mode) {
  const beforeStone = Number(sim.resources.stone) || 0;
  const placed = [];
  const actions = [];
  for (let i = 0; i < count; i++) {
    const spot = nextWarehouseSite(sim, api);
    let b;
    if (mode === 'legal') {
      const result = api.execute({ type: 'build', building: 'warehouse', x: spot.x, z: spot.z, rot: spot.rot });
      if (!result?.ok) throw new Error(`legal warehouse build failed at ${spot.x},${spot.z}: ${JSON.stringify(result)}`);
      b = sim.buildings.filter((x) => x.type === 'warehouse').at(-1);
      actions.push({ x: spot.x, z: spot.z, rot: spot.rot, id: b?.id, result: { ok: true, action: result.action || null } });
    } else {
      sim.seedBuild('warehouse', spot.x, spot.z);
      b = sim.buildings.at(-1);
      actions.push({ x: spot.x, z: spot.z, rot: spot.rot, id: b?.id, result: { ok: true, seedBuild: true } });
    }
    if (!b || b.type !== 'warehouse') throw new Error('warehouse was not created');
    placed.push({ id: b.id, x: b.x, z: b.z, progress: b.progress, storage: { ...(b.storage || {}) }, accept: { ...(b.accept || {}) } });
  }
  if (mode === 'legal') {
    // Placement is legal and immediate stone cost is charged.  The forced
    // completion is a test fixture only and is explicitly not a construction
    // labor/throughput measurement.
    completeAllBuildings(sim);
    for (const b of sim.buildings) {
      if (b.type === 'warehouse' && b.progress < 1) throw new Error('warehouse did not complete after fixture completion');
    }
  }
  const afterStone = Number(sim.resources.stone) || 0;
  const warehouses = sim.buildings.filter((b) => b.type === 'warehouse' && b.progress >= 1);
  return {
    mode,
    requested: count,
    placed: placed.length,
    buildings: placed,
    stoneCostCharged: Math.max(0, beforeStone - afterStone),
    completed: warehouses.length,
    legalBuildActions: actions,
    completion: mode === 'legal' ? 'forced by experiment completeAllBuildings after legal placement; not natural construction labor' : 'seedBuild starts at progress=1',
  };
}

function createIndustrialLots(sim, { count, amount }) {
  const helpers = sim.p2.__r6Helpers;
  if (!helpers) throw new Error('R6 helpers are unavailable');
  const gw = sim.GRID_W;
  const gh = sim.GRID_H;
  const warehouses = sim.buildings.filter((b) => b.type === 'warehouse' && b.progress >= 1);
  const anchors = warehouses.length
    ? warehouses.map((b) => ({ x: b.x, z: b.z }))
    : (sim.buildings.filter((b) => b.type === 'granary' || b.type === 'barn').map((b) => ({ x: b.x, z: b.z })));
  if (!anchors.length) anchors.push({ x: 1.8, z: 1.8 });

  const cells = [];
  for (let z = 0; z < gh; z++) {
    for (let x = 0; x < gw; x++) {
      const t = sim.grid[z * gw + x];
      if (!t || t.build || t.type === 'water') continue;
      if (!helpers.walkable(x, z)) continue;
      cells.push(t);
    }
  }
  const distance = (t) => {
    let best = Infinity;
    for (const a of anchors) best = Math.min(best, Math.hypot(t.wx - a.x, t.wz - a.z));
    return best;
  };
  cells.sort((a, b) => distance(a) - distance(b) || a.z - b.z || a.x - b.x);
  if (cells.length < count) throw new Error(`not enough walkable cells for ${count} industrial lots: ${cells.length}`);

  const kindAt = (i) => {
    const r = i % 10;
    if (r < 4) return 'wood';
    if (r < 7) return 'stone';
    return 'ore';
  };
  const lots = [];
  for (let i = 0; i < count; i++) {
    const t = cells[i];
    const kind = kindAt(i);
    const lot = {
      id: helpers.groundLotId(),
      x: t.wx + ((i % 5) - 2) * 0.08,
      z: t.wz + (Math.floor(i / 5) % 5 - 2) * 0.08,
      fx: t.wx,
      fz: t.wz,
      kind,
      amount,
      since: sim.gameTime,
      source: `w-real-warehouse-${kind}`,
      _wInjected: true,
      _r6Injected: true,
      _r6BatchId: `w-real-${kind}-${String(i + 1).padStart(4, '0')}`,
      _r6CreatedAt: sim.gameTime,
    };
    lots.push(lot);
    sim.groundLots.push(lot);
  }
  helpers.syncDrops();
  return { count: lots.length, amount, lots, walkableCells: cells.length, anchors: anchors.length };
}

function warehouseSnapshot(sim) {
  const stats = sim.industrialWarehouseStats();
  const byId = new Map();
  for (const b of sim.buildings.filter((x) => x.type === 'warehouse')) {
    byId.set(b.id, {
      id: b.id,
      x: b.x,
      z: b.z,
      progress: b.progress,
      active: b.active,
      accept: { ...(b.accept || {}) },
      stored: { ...(b.storage || {}) },
      reserved: sim.industrialWarehouseReservedTotal(b, null),
      room: {
        wood: sim.industrialWarehouseRoom(b, 'wood', null, { respectAccept: true }),
        stone: sim.industrialWarehouseRoom(b, 'stone', null, { respectAccept: true }),
        ore: sim.industrialWarehouseRoom(b, 'ore', null, { respectAccept: true }),
      },
    });
  }
  return { stats, buildings: [...byId.values()] };
}

function explicitSweep(sim, W) {
  const warehouses = sim.buildings.filter((b) => b.type === 'warehouse' && b.progress >= 1);
  const kinds = ['wood', 'stone', 'ore'];
  const rows = [];
  let calls = 0;
  let totalMs = 0;
  for (const b of warehouses) {
    for (const kind of kinds) {
      const lot = { id: `w-sweep-${b.id}-${kind}`, kind, amount: batchAmount };
      const t0 = performance.now();
      const room = sim.industrialWarehouseRoom(b, kind, lot, { respectAccept: true });
      const ms = performance.now() - t0;
      calls++;
      totalMs += ms;
      rows.push({ warehouseId: b.id, kind, room, ms: +ms.toFixed(4) });
    }
  }
  W.explicit.sweeps += rows.length;
  W.explicit.roomCalls += calls;
  W.explicit.roomMs += totalMs;

  // Real source-selection path for one idle worker and the existing smithy.
  // This is read-only route calculation; it does not send a villager or mutate
  // inventory.  It exercises industrialPickSource -> industrialSourceApproach
  // -> reachableApproach across all warehouses.
  const v = sim.villagers.find((x) => !x.lot && x.state === 'idle') || sim.villagers[0];
  const dest = sim.buildings.find((b) => b.type === 'blacksmith' && b.progress >= 1);
  const pickRows = [];
  if (v && dest) {
    for (const kind of kinds) {
      const t0 = performance.now();
      const pick = sim.industrialPickSource(v, dest, kind, batchAmount, { maxAmount: batchAmount });
      const ms = performance.now() - t0;
      W.explicit.pickCalls++;
      W.explicit.pickMs += ms;
      pickRows.push({
        kind,
        ms: +ms.toFixed(4),
        storeId: pick?.store?.id ?? null,
        cost: pick?.cost ?? null,
        amount: pick?.amount ?? null,
      });
    }
  }
  return {
    warehouseCount: warehouses.length,
    roomCalls: calls,
    pickCalls: pickRows.length,
    roomRows: rows,
    roomTotalMs: +totalMs.toFixed(3),
    pickTotalMs: +pickRows.reduce((sum, row) => sum + row.ms, 0).toFixed(3),
    pickRows,
  };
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
  const api = boot.api;
  const bootMs = performance.now() - tBoot0;

  const tSetup0 = performance.now();
  const town = buildPressureTown(sim, pop, 'default', { resources: 'pressure' });
  completeAllBuildings(sim);
  const baselineWarehouses = sim.buildings.filter((b) => b.type === 'warehouse').length;
  const warehouseBuild = placeWarehouses(sim, api, yardCount, buildMode);
  sim.markDispatchDirty('w-real-install-warehouses');
  sim.storageFacts();
  forceIdleHaulWorkers(sim);

  const W = sim.p2.__wReal;
  W.reset();
  sim.p2.dispatchCache.resetStats?.();

  const lots = createIndustrialLots(sim, { count: lotCount, amount: batchAmount });
  const initialWarehouse = warehouseSnapshot(sim);

  const metrics = runTicks(sim, seconds, {
    onBeforeTick: () => reassertUnassignedHaulWorkers(sim),
  });
  const setupMs = performance.now() - tSetup0;

  const lotEvents = summarizeLotEvents(sim, {
    createdCount: lots.count,
    initialRoomTrue: null,
    initialRoomFalse: null,
  });
  delete lotEvents.events;

  const finalWarehouse = warehouseSnapshot(sim);
  const explicit = explicitSweep(sim, W);
  const cache = summarizeCache(sim);
  const final = finalState(sim);
  const saveDigest = hashSave(sim);

  const result = {
    scenario: 'W-real-warehouse',
    point,
    generatedAt: new Date().toISOString(),
    bootStartedAt,
    note: 'Real completed warehouse buildings and real wood/stone/ore ground lots through reserve/stockpile/finish paths. Placement is legal in default mode; completion is forced for measurement and excludes construction labor. Injected lots are synthetic production input, and this probe does NOT prove industrial warehouse economic benefit.',
    params: {
      seed: R6_SEED,
      size,
      population: pop,
      batches: lotCount,
      warehousesRequested: yardCount,
      batchAmount,
      seconds,
      buildMode,
    },
    town: {
      counts: town.counts,
      placed: town.placed,
      requestedBuildings: Object.values(town.counts).reduce((a, b) => a + b, 0),
      baselineWarehouses,
      warehouseBuild: {
        mode: warehouseBuild.mode,
        requested: warehouseBuild.requested,
        placed: warehouseBuild.placed,
        completed: warehouseBuild.completed,
        stoneCostCharged: warehouseBuild.stoneCostCharged,
        completion: warehouseBuild.completion,
      },
    },
    initialWarehouse,
    finalWarehouse,
    lots: lotEvents,
    metrics: {
      ...metrics,
      tickMs: undefined,
      bootMs,
      setupMs,
      p50TickMs: metrics.p50TickMs,
    },
    queries: {
      ...W,
      warehouseElementsAvgPerCall: W.warehouseCalls ? W.warehouseElements / W.warehouseCalls : 0,
      reservedElementsAvgPerCall: W.reservedCalls ? W.reservedElements / W.reservedCalls : 0,
      reservedMsAvgPerCall: W.reservedCalls ? W.reservedMs / W.reservedCalls : 0,
      roomMsAvgPerCall: W.roomCalls ? W.roomMs / W.roomCalls : 0,
      stockpileMsAvgPerCall: W.stockpileCalls ? W.stockpileMs / W.stockpileCalls : 0,
      reachableMsAvgPerCall: W.reachableCalls ? W.reachableMs / W.reachableCalls : 0,
      pickSourceMsAvgPerCall: W.pickSourceCalls ? W.pickSourceMs / W.pickSourceCalls : 0,
      factBuildAvgMs: W.factBuilds ? W.factBuildMs / W.factBuilds : 0,
    },
    explicitSweep: explicit,
    cache,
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
  const payload = { scenario: 'W-real-warehouse', point, error: error?.stack || String(error), at: new Date().toISOString() };
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n');
  }
  console.error(payload.error);
  process.exitCode = 1;
});
