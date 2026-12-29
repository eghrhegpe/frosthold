#!/usr/bin/env node
// 体积/构建/场景门禁（纯 Node，不启动浏览器）。
//
//   node tests/budget.mjs             跑门禁，输出 BUDGET SUMMARY: N/N passed
//   node tests/budget.mjs --report    门禁后附加体积与构建体检报告
//
// 只检查四类事实：
//   - src/*.js 与构建 HTML 的总体积（上限唯一来源：tools/bloat-report.mjs 的 THRESHOLDS）；
//   - HTML 是否由当前 src 构建（直接调用 build.mjs --check，旧产物会被判失败）；
//   - 浏览器场景编号是否撞号、文件名与内部 S 标签是否一致。
// 不限制模块数或 p2 键数，也不扫描函数/建筑/API；架构是否臃肿靠代码审查和真实玩法验收判断。

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectMetrics, formatHuman, THRESHOLDS } from '../tools/bloat-report.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);

const m = collectMetrics();

const checks = [];
function gate(name, ok, detail) {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [budget] ${name}: ${detail}`);
}

const fmt = n => n.toLocaleString('en-US');

gate(
  `src/*.js 字节 ≤ ${fmt(THRESHOLDS.maxSrcJsBytes)} B`,
  m.src.jsBytes <= THRESHOLDS.maxSrcJsBytes,
  `${fmt(m.src.jsBytes)}/${fmt(THRESHOLDS.maxSrcJsBytes)} B`
);

gate(
  '构建 HTML 与当前 src 一致（node build.mjs --check）',
  m.html.fresh,
  m.html.fresh
    ? m.html.message.split('\n')[0]
    : `过期或缺失 —— 先运行 node build.mjs（${m.html.message.split('\n')[0]}）`
);

gate(
  `构建 HTML 字节 ≤ ${fmt(THRESHOLDS.maxHtmlBytes)} B`,
  m.html.exists && m.html.bytes <= THRESHOLDS.maxHtmlBytes,
  m.html.exists
    ? `${fmt(m.html.bytes)}/${fmt(THRESHOLDS.maxHtmlBytes)} B`
    : 'HTML 不存在'
);

gate(
  '浏览器场景编号无撞号',
  m.scenarios.duplicates.length === 0,
  m.scenarios.duplicates.length
    ? m.scenarios.duplicates.map(d => `s${d.number}=[${d.files.join(', ')}]`).join('；')
    : `${m.scenarios.count} 个场景，编号 ${m.scenarios.numbers.join(',')}`
);

gate(
  '场景文件名与内部 S 标签一致',
  m.scenarios.labelMismatches.length === 0,
  m.scenarios.labelMismatches.length
    ? m.scenarios.labelMismatches.map(x => `${x.file}(应为 S${x.number}，实际 S${x.labels.join('/')})`).join('；')
    : '全部一致'
);

const passed = checks.filter(c => c.ok).length;
const total = checks.length;
console.log(`BUDGET SUMMARY: ${passed}/${total} passed`);

if (args.includes('--report')) {
  console.log('\n' + formatHuman(m));
}

process.exit(passed === total ? 0 : 1);