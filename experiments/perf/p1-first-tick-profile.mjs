#!/usr/bin/env node
// P1: 1000 人 / 128² / raised / seed77 首 tick 的 Inspector CPU profile。
//
// 建镇与 setup 逐行沿用 idle-retry-probe.mjs（R6 S6 的实际入口）：
// seedBuild 放置、raised staffLimit、spawnVillager、压力库存；completeAll=0。
// 本脚本只做实验观测，不修改 src/ 生产逻辑，也不改变经济规则/配方/岗位优先级。
//
// 用法：
//   node experiments/perf/p1-first-tick-profile.mjs \
//     --profile=experiments/fixtures/perf-p1-2027-01-02/first-tick.cpuprofile \
//     --out=experiments/fixtures/perf-p1-2027-01-02/run-profile.json
//   node experiments/perf/p1-first-tick-profile.mjs \
//     --out=.../run-no-profile.json
//   node experiments/perf/p1-first-tick-profile.mjs --cache-off --ticks=1 \
//     --out=.../run-cache-off.json

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import inspector from 'node:inspector';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../game-api.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const DT = 0.05;

function parseArgs(argv) {
  const args = {};
  for (const token of argv.slice(2)) {
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    const key = eq < 0 ? token.slice(2) : token.slice(2, eq);
    const value = eq < 0 ? true : token.slice(eq + 1);
    args[key] = value;
  }
  return args;
}
const args = parseArgs(process.argv);
const num = (key, fallback) => {
  const n = Number(args[key]);
  return Number.isFinite(n) ? n : fallback;
};
const seed = num('seed', 77);
const size = num('size', 128);
const pops = num('pops', 1000);
const staffMode = String(args.staff || 'raised');
const seconds = num('seconds', 2);
const ticksArg = args.ticks == null ? Math.round(seconds / DT) : Math.max(1, Math.round(num('ticks', 40)));
const flag = (value) => value === true || value === '1' || value === 'true';
const completeAll = flag(args['complete-all']) || flag(args.completeAll);
const cacheOff = flag(args['cache-off']) || flag(args.cacheOff);
const forestOff = flag(args['forest-off']) || flag(args.forestOff);
const profilePath = args.profile ? path.resolve(ROOT, String(args.profile)) : null;
const outPath = args.out ? path.resolve(ROOT, String(args.out)) : null;
const sampleInterval = num('sample-interval', 200);
const label = String(args.label || (profilePath ? 'profile' : 'no-profile'));

if (!['default', 'raised'].includes(staffMode)) throw new Error('--staff must be default or raised');
if (!Number.isInteger(size) || size < 36) throw new Error('--size must be integer >= 36');

function patchWorldSize(source) {
  return source.replace('WORLD_MAX_SIZE=36', `WORLD_MAX_SIZE=${size}`);
}

// 与 idle-retry-probe.mjs 的 buildTown 保持一致（不使用 r6-fixture 的 pressure
// rawGrain/flour 额外库存；R6 S6 矩阵实际 spawn 的是 idle-retry-probe）。
function buildTown(sim, N, staff) {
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
    house: Math.ceil(N / 3), gather: Math.max(2, Math.ceil(N / 15)), lumber: Math.max(1, Math.ceil(N / 20)),
    woodcutter: Math.max(1, Math.ceil(N / 30)), mine: Math.max(1, Math.ceil(N / 40)), blacksmith: Math.max(1, Math.ceil(N / 45)),
    mill: 1, bakery: 1, granary: Math.max(2, Math.ceil(N / 100)), barn: Math.max(1, Math.ceil(N / 150)),
  };
  const jobTypes = new Set(['gather', 'lumber', 'woodcutter', 'mine', 'blacksmith', 'mill', 'bakery']);
  const totalJobBuildings = Object.entries(counts).filter(([t]) => jobTypes.has(t)).reduce((n, [, v]) => n + v, 0);
  const perJobSlots = Math.max(1, Math.ceil(N / totalJobBuildings) + 3);
  const placed = {}, limited = {};
  let totalBuildings = 0, defaultJobSlots = 0;
  for (const [type, n] of Object.entries(counts)) {
    placed[type] = 0;
    for (let i = 0; i < n; i++) {
      const s = findSpot();
      if (!s) { limited[type] = (limited[type] || 0) + 1; continue; }
      sim.seedBuild(type, s[0], s[1]);
      const b = sim.buildings.at(-1);
      if (jobTypes.has(type)) {
        if (Number.isFinite(Number(b.staffLimit))) defaultJobSlots += Number(b.staffLimit);
        if (staff === 'raised') b.staffLimit = perJobSlots;
      }
      placed[type]++; totalBuildings++;
    }
  }
  while (sim.villagers.length < N) sim.spawnVillager();
  Object.assign(sim.resources, {food: 1e6, wood: 1e4, stone: 1e4, tools: 100, firewood: 1e4});
  return {counts, placed, limited, totalBuildings, perJobSlots, defaultJobSlots, staffMode: staff,
    grid: {w: GW, h: GH}, trees: sim.treeRecords?.length ?? null, initialBuildings: sim.buildings.length, population: sim.villagers.length};
}

