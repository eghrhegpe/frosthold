#!/usr/bin/env node
// R6 large-scale performance acceptance matrix orchestrator.
//
// Default full matrix is intentionally long.  Use --smoke for a fast fixture
// validation run; full acceptance results are recorded under fixtures/.
//
// Every benchmark child is serialized with:
//   flock /tmp/frosthold-perf-bench.lock -c "<node command>"
// The matrix itself should not be nested inside another flock unless the outer
// lock is released before spawning children.

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { R6_SEED, R6_LOT_COUNT, writeJson } from './r6-fixture-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const LOCK_FILE = '/tmp/frosthold-perf-bench.lock';
const DEFAULT_OUT = path.join(REPO_ROOT, 'experiments/fixtures/perf-r6-2027-01-02/matrix.json.gz');
const DEFAULT_MD = path.join(REPO_ROOT, 'experiments/fixtures/perf-r6-2027-01-02/matrix.md');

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
const smoke = args.smoke === true || args.smoke === 'true';
const rounds = Math.max(1, Number(args.rounds || 1));
const outPath = path.resolve(REPO_ROOT, String(args.out || DEFAULT_OUT));
const mdPath = path.resolve(REPO_ROOT, String(args['md-out'] || DEFAULT_MD));
const requested = String(args.scenarios || 'all').split(',').map((s) => s.trim()).filter(Boolean);
const explicitSeconds = args.seconds != null ? Number(args.seconds) : null;
const explicitPops = args.pops != null ? Number(args.pops) : null;
const explicitLots = args.lots != null ? Number(args.lots) : null;
const runDirArg = args['run-dir'] ? path.resolve(REPO_ROOT, String(args['run-dir'])) : null;

