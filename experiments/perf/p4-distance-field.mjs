// P4 算法验证：源点距离场缓存 / 固定目标反向距离场。
//
// 本文件只做实验与对拍，不修改 src/。运行时补丁在无头游戏作用域内安装
// globalThis.__p4，生产 reachableApproach 仍保持原实现。
//
// 用法：
//   node experiments/perf/p4-distance-field.mjs --mode=random --queries=4000
//   node experiments/perf/p4-distance-field.mjs --mode=bench
//   node experiments/perf/p4-distance-field.mjs --mode=all
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bootGame } from '../game-api.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

export const P4_RUNTIME_SOURCE = `
(function () {
  if (globalThis.__p4Installed) return;
  globalThis.__p4Installed = true;

  function makeSourceFieldRuntime(options) {
    const maxFields = Number(options?.maxFields || globalThis.__p4MaxFields) || 16;
    const cache = new Map();
    const stats = {
      queries: 0, fallbacks: 0, fieldsBuilt: 0, hits: 0, misses: 0, evictions: 0,
      buildMs: 0, queryMs: 0, fallbackMs: 0, lastBuildMs: 0, lastQueryMs: 0,
      reverseBuilt: 0, reverseRawMismatch: 0, reverseSafeHits: 0, reverseFallback: 0,
      reverseAmbiguous: 0
    };
    let edgeRevision = 0;
    const originalReachableApproach = reachableApproach;
    const originalInvalidate = invalidateWalkConnectivity;
    invalidateWalkConnectivity = function () {
      edgeRevision++;
      return originalInvalidate.apply(this, arguments);
    };

    function tileKey(x, z) { return z * GRID_W + x; }
    function worldToCellX(x) { return Math.floor(x + HALF_W); }
    function worldToCellZ(z) { return Math.floor(z + HALF_H); }

    function normalizeStart(v) {
      const rawX = Math.max(0, Math.min(GRID_W - 1, worldToCellX(v.x)));
      const rawZ = Math.max(0, Math.min(GRID_H - 1, worldToCellZ(v.z)));
      return nearestWalkableCell(rawX, rawZ);
    }

    function normalizeGoals(candidates) {
      const goals = new Map();
      let inputs = 0;
      for (const p of candidates || []) {
        inputs++;
        const gx = worldToCellX(p.x);
        const gz = worldToCellZ(p.z);
        if (gx < 0 || gz < 0 || gx >= GRID_W || gz >= GRID_H) continue;
        if (!walkable(gx, gz)) continue;
        const t = grid[gz * GRID_W + gx];
        if (!t) continue;
        goals.set(gz * GRID_W + gx, { ...p, x: t.wx, z: t.wz });
      }
      return { goals, inputs };
    }

    function topologyKey(crossTick) {
      const epoch = Number(walkConnectivityEpoch) || 0;
      const time = Number.isFinite(gameTime) ? gameTime : 0;
      // strict：gameTime 变化即保守失效；crossTick 仅用于显式实验，且依赖
      // invalidateWalkConnectivity / 道路写入钩子维护 edgeRevision。
      return GRID_W + 'x' + GRID_H + '|e' + epoch + '|r' + edgeRevision +
        (crossTick ? '' : '|t' + time);
    }

    function buildField(startKey, topo) {
      const N = GRID_W * GRID_H;
      const dist = new Float64Array(N).fill(Infinity);
      const came = new Int32Array(N).fill(-1);
      const rank = new Int32Array(N).fill(-1);
      const closed = new Uint8Array(N);
      const open = pathOpenQueue('g');
      const sx = startKey % GRID_W;
      const sz = Math.floor(startKey / GRID_W);
      dist[startKey] = 0;
      open.push({ x: sx, z: sz, g: 0 });
      let popRank = 0;
      while (open.length) {
        const n = open.shift();
        const nk = n.z * GRID_W + n.x;
        if (closed[nk]) continue;
        closed[nk] = 1;
        rank[nk] = popRank++;
        for (let d = 0; d < 4; d++) {
          const x = n.x + (d === 0 ? 1 : d === 1 ? -1 : 0);
          const z = n.z + (d === 2 ? 1 : d === 3 ? -1 : 0);
          if (x < 0 || z < 0 || x >= GRID_W || z >= GRID_H) continue;
          const k = z * GRID_W + x;
          if (!walkable(x, z) || closed[k]) continue;
          const ng = n.g + travelCost(grid[k]);
          if (ng < dist[k]) {
            dist[k] = ng;
            came[k] = nk;
            open.push({ x, z, g: ng });
          }
        }
      }
      return { dist, came, rank, startKey, topology: topo, bytes: N * 16 };
    }

    function reconstruct(field, goalKey) {
      const path = [];
      let cur = goalKey;
      let guard = 0;
      while (cur >= 0 && guard++ < GRID_W * GRID_H + 2) {
        path.push({
          x: (cur % GRID_W) - HALF_W + 0.5,
          z: Math.floor(cur / GRID_W) - HALF_H + 0.5
        });
        const parent = field.came[cur];
        if (parent < 0) break;
        cur = parent;
      }
      path.reverse();
      return path;
    }

    function pruneByComponent(goals, startKey) {
      const conn = ensureWalkConnectivity();
      const component = conn.labels[startKey] || 0;
      let remaining = 0;
      for (const key of goals.keys()) {
        if ((conn.labels[key] || 0) === component) remaining++;
      }
      return remaining;
    }

    function fallbackOriginal(v, candidates, site, accept, extraCostOf) {
      stats.fallbacks++;
      const t0 = performance.now();
      const result = originalReachableApproach(v, candidates, site, accept, extraCostOf);
      stats.fallbackMs += performance.now() - t0;
      return result;
    }

    function querySource(v, candidates, options) {
      options = options || {};
      stats.queries++;
      const site = options.site ?? null;
      const accept = options.accept || null;
      const extraCostOf = options.extraCostOf || null;
      const disabled = !!(p2 && p2.reachability && p2.reachability.isDisabled && p2.reachability.isDisabled());
      // 保守回退：site 穿工地、状态过滤、非负附加成本、R3 开关关闭均不做场复用。
      if (site !== null || accept || extraCostOf || disabled) {
        return fallbackOriginal(v, candidates, site, accept, extraCostOf);
      }

      const normalized = normalizeGoals(candidates);
      if (!normalized.goals.size) {
        return fallbackOriginal(v, candidates, null, null, null);
      }
      const start = normalizeStart(v);
      if (!start) {
        return fallbackOriginal(v, candidates, null, null, null);
      }
      const startKey = start.z * GRID_W + start.x;
      if (!pruneByComponent(normalized.goals, startKey)) {
        return fallbackOriginal(v, candidates, null, null, null);
      }

      const topo = topologyKey(!!options.crossTick);
      const cacheKey = startKey + '|' + topo;
      const tBuild0 = performance.now();
      let field = cache.get(cacheKey);
      if (field) {
        stats.hits++;
        cache.delete(cacheKey);
        cache.set(cacheKey, field);
      } else {
        stats.misses++;
        field = buildField(startKey, topo);
        stats.fieldsBuilt++;
        stats.buildMs += performance.now() - tBuild0;
        stats.lastBuildMs = performance.now() - tBuild0;
        cache.set(cacheKey, field);
        while (cache.size > maxFields) {
          const oldest = cache.keys().next().value;
          cache.delete(oldest);
          stats.evictions++;
        }
      }

      const tQuery0 = performance.now();
      let bestKey = -1;
      let bestRank = Infinity;
      for (const key of normalized.goals.keys()) {
        const rank = field.rank[key];
        if (rank >= 0 && rank < bestRank) {
          bestRank = rank;
          bestKey = key;
        }
      }
      if (bestKey < 0) {
        stats.queryMs += performance.now() - tQuery0;
        return null;
      }
      const goal = normalized.goals.get(bestKey);
      const result = {
        ...goal,
        path: reconstruct(field, bestKey),
        pathCost: field.dist[bestKey]
      };
      stats.queryMs += performance.now() - tQuery0;
      stats.lastQueryMs = performance.now() - tQuery0;
      return result;
    }

    // B：固定候选集合的反向多源 Dijkstra。
    // 原边 u->v 的代价是进入 v 的 travelCost(v)；反向从 v 到 u 时，
    // 松弛代价仍是 travelCost(v)，不是 travelCost(u)。
    function buildReverseField(candidates) {
      const normalized = normalizeGoals(candidates);
      const N = GRID_W * GRID_H;
      const dist = new Float64Array(N).fill(Infinity);
      const next = new Int32Array(N).fill(-1);
      const goalOf = new Int32Array(N).fill(-1);
      const ambiguous = new Uint8Array(N);
      const closed = new Uint8Array(N);
      const open = pathOpenQueue('g');
      const goalKeys = [];
      const goalSet = new Set();
      for (const key of normalized.goals.keys()) {
        goalKeys.push(key);
        goalSet.add(key);
        dist[key] = 0;
        goalOf[key] = key;
        open.push({ x: key % GRID_W, z: Math.floor(key / GRID_W), g: 0 });
      }
      while (open.length) {
        const cur = open.shift();
        const ck = cur.z * GRID_W + cur.x;
        if (closed[ck]) continue;
        closed[ck] = 1;
        const enterCost = travelCost(grid[ck]);
        for (let d = 0; d < 4; d++) {
          const x = cur.x + (d === 0 ? 1 : d === 1 ? -1 : 0);
          const z = cur.z + (d === 2 ? 1 : d === 3 ? -1 : 0);
          if (x < 0 || z < 0 || x >= GRID_W || z >= GRID_H) continue;
          const uk = z * GRID_W + x;
          if (!walkable(x, z)) continue;
          const ng = cur.g + enterCost;
          if (ng < dist[uk]) {
            dist[uk] = ng;
            next[uk] = ck;
            goalOf[uk] = goalOf[ck];
            open.push({ x, z, g: ng });
          } else if (ng === dist[uk] && Number.isFinite(dist[uk])) {
            // 存在等代价替代父边/目标；不能证明与前向 Dijkstra 的 tie 完全一致。
            ambiguous[uk] = 1;
          }
        }
      }
      stats.reverseBuilt++;
      return {
        dist, next, goalOf, ambiguous, goalKeys, goalSet,
        goals: normalized.goals,
        bytes: N * 17
      };
    }

    function reversePath(field, startKey) {
      const path = [];
      let cur = startKey;
      let guard = 0;
      while (cur >= 0 && guard++ < GRID_W * GRID_H + 2) {
        path.push({
          x: (cur % GRID_W) - HALF_W + 0.5,
          z: Math.floor(cur / GRID_W) - HALF_H + 0.5
        });
        if (field.goalSet.has(cur)) break;
        const parent = field.next[cur];
        if (parent < 0) break;
        cur = parent;
      }
      // next 指向目标方向，因此这里不能再 reverse；源点场的 came 指向起点，才需要 reverse。
      return path;
    }

    function forwardPathCost(path) {
      let cost = 0;
      for (let i = 1; i < path.length; i++) {
        const gx = Math.floor(path[i].x + HALF_W);
        const gz = Math.floor(path[i].z + HALF_H);
        cost += travelCost(grid[gz * GRID_W + gx]);
      }
      return cost;
    }

    function reverseTieRisk(field, startKey) {
      let cur = startKey;
      let guard = 0;
      while (cur >= 0 && guard++ < GRID_W * GRID_H + 2) {
        if (field.ambiguous[cur]) return true;
        if (field.goalSet.has(cur)) break;
        cur = field.next[cur];
      }
      return false;
    }

    function queryReverseRaw(field, v) {
      const start = normalizeStart(v);
      if (!start) return null;
      const startKey = start.z * GRID_W + start.x;
      if (!Number.isFinite(field.dist[startKey])) return null;
      const goalKey = field.goalOf[startKey];
      const goal = field.goals.get(goalKey);
      if (!goal) return null;
      const path = reversePath(field, startKey);
      return {
        ...goal,
        path,
        // 反向 dist 的累加顺序与前向不同；输出前按前向进入边顺序重算，
        // 仅在路径几何本身与前向一致时才可能逐位相等。
        pathCost: forwardPathCost(path),
        _reverseDist: field.dist[startKey],
        _goalKey: goalKey
      };
    }

    function queryReverseSafe(field, v, options) {
      const start = normalizeStart(v);
      // 现有 reverseTieRisk 只能发现反向松弛中显式出现的等代价边，不能证明
      // 前向 Dijkstra 的全局 heap/插入顺序。默认保守回退；experimental=true
      // 仅用于测量“看似无歧义”的原始反向结果，不代表可进入生产。
      if (options?.experimental && start && !reverseTieRisk(field, start.z * GRID_W + start.x)) {
        stats.reverseSafeHits++;
        return queryReverseRaw(field, v);
      }
      stats.reverseFallback++;
      return originalReachableApproach(v, [...field.goals.values()]);
    }

    return {
      querySource,
      buildReverseField,
      queryReverseRaw,
      queryReverseSafe,
      stats,
      cacheSize: () => cache.size,
      resetStats: () => {
        for (const k of Object.keys(stats)) stats[k] = 0;
      },
      invalidate: () => { cache.clear(); edgeRevision++; }
    };
  }

  p2.__p4 = makeSourceFieldRuntime();
  globalThis.__p4 = p2.__p4;
})();
`;

