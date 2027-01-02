// R6 acceptance matrix fixture helpers.
//
// This file is additive-only.  It deliberately does not modify src/*.js or the
// existing idle-retry-probe.mjs.  The runtime patches below are experiment-only
// and are evaluated in the browser/Node game sandbox.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const R6_SEED = 77;
export const R6_DT = 0.05;
export const R6_LOT_COUNT = 1000;
export const F3_SOURCE = {
  commit: '24f3c87',
  branch: 'exp/wilderness-generation-survey',
  path: 'experiments/wilderness-variants.mjs',
  copiedTo: 'experiments/perf/f3-wilderness-source.mjs',
  params: {scale: 2.6, trans: 0.40, outer: 0.45, alphaNear: 0.6, alphaOuter: 1.0},
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../..');

export function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] === undefined
    ? sorted[base]
    : sorted[base] + rest * (sorted[base + 1] - sorted[base]);
}

export function hashSave(sim) {
  sim.save();
  const raw = sim.savedRaw;
  const save = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!save) throw new Error('save digest unavailable: sim.save() did not expose savedRaw');
  delete save.savedAt;
  if (save.world) delete save.world.id;
  return crypto.createHash('sha256').update(JSON.stringify(save)).digest('hex').slice(0, 16);
}

export function patchWorldSize(source, size) {
  // The declaration is a shared comma list: `const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;`.
  return source.replace(/WORLD_MAX_SIZE\s*=\s*36/, `WORLD_MAX_SIZE=${size}`);
}

// Copy of the compact completed-town layout used by idle-retry-probe, extended
// with resource/warehouse choices.  seedBuild creates completed buildings in
// the current source; the initial frontier hall can still remain a blueprint.
export function buildPressureTown(sim, n, staffMode = 'default', options = {}) {
  const counts = {
    house: Math.ceil(n / 3),
    gather: Math.max(2, Math.ceil(n / 15)),
    lumber: Math.max(1, Math.ceil(n / 20)),
    woodcutter: Math.max(1, Math.ceil(n / 30)),
    mine: Math.max(1, Math.ceil(n / 40)),
    blacksmith: Math.max(1, Math.ceil(n / 45)),
    mill: 1,
    bakery: 1,
    granary: options.granaries ?? Math.max(2, Math.ceil(n / 100)),
    barn: options.barns ?? Math.max(1, Math.ceil(n / 150)),
  };
  const jobTypes = new Set(['gather', 'lumber', 'woodcutter', 'mine', 'blacksmith', 'mill', 'bakery']);
  const totalJobBuildings = Object.entries(counts)
    .filter(([type]) => jobTypes.has(type))
    .reduce((sum, [, value]) => sum + value, 0);
  const perJobSlots = Math.max(1, Math.ceil(n / totalJobBuildings) + 3);

  // Same deterministic 2x2 stride placement as idle-retry-probe.  Coordinates
  // are world centers, not grid indices.
  const used = new Set();
  const findPressureSpot = () => {
    const gw = sim.GRID_W;
    const gh = sim.GRID_H;
    const hw = sim.HALF_W;
    const hz = sim.HALF_Z;
    for (let gz = 2; gz < gh - 3; gz += 3) {
      for (let gx = 2; gx < gw - 3; gx += 3) {
        let ok = true;
        for (let dz = 0; dz < 2 && ok; dz++) {
          for (let dx = 0; dx < 2; dx++) {
            const x = gx + dx;
            const z = gz + dz;
            const t = sim.grid[z * gw + x];
            if (!t || t.type === 'water' || t.type === 'rock' || t.build || used.has(`${x},${z}`)) {
              ok = false;
              break;
            }
            // F3 S7 keeps forest cells available as forest. The historical R6
            // injected-forest path intentionally did not exclude them; retain
            // that behavior for all non-F3 scenarios unless explicitly requested.
            if (options.excludeForest && t.type === 'forest') {
              ok = false;
              break;
            }
          }
        }
        if (!ok) continue;
        for (let dz = 0; dz < 2; dz++) {
          for (let dx = 0; dx < 2; dx++) used.add(`${gx + dx},${gz + dz}`);
        }
        return [gx + 1 - hw, gz + 1 - hz];
      }
    }
    return null;
  };

  const placed = {};
  for (const [type, count] of Object.entries(counts)) {
    placed[type] = 0;
    for (let i = 0; i < count; i++) {
      const spot = findPressureSpot();
      if (!spot) break;
      sim.seedBuild(type, spot[0], spot[1]);
      placed[type]++;
      const building = sim.buildings.at(-1);
      if (staffMode === 'raised' && jobTypes.has(type) && building) {
        building.staffLimit = perJobSlots;
      }
    }
  }

  while (sim.villagers.length < n) sim.spawnVillager();

  const resources = sim.resources;
  if (options.resources === 'steady') {
    // A finite 360s buffer.  It is deliberately much smaller than the 1e6
    // pressure fixture, but still covers the documented 0.018 food/person/s
    // ration rate for 32 people and leaves storage headroom.
    Object.assign(resources, {
      food: 400,
      rawGrain: 0,
      flour: 0,
      wood: 240,
      stone: 120,
      tools: 24,
      firewood: 120,
    });
  } else if (options.resources === 'none') {
    Object.assign(resources, {
      food: 0,
      rawGrain: 0,
      flour: 0,
      wood: 120,
      stone: 80,
      tools: 12,
      firewood: 60,
    });
  } else {
    Object.assign(resources, {
      food: 1e6,
      rawGrain: 1e6,
      flour: 1e6,
      wood: 1e6,
      stone: 1e6,
      tools: 1e6,
      firewood: 1e6,
    });
  }

  return { counts, placed, staffMode, perJobSlots, resources: options.resources ?? 'pressure' };
}