// 仅做调用计数。嵌套 performance.now 只用于辅助解释，不用于独占时间结论。
const P1_HOOK = `
;(function(){
  if (globalThis.__p1Stats) return;
  const S = globalThis.__p1Stats = {
    calls: {
      stepWorld: 0, stepVillagers: 0, assignIdle: 0, assignIdleOk: 0, assignIdleFail: 0,
      productionCandidates: 0, productionCandidateItems: 0,
      productionQueue: 0, productionQueueNonEmpty: 0, queueJobs: 0,
      queueCandidateIterations: 0, queueComparisons: 0, jobPriority: 0,
      assignProduction: 0, assignProductionOk: 0, assignProductionFail: 0,
      assignFieldBed: 0, assignFarmPost: 0, assignFixedPost: 0,
      reachableApproach: 0, reachableHit: 0, reachableNull: 0, reachableArgCandidates: 0,
      buildingWorkerPruned: 0, buildingWorkerPrunedOk: 0, buildingWorkerPrunedNull: 0,
      buildingApproach: 0, buildingApproachOk: 0, buildingApproachNull: 0,
      buildingAccessCells: 0, buildingAccessCellsItems: 0,
      workSpots: 0, workSpotItems: 0, stationFree: 0, stationFreeOk: 0, stationFreeBlocked: 0,
      sendVillager: 0, sendVillagerOk: 0, sendVillagerFail: 0,
      markDispatchDirty: 0,
      lumberApproach: 0, lumberApproachHit: 0, lumberApproachNull: 0,
      forestryCandidates: 0, forestryPlan: 0, forestryPlanMs: 0, forestMatureIn: 0,
      roleCacheInvalidate: 0, stationIndexReset: 0, jobWorkersPush: 0
    },
    taskOffers: {}, taskOk: {}, taskFail: {},
    firstTick: null, ticks: [],
    note: 'Call counts only. CPU self/inclusive time comes from the Inspector profile; nested timers are not exclusive time.'
  };
  const wrap = (name, fn) => {
    if (typeof fn !== 'function' || fn.__p1Wrapped) return fn;
    const wrapped = function(...args) { return fn.apply(this, args); };
    wrapped.__p1Wrapped = true;
    return wrapped;
  };
  const install = (name, after) => {
    const orig = globalThis[name];
    if (typeof orig !== 'function' || orig.__p1Wrapped) return;
    const wrapped = function(...args) {
      const r = orig.apply(this, args);
      try { after?.(r, args, this); } catch (_) {}
      return r;
    };
    wrapped.__p1Wrapped = true;
    globalThis[name] = wrapped;
  };
  install('stepWorld', () => { S.calls.stepWorld++; });
  install('stepVillagers', () => { S.calls.stepVillagers++; });
  install('assignIdle', (r) => {
    S.calls.assignIdle++;
    if (r) S.calls.assignIdleOk++; else S.calls.assignIdleFail++;
  });
  install('productionCandidates', (r) => {
    S.calls.productionCandidates++;
    S.calls.productionCandidateItems += Array.isArray(r) ? r.length : 0;
  });
  install('productionQueue', (r) => {
    S.calls.productionQueue++;
    if (Array.isArray(r) && r.length) {
      S.calls.productionQueueNonEmpty++;
      S.calls.queueJobs += r.length;
    }
  });
  install('jobPriority', () => { S.calls.jobPriority++; });
  install('assignProduction', (r, args) => {
    S.calls.assignProduction++;
    if (r) {
      S.calls.assignProductionOk++;
      const v = args?.[0];
      if (v?.bed != null) S.calls.assignFieldBed++;
      if (v?.farmPost) S.calls.assignFarmPost++;
      if (v?.post) S.calls.assignFixedPost++;
    } else S.calls.assignProductionFail++;
  });
  install('reachableApproach', (r, args) => {
    S.calls.reachableApproach++;
    const candidates = args?.[1];
    if (Array.isArray(candidates)) S.calls.reachableArgCandidates += candidates.length;
    if (r) S.calls.reachableHit++; else S.calls.reachableNull++;
  });
  install('buildingWorkerApproachPruned', (r) => {
    S.calls.buildingWorkerPruned++;
    if (r) S.calls.buildingWorkerPrunedOk++; else S.calls.buildingWorkerPrunedNull++;
  });
  install('buildingApproach', (r) => {
    S.calls.buildingApproach++;
    if (r) S.calls.buildingApproachOk++; else S.calls.buildingApproachNull++;
  });
  install('buildingAccessCells', (r) => {
    S.calls.buildingAccessCells++;
    S.calls.buildingAccessCellsItems += Array.isArray(r) ? r.length : 0;
  });
  install('workSpots', (r) => {
    S.calls.workSpots++;
    S.calls.workSpotItems += Array.isArray(r) ? r.length : 0;
  });
  install('dispatchStationFree', (r) => {
    S.calls.stationFree++;
    if (r) S.calls.stationFreeOk++; else S.calls.stationFreeBlocked++;
  });
  install('sendVillager', (r) => {
    S.calls.sendVillager++;
    if (r) S.calls.sendVillagerOk++; else S.calls.sendVillagerFail++;
  });
  install('markDispatchDirty', () => { S.calls.markDispatchDirty++; });
  install('lumberApproach', (r) => {
    S.calls.lumberApproach++;
    if (r) S.calls.lumberApproachHit++; else S.calls.lumberApproachNull++;
  });
  install('forestryCandidates', () => { S.calls.forestryCandidates++; });
  const forestryPlanOrig = globalThis.forestryPlan;
  if (typeof forestryPlanOrig === 'function' && !forestryPlanOrig.__p1Timed) {
    const wrappedForestryPlan = function(...args) {
      const t0 = performance.now();
      try { return forestryPlanOrig.apply(this, args); }
      finally { S.calls.forestryPlanMs += performance.now() - t0; S.calls.forestryPlan++; }
    };
    wrappedForestryPlan.__p1Timed = true;
    globalThis.forestryPlan = wrappedForestryPlan;
  }
  install('forestMatureIn', () => { S.calls.forestMatureIn++; });

  if (typeof taskOffers === 'object' && taskOffers) {
    for (const key of Object.keys(taskOffers)) {
      const orig = taskOffers[key];
      if (typeof orig !== 'function' || orig.__p1Wrapped) continue;
      const wrapped = function(...args) {
        const r = orig.apply(this, args);
        S.taskOffers[key] = (S.taskOffers[key] || 0) + 1;
        if (r) S.taskOk[key] = (S.taskOk[key] || 0) + 1;
        else S.taskFail[key] = (S.taskFail[key] || 0) + 1;
        return r;
      };
      wrapped.__p1Wrapped = true;
      taskOffers[key] = wrapped;
    }
  }
  if (typeof p2 !== 'undefined' && p2) p2.__p1Stats = S;
})();
`;

