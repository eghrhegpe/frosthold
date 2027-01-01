#!/usr/bin/env node
// 独立建筑预览器构建（阶段 5）：把建筑模型真正依赖的源码拼成单个 building-viewer.html。
//
//   node tools/build-viewer.mjs            生成 building-viewer.html（产品页，CDN importmap）
//   node tools/build-viewer.mjs --check    只在内存里构建，产物不存在或过期则失败
//   node tools/build-viewer.mjs --out f    写到指定路径
//
// 复用原则：模型代码不复制，直接拼接
//   src/10-defs-buildings.js（buildingDefs / makeBuilding / boxGeo / coneGeo / outline）+ src/buildings/**/*.js
// 与游戏共用同一份模型、材质（buildings/core/materials.js）和加载顺序（tools/src-modules.mjs）。
// 不带任何模拟、HUD、存档、村民模块；页面只做「选建筑 → 旋转/变体/季节/施工阶段 → 摆拍/导出 PNG」。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSourceModules, readSourceModule } from './src-modules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const srcDir = path.join(root, 'src');
const viewerDir = path.join(here, 'building-viewer');
const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const outFile = outArg !== -1 ? path.resolve(process.cwd(), args[outArg + 1]) : path.join(root, 'building-viewer.html');

const MARKER = '/*__VIEWER_SCRIPT__*/';
const template = fs.readFileSync(path.join(viewerDir, 'template.html'), 'utf8');
if (!template.includes(MARKER)) { console.error('building-viewer/template.html 缺少占位符', MARKER); process.exit(2); }

// 模型运行时 = 10-defs-buildings.js + buildings 子树（listSourceModules 里的相对 src 路径）。
const all = listSourceModules(srcDir);
// 00-scenario.js 提供 SCENARIO（挑战目录文案开关）及 THREE、OrbitControls 导入，不含模拟。
const modelParts = ['00-scenario.js', '10-defs-buildings.js', ...all.filter(f => f.startsWith('buildings/'))];
if (!modelParts.length) { console.error('未找到建筑模型模块'); process.exit(2); }

let body = '';
for (const rel of modelParts) {
  let text = readSourceModule(srcDir, rel).replace(/\r\n/g, '\n');
  if (!text.endsWith('\n')) text += '\n';
  body += `\n// ===== ${rel} =====\n` + text;
}
const apartmentStudy = JSON.parse(fs.readFileSync(path.join(viewerDir, 'apartment-study.json'), 'utf8'));
body += `\n// ===== tools/building-viewer/apartment-study.json =====\nconst VIEWER_APARTMENT_STUDY = ${JSON.stringify(apartmentStudy).replace(/</g, '\\u003c')};\n`;
for (const extra of ['viewer-runtime.js', 'upgrade-prototypes.js', 'apartment-prototype.js', 'app.js']) {
  let text = fs.readFileSync(path.join(viewerDir, extra), 'utf8').replace(/\r\n/g, '\n');
  if (!text.endsWith('\n')) text += '\n';
  body += `\n// ===== tools/building-viewer/${extra} =====\n` + text;
}

const out = template.replace(MARKER, () => body);
if (args.includes('--check')) {
  if (!fs.existsSync(outFile)) { console.error(`building-viewer --check FAILED: ${path.relative(root, outFile)} 尚未构建`); process.exit(1); }
  if (fs.readFileSync(outFile, 'utf8') === out) { console.log(`building-viewer --check OK: ${modelParts.length} 个模型模块，${Buffer.byteLength(out)} 字节`); process.exit(0); }
  console.error('building-viewer --check FAILED: 产物落后于 src/ 或 tools/building-viewer/，请重新运行 node tools/build-viewer.mjs');
  process.exit(1);
}
fs.writeFileSync(outFile, out);
console.log(`built ${path.relative(root, outFile)}: ${modelParts.length} model modules, ${Buffer.byteLength(out)} bytes`);
