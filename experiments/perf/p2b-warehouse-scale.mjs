#!/usr/bin/env node
// P2b 工业堆场 V1 协调复查：S8 无仓库回归 + N 个完工堆场的工业批次扩展测量。
//
// 只做实验性源码插桩（bootGame sourcePatch），不修改 src/。
// 测量对象：
//   - 食物 S8：storageCanStoreLot / storageRoom / hasRoom / pickupEligibleLots /
//     markDispatchDirty 清缓存（与 P2 ec83819 口径对齐）。
//   - 工业批次（wood/ore/stone）：industrialWarehouses/room/reserved/stored/
//     pickSource/stockpileApproach/reachableApproach 调用与 groundLots 扫描迭代。
//
// 用法（仓库根；重跑套 flock /tmp/frosthold-perf-bench.lock）：
//   node experiments/perf/p2b-warehouse-scale.mjs --kind=food --warehouses=0 \
//     --out=experiments/fixtures/perf-p2b-2027-01-02/s8-food-n0.json
//   node experiments/perf/p2b-warehouse-scale.mjs --kind=wood --warehouses=20 \
//     --out=.../wood-n20.json
//   node experiments/perf/p2b-warehouse-scale.mjs --kind=ore --warehouses=10 \
//     --out=.../ore-n10.json

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../game-api.mjs';
import {
  R6_SEED,
  R6_DT,
  R6_LOT_COUNT,
  buildPressureTown,
  completeAllBuildings,
  createInjectedLots,
  forceIdleHaulWorkers,
  reassertUnassignedHaulWorkers,
  hashSave,
  makeBootSource,
  finalState,
} from './r6-fixture-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      args[key] = eq >= 0 ? a.slice(eq + 1) : true;
    }
  }
  return args;
}

const args = parseArgs(process.argv);
const kind = String(args.kind || 'wood'); // food | wood | ore | stone
const warehouses = Number(args.warehouses ?? 0);
const seconds = Number(args.seconds ?? 30);
const lotCount = Number(args.lots ?? R6_LOT_COUNT);
const seed = Number(args.seed ?? R6_SEED);
const size = Number(args.size ?? 64);
const pops = Number(args.pops ?? 500);
const out = args.out ? String(args.out) : null;
const townMode = String(args.town || 'pressure'); // pressure=S8 密集镇；sparse=仅人口的空地斜率夹具

if (!['food', 'wood', 'ore', 'stone'].includes(kind)) {
  throw new Error(`不支持的 kind: ${kind}`);
}

// ---------------------------------------------------------------------------
// 插桩运行时：函数包装（r6Probe 已证明 globalThis 函数绑定可被外部包装）+
// reservedTotal/ByKind 的 groundLots 迭代计数（这两个函数的循环体是唯一锚点）。
// ---------------------------------------------------------------------------

const P2B_RUNTIME = `
;(function(){
  if (globalThis.__p2b) return;
  const A = globalThis.__p2b = {
    version: 1,
    calls: {},
    ms: {},
    scanIters: {},
    eligibleCombo: {},
    wrapped: {},
    loopPatched: {},
  };
  function bump(map, k, n) { map[k] = (map[k] || 0) + (n || 1); }
  function wrap(name, key) {
    const orig = globalThis[name];
    if (typeof orig !== 'function' || orig.__p2bWrapped) { A.wrapped[key || name] = 'skip'; return; }
    const w = function(...a) {
      bump(A.calls, key || name);
      const t0 = performance.now();
      try { return orig.apply(this, a); }
      finally { A.ms[key || name] = (A.ms[key || name] || 0) + (performance.now() - t0); }
    };
    w.__p2bWrapped = true;
    globalThis[name] = w;
    A.wrapped[key || name] = true;
  }
  [
    ['industrialWarehouses','warehouses'],
    ['industrialWarehouseActive','warehouseActive'],
    ['industrialWarehouseStored','stored'],
    ['industrialWarehouseStoredTotal','storedTotal'],
    ['industrialWarehouseReservedTotal','reservedTotal'],
    ['industrialWarehouseReservedByKind','reservedByKind'],
    ['industrialWarehouseRoom','room'],
    ['industrialWarehouseTotal','warehouseTotal'],
    ['industrialWarehouseStats','stats'],
    ['industrialApproachSpots','approachSpots'],
    ['industrialDepotApproach','depotApproach'],
    ['industrialWarehouseStopApproach','stopApproach'],
    ['industrialSourceApproach','sourceApproach'],
    ['industrialPickSource','pickSource'],
    ['industrialBindDestination','bindDestination'],
    ['industrialWarehouseAdd','warehouseAdd'],
    ['industrialWarehouseTake','warehouseTake'],
    ['stockpileApproach','stockpileApproach'],
    ['reachableApproach','reachableApproach'],
    ['storageCanStoreLot','storageCanStoreLot'],
    ['storageRoom','storageRoom'],
    ['hasRoom','hasRoom'],
    ['markDispatchDirty','markDirty'],
  ].forEach(([fn, key]) => wrap(fn, key));

  // pickupEligibleLots 需要 urgent/foodOnly 组合。
  (function(){
    const orig = globalThis.pickupEligibleLots;
    if (typeof orig === 'function' && !orig.__p2bWrapped) {
      const w = function(lots, urgent, foodOnly) {
        bump(A.calls, 'pickupEligibleLots');
        const combo = (urgent ? 'u' : '') + (foodOnly ? 'f' : '');
        bump(A.eligibleCombo, combo);
        const t0 = performance.now();
        try { return orig.apply(this, arguments); }
        finally { A.ms.pickupEligibleLots = (A.ms.pickupEligibleLots || 0) + (performance.now() - t0); }
      };
      w.__p2bWrapped = true;
      globalThis.pickupEligibleLots = w;
      A.wrapped.pickupEligibleLots = true;
    } else A.wrapped.pickupEligibleLots = 'skip';
  })();
})();
`;