export function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function wxOf(sim, x) { return x - sim.HALF_W + 0.5; }
export function wzOf(sim, z) { return z - sim.HALF_Z + 0.5; }

export function normalizeResult(ap) {
  if (ap == null) return null;
  return {
    x: ap.x,
    z: ap.z,
    pathCost: ap.pathCost,
    path: (ap.path || []).map(p => ({ x: p.x, z: p.z })),
    key: ap.key ?? null,
    id: ap.id ?? null,
    store: ap.store ?? null,
    extra: Number(ap.extra) || 0
  };
}

export function pathGeometryEqual(a, b) {
  if (a == null || b == null) return a == null && b == null;
  if (a.x !== b.x || a.z !== b.z) return false;
  if ((a.path || []).length !== (b.path || []).length) return false;
  for (let i = 0; i < a.path.length; i++) {
    if (a.path[i].x !== b.path[i].x || a.path[i].z !== b.path[i].z) return false;
  }
  return true;
}

export function costUlpDifference(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.abs(a - b);
}

export function sameResult(a, b) {
  const na = normalizeResult(a);
  const nb = normalizeResult(b);
  if (na === null || nb === null) return na === nb;
  if (na.x !== nb.x || na.z !== nb.z || na.pathCost !== nb.pathCost) return false;
  if (na.key !== nb.key || na.id !== nb.id || na.extra !== nb.extra) return false;
  if (JSON.stringify(na.store) !== JSON.stringify(nb.store)) return false;
  return pathGeometryEqual(na, nb);
}

