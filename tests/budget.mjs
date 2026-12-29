#!/usr/bin/env node
// 防臃肿预算门禁（纯 Node，不启动浏览器）。
//
//   node tests/budget.mjs             跑硬门禁，输出 BUDGET SUMMARY: N/N passed
//   node tests/budget.mjs --report    门禁后附加完整人类可读体检报告
//
// 数据来源：tools/bloat-report.mjs 的 collectMetrics()（与 `node tools/bloat-report.mjs`
// 完全同一套扫描逻辑）。阈值唯一事实来源是该文件的 THRESHOLDS。
//
// ── 阈值与调整规则 ────────────────────────────────────────────────────────────
// 基线：origin/main 84d3560（R5 整合后），37 个 src 模块 / src*.js 386,395 B /
// 构建 HTML 411,723 B / p2 根写入键 64 / 场景 s19–s32 共 14 个。
// 阈值在基线之上留约 5–10% 余量（R5 新增 trade/frost 两模块与多人实验/贸易/早霜 API）：
//   模块 37→40（+8.1%）、src 386,395→410,000 B（+6.1%）、
//   HTML 411,723→435,000 B（+5.7%）、p2 键 64→70（+9.4%）。
// R5 相对 R4 的增量：HTML +47,526 B（+13.0%）、src +46,634 B、模块 +2、p2 键 +16。
// 下次 R6 若再超线，优先精简/合并已有模块或退休旧实验分支，而不是继续上调。
// 超阈值时不要直接上调数字：先审视新增模块/字节/注册键的真实价值（是否可合并、
// 诊断代码是否可懒加载、旧实验分支是否可删除）。确需提高基线，必须在 commit message
// 写明：新基线、上调理由、新增内容与不可压缩原因，并同步更新本文件注释、
// tools/bloat-report.mjs 的 THRESHOLDS 与 _analysis/bloat-r5.md。
// tests/vendor 是浏览器测试的 Three.js 本地镜像（约 2 MB），不进生产 HTML，
// 只做体积提示（WARN），不作为硬失败；_analysis/experiments 同为本地归档。

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectMetrics, formatHuman, THRESHOLDS } from '../tools/bloat-report.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);

const m = collectMetrics({ buildIfMissing: true });

const checks = [];
function gate(name, ok, detail) {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [budget] ${name}: ${detail}`);
}
function warn(name, detail) {
  console.log(`WARN [budget] ${name}: ${detail}`);
}

// 1) src 模块数
gate(
  `src 模块数 ≤ ${THRESHOLDS.maxModules}`,
  m.src.moduleCount <= THRESHOLDS.maxModules,
  `${m.src.moduleCount}/${THRESHOLDS.maxModules}`
);

// 2) src/*.js 拼接字节（template/css 另计，见报告）
gate(
  `src/*.js 字节 ≤ ${THRESHOLDS.maxSrcJsBytes.toLocaleString('en-US')} B`,
  m.src.jsBytes <= THRESHOLDS.maxSrcJsBytes,
  `${m.src.jsBytes.toLocaleString('en-US')}/${THRESHOLDS.maxSrcJsBytes.toLocaleString('en-US')} B`
);

// 3) 构建 HTML 字节（缺失时 collectMetrics 已尝试自动 build；构建失败则硬失败）
if (m.html.buildError) {
  gate('构建 HTML 可生成', false, `node build.mjs 失败：${m.html.buildError.split('\n')[0]}`);
} else {
  gate(
    `构建 HTML 字节 ≤ ${THRESHOLDS.maxHtmlBytes.toLocaleString('en-US')} B`,
    m.html.exists && m.html.bytes <= THRESHOLDS.maxHtmlBytes,
    m.html.exists
      ? `${m.html.bytes.toLocaleString('en-US')}/${THRESHOLDS.maxHtmlBytes.toLocaleString('en-US')} B`
      : 'HTML 不存在且自动构建失败（先手动 node build.mjs 排查）'
  );
}

// 4) p2 根级写入/注册键
gate(
  `p2 根写入/注册键 ≤ ${THRESHOLDS.maxP2RootKeys}`,
  m.p2.rootKeyCount <= THRESHOLDS.maxP2RootKeys,
  `${m.p2.rootKeyCount}/${THRESHOLDS.maxP2RootKeys}`
);

// 5) 场景编号唯一（与 tests/audit.py scan_scenario_files 同口径的纯 Node 实现）
gate(
  '浏览器场景编号无撞号',
  m.scenarios.duplicates.length === 0,
  m.scenarios.duplicates.length
    ? m.scenarios.duplicates.map(d => `s${d.number}=[${d.files.join(', ')}]`).join('；')
    : `${m.scenarios.count} 个场景，编号 ${m.scenarios.numbers.join(',')}`
);

// 6) 文件名前缀与文件内 S<N>. 标签一致
gate(
  '场景文件名与内部 S 标签一致',
  m.scenarios.labelMismatches.length === 0,
  m.scenarios.labelMismatches.length
    ? m.scenarios.labelMismatches.map(x => `${x.file}(期望 S${x.number}，实际 ${x.labels.join('/')})`).join('；')
    : '全部一致'
);

// ── 仅提示、不影响通过数的归档/镜像体积 ──────────────────────────────────────
if (m.dirs['tests/vendor'].exists && m.dirs['tests/vendor'].bytes > THRESHOLDS.warnVendorBytes) {
  warn('tests/vendor 本地 Three.js 镜像',
    `${(m.dirs['tests/vendor'].bytes / 1024 / 1024).toFixed(1)} MiB > 提示线 ${(THRESHOLDS.warnVendorBytes / 1024 / 1024).toFixed(0)} MiB；不进生产 HTML，可保留，但更新镜像时记录版本与体积。`);
}
if (m.dirs['_analysis'].exists && m.dirs['_analysis'].bytes > THRESHOLDS.warnAnalysisBytes) {
  warn('_analysis 归档体积',
    `${(m.dirs['_analysis'].bytes / 1024 / 1024).toFixed(1)} MiB > 提示线 ${(THRESHOLDS.warnAnalysisBytes / 1024 / 1024).toFixed(0)} MiB；截图/报告不进构建，可按轮次归档或清理旧截图。`);
}
if (m.dirs['experiments'].exists && m.dirs['experiments'].bytes > THRESHOLDS.warnExperimentsBytes) {
  warn('experiments 探针体积',
    `${(m.dirs['experiments'].bytes / 1024 / 1024).toFixed(1)} MiB > 提示线 ${(THRESHOLDS.warnExperimentsBytes / 1024 / 1024).toFixed(0)} MiB；一次性数据可考虑移出仓库。`);
}
if (m.dirs['tests'].exists && m.dirs['tests'].bytes > THRESHOLDS.warnTestsBytes) {
  warn('tests 总体积',
    `${(m.dirs['tests'].bytes / 1024 / 1024).toFixed(1)} MiB > 提示线 ${(THRESHOLDS.warnTestsBytes / 1024 / 1024).toFixed(0)} MiB（主要是 vendor/截图/日志）。`);
}

const passed = checks.filter(c => c.ok).length;
const total = checks.length;
console.log(`BUDGET SUMMARY: ${passed}/${total} passed`);

if (args.includes('--report')) {
  console.log('\n' + formatHuman(m));
}

process.exit(passed === total ? 0 : 1);
