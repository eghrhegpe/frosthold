#!/usr/bin/env node
// Assemble frosthold-threejs.html from src/.
//
//   node build.mjs            build and overwrite frosthold-threejs.html
//   node build.mjs --check    build in memory and fail if the file on disk is stale (no write)
//
// How the split works: src/template.html is the original page with the module body replaced by the marker
// /*__FROSTHOLD_MODULE__*/. Every src/*.js is a slice of ONE module scope, concatenated in filename order
// (00-, 10-, ... 70-) — there are no import/export statements between parts, so any function or top-level
// variable in one file is visible to the others, exactly like the single-file version. The two `import`
// lines at the top of src/00-scene.js are dropped here because the browser resolves them via the importmap
// in the template; tests/core.mjs drops the same two lines when it runs the built file in Node.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, 'src');
const outFile = path.join(here, 'frosthold-threejs.html');
const MARKER = '/*__FROSTHOLD_MODULE__*/';
const STYLE_MARKER = '/*__FROSTHOLD_STYLES__*/';

const template = fs.readFileSync(path.join(srcDir, 'template.html'), 'utf8');
if (!template.includes(MARKER)) { console.error('src/template.html 缺少占位符', MARKER); process.exit(2); }
if (!template.includes(STYLE_MARKER)) { console.error('src/template.html 缺少占位符', STYLE_MARKER); process.exit(2); }
const styles = ['base.css', 'mobile.css', 'lesson.css'].map(file => fs.readFileSync(path.join(srcDir, 'ui', file), 'utf8')).join('\n');

const parts = fs.readdirSync(srcDir).filter(f => f.endsWith('.js')).sort();
if (!parts.length) { console.error('src/ 下没有 .js 文件'); process.exit(2); }

let body = '';
for (const f of parts) {
  let text = fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/\r\n/g, '\n');
  if (!text.endsWith('\n')) text += '\n';           // every part closes its own last line
  body += text;
}
// (the two `import` lines at the top of src/00-scene.js stay in the output: the browser resolves them through
//  the importmap in the template. tests/core.mjs strips them itself when it runs the file in Node, where the
//  bare specifiers 'three' / 'three/addons/…' cannot be resolved.)
const eol = template.includes('\r\n') ? '\r\n' : '\n';   // the template file decides the line-ending style
if (eol === '\r\n') body = body.replace(/\n/g, '\r\n');
const out = template.replace(STYLE_MARKER, () => styles).replace(MARKER, () => body);

if (process.argv.includes('--check')) {
  if (!fs.existsSync(outFile)) { console.error('build --check FAILED: frosthold-threejs.html 尚未构建（构建产物不入库）—— 运行 `node build.mjs`'); process.exit(1); }
  const onDisk = fs.readFileSync(outFile, 'utf8');
  if (onDisk === out) { console.log(`build --check OK: frosthold-threejs.html 与 src/ 一致（${parts.length} 个模块，${Buffer.byteLength(out)} 字节）`); process.exit(0); }
  console.error('build --check FAILED: frosthold-threejs.html 落后于 src/ —— 先运行 `node build.mjs`');
  // point at the first module whose content is not reflected in the file, when possible
  for (const f of parts) {
    const text = fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/\r\n/g, '\n');
    const probe = text.split('\n').find(l => l.trim().length > 40 && !/^\s*import /.test(l));
    if (probe && !onDisk.includes(probe.trim().slice(0, 40))) console.error('  未进入构建的模块:', f);
  }
  process.exit(1);
}

fs.writeFileSync(outFile, out);
console.log(`built frosthold-threejs.html: ${parts.length} modules (${parts.join(', ')}), ${Buffer.byteLength(out)} bytes`);