export function randomMap(sim, rng) {
  const W = sim.GRID_W, H = sim.GRID_H;
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const t = sim.grid[z * W + x];
      if (!t) continue;
      t.build = null;
      t.road = false;
      t.roadStone = false;
      t.bridge = false;
      t.type = 'grass';
      const r = rng();
      if (r < 0.10) {
        t.type = 'water';
        t.bridge = rng() < 0.22;
      } else if (r < 0.18) {
        t.type = 'rock';
      } else if (r < 0.30) {
        t.road = true;
        t.roadStone = rng() < 0.35;
      } else if (r < 0.35) {
        // 已完工且带 walkCost 的农田/耕地：可走，但进入代价 1.6。
        t.build = { type: rng() < 0.5 ? 'farm' : 'plot', progress: 1 };
      } else if (r < 0.40) {
        // 非巷道完工建筑：occupied，且 travelCost 不使用 walkCost。
        t.build = { type: 'house', progress: 1 };
      }
    }
  }
  sim.invalidateWalkConnectivity('p4-random-map');
}

export function randomStart(sim, rng) {
  const W = sim.GRID_W, H = sim.GRID_H;
  const x = Math.floor(rng() * (W + 4)) - 2;
  const z = Math.floor(rng() * (H + 4)) - 2;
  return { x: wxOf(sim, x), z: wzOf(sim, z), cellX: x, cellZ: z };
}

