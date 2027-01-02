#!/usr/bin/env node
// P2 S8 dirty-invalidation / rebuild-cost audit (2027-01-02).
//
// 只做实验性源码插桩：通过 bootGame 的 sourcePatch 在内存中的构建产物上挂
// globalThis.__p2Audit 钩子，不修改仓库 src/，不产生 patch 文件之外的生产改动。
//
// 用法（仓库根目录；重跑请套 flock）：
//   node experiments/perf/p2-s8-dirty-audit.mjs \
//     --scenario=S8 --mode=default \
//     --out=experiments/fixtures/perf-p2-2027-01-02/s8-main-default.json
//   node experiments/perf/p2-s8-dirty-audit.mjs \
//     --scenario=S8 --mode=r5off \
//     --out=.../s8-main-r5off.json
//   node experiments/perf/p2-s8-dirty-audit.mjs \
//     --scenario=steady --mode=default --seconds=30 \
//     --out=.../steady-main-default.json
//
// 可在任意历史 worktree 中运行（脚本会优先使用该 worktree 自己的
// r6-fixture-lib.mjs 与 src/ 构建产物）。旧提交缺少 R5 函数时对应插桩自动跳过，
// patched 字段会如实记录哪些锚点命中。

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
  summarizeLotEvents,
  writeJson,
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
      const value = eq >= 0 ? a.slice(eq + 1) : true;
      args[key] = value;
    }
  }
  return args;
}

const args = parseArgs(process.argv);
const scenario = String(args.scenario || 'S8');
const mode = String(args.mode || 'default'); // default | r5off
const seed = Number(args.seed ?? R6_SEED);
const size = Number(args.size ?? 64);
const pops = Number(args.pops ?? 500);
const seconds = Number(args.seconds ?? 30);
const lotCount = Number(args.lots ?? R6_LOT_COUNT);
const out = args.out ? String(args.out) : null;

// ---------------------------------------------------------------------------
// 插桩：注入审计运行时（prepend）+ 锚点替换（patch）
// ---------------------------------------------------------------------------