// 精确插入两个候选评分计数。锚点在当前构建中唯一；若源码漂移，脚本直接失败，
// 不静默把计数缺失误报为 0。
function instrumentSource(source) {
  let out = source;
  const loopAnchor = 'for(const c of candidates){';
  const loopReplacement = `for(const c of candidates){ if(typeof __p1Stats!=='undefined'&&__p1Stats)__p1Stats.calls.queueCandidateIterations++;`;
  if (!out.includes(loopAnchor)) throw new Error('productionQueue candidate loop anchor not found');
  out = out.replace(loopAnchor, loopReplacement);

  const sortAnchor = 'return jobs.sort((a,b)=>b.rank-a.rank||a.d-b.d);';
  const sortReplacement = `return jobs.sort((a,b)=>{ if(typeof __p1Stats!=='undefined'&&__p1Stats)__p1Stats.calls.queueComparisons++; return b.rank-a.rank||a.d-b.d; });`;
  if (!out.includes(sortAnchor)) throw new Error('productionQueue sort anchor not found');
  out = out.replace(sortAnchor, sortReplacement);

  const workersAnchor = 'job.workers.push(v);';
  if (!out.includes(workersAnchor)) throw new Error('job.workers.push anchor not found');
  out = out.replace(workersAnchor, `if(typeof __p1Stats!=='undefined'&&__p1Stats)__p1Stats.calls.jobWorkersPush++;
  ${workersAnchor}`);

  const roleInvalidateAnchor = "if (_dispatchReadCache) _dispatchReadCache.delete('productionRoleCounts');";
  if (!out.includes(roleInvalidateAnchor)) throw new Error('productionRoleCounts invalidation anchor not found');
  out = out.replace(roleInvalidateAnchor, `if(typeof __p1Stats!=='undefined'&&__p1Stats)__p1Stats.calls.roleCacheInvalidate++;
  ${roleInvalidateAnchor}`);

  const stationResetAnchor = "function resetWorkStationIndex(reason='topology'){\n workStationIndex=null;";
  if (!out.includes(stationResetAnchor)) throw new Error('resetWorkStationIndex anchor not found');
  out = out.replace(stationResetAnchor, `function resetWorkStationIndex(reason='topology'){
 if(typeof __p1Stats!=='undefined'&&__p1Stats)__p1Stats.calls.stationIndexReset++;
 workStationIndex=null;`);

  return out;
}