function git(argsList) {
  try {
    return execFileSync('git', argsList, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function htmlSha() {
  const file = path.join(REPO_ROOT, 'frosthold-threejs.html');
  if (!fs.existsSync(file)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const definitions = [
  {
    id: 'S1', matrix: 'S1', label: '正常经营稳态城镇', kind: 'custom', runner: 'r6-scenario-runner.mjs',
    size: 36, pops: 32, staff: 'default', completeAll: 1, seconds: 360,
    construction: '36² seed77；11屋/3采集/3伐木/2木工/1采矿/1铁匠/1磨坊/1烘焙/4粮仓/2畜棚；初始食物400、木240、石120、工具24、柴火120；seedBuild 完成，default staff。',
    scope: '长时稳态调度与查询计数；不覆盖法律建造、人口增长、季节作物或经济平衡。',
  },
  {
    id: 'S2', matrix: 'S2', label: '中型城镇', kind: 'idle-probe',
    size: 64, pops: 200, staff: 'default', completeAll: 1, seconds: 30,
    construction: 'idle-retry-probe 合成城镇，seed77，completeAll=1，default staff。',
  },
  {
    id: 'S3', matrix: 'S3', label: '空闲派工压力', kind: 'idle-probe',
    size: 64, pops: 500, staff: 'default', completeAll: 1, seconds: 30,
    construction: 'idle-retry-probe 合成城镇，seed77，completeAll=1，default staff。',
  },
  {
    id: 'S4', matrix: 'S4', label: '长时间物资积累', kind: 'idle-probe',
    size: 64, pops: 500, staff: 'default', completeAll: 1, seconds: 90,
    construction: 'idle-retry-probe 合成城镇，seed77，completeAll=1，default staff；90s 观察长期 groundLots/库存/派工累积。',
  },
  {
    id: 'S5a', matrix: 'S5', case: 'completeAll=1', label: '大地图派工：建筑已完成', kind: 'idle-probe',
    size: 128, pops: 1000, staff: 'default', completeAll: 1, seconds: 30,
    construction: 'idle-retry-probe 合成城镇，seed77，completeAll=1。',
  },
  {
    id: 'S5b', matrix: 'S5', case: 'completeAll=0 + nearComplete=64', label: '大地图集中收尾：64栋近完工工地', kind: 'idle-probe',
    size: 128, pops: 1000, staff: 'default', completeAll: 0, seconds: 30, nearComplete: 64,
    construction: 'idle-retry-probe 合成城镇，seed77，completeAll=0；标准城镇建成后用 P6 夹具把64栋真实成本建筑转为近完工工地（materialsRequired/materialsDelivered/progress/stage/site 齐全；约55%等待尾料、其余材料齐待施工）。默认 --nearComplete=0 时不启用该路径并保持原 digest。',
    scope: '集中收尾期间的施工派工、尾料承运、木材提取/交付与完工计数；不是直接把 progress 改成1。',
  },
  {
    id: 'S6', matrix: 'S6', label: '全员就业压力：64栋集中收尾工地', kind: 'idle-probe',
    size: 128, pops: 1000, staff: 'raised', completeAll: 0, seconds: 30, nearComplete: 64,
    construction: 'idle-retry-probe 合成城镇，seed77，raised staff（岗位上限约2倍），completeAll=0，并启用 P6 的64栋近完工工地；与已记录的 raised 首 tick 口径并行保留。',
    scope: '高岗位上限下仍能触发施工/补料/承运任务；若居民被岗位占用，应在计数和终态中体现，而不是假定工地自动完成。',
  },
  {
    id: 'S7', matrix: 'S7', label: 'F3 森林生成研究（128² 合法建城）', kind: 'custom', runner: 'r6-scenario-runner.mjs',
    size: 128, pops: 500, staff: 'default', completeAll: 1, seconds: 90, forest: 'F3',
    construction: '复用 wilderness-generation-survey 提交 24f3c87 的 makeF3SourcePatch（参数 scale=2.6/trans=0.40/outer=0.45/alphaNear=0.6/alphaOuter=1.0）。先在 seed77 64²/96² 探针中严格避开森林格建镇：分别只放置72/192栋，无法容纳500人压力城镇的280栋；因此按任务允许改用同一 F3 径向参数与补丁支持的128²，实际放置280栋并 completeAll。不再使用自造5200树注入。',
    scope: 'F3 森林格、树记录、成熟树/移除记录和建城放置；森林统计按 grid.type=forest 与 treeRecords.state/removedForest 权威字段计算。64²/96² 容量探针作为尺寸选择证据保留。',
  },
  {
    id: 'S8', matrix: 'S8', label: '真实地面物资搬运批次', kind: 'custom', runner: 'r6-scenario-runner.mjs',
    size: 64, pops: 500, staff: 'default', completeAll: 1, seconds: 30, lots: R6_LOT_COUNT,
    construction: '标准500人城镇完成后，清空食物库存并把所有居民置为 idle/haul；在1000个真实可行走格创建 food/grain 地面批次（每批0.01），运行时把粮仓/畜棚容量常量提升到20000，避免无仓容。认领、搬运、交付由 reserveLot/finishLot 包装计数。',
    scope: '证明批次被真实认领、携带和交付；不是只创建无人处理的 lot 对象。',
  },
];

function expandRequested(list) {
  if (list.length === 1 && list[0] === 'all') return definitions.map((d) => d.id);
  const out = [];
  for (const item of list) {
    if (item === 'S5') out.push('S5a', 'S5b');
    else if (definitions.some((d) => d.id === item)) out.push(item);
    else throw new Error(`unknown scenario ${item}; use S1..S8 or all`);
  }
  return out;
}

const selectedIds = expandRequested(requested);
const runDir = runDirArg || path.join(path.dirname(outPath), 'runs');
fs.mkdirSync(runDir, { recursive: true });

function shellArg(value) {
  const text = String(value);
  return /^[A-Za-z0-9_./:@+=,-]+$/.test(text) ? text : JSON.stringify(text);
}

function runLocked({ id, nodeArgs, round = 1 }) {
  const suffix = rounds > 1 ? `-r${round}` : '';
  const outFile = path.join(runDir, `${id}${suffix}.json`);
  const lockWaitFile = `${outFile}.lockwait.json`;
  fs.rmSync(outFile, { force: true });
  fs.rmSync(lockWaitFile, { force: true });
  const argsForChild = [...nodeArgs, '--out=' + outFile];
  const nodeCommand = [process.execPath, ...argsForChild].map(shellArg).join(' ');
  // Open the lock fd before timing so waitMs is the time from process start to
  // flock acquisition.  The child's own totalMs excludes Node startup and the
  // benchmark lock wait.
  const script = [
    'start=$(date +%s%3N)',
    `exec 9>${shellArg(LOCK_FILE)}`,
    'flock -x 9',
    'acquired=$(date +%s%3N)',
    nodeCommand,
    'status=$?',
    'end=$(date +%s%3N)',
    `printf '{"lockWaitMs":%s,"wallMs":%s,"exitCode":%s}\\n' "$((acquired-start))" "$((end-start))" "$status" > ${shellArg(lockWaitFile)}`,
    'exit $status',
  ].join('; ');
  const lockedCommand = `/bin/sh -c ${shellArg(script)}`;
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const spawned = spawnSync('/bin/sh', ['-c', script], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 256,
  });
  const durationMs = Date.now() - t0;
  let lockTiming = null;
  try {
    if (fs.existsSync(lockWaitFile)) lockTiming = JSON.parse(fs.readFileSync(lockWaitFile, 'utf8'));
  } catch (error) {
    lockTiming = { parseError: String(error) };
  }
  let result = null;
  try {
    if (fs.existsSync(outFile)) result = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  } catch (error) {
    result = { parseError: String(error) };
  }
  return {
    outFile: path.relative(REPO_ROOT, outFile),
    lockWaitFile: path.relative(REPO_ROOT, lockWaitFile),
    command: nodeCommand,
    lockedCommand,
    startedAt,
    durationMs,
    lockWaitMs: lockTiming?.lockWaitMs ?? null,
    wallMs: lockTiming?.wallMs ?? durationMs,
    exitCode: spawned.status,
    signal: spawned.signal,
    stdoutTail: (spawned.stdout || '').slice(-4000),
    stderrTail: (spawned.stderr || '').slice(-8000),
    result,
  };
}

function normalizedMetrics(result) {
  const m = result?.metrics || result || {};
  const perSecond = Array.isArray(m.perSecondMs) ? m.perSecondMs : [];
  const last = perSecond.at(-1);
  return {
    totalMs: m.totalMs,
    firstTickMs: m.firstTickMs,
    avgTickMs: m.avgTickMs ?? m.perTickMs,
    p95TickMs: m.p95TickMs,
    lastSecondAvgTickMs: m.lastSecondAvgTickMs ?? (last && last.ticks ? last.ms / last.ticks : null),
    bootMs: m.bootMs,
    setupMs: m.setupMs,
    perSecondMs: perSecond,
  };
}

function normalizedQueries(result) {
  const stats = result?.stats || {};
  return {
    calls: result?.calls || stats.calls || {},
    queries: result?.queries || stats.queries || {},
    attempts: stats.attempts,
    failed: stats.failed,
    cacheStats: result?.cacheStats || null,
  };
}

function compactResult(result) {
  if (!result || typeof result !== 'object') return result;
  const copy = { ...result };
  if (copy.lots && Array.isArray(copy.lots.events)) {
    copy.lots = { ...copy.lots, events: `[${copy.lots.events.length} lot events omitted from combined matrix]` };
  }
  return copy;
}

function medianNumber(values) {
  const nums = values.filter((v) => Number.isFinite(Number(v))).map(Number).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function numericSummary(roundRows, get) {
  const values = roundRows.map(get);
  const median = medianNumber(values);
  const finite = values.filter((v) => Number.isFinite(Number(v))).map(Number);
  return {
    median,
    min: finite.length ? Math.min(...finite) : null,
    max: finite.length ? Math.max(...finite) : null,
    values,
  };
}

function constructionCount(runResult, key) {
  const c = runResult?.construction;
  if (!c) return null;
  if (key === 'initialIncomplete') return c.initialIncompleteBuildings ?? null;
  if (key === 'endIncomplete') return c.incompleteBuildingsAtEnd ?? c.endIncompleteSelected ?? null;
  if (key === 'materialEvents') return c.materialDeliveryEvents ?? null;
  if (key === 'materialAmount') return c.materialDeliveredAmount ?? null;
  if (key === 'completions') return c.constructionCompletions ?? c.completedBuildings ?? null;
  if (key === 'offerConstruction') {
    return runResult?.stats?.calls?.constructionTaskOffer
      ?? runResult?.calls?.constructionTaskOffer
      ?? runResult?.stats?.calls?.offerConstruction
      ?? runResult?.calls?.offerConstruction
      ?? null;
  }
  if (key === 'offerSiteSupply') return runResult?.stats?.calls?.offerSiteSupply ?? runResult?.calls?.offerSiteSupply ?? null;
  if (key === 'offerSiteSupplySuccess') return runResult?.stats?.calls?.offerSiteSupplySuccess ?? runResult?.calls?.offerSiteSupplySuccess ?? null;
  if (key === 'woodWithdraw') return runResult?.stats?.calls?.constructionWoodWithdraw ?? runResult?.calls?.constructionWoodWithdraw ?? null;
  if (key === 'woodWithdrawAmount') return runResult?.stats?.constructionWoodWithdrawAmount ?? runResult?.constructionWoodWithdrawAmount ?? null;
  return null;
}

const rows = [];
for (const def of definitions.filter((d) => selectedIds.includes(d.id))) {
  const seconds = explicitSeconds ?? (smoke ? 1 : def.seconds);
  const pops = explicitPops ?? (smoke ? Math.min(def.pops, 32) : def.pops);
  const lots = explicitLots ?? (smoke && def.lots ? 32 : def.lots);
  // Smoke towns intentionally use <=32 people and have only a few dozen
  // buildings.  Keep the burst valid while preserving the full-run N=64.
  const nearComplete = smoke
    ? Math.min(12, Number(def.nearComplete || 0))
    : Number(def.nearComplete || 0);
  const params = {
    seed: R6_SEED,
    size: def.size,
    pops,
    staff: def.staff,
    completeAll: def.completeAll,
    nearComplete,
    seconds,
    ...(def.forest ? { forest: def.forest } : {}),
    ...(def.lots ? { lots } : {}),
  };

  const nodeArgs = [];
  if (def.kind === 'idle-probe') {
    nodeArgs.push(
      'experiments/perf/idle-retry-probe.mjs',
      `--pops=${pops}`,
      `--seconds=${seconds}`,
      `--staff=${def.staff}`,
      `--size=${def.size}`,
      `--completeAll=${def.completeAll}`
    );
    if (nearComplete) nodeArgs.push(`--nearComplete=${nearComplete}`);
  } else {
    nodeArgs.push(
      `experiments/perf/${def.runner}`,
      `--scenario=${def.matrix}`,
      `--seed=${R6_SEED}`,
      `--size=${def.size}`,
      `--pops=${pops}`,
      `--seconds=${seconds}`,
      `--staff=${def.staff}`,
      `--complete-all=${def.completeAll}`
    );
    if (def.lots) nodeArgs.push(`--lots=${lots}`);
  }

  const roundRows = [];
  for (let round = 1; round <= rounds; round++) {
    const execution = runLocked({ id: def.id, nodeArgs, round });
    const raw = execution.result;
    const runResult = raw?.results?.[0] ?? raw;
    const metrics = runResult && !raw.error ? normalizedMetrics(runResult) : null;
    if (metrics) {
      metrics.wallMs = execution.wallMs ?? execution.durationMs;
      metrics.lockWaitMs = execution.lockWaitMs;
      metrics.childProcessMs = execution.wallMs != null && execution.lockWaitMs != null
        ? Math.max(0, execution.wallMs - execution.lockWaitMs)
        : null;
    }
    const q = runResult && !raw.error ? normalizedQueries(runResult) : { calls: {}, queries: {} };
    const row = {
      round,
      ...def,
      params,
      smoke,
      constructionDescription: def.construction,
      scope: def.scope || null,
      command: execution.command,
      lockedCommand: execution.lockedCommand,
      outFile: execution.outFile,
      lockWaitFile: execution.lockWaitFile,
      startedAt: execution.startedAt,
      durationMs: execution.durationMs,
      wallMs: execution.wallMs,
      lockWaitMs: execution.lockWaitMs,
      exitCode: execution.exitCode,
      signal: execution.signal,
      metrics,
      queries: q,
      final: runResult?.final || null,
      saveDigest: runResult?.saveDigest || null,
      forest: runResult?.forest || null,
      lots: runResult?.lots || null,
      construction: runResult?.construction || null,
      incompleteBuildings: runResult?.construction?.incompleteBuildingsAtEnd
        ?? runResult?.incompleteBuildings
        ?? null,
      error: raw?.error || (execution.exitCode !== 0 ? execution.stderrTail || `exit ${execution.exitCode}` : null),
      result: compactResult(raw),
      stdoutTail: execution.stdoutTail,
      stderrTail: execution.stderrTail,
    };
    roundRows.push(row);
    console.log(`${def.id} r${round}: exit=${execution.exitCode} wall=${execution.wallMs ?? '-'}ms lock=${execution.lockWaitMs ?? '-'}ms sim=${metrics?.totalMs ?? '-'}ms digest=${row.saveDigest ?? '-'}`);
  }

  const metricKeys = [
    ['wallMs', (r) => r.wallMs],
    ['lockWaitMs', (r) => r.lockWaitMs],
    ['childProcessMs', (r) => r.metrics?.childProcessMs],
    ['bootMs', (r) => r.metrics?.bootMs],
    ['setupMs', (r) => r.metrics?.setupMs],
    ['totalMs', (r) => r.metrics?.totalMs],
    ['firstTickMs', (r) => r.metrics?.firstTickMs],
    ['avgTickMs', (r) => r.metrics?.avgTickMs],
    ['p95TickMs', (r) => r.metrics?.p95TickMs],
    ['lastSecondAvgTickMs', (r) => r.metrics?.lastSecondAvgTickMs],
    ['incompleteBuildings', (r) => r.incompleteBuildings],
    ['constructionInitialIncomplete', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'initialIncomplete')],
    ['constructionEndIncomplete', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'endIncomplete')],
    ['materialDeliveryEvents', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'materialEvents')],
    ['materialDeliveredAmount', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'materialAmount')],
    ['constructionCompletions', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'completions')],
    ['offerConstruction', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'offerConstruction')],
    ['offerSiteSupply', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'offerSiteSupply')],
    ['offerSiteSupplySuccess', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'offerSiteSupplySuccess')],
    ['constructionWoodWithdraw', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'woodWithdraw')],
    ['constructionWoodWithdrawAmount', (r) => constructionCount(r.result?.results?.[0] ?? r.result, 'woodWithdrawAmount')],
  ];
  const median = {};
  for (const [key, get] of metricKeys) median[key] = numericSummary(roundRows, get);
  const medianRound = roundRows[Math.floor(roundRows.length / 2)] || roundRows[0];
  const aggregate = {
    ...def,
    params,
    smoke,
    rounds,
    construction: def.construction,
    scope: def.scope || null,
    metrics: medianRound?.metrics || null,
    median,
    queries: medianRound?.queries || { calls: {}, queries: {} },
    final: medianRound?.final || null,
    forest: medianRound?.forest || null,
    lots: medianRound?.lots || null,
    constructionDetail: medianRound?.construction || null,
    incompleteBuildings: median.incompleteBuildings.median,
    saveDigest: medianRound?.saveDigest || null,
    saveDigests: roundRows.map((r) => r.saveDigest),
    errors: roundRows.map((r) => r.error).filter(Boolean),
    roundResults: roundRows,
  };
  rows.push(aggregate);
}