export function completeAllBuildings(sim) {
  let completed = 0;
  for (const b of sim.buildings) {
    if (b.progress < 1) {
      b.progress = 1;
      b.stage = 'complete';
      if (b.site) b.site = null;
      completed++;
    }
  }
  return completed;
}

// Authoritative forest accounting for F3 S7.  `treeRecords` is append-only and
// includes harvested/removed records, so mature stock must be filtered by the
// tree's own state and the removedForest ID set.  Grid forest cells are counted
// independently because a forest cell can have zero surviving trees after
// harvesting.
export function summarizeForest(sim) {
  const grid = sim.grid || [];
  let forestCells = 0;
  let waterCells = 0;
  for (const cell of grid) {
    if (cell?.type === 'forest') forestCells++;
    if (cell?.type === 'water') waterCells++;
  }
  const records = sim.treeRecords || [];
  const removed = sim.removedTrees;
  const removedIds = removed instanceof Set ? removed : new Set(removed || []);
  const stateCounts = {};
  let activeRecords = 0;
  let matureTrees = 0;
  let removedStateRecords = 0;
  for (const tree of records) {
    const state = String(tree?.state || 'unknown');
    stateCounts[state] = (stateCounts[state] || 0) + 1;
    const isRemoved = tree?.state === 'removed' || removedIds.has(tree?.id);
    if (isRemoved) {
      removedStateRecords++;
      continue;
    }
    activeRecords++;
    if (state === 'mature') matureTrees++;
  }
  return {
    forestCells,
    waterCells,
    gridCells: grid.length,
    treeRecordCount: records.length,
    activeTreeRecords: activeRecords,
    matureTrees,
    removedForestIds: removedIds.size,
    removedStateRecords,
    treeStateCounts: stateCounts,
    method: 'grid type=forest plus treeRecords filtered by state=mature and removedForest ID set',
  };
}