const LOOP_PATCHES = [
  {
    key: 'reservedTotal',
    old: `  for (const l of groundLots) {
    if (!l || l === except || l.store !== b || !industrialWarehouseSlots(l.kind) || l.dest || l.mill) continue;`,
    neu: `  for (const l of groundLots) {
    if (globalThis.__p2b) globalThis.__p2b.scanIters.reservedTotal = (globalThis.__p2b.scanIters.reservedTotal || 0) + 1;
    if (!l || l === except || l.store !== b || !industrialWarehouseSlots(l.kind) || l.dest || l.mill) continue;`,
  },
  {
    key: 'reservedByKind',
    old: `  for (const l of groundLots) {
    if (!l || l.store !== b || !industrialWarehouseSlots(l.kind) || l.dest || l.mill) continue;`,
    neu: `  for (const l of groundLots) {
    if (globalThis.__p2b) globalThis.__p2b.scanIters.reservedByKind = (globalThis.__p2b.scanIters.reservedByKind || 0) + 1;
    if (!l || l.store !== b || !industrialWarehouseSlots(l.kind) || l.dest || l.mill) continue;`,
  },
];

function applySourcePatch(source) {
  let out = makeBootSource({ size, storageCapacity: 20000 })(source);
  const loopPatched = {};
  for (const p of LOOP_PATCHES) {
    if (out.includes(p.old)) {
      out = out.replace(p.old, p.neu);
      loopPatched[p.key] = true;
    } else {
      loopPatched[p.key] = false;
    }
  }
  out += '\n' + P2B_RUNTIME;
  out += `\n;try{if(typeof p2!=='undefined'&&p2)p2.__p2b=globalThis.__p2b;}catch(e){}\n`;
  return { source: out, loopPatched };
}

// ---------------------------------------------------------------------------
// 工业堆场注入：在可达且互不重叠的 3×3 格上放置真实完工 warehouse（走 seedBuild，
// 与开局建造同一套 footprint/connectivity/normalize）。
// ---------------------------------------------------------------------------

function tileReachability(sim) {
  const W = sim.GRID_W;
  const H = sim.GRID_H;
  const grid = sim.grid;
  const walkable = sim.p2?.__r6Helpers?.walkable;
  const hall = sim.buildings.find((b) => b.type === 'hall' && !b.removed);
  const start = new Set();
  if (hall) {
    const hx = Math.round(hall.x + sim.HALF_W);
    const hz = Math.round(hall.z + sim.HALF_Z);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = hx + dx, z = hz + dz;
      if (x >= 0 && z >= 0 && x < W && z < H && (!walkable || walkable(x, z))) start.add(z * W + x);
    }
  }
  const seen = new Set(start);
  const q = [...start];
  while (q.length) {
    const idx = q.shift();
    const x = idx % W, z = Math.floor(idx / W);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
      const ni = nz * W + nx;
      if (seen.has(ni)) continue;
      const t = grid[ni];
      if (!t || t.build || t.type === 'water' || t.type === 'rock') continue;
      if (walkable && !walkable(nx, nz)) continue;
      seen.add(ni);
      q.push(ni);
    }
  }
  return seen;
}

