// src/ 模块拼接顺序的唯一事实来源（build.mjs / tests/core.mjs T0.1 /
// tools/bloat-report.mjs / tests/verify_event_catalog.mjs 都必须走这里，
// 避免再出现第二套 readdirSync + sort 规则）。
//
// 规则：
//   1. src 顶层 *.js 按文件名排序（00-, 10-, 11-, ... 71-）；
//   2. src/buildings/**/*.js 按相对 src 的 posix 路径排序，作为一整组插入到
//      10-defs-buildings.js 之后、11-p2-hooks.js 之前。
//      这样建筑注册表/零件模块在 11-p2-hooks.js 与 60-persistence-loop.js
//      末尾 load()（会调用 makeBuilding）之前完成注册。
//
// 注意：src/ui/ 下是 CSS（由 build.mjs 单独读取），不是 JS 模块；
// 本函数只收集 src 顶层与 src/buildings/ 子树。

import fs from 'node:fs';
import path from 'node:path';

const TOP_ANCHOR = '10-defs-buildings.js';
const NEXT_ANCHOR_PREFIX = '11-';

function walkJs(dir, relPrefix, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      walkJs(full, rel, out);
    } else if (ent.isFile() && ent.name.endsWith('.js')) {
      out.push(rel.split(path.sep).join('/'));
    }
  }
}

// 建筑子树内部顺序：core/（注册表/材质/配色）→ parts/（共享零件）→ 其余分类目录按名排序。
// 分类目录里的模型文件在顶层就调用 registerBuildingModel()，必须先于它们执行 core/。
const BUILDING_GROUP_ORDER = { core: 1, parts: 2 };
function compareBuildingModules(a, b) {
  const group = p => p.split('/')[1] || '';
  const rank = p => (p === 'buildings/core/registry.js' ? 0
    : (group(p) in BUILDING_GROUP_ORDER ? BUILDING_GROUP_ORDER[group(p)] : 3));
  const d = rank(a) - rank(b);
  if (d) return d;
  return a < b ? -1 : a > b ? 1 : 0;
}

// 返回相对 src 的模块路径数组（posix 分隔符），顺序即拼接/加载顺序。
export function listSourceModules(srcDir) {
  const top = fs.readdirSync(srcDir, { withFileTypes: true })
    .filter(d => d.isFile() && d.name.endsWith('.js'))
    .map(d => d.name)
    .sort();

  const buildingsDir = path.join(srcDir, 'buildings');
  const sub = [];
  if (fs.existsSync(buildingsDir)) {
    walkJs(buildingsDir, 'buildings', sub);
  }
  sub.sort(compareBuildingModules);

  const libDir = path.join(srcDir, 'lib');
  const lib = [];
  if (fs.existsSync(libDir)) {
    for (const ent of fs.readdirSync(libDir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.endsWith('.mjs')) lib.push('lib/' + ent.name);
    }
    lib.sort();
  }

  let insertAt = top.findIndex(f => f === TOP_ANCHOR);
  if (insertAt === -1) {
    // 兜底：找不到 10 号文件时，插到第一个 11- 号文件之前；再不行就追加到末尾。
    insertAt = top.findIndex(f => f.startsWith(NEXT_ANCHOR_PREFIX));
    if (insertAt === -1) insertAt = top.length;
  } else {
    insertAt += 1; // 10-defs-buildings.js 之后
  }

  return [...top.slice(0, insertAt), ...sub, ...lib, ...top.slice(insertAt)];
}

// 读取某个模块的源码（统一用 posix 相对路径拼绝对路径）。
export function readSourceModule(srcDir, relPath) {
  return fs.readFileSync(path.join(srcDir, relPath), 'utf8');
}

// src/lib/*.mjs are real ES modules so Node tests can import them directly; the single-HTML
// build has one shared script scope with no imports, so top-level `export ` keywords are
// stripped when inlining. build.mjs and tests/core.mjs T0.1 must both call this helper.
export function inlineSourceModule(text) {
  return text.replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
}
