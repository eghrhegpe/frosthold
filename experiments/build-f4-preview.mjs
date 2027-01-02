#!/usr/bin/env node
// Build the standalone offline F4 preview HTML by inlining the pure-JS core
// into experiments/f4-preview-template.html. No network / external assets.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const corePath = path.join(here, 'f4-terrain-core.js');
const templatePath = path.join(here, 'f4-preview-template.html');
let outPath = path.join(here, 'f4-terrain-preview.html');
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--out=')) outPath = path.resolve(arg.slice(6));
}

const core = fs.readFileSync(corePath, 'utf8');
const template = fs.readFileSync(templatePath, 'utf8');
if (!template.includes('/*__F4_CORE__*/')) throw new Error('template is missing /*__F4_CORE__*/ placeholder');
if (core.includes('</script')) throw new Error('core contains a closing script tag');
const html = template.replace('/*__F4_CORE__*/', core);
if (!html.includes('window.F4Terrain')) throw new Error('F4Terrain core was not inlined');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html, 'utf8');
const bytes = Buffer.byteLength(html, 'utf8');
console.log(`built ${outPath} (${(bytes / 1024).toFixed(1)} KiB, self-contained)`);