export function randomCandidates(sim, rng, count = 80) {
  const W = sim.GRID_W, H = sim.GRID_H;
  const out = [];
  for (let i = 0; i < count; i++) {
    const outside = rng() < 0.08;
    const x = outside ? Math.floor(rng() * (W + 4)) - 2 : Math.floor(rng() * W);
    const z = outside ? Math.floor(rng() * (H + 4)) - 2 : Math.floor(rng() * H);
    out.push({
      x: wxOf(sim, x), z: wzOf(sim, z),
      key: `${x},${z}#${i}`, id: i,
      extra: rng() < 0.3 ? Math.floor(rng() * 5) : 0,
      reject: rng() < 0.12,
      store: rng() < 0.18 ? { kind: 'lot', amount: Math.floor(rng() * 10) } : null
    });
    if (rng() < 0.10) {
      const dup = { ...out.at(-1), key: `${x},${z}#dup`, id: `dup-${i}` };
      out.push(dup);
    }
  }
  return out;
}

function bootP4(size = 64, seed = 20270102) {
  return bootGame(seed, {
    tutorial: false,
    search: `?new=1&seed=${seed}&size=${size}&tutorial=0`,
    sourcePatch: (source) => source.replace(/WORLD_MAX_SIZE\s*=\s*36/, `WORLD_MAX_SIZE=${size}`),
    experimentPatch: P4_RUNTIME_SOURCE
  });
}

