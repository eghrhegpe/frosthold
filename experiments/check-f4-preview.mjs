#!/usr/bin/env node
// Browser smoke check + screenshot for the standalone F4 preview HTML.
// Uses the preinstalled Chromium/Playwright in this VM; no network needed.
// Run: node experiments/check-f4-preview.mjs [--out-dir=/tmp/f4-preview-check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let outDir = '/tmp/f4-preview-check';
for (const arg of process.argv.slice(2)) if (arg.startsWith('--out-dir=')) outDir = path.resolve(arg.slice(10));
fs.mkdirSync(outDir, { recursive: true });

function loadPlaywright() {
  const candidates = [
    '/opt/vm/preinstall/npm-global/lib/node_modules/playwright/index.js',
    'playwright',
  ];
  for (const c of candidates) { try { return require(c); } catch (_) {} }
  throw new Error('playwright not found');
}
function findChromium() {
  for (const p of ['/usr/local/bin/chromium', '/usr/local/bin/chromium-browser', '/usr/bin/chromium']) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('chromium binary not found');
}

const htmlPath = path.join(here, 'f4-terrain-preview.html');
if (!fs.existsSync(htmlPath)) throw new Error('preview HTML missing; run build-f4-preview.mjs first');
const { chromium } = loadPlaywright();
const browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-sandbox'] });
const errors = [];
let ok = true;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(pathToFileURL(htmlPath).href + '?seed=2027');
  await page.waitForTimeout(400);

  const info = await page.evaluate(() => ({
    title: document.title,
    status: document.getElementById('status').textContent,
    panels: document.querySelectorAll('.panel').length,
    nestedPills: [...document.querySelectorAll('#sizeTable .pill')].map(e => e.textContent),
    canvases: [...document.querySelectorAll('canvas')].map(c => [c.width, c.height]),
  }));
  if (info.panels !== 4 || info.canvases.some(([w, h]) => !w || !h)) ok = false;
  if (!info.status.includes('嵌套一致性 通过') || !info.status.includes('地形审计 通过') || !info.status.includes('经济预筛 通过')) ok = false;
  if (info.nestedPills.length !== 4 || info.nestedPills.some(t => !t.includes('一致') || t.includes('不一致'))) ok = false;
  const shot2027 = path.join(outDir, 'f4-preview-seed-2027.png');
  await page.screenshot({ path: shot2027, fullPage: true });

  // Hover tooltip on the 66x66 map
  const c66 = page.locator('.panel').nth(2).locator('canvas');
  await c66.scrollIntoViewIfNeeded();
  const box = await c66.boundingBox();
  await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.42);
  await page.waitForTimeout(120);
  const tip = await page.evaluate(() => ({
    display: getComputedStyle(document.getElementById('tooltip')).display,
    text: document.getElementById('tooltip').innerText,
  }));
  if (tip.display !== 'block' || !tip.text.includes('世界坐标')) ok = false;

  // Export JSON
  const dlPromise = page.waitForEvent('download');
  await page.locator('#exportJson').click();
  const dl = await dlPromise;
  const dlPath = path.join(outDir, dl.suggestedFilename());
  await dl.saveAs(dlPath);
  const payload = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
  if (payload.seed !== 2027 || !Object.values(payload.nested).every(Boolean) || !payload.economicAudit?.ready) ok = false;

  // Invalid seed + preset switching
  await page.fill('#seedInput', 'abc');
  await page.click('#applySeed');
  const invalid = await page.locator('#status').innerText();
  if (!invalid.includes('整数')) ok = false;
  await page.locator('#presets button', { hasText: '719' }).click();
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({
    status: document.getElementById('status').textContent,
    seed: document.getElementById('seedInput').value,
    search: location.search,
  }));
  if (after.seed !== '719' || after.search !== '?seed=719' || !after.status.includes('通过')) ok = false;
  const shot719 = path.join(outDir, 'f4-preview-seed-719.png');
  await page.screenshot({ path: shot719, fullPage: false });

  // Mobile overflow
  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForTimeout(250);
  const overflow = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  if (overflow.scrollWidth > overflow.clientWidth) ok = false;

  if (errors.length) ok = false;
  console.log(JSON.stringify({
    ok, errors, info, tooltip: { display: tip.display, firstLine: tip.text.split('\n')[0] },
    export: { file: path.basename(dlPath), seed: payload.seed, sizes: Object.keys(payload.sizes), nestedAll: Object.values(payload.nested).every(Boolean) },
    invalidMessage: invalid, afterPreset: after, mobile: overflow,
    screenshots: [shot2027, shot719],
  }, null, 2));
} finally {
  await browser.close();
}
if (!ok) process.exit(1);