function placeWarehouses(sim, n) {
  const W = sim.GRID_W;
  const H = sim.GRID_H;
  const grid = sim.grid;
  const reach = tileReachability(sim);
  const centers = [];
  for (let gz = 2; gz < H - 2; gz++) {
    for (let gx = 2; gx < W - 2; gx++) {
      let ok = true;
      for (let dz = -1; dz <= 1 && ok; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const t = grid[(gz + dz) * W + (gx + dx)];
          if (!t || t.build || t.type === 'water' || t.type === 'rock') { ok = false; break; }
        }
      }
      if (!ok) continue;
      // 3×3 外围至少有一个可达格（堆场边界/通道不能被围死）。
      let boundaryReach = false;
      for (let dz = -2; dz <= 2 && !boundaryReach; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) continue;
          const nx = gx + dx, nz = gz + dz;
          if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
          if (reach.has(nz * W + nx)) { boundaryReach = true; break; }
        }
      }
      if (!boundaryReach) continue;
      const t = grid[gz * W + gx];
      centers.push({ gx, gz, wx: t.wx, wz: t.wz });
    }
  }
  // 贪心最远点：与已放置堆场/议事厅保持间距，避免连片。
  const hall = sim.buildings.find((b) => b.type === 'hall' && !b.removed);
  const anchors = [];
  if (hall) anchors.push({ x: hall.x, z: hall.z });
  const placed = [];
  const spacing = 8;
  for (let i = 0; i < n; i++) {
    let best = null, bestScore = -Infinity;
    for (const c of centers) {
      if (placed.some((p) => Math.hypot(p.gx - c.gx, p.gz - c.gz) < spacing)) continue;
      let minD = Infinity;
      for (const a of anchors) minD = Math.min(minD, Math.hypot(a.x - c.wx, a.z - c.wz));
      // 确定性 tie-break：z,x。
      const score = minD * 1000 + (H - c.gz) * 0.01 + c.gx * 0.0001;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (!best) break;
    sim.seedBuild('warehouse', best.wx, best.wz);
    const b = sim.buildings.at(-1);
    placed.push({ x: best.wx, z: best.wz, gx: best.gx, gz: best.gz, id: b?.id, progress: b?.progress, active: b?.active });
    anchors.push({ x: best.wx, z: best.wz });
  }
  return { requested: n, placed, candidates: centers.length };
}

function injectIndustrialLots(sim, { count, kind, amount = 5 }) {
  const grid = sim.grid;
  const W = sim.GRID_W, H = sim.GRID_H;
  const helpers = sim.p2.__r6Helpers;
  const anchors = sim.buildings
    .filter((b) => !b.removed && b.type === 'warehouse' && b.progress >= 1)
    .map((b) => ({ x: b.x, z: b.z }));
  const cells = [];
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const t = grid[z * W + x];
      if (!t || t.build || t.type === 'water') continue;
      if (!helpers.walkable(x, z)) continue;
      cells.push({ x, z, t });
    }
  }
  const dist = (c) => {
    let best = Infinity;
    for (const a of anchors) best = Math.min(best, Math.hypot(c.t.wx - a.x, c.t.wz - a.z));
    return best;
  };
  cells.sort((a, b) => dist(a) - dist(b) || a.z - b.z || a.x - b.x);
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
      kind,
      amount,
      since: sim.gameTime - 10, // 跳过 0.75s 抱起延迟，与 P2 初始可认领口径一致
      source: 'p2b-industrial-ground-batch',
      _p2bInjected: true,
      _p2bKind: kind,
    };
    sim.groundLots.push(lot);
    lots.push(lot);
  }
  helpers.syncDrops?.();
  return { created: lots.length, amount, kind, walkableCells: cells.length };
}

// ---------------------------------------------------------------------------
// 运行
// ---------------------------------------------------------------------------

function gitHead() {
  try { return execSync('git rev-parse HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim(); }
  catch { return null; }
}
function htmlSha() {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO_ROOT, 'frosthold-threejs.html'))).digest('hex');
  } catch { return null; }
}
function clone(v) { return JSON.parse(JSON.stringify(v ?? null)); }