// Installs query/lot lifecycle counters in the game sandbox.  The returned
// string is appended to the source by bootGame's sourcePatch.
export function r6ProbeSource() {
  return `
;(function(){
  if (globalThis.__r6Stats) return;
  const S = globalThis.__r6Stats = {
    calls: {
      offerPickup: 0, reserveLot: 0, finishLot: 0, assignIdle: 0,
      pickupRoute: 0, findPath: 0, taskOffers: 0, offerBuildingInputSupply: 0,
      offerProductionTask: 0, offerRefillTask: 0, offerUrgentFoodTask: 0
    },
    queries: {
      hasRoom: 0, hasRoomFalse: 0, storageCanStoreLot: 0, storageCanStoreLotFalse: 0,
      storageRoom: 0, storageRoomFalse: 0, storageLocalRoom: 0,
      storageGlobalRoomForLot: 0, reservedFood: 0, granaries: 0, buildings: 0,
      localRoomForLot: 0, globalRoomForLot: 0
    },
    lots: {
      reserveAttempts: 0, reserveSuccess: 0, reserveFail: 0,
      injectedReserveAttempts: 0, injectedReserveSuccess: 0, injectedReserveFail: 0,
      finish: 0, injectedFinish: 0, carryObserved: 0
    },
    events: []
  };

  function count(name, key, falseValue) {
    const orig = globalThis[name];
    if (typeof orig !== 'function' || orig.__r6Wrapped) return;
    const wrapped = function(...args) {
      S.calls[key] = (S.calls[key] || 0) + 1;
      const result = orig.apply(this, args);
      if (falseValue && result === false) S.queries[key + 'False'] = (S.queries[key + 'False'] || 0) + 1;
      return result;
    };
    wrapped.__r6Wrapped = true;
    globalThis[name] = wrapped;
  }

  count('offerPickup', 'offerPickup', true);
  count('assignIdle', 'assignIdle');
  count('pickupRoute', 'pickupRoute');
  count('findPath', 'findPath');
  count('hasRoom', 'hasRoom', true);
  count('storageCanStoreLot', 'storageCanStoreLot', true);
  count('storageRoom', 'storageRoom', true);
  count('storageLocalRoom', 'storageLocalRoom');
  count('storageGlobalRoomForLot', 'storageGlobalRoomForLot');
  count('reservedFood', 'reservedFood');

  const workerId = (v) => (v == null ? null : villagers.indexOf(v));
  const origReserve = reserveLot;
  reserveLot = function(v, lot, path) {
    S.calls.reserveLot++;
    const injected = !!lot?._r6Injected;
    if (injected) S.lots.injectedReserveAttempts++;
    S.lots.reserveAttempts++;
    const ok = origReserve.apply(this, arguments);
    if (ok) {
      S.lots.reserveSuccess++;
      if (injected) {
        S.lots.injectedReserveSuccess++;
        if (!lot._r6ClaimedAt) {
          lot._r6ClaimedAt = gameTime;
          lot._r6ClaimantId = workerId(v);
          S.events.push({type:'claim', lotId:lot._r6BatchId, workerId:workerId(v), t:gameTime});
        }
      }
    } else {
      S.lots.reserveFail++;
      if (injected) S.lots.injectedReserveFail++;
    }
    return ok;
  };

  const origFinish = finishLot;
  finishLot = function(v) {
    const lot = v?.lot;
    const injected = !!lot?._r6Injected;
    const amount = lot?.amount ?? 0;
    S.calls.finishLot++;
    S.lots.finish++;
    if (injected) {
      S.lots.injectedFinish++;
      S.events.push({type:'deliver', lotId:lot._r6BatchId, workerId:workerId(v), amount, t:gameTime});
    }
    return origFinish.apply(this, arguments);
  };

  if (taskOffers) {
    for (const method of ['haul', 'food', 'refill', 'production', 'buildingInputSupply']) {
      if (typeof taskOffers[method] === 'function' && !taskOffers[method].__r6Wrapped) {
        const orig = taskOffers[method].bind(taskOffers);
        taskOffers[method] = function(...args) {
          S.calls.taskOffers++;
          if (method === 'buildingInputSupply') S.calls.offerBuildingInputSupply++;
          if (method === 'production') S.calls.offerProductionTask++;
          if (method === 'refill') S.calls.offerRefillTask++;
          if (method === 'food') S.calls.offerUrgentFoodTask++;
          return orig(...args);
        };
        taskOffers[method].__r6Wrapped = true;
      }
    }
  }

  const helpers = {
    groundLotId: () => groundLotId(),
    walkable: (x, z) => walkable(x, z),
    syncDrops: () => { if (typeof syncDrops === 'function') syncDrops(); },
    storageCanStoreLot: (lot) => storageCanStoreLot(lot),
    setHaul: () => {
      workOptions.haul = true;
      resources.autoFarm = true;
    },
    setStaffLimitAll: (limit) => {
      for (const b of buildings) if (b.staffLimit != null) b.staffLimit = limit;
    }
  };
  globalThis.__r6Helpers = helpers;
  if (typeof p2 !== 'undefined' && p2) {
    p2.__r6Stats = S;
    p2.__r6Helpers = helpers;
  }
  if (globalThis.__gameApi) {
    globalThis.__gameApi.__r6Stats = S;
    globalThis.__gameApi.__r6Helpers = helpers;
  }
})();
`;
}