const AUDIT_RUNTIME = `
;(function(){
  if (globalThis.__p2Audit) return;
  const A = {
    version: 1,
    tick: 0,
    dirtyCalls: 0,
    dirtyBySource: {},
    activeClears: 0,
    clearsBySource: {},
    noopBySource: {},
    clearedKeyEvents: 0,
    clearedKeysBySource: {},   // source -> normalizedKey -> count
    clearEvents: [],           // 完整事件（环形保留）
    clearEventsTotal: 0,
    clearEventsDropped: 0,
    dirtyEvents: [],           // 全部 markDirty 调用（精简），环形
    dirtyEventsTotal: 0,
    dirtyEventsDropped: 0,
    memoCalls: 0,
    memoHits: 0,
    memoMisses: 0,
    memoMissByKey: {},
    memoInclusiveMsByKey: {},
    memoSelfMsByKey: {},
    memoChildMsByKey: {},
    memoStack: [],
    eligibleCalls: 0,
    eligibleCallsByKind: {},   // urgent/foodOnly 组合
    eligibleMissScans: 0,
    eligibleMsInclusive: 0,
    eligibleByCombo: {},
    hasRoomCalls: 0,
    hasRoomTrue: 0,
    hasRoomFalse: 0,
    hasRoomByFoodKind: {},
    storageCanStoreCalls: 0,
    storageRoomCalls: 0,
    collectLotCalls: 0,
    reset() {
      for (const k of Object.keys(this)) {
        if (k === 'version') continue;
        const v = this[k];
        if (typeof v === 'number') this[k] = 0;
        else if (Array.isArray(v)) v.length = 0;
        else if (v && typeof v === 'object') for (const kk of Object.keys(v)) delete v[kk];
      }
      this.memoStack.length = 0;
    },
    _normKey(key) {
      // 只抹掉数组实例 id（数字），保留物资类型/紧急标记等语义后缀。
      return String(key).replace(/\d+/g, '#');
    },
    _bump(map, k, n = 1) { map[k] = (map[k] || 0) + n; },
    onDirtyStart(source, active, cacheSize) {
      this.dirtyCalls++;
      this._bump(this.dirtyBySource, source);
      this.dirtyEventsTotal++;
      if (this.dirtyEvents.length < 40000) {
        this.dirtyEvents.push([this.tick, +(typeof gameTime === 'number' ? gameTime : 0).toFixed(3), source, active ? 1 : 0, cacheSize]);
      } else this.dirtyEventsDropped++;
      if (active) {
        this.activeClears++;
        this._bump(this.clearsBySource, source);
      } else {
        this._bump(this.noopBySource, source);
      }
    },
    onClear(source, cache) {
      // 注意：调用发生在 _dispatchReadCache.clear() 之前；keys 为被整体清掉的 memo。
      let keys = [];
      try { keys = Array.from(cache.keys()); } catch (e) { keys = []; }
      this.clearEventsTotal++;
      this.clearedKeyEvents += keys.length;
      const bySrc = this.clearedKeysBySource[source] || (this.clearedKeysBySource[source] = {});
      for (const k of keys) {
        const nk = this._normKey(k);
        this._bump(bySrc, nk);
      }
      const ev = [this.tick, +(typeof gameTime === 'number' ? gameTime : 0).toFixed(3), source, cache.size, keys.map(k => this._normKey(k))];
      if (this.clearEvents.length < 300) this.clearEvents.push(ev);
      else if (this.clearEvents.length < 500) this.clearEvents.push(ev); // 后 200 条保留在尾部
      else {
        this.clearEventsDropped++;
        // 保留前 300 与最近 200：丢弃中段
        if (this.clearEvents.length > 500) this.clearEvents.splice(300, 1);
      }
    },
    onMemoHit(key) { this.memoCalls++; this.memoHits++; },
    onMemoStart(key) {
      this.memoCalls++;
      this.memoStack.push({ key, t0: performance.now(), childMs: 0 });
    },
    onMemoMissEnd(key, ms) {
      this.memoMisses++;
      this._bump(this.memoMissByKey, key);
      this._bump(this.memoInclusiveMsByKey, key, ms);
      const frame = this.memoStack.pop();
      const child = frame ? frame.childMs : 0;
      const self = Math.max(0, ms - child);
      this._bump(this.memoSelfMsByKey, key, self);
      this._bump(this.memoChildMsByKey, key, child);
      if (this.memoStack.length) this.memoStack[this.memoStack.length - 1].childMs += ms;
    },
    onEligibleCall(urgent, foodOnly) {
      this.eligibleCalls++;
      const combo = (urgent ? 'u' : '') + (foodOnly ? 'f' : '');
      this._bump(this.eligibleCallsByKind, combo);
    },
    onEligibleScan(lots, result, ms, urgent, foodOnly) {
      this.eligibleMissScans++;
      this.eligibleMsInclusive += ms;
      const combo = (urgent ? 'u' : '') + (foodOnly ? 'f' : '');
      const bucket = this.eligibleByCombo[combo] || (this.eligibleByCombo[combo] = { scans: 0, ms: 0, inputLots: 0, outLots: 0, workerLots: 0, kinds: {} });
      bucket.scans++;
      bucket.ms += ms;
      bucket.inputLots += lots.length;
      bucket.outLots += result.length;
      let workers = 0;
      for (const l of lots) {
        if (l.worker) workers++;
        const k = (l && (l.foodKind || l.kind)) || 'none';
        this._bump(bucket.kinds, k);
      }
      bucket.workerLots += workers;
    },
    onHasRoom(l, ok) {
      this.hasRoomCalls++;
      if (ok) this.hasRoomTrue++; else this.hasRoomFalse++;
      const k = l && l.foodKind ? 'food:' + l.foodKind : (l && l.kind) || 'none';
      this._bump(this.hasRoomByFoodKind, k);
    },
    onStorageCanStore() { this.storageCanStoreCalls++; },
    onStorageRoom() { this.storageRoomCalls++; },
    onCollectLot() { this.collectLotCalls++; },
  };
  globalThis.__p2Audit = A;
})();
`;

