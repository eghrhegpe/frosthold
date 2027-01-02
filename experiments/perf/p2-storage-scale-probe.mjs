#!/usr/bin/env node
// P2/P3 补充实验：仓储事实数据源数量 N 的放大斜率探针（2027-01-02）。
//
// 目的：在不跑 S8 600 tick、不改 src/ 的前提下，用合成仓储楼（clone 真实 granary）
// 测量“每新增一个仓储事实源（warehouse/工业堆场）”对以下路径的影响：
//   1. storageFacts() 全量构建（buildStorageFacts：O(N) 仓 + O(L) 预留批次聚合）
//   2. granariesScan() 建筑过滤（O(B)，storageCanStoreLotScan 每次都直接调用它）
//   3. storageCanStoreLot(lot) 逐 lot 枚举仓储（最优：null 中央仓早停；
//      最差：中央/各仓全满，.some 扫完 N+1 个 store）
//   4. p2.food.add() 多仓分配循环（[null,...granaries()] 逐仓 storageRoom）
//
// 仅用于给 P6 W0–W5 多仓储夹具提供量级与埋点清单；不代表真实经营布局，
// 不修改任何生产代码。运行（串行锁）：
//   flock /tmp/frosthold-perf-bench.lock -c \
//     "node experiments/perf/p2-storage-scale-probe.mjs \
//      --out=experiments/fixtures/perf-p2-2027-01-02/storage-scale.json"

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../game-api.mjs';
import {
  R6_SEED,
  buildPressureTown,
  completeAllBuildings,
  createInjectedLots,
  makeBootSource,
} from './r6-fixture-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const eq = argv[i].indexOf('=');
      const key = eq >= 0 ? argv[i].slice(2, eq) : argv[i].slice(2);
      args[key] = eq >= 0 ? argv[i].slice(eq + 1) : true;
    }
  }
  return args;
}

const BRIDGE = `
;try{
 p2.__p2scale = {
   facts: () => storageFacts(),
   granariesScan: () => granariesScan(),
   can: (l) => storageCanStoreLot(l),
   addGrain: (amt) => p2.food.add('grain', amt),
   addStore: (b) => buildings.push(b),
   removeIds: (ids) => {
     for (let i = buildings.length - 1; i >= 0; i--) if (ids.has(buildings[i].id)) buildings.splice(i, 1);
   },
   realGranary: () => buildings.find(b => b.type === 'granary' && b.progress === 1),
   setGlobalFull: () => { resources.food = 1e12; },
   setGlobalEmpty: () => { resources.food = 0; },
   fillStores: () => { for (const b of granariesScan()) { b.foodStock = storageCapacity(b); b.flourStock = 0; } },
   emptyStores: () => { for (const b of granariesScan()) { b.foodStock = 0; b.flourStock = 0; } },
   firstLot: () => groundLots.find(l => l && l.foodKind),
   lotCount: () => groundLots.length,
   storeCount: () => granariesScan().length,
   buildingCount: () => buildings.length,
   capacityOf: (b) => storageCapacity(b),
 };
}catch(e){ try{p2.__p2scaleError=String(e && e.stack || e);}catch(_){} }
`;

function timed(fn, iters) {
  // 预热
  for (let i = 0; i < Math.min(20, iters); i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn();
  const ms = performance.now() - t0;
  return { totalMs: ms, avgUs: (ms * 1000) / iters, iters };
}

async function main() {
  const args = parseArgs(process.argv);
  const seed = Number(args.seed || R6_SEED);
  const out = args.out || null;
  const startedAt = new Date().toISOString();

  const boot = bootGame(seed, {
    tutorial: false,
    search: `?new=1&seed=${seed}&size=64&tutorial=0`,
    sourcePatch: (src) => makeBootSource({ size: 64, storageCapacity: 20000 })(src) + BRIDGE,
  });
  const sim = boot.sim;
  const S = sim.p2?.__p2scale;
  if (!S) throw new Error('仓储规模桥未安装: ' + (sim.p2?.__p2scaleError || 'unknown'));

  buildPressureTown(sim, 500, 'default', { resources: 'none' });
  completeAllBuildings(sim);
  createInjectedLots(sim, { count: 1000, amount: 0.01 });

  const baseStoreCount = S.storeCount();
  const buildingCount = S.buildingCount();
  const lotCount = S.lotCount();
  const template = S.realGranary();
  if (!template) throw new Error('找不到模板粮仓');
  const cap = S.capacityOf(template);

  // 每个 N：新增 N 个合成仓储，分别测“全满（.some 扫完全部）”与“全空（null 早停）”。
  const Ns = [0, 1, 5, 10, 20];
  const rows = [];
  let addedIds = new Set();
  for (const n of Ns) {
    // 先清掉上一轮新增
    S.removeIds(addedIds);
    addedIds = new Set();
    for (let i = 0; i < n; i++) {
      const b = {
        ...template,
        id: `__p2scale_${n}_${i}`,
        x: 10 + i, z: 10,
        progress: 1, active: true, foodStock: 0, flourStock: 0,
      };
      S.addStore(b);
      addedIds.add(b.id);
    }
    const totalStores = S.storeCount();

    for (const mode of ['full', 'empty']) {
      // 每轮重建 facts：full 时全局与各仓均无余量；empty 时中央仓有 270 余量、null 候选早停。
      if (mode === 'full') { S.setGlobalFull(); S.fillStores(); }
      else { S.setGlobalEmpty(); S.emptyStores(); }

      const facts = timed(() => S.facts(), 200);
      const scan = timed(() => S.granariesScan(), 2000);
      const lot = S.firstLot();
      const can = timed(() => S.can(lot), 5000);
      const add = timed(() => S.addGrain(0.01), 500);

      rows.push({
        addedStores: n,
        totalStores,
        mode,
        factsBuild: facts,
        granariesScan: scan,
        storageCanPerLot: can,
        foodAddLoop: add,
      });
    }
  }
  S.removeIds(addedIds);

  const result = {
    schema: 'p2-storage-scale-v1',
    startedAt,
    endedAt: new Date().toISOString(),
    gitHead: execSync('git rev-parse HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
    seed,
    baseStoreCount,
    buildingCount,
    lotCount,
    templateCapacity: cap,
    note:
      '合成仓储只用于复杂度斜率：facts 在无 tick 缓存作用域下每次调用都全量重建；' +
      'full 模式让 storageCanStoreLotScan 的 .some 无法在 null 早停，扫过全部仓储；' +
      'empty 模式中央 depot(270) 有余量，通常第一个候选即返回，不能代表仓满/物资类型不匹配的最差情形。' +
      '数字为单次进程微基准，含 JS 引擎抖动；P6 W0–W5 应在真实 S8/稳态夹具上复核。',
    rows,
  };

  const text = JSON.stringify(result, null, 2);
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, text + '\n');
  }
  console.log(JSON.stringify({
    baseStoreCount, buildingCount, lotCount, templateCapacity: cap,
    table: rows.map((r) => ({
      N: r.addedStores, total: r.totalStores, mode: r.mode,
      factsUs: Math.round(r.factsBuild.avgUs * 100) / 100,
      scanUs: Math.round(r.granariesScan.avgUs * 100) / 100,
      canUs: Math.round(r.storageCanPerLot.avgUs * 100) / 100,
      addUs: Math.round(r.foodAddLoop.avgUs * 100) / 100,
    })),
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
