#!/usr/bin/env node
// Aggregate single-round W-real-warehouse JSON outputs into JSON+MD.
// This is a reporting helper only; it does not run the game or change src/.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const fixtureDir = path.join(ROOT, 'experiments/fixtures/perf-p6b-2027-01-02');
const runDir = path.join(fixtureDir, 'runs');
const points = ['W0', 'W1', 'W2', 'W3', 'W4', 'W5'];

const round = (n, d = 1) => Number.isFinite(Number(n)) ? Number(Number(n).toFixed(d)) : null;
const int = (n) => Number.isFinite(Number(n)) ? Math.round(Number(n)) : null;

function linearSlope(xs, ys) {
  const n = xs.length;
  const sx = xs.reduce((a, b) => a + b, 0);
  const sy = ys.reduce((a, b) => a + b, 0);
  const sxx = xs.reduce((a, b) => a + b * b, 0);
  const sxy = xs.reduce((a, b, i) => a + b * ys[i], 0);
  const denom = n * sxx - sx * sx;
  return denom === 0 ? null : (n * sxy - sx * sy) / denom;
}

const rows = points.map((point) => {
  const file = path.join(runDir, `${point}-r1.json`);
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const q = r.queries;
  const m = r.metrics;
  const wh = r.finalWarehouse.stats;
  const wallMs = m.bootMs + m.setupMs; // setupMs includes the measured runTicks.
  return {
    point,
    generatedAt: r.generatedAt,
    buildMode: r.params.buildMode,
    params: r.params,
    size: r.params.size,
    population: r.params.population,
    batches: r.params.batches,
    seconds: r.params.seconds,
    warehouses: r.town.warehouseBuild.completed,
    stoneCostCharged: r.town.warehouseBuild.stoneCostCharged,
    inProcessElapsedMs: round(wallMs),
    wallMs: round(wallMs),
    simTotalMs: round(m.totalMs),
    firstTickMs: round(m.firstTickMs),
    p50TickMs: round(m.p50TickMs),
    p95TickMs: round(m.p95TickMs),
    lastSecondAvgTickMs: round(m.lastSecondAvgTickMs),
    storedTotal: wh.storedTotal,
    reservedTotal: wh.reserved,
    roomTotal: wh.room,
    storedByKind: wh.stored,
    reservedByKind: wh.reservedByKind,
    reserveAttempts: q.reserveAttempts,
    reserveSuccess: q.reserveSuccess,
    reserveFail: q.reserveFail,
    finishInjected: q.finishInjected,
    deliveredAmount: r.lots.deliveredAmount,
    stillGround: r.lots.stillGround,
    warehouseCalls: q.warehouseCalls,
    warehouseBuildingElements: q.warehouseElements,
    reservedCalls: q.reservedCalls,
    reservedGroundElements: q.reservedElements,
    reservedMs: round(q.reservedMs, 1),
    warehouseRoomCalls: q.roomWarehouseCalls,
    warehouseRoomMs: round(q.roomWarehouseMs, 1),
    stockpileCalls: q.stockpileCalls,
    stockpileMs: round(q.stockpileMs, 1),
    reachableCalls: q.reachableCalls,
    reachableMs: round(q.reachableMs, 1),
    pickSourceCalls: q.pickSourceCalls,
    pickSourceMs: round(q.pickSourceMs, 1),
    canStoreCalls: q.canStoreCalls,
    canStoreFalse: q.canStoreFalse,
    foodStorageRoomCalls: q.foodRoomCalls,
    foodStorageRoomFalse: q.foodRoomFalse,
    hasRoomCalls: q.hasRoomCalls,
    hasRoomFalse: q.hasRoomFalse,
    reservedFoodCalls: q.reservedFoodCalls,
    granariesCalls: q.granariesCalls,
    granariesElements: q.granariesElements,
    granariesScanCalls: q.granariesScanCalls,
    granariesScanElements: q.granariesScanElements,
    activeWarehouseCalls: q.activeCalls,
    activeWarehouseBuildingElements: q.activeElements,
    factsBuilds: q.factBuilds,
    factsBuildMs: round(q.factBuildMs, 1),
    dirtyCalls: r.cache.dirtyCalls,
    dirtyActiveCalls: r.cache.dirtyActiveCalls,
    cacheClears: Object.values(r.cache.clearsBySource).reduce((a, b) => a + b, 0),
    explicitRoomSweepMs: round(r.explicitSweep.roomTotalMs, 3),
    explicitRoomSweepCalls: r.explicitSweep.roomCalls ?? r.explicitSweep.roomRows?.length ?? 0,
    explicitPickMs: round(r.explicitSweep.pickMs, 1),
    dirtyBySource: r.cache.dirtyBySource,
    clearsBySource: r.cache.clearsBySource,
    digest: r.saveDigest,
  };
});

