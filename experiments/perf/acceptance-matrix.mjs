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
import { R6_SEED, R6_FOREST_TARGET, R6_LOT_COUNT, writeJson } from './r6-fixture-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const LOCK_FILE = '/tmp/frosthold-perf-bench.lock';
const DEFAULT_OUT = path.join(REPO_ROOT, 'experiments/fixtures/perf-r6-2027-01-02/matrix.json');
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
    id: 'S5b', matrix: 'S5', case: 'completeAll=0', label: '大地图派工：保留未收尾建筑', kind: 'idle-probe',
    size: 128, pops: 1000, staff: 'default', completeAll: 0, seconds: 30,
    construction: 'idle-retry-probe 合成城镇，seed77，completeAll=0。当前 seedBuild 通常直接完成，因此该开关主要保留初始前沿厅/未完成对象；输出 incompleteBuildings 用于核实。',
  },
  {
    id: 'S6', matrix: 'S6', label: '全员就业压力', kind: 'idle-probe',
    size: 128, pops: 1000, staff: 'raised', completeAll: 0, seconds: 30,
    construction: 'idle-retry-probe 合成城镇，seed77，raised staff（岗位上限约2倍），completeAll=0，与已记录的 raised 首 tick 口径一致。',
  },
  {
    id: 'S7', matrix: 'S7', label: '森林方案密度', kind: 'custom', runner: 'r6-scenario-runner.mjs',
    size: 64, pops: 500, staff: 'default', completeAll: 1, seconds: 90, forestTarget: R6_FOREST_TARGET,
    construction: '先在 seed77 的 64² 世界上按确定性 cell hash 注入约5200棵成熟活树（选中非水/非建筑格，每格1棵，再给哈希靠前的格子加第2棵），随后建标准500人压力城镇并 completeAll。',
    scope: '高密度森林下的调度/查询与树数；不改变正式森林生成规则。',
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

function runLocked({ id, nodeArgs }) {
  const outFile = path.join(runDir, `${id}.json`);
  const argsForChild = [...nodeArgs, '--out=' + outFile];
  const nodeCommand = [process.execPath, ...argsForChild].map(shellArg).join(' ');
  const lockedCommand = `flock ${shellArg(LOCK_FILE)} -c "${nodeCommand.replaceAll('"', '\\"')}"`;
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const spawned = spawnSync('flock', ['-x', LOCK_FILE, '-c', nodeCommand], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 256,
  });
  const durationMs = Date.now() - t0;
  let result = null;
  try {
    if (fs.existsSync(outFile)) result = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  } catch (error) {
    result = { parseError: String(error) };
  }
  return {
    outFile: path.relative(REPO_ROOT, outFile),
    command: nodeCommand,
    lockedCommand,
    startedAt,
    durationMs,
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

const rows = [];
for (const def of definitions.filter((d) => selectedIds.includes(d.id))) {
  const seconds = explicitSeconds ?? (smoke ? 1 : def.seconds);
  const pops = explicitPops ?? (smoke ? Math.min(def.pops, 32) : def.pops);
  const lots = explicitLots ?? (smoke && def.lots ? 32 : def.lots);
  const params = {
    seed: R6_SEED,
    size: def.size,
    pops,
    staff: def.staff,
    completeAll: def.completeAll,
    seconds,
    ...(def.forestTarget ? { forestTarget: def.forestTarget } : {}),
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
    if (def.forestTarget) nodeArgs.push(`--forest-target=${def.forestTarget}`);
    if (def.lots) nodeArgs.push(`--lots=${lots}`);
  }

  const execution = runLocked({ id: def.id, nodeArgs });
  const raw = execution.result;
  const runResult = raw?.results?.[0] ?? raw;
  const metrics = runResult && !raw.error ? normalizedMetrics(runResult) : null;
  const q = runResult && !raw.error ? normalizedQueries(runResult) : { calls: {}, queries: {} };
  const row = {
    ...def,
    params,
    smoke,
    construction: def.construction,
    scope: def.scope || null,
    command: execution.command,
    lockedCommand: execution.lockedCommand,
    outFile: execution.outFile,
    startedAt: execution.startedAt,
    durationMs: execution.durationMs,
    exitCode: execution.exitCode,
    signal: execution.signal,
    metrics,
    queries: q,
    final: runResult?.final || null,
    saveDigest: runResult?.saveDigest || null,
    forest: runResult?.forest || null,
    lots: runResult?.lots || null,
    incompleteBuildings: runResult?.construction?.incompleteBuildingsAtEnd
      ?? runResult?.incompleteBuildings
      ?? null,
    error: raw?.error || (execution.exitCode !== 0 ? execution.stderrTail || `exit ${execution.exitCode}` : null),
    result: compactResult(raw),
    stdoutTail: execution.stdoutTail,
    stderrTail: execution.stderrTail,
  };
  rows.push(row);
  console.log(`${def.id}: exit=${execution.exitCode} ${metrics?.totalMs ?? '-'}ms digest=${row.saveDigest ?? '-'}`);
}

const meta = {
  schema: 'frosthold-r6-acceptance-matrix-v1',
  generatedAt: new Date().toISOString(),
  smoke,
  seed: R6_SEED,
  lock: LOCK_FILE,
  lockPolicy: 'each child is wrapped by flock -x; run matrix without an outer flock to avoid nested lock blocking',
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
lines.push(`- seed：\`${R6_SEED}\`；冒烟模式：**${smoke ? '是（仅验证夹具）' : '否（全量）'}**`);
lines.push(`- 锁：每个子进程通过 \`flock -x ${LOCK_FILE}\` 串行执行。`);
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
    r.error ? 'ERROR' : `${fmt(m.totalMs, 0)}ms`,
    r.error ? '—' : `${fmt(m.firstTickMs)}ms`,
    r.error ? '—' : `${fmt(m.avgTickMs)}/${fmt(m.p95TickMs)}ms`,
    r.error ? '—' : `${fmt(m.lastSecondAvgTickMs)}ms`,
    queryCell(r),
    r.error ? mdEscape(r.error.slice(0, 180)) : `\`${r.saveDigest || '—'}\``,
  ].map(mdEscape).join(' | '));
}
lines.push('');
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
  if (r.forest) {
    lines.push(`- S7 实测：活树 **${r.forest.liveTrees}**，目标 ${r.forest.target}，森林格 ${r.forest.forestCells}，合格格 ${r.forest.eligibleCells}；方案：${r.forest.method}`);
  }
  if (r.lots) {
    lines.push(`- S8 搬运：创建 ${r.lots.created}，首 tick 仓容可存 ${r.lots.initialRoomTrue}/${r.lots.created}，认领成功 ${r.lots.claimedEver}，交付 ${r.lots.deliveredEver}，仍在场 ${r.lots.stillGround}，搬运中 ${r.lots.inTransit}，当前携带 ${r.lots.carriedNow}，认领人数 ${r.lots.claimantCount}。`);
  }
  lines.push('');
  lines.push('```bash');
  lines.push(r.lockedCommand);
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