// 每个锚点：[名称, 原文, 替换文, 是否必需]
const PATCHES = [
  {
    name: 'markDispatchDirty',
    required: true,
    old: `function markDispatchDirty(source = 'other') {
  const S = _dispatchCacheStats;
  if (S) { S.dirtyCalls++; bumpStat(S.dirtyBySource, source); }
  if (_dispatchReadCache && _dispatchReadCache.size) {
    if (S) { S.dirtyActiveCalls++; bumpStat(S.clearsBySource, source); }
    if (DISPATCH_PICKUP_BOARD_PRESERVE_SOURCES.has(source)) {
      for (const key of Array.from(_dispatchReadCache.keys())) {
        if (!String(key).startsWith('pickupEligible:')) _dispatchReadCache.delete(key);
      }
    } else {
      _dispatchReadCache.clear();
    }
  }
}`,
    neu: `function markDispatchDirty(source = 'other') {
  const S = _dispatchCacheStats;
  const __p2a = globalThis.__p2Audit;
  if (S) { S.dirtyCalls++; bumpStat(S.dirtyBySource, source); }
  if (_dispatchReadCache && _dispatchReadCache.size) {
    if (S) { S.dirtyActiveCalls++; bumpStat(S.clearsBySource, source); }
    if (__p2a) { try { __p2a.onDirtyStart(source, true, _dispatchReadCache.size); } catch (e) {} }
    if (DISPATCH_PICKUP_BOARD_PRESERVE_SOURCES.has(source)) {
      for (const key of Array.from(_dispatchReadCache.keys())) {
        if (!String(key).startsWith('pickupEligible:')) _dispatchReadCache.delete(key);
      }
    } else {
      if (__p2a) { try { __p2a.onClear(source, _dispatchReadCache); } catch (e) {} }
      _dispatchReadCache.clear();
    }
  } else if (__p2a) { try { __p2a.onDirtyStart(source, false, 0); } catch (e) {} }
}`,
  },
  {
    name: 'memoDispatchRead',
    required: true,
    old: `  if (S) { S.memoMisses++; bumpStat(S.memoMissByKey, key); }
  const value = fn();
  cache.set(key, value);`,
    neu: `  if (S) { S.memoMisses++; bumpStat(S.memoMissByKey, key); }
  if (globalThis.__p2Audit) { try { globalThis.__p2Audit.onMemoStart(key); } catch (e) {} }
  const __p2t0 = (globalThis.__p2Audit && performance.now) ? performance.now() : 0;
  let value;
  try { value = fn(); }
  finally {
    if (globalThis.__p2Audit) {
      try { globalThis.__p2Audit.onMemoMissEnd(key, performance.now() - __p2t0); } catch (e) {}
    }
  }
  cache.set(key, value);`,
  },
  {
    name: 'memoDispatchReadHit',
    required: false,
    old: `    if (S) { S.memoHits++; bumpStat(S.memoHitByKey, key); }
    return cache.get(key);`,
    neu: `    if (S) { S.memoHits++; bumpStat(S.memoHitByKey, key); }
    if (globalThis.__p2Audit) { try { globalThis.__p2Audit.onMemoHit(key); } catch (e) {} }
    return cache.get(key);`,
  },
  {
    name: 'hasRoom',
    required: true,
    old: `function hasRoom(l){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return hasRoomScan(l);
 const key='hasRoom:'+dispatchArrayId(l);
 return memoDispatchRead(key,()=>hasRoomScan(l));
}`,
    neu: `function hasRoom(l){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return hasRoomScan(l);
 const key='hasRoom:'+dispatchArrayId(l);
 const __hr=memoDispatchRead(key,()=>hasRoomScan(l));
 if(globalThis.__p2Audit){try{globalThis.__p2Audit.onHasRoom(l,__hr);}catch(e){}}
 return __hr;
}`,
  },
  {
    name: 'pickupEligibleCalls',
    required: false, // R5 才存在
    old: `function pickupEligibleLots(lots,urgent,foodOnly){`,
    neu: `function pickupEligibleLots(lots,urgent,foodOnly){
 if(globalThis.__p2Audit){try{globalThis.__p2Audit.onEligibleCall(urgent,foodOnly);}catch(e){}}`,
  },
  {
    name: 'pickupEligibleScan',
    required: false,
    old: `  const out=pickupEligibleLotsScan(lots,urgent,foodOnly);`,
    neu: `  const __t0=(globalThis.__p2Audit&&performance.now)?performance.now():0;
  const out=pickupEligibleLotsScan(lots,urgent,foodOnly);
  if(globalThis.__p2Audit){try{globalThis.__p2Audit.onEligibleScan(lots,out,performance.now()-__t0,urgent,foodOnly);}catch(e){}}`,
  },
  {
    name: 'collectLot',
    required: false,
    old: `function collectLot(v){`,
    neu: `function collectLot(v){
 if(globalThis.__p2Audit){try{globalThis.__p2Audit.onCollectLot();}catch(e){}}`,
  },
  {
    name: 'storageCanStoreLotEntry',
    required: true,
    old: `function storageCanStoreLot(lot){`,
    neu: `function storageCanStoreLot(lot){
 if(globalThis.__p2Audit){try{globalThis.__p2Audit.onStorageCanStore();}catch(e){}}`,
  },
  {
    name: 'storageRoomEntry',
    required: true,
    old: `function storageRoom(store,except,globalRoomForQuery=null){`,
    neu: `function storageRoom(store,except,globalRoomForQuery=null){
 if(globalThis.__p2Audit){try{globalThis.__p2Audit.onStorageRoom();}catch(e){}}`,
  },
];