const meta = {
  schema: 'frosthold-r6-acceptance-matrix-v2-rounds',
  generatedAt: new Date().toISOString(),
  smoke,
  rounds,
  seed: R6_SEED,
  lock: LOCK_FILE,
  lockPolicy: 'each child opens the shared lock fd, waits for flock -x, and records lockWaitMs in a sidecar; run matrix without an outer flock to avoid nested lock blocking',
  git: {
    branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
    head: git(['rev-parse', 'HEAD']),
    originMain: git(['rev-parse', 'origin/main']),
    baseRequested: 'ff971e2',
  },
  htmlSha256: htmlSha(),
  node: process.version,
  platform: process.platform,
  cpus: os.availableParallelism?.() ?? null,
  scenarios: rows,
};

writeJson(outPath, meta);

function fmt(value, digits = 1) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return Number(value).toFixed(digits);
}

function mdEscape(value) {
  return String(value ?? '—').replaceAll('|', '\\|').replaceAll('\n', '<br>');
}

function queryCell(row) {
  const c = row.queries?.calls || {};
  const q = row.queries?.queries || {};
  const pick = (...keys) => {
    for (const key of keys) {
      if (q[key] !== undefined && q[key] !== null) return q[key];
      if (c[key] !== undefined && c[key] !== null) return c[key];
    }
    return 0;
  };
  const parts = [
    `offerPickup=${pick('offerPickup')}`,
    `hasRoom=${pick('hasRoom')}/${pick('hasRoomFalse')}`,
    `store=${pick('storageCanStoreLot', 'storageCanStoreLotScan')}/${pick('storageCanStoreLotFalse')}`,
    `room=${pick('storageRoom', 'storageRoomScan')}`,
    `reserved=${pick('reservedFood', 'reservedFoodScan')}`,
  ];
  if (row.lots) {
    parts.push(`claim=${row.lots.claimedEver ?? 0}/${row.lots.created ?? 0}`);
    parts.push(`deliver=${row.lots.deliveredEver ?? 0}`);
    parts.push(`ground=${row.lots.stillGround ?? 0}`);
    parts.push(`carry=${row.lots.carriedNow ?? 0}`);
  }
  return mdEscape(parts.join('<br>'));
}