export function makeBootSource({ size, storageCapacity, worldPatch = null } = {}) {
  return (source) => {
    // F3's own patch expands WORLD_MAX_SIZE and replaces terrain generation.
    // Apply it before the generic size replacement so its original constant
    // anchor is still present.
    let out = typeof worldPatch === 'function' ? worldPatch(source) : patchWorldSize(source, size);
    if (storageCapacity) {
      out = `globalThis.__r6StorageCapacity=${Number(storageCapacity)};\n` + out;
      out = out.replace(
        'const granaryCapacity=buildingDefs.granary.storageCapacity;',
        'const granaryCapacity=globalThis.__r6StorageCapacity ?? buildingDefs.granary.storageCapacity;'
      );
      out = out.replace(
        'const barnCapacity=buildingDefs.barn.storageCapacity;',
        'const barnCapacity=globalThis.__r6StorageCapacity ?? buildingDefs.barn.storageCapacity;'
      );
    }
    return out + r6ProbeSource();
  };
}

export function createInjectedLots(sim, { count = R6_LOT_COUNT, amount = 0.01 } = {}) {
  const helpers = sim.p2.__r6Helpers;
  if (!helpers) throw new Error('R6 probe helpers are not installed');
  const grid = sim.grid;
  const w = sim.GRID_W;
  const h = sim.GRID_H;
  const cells = [];

  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const t = grid[z * w + x];
      if (!t || t.build || t.type === 'water') continue;
      if (!helpers.walkable(x, z)) continue;
      cells.push({ x, z, t });
    }
  }

  if (cells.length < count) {
    throw new Error(`not enough walkable cells for ${count} lots: ${cells.length}`);
  }

  // Place batches close to the experimental storage anchors.  The first
  // row-major cells in a 64² town can be at the far map edge, which makes a
  // 30s haul window measure walking distance rather than pickup/delivery.
  const storageAnchors = (sim.buildings || [])
    .filter((b) => !b.removed && (b.type === 'granary' || b.type === 'barn'))
    .map((b) => ({ x: b.x, z: b.z }));
  const anchorDistance = (cell) => {
    if (!storageAnchors.length) return 0;
    let best = Infinity;
    for (const a of storageAnchors) {
      const d = Math.hypot(cell.t.wx - a.x, cell.t.wz - a.z);
      if (d < best) best = d;
    }
    return best;
  };
  cells.sort((a, b) => {
    const da = anchorDistance(a);
    const db = anchorDistance(b);
    return da - db || a.z - b.z || a.x - b.x;
  });

  // Deterministic nearest-storage placement; all lots are unique ground objects.
  const selected = cells.slice(0, count);
  const lots = [];
  for (let i = 0; i < selected.length; i++) {
    const { x, z, t } = selected[i];
    const lot = {
      id: helpers.groundLotId(),
      x: t.wx + ((i % 5) - 2) * 0.08,
      z: t.wz + (Math.floor(i / 5) % 5 - 2) * 0.08,
      fx: t.wx,
      fz: t.wz,
      kind: 'food',
      foodKind: 'grain',
      amount,
      since: sim.gameTime,
      source: 'acceptance-r6-ground-batch',
      _r6Injected: true,
      _r6BatchId: `r6-batch-${String(i + 1).padStart(4, '0')}`,
      _r6CreatedAt: sim.gameTime,
    };
    lots.push(lot);
    sim.groundLots.push(lot);
  }
  helpers.syncDrops();

  const initialRoom = lots.map((lot) => ({
    id: lot._r6BatchId,
    room: helpers.storageCanStoreLot(lot),
  }));

  return {
    created: lots.length,
    amount,
    walkableCells: cells.length,
    initialRoomTrue: initialRoom.filter((x) => x.room).length,
    initialRoomFalse: initialRoom.filter((x) => !x.room).length,
    lots,
  };
}