function mapDiff(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const result = {};
  for (const k of keys) result[k] = (after?.[k] || 0) - (before?.[k] || 0);
  return result;
}

function scalarSnapshot(sim) {
  const S = sim.p2.__p1Stats;
  const cloneStats = (value) => value == null ? null : structuredClone(value);
  return {
    calls: structuredClone(S.calls),
    taskOffers: structuredClone(S.taskOffers),
    taskOk: structuredClone(S.taskOk),
    taskFail: structuredClone(S.taskFail),
    cache: cloneStats(sim.p2.dispatchCache?.stats?.()),
    reachability: cloneStats(sim.p2.reachability?.stats?.()),
    forestry: cloneStats(sim.p2.forestry?.stats),
    jobPrune: cloneStats(sim.p2.jobPrune?.stats?.()),
    idleTaskFacts: cloneStats(sim.p2.idleTaskFacts?.stats?.()),
  };
}

function deltaScalar(before, after) {
  const out = {};
  const groups = ['calls', 'taskOffers', 'taskOk', 'taskFail'];
  for (const group of groups) {
    out[group] = {};
    const keys = new Set([...Object.keys(before[group] || {}), ...Object.keys(after[group] || {})]);
    for (const k of keys) out[group][k] = (after[group]?.[k] || 0) - (before[group]?.[k] || 0);
  }
  if (before.cache && after.cache) {
    out.cache = {
      dirtyCalls: after.cache.dirtyCalls - before.cache.dirtyCalls,
      dirtyActiveCalls: after.cache.dirtyActiveCalls - before.cache.dirtyActiveCalls,
      memoHits: after.cache.memoHits - before.cache.memoHits,
      memoMisses: after.cache.memoMisses - before.cache.memoMisses,
      tickCaches: after.cache.tickCaches - before.cache.tickCaches,
      dirtyBySource: mapDiff(before.cache.dirtyBySource, after.cache.dirtyBySource),
      clearsBySource: mapDiff(before.cache.clearsBySource, after.cache.clearsBySource),
      memoHitByKey: mapDiff(before.cache.memoHitByKey, after.cache.memoHitByKey),
      memoMissByKey: mapDiff(before.cache.memoMissByKey, after.cache.memoMissByKey),
    };
  }
  if (before.reachability && after.reachability) {
    out.reachability = {};
    for (const k of Object.keys(after.reachability)) {
      if (typeof after.reachability[k] === 'number') out.reachability[k] = after.reachability[k] - (before.reachability[k] || 0);
    }
  }
  if (before.forestry && after.forestry) {
    out.forestry = {};
    for (const k of Object.keys(after.forestry)) {
      if (typeof after.forestry[k] === 'number') out.forestry[k] = after.forestry[k] - (before.forestry[k] || 0);
    }
  }
  if (before.jobPrune && after.jobPrune) {
    out.jobPrune = {};
    for (const k of Object.keys(after.jobPrune)) {
      if (typeof after.jobPrune[k] === 'number') out.jobPrune[k] = after.jobPrune[k] - (before.jobPrune[k] || 0);
    }
  }
  if (before.idleTaskFacts && after.idleTaskFacts) {
    out.idleTaskFacts = {};
    for (const k of Object.keys(after.idleTaskFacts)) {
      if (typeof after.idleTaskFacts[k] === 'number') out.idleTaskFacts[k] = after.idleTaskFacts[k] - (before.idleTaskFacts[k] || 0);
    }
  }
  return out;
}