const x = rows.slice(0, 5).map((r) => r.warehouses);
const slopeKeys = [
  ['simTotalMs', 'simTotalMs'],
  ['warehouseCalls', 'warehouseCalls'],
  ['warehouseBuildingElements', 'warehouseBuildingElements'],
  ['reservedCalls', 'reservedCalls'],
  ['reservedGroundElements', 'reservedGroundElements'],
  ['reservedMs', 'reservedMs'],
  ['warehouseRoomCalls', 'warehouseRoomCalls'],
  ['warehouseRoomMs', 'warehouseRoomMs'],
  ['stockpileCalls', 'stockpileCalls'],
  ['stockpileMs', 'stockpileMs'],
  ['reachableCalls', 'reachableCalls'],
  ['reachableMs', 'reachableMs'],
  ['factsBuilds', 'factsBuilds'],
  ['dirtyCalls', 'dirtyCalls'],
];
const slopes = Object.fromEntries(slopeKeys.map(([key, label]) => [
  label,
  round(linearSlope(x, rows.slice(0, 5).map((r) => r[key])), 3),
]));

const summary = {
  kind: 'w-real-warehouse-scale-single-round',
  generatedAt: new Date().toISOString(),
  note: 'Real warehouse query/haul complexity probe. Single round only; do not treat slope or wall time as a stable performance gain. Injected industrial lots are synthetic production output and do not prove warehouse economic benefit. W5 changes population, batches, map size and duration together, so it is not a one-variable N slope point.',
  points: rows,
  w0ToW4SlopePerWarehouse: slopes,
  w5Comparison: {
    sameWarehouses: 20,
    populationRatio: round(rows[5].population / rows[4].population, 2),
    batchRatio: round(rows[5].batches / rows[4].batches, 2),
    groundElementRatio: round(rows[5].reservedGroundElements / rows[4].reservedGroundElements, 2),
    reservedCallRatio: round(rows[5].reservedCalls / rows[4].reservedCalls, 2),
    simTotalRatio: round(rows[5].simTotalMs / rows[4].simTotalMs, 2),
  },
};

fs.writeFileSync(path.join(fixtureDir, 'w-real-summary.json'), JSON.stringify(summary, null, 2) + '\n');