export function forceIdleHaulWorkers(sim) {
  for (const v of sim.villagers) {
    v.state = 'idle';
    v.job = null;
    v.post = null;
    v.path = [];
    v.lot = null;
    v.carry = null;
    v.carryAmount = 0;
    v.readyAt = 0;
    v.pickupRetry = 0;
    v.retryAt = 0;
  }
  sim.p2.__r6Helpers.setHaul();
}

// Reclaim villagers that have not yet started a real pickup/return trip.
// Workers already holding a lot or moving to a lot/storage are never reset.
export function reassertUnassignedHaulWorkers(sim) {
  const movingStates = new Set(['toPickup', 'return', 'toSupply', 'toSite']);
  for (const v of sim.villagers) {
    if (v.lot || v.carry || v.carryAmount > 0 || movingStates.has(v.state)) continue;
    v.state = 'idle';
    v.job = null;
    v.post = null;
    v.path = [];
    v.readyAt = 0;
    v.pickupRetry = 0;
    v.retryAt = 0;
  }
}

export function runTicks(sim, seconds, { onTick, onBeforeTick } = {}) {
  const ticks = Math.max(1, Math.round(seconds / R6_DT));
  const tickMs = [];
  const perSecondMs = [];
  const perSecondQueries = [];
  const querySnapshot = () => ({ ...sim.p2.__r6Stats.queries });
  let lastQuery = querySnapshot();
  let bucketStart = performance.now();

  for (let i = 0; i < ticks; i++) {
    if (onBeforeTick) onBeforeTick(i + 1);
    const start = performance.now();
    sim.stepWorld(R6_DT);
    const elapsed = performance.now() - start;
    tickMs.push(elapsed);
    if (onTick) onTick(i + 1);

    if ((i + 1) % 20 === 0 || i === ticks - 1) {
      const now = performance.now();
      const q = querySnapshot();
      const delta = {};
      for (const k of Object.keys(q)) delta[k] = Math.max(0, q[k] - (lastQuery[k] || 0));
      perSecondMs.push({
        second: perSecondMs.length + 1,
        ms: now - bucketStart,
        ticks: Math.min(20, ticks - i + 19),
      });
      perSecondQueries.push(delta);
      lastQuery = q;
      bucketStart = now;
    }
  }

  const sorted = [...tickMs].sort((a, b) => a - b);
  const lastBucket = perSecondMs.at(-1);
  return {
    ticks,
    tickMs,
    totalMs: tickMs.reduce((a, b) => a + b, 0),
    firstTickMs: tickMs[0],
    avgTickMs: tickMs.reduce((a, b) => a + b, 0) / tickMs.length,
    p50TickMs: quantile(sorted, 0.5),
    p95TickMs: quantile(sorted, 0.95),
    maxTickMs: sorted.at(-1),
    lastSecondAvgTickMs: lastBucket ? lastBucket.ms / lastBucket.ticks : null,
    perSecondMs,
    perSecondQueries,
  };
}