async function main() {
  const startedAt = new Date().toISOString();
  let patchReport = {};
  const boot = bootGame(seed, {
    tutorial: false,
    search: `?new=1&seed=${seed}&size=${size}&tutorial=0`,
    sourcePatch: (src) => {
      const r = applySourcePatch(src);
      patchReport = { loopPatched: r.loopPatched };
      return r.source;
    },
  });
  const sim = boot.sim;
  const A = sim.p2?.__p2b;
  if (!A) throw new Error('p2b 插桩未安装（p2.__p2b 缺失）');

  let town;
  if (townMode === 'sparse') {
    // 仅保留开局议事厅，补齐人口；用于 N=20 等大仓库数的纯斜率测量。
    // 不是 S8 密集镇：没有建筑输入供给/岗位/粮仓，结论只覆盖“工业批次认领→仓库候选”路径。
    while (sim.villagers.length < pops) sim.spawnVillager();
    Object.assign(sim.resources, { food: 0, rawGrain: 0, flour: 0, wood: 120, stone: 80, tools: 12, firewood: 60 });
    town = { counts: { hall: 1 }, placed: { hall: 1 }, staffMode: 'sparse-population' };
  } else {
    town = buildPressureTown(sim, pops, 'default', { resources: 'none' });
  }
  completeAllBuildings(sim);

  let warehouseInfo = { requested: 0, placed: [], candidates: 0 };
  if (warehouses > 0) warehouseInfo = placeWarehouses(sim, warehouses);
  // 放完仓库后再补完工（seedBuild 本身 progress=1，这里兜底）。
  completeAllBuildings(sim);

  let injection = null;
  if (kind === 'food') {
    forceIdleHaulWorkers(sim);
    injection = createInjectedLots(sim, { count: lotCount, amount: 0.01 });
  } else {
    forceIdleHaulWorkers(sim);
    injection = injectIndustrialLots(sim, { count: lotCount, kind, amount: 5 });
  }
  // 批次对象只用于运行时注入；原始指标 JSON 不保存千条 lot 明细（可由同一脚本复现）。
  if (injection && Array.isArray(injection.lots)) delete injection.lots;

  // 清零夹具期计数。
  sim.p2.dispatchCache?.resetStats?.();
  for (const k of Object.keys(A.calls)) A.calls[k] = 0;
  for (const k of Object.keys(A.ms)) A.ms[k] = 0;
  for (const k of Object.keys(A.scanIters)) A.scanIters[k] = 0;
  for (const k of Object.keys(A.eligibleCombo)) delete A.eligibleCombo[k];

  const ticks = Math.max(1, Math.round(seconds / R6_DT));
  const tickMs = [];
  const perSecond = [];
  const snap = () => ({
    calls: { ...A.calls },
    ms: { ...A.ms },
    scanIters: { ...A.scanIters },
    eligibleCombo: { ...A.eligibleCombo },
  });
  let last = snap();
  let bucketStart = performance.now();

  for (let i = 0; i < ticks; i++) {
    reassertUnassignedHaulWorkers(sim);
    const t0 = performance.now();
    sim.stepWorld(R6_DT);
    tickMs.push(performance.now() - t0);
    if ((i + 1) % 20 === 0 || i === ticks - 1) {
      const now = performance.now();
      const cur = snap();
      const delta = {
        calls: {}, ms: {}, scanIters: {}, eligibleCombo: {},
      };
      for (const k of new Set([...Object.keys(cur.calls), ...Object.keys(last.calls)])) {
        delta.calls[k] = Math.max(0, (cur.calls[k] || 0) - (last.calls[k] || 0));
      }
      for (const k of new Set([...Object.keys(cur.ms), ...Object.keys(last.ms)])) {
        delta.ms[k] = Math.max(0, (cur.ms[k] || 0) - (last.ms[k] || 0));
      }
      for (const k of new Set([...Object.keys(cur.scanIters), ...Object.keys(last.scanIters)])) {
        delta.scanIters[k] = Math.max(0, (cur.scanIters[k] || 0) - (last.scanIters[k] || 0));
      }
      for (const k of new Set([...Object.keys(cur.eligibleCombo), ...Object.keys(last.eligibleCombo)])) {
        delta.eligibleCombo[k] = Math.max(0, (cur.eligibleCombo[k] || 0) - (last.eligibleCombo[k] || 0));
      }
      perSecond.push({
        second: perSecond.length + 1,
        wallMs: now - bucketStart,
        ticks: Math.min(20, ticks - i + 19),
        delta,
      });
      last = cur;
      bucketStart = now;
    }
  }

  const sorted = [...tickMs].sort((a, b) => a - b);
  const quantile = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const dispatchStats = sim.p2?.dispatchCache?.stats?.() ?? null;
  const r6Stats = sim.p2?.__r6Stats ?? null;

  const warehousesNow = sim.buildings
    .filter((b) => !b.removed && b.type === 'warehouse')
    .map((b) => ({
      id: b.id, x: b.x, z: b.z, progress: b.progress, active: b.active,
      accept: b.accept ? { ...b.accept } : null,
      stored: b.storage ? { ...b.storage } : null,
      reservedLots: sim.groundLots
        .filter((l) => l.store === b && Number(l.reserved) > 0)
        .reduce((s, l) => s + Number(l.reserved || 0), 0),
    }));

  const result = {
    schema: 'perf-p2b-warehouse-scale/v1',
    startedAt,
    finishedAt: new Date().toISOString(),
    command: `node experiments/perf/p2b-warehouse-scale.mjs ${process.argv.slice(2).join(' ')}`,
    meta: {
      head: gitHead(),
      htmlSha: htmlSha(),
      seed, size, pops, seconds, kind, townMode,
      warehousesRequested: warehouses,
      dt: R6_DT,
    },
    patch: { loopPatched: patchReport.loopPatched, wrapped: A.wrapped },
    setup: {
      town: town.counts,
      placedBuildings: town.placed,
      warehouseInfo,
      injection,
      groundLotsAtEnd: sim.groundLots.length,
      warehousesNow,
    },
    timing: {
      ticks,
      totalStepMs: tickMs.reduce((a, b) => a + b, 0),
      firstTickMs: tickMs[0],
      avgTickMs: tickMs.reduce((a, b) => a + b, 0) / tickMs.length,
      p50TickMs: quantile(0.5),
      p95TickMs: quantile(0.95),
      maxTickMs: sorted.at(-1),
      lastSecondAvgTickMs: perSecond.at(-1) ? perSecond.at(-1).wallMs / perSecond.at(-1).ticks : null,
    },
    counters: {
      calls: A.calls,
      inclusiveMs: A.ms,
      scanIters: A.scanIters,
      eligibleCombo: A.eligibleCombo,
    },
    dispatchCache: dispatchStats ? clone(dispatchStats) : null,
    r6: r6Stats ? {
      calls: clone(r6Stats.calls),
      queries: clone(r6Stats.queries),
      lots: clone(r6Stats.lots),
    } : null,
    perSecond,
    digest: hashSave(sim),
    finalState: (() => {
      try {
        const fs = finalState(sim);
        // summarizeForest 等字段理论上是纯数据，但这里只保留标量，避免任何对象引用。
        return {
          gameTime: fs.gameTime, population: fs.population, buildings: fs.buildings,
          buildingTypes: fs.buildingTypes, groundLots: fs.groundLots,
          injectedGroundLots: fs.injectedGroundLots, food: fs.food,
          rawGrain: fs.rawGrain, flour: fs.flour, villagerStates: fs.villagerStates,
        };
      } catch (e) { return { error: String(e) }; }
    })(),
  };

  const decycle = (input, ancestors = new WeakSet()) => {
    if (input === null || typeof input !== 'object') {
      if (typeof input === 'function') return '[Function]';
      return input;
    }
    if (ancestors.has(input)) return '[Circular]';
    ancestors.add(input);
    if (Array.isArray(input)) {
      const out = input.map((v) => decycle(v, ancestors));
      ancestors.delete(input);
      return out;
    }
    const out = {};
    for (const [k, v] of Object.entries(input)) out[k] = decycle(v, ancestors);
    ancestors.delete(input);
    return out;
  };
  const json = JSON.stringify(decycle(result), null, 2);
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(path.resolve(out), json + '\n');
    console.log(`wrote ${out}`);
  } else {
    console.log(json);
  }

  // 控制台摘要。
  const c = A.calls, m = A.ms;
  console.log(JSON.stringify({
    kind, warehouses: warehouseInfo.placed.length,
    firstTickMs: result.timing.firstTickMs,
    totalStepMs: result.timing.totalStepMs,
    lastSecondAvgTickMs: result.timing.lastSecondAvgTickMs,
    storageCan: c.storageCanStoreLot, hasRoom: c.hasRoom,
    eligible: c.pickupEligibleLots, dirty: dispatchStats?.dirtyCalls,
    activeClears: dispatchStats?.dirtyActiveCalls,
    clearBySource: dispatchStats?.clearsBySource,
    warehousesCall: c.warehouses, room: c.room,
    reservedTotal: c.reservedTotal, reservedIters: A.scanIters.reservedTotal,
    reservedByKind: c.reservedByKind, reservedByKindIters: A.scanIters.reservedByKind,
    pickSource: c.pickSource, stockpile: c.stockpileApproach,
    reachable: c.reachableApproach, bind: c.bindDestination,
    add: c.warehouseAdd, digest: result.digest,
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
