#!/usr/bin/env node
// 简单体积/构建/场景体检（有意保持很小）。
//
//   node tools/bloat-report.mjs            人类可读报告
//   node tools/bloat-report.mjs --json     机器可读 JSON（tests/budget.mjs 复用）
//
// 只回答三个问题：
//   1. src/*.js 与构建 HTML 有多大；
//   2. 磁盘上的 HTML 是否与当前 src 一致（调用 build.mjs --check，不重复实现构建逻辑）；
//   3. 浏览器场景编号/标签是否冲突（tests/audit.py 启动时同一口径的轻量检查）。
//
// 不做模块数上限、p2 键扫描、建筑/API 正则或括号解析：这些是间接指标，
// 容易变成需要维护的治理子系统，却没有衡量重复职责与包装链。

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listSourceModules } from './src-modules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '..');

// 基线：R5 整合后（84d3560）：src*.js 386,395 B / HTML 411,723 B。
// 两个总体体积阈值只作增长提示（tests/budget.mjs 超出时 WARN，不阻断），不是性能临界值；
// 仅作为参考基线提醒复查增长，不再靠反复上调阈值或压缩源码掩盖。
export const THRESHOLDS = {
  // R10：上游 867c1c1（建造/总览/经济/土地图标浮层重构）合入后基线为 src 445,606 B / HTML 477,341 B，按 R5 先例上调阈值留约 10 KB 余量。
  maxSrcJsBytes: 455_000,
  maxHtmlBytes: 490_000,
};

const KB = 1000;
const KIB = 1024;
const SCENARIO_DIR = path.join(root, 'tests', 'scenarios');
const SCENARIO_FILE_RE = /^s(\d+)_.+\.py$/;
const SCENARIO_LABEL_RE = /S(\d+)\./g;

function fmtBytes(n) {
  if (n == null) return '—';
  return `${n.toLocaleString('en-US')} B（${(n / KB).toFixed(1)} KB / ${(n / KIB).toFixed(1)} KiB）`;
}

function collectScenarios() {
  let files = [];
  try {
    files = fs.readdirSync(SCENARIO_DIR).filter(f => SCENARIO_FILE_RE.test(f)).sort();
  } catch {
    return { count: 0, numbers: [], duplicates: [], labelMismatches: [] };
  }
  const entries = files.map(file => ({ file, number: Number(file.match(SCENARIO_FILE_RE)[1]) }));
  const byNumber = new Map();
  for (const e of entries) {
    if (!byNumber.has(e.number)) byNumber.set(e.number, []);
    byNumber.get(e.number).push(e.file);
  }
  const duplicates = [...byNumber.entries()]
    .filter(([, names]) => names.length > 1)
    .map(([number, files]) => ({ number, files }));
  const labelMismatches = [];
  for (const e of entries) {
    let text = '';
    try { text = fs.readFileSync(path.join(SCENARIO_DIR, e.file), 'utf8'); } catch { continue; }
    const labels = [...new Set([...text.matchAll(SCENARIO_LABEL_RE)].map(m => Number(m[1])))];
    const wrong = labels.filter(n => n !== e.number);
    if (labels.length && wrong.length) labelMismatches.push({ file: e.file, number: e.number, labels: wrong });
  }
  return {
    count: entries.length,
    numbers: [...byNumber.keys()].sort((a, b) => a - b),
    duplicates,
    labelMismatches,
  };
}

function checkBuild() {
  try {
    const message = execFileSync(process.execPath, [path.join(root, 'build.mjs'), '--check'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    return { fresh: true, message };
  } catch (e) {
    return { fresh: false, message: String(e.stderr || e.stdout || e.message || e).trim() };
  }
}

export function collectMetrics() {
  const srcDir = path.join(root, 'src');
  // 与 build.mjs / core T0.1 共用同一套模块顺序（含 src/buildings/ 子树）。
  const modules = listSourceModules(srcDir)
    .map(file => ({ file, bytes: fs.statSync(path.join(srcDir, file)).size }));
  const jsBytes = modules.reduce((sum, m) => sum + m.bytes, 0);
  const htmlPath = path.join(root, 'frosthold-threejs.html');
  const exists = fs.existsSync(htmlPath);
  const bytes = exists ? fs.statSync(htmlPath).size : 0;
  const build = checkBuild();

  return {
    thresholds: THRESHOLDS,
    src: {
      moduleCount: modules.length,
      jsBytes,
      top: [...modules].sort((a, b) => b.bytes - a.bytes).slice(0, 8),
    },
    html: { exists, bytes, fresh: build.fresh, message: build.message },
    scenarios: collectScenarios(),
  };
}

export function formatHuman(m) {
  const lines = [];
  const add = s => lines.push(s);
  add('# Frosthold 体积与构建体检');
  add('');
  add(`- src/**/*.js（含 buildings/ 子树）：${m.src.moduleCount} 个模块，${fmtBytes(m.src.jsBytes)}（参考阈值 ${fmtBytes(m.thresholds.maxSrcJsBytes)}${m.src.jsBytes > m.thresholds.maxSrcJsBytes ? '，已超出仅提示' : ''}）`);
  if (m.html.exists) {
    add(`- 构建 HTML：${fmtBytes(m.html.bytes)}（参考阈值 ${fmtBytes(m.thresholds.maxHtmlBytes)}${m.html.bytes > m.thresholds.maxHtmlBytes ? '，已超出仅提示' : ''}）`);
  } else {
    add('- 构建 HTML：不存在（先运行 `node build.mjs`）');
  }
  add(`- 构建一致性：${m.html.fresh ? '最新（build --check OK）' : '过期或缺失（先运行 `node build.mjs`）'}`);
  add(`  ${m.html.message.split('\n')[0]}`);
  add('');
  add('## 源码体积 Top 8');
  add('');
  add('| 文件 | 字节 |');
  add('|---|---:|');
  for (const x of m.src.top) add(`| ${x.file} | ${x.bytes.toLocaleString('en-US')} |`);
  add('');
  add('## 浏览器场景');
  add('');
  add(`- 共 ${m.scenarios.count} 个（编号 ${m.scenarios.numbers.join(', ') || '无'}）`);
  if (m.scenarios.duplicates.length) {
    add(`- 编号撞号：${m.scenarios.duplicates.map(d => `s${d.number}(${d.files.join('/')})`).join('；')}`);
  }
  if (m.scenarios.labelMismatches.length) {
    add(`- 文件名与内部 S 标签不一致：${m.scenarios.labelMismatches.map(x => `${x.file}(应由 S${x.number}，实际出现 S${x.labels.join('/')})`).join('；')}`);
  }
  if (!m.scenarios.duplicates.length && !m.scenarios.labelMismatches.length) {
    add('- 编号唯一，文件名与内部 S 标签一致。');
  }
  return lines.join('\n');
}

function main() {
  const asJson = process.argv.includes('--json');
  const m = collectMetrics();
  if (asJson) console.log(JSON.stringify(m, null, 2));
  else console.log(formatHuman(m));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main();
}