// Real Chromium/WebGL regression for the F4 world-manager entry and land territory UI.
// Run after `node build.mjs`: node tests/f4-world-territory-browser.mjs [--out-dir=/tmp/...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const here=path.dirname(fileURLToPath(import.meta.url));
let outDir=null;
for(const arg of process.argv.slice(2))if(arg.startsWith('--out-dir='))outDir=path.resolve(arg.slice(10));
if(outDir)fs.mkdirSync(outDir,{recursive:true});
function loadPlaywright(){
 for(const c of ['/opt/vm/preinstall/npm-global/lib/node_modules/playwright/index.js','playwright']){
  try{return require(c)}catch(_){}
 }
 throw new Error('playwright not found');
}
function findChromium(){
 for(const p of ['/usr/local/bin/chromium','/usr/local/bin/chromium-browser','/usr/bin/chromium'])if(fs.existsSync(p))return p;
 throw new Error('chromium binary not found');
}
const htmlPath=path.join(here,'..','frosthold-threejs.html');
if(!fs.existsSync(htmlPath))throw new Error('frosthold-threejs.html missing; run node build.mjs first');
const {chromium}=loadPlaywright();
const browser=await chromium.launch({executablePath:findChromium(),args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
try{
 const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1});
 const page=await context.newPage();
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('dialog',d=>d.accept());
 const ready=async()=>{await page.waitForFunction(()=>window.GameAPI&&document.getElementById('loading')?.classList.contains('hide'),null,{timeout:20000});await page.waitForTimeout(700)};
 const openOverview=async()=>{
  if(!(await page.locator('#pagePanel.open').count())){await page.click('#navPages [data-page="overview"]');await page.waitForTimeout(150)}
  if(!(await page.locator('[data-world-manager]').count())){await page.click('[data-action="world:manage"]');await page.waitForTimeout(150)}
 };
 const createWorld=async()=>{await Promise.all([page.waitForNavigation({timeout:15000}).catch(()=>null),page.click('[data-action="world:new"]')]);await ready()};

 await page.goto(pathToFileURL(htmlPath).href+'?new=1&seed=2027&size=22&tutorial=0');
 await ready();
 await openOverview();
 await page.selectOption('[data-world-new-terrain]','f4');await page.waitForTimeout(180);
 let summary=await page.locator('[data-world-new-summary]').textContent();
 assert.match(summary,/F4 世界坐标 · 22×22 · 总面积 484 格 · 初始经营面积 484 格/);
 await page.selectOption('[data-world-new-width]','44');await page.waitForTimeout(180);
 summary=await page.locator('[data-world-new-summary]').textContent();
 assert.match(summary,/F4 世界坐标 · 44×44 · 总面积 1936 格 · 初始经营面积 484 格/);
 await createWorld();
 let o=await page.evaluate(()=>window.GameAPI.observe());
 assert.equal(o.terrainVersion,3);assert.equal(o.territory.ownedCount,4);assert.equal(o.territory.totalTerritories,16);
 assert.equal(o.territory.ownedCells,484);assert.equal(o.territory.totalCells,1936);assert.equal(o.territory.unlockable.length,8);
 await openOverview();
 const rows=await page.evaluate(()=>[...document.querySelectorAll('[data-world-terrain]')].map(e=>e.textContent));
 assert.ok(rows.some(t=>/F4 世界坐标 · 44×44（共 1936 格） · 初始经营区 484 格/.test(t)),rows.join('\n'));
 let saved=await page.evaluate(()=>{window.GameAPI.snapshot();const d=JSON.parse(localStorage.getItem('frosthold-three-save'));return {w:d.world.width,h:d.world.height,tv:d.world.terrainVersion,territories:d.world.territories}});
 assert.equal(saved.w,44);assert.equal(saved.h,44);assert.equal(saved.tv,3);assert.equal(saved.territories.length,4);

 // Land page: overlay visible, preview buttons present; preview shows resource distribution without unlocking; confirm unlock expands ownership and area.
 await page.click('#navPages [data-page="land"]');await page.waitForTimeout(450);
 let land=await page.evaluate(()=>({ov:window.GameAPI.observe().territory.overlayVisible,panel:document.querySelector('[data-territory-panel]')?.textContent||'',previewButtons:document.querySelectorAll('[data-action^="territory:preview:"]').length,unlockButtons:document.querySelectorAll('[data-action^="territory:unlock:"]').length}));
 assert.equal(land.ov,true);assert.match(land.panel,/已拥有 4\/16 块/);assert.equal(land.previewButtons,8);assert.equal(land.unlockButtons,0);
 if(outDir)await page.screenshot({path:path.join(outDir,'f4-land-before.png')});
 await page.click('[data-action^="territory:preview:"]');await page.waitForTimeout(400);
 const preview=await page.evaluate(()=>{
  const o=window.GameAPI.observe(),card=document.querySelector('[data-territory-preview]');
  return {ov:o.territory.overlayVisible,owned:o.territory.ownedCount,cells:o.territory.ownedCells,card:card?.textContent||'',
   forest:document.querySelector('[data-territory-preview-field="forest"]')?.textContent||'',
   minerals:document.querySelector('[data-territory-preview-field="minerals"]')?.textContent||'',
   water:document.querySelector('[data-territory-preview-field="water"]')?.textContent||'',
   arable:document.querySelector('[data-territory-preview-field="arable"]')?.textContent||'',
   unlockButtons:document.querySelectorAll('[data-action^="territory:unlock:"]').length};
 });
 assert.equal(preview.ov,true);assert.equal(preview.owned,4);assert.equal(preview.cells,484);
 assert.equal(preview.unlockButtons,1);assert.match(preview.card,/领土预览/);assert.match(preview.card,/相邻 · 可解锁/);
 assert.match(preview.forest,/森林格 · \d+ 棵成树 · 可清木材/);
 assert.match(preview.minerals,/地表露岩 \d+ 格.*地下石料 \d+.*铁矿石 \d+/);
 assert.match(preview.water,/格水域 · \d+ 格河岸/);
 assert.match(preview.arable,/格草地\/干地.*3×3 农田候选 \d+ 处 · 单格耕地候选 \d+ 处/);
 if(outDir)await page.screenshot({path:path.join(outDir,'f4-land-preview.png')});
 await page.click('[data-action^="territory:unlock:"]');await page.waitForTimeout(500);
 o=await page.evaluate(()=>window.GameAPI.observe());
 assert.equal(o.territory.ownedCount,5);assert.equal(o.territory.ownedCells,605);assert.equal(o.territory.overlayVisible,true);
 const savedAfter=await page.evaluate(()=>JSON.parse(localStorage.getItem('frosthold-three-save')).world.territories);
 assert.equal(savedAfter.length,5);
 assert.equal(await page.locator('[data-territory-preview]').count(),0);
 const msg=await page.locator('#status').textContent();assert.match(msg,/已解锁领土/);
 if(outDir)await page.screenshot({path:path.join(outDir,'f4-land-after.png')});

 // Overlay hidden in normal overview; shown again in building placement mode; hidden on Esc.
 await page.click('#navPages [data-page="overview"]');await page.waitForTimeout(350);
 assert.equal(await page.evaluate(()=>window.GameAPI.observe().territory.overlayVisible),false);
 await page.evaluate(()=>document.querySelector('#buildbar [data-build="house"]')?.click());await page.waitForTimeout(300);
 let bm=await page.evaluate(()=>({mode:document.body.dataset.buildMode,ov:window.GameAPI.observe().territory.overlayVisible}));
 assert.equal(bm.mode,'house');assert.equal(bm.ov,true);
 await page.keyboard.press('Escape');await page.waitForTimeout(300);
 assert.equal(await page.evaluate(()=>window.GameAPI.observe().territory.overlayVisible),false);

 // Reload restores unlocked territory; then UI creates a 22×22 F4 world and retains the 44 world.
 await page.reload();await ready();
 o=await page.evaluate(()=>window.GameAPI.observe());
 assert.equal(o.terrainVersion,3);assert.equal(o.territory.ownedCount,5);assert.equal(o.territory.overlayVisible,false);
 await openOverview();
 await page.selectOption('[data-world-new-terrain]','f4');await page.waitForTimeout(150);
 await createWorld();
 o=await page.evaluate(()=>window.GameAPI.observe());
 assert.equal(o.terrainVersion,3);assert.equal(o.territory.ownedCount,4);assert.equal(o.territory.totalTerritories,4);
 assert.equal(o.territory.ownedCells,484);assert.equal(o.territory.unlockable.length,0);
 await openOverview();
 const rowCount=await page.locator('[data-world-id]').count();assert.ok(rowCount>=2,'old 44 world should remain listed');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS F4 world-manager creation (22/44), land territory unlock, overlay visibility, persistence and reload');
} finally {
 await browser.close();
}