function applyAuditPatch(source) {
  const patched = {};
  let out = AUDIT_RUNTIME + '\n' + source;
  for (const p of PATCHES) {
    if (out.includes(p.old)) {
      out = out.replace(p.old, p.neu);
      patched[p.name] = true;
    } else {
      patched[p.name] = false;
      if (p.required) throw new Error(`必需插桩锚点未命中: ${p.name}`);
    }
  }
  // 把审计对象暴露到 p2（宿主侧读取）。
  out += `\n;try{if(typeof p2!=='undefined'&&p2){p2.__p2Audit=globalThis.__p2Audit;}}catch(e){}\n`;
  return { source: out, patched };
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
    const buf = fs.readFileSync(path.join(REPO_ROOT, 'frosthold-threejs.html'));
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch { return null; }
}

async function main() {
  const startedAt = new Date().toISOString();
  let patchReport = {};
  const boot = bootGame(seed, {
    tutorial: false,
    search: `?new=1&seed=${seed}&size=${size}&tutorial=0`,
    sourcePatch: (src) => {
      let out = makeBootSource({ size, storageCapacity: scenario === 'S8' ? 20000 : undefined })(src);
      const r = applyAuditPatch(out);
      patchReport = r.patched;
      return r.source;
    },
  });
  const sim = boot.sim;
  const A = sim.p2?.__p2Audit;
  if (!A) throw new Error('审计钩子未安装（p2.__p2Audit 缺失）');

  const r6Stats = sim.p2.__r6Stats;
  const qKeys = Object.keys(r6Stats.queries);
  const cKeys = Object.keys(r6Stats.calls);
  const snapR6 = () => ({
    q: Object.fromEntries(qKeys.map((k) => [k, r6Stats.queries[k] || 0])),
    c: Object.fromEntries(cKeys.map((k) => [k, r6Stats.calls[k] || 0])),
  });

  // ---- 与 r6-scenario-runner 相同的夹具流程 ----
  const town = buildPressureTown(sim, pops, 'default', {
    resources: scenario === 'S8' ? 'none' : 'pressure',
    granaries: scenario === 'S8' ? undefined : undefined,
  });
  completeAllBuildings(sim);

  let lots = null;
  if (scenario === 'S8') {
    forceIdleHaulWorkers(sim);
    lots = createInjectedLots(sim, { count: lotCount, amount: 0.01 });
  }

  // 统计清零：夹具创建期的 storageCanStoreLot 初始探测不计入 tick。
  sim.p2.dispatchCache?.resetStats?.();
  A.reset();
  const setupR6 = snapR6();

  if (mode === 'r5off') {
    const ok = sim.p2.idleTaskFacts?.setDisabled?.(true);
    if (ok !== true) throw new Error('R5 开关 setDisabled 不可用（旧提交无 R5）');
  }

  const ticks = Math.max(1, Math.round(seconds / R6_DT));
  const tickMs = [];
  const perTick = [];
  let last = snapR6();
  const memKeysBefore = () => ({
    dirtyCalls: A.dirtyCalls, activeClears: A.activeClears,
    eligibleCalls: A.eligibleCalls, eligibleMissScans: A.eligibleMissScans,
    hasRoomCalls: A.hasRoomCalls, collectLotCalls: A.collectLotCalls,
    storageCanStoreCalls: A.storageCanStoreCalls, storageRoomCalls: A.storageRoomCalls,
    memoMisses: A.memoMisses, memoHits: A.memoHits,
  });
  let lastA = memKeysBefore();

  const bucket = { ms: 0, ticks: 0, rows: [] };
  const perSecond = [];

  for (let i = 0; i < ticks; i++) {
    if (scenario === 'S8') reassertUnassignedHaulWorkers(sim);
    A.tick = i + 1;
    const t0 = performance.now();
    sim.stepWorld(R6_DT);
    const elapsed = performance.now() - t0;
    tickMs.push(elapsed);

    const nowQ = snapR6();
    const nowA = memKeysBefore();
    const dq = {}, dc = {};
    for (const k of qKeys) dq[k] = Math.max(0, nowQ.q[k] - last.q[k]);
    for (const k of cKeys) dc[k] = Math.max(0, nowQ.c[k] - last.c[k]);
    const da = {};
    for (const k of Object.keys(nowA)) da[k] = Math.max(0, nowA[k] - lastA[k]);

    const row = {
      tick: i + 1,
      t: Number(sim.gameTime.toFixed(3)),
      ms: Number(elapsed.toFixed(3)),
      // r6 探针把调用计数统一放在 calls（queries 仅放 *False 判定计数）。
      offerPickup: dc.offerPickup || 0,
      reserveLot: dc.reserveLot || 0,
      finishLot: dc.finishLot || 0,
      collectLot: da.collectLotCalls || 0,
      storageCanStoreLot: da.storageCanStoreCalls || 0,
      storageRoom: da.storageRoomCalls || 0,
      storageGlobalRoomForLot: dq.storageGlobalRoomForLot || 0,
      storageLocalRoom: dq.storageLocalRoom || 0,
      hasRoom: da.hasRoomCalls || 0,
      eligibleCalls: da.eligibleCalls || 0,
      eligibleScans: da.eligibleMissScans || 0,
      memoMiss: da.memoMisses || 0,
      memoHit: da.memoHits || 0,
      dirtyCalls: da.dirtyCalls || 0,
      activeClears: da.activeClears || 0,
    };
    perTick.push(row);

    bucket.ms += elapsed; bucket.ticks++;
    if ((i + 1) % 20 === 0 || i === ticks - 1) {
      const sum = (sel) => perTick.slice(-bucket.ticks).reduce((a, r) => a + (r[sel] || 0), 0);
      perSecond.push({
        second: perSecond.length + 1,
        ticks: bucket.ticks,
        ms: Number(bucket.ms.toFixed(2)),
        offerPickup: sum('offerPickup'), reserveLot: sum('reserveLot'), finishLot: sum('finishLot'),
        storageCanStoreLot: sum('storageCanStoreLot'), storageRoom: sum('storageRoom'),
        hasRoom: sum('hasRoom'), eligibleCalls: sum('eligibleCalls'), eligibleScans: sum('eligibleScans'),
        memoMiss: sum('memoMiss'), dirtyCalls: sum('dirtyCalls'), activeClears: sum('activeClears'),
      });
      bucket.ms = 0; bucket.ticks = 0;
    }

    last = nowQ; lastA = nowA;
  }

  const sorted = [...tickMs].sort((a, b) => a - b);
  const quant = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
  const totalMs = tickMs.reduce((a, b) => a + b, 0);
  const lastBucket = perSecond.at(-1);

  const dispatchStats = sim.p2.dispatchCache?.stats?.() || null;
  const r6Final = snapR6();
  const tickQueries = {}, tickCalls = {};
  for (const k of qKeys) tickQueries[k] = Math.max(0, (r6Final.q[k] || 0) - (setupR6.q[k] || 0));
  for (const k of cKeys) tickCalls[k] = Math.max(0, (r6Final.c[k] || 0) - (setupR6.c[k] || 0));
  // 合并口径：storageCanStoreLot/hasRoom/storageRoom 等在 r6 探针中位于 calls。
  const tickCounters = { ...tickQueries, ...tickCalls };

  // 归一化 memo key（去掉数组实例 id），便于跨提交/跨 run 对比。
  const normMap = (m) => {
    const out = {};
    for (const [k, v] of Object.entries(m || {})) {
      const nk = String(k).replace(/\d+/g, '#');
      out[nk] = (out[nk] || 0) + v;
    }
    return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
  };

  const rebuild = {
    memoMissByKeyRaw: A.memoMissByKey,
    memoMissByKeyNorm: normMap(A.memoMissByKey),
    memoInclusiveMsByKeyNorm: normMap(A.memoInclusiveMsByKey),
    memoSelfMsByKeyNorm: normMap(A.memoSelfMsByKey),
    memoChildMsByKeyNorm: normMap(A.memoChildMsByKey),
    totalInclusiveMs: Object.values(A.memoInclusiveMsByKey).reduce((a, b) => a + b, 0),
    totalSelfMs: Object.values(A.memoSelfMsByKey).reduce((a, b) => a + b, 0),
    eligibleScanMsInclusive: A.eligibleMsInclusive,
    eligibleByCombo: A.eligibleByCombo,
  };

  const dirty = {
    dirtyCalls: A.dirtyCalls,
    dirtyBySource: A.dirtyBySource,
    activeClears: A.activeClears,
    clearsBySource: A.clearsBySource,
    noopBySource: A.noopBySource,
    clearedKeyEvents: A.clearedKeyEvents,
    clearedKeysBySource: A.clearedKeysBySource,
    clearEventsSample: A.clearEvents.slice(0, 300),
    clearEventsTail: A.clearEvents.slice(-200),
    clearEventsTotal: A.clearEventsTotal,
    clearEventsDropped: A.clearEventsDropped,
    dirtyEventsSample: A.dirtyEvents.slice(0, 200),
    dirtyEventsTail: A.dirtyEvents.slice(-200),
    dirtyEventsTotal: A.dirtyEventsTotal,
    dirtyEventsDropped: A.dirtyEventsDropped,
  };

  const result = {
    schema: 'p2-s8-dirty-audit-v1',
    scenario, mode, seed, size, pops, seconds, lotCount,
    startedAt, endedAt: new Date().toISOString(),
    gitHead: gitHead(),
    htmlSha256: htmlSha(),
    patch: patchReport,
    r5Disabled: mode === 'r5off',
    metrics: {
      ticks,
      totalMs: Number(totalMs.toFixed(2)),
      firstTickMs: Number(tickMs[0]?.toFixed(2)),
      avgTickMs: Number((totalMs / ticks).toFixed(3)),
      p95TickMs: Number(quant(0.95)?.toFixed(2)),
      maxTickMs: Number(sorted.at(-1)?.toFixed(2)),
      lastSecondAvgTickMs: lastBucket ? Number((lastBucket.ms / lastBucket.ticks).toFixed(3)) : null,
      perSecond,
    },
    queriesCumulative: r6Final.q,
    callsCumulative: r6Final.c,
    queriesSetup: setupR6.q,
    callsSetup: setupR6.c,
    queryFalseTick: tickQueries,
    callsTick: tickCalls,
    countersTick: tickCounters,
    dispatchCacheStats: dispatchStats,
    audit: {
      ...A,
      memoStack: undefined,
      clearEvents: undefined,
      dirtyEvents: undefined,
      reset: undefined,
      onDirtyStart: undefined,
      onClear: undefined,
      onMemoHit: undefined,
      onMemoStart: undefined,
      onMemoMissEnd: undefined,
      onEligibleCall: undefined,
      onEligibleScan: undefined,
      onHasRoom: undefined,
      onCollectLot: undefined,
    },
    rebuild,
    dirty,
    lots: scenario === 'S8'
      ? summarizeLotEvents(sim, {
          createdCount: lots.created,
          initialRoomTrue: lots.initialRoomTrue,
          initialRoomFalse: lots.initialRoomFalse,
        })
      : null,
    final: finalState(sim),
    saveDigest: hashSave(sim),
    perTick,
    command: `node experiments/perf/p2-s8-dirty-audit.mjs --scenario=${scenario} --mode=${mode} --seconds=${seconds} --pops=${pops} --size=${size} --seed=${seed}${scenario === 'S8' ? ` --lots=${lotCount}` : ''}`,
  };

  if (out) writeJson(out, result);
  // 控制台只打印摘要，完整逐 tick 走 JSON。
  const summary = {
    scenario, mode, gitHead: result.gitHead, htmlSha256: result.htmlSha256,
    totalMs: result.metrics.totalMs, firstTickMs: result.metrics.firstTickMs,
    lastSecondAvgTickMs: result.metrics.lastSecondAvgTickMs,
    digest: result.saveDigest,
    counters: result.countersTick,
    calls: result.callsTick,
    dirty: {
      dirtyCalls: dirty.dirtyCalls, activeClears: dirty.activeClears,
      clearsBySource: dirty.clearsBySource,
      topClearedKeys: Object.entries(
        Object.values(dirty.clearedKeysBySource).reduce((m, src) => {
          for (const [k, v] of Object.entries(src)) m[k] = (m[k] || 0) + v;
          return m;
        }, {})
      ).sort((a, b) => b[1] - a[1]).slice(0, 15),
    },
    rebuild: {
      totalSelfMs: Number(rebuild.totalSelfMs.toFixed(1)),
      totalInclusiveMs: Number(rebuild.totalInclusiveMs.toFixed(1)),
      eligibleScanMs: Number(rebuild.eligibleScanMsInclusive.toFixed(1)),
      topSelf: Object.entries(rebuild.memoSelfMsByKeyNorm).sort((a, b) => b[1] - a[1]).slice(0, 10),
      topMisses: Object.entries(rebuild.memoMissByKeyNorm).sort((a, b) => b[1] - a[1]).slice(0, 10),
    },
    lots: result.lots ? {
      claimed: result.lots.claimedEver, delivered: result.lots.deliveredEver,
      reserveAttempts: result.lots.reserveAttempts, stillGround: result.lots.stillGround,
    } : null,
  };
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
}

main().catch((e) => {
  console.error(e?.stack || String(e));
  process.exitCode = 1;
});
