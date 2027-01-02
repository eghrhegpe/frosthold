#!/usr/bin/env node
// P4 真实查询形状采集：只包装观测，不改变可达性结果。
//
// 用法：
//   node experiments/perf/p4-query-shape.mjs --size=128 --pops=1000 --seconds=2 \
//     --staff=raised --out=experiments/fixtures/perf-p4-2027-01-02/shape-1000-128-raised-2s.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../game-api.mjs';
import { buildPressureTown, completeAllBuildings, makeBootSource, runTicks } from './r6-fixture-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

const SHAPE_PATCH = `
(function () {
  if (globalThis.__p4ShapeInstalled) return;
  globalThis.__p4ShapeInstalled = true;
  const records = [];
  let invalidations = 0;
  const original = reachableApproach;
  const originalInvalidate = invalidateWalkConnectivity;
  invalidateWalkConnectivity = function () {
    invalidations++;
    return originalInvalidate.apply(this, arguments);
  };
  reachableApproach = function (v, candidates, site, accept, extraCostOf) {
    const result = original.apply(this, arguments);
    let startKey = null;
    try {
      const rawX = Math.max(0, Math.min(GRID_W - 1, Math.floor(v.x + HALF_W)));
      const rawZ = Math.max(0, Math.min(GRID_H - 1, Math.floor(v.z + HALF_H)));
      const start = nearestWalkableCell(rawX, rawZ);
      if (start) startKey = start.z * GRID_W + start.x;
    } catch (_) {}
    records.push({
      t: Number(gameTime.toFixed(4)),
      epoch: Number(walkConnectivityEpoch) || 0,
      start: startKey,
      raw: Math.floor(v.x + HALF_W) + ',' + Math.floor(v.z + HALF_H),
      id: v && (v.id != null ? v.id : (v.villagerId != null ? v.villagerId : v.name)) || null,
      candidates: Array.isArray(candidates) ? candidates.length : 0,
      site: site ? 1 : 0,
      accept: accept ? 1 : 0,
      extra: extraCostOf ? 1 : 0,
      disabled: p2.reachability && p2.reachability.isDisabled && p2.reachability.isDisabled() ? 1 : 0,
      ok: result ? 1 : 0,
      path: result?.path?.length || 0,
      cost: result?.pathCost ?? null
    });
    return result;
  };
  const shapeApi = { records, get invalidations() { return invalidations; } };
  globalThis.__p4Shape = shapeApi;
  if (typeof p2 !== 'undefined') p2.__p4Shape = shapeApi;
})();
`;

function parseArgs(argv) {
  const out = {};
  for (const a of argv.slice(2)) {
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    const k = a.slice(2, eq < 0 ? a.length : eq);
    const v = eq < 0 ? true : a.slice(eq + 1);
    out[k] = v;
  }
  return out;
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function percentileMap(values) {
  const s = [...values].sort((a, b) => a - b);
  return {
    p50: +quantile(s, 0.5).toFixed(3),
    p90: +quantile(s, 0.9).toFixed(3),
    p95: +quantile(s, 0.95).toFixed(3),
    max: s.at(-1) ?? 0,
    avg: +(values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)).toFixed(3)
  };
}

