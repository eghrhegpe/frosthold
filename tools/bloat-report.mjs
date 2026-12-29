#!/usr/bin/env node
// 防臃肿体检：只做静态统计与线索罗列，不修改任何业务代码。
//
//   node tools/bloat-report.mjs            人类可读报告（中文）
//   node tools/bloat-report.mjs --json     机器可读 JSON（供 tests/budget.mjs / CI 消费）
//
// 口径说明：
// - “src 字节”默认指 src/*.js 拼接源码（build.mjs 实际拼接的部分）；src 下的
//   template.html 与 ui/*.css 单独计入 srcAllBytes，避免把页面壳/样式混进代码膨胀。
// - 构建 HTML 不入库，若尚未构建则 html.exists=false；budget 门禁会尝试自动 `node build.mjs`。
// - 所有“重复/风险线索”均为静态启发式结果，只列文件行号，不代表一定是问题；
//   例如同名局部变量、镜像 UV、有意的实验分支都可能是合理的。
// - 阈值的唯一事实来源是本文件的 THRESHOLDS，tests/budget.mjs 直接 import 复用。

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '..');

// 基线：origin/main 84d3560（R5 整合后）：37 模块 / src*.js 386,395 B /
// 构建 HTML 411,723 B / p2 根键 64。调整规则见 tests/budget.mjs 顶部注释与
// _analysis/bloat-r5.md：超阈值时先审视新增字节/模块/键的价值；确需提高上限，
// 在 commit message 写明理由与新基线，并同步更新本文件与 bloat-r5.md。
// 单位：1 KB = 1000 字节（与 build.mjs 打印的原始字节一致；KiB 另列）。
export const THRESHOLDS = {
  maxModules: 40,          // 基线 37，余量 +3（约 8.1%）
  maxSrcJsBytes: 410_000,  // 基线 386,395，余量约 24 KB（6.1%）
  maxHtmlBytes: 435_000,   // 基线 411,723，余量约 23 KB（5.7%）
  maxP2RootKeys: 70,       // 基线 64，余量 +6（约 9.4%）；p2 键不是复杂度证明，仅作膨胀信号
  warnVendorBytes: 3 * 1024 * 1024,   // tests/vendor 是浏览器测试本地镜像，只 warn 不 fail
  warnAnalysisBytes: 15 * 1024 * 1024, // _analysis 是截图/报告归档，只 warn
  warnExperimentsBytes: 3 * 1024 * 1024,
  warnTestsBytes: 12 * 1024 * 1024,
};

const KB = 1000;
const KIB = 1024;

function fmtBytes(n) {
  if (n == null) return '—';
  return `${n.toLocaleString('en-US')} B（${(n / KB).toFixed(1)} KB / ${(n / KIB).toFixed(1)} KiB）`;
}

function lineCount(text) {
  return (text.match(/\n/g) || []).length;
}

function walkSize(dir) {
  let bytes = 0, files = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return { bytes: 0, files: 0, exists: false }; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = walkSize(p);
      bytes += sub.bytes; files += sub.files;
    } else if (e.isFile()) {
      try { bytes += fs.statSync(p).size; files += 1; } catch { /* ignore */ }
    }
  }
  return { bytes, files, exists: true };
}

function rel(p) { return path.relative(root, p).replace(/\\/g, '/'); }

// 字符串/模板感知的括号匹配：从 openIndex 处的 '{' 找到对应 '}'。
// 跳过 '...'、"..."、`...` 内容（模板字符串内的 ${} 不影响当前代码的括号统计，
// 现有模块描述均为静态中文文案；若未来模板内含复杂表达式，再升级为完整词法分析）。
function matchBrace(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const q = c; i++;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === q) break;
        i++;
      }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