async function runRandom(queries, size = 64) {
  const sim = bootP4(size).sim;
  const rng = mulberry32(0x5034);
  const failures = [];
  const stats = {
    queries: 0, plain: 0, filtered: 0, site: 0,
    legacyCompared: 0, cacheHits: 0, cacheMisses: 0,
    reverseRaw: 0, reverseExact: 0, reverseCostUlpOnly: 0,
    reverseGeometryMismatch: 0, reverseGoalMismatch: 0, reverseSafeFallback: 0,
    maps: 0, starts: 0, candidateTotal: 0, pathLengthSum: 0,
    reverseCostUlpMax: 0, reverseGeometryExamples: []
  };
  const mapCount = Math.ceil(queries / 40);
  let qIndex = 0;
  for (let map = 0; map < mapCount && qIndex < queries; map++) {
    randomMap(sim, rng);
    stats.maps++;
    for (let group = 0; group < 40 && qIndex < queries; group++) {
      const candidates = randomCandidates(sim, rng, 30 + Math.floor(rng() * 90));
      const v = randomStart(sim, rng);
      stats.starts++;
      stats.candidateTotal += candidates.length;
      const useAccept = rng() < 0.35;
      const useExtra = rng() < 0.35;
      const accept = useAccept ? ap => !ap.reject : null;
      const extra = useExtra ? ap => Number(ap.extra) || 0 : null;
      const useSite = rng() < 0.12;
      let site = null;
      let siteTiles = [];
      if (useSite) {
        site = { id: `p4-site-${map}-${qIndex}`, type: 'house' };
        const sx = 2 + Math.floor(rng() * (sim.GRID_W - 5));
        const sz = 2 + Math.floor(rng() * (sim.GRID_H - 5));
        for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) {
          const x = sx + dx, z = sz + dz;
          const t = sim.grid[z * sim.GRID_W + x];
          if (!t) continue;
          t.type = 'grass';
          t.bridge = false;
          t.road = false;
          t.roadStone = false;
          t.build = site;
          siteTiles.push(t);
          candidates.push({ x: t.wx, z: t.wz, key: `site-${x},${z}`, id: `site-${x}-${z}` });
        }
        sim.invalidateWalkConnectivity('p4-site-fixture');
      }
      const p4Options = { accept, extraCostOf: extra, site };

      let actual;
      try {
        actual = sim.reachableApproach(v, candidates, site, accept, extra);
      } catch (e) {
        failures.push({ kind: 'oracle-throw', map, qIndex, error: String(e?.stack || e) });
        break;
      }
      const cached = sim.p2.__p4.querySource(v, candidates, p4Options);
      stats.queries++;
      if (site) stats.site++;
      if (accept || extra) stats.filtered++; else stats.plain++;
      if (!sameResult(actual, cached)) {
        failures.push({
          kind: 'cached-vs-default', map, qIndex,
          v: { x: v.x, z: v.z }, candidates: candidates.slice(0, 20),
          actual: normalizeResult(actual), cached: normalizeResult(cached)
        });
        if (failures.length >= 5) break;
      }

      let legacy;
      if (site) {
        // site!==null 在外层无条件进入 legacy；不再切换 R3 开关制造额外状态序列。
        legacy = actual;
      } else {
        // 旧实现（关闭 R3 剪枝）独立对拍；plain 时 P4 不应回退，filter 时应与 legacy 一致。
        sim.p2.reachability.setPruneDisabled(true);
        try {
          legacy = sim.reachableApproach(v, candidates, null, accept, extra);
        } finally {
          sim.p2.reachability.setPruneDisabled(false);
        }
        stats.legacyCompared++;
        if (!sameResult(actual, legacy)) {
          failures.push({
            kind: 'default-vs-legacy', map, qIndex,
            actual: normalizeResult(actual), legacy: normalizeResult(legacy)
          });
          if (failures.length >= 5) break;
        }
      }

      if (!accept && !extra && !site) {
        const cachedLegacy = sim.p2.__p4.querySource(v, candidates, {});
        if (!sameResult(cachedLegacy, legacy)) {
          failures.push({
            kind: 'cached-vs-legacy', map, qIndex,
            cached: normalizeResult(cachedLegacy), legacy: normalizeResult(legacy)
          });
          if (failures.length >= 5) break;
        }
      }

      if (actual?.path?.length) stats.pathLengthSum += actual.path.length;
      if (useSite) {
        for (const t of siteTiles) t.build = null;
        sim.invalidateWalkConnectivity('p4-site-cleanup');
      }
      qIndex++;
    }
    if (failures.length) break;
  }

  // B 原型：固定目标集的反向场。原始反向场允许在等代价 tie/浮点累加顺序上不同；
  // 默认 safe 不使用反向结果，直接回退原算法，因此必须逐字段一致。
  const reverseCases = Math.min(1200, queries);
  const reverseRng = mulberry32(0xB011);
  for (let i = 0; i < reverseCases; i++) {
    if (i % 25 === 0) randomMap(sim, reverseRng);
    const candidates = randomCandidates(sim, reverseRng, 20 + Math.floor(reverseRng() * 80));
    const field = sim.p2.__p4.buildReverseField(candidates);
    const v = randomStart(sim, reverseRng);
    const oracle = sim.reachableApproach(v, candidates);
    const raw = sim.p2.__p4.queryReverseRaw(field, v);
    const safe = sim.p2.__p4.queryReverseSafe(field, v);
    stats.reverseRaw++;
    if (sameResult(oracle, raw)) {
      stats.reverseExact++;
    } else {
      const geometrySame = pathGeometryEqual(oracle, raw);
      const goalSame = oracle?.x === raw?.x && oracle?.z === raw?.z;
      const ulp = costUlpDifference(oracle?.pathCost, raw?.pathCost);
      if (geometrySame && goalSame && ulp != null && ulp <= 1e-10) {
        stats.reverseCostUlpOnly++;
        stats.reverseCostUlpMax = Math.max(stats.reverseCostUlpMax, ulp);
      } else {
        if (!goalSame) stats.reverseGoalMismatch++;
        if (!geometrySame) stats.reverseGeometryMismatch++;
        if (stats.reverseGeometryExamples.length < 5) {
          stats.reverseGeometryExamples.push({
            i,
            oracle: normalizeResult(oracle),
            raw: normalizeResult(raw),
            reverseDist: raw?._reverseDist ?? null
          });
        }
      }
    }
    if (!sameResult(oracle, safe)) {
      failures.push({
        kind: 'reverse-safe-mismatch', i,
        oracle: normalizeResult(oracle), safe: normalizeResult(safe)
      });
      if (failures.length >= 5) break;
    }
    stats.reverseSafeFallback++;
  }
  const p4stats = sim.p2.__p4.stats;
  stats.cacheHits = p4stats.hits;
  stats.cacheMisses = p4stats.misses;
  stats.p4 = p4stats;
  stats.averageCandidates = stats.candidateTotal / Math.max(1, stats.queries);
  stats.averagePathLength = stats.pathLengthSum / Math.max(1, stats.queries);
  return { ok: failures.length === 0, stats, failures, reverseCases };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