function aggregate(records, invalidations, params) {
  const eligible = records.filter(r => !r.site && !r.accept && !r.extra && !r.disabled);
  const strictGroups = new Map();
  const epochGroups = new Map();
  const villagerTickGroups = new Map();
  const startTickCalls = new Map();
  let nullResults = 0;
  for (const r of eligible) {
    if (!r.ok) nullResults++;
    const strictKey = `${r.t}|${r.start}`;
    const epochKey = `${r.epoch}|${r.start}`;
    strictGroups.set(strictKey, (strictGroups.get(strictKey) || 0) + 1);
    epochGroups.set(epochKey, (epochGroups.get(epochKey) || 0) + 1);
    if (r.id != null) {
      const vk = `${r.t}|${r.id}`;
      villagerTickGroups.set(vk, (villagerTickGroups.get(vk) || 0) + 1);
    }
    const sk = `${r.t}|${r.start}`;
    startTickCalls.set(sk, (startTickCalls.get(sk) || 0) + 1);
  }
  const repeatDistribution = (groups) => {
    const dist = {};
    let repeatedCalls = 0;
    let max = 0;
    for (const count of groups.values()) {
      dist[count] = (dist[count] || 0) + 1;
      max = Math.max(max, count);
      if (count > 1) repeatedCalls += count;
    }
    return {
      keys: groups.size,
      maxCallsPerKey: max,
      repeatedCalls,
      repeatedKeyCount: Object.entries(dist).filter(([n]) => Number(n) > 1).reduce((s, [, c]) => s + c, 0),
      distribution: Object.fromEntries(Object.entries(dist).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => [k, v]))
    };
  };
  const strict = repeatDistribution(strictGroups);
  const crossTick = repeatDistribution(epochGroups);
  const byVillagerTick = repeatDistribution(villagerTickGroups);
  const candidateCounts = percentileMap(eligible.map(r => r.candidates));
  const pathLengths = percentileMap(eligible.filter(r => r.path > 0).map(r => r.path));
  const costs = percentileMap(eligible.filter(r => r.cost != null).map(r => r.cost));
  const bySecond = new Map();
  for (const r of records) {
    const sec = Math.floor(r.t);
    const e = bySecond.get(sec) || { calls: 0, eligible: 0, site: 0, accept: 0, extra: 0, null: 0 };
    e.calls++;
    if (!r.site && !r.accept && !r.extra && !r.disabled) e.eligible++;
    if (r.site) e.site++;
    if (r.accept) e.accept++;
    if (r.extra) e.extra++;
    if (!r.ok) e.null++;
    bySecond.set(sec, e);
  }
  const N = params.size * params.size;
  return {
    params,
    totalCalls: records.length,
    eligiblePlainCalls: eligible.length,
    siteCalls: records.filter(r => r.site).length,
    acceptCalls: records.filter(r => r.accept).length,
    extraCalls: records.filter(r => r.extra).length,
    disabledCalls: records.filter(r => r.disabled).length,
    nullResults,
    invalidations,
    strictSameTickStart: strict,
    crossTickSameEpochStart: crossTick,
    sameVillagerSameTick: byVillagerTick,
    theoreticalStrictFieldBuilds: strict.keys,
    theoreticalStrictCacheHits: Math.max(0, eligible.length - strict.keys),
    theoreticalStrictCompression: +(1 - strict.keys / Math.max(1, eligible.length)).toFixed(4),
    theoreticalCrossTickFieldBuilds: crossTick.keys,
    theoreticalCrossTickCacheHits: Math.max(0, eligible.length - crossTick.keys),
    theoreticalCrossTickCompression: +(1 - crossTick.keys / Math.max(1, eligible.length)).toFixed(4),
    candidateCounts,
    pathLengths,
    pathCosts: costs,
    sourceFieldBytesPerCell: 16,
    sourceFieldKiB: +(N * 16 / 1024).toFixed(1),
    lru16KiB: +(N * 16 * 16 / 1024).toFixed(1),
    bySecond: [...bySecond.entries()].sort((a, b) => a[0] - b[0]).map(([second, v]) => ({ second, ...v })),
    sample: records.slice(0, 200)
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const size = Number(args.size ?? 128);
  const pops = Number(args.pops ?? 1000);
  const seconds = Number(args.seconds ?? 2);
  const staff = String(args.staff ?? 'raised');
  const out = args.out ? path.resolve(ROOT, args.out) : path.join(ROOT, 'experiments/fixtures/perf-p4-2027-01-02/shape.json');

  const boot = bootGame(77, {
    tutorial: false,
    search: `?new=1&seed=77&size=${size}&tutorial=0`,
    sourcePatch: makeBootSource({ size }),
    experimentPatch: SHAPE_PATCH
  });
  const sim = boot.sim;
  const town = buildPressureTown(sim, pops, staff, { resources: 'pressure' });
  completeAllBuildings(sim);
  const metrics = runTicks(sim, seconds);
  const shape = sim.p2.__p4Shape;
  const summary = aggregate(shape.records, shape.invalidations, { size, pops, seconds, staff });
  const result = {
    generatedAt: new Date().toISOString(),
    town: { counts: town.counts, placed: town.placed, perJobSlots: town.perJobSlots },
    metrics,
    summary
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ summary, metrics }, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