export function summarizeLotEvents(sim, {
  createdCount,
  initialRoomTrue = null,
  initialRoomFalse = null,
} = {}) {
  const stats = sim.p2.__r6Stats;
  const remaining = sim.groundLots.filter((l) => l._r6Injected);
  const history = new Map();
  for (const e of stats.events) {
    if (!e.lotId) continue;
    const h = history.get(e.lotId) || { claims: 0, deliveries: 0, workers: new Set(), deliveredAmount: 0 };
    if (e.type === 'claim') {
      h.claims++;
      h.claimedAt = e.t;
      if (e.workerId != null) h.workers.add(e.workerId);
    }
    if (e.type === 'deliver') {
      h.deliveries++;
      h.deliveredAt = e.t;
      h.deliveredAmount += e.amount || 0;
    }
    history.set(e.lotId, h);
  }

  let claimed = 0;
  let delivered = 0;
  let carriedNow = 0;
  let inTransit = 0;
  const claimants = new Set();
  for (const lot of remaining) {
    if (lot.worker) {
      inTransit++;
      if (lot.worker.carry || lot.worker.carryAmount > 0) carriedNow++;
      claimants.add(sim.villagers.indexOf(lot.worker));
    }
  }
  for (const [id, h] of history) {
    if (h.claims > 0) {
      claimed++;
      for (const w of h.workers) claimants.add(w);
    }
    if (h.deliveries > 0) delivered++;
  }

  // Reserve wrapper is authoritative for claimedEver; finish wrapper for
  // deliveredEver.  The remaining scan proves workers currently hold lots.
  return {
    created: createdCount,
    reserveAttempts: stats.lots.injectedReserveAttempts,
    reserveSuccess: stats.lots.injectedReserveSuccess,
    reserveFail: stats.lots.injectedReserveFail,
    claimedEver: stats.lots.injectedReserveSuccess,
    deliveredEver: stats.lots.injectedFinish,
    deliveredAmount: [...history.values()].reduce((a, h) => a + h.deliveredAmount, 0),
    stillGround: remaining.length,
    inTransit,
    carriedNow,
    unclaimed: Math.max(0, createdCount - stats.lots.injectedReserveSuccess),
    claimantCount: claimants.size,
    initialRoomTrue,
    initialRoomFalse,
    events: stats.events,
  };
}

export function finalState(sim) {
  const counts = {};
  for (const b of sim.buildings) counts[b.type] = (counts[b.type] || 0) + 1;
  const villagerStates = {};
  for (const v of sim.villagers) villagerStates[v.state] = (villagerStates[v.state] || 0) + 1;
  return {
    gameTime: sim.gameTime,
    population: sim.villagers.length,
    buildings: sim.buildings.length,
    buildingTypes: counts,
    groundLots: sim.groundLots.length,
    injectedGroundLots: sim.groundLots.filter((l) => l._r6Injected).length,
    food: sim.resources.food,
    rawGrain: sim.resources.rawGrain,
    flour: sim.resources.flour,
    villagerStates,
    treeRecordCount: sim.treeRecords.length,
    removedTrees: sim.removedTrees?.size ?? 0,
    activeTreeRecords: sim.treeRecords.filter((tree) => (
      !sim.removedTrees?.has?.(tree.id) && tree.state !== 'removed'
    )).length,
    matureTrees: summarizeForest(sim).matureTrees,
    forestCells: summarizeForest(sim).forestCells,
  };
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(value, null, 2) + '\n';
  if (String(file).endsWith('.gz')) {
    fs.writeFileSync(file, zlib.gzipSync(text, { level: 9 }));
  } else {
    fs.writeFileSync(file, text);
  }
}