const lines = [];
lines.push(`# Frosthold R6 大规模性能验收矩阵（${smoke ? '夹具冒烟' : '全量验收'}）`);
lines.push('');
lines.push(`- 生成时间：${meta.generatedAt}`);
lines.push(`- 分支：\`${meta.git.branch}\`，HEAD：\`${meta.git.head}\`，origin/main：\`${meta.git.originMain}\``);
lines.push(`- seed：\`${R6_SEED}\`；冒烟模式：**${smoke ? '是（仅验证夹具）' : '否（全量）'}**；每场景轮数：**${rounds}**`);
lines.push(`- 锁：每个子进程通过 \`flock -x ${LOCK_FILE}\` 串行执行；锁等待由 shell 计时写入 sidecar，模拟耗时来自游戏内 tick 计时。`);
lines.push('');
lines.push('## 三轮中位数汇总');
lines.push('');
lines.push('| 场景 | 轮数 | wall median(min–max) | 锁等待 median(min–max) | 进程内非锁 median | 模拟 total median | 首 tick median | 平均/p95 median | 末秒 median | 初始/结束未完成 | digest |');
lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
for (const r of rows) {
  const med = r.median || {};
  const span = (k, digits = 1) => {
    const s = med[k];
    if (!s || s.median == null) return '—';
    return `${fmt(s.median, digits)}（${fmt(s.min, digits)}–${fmt(s.max, digits)}）`;
  };
  lines.push([
    `${r.id} ${r.label}${r.case ? `（${r.case}）` : ''}`,
    r.rounds,
    span('wallMs', 0),
    span('lockWaitMs', 0),
    span('childProcessMs', 0),
    span('totalMs', 0),
    span('firstTickMs'),
    `${fmt(med.avgTickMs?.median)}/${fmt(med.p95TickMs?.median)}`,
    fmt(med.lastSecondAvgTickMs?.median),
    `${fmt(med.constructionInitialIncomplete?.median, 0)}/${fmt(med.constructionEndIncomplete?.median, 0)}`,
    r.errors?.length ? 'ERROR' : `\`${r.saveDigest || '—'}\``,
  ].map(mdEscape).join(' | '));
}
lines.push('');
lines.push('单轮波动不代表稳定收益；完整每轮原始 wall/lock/sim/计数见 `matrix.json` 的 `roundResults`。');
lines.push('');
lines.push('## 场景表（中位数轮）');
lines.push('');
lines.push('| 场景 | 地图 | 人口 | staff | completeAll | 模拟时长 | 总耗时 | 首 tick | 平均/p95 tick | 末秒平均 tick | 关键查询/搬运 | 摘要 |');
lines.push('|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---|');
for (const r of rows) {
  const m = r.metrics || {};
  lines.push([
    `${r.id} ${r.label}${r.case ? `（${r.case}）` : ''}`,
    `${r.params.size}²`,
    r.params.pops,
    r.params.staff,
    r.params.completeAll,
    `${r.params.seconds}s`,
    r.errors?.length ? 'ERROR' : `${fmt(m.totalMs, 0)}ms`,
    r.errors?.length ? '—' : `${fmt(m.firstTickMs)}ms`,
    r.errors?.length ? '—' : `${fmt(m.avgTickMs)}/${fmt(m.p95TickMs)}ms`,
    r.errors?.length ? '—' : `${fmt(m.lastSecondAvgTickMs)}ms`,
    queryCell(r),
    r.errors?.length ? mdEscape(r.errors.join('; ').slice(0, 180)) : `\`${r.saveDigest || '—'}\``,
  ].map(mdEscape).join(' | '));
}
lines.push('');
lines.push('## 每轮原始指标');
for (const r of rows) {
  lines.push(`### ${r.id} ${r.label}`);
  lines.push('');
  lines.push('| 轮 | wall ms | lock wait ms | 进程内非锁 ms | sim total ms | first ms | avg ms | p95 ms | last sec ms | 初始/结束未完成 | 交付事件/木材 | 施工 offer/承运成功 | digest |');
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const rr of r.roundResults || []) {
    const c = rr.construction || {};
    const calls = rr.queries?.calls || {};
    lines.push([
      rr.round,
      fmt(rr.wallMs, 0),
      fmt(rr.lockWaitMs, 0),
      fmt(rr.metrics?.childProcessMs, 0),
      fmt(rr.metrics?.totalMs, 0),
      fmt(rr.metrics?.firstTickMs),
      fmt(rr.metrics?.avgTickMs),
      fmt(rr.metrics?.p95TickMs),
      fmt(rr.metrics?.lastSecondAvgTickMs),
      `${c.initialIncompleteBuildings ?? '—'}/${c.incompleteBuildingsAtEnd ?? rr.incompleteBuildings ?? '—'}`,
      `${c.materialDeliveryEvents ?? '—'}/${fmt(c.materialDeliveredAmount)}`,
      `${calls.constructionTaskOffer ?? calls.offerConstruction ?? '—'}/${calls.offerSiteSupplySuccess ?? '—'}`,
      `\`${rr.saveDigest || '—'}\``,
    ].map(mdEscape).join(' | '));
  }
  lines.push('');
}
lines.push('## 复现命令');
lines.push('');
lines.push('```bash');
lines.push('# 先构建工作树根目录的 frosthold-threejs.html（不入库）');
lines.push('node build.mjs');
lines.push('');
lines.push('# 极小冒烟：每个场景 1 秒、人口最多 32；S8 只注入 32 批');
lines.push('node experiments/perf/acceptance-matrix.mjs --smoke \\');
lines.push('  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.smoke.json');
lines.push('');
if (smoke) {
  lines.push('# 全量（合并 R1–R4 后执行）');
  lines.push('node experiments/perf/acceptance-matrix.mjs \\');
  lines.push('  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json');
} else {
  lines.push('# 重新执行全量矩阵');
  lines.push('node experiments/perf/acceptance-matrix.mjs \\');
  lines.push('  --out=experiments/fixtures/perf-r6-2027-01-02/matrix.json');
}
lines.push('```');
lines.push('');
lines.push('## 每个场景的实际命令');
for (const r of rows) {
  lines.push(`### ${r.id} ${r.label}${r.case ? `（${r.case}）` : ''}`);
  lines.push('');
  lines.push(`- 构造：${r.construction}`);
  if (r.scope) lines.push(`- 测量范围：${r.scope}`);
  if (r.constructionDetail && r.constructionDetail.requested != null) {
    const c = r.constructionDetail;
    const withdrawAmount = r.median?.constructionWoodWithdrawAmount?.median;
    lines.push(`- 施工夹具：请求 ${c.requested}，初始未完成 ${c.initialIncompleteBuildings}，材料待补/材料齐待施工 ${c.carrierCount}/${c.builderCount}，初始木材需求/已交付/剩余 ${c.requiredTotal}/${c.deliveredTotal}/${c.remainingTotal}。`);
    lines.push(`- 运行后：选中建筑结束未完成 ${c.endIncompleteSelected}，阶段分布 ${JSON.stringify(c.endStages)}，交付事件 ${c.materialDeliveryEvents}，交付木材 ${c.materialDeliveredAmount}，完成 ${c.constructionCompletions}。`);
    const calls = r.roundResults?.[Math.floor(r.roundResults.length / 2)]?.queries?.calls || {};
    lines.push(`- 任务计数（中位轮）：construction offer=${calls.constructionTaskOffer ?? calls.offerConstruction ?? 0}，site supply=${calls.offerSiteSupply ?? 0}，承运成功=${calls.offerSiteSupplySuccess ?? 0}，木材提取=${calls.constructionWoodWithdraw ?? 0}，提取量=${withdrawAmount ?? '—'}，在途木材=${c.endMaterialsInTransit ?? '—'}。`);
  }
  if (r.forest) {
    const f = r.forest;
    const fmtForest = (x) => x ? `森林格 ${x.forestCells}，树记录 ${x.treeRecordCount}，活跃记录 ${x.activeTreeRecords}，成熟树 ${x.matureTrees}，移除 ID ${x.removedForestIds}，状态 ${JSON.stringify(x.treeStateCounts)}` : '无';
    lines.push(`- F3 出处：${f.source.branch}@${f.source.commit}，${f.source.path}（复制为 \`${f.source.copiedTo}\`），参数 ${JSON.stringify(f.params)}。`);
    lines.push(`- F3 统计：初始 [${fmtForest(f.initial)}]；建镇后 [${fmtForest(f.afterTown)}]；运行末 [${fmtForest(f.final)}]。`);
  }
  if (r.lots) {
    lines.push(`- S8 搬运：创建 ${r.lots.created}，首 tick 仓容可存 ${r.lots.initialRoomTrue}/${r.lots.created}，认领成功 ${r.lots.claimedEver}，交付 ${r.lots.deliveredEver}，仍在场 ${r.lots.stillGround}，搬运中 ${r.lots.inTransit}，当前携带 ${r.lots.carriedNow}，认领人数 ${r.lots.claimantCount}。`);
  }
  lines.push('');
  lines.push('```bash');
  lines.push(r.roundResults?.[0]?.lockedCommand || r.lockedCommand);
  lines.push('```');
  lines.push('');
}
lines.push('## 结果说明');
lines.push('');
if (smoke) {
  lines.push('- 当前仅为极小参数冒烟；全量 30s/90s/360s/1000 人结果见 `matrix.json` / `matrix.md`。');
} else {
  lines.push('- 本文件由全量矩阵生成；解读、目标达成和前后对照见 `docs/perf-r6-acceptance-matrix-2027-01-02.md`。');
}
lines.push('');

fs.writeFileSync(mdPath, lines.join('\n') + '\n');
console.log(`wrote ${path.relative(REPO_ROOT, outPath)}`);
console.log(`wrote ${path.relative(REPO_ROOT, mdPath)}`);

const failed = rows.filter((r) => r.error);
if (failed.length) {
  console.error(`failed scenarios: ${failed.map((r) => r.id).join(', ')}`);
  process.exitCode = 1;
}