const fmt = (v) => v == null ? '—' : Number(v).toLocaleString('en-US');
const md = [];
md.push('# W0–W5 真实工业堆场规模探针（单轮）');
md.push('');
md.push('> 真实 `warehouse` 建筑、真实 wood/stone/ore 地面批次与现有 reserve/stockpile/pathfinding/finish 路径。默认用 GameAPI 合法放置（立即扣 5 石），再用实验完成态夹具结束施工；完成态不代表真实建设劳动。批次是注入的生产输出，**只测查询/搬运计算复杂度，不代表工业堆场经济收益**。W 系列仅单轮，不能把波动当稳定收益。');
md.push('');
md.push('## 1. 规模与运行指标');
md.push('');
md.push('| 点 | N | 人口/批次/尺寸/秒 | 进程内 elapsed ms | sim total ms | first/p50/p95/末秒 ms | 仓存/在途预留/剩余 | 认领成功/尝试 | 入库量/完成事件 | 仍在地面 | digest |');
md.push('|---|---:|---|---:|---:|---|---:|---:|---:|---:|---|');
for (const r of rows) {
  md.push(`| ${r.point} | ${r.warehouses} | ${r.population}/${r.batches}/${r.size}²/${r.seconds}s | ${fmt(r.inProcessElapsedMs)} | ${fmt(r.simTotalMs)} | ${fmt(r.firstTickMs)}/${fmt(r.p50TickMs)}/${fmt(r.p95TickMs)}/${fmt(r.lastSecondAvgTickMs)} | ${r.storedTotal}/${r.reservedTotal}/${r.roomTotal} | ${r.reserveSuccess}/${r.reserveAttempts}（失败 ${r.reserveFail}） | ${fmt(r.deliveredAmount)}/${r.finishInjected} | ${fmt(r.stillGround)} | \`${r.digest}\` |`);
}
md.push('');
md.push('> 进程内 elapsed=`bootMs+setupMs`，其中 `setupMs` 已包含 `runTicks`；不含 Node 启动和外层 flock 等待。外层串行命令区间约为 W0 18s、W1 21s、W2 34s、W3 72s、W4 72s、W5 577s。');
md.push('');
md.push('## 2. 仓储查询与扫描量');
md.push('');
md.push('| 点 | warehouse() 调用/建筑扫描元素 | reservedTotal 调用/groundLots 扫描元素/ms | warehouseRoom 调用/ms | stockpileApproach 调用/ms | reachableApproach 调用/ms | pickSource 调用/ms | storageFacts 重建/ms | dirty/active | 显式 N×3 room sweep ms |');
md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of rows) {
  md.push(`| ${r.point} | ${fmt(r.warehouseCalls)}/${fmt(r.warehouseBuildingElements)} | ${fmt(r.reservedCalls)}/${fmt(r.reservedGroundElements)}/${fmt(r.reservedMs)} | ${fmt(r.warehouseRoomCalls)}/${fmt(r.warehouseRoomMs)} | ${fmt(r.stockpileCalls)}/${fmt(r.stockpileMs)} | ${fmt(r.reachableCalls)}/${fmt(r.reachableMs)} | ${fmt(r.pickSourceCalls)}/${fmt(r.pickSourceMs)} | ${fmt(r.factsBuilds)}/${fmt(r.factsBuildMs)} | ${fmt(r.dirtyCalls)}/${fmt(r.dirtyActiveCalls)} | ${r.explicitRoomSweepMs}（${r.explicitRoomSweepCalls} 次） |`);
}
md.push('');
md.push('### 食物仓储通用入口（工业批次不经过 food eligibility）');
md.push('');
md.push('| 点 | storageCanStoreLot 调用/false | storageRoom(food) 调用/false | hasRoom 调用/false | reservedFood 调用 | granaries 调用/元素 | granariesScan 调用/元素 | industrialWarehouseActive 调用/建筑元素 |');
md.push('|---|---:|---:|---:|---:|---:|---:|---:|');
for (const r of rows) {
  md.push(`| ${r.point} | ${fmt(r.canStoreCalls)}/${fmt(r.canStoreFalse)} | ${fmt(r.foodStorageRoomCalls)}/${fmt(r.foodStorageRoomFalse)} | ${fmt(r.hasRoomCalls)}/${fmt(r.hasRoomFalse)} | ${fmt(r.reservedFoodCalls)} | ${fmt(r.granariesCalls)}/${fmt(r.granariesElements)} | ${fmt(r.granariesScanCalls)}/${fmt(r.granariesScanElements)} | ${fmt(r.activeWarehouseCalls)}/${fmt(r.activeWarehouseBuildingElements)} |`);
}
md.push('');
md.push('`storageCanStoreLot`、食物版 `storageRoom` 与 `reservedFood` 为 0，是因为注入的 wood/stone/ore 不满足食物批次分支；这不是包装器失效。`hasRoom` 对非食物批次保持既有放行语义，因此 false=0。');
md.push('');
md.push('## 3. W0–W4 每增加 1 个堆场的线性斜率（最小二乘，单轮）');
md.push('');
md.push('| 指标 | 斜率/堆场 | 解读 |');
md.push('|---|---:|---|');
const slopeNotes = {
  simTotalMs: '含首 tick、寻路、搬运和当前机器负载；不是稳定边际成本。',
  warehouseCalls: '`industrialWarehouses()` 调用次数。',
  warehouseBuildingElements: '每次 `industrialWarehouses()` 都扫描全部 buildings。',
  reservedCalls: '`industrialWarehouseReservedTotal()` 调用次数。',
  reservedGroundElements: '每次预留统计线性扫描 groundLots 的元素数；随在途批次和 N 共同变化。',
  reservedMs: '预留扫描总耗时。',
  warehouseRoomCalls: '`industrialWarehouseRoom()` 调用次数。',
  warehouseRoomMs: '仓库容量/预留查询总耗时。',
  stockpileCalls: '自然搬运路由调用次数；受认领/交付节奏影响，不应解读为 N 成本。',
  stockpileMs: '总耗时；单轮中调用数随搬运进度变化。',
  reachableCalls: '实际寻路调用数。',
  reachableMs: '实际寻路总耗时；还受人口、批次和地图规模影响。',
  factsBuilds: 'food storageFacts 重建次数；工业仓不在该 food facts 内，斜率接近 0。',
  dirtyCalls: '派工缓存失效总次数；主要由 reserve/worker/bind/finish 驱动。',
};
for (const [key, value] of Object.entries(slopes)) md.push(`| ${key} | ${fmt(value)} | ${slopeNotes[key]} |`);
md.push('');
md.push('受控显式 sweep（每仓×3 物资、真实 `industrialWarehouseRoom`，扫描当前 groundLots）：W0=0，W1=0.076ms，W2=0.350ms，W3=0.734ms，W4=1.470ms；W5=1.848ms（但 W5 有 2000 批次和更大地图，不能与 W4 直接比 N 斜率）。');
md.push('');
md.push('## 4. W5 与 W4 的规模差异');
md.push('');
md.push(`W5 保持 20 个堆场，但人口 ${rows[5].population}/${rows[4].population}、批次 ${rows[5].batches}/${rows[4].batches}、地图 ${rows[5].size}² vs ${rows[4].size}²、窗口 ${rows[5].seconds}s vs ${rows[4].seconds}s。groundLots 扫描元素约为 W4 的 **${summary.w5Comparison.groundElementRatio}×**，reserved 调用 **${summary.w5Comparison.reservedCallRatio}×**，sim 墙钟区间 **${summary.w5Comparison.simTotalRatio}×**。这些是人口/批次/地图/窗口的混合规模效应，不是纯堆场 N 斜率。`);
md.push('');
md.push('## 5. 缓存失效来源（W4/W5）');
md.push('');
for (const p of ['W4', 'W5']) {
  const r = rows.find((x) => x.point === p);
  md.push(`### ${p}`);
  md.push('');
  md.push('```json');
  md.push(JSON.stringify({ dirtyBySource: r.dirtyBySource, clearsBySource: r.clearsBySource }, null, 2));
  md.push('```');
  md.push('');
}
md.push('## 6. 复现');
md.push('');
md.push('```bash');
md.push('cd /home/user/frosthold/_worktrees/perf-p6b');
md.push('for p in W0 W1 W2 W3 W4 W5; do');
md.push('  flock -x /tmp/frosthold-perf-bench.lock -c "node experiments/perf/w-real-warehouse-probe.mjs --point=$p --out=experiments/fixtures/perf-p6b-2027-01-02/runs/$p-r1.json"');
md.push('done');
md.push('node experiments/perf/summarize-w-real.mjs');
md.push('```');
md.push('');

fs.writeFileSync(path.join(fixtureDir, 'w-real-summary.md'), md.join('\n'));
console.log(JSON.stringify({ json: path.join(fixtureDir, 'w-real-summary.json'), md: path.join(fixtureDir, 'w-real-summary.md'), slopes, w5: summary.w5Comparison }, null, 2));
