// Real Chromium/WebGL regression for the F4 mobile territory preview drill-down.
// Run after `node build.mjs`: node tests/f4-preview-mobile-browser.mjs [--out-dir=/tmp/...]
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
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
 const page=await context.newPage();
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('dialog',d=>d.accept());
 const ready=async()=>{await page.waitForFunction(()=>window.GameAPI&&document.getElementById('loading')?.classList.contains('hide'),null,{timeout:20000});await page.waitForTimeout(700)};
 const openLand=async()=>{
  if(!(await page.locator('#pagePanel.open').count())){await page.click('#navPages [data-page="land"]');await page.waitForTimeout(250)}
 };

 await page.goto(pathToFileURL(htmlPath).href+'?new=1&seed=2027&size=22&tutorial=0');
 await ready();
 assert.equal(await page.locator('#pagePanel.open').count(),0,'mobile should boot with map visible and panel closed');

 // Create a 44x44 F4 world through the mobile world-manager path.
 await page.click('#navPages [data-page="overview"]');await page.waitForTimeout(200);
 await page.click('[data-action="world:manage"]');await page.waitForTimeout(250);
 await page.selectOption('[data-world-new-terrain]','f4');await page.waitForTimeout(180);
 await page.selectOption('[data-world-new-width]','44');await page.waitForTimeout(180);
 const summary=await page.locator('[data-world-new-summary]').textContent();
 assert.match(summary,/F4 世界坐标 · 44×44 · 总面积 1936 格 · 初始经营面积 484 格/);
 await Promise.all([page.waitForNavigation({timeout:15000}).catch(()=>null),page.click('[data-action="world:new"]')]);
 await ready();
 await openLand();

 // State 1: land management — owned area/count and adjacent list, no inline preview card.
 const manager=await page.evaluate(()=>({
  open:!!document.querySelector('#pagePanel.open'),
  manager:!!document.querySelector('[data-territory-manager-mobile]'),
  detail:document.querySelectorAll('[data-mobile-territory-detail]').length,
  panel:document.querySelector('[data-territory-panel]')?.textContent||'',
  previewButtons:document.querySelectorAll('[data-action^="territory:preview:"]').length,
  inlinePreview:document.querySelectorAll('[data-territory-preview]').length,
  stats:[...document.querySelectorAll('[data-territory-manager-mobile] .statCard b')].map(e=>e.textContent.trim()),
  title:document.querySelector('#pageTitle')?.textContent||'',
  o:window.GameAPI.observe().territory
 }));
 assert.equal(manager.open,true);assert.equal(manager.manager,true);assert.equal(manager.detail,0);
 assert.match(manager.panel,/已拥有 4\/16 块/);assert.equal(manager.previewButtons,8);assert.equal(manager.inlinePreview,0);
 assert.deepEqual(manager.stats,['484','4/16']);
 assert.equal(manager.o.overlayVisible,true);assert.equal(manager.o.preview,null);assert.equal(manager.o.previewHighlighted,false);
 assert.match(manager.title,/土地/);
 // Scroll management content to exercise return-position restoration.
 const scroller='#pageContent';
 const savedScroll=await page.evaluate(sel=>{const c=document.querySelector(sel);c.scrollTop=Math.min(80,c.scrollHeight-c.clientHeight);return {top:c.scrollTop,max:c.scrollHeight-c.clientHeight}},scroller);
 if(outDir)await page.screenshot({path:path.join(outDir,'mobile-f4-land-before.png')});

 // Enter preview detail by selecting the first adjacent territory.
 const target=await page.locator('[data-action^="territory:preview:"]').first().getAttribute('data-action');
 const [, ,tx,tz]=target.split(':');
 await page.click('[data-action^="territory:preview:"]');await page.waitForTimeout(350);

 // State 2: dedicated drill-down detail, all four summaries visible, details folded by default.
 const detail=await page.evaluate(({tx,tz,sel})=>{
  const s=window.GameAPI.surveyTerritory(Number(tx),Number(tz));
  const o=window.GameAPI.observe().territory;
  const q=k=>document.querySelector(`[data-territory-summary-field="${k}"]`)?.textContent||'';
  const folds=[...document.querySelectorAll('[data-territory-detail-fold]')];
  const c=document.querySelector(sel),panel=document.querySelector('#pagePanel'),footer=document.querySelector('[data-territory-detail-actions]');
  const fr=footer?.getBoundingClientRect(),pr=panel?.getBoundingClientRect(),br=footer?.querySelector('button')?.getBoundingClientRect();
  return {survey:s,o,detail:!!document.querySelector('[data-mobile-territory-detail="true"]'),
   manager:document.querySelectorAll('[data-territory-manager-mobile]').length,
   unlockList:document.querySelectorAll('[data-territory-unlock-list]').length,
   quickButtons:document.querySelectorAll('[data-quick]').length,
   head:document.querySelector('[data-territory-detail-head]')?.textContent||'',
   title:document.querySelector('#pageTitle')?.textContent||'',
   moreHidden:document.querySelector('#toolMore')?.hidden,
   forest:q('forest'),minerals:q('minerals'),arable:q('arable'),water:q('water'),
   folds:folds.map(d=>({key:d.dataset.territoryDetailFold,open:d.open,summary:d.querySelector('summary')?.textContent||'',body:d.querySelector('p')?.textContent||''})),
   footer:!!footer,footerText:footer?.textContent||'',unlockButtons:document.querySelectorAll('[data-action^="territory:unlock:"]').length,
   footerInView:fr&&fr.top>=pr.top-1&&fr.bottom<=pr.bottom+1&&fr.bottom<=window.innerHeight+1,
   buttonWidth:br?Math.round(br.width):0,
   scroll:{top:c.scrollTop,max:c.scrollHeight-c.clientHeight,client:c.clientHeight},
   panelH:Math.round(pr.height)};
 },{tx,tz,sel:scroller});
 assert.equal(detail.detail,true);assert.equal(detail.manager,0);assert.equal(detail.unlockList,0);assert.equal(detail.quickButtons,0);
 assert.equal(detail.o.overlayVisible,true);assert.equal(detail.o.preview,tx+','+tz);
 assert.equal(detail.o.previewHighlighted,true,'map overlay must carry the preview highlight');
 assert.match(detail.head,new RegExp(`\\(${tx}, ${tz}\\).*领土预览`));
 assert.match(detail.head,/相邻 · 可解锁/);assert.match(detail.head,/外围领土/);assert.match(detail.head,/121 格/);
 assert.equal(detail.title,'领土预览');assert.equal(detail.moreHidden,true);
 assert.equal(detail.survey.ok,true);
 assert.match(detail.forest,new RegExp(`森林\\s*${detail.survey.geography.matureTrees}\\s*成树`));
 assert.match(detail.minerals,new RegExp(`矿藏\\s*${detail.survey.minerals.stone.remaining}\\s*地下石料`));
 assert.match(detail.minerals,new RegExp(`铁矿 ${detail.survey.minerals.ore.remaining}`));
 assert.match(detail.arable,new RegExp(`农业\\s*${detail.survey.arable.farmAnchors}\\s*3×3 农田候选`));
 assert.match(detail.water,new RegExp(`水域\\s*${detail.survey.geography.water}\\s*水域格`));
 assert.match(detail.water,new RegExp(`${detail.survey.geography.shore} 河岸格`));
 assert.deepEqual(detail.folds.map(f=>f.key),['forest','minerals','water','arable']);
 assert.ok(detail.folds.every(f=>!f.open),'resource details must default to collapsed');
 assert.match(detail.folds[0].summary,/森林与木材/);assert.match(detail.folds[0].body,/森林格/);assert.match(detail.folds[1].body,/地下石料/);
 assert.equal(detail.footer,true);assert.match(detail.footerText,/确认解锁（无消耗）/);assert.equal(detail.unlockButtons,1);
 assert.equal(detail.footerInView,true,`sticky unlock footer should be inside panel: ${JSON.stringify(detail)}`);
 assert.ok(detail.buttonWidth>250,'unlock button should span the mobile footer');
 if(outDir)await page.screenshot({path:path.join(outDir,'mobile-f4-land-preview.png')});

 // Expand one resource fold and scroll the detail content; footer and map highlight stay put.
 await page.click('[data-territory-detail-fold="forest"] summary');await page.waitForTimeout(100);
 assert.equal(await page.locator('[data-territory-detail-fold="forest"]').evaluate(el=>el.open),true);
 const sticky=await page.evaluate(sel=>{
  const c=document.querySelector(sel),panel=document.querySelector('#pagePanel'),footer=document.querySelector('[data-territory-detail-actions]');
  c.scrollTop=c.scrollHeight;
  const fr=footer.getBoundingClientRect(),pr=panel.getBoundingClientRect();
  return {scrollTop:c.scrollTop,footerBottom:Math.round(fr.bottom),panelBottom:Math.round(pr.bottom),inside:fr.top>=pr.top-1&&fr.bottom<=pr.bottom+1,button:document.querySelector('[data-action^="territory:unlock:"]')?.getBoundingClientRect().height||0,o:window.GameAPI.observe().territory};
 },scroller);
 assert.ok(sticky.scrollTop>0,'detail content should scroll after expanding a fold');
 assert.equal(sticky.inside,true,`sticky footer should remain visible after scroll: ${JSON.stringify(sticky)}`);
 assert.ok(sticky.button>=44);
 assert.equal(sticky.o.preview,tx+','+tz);assert.equal(sticky.o.previewHighlighted,true);assert.equal(sticky.o.overlayVisible,true);
 if(outDir)await page.screenshot({path:path.join(outDir,'mobile-f4-land-preview-scrolled.png')});

 // Back returns to management, keeps map view (panel stays mounted; state-only change) and restores list scroll.
 await page.click('[data-action="territory:preview-close"]');await page.waitForTimeout(300);
 const back=await page.evaluate(sel=>{const c=document.querySelector(sel);return {manager:!!document.querySelector('[data-territory-manager-mobile]'),detail:document.querySelectorAll('[data-mobile-territory-detail]').length,scrollTop:c.scrollTop,o:window.GameAPI.observe().territory,title:document.querySelector('#pageTitle')?.textContent||'',open:!!document.querySelector('#pagePanel.open')};},scroller);
 assert.equal(back.manager,true);assert.equal(back.detail,0);assert.equal(back.open,true);assert.equal(back.o.preview,null);assert.equal(back.o.previewHighlighted,false);
 assert.equal(back.o.overlayVisible,true);assert.match(back.title,/土地/);
 assert.ok(Math.abs(back.scrollTop-Math.min(savedScroll.top,savedScroll.max))<=2,`list scroll restored: saved ${savedScroll.top}, got ${back.scrollTop}`);

 // Re-enter preview and unlock: state 3 returns to land management and refreshes territory stats.
 await page.click('[data-action^="territory:preview:"]');await page.waitForTimeout(300);
 assert.equal(await page.evaluate(()=>window.GameAPI.observe().territory.previewHighlighted),true);
 await page.click('[data-action^="territory:unlock:"]');await page.waitForTimeout(450);
 const after=await page.evaluate(()=>{
  const o=window.GameAPI.observe().territory;
  return {owned:o.ownedCount,cells:o.ownedCells,unlockable:o.unlockable.length,preview:o.preview,highlighted:o.previewHighlighted,ov:o.overlayVisible,
   manager:!!document.querySelector('[data-territory-manager-mobile]'),detail:document.querySelectorAll('[data-mobile-territory-detail]').length,
   panel:document.querySelector('[data-territory-panel]')?.textContent||'',stats:[...document.querySelectorAll('[data-territory-manager-mobile] .statCard b')].map(e=>e.textContent.trim()),
   msg:document.querySelector('#status')?.textContent||'',saved:JSON.parse(localStorage.getItem('frosthold-three-save')).world.territories.length};
 });
 assert.equal(after.owned,5);assert.equal(after.cells,605);assert.equal(after.ov,true);assert.equal(after.preview,null);assert.equal(after.highlighted,false);
 assert.equal(after.manager,true);assert.equal(after.detail,0);assert.match(after.panel,/已拥有 5\/16 块/);assert.deepEqual(after.stats,['605','5/16']);
 assert.match(after.msg,/已解锁领土/);assert.equal(after.saved,5);
 if(outDir)await page.screenshot({path:path.join(outDir,'mobile-f4-land-after.png')});

 // Reload restores unlocked ownership and mobile starts on the map with no stale preview highlight.
 await page.reload();await ready();
 const reload=await page.evaluate(()=>({o:window.GameAPI.observe().territory,open:!!document.querySelector('#pagePanel.open')}));
 assert.equal(reload.o.ownedCount,5);assert.equal(reload.o.ownedCells,605);assert.equal(reload.open,false);assert.equal(reload.o.preview,null);assert.equal(reload.o.previewHighlighted,false);
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS F4 mobile territory drill-down preview, sticky unlock footer, map highlight, scroll restore and unlock refresh');
} finally {
 await browser.close();
}