function saveDigest(sim) {
  sim.save();
  const raw = sim.savedRaw;
  const save = typeof raw === 'string' ? JSON.parse(raw) : raw;
  delete save.savedAt;
  if (save.world) delete save.world.id;
  return crypto.createHash('sha256').update(JSON.stringify(save)).digest('hex').slice(0, 16);
}

async function main() {
  if (profilePath) fs.mkdirSync(path.dirname(profilePath), {recursive: true});
  if (outPath) fs.mkdirSync(path.dirname(outPath), {recursive: true});

  const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], {cwd: ROOT, encoding: 'utf8'}).trim(); } catch { return null; } })();
  const buildSha = (() => {
    try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'frosthold-threejs.html'))).digest('hex'); }
    catch { return null; }
  })();
  const startedAt = new Date().toISOString();

  const tBoot0 = performance.now();
  const game = bootGame(seed, {
    tutorial: false,
    search: `?new=1&seed=${seed}&size=${size}&tutorial=0`,
    sourcePatch: (src) => instrumentSource(patchWorldSize(src)),
    experimentPatch: P1_HOOK,
  });
  const bootMs = performance.now() - tBoot0;
  const sim = game.sim;
  if (!sim.p2?.__p1Stats) throw new Error('P1 instrumentation did not install');
  const p1Stats = sim.p2.__p1Stats;
  if (sim.materialVersion !== 2) throw new Error(`synthetic pressure fixture requires material v2; got ${sim.materialVersion}`);

  if (cacheOff) sim.p2.dispatchCache?.setDisabled?.(true);
  if (forestOff) sim.p2.forestry?.setSpatialCoverage?.(false);

  const tSetup0 = performance.now();
  const town = buildTown(sim, pops, staffMode);
  let completed = 0;
  if (completeAll) {
    for (const b of sim.buildings) if (b.progress < 1) {
      b.progress = 1; b.stage = 'complete'; if (b.site) b.site = null; completed++;
    }
  }
  const setupMs = performance.now() - tSetup0;

  // 计数器在 setup 完成后清零；setup 期间的 dirty/缓存初始化不混入首 tick。
  sim.p2.dispatchCache?.resetStats?.();
  sim.p2.reachability?.resetStats?.();
  if(sim.p2.forestry?.stats) Object.assign(sim.p2.forestry.stats,{plans:0,spatialPlans:0,legacyPlans:0,coverageBuilds:0,coverageTreeChecks:0});
  sim.p2.jobPrune?.resetStats?.();
  sim.p2.idleTaskFacts?.resetStats?.();
  p1Stats.calls = Object.fromEntries(Object.keys(p1Stats.calls).map(k => [k, 0]));
  p1Stats.taskOffers = {};
  p1Stats.taskOk = {};
  p1Stats.taskFail = {};

  const beforeFirst = scalarSnapshot(sim);
  const tickMs = [];
  const perTick = [];
  let session = null;
  let profile = null;

  const post = (method, params = {}) => new Promise((resolve, reject) => {
    session.post(method, params, (err, result) => err ? reject(err) : resolve(result));
  });

  for (let i = 0; i < ticksArg; i++) {
    if (i === 0 && profilePath) {
      session = new inspector.Session();
      session.connect();
      await post('Profiler.enable');
      await post('Profiler.setSamplingInterval', {interval: sampleInterval});
      await post('Profiler.start');
    }
    const before = scalarSnapshot(sim);
    const t0 = performance.now();
    sim.stepWorld(DT);
    const ms = performance.now() - t0;
    tickMs.push(ms);
    const after = scalarSnapshot(sim);
    const delta = deltaScalar(before, after);
    perTick.push({tick: i + 1, ms: +ms.toFixed(3), delta});
    if (i === 0) {
      p1Stats.firstTick = {
        ms: +ms.toFixed(3),
        before: beforeFirst,
        after,
        delta,
        tickMs: +ms.toFixed(3),
      };
    }
    if (i === 0 && profilePath) {
      const stopped = await post('Profiler.stop');
      profile = stopped.profile;
      session.disconnect();
      session = null;
      fs.writeFileSync(profilePath, JSON.stringify(profile));
    }
  }

  const digest = saveDigest(sim);
  const finalStats = scalarSnapshot(sim);
  const states = {};
  for (const v of sim.villagers) states[v.state] = (states[v.state] || 0) + 1;

  const result = {
    schema: 'p1-first-tick-profile/v1',
    label,
    startedAt,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpuCount: os.availableParallelism(),
      cpuModel: os.cpus()[0]?.model || null,
      hostname: os.hostname(),
      gitCommit,
      buildSha256: buildSha,
      profileSamplingIntervalUs: sampleInterval,
    },
    params: {seed, size, pops, staffMode, completeAll, cacheOff, forestOff, ticks: ticksArg, dt: DT, seconds: ticksArg * DT},
    timing: {
      bootMs: +bootMs.toFixed(1),
      setupMs: +setupMs.toFixed(1),
      firstTickMs: +tickMs[0].toFixed(1),
      totalSimMs: +tickMs.reduce((a, b) => a + b, 0).toFixed(1),
      avgTickMs: +(tickMs.reduce((a, b) => a + b, 0) / tickMs.length).toFixed(3),
      ticks: tickMs.length,
    },
    town,
    completedBuildings: completed,
    incompleteBuildings: sim.buildings.filter(b => b.progress < 1 || b.upgradeProgress != null).length,
    final: {
      gameTime: +sim.gameTime.toFixed(2),
      villagers: sim.villagers.length,
      states,
      buildings: sim.buildings.length,
      groundLots: sim.groundLots.length,
      food: Math.round(sim.resources.food),
    },
    digest,
    profile: profilePath ? {
      path: path.relative(ROOT, profilePath),
      nodes: profile.nodes.length,
      samples: profile.samples.length,
      startTime: profile.startTime,
      endTime: profile.endTime,
      durationUs: profile.endTime - profile.startTime,
    } : null,
    firstTick: p1Stats.firstTick,
    firstFiveTicks: perTick.slice(0, 5),
    tickMs,
    finalStats,
    note: 'Call counters are cumulative since reset; perTick.delta is the tick difference. CPU self/inclusive attribution is separate and must not be summed with nested performance.now timers.',
  };

  const json = JSON.stringify(result, null, 2) + '\n';
  if (outPath) fs.writeFileSync(outPath, json);
  else process.stdout.write(json);
  console.log(JSON.stringify({
    label, bootMs: result.timing.bootMs, setupMs: result.timing.setupMs,
    firstTickMs: result.timing.firstTickMs, totalSimMs: result.timing.totalSimMs,
    digest, profile: result.profile?.path || null, out: outPath ? path.relative(ROOT, outPath) : null,
    firstCalls: result.firstTick?.delta?.calls,
  }, null, 2));
}

main().catch((error) => {
  console.error(error?.stack || String(error));
  process.exitCode = 1;
});