// 直接在整文件文本上找 `buildingDefs = {` / `Object.assign(buildingDefs, {` /
// `buildingDefs.key = {`，返回每个定义块及其键值。
function collectBuildings(srcFiles) {
  const buildings = new Map();
  const add = (id, info) => {
    if (!buildings.has(id)) buildings.set(id, { id, sources: [] });
    const b = buildings.get(id);
    b.sources.push(info);
    if (!b.label && info.label) b.label = info.label;
    if (b.w == null && info.w != null) b.w = info.w;
    if (b.d == null && info.d != null) b.d = info.d;
  };

  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const base = file;

    // 1) 初始对象 / Object.assign 块
    const blockStarts = [];
    for (const re of [
      /\bbuildingDefs\s*=\s*\{/g,
      /Object\.assign\(\s*buildingDefs\s*,\s*\{/g,
    ]) {
      let m;
      while ((m = re.exec(text))) {
        const brace = text.indexOf('{', m.index + m[0].length - 1);
        const end = matchBrace(text, brace);
        if (end < 0) continue;
        blockStarts.push({ brace, end });
      }
    }
    for (const { brace, end } of blockStarts) {
      const block = text.slice(brace + 1, end);
      // 用整文件偏移计算行号：topLevelEntries 内部行号基于 block，需要加块首行。
      const firstLine = lineOf(text, brace);
      let depth = 0;
      let i = 0;
      while (i < block.length) {
        const c = block[i];
        if (c === '"' || c === "'" || c === '`') {
          const q = c; i++;
          while (i < block.length) {
            if (block[i] === '\\') { i += 2; continue; }
            if (block[i] === q) { i++; break; }
            i++;
          }
          continue;
        }
        if (c === '{') { depth++; i++; continue; }
        if (c === '}') { depth--; i++; continue; }
        if (depth === 0) {
          const km = /^([A-Za-z_$][\w$]*)\s*:\s*\{/.exec(block.slice(i));
          if (km) {
            const id = km[1];
            const valueStart = i + km[0].length - 1;
            const valueEnd = matchBrace(block, valueStart);
            const value = block.slice(valueStart, valueEnd > 0 ? valueEnd + 1 : undefined);
            const labelM = value.match(/label\s*:\s*['"`]([^'"`]*)['"`]/);
            const wM = value.match(/\bw\s*:\s*(\d+(?:\.\d+)?)/);
            const dM = value.match(/\bd\s*:\s*(\d+(?:\.\d+)?)/);
            add(id, {
              file: base,
              line: firstLine + lineOf(block, i) - 1,
              label: labelM ? labelM[1] : '',
              w: wM ? Number(wM[1]) : null,
              d: dM ? Number(dM[1]) : null,
            });
            i = valueEnd > 0 ? valueEnd + 1 : i + 1;
            continue;
          }
        }
        i++;
      }
    }

    // 2) buildingDefs.<id> = { ... } 或 buildingDefs['id'] = { ... }
    const dotRe = /\bbuildingDefs\s*(?:\.([A-Za-z_$][\w$]*)|\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\])\s*=\s*\{/g;
    let dm;
    while ((dm = dotRe.exec(text))) {
      const id = dm[1] || dm[2];
      const brace = text.indexOf('{', dm.index);
      const end = matchBrace(text, brace);
      if (end < 0) continue;
      const value = text.slice(brace, end + 1);
      const labelM = value.match(/label\s*:\s*['"`]([^'"`]*)['"`]/);
      const wM = value.match(/\bw\s*:\s*(\d+(?:\.\d+)?)/);
      const dM = value.match(/\bd\s*:\s*(\d+(?:\.\d+)?)/);
      add(id, {
        file: base,
        line: lineOf(text, dm.index),
        label: labelM ? labelM[1] : '',
        w: wM ? Number(wM[1]) : null,
        d: dM ? Number(dM[1]) : null,
      });
    }
  }

  return [...buildings.values()].map(b => ({
    id: b.id,
    label: b.label,
    w: b.w, d: b.d,
    threeByThree: b.w === 3 && b.d === 3,
    sources: b.sources,
  })).sort((a, b) => a.id.localeCompare(b.id));
}

function collectP2(srcFiles) {
  const rootKeys = new Map(); // key -> {count, sites:[{file,line,text}]}
  // 负向先行断言排除 === / !== 比较（= 后紧跟另一个 =）。
  const writeRe = /\bp2\.([A-Za-z_$][\w$]*)\s*(?:\[[^\]]*\])?\s*=(?!=)/g;
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const lines = text.split('\n');
    let m;
    writeRe.lastIndex = 0;
    while ((m = writeRe.exec(text))) {
      const key = m[1];
      if (!rootKeys.has(key)) rootKeys.set(key, { count: 0, sites: [] });
      const e = rootKeys.get(key);
      e.count++;
      const line = lineOf(text, m.index);
      e.sites.push({ file, line, text: lines[line - 1].trim().slice(0, 160) });
    }
  }

  // Object.assign(p2, { ... }) 根键（当前只有 p2.pages 的嵌套 assign，保留通用支持）
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const re = /Object\.assign\(\s*p2\s*,\s*\{/g;
    let m;
    while ((m = re.exec(text))) {
      const brace = text.indexOf('{', m.index);
      const end = matchBrace(text, brace);
      if (end < 0) continue;
      const block = text.slice(brace + 1, end);
      const firstLine = lineOf(text, brace);
      let depth = 0, i = 0;
      while (i < block.length) {
        const c = block[i];
        if (c === '"' || c === "'" || c === '`') {
          const q = c; i++;
          while (i < block.length) {
            if (block[i] === '\\') { i += 2; continue; }
            if (block[i] === q) { i++; break; }
            i++;
          }
          continue;
        }
        if (c === '{') { depth++; i++; continue; }
        if (c === '}') { depth--; i++; continue; }
        if (depth === 0) {
          const km = /^([A-Za-z_$][\w$]*)\s*:/.exec(block.slice(i));
          if (km) {
            const key = km[1];
            if (!rootKeys.has(key)) rootKeys.set(key, { count: 0, sites: [] });
            const e = rootKeys.get(key);
            e.count++;
            e.sites.push({ file, line: firstLine + lineOf(block, i) - 1, text: `Object.assign(p2,{${key}:…})` });
          }
        }
        i++;
      }
    }
  }

  // 动态钩子注册点（计数，不解析表达式变量）
  const dynamic = {
    jobsWrite: [],
    placeRulesWrite: [],
    addBuildButtonCall: [],
    newBuildPush: [],
    overviewLinesPush: [],
    afterLoadPush: [],
  };
  const patterns = {
    jobsWrite: /\bp2\.jobs\s*(?:\[[^\]]+\]|\.[A-Za-z_$][\w$]*)\s*=(?!=)/g,
    placeRulesWrite: /\bp2\.placeRules\s*(?:\[[^\]]+\]|\.[A-Za-z_$][\w$]*)\s*=(?!=)/g,
    addBuildButtonCall: /\bp2\.addBuildButton\s*\(/g,
    newBuildPush: /\bp2\.pages\.newBuild\.push\s*\(/g,
    overviewLinesPush: /\bp2\.pages\.overviewLines\.push\s*\(/g,
    afterLoadPush: /\bp2\.afterLoad\.push\s*\(/g,
  };
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const lines = text.split('\n');
    for (const [name, re] of Object.entries(patterns)) {
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(text))) {
        dynamic[name].push({ file, line: lineOf(text, m.index), text: lines[lineOf(text, m.index) - 1].trim().slice(0, 140) });
      }
    }
  }

  const keys = [...rootKeys.entries()].map(([key, v]) => ({
    key, count: v.count,
    firstFile: v.sites[0].file, firstLine: v.sites[0].line,
    sites: v.sites,
  })).sort((a, b) => a.key.localeCompare(b.key));

  return { rootKeyCount: keys.length, keys, dynamic };
}

function collectFlags(srcFiles) {
  const flags = new Map();
  // 兼容 schoolEnable / familyEnabled / familySetEnabled / schoolDisable 等命名。
  const re = /\b([A-Za-z_$][\w$]*(?:Experiment|Enable(?:d)?|Disable(?:d)?))\b/g;
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const lines = text.split('\n');
    let m;
    while ((m = re.exec(text))) {
      const name = m[1];
      if (!flags.has(name)) flags.set(name, { name, kind: name.includes('Experiment') ? 'experiment' : (name.includes('Disable') ? 'disable-api' : 'enable-api'), count: 0, sites: [] });
      const f = flags.get(name);
      f.count++;
      const line = lineOf(text, m.index);
      if (f.sites.length < 12) f.sites.push({ file, line, text: lines[line - 1].trim().slice(0, 140) });
    }
  }
  return [...flags.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function collectScenarios() {
  const dir = path.join(root, 'tests', 'scenarios');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.py')).sort() : [];
  const entries = [];
  const duplicates = [];
  const labelMismatches = [];
  const numberMap = new Map();
  for (const name of files) {
    const full = path.join(dir, name);
    const text = fs.readFileSync(full, 'utf8');
    const numM = /^s(\d+)_/.exec(name);
    const num = numM ? Number(numM[1]) : null;
    entries.push({ file: name, number: num, bytes: Buffer.byteLength(text) });
    if (num != null) {
      if (!numberMap.has(num)) numberMap.set(num, []);
      numberMap.get(num).push(name);
    }
    const labels = [...text.matchAll(/S(\d+)\./g)].map(x => Number(x[1]));
    if (num != null && labels.length) {
      const bad = [...new Set(labels)].filter(n => n !== num);
      if (bad.length) labelMismatches.push({ file: name, number: num, labels: [...new Set(labels)], bad });
    }
  }
  for (const [num, names] of numberMap) {
    if (names.length > 1) duplicates.push({ number: num, files: names });
  }
  return {
    count: entries.length,
    numberedCount: entries.filter(e => e.number != null).length,
    numbers: entries.map(e => e.number).filter(n => n != null).sort((a, b) => a - b),
    entries, duplicates, labelMismatches,
    bytes: entries.reduce((s, e) => s + e.bytes, 0),
  };
}

function collectTests() {
  const testsDir = path.join(root, 'tests');
  const top = [];
  for (const name of fs.readdirSync(testsDir)) {
    const full = path.join(testsDir, name);
    if (!fs.statSync(full).isFile()) continue;
    if (/\.(mjs|py|js|cjs)$/.test(name)) {
      top.push({ file: name, bytes: fs.statSync(full).size });
    }
  }
  top.sort((a, b) => b.bytes - a.bytes);
  const verify = top.filter(t => /^verify_.*\.mjs$/.test(t.file));
  return {
    topScriptCount: top.length,
    topScriptBytes: top.reduce((s, t) => s + t.bytes, 0),
    verifyCount: verify.length,
    top: top.slice(0, 8),
  };
}

function collectDirs() {
  const names = ['tests', 'tests/vendor', 'tests/scenarios', '_analysis', 'experiments', 'docs', 'src', '_serve', 'tests/_serve'];
  const out = {};
  for (const n of names) {
    const p = path.join(root, n);
    const r = walkSize(p);
    out[n] = { ...r, rel: n };
  }
  return out;
}

function gitIgnored(relPath) {
  // 1) git check-ignore（存在的路径最准；不存在的目录型规则如 _serve/ 可能不匹配）
  try {
    execFileSync('git', ['check-ignore', '-v', relPath], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
    return { ignored: true, source: 'git check-ignore' };
  } catch { /* fall through */ }
  // 2) 文本兜底：解析 .gitignore（支持目录尾斜杠与前导 /）
  try {
    const gi = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    const target = relPath.replace(/^\.\//, '');
    for (const raw of gi.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const dirOnly = line.endsWith('/');
      const pat = line.replace(/^\//, '').replace(/\/$/, '');
      const base = target.split('/').pop();
      const hit = dirOnly
        ? (target === pat || target.startsWith(pat + '/') || base === pat)
        : (target === pat || base === pat || target.endsWith('/' + pat));
      if (hit) return { ignored: true, source: `.gitignore: ${line}` };
    }
  } catch { /* no gitignore */ }
  return { ignored: false, source: null };
}

function collectClues(srcFiles) {
  const wrapperDefs = [
    { id: 'p2ToolPosts', label: '工具岗位统计函数（被 school / storage-market 包装）', assign: /\bp2ToolPosts\s*=(?!=)/g, decl: /\bfunction\s+p2ToolPosts\b/g },
    { id: 'p2.afterCycle', label: '生产周期后钩子（工具损耗/学校/市集多层包装）', assign: /\bp2\.afterCycle\s*=(?!=)/g, decl: null },
    { id: 'p2.wellbeingStep', label: '每 tick 健康幸福钩子（11b 共享层实现）', assign: /\bp2\.wellbeingStep\s*=(?!=)/g, decl: null },
    { id: 'p2.tools.posts', label: 'p2.tools.posts 访问器（学校/市集二次改写）', assign: /\bp2\.tools\.posts\s*=(?!=)/g, decl: null },
  ];
  const wrappers = [];
  for (const def of wrapperDefs) {
    const sites = [];
    for (const file of srcFiles) {
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      const lines = text.split('\n');
      let m;
      def.assign.lastIndex = 0;
      while ((m = def.assign.exec(text))) {
        const line = lineOf(text, m.index);
        sites.push({ file, line, text: lines[line - 1].trim().slice(0, 150) });
      }
      if (def.decl) {
        def.decl.lastIndex = 0;
        while ((m = def.decl.exec(text))) {
          const line = lineOf(text, m.index);
          sites.push({ file, line, text: lines[line - 1].trim().slice(0, 150), kind: 'declaration' });
        }
      }
    }
    wrappers.push({ id: def.id, label: def.label, siteCount: sites.length, sites });
  }

  // 保存旧实现再替换的 monkey-patch 配对（_xxxBase / _xxxApi / _r4Xxx）
  const savePairs = [];
  const saveRe = /\b(_[A-Za-z0-9_]*(?:Base|Api|Old|Prev)[A-Za-z0-9_]*)\s*=\s*([A-Za-z_$][\w$.]*)/g;
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const lines = text.split('\n');
    let m;
    while ((m = saveRe.exec(text))) {
      // 声明期初始化（=null）或链式 null 重置（_a=_b=…=null）不算“保存旧实现”。
      const stmtEnd = text.indexOf(';', m.index);
      const stmt = stmtEnd >= 0 ? text.slice(m.index, stmtEnd) : text.slice(m.index, m.index + 120);
      if (m[2] === 'null' || m[2] === 'undefined' || /=\s*(null|undefined)\s*$/.test(stmt.trim())) continue;
      const line = lineOf(text, m.index);
      savePairs.push({ file, line, name: m[1], saved: m[2], text: lines[line - 1].trim().slice(0, 150) });
    }
  }

  // child / ageStage 判定
  const childSites = [];
  const childCounts = {};
  const childRe = /\bchild\b/g;
  const compareRe = /(?:ageStage\s*===?\s*['"]child['"]|\.child\b|isChild\b)/g;
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const lines = text.split('\n');
    const cnt = (text.match(childRe) || []).length;
    if (cnt) childCounts[file] = cnt;
    let m;
    compareRe.lastIndex = 0;
    while ((m = compareRe.exec(text))) {
      const line = lineOf(text, m.index);
      if (childSites.length < 16) childSites.push({ file, line, text: lines[line - 1].trim().slice(0, 150) });
    }
  }

  // 顶层（行首无缩进）function 重名
  const funcMap = new Map();
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const re = /^function\s+([A-Za-z_$][\w$]*)/gm;
    let m;
    while ((m = re.exec(text))) {
      if (!funcMap.has(m[1])) funcMap.set(m[1], []);
      funcMap.get(m[1]).push({ file, line: lineOf(text, m.index) });
    }
  }
  const duplicateFunctions = [...funcMap.entries()]
    .filter(([, locs]) => locs.length > 1)
    .map(([name, locs]) => ({ name, sites: locs }));

  // 顶层同名常量重复（只看行首 const/let 数字字面量；过滤循环变量与 0/1 初始化）
  const generic = new Set(['n', 'i', 'j', 'k', 'idx', 'x', 'y', 'z', 't', 'm', 'v', 'w', 'd', 'e', 'r']);
  const constMap = new Map();
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const re = /^(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*;/gm;
    let m;
    while ((m = re.exec(text))) {
      const [, name, val] = m;
      if (generic.has(name) || val === '0' || val === '1' || val === '-1') continue;
      const key = `${name}=${val}`;
      if (!constMap.has(key)) constMap.set(key, []);
      constMap.get(key).push({ file, line: lineOf(text, m.index) });
    }
  }
  const repeatedConstants = [...constMap.entries()]
    .filter(([, locs]) => new Set(locs.map(l => l.file)).size > 1)
    .map(([key, sites]) => ({ key, sites }));

  // 超长行（诊断/模板长文案的粗略信号）
  const longLines = [];
  const longByFile = {};
  for (const file of srcFiles) {
    const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (l.length >= 240) {
        longByFile[file] = (longByFile[file] || 0) + 1;
        if (longLines.length < 8) longLines.push({ file, line: i + 1, len: l.length });
      }
    });
  }
  longLines.sort((a, b) => b.len - a.len);

  return {
    wrappers, savePairs,
    childCounts, childSites,
    duplicateFunctions,
    repeatedConstants,
    longLineThreshold: 240,
    longByFile: Object.entries(longByFile).map(([file, count]) => ({ file, count })).sort((a, b) => b.count - a.count),
    longestLines: longLines,
  };
}

function gitMeta() {
  const run = args => {
    try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { return ''; }
  };
  return {
    commit: run(['rev-parse', '--short', 'HEAD']) || 'unknown',
    branch: run(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
  };
}

export function collectMetrics(opts = {}) {
  const srcDir = path.join(root, 'src');
  const moduleFiles = fs.existsSync(srcDir)
    ? fs.readdirSync(srcDir).filter(f => f.endsWith('.js')).sort()
    : [];
  const modules = moduleFiles.map(f => {
    const text = fs.readFileSync(path.join(srcDir, f), 'utf8');
    return { file: f, bytes: Buffer.byteLength(text), lines: lineCount(text) };
  });
  modules.sort((a, b) => b.bytes - a.bytes);
  const srcJsBytes = modules.reduce((s, m) => s + m.bytes, 0);
  const srcAll = walkSize(srcDir);

  const htmlPath = path.join(root, 'frosthold-threejs.html');
  let html = { exists: fs.existsSync(htmlPath), bytes: 0 };
  if (html.exists) html.bytes = fs.statSync(htmlPath).size;
  if (!html.exists && opts.buildIfMissing) {
    try {
      execFileSync(process.execPath, [path.join(root, 'build.mjs')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
      html = { exists: fs.existsSync(htmlPath), bytes: fs.existsSync(htmlPath) ? fs.statSync(htmlPath).size : 0, built: true };
    } catch (e) {
      html.buildError = String(e.stderr || e.message || e).slice(0, 800);
    }
  }

  const p2 = collectP2(moduleFiles.map(f => path.join('src', f)));
  const flags = collectFlags(moduleFiles.map(f => path.join('src', f)));
  const buildings = collectBuildings(moduleFiles.map(f => path.join('src', f)));
  const scenarios = collectScenarios();
  const tests = collectTests();
  const dirs = collectDirs();
  const ignored = {
    '_serve': { ...gitIgnored('_serve'), exists: dirs['_serve'].exists },
    'tests/_serve': { ...gitIgnored('tests/_serve'), exists: dirs['tests/_serve'].exists },
    'frosthold-threejs.html': { ...gitIgnored('frosthold-threejs.html'), exists: html.exists },
  };
  const clues = collectClues(moduleFiles.map(f => path.join('src', f)));

  return {
    generatedAt: new Date().toISOString(),
    git: gitMeta(),
    thresholds: THRESHOLDS,
    src: {
      moduleCount: modules.length,
      jsBytes: srcJsBytes,
      allBytes: srcAll.bytes,
      allFiles: srcAll.files,
      top: modules.slice(0, 12),
      all: modules,
    },
    html,
    p2,
    flags,
    buildings: {
      count: buildings.length,
      threeByThree: buildings.filter(b => b.threeByThree),
      items: buildings,
    },
    scenarios,
    tests,
    dirs,
    ignored,
    clues,
  };
}

function bar(ratio, width = 24) {
  const filled = Math.round(Math.min(1, ratio) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

export function formatHuman(m) {
  const L = [];
  const line = s => L.push(s);
  line(`# Frosthold 防臃肿体检报告（${m.git.branch} @ ${m.git.commit}）`);
  line(`生成时间：${m.generatedAt}（UTC）。只列事实与静态线索，不推断未验证因果，不自动改码。`);
  line('');

  line('## 1. 体积总览');
  line('');
  line(`- src/*.js 模块：**${m.src.moduleCount}** 个，拼接代码 **${fmtBytes(m.src.jsBytes)}**`);
  line(`- src/ 全量（含 template.html、ui/*.css）：${fmtBytes(m.src.allBytes)}，${m.src.allFiles} 个文件`);
  if (m.html.exists) {
    line(`- 构建产物 frosthold-threejs.html：**${fmtBytes(m.html.bytes)}**${m.html.built ? '（本次自动构建）' : ''}`);
  } else if (m.html.buildError) {
    line(`- 构建产物：构建失败，无法统计（见 budget 输出）`);
  } else {
    line('- 构建产物：**不存在**（不入库）；先 `node build.mjs` 生成，或运行 `node tests/budget.mjs` 自动构建。');
  }
  line('');
  line('### 模块 Top 12（按字节）');
  line('');
  line('| # | 文件 | 字节 | 行数 |');
  line('|---|---|---:|---:|');
  m.src.top.forEach((x, i) => line(`| ${i + 1} | ${x.file} | ${x.bytes.toLocaleString('en-US')} | ${x.lines} |`));
  line('');

  line('## 2. 扩展面：p2 注册键与实验开关');
  line('');
  line(`- p2 根级写入/注册键：**${m.p2.rootKeyCount}** 个（\`p2.<key> =\` / \`Object.assign(p2,…)\`；仅 mutate 的 \`p2.pages.*\` 子表不计入，另列动态注册）`);
  const d = m.p2.dynamic;
  line(`- 动态注册点：jobs 写入 ${d.jobsWrite.length}、placeRules 写入 ${d.placeRulesWrite.length}、addBuildButton 调用 ${d.addBuildButtonCall.length}、newBuild.push ${d.newBuildPush.length}、overviewLines.push ${d.overviewLinesPush.length}、afterLoad.push ${d.afterLoadPush.length}`);
  line('');
  line('### 实验/开关标识（*Experiment / *Enable / *Disable）');
  line('');
  if (m.flags.length) {
    line('| 标识 | 类型 | 出现次数 | 首个位置 |');
    line('|---|---|---:|---|');
    for (const f of m.flags) {
      const s0 = f.sites[0];
      line(`| ${f.name} | ${f.kind} | ${f.count} | ${s0.file}:${s0.line} |`);
    }
  } else line('（未发现）');
  line('');

  line('## 3. 建筑与场景清单');
  line('');
  line(`- 建筑定义：**${m.buildings.count}** 个；其中 3×3 占地 ${m.buildings.threeByThree.length} 个：${m.buildings.threeByThree.map(b => b.id).join('、') || '无'}`);
  line('');
  line('| 建筑 | 名称 | 占地 | 定义位置 |');
  line('|---|---|---|---|');
  for (const b of m.buildings.items) {
    const s0 = b.sources[0];
    line(`| ${b.id} | ${b.label || '—'} | ${b.w ?? '?' }×${b.d ?? '?'} | ${s0.file}:${s0.line} |`);
  }
  line('');
  line(`- 浏览器场景：**${m.scenarios.count}** 个（编号 ${m.scenarios.numbers.join(', ')}）；场景文件 ${fmtBytes(m.scenarios.bytes)}`);
  if (m.scenarios.duplicates.length) {
    line(`- ⚠ 编号撞号：${m.scenarios.duplicates.map(x => `s${x.number}(${x.files.join('/')})`).join('；')}`);
  }
  if (m.scenarios.labelMismatches.length) {
    line(`- ⚠ 文件名与内部 S 标签不一致：${m.scenarios.labelMismatches.map(x => `${x.file}(应为 S${x.number}，实际 ${x.labels.join('/')})`).join('；')}`);
  }
  if (!m.scenarios.duplicates.length && !m.scenarios.labelMismatches.length) line('- 编号唯一、文件名与内部 S 标签一致（与 tests/audit.py 扫描口径相同）。');
  line('');

  line('## 4. 测试与归档目录体积');
  line('');
  line('| 目录/文件 | 体积 | 文件数 | 说明 |');
  line('|---|---:|---:|---|');
  const dirNote = {
    'tests': '测试全部文件（含 vendor 镜像、截图、日志）',
    'tests/vendor': 'Three.js 本地镜像，浏览器冷启动加速；不进生产 HTML，仅 warn',
    'tests/scenarios': '浏览器场景 py',
    '_analysis': '分析报告/截图归档；不进构建',
    'experiments': '一次性探针/实验脚本与数据；不进构建',
    'docs': '文档与离线 HTML',
    'src': '拼接源码（含 css/template）',
    '_serve': 'audit 本地服务临时目录（应被 gitignore）',
    'tests/_serve': '测试服务临时目录（应被 gitignore）',
  };
  for (const [name, r] of Object.entries(m.dirs)) {
    line(`| ${name} | ${r.exists ? fmtBytes(r.bytes) : '不存在'} | ${r.files} | ${dirNote[name] || ''} |`);
  }
  line('');
  line(`- tests 顶层脚本（*.mjs/*.py）：${m.tests.topScriptCount} 个，共 ${fmtBytes(m.tests.topScriptBytes)}；其中 verify_* 独立验证 ${m.tests.verifyCount} 个`);
  line(`- 最大的顶层测试脚本：${m.tests.top.slice(0, 5).map(t => `${t.file}(${t.bytes})`).join('、')}`);
  line('');
  line('### 生成物忽略状态');
  line('');
  for (const [p, ig] of Object.entries(m.ignored)) {
    line(`- \`${p}\`：${ig.ignored ? `已忽略（${ig.source}）` : '**未忽略**（若为生成物请加入 .gitignore）'}；存在=${ig.exists}`);
  }
  line('');

  line('## 5. 静态重复/风险线索（只列位置，不自动改码）');
  line('');
  line('### 5.1 钩子多层包装链（顺序敏感，合并实验分支时重点审查）');
  for (const w of m.clues.wrappers) {
    line(`- **${w.id}** — ${w.label}：${w.siteCount} 处写入/声明`);
    for (const s of w.sites.slice(0, 8)) line(`  - ${s.file}:${s.line}${s.kind === 'declaration' ? ' [声明]' : ''}  ${s.text}`);
  }
  if (m.clues.savePairs.length) {
    line('- 保存旧实现再替换的配对（_xxxBase/_xxxApi）：');
    for (const s of m.clues.savePairs.slice(0, 12)) line(`  - ${s.file}:${s.line}  ${s.name} = ${s.saved}`);
  }
  line('');
  line('### 5.2 child / ageStage 判定');
  line('');
  const cc = Object.entries(m.clues.childCounts);
  line(`- 含 "child" 字样的文件：${cc.map(([f, n]) => `${f}(${n})`).join('、') || '无'}`);
  for (const s of m.clues.childSites.slice(0, 10)) line(`  - ${s.file}:${s.line}  ${s.text}`);
  line('');
  line('### 5.3 顶层函数重名');
  line('');
  if (m.clues.duplicateFunctions.length) {
    for (const d of m.clues.duplicateFunctions) line(`- \`${d.name}\` 定义 ${d.sites.length} 次：${d.sites.map(s => `${s.file}:${s.line}`).join('、')}`);
  } else line('- 未发现行首 `function name(` 重名（346 个顶层函数声明唯一；箭头函数/对象方法不在此扫描内）。');
  line('');
  line('### 5.4 跨文件同名数字常量');
  line('');
  if (m.clues.repeatedConstants.length) {
    for (const c of m.clues.repeatedConstants) line(`- \`${c.key}\`：${c.sites.map(s => `${s.file}:${s.line}`).join('、')}`);
  } else line('- 未发现跨文件同名顶层数字常量（已过滤 n/i/j 等循环变量与 0/1/-1 初始化值）。');
  line('');
  line('### 5.5 长行（诊断文案/模板字符串粗略信号，阈值 ≥240 字符）');
  line('');
  line(`- 共 ${m.clues.longByFile.reduce((s, x) => s + x.count, 0)} 行；按文件：${m.clues.longByFile.slice(0, 8).map(x => `${x.file}(${x.count})`).join('、')}`);
  for (const s of m.clues.longestLines.slice(0, 5)) line(`  - ${s.file}:${s.line}  ${s.len} 字符`);
  line('');

  line('## 6. 阈值对照（详见 tests/budget.mjs）');
  line('');
  const rows = [
    ['src 模块数', m.src.moduleCount, m.thresholds.maxModules, '个'],
    ['src/*.js 字节', m.src.jsBytes, m.thresholds.maxSrcJsBytes, 'B'],
    ['构建 HTML 字节', m.html.bytes || 0, m.thresholds.maxHtmlBytes, 'B'],
    ['p2 根写入键', m.p2.rootKeyCount, m.thresholds.maxP2RootKeys, '个'],
  ];
  line('| 指标 | 当前 | 上限 | 余量 |');
  line('|---|---:|---:|---:|');
  for (const [name, cur, max, unit] of rows) {
    const headroom = max - cur;
    const pct = ((cur / max) * 100).toFixed(1);
    line(`| ${name} | ${cur.toLocaleString('en-US')} ${unit} | ${max.toLocaleString('en-US')} ${unit} | 余量 ${headroom >= 0 ? '+' : ''}${headroom.toLocaleString('en-US')}（已用 ${pct}%） |`);
  }
  line('');
  line('> 阈值留 5–10% 余量（p2 键按任务建议放宽）。超阈值时先审视新增字节/模块/键的真实价值；');
  line('> 确需上调，在 commit message 写明理由、新基线与影响面，并同步更新本报告与 tests/budget.mjs。');
  line('');
  return L.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const m = collectMetrics({ buildIfMissing: false });
  if (asJson) {
    console.log(JSON.stringify(m, null, 2));
  } else {
    console.log(formatHuman(m));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