async function runBench(size = 128, rounds = 3) {
  const sim = bootP4(size, 4242).sim;
  const rng = mulberry32(0x4242);
  randomMap(sim, rng);
  const W = sim.GRID_W, H = sim.GRID_H;
  const starts = [];
  for (let i = 0; i < 24; i++) starts.push(randomStart(sim, rng));

  const batches = [];
  for (let s = 0; s < starts.length; s++) {
    const sets = [];
    for (let q = 0; q < 20; q++) sets.push(randomCandidates(sim, rng, 32 + Math.floor(rng() * 80)));
    batches.push({ start: starts[s], sets });
  }

  // Warmup + measure direct original calls.
  const directMs = [];
  const cachedMs = [];
  const firstBuildMs = [];
  const cachedQueryMs = [];
  const pathLengths = [];
  for (let round = 0; round < rounds; round++) {
    let t0 = performance.now();
    for (const b of batches) for (const candidates of b.sets) {
      const r = sim.reachableApproach(b.start, candidates);
      if (r?.path?.length) pathLengths.push(r.path.length);
    }
    directMs.push(performance.now() - t0);

    sim.p2.__p4.invalidate();
    t0 = performance.now();
    for (const b of batches) {
      for (let qi = 0; qi < b.sets.length; qi++) {
        const r = sim.p2.__p4.querySource(b.start, b.sets[qi]);
        if (qi === 0) firstBuildMs.push(sim.p2.__p4.stats.lastBuildMs);
        else cachedQueryMs.push(sim.p2.__p4.stats.lastQueryMs);
        if (r?.path?.length) pathLengths.push(r.path.length);
      }
    }
    cachedMs.push(performance.now() - t0);
  }

  // Reverse field benchmark: one fixed goal set, many starts.
  const goals = randomCandidates(sim, rng, 96);
  const reverseBuilds = [];
  const reverseQueryMs = [];
  for (let round = 0; round < rounds; round++) {
    const t0 = performance.now();
    const field = sim.p2.__p4.buildReverseField(goals);
    reverseBuilds.push(performance.now() - t0);
    for (const v of starts) {
      const q0 = performance.now();
      sim.p2.__p4.queryReverseSafe(field, v);
      reverseQueryMs.push(performance.now() - q0);
    }
  }

  const N = W * H;
  return {
    size, mapCells: N,
    rounds,
    queries: starts.length * 20 * rounds,
    directMs: directMs.map(x => +x.toFixed(2)),
    cachedMs: cachedMs.map(x => +x.toFixed(2)),
    directPerQueryMs: +(directMs.reduce((a, b) => a + b, 0) / (rounds * starts.length * 20)).toFixed(4),
    cachedPerQueryMs: +(cachedMs.reduce((a, b) => a + b, 0) / (rounds * starts.length * 20)).toFixed(4),
    firstFieldBuildMsMedian: +percentile(firstBuildMs.sort((a, b) => a - b), 0.5).toFixed(3),
    cachedQueryMsMedian: +percentile(cachedQueryMs.sort((a, b) => a - b), 0.5).toFixed(4),
    reverseBuildMsMedian: +percentile(reverseBuilds.sort((a, b) => a - b), 0.5).toFixed(3),
    reverseQueryMsMedian: +percentile(reverseQueryMs.sort((a, b) => a - b), 0.5).toFixed(4),
    averagePathLength: +(pathLengths.reduce((a, b) => a + b, 0) / pathLengths.length).toFixed(2),
    sourceFieldBytes: N * 16,
    sourceFieldKiB: +(N * 16 / 1024).toFixed(1),
    reverseFieldBytes: N * 17,
    reverseFieldKiB: +(N * 17 / 1024).toFixed(1),
    lruFields: 16,
    maxSourceMemoryKiB: +(N * 16 * 16 / 1024).toFixed(1),
    p4Stats: sim.p2.__p4.stats
  };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.find(a => a.startsWith('--mode='))?.split('=')[1] || 'all';
  const queries = Number(args.find(a => a.startsWith('--queries='))?.split('=')[1] || 4000);
  const out = args.find(a => a.startsWith('--out='))?.split('=')[1] ||
    path.join(ROOT, 'experiments/fixtures/perf-p4-2027-01-02/result.json');
  const result = { generatedAt: new Date().toISOString(), mode };
  if (mode === 'random' || mode === 'all') {
    result.random = await runRandom(queries);
  }
  if (mode === 'bench' || mode === 'all') {
    result.bench64 = await runBench(64, 2);
    result.bench128 = await runBench(128, 2);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (result.random && !result.random.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e); process.exit(1); });
}
