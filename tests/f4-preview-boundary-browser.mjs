// Small regression for F4 territory preview state boundaries:
// shared clear path, mobile<->desktop breakpoint migration, close-page cleanup,
// consecutive territory switches, full mobile/detail field parity, and an
// independent desktop (non-touch) context. Run after `node build.mjs`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const here=path.dirname(fileURLToPath(import.meta.url));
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
const mobileQuery='(max-width: 600px), (pointer: coarse) and (max-width: 1024px)';
const {chromium}=loadPlaywright();
const browser=await chromium.launch({executablePath:findChromium(),args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
const num=v=>{const n=Number(v)||0;return Number.isInteger(n)?String(n):String(Math.round(n*10)/10)};

function attachPage(p){
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 p.on('pageerror',e=>errors.push(String(e)));
 p.on('dialog',d=>d.accept());
}
// Static guard for the page-transition contract: activePage may only be assigned in its
// declaration and inside transitionPage(); new navigation entries must go through it.
const srcDir=path.join(here,'..','src');
const directPageWrites=[];
for(const file of fs.readdirSync(srcDir).filter(f=>f.endsWith('.js'))){
 const lines=fs.readFileSync(path.join(srcDir,file),'utf8').split('\n');
 lines.forEach((line,i)=>{
  if(/\bactivePage\s*=(?!=)/.test(line)&&!/\blet activePage=/.test(line)&&!/^\s*activePage=page;\s*$/.test(line))directPageWrites.push(`${file}:${i+1}:${line.trim()}`);
 });
}
assert.deepEqual(directPageWrites,[],'direct activePage assignments must go through transitionPage(): '+directPageWrites.join(' | '));
const pagesSource=fs.readFileSync(path.join(srcDir,'70-pages.js'),'utf8');
assert.match(pagesSource,/function transitionPage\(page\)\{[\s\S]*?activePage=page;[\s\S]*?if\(page!=='land'\)clearTerritoryPreview\(\);[\s\S]*?renderPage\(\);[\s\S]*?refreshTerritoryOverlay\(\);[\s\S]*?\}/,'transitionPage must clear non-land preview, render, and refresh overlay');

async function waitReady(p){
 await p.waitForFunction(()=>window.GameAPI&&document.getElementById('loading')?.classList.contains('hide'),null,{timeout:30000});
}
async function waitLayout(p,mobile){
 await p.waitForFunction(({q,expect})=>matchMedia(q).matches===expect,{q:mobileQuery,expect:mobile},{timeout:10000});
}
async function waitPreviewState(p,key,expectMobile){
 await p.waitForFunction(({key,mobile})=>{
  const o=window.GameAPI?.observe?.().territory;
  if(!o||o.preview!==key||!o.previewHighlighted||!o.overlayVisible)return false;
  const [tx,tz]=key.split(',');
  const unlock=document.querySelector('[data-action^="territory:unlock:"]');
  if(unlock?.getAttribute('data-action')!==`territory:unlock:${tx}:${tz}`)return false;
  if(mobile)return !!document.querySelector('[data-mobile-territory-detail="true"]')&&!!document.querySelector('[data-territory-detail-actions]');
  return !!document.querySelector('[data-territory-preview]')&&!document.querySelector('[data-mobile-territory-detail="true"]');
 },{key,mobile:expectMobile},{timeout:30000});
}
async function waitManagerState(p,mobile){
 await p.waitForFunction(m=>{
  const o=window.GameAPI?.observe?.().territory;
  if(!o||o.preview!==null||o.previewHighlighted)return false;
  if(m)return !!document.querySelector('[data-territory-manager-mobile]')&&!document.querySelector('[data-mobile-territory-detail="true"]');
  return !!document.querySelector('[data-territory-panel]')&&!document.querySelector('[data-territory-manager-mobile]')&&!document.querySelector('[data-mobile-territory-detail="true"]')&&!document.querySelector('[data-territory-preview]');
 },mobile,{timeout:30000});
}
async function waitClosed(p){
 await p.waitForFunction(()=>{
  const panel=document.querySelector('#pagePanel'),o=window.GameAPI?.observe?.().territory;
  return !panel?.classList.contains('open')&&o?.preview===null&&!o.previewHighlighted&&!o.overlayVisible;
 },null,{timeout:10000});
}
async function openLandOn(p){
 const open=await p.locator('#pagePanel.open').count();
 const title=open?await p.locator('#pageTitle').textContent():'';
 if(!open||!/土地|领土预览/.test(title||'')){
  await p.click('#navPages [data-page="land"]');
  await p.waitForFunction(()=>{
   const panel=document.querySelector('#pagePanel');
   return !!panel?.classList.contains('open')&&/土地|领土预览/.test(document.querySelector('#pageTitle')?.textContent||'');
  },null,{timeout:10000});
 }
}
async function setViewportOn(p,w,h,mobile){
 await p.setViewportSize({width:w,height:h});
 await p.waitForFunction(width=>window.innerWidth===width,w,{timeout:5000});
 await waitLayout(p,mobile);
}

async function readState(p){
 return p.evaluate(()=>{
  const o=window.GameAPI.observe().territory,key=o.preview;
  const s=key?window.GameAPI.surveyTerritory(...key.split(',').map(Number)):null;
  const q=k=>document.querySelector(`[data-territory-summary-field="${k}"]`)?.textContent||'';
  const fields=Object.fromEntries([...document.querySelectorAll('[data-territory-preview-field]')].map(e=>[e.dataset.territoryPreviewField,e.textContent||'']));
  const folds=Object.fromEntries([...document.querySelectorAll('[data-territory-detail-fold]')].map(e=>[e.dataset.territoryDetailFold,{text:e.querySelector('p')?.textContent||'',open:e.open}]));
  const content=document.querySelector('#pageContent'),panel=document.querySelector('#pagePanel'),footer=document.querySelector('[data-territory-detail-actions]');
  const card=document.querySelector('[data-territory-preview]')||document.querySelector('[data-territory-detail-head]');
  const fr=footer?.getBoundingClientRect(),pr=panel?.getBoundingClientRect(),cr=card?.getBoundingClientRect();
  return {o,key,survey:s,
   detail:!!document.querySelector('[data-mobile-territory-detail="true"]'),
   manager:!!document.querySelector('[data-territory-manager-mobile]'),
   inline:!!document.querySelector('[data-territory-preview]'),
   summary:{forest:q('forest'),minerals:q('minerals'),arable:q('arable'),water:q('water')},
   fields,folds,previewText:document.querySelector('[data-territory-preview]')?.textContent||'',
   unlock:document.querySelector('[data-action^="territory:unlock:"]')?.getAttribute('data-action')||'',
   previewButtons:document.querySelectorAll('[data-action^="territory:preview:"]').length,
   panelOpen:!!panel?.classList.contains('open'),title:document.querySelector('#pageTitle')?.textContent||'',
   scroll:{top:content?.scrollTop||0,max:content?Math.max(0,content.scrollHeight-content.clientHeight):0},
   footerIn:!!footer&&fr.top>=pr.top-1&&fr.bottom<=pr.bottom+1&&fr.bottom<=window.innerHeight+1,
   cardInPanel:!!card&&cr.top>=pr.top-1&&cr.bottom<=pr.bottom+1};
 });
}
function assertSurveyFields(label,fields,s){
 assert.match(fields.forest,new RegExp(`${s.geography.forestCells} 森林格`),label+' forest cells');
 assert.match(fields.forest,new RegExp(`${s.geography.matureTrees} 棵成树`),label+' mature trees');
 assert.match(fields.forest,new RegExp(`可清木材 ${num(s.geography.clearWood)}`),label+' clear wood');
 assert.match(fields.minerals,new RegExp(`地下石料 ${num(s.minerals.stone.remaining)}`),label+' stone');
 assert.match(fields.minerals,new RegExp(`铁矿石 ${num(s.minerals.ore.remaining)}`),label+' ore');
 assert.match(fields.minerals,new RegExp(`地表露岩 ${s.geography.visibleRockCells} 格`),label+' visible rock');
 assert.match(fields.water,new RegExp(`${s.geography.water} 格水域 · ${s.geography.shore} 格河岸`),label+' water');
 assert.match(fields.arable,new RegExp(`3×3 农田候选 ${s.arable.farmAnchors} 处 · 单格耕地候选 ${s.arable.plotAnchors} 处`),label+' arable');
}
function assertSummaryFields(label,summary,s){
 assert.match(summary.forest,new RegExp(`森林\\s*${s.geography.matureTrees}\\s*成树 · ${s.geography.forestCells} 森林格`),label+' forest summary');
 assert.match(summary.minerals,new RegExp(`矿藏\\s*${num(s.minerals.stone.remaining)}\\s*地下石料 · 铁矿 ${num(s.minerals.ore.remaining)}`),label+' mineral summary');
 assert.match(summary.arable,new RegExp(`农业\\s*${s.arable.farmAnchors}\\s*3×3 农田候选 · 耕地 ${s.arable.plotAnchors}`),label+' arable summary');
 assert.match(summary.water,new RegExp(`水域\\s*${s.geography.water}\\s*水域格 · ${s.geography.shore} 河岸格`),label+' water summary');
}
function assertMobileFields(label,folds,s){
 const g=s.geography,m=s.minerals,a=s.arable;
 for(const k of ['forest','minerals','water','arable']){
  assert.ok(folds[k],`${label}: missing ${k} detail fold`);
  assert.equal(folds[k].open,false,`${label}: ${k} detail fold should default collapsed`);
 }
 assert.ok(folds.forest.text.includes(`${g.forestCells} 森林格 · ${g.forestTrees} 棵树（成树 ${g.matureTrees}） · 可清木材 ${num(g.clearWood)}`),`${label}: forest detail fields`);
 assert.ok(folds.minerals.text.includes(`地表露岩 ${g.visibleRockCells} 格（地表石料 ${num(g.surfaceStone)}）`),`${label}: surface rock detail fields`);
 assert.ok(folds.minerals.text.includes(`地下石料 ${num(m.stone.remaining)}（${m.stone.depositCells} 格矿床） · 铁矿石 ${num(m.ore.remaining)}（${m.ore.depositCells} 格矿床）`),`${label}: mineral detail fields`);
 assert.ok(folds.water.text.includes(`${g.water} 格水域 · ${g.shore} 格河岸`),`${label}: water detail fields`);
 assert.ok(folds.arable.text.includes(`${g.grassAndDry} 格草地/干地（草地 ${g.grassCells} + 干地 ${g.dryCells}） · 3×3 农田候选 ${a.farmAnchors} 处 · 单格耕地候选 ${a.plotAnchors} 处`),`${label}: arable detail fields`);
}
async function assertPreviewOn(p,label,expectKey,expectMobile){
 await waitPreviewState(p,expectKey,expectMobile);
 const st=await readState(p);
 assert.equal(st.key,expectKey,label+' active preview key');
 assert.equal(st.o.previewHighlighted,true,label+' overlay highlight');
 assert.equal(st.o.overlayVisible,true,label+' overlay visible');
 assert.equal(st.survey.ok,true,label+' survey ok');
 const [tx,tz]=expectKey.split(',');
 assert.equal(st.unlock,`territory:unlock:${tx}:${tz}`,label+' unlock action matches target');
 if(expectMobile){
  assert.equal(st.detail,true,label+' mobile detail');
  assert.equal(st.manager,false,label+' mobile manager hidden');
  assert.equal(st.inline,false,label+' desktop inline preview hidden');
  assertSummaryFields(label,st.summary,st.survey);
  assertMobileFields(label,st.folds,st.survey);
  assert.equal(st.footerIn,true,label+' sticky footer visible');
 }else{
  assert.equal(st.detail,false,label+' mobile detail hidden');
  assert.equal(st.manager,false,label+' mobile manager hidden on desktop');
  assert.equal(st.inline,true,label+' desktop inline preview');
  assert.match(st.previewText,new RegExp(`领土预览 \\(${tx}, ${tz}\\).*相邻 · 可解锁`),label+' desktop preview heading');
  assertSurveyFields(label,st.fields,st.survey);
 }
 return st;
}

try{
 // ── Mobile context: breakpoint migration and state cleanup ──
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
 const page=await context.newPage();attachPage(page);

 await page.goto(pathToFileURL(htmlPath).href+'?new=1&seed=2027&size=22&tutorial=0');
 await waitReady(page);
 // Create a 44x44 F4 world (same mobile path as the main browser regression).
 await page.click('#navPages [data-page="overview"]');
 await page.waitForFunction(()=>!!document.querySelector('[data-action="world:manage"]'));
 await page.click('[data-action="world:manage"]');
 await page.waitForFunction(()=>!!document.querySelector('[data-world-new-terrain]'));
 await page.selectOption('[data-world-new-terrain]','f4');
 await page.waitForFunction(()=>/F4 世界坐标/.test(document.querySelector('[data-world-new-summary]')?.textContent||''));
 await page.selectOption('[data-world-new-width]','44');
 await page.waitForFunction(()=>/F4 世界坐标 · 44×44 · 总面积 1936 格 · 初始经营面积 484 格/.test(document.querySelector('[data-world-new-summary]')?.textContent||''));
 await Promise.all([page.waitForNavigation({timeout:15000}).catch(()=>null),page.click('[data-action="world:new"]')]);
 await waitReady(page);
 await openLandOn(page);
 await waitManagerState(page,true);

 // Pick three distinct adjacent targets, preferring different resource profiles.
 const targets=await page.evaluate(()=>{
  const actions=[...document.querySelectorAll('[data-action^="territory:preview:"]')].map(b=>b.dataset.action);
  const info=actions.map(a=>{const [, ,tx,tz]=a.split(':');const s=window.GameAPI.surveyTerritory(Number(tx),Number(tz));return {action:a,key:`${tx},${tz}`,tx:Number(tx),tz:Number(tz),water:s.geography.water,ore:s.minerals.ore.remaining,farm:s.arable.farmAnchors};});
  const first=info[0];
  const water=info.find(x=>x.key!==first.key&&x.water>0)||info.find(x=>x.key!==first.key);
  const third=info.find(x=>![first.key,water.key].includes(x.key)&&x.ore>0)||info.find(x=>![first.key,water.key].includes(x.key));
  if(!first||!water||!third)throw new Error('need three adjacent targets');
  return [first,water,third];
 });
 assert.equal(new Set(targets.map(t=>t.key)).size,3);

 // 1) Mobile detail A -> back -> mobile detail B.
 await page.click(`[data-action="${targets[0].action}"]`);
 await assertPreviewOn(page,'A mobile detail',targets[0].key,true);
 await page.click('[data-action="territory:preview-close"]');
 await waitManagerState(page,true);
 let s=await readState(page);assert.equal(s.manager,true);assert.equal(s.key,null);assert.equal(s.o.previewHighlighted,false);
 await page.click(`[data-action="${targets[1].action}"]`);
 await assertPreviewOn(page,'B mobile detail',targets[1].key,true);

 // 2) Mobile detail B -> desktop width: keep target alive, switch to inline card, card visible in panel.
 await setViewportOn(page,1200,900,false);
 let migrated=await assertPreviewOn(page,'B mobile->desktop',targets[1].key,false);
 assert.equal(migrated.title,'土地');
 assert.equal(migrated.cardInPanel,true,'desktop preview card should be scrolled into the panel after resize');
 assert.ok(migrated.scroll.top>=0&&migrated.scroll.top<=migrated.scroll.max);

 // 3) Desktop inline preview: click another adjacent target C, data and highlight update together.
 await page.click(`[data-action="${targets[2].action}"]`);
 await assertPreviewOn(page,'C desktop inline',targets[2].key,false);

 // 4) Desktop inline preview C -> mobile width: drill-down detail restores at top with target C.
 await setViewportOn(page,390,844,true);
 let back=await assertPreviewOn(page,'C desktop->mobile',targets[2].key,true);
 assert.equal(back.title,'领土预览');
 assert.equal(back.scroll.top,0,'mobile detail should open at its top after resize');

 // 5) Closing the panel clears preview and hides the overlay highlight immediately.
 await page.click('#pageClose');
 await waitClosed(page);
 const closed=await readState(page);
 assert.equal(closed.panelOpen,false);assert.equal(closed.key,null);assert.equal(closed.o.previewHighlighted,false);assert.equal(closed.o.overlayVisible,false);

 // 6) Reopen land on mobile -> fresh manager, no stale detail or preview.
 await openLandOn(page);
 await waitManagerState(page,true);
 let fresh=await readState(page);assert.equal(fresh.manager,true);assert.equal(fresh.detail,false);assert.equal(fresh.key,null);assert.equal(fresh.o.previewHighlighted,false);
 assert.equal(fresh.o.overlayVisible,true);

 // 7) Switch preview A -> desktop -> non-land page: shared clearTerritoryPreview path hides highlight.
 await page.click(`[data-action="${targets[0].action}"]`);
 await assertPreviewOn(page,'A mobile detail before page switch',targets[0].key,true);
 await setViewportOn(page,1200,900,false);
 await assertPreviewOn(page,'A desktop before page switch',targets[0].key,false);
 await page.click('#navPages [data-page="overview"]');
 await page.waitForFunction(()=>/聚落/.test(document.querySelector('#pageTitle')?.textContent||'')&&window.GameAPI.observe().territory.preview===null&&!window.GameAPI.observe().territory.previewHighlighted&&!window.GameAPI.observe().territory.overlayVisible,null,{timeout:10000});
 const switched=await readState(page);
 assert.match(switched.title,/聚落/);
 assert.equal(switched.key,null);assert.equal(switched.o.previewHighlighted,false);assert.equal(switched.o.overlayVisible,false);
 assert.equal(switched.inline,false);

 // 8) Manager layout switches mobile->desktop->mobile with no preview: both layouts stay usable at top.
 await setViewportOn(page,390,844,true);
 await openLandOn(page);
 await waitManagerState(page,true);
 const before=await page.evaluate(()=>{const c=document.querySelector('#pageContent');c.scrollTop=Math.min(48,Math.max(0,c.scrollHeight-c.clientHeight));return {top:c.scrollTop,max:c.scrollHeight-c.clientHeight};});
 assert.ok(before.top>0,'mobile manager should be scrollable before resize');
 await setViewportOn(page,1200,900,false);
 await waitManagerState(page,false);
 const desk=await readState(page);
 assert.equal(desk.manager,false);assert.equal(desk.key,null);assert.equal(desk.scroll.top,0,'manager layout switch starts desktop layout at top');
 await setViewportOn(page,390,844,true);
 await waitManagerState(page,true);
 const mob=await readState(page);
 assert.equal(mob.manager,true);assert.equal(mob.key,null);assert.equal(mob.scroll.top,0,'manager layout switch starts mobile layout at top');
 await context.close();

 // ── Independent desktop (non-touch) context: real mouse click, scroll, and responsive return ──
 const desktopContext=await browser.newContext({viewport:{width:1200,height:900},isMobile:false,hasTouch:false});
 const dpage=await desktopContext.newPage();attachPage(dpage);
 await dpage.goto(pathToFileURL(htmlPath).href+'?new=1&seed=2027&size=44&terrain=f4&tutorial=0');
 await waitReady(dpage);
 const dInit=await dpage.evaluate(()=>window.GameAPI.observe().territory);
 assert.equal(dInit.ownedCount,4);assert.equal(dInit.ownedCells,484);assert.equal(dInit.totalTerritories,16);
 await openLandOn(dpage);
 await waitManagerState(dpage,false);
 let dLand=await readState(dpage);
 assert.equal(dLand.manager,false);assert.equal(dLand.detail,false);assert.equal(dLand.previewButtons,8);
 const dAction=await dpage.locator('[data-action^="territory:preview:"]').first().getAttribute('data-action');
 const dKey=dAction.split(':').slice(2).join(',');
 // Real mouse click on the adjacent preview button in a non-touch desktop context.
 await dpage.click(`[data-action="${dAction}"]`);
 let dInline=await assertPreviewOn(dpage,'desktop context inline',dKey,false);
 assert.equal(dInline.inline,true);
 assert.equal(dInline.cardInPanel,true,'desktop preview card should be visible inside the panel');
 // Desktop page scroll: panel keeps preview/highlight; preview card remains reachable at top.
 const dScroll=await dpage.evaluate(()=>{
  const c=document.querySelector('#pageContent');c.scrollTop=c.scrollHeight;
  const o=window.GameAPI.observe().territory;
  return {top:c.scrollTop,max:c.scrollHeight-c.clientHeight,ov:o.overlayVisible,hl:o.previewHighlighted,key:o.preview};
 });
 assert.equal(dScroll.ov,true);assert.equal(dScroll.hl,true);assert.equal(dScroll.key,dKey);
 if(dScroll.max>0)assert.ok(dScroll.top>0,'desktop panel content should scroll');
 await dpage.evaluate(()=>{document.querySelector('#pageContent').scrollTop=0});
 dInline=await readState(dpage);
 assert.equal(dInline.cardInPanel,true,'preview card visible after returning to top');
 // Desktop narrow width behaves as mobile detail (width-only media query, still non-touch context), then recovers to desktop.
 await dpage.setViewportSize({width:390,height:844});
 await dpage.waitForFunction(()=>window.innerWidth===390,null,{timeout:5000});
 await waitLayout(dpage,true);
 let dMobile=await assertPreviewOn(dpage,'desktop context -> narrow mobile width',dKey,true);
 assert.equal(dMobile.title,'领土预览');assert.equal(dMobile.scroll.top,0,'narrow detail starts at top');
 await dpage.setViewportSize({width:1200,height:900});
 await dpage.waitForFunction(()=>window.innerWidth===1200,null,{timeout:5000});
 await waitLayout(dpage,false);
 dInline=await assertPreviewOn(dpage,'desktop context -> desktop recovery',dKey,false);
 assert.equal(dInline.title,'土地');assert.equal(dInline.cardInPanel,true);

 // ── Page-transition closure: lesson/challenge, page: action, and challenge attach/detach ──
 async function assertNoPreviewOnPage(pageName,expectOverlay=false){
  await dpage.waitForFunction(({pageName,expectOverlay})=>{
   const o=window.GameAPI?.observe?.().territory;
   return document.querySelector('#pageContent')?.dataset.page===pageName&&o?.preview===null&&!o.previewHighlighted&&o.overlayVisible===expectOverlay;
  },{pageName,expectOverlay},{timeout:10000});
  const st=await dpage.evaluate(()=>({
   page:document.querySelector('#pageContent')?.dataset.page,
   preview:window.GameAPI.observe().territory.preview,
   highlighted:window.GameAPI.observe().territory.previewHighlighted,
   overlay:window.GameAPI.observe().territory.overlayVisible,
   inline:!!document.querySelector('[data-territory-preview]'),
   detail:!!document.querySelector('[data-mobile-territory-detail="true"]'),
   manager:!!document.querySelector('[data-territory-panel]')
  }));
  assert.equal(st.page,pageName,pageName+' active page');
  assert.equal(st.preview,null,pageName+' preview cleared');
  assert.equal(st.highlighted,false,pageName+' highlight cleared');
  assert.equal(st.overlay,expectOverlay,pageName+' overlay visibility');
  assert.equal(st.inline,false,pageName+' inline card gone');
  assert.equal(st.detail,false,pageName+' mobile detail gone');
  return st;
 }
 async function openFirstDesktopPreview(label){
  await dpage.waitForFunction(()=>!!document.querySelector('[data-action^="territory:preview:"]'),null,{timeout:10000});
  const action=await dpage.locator('[data-action^="territory:preview:"]').first().getAttribute('data-action');
  const key=action.split(':').slice(2).join(',');
  await dpage.click(`[data-action="${action}"]`);
  await assertPreviewOn(dpage,label,key,false);
  return key;
 }
 // Enter the five-year-challenge observability layer through the real overview button.
 await dpage.click('#navPages [data-page="overview"]');
 await dpage.waitForFunction(()=>!!document.querySelector('[data-lesson="enter"]'),null,{timeout:10000});
 await dpage.click('[data-lesson="enter"]');
 await dpage.waitForFunction(()=>document.querySelector('#pageContent')?.dataset.page==='lesson'&&!document.getElementById('lessonBar').hidden,null,{timeout:10000});
 // 1) Land preview -> challenge header (#lessonOpen) -> land page must be a clean manager.
 await dpage.click('#navPages [data-page="land"]');
 await waitManagerState(dpage,false);
 await openFirstDesktopPreview('challenge-nav source preview');
 await dpage.click('#lessonOpen');
 await assertNoPreviewOnPage('lesson');
 await dpage.click('#navPages [data-page="land"]');
 await waitManagerState(dpage,false);
 let afterNav=await readState(dpage);
 assert.equal(afterNav.key,null);assert.equal(afterNav.inline,false);assert.equal(afterNav.detail,false);

 // 2) Land preview -> delegated page: action (economy) -> land page must be clean.
 await openFirstDesktopPreview('page-action source preview');
 const injectedPageAction=await dpage.evaluate(()=>{
  const b=document.createElement('button');b.id='qa-page-action';b.dataset.action='page:economy';document.querySelector('#pageContent').appendChild(b);b.click();return true;
 });
 assert.equal(injectedPageAction,true);
 await assertNoPreviewOnPage('economy');
 await dpage.click('#navPages [data-page="land"]');
 await waitManagerState(dpage,false);

 // 3) lessonBar auto-switch after a real "快进 60 秒检查" stop must clear preview too.
 await dpage.click('#lessonOpen');
 await dpage.waitForFunction(()=>document.querySelector('#pageContent')?.dataset.page==='lesson',null,{timeout:10000});
 await dpage.click('[data-lesson="next"]');
 await dpage.waitForFunction(()=>window.GameAPI.challenge.current().paused===false,null,{timeout:10000});
 await dpage.click('#navPages [data-page="land"]');
 await waitManagerState(dpage,false);
 await openFirstDesktopPreview('lessonStopped source preview');
 await dpage.evaluate(()=>window.GameAPI.advance(60));
 await dpage.waitForFunction(()=>document.querySelector('#pageContent')?.dataset.page==='lesson',null,{timeout:15000});
 await assertNoPreviewOnPage('lesson');
 await dpage.click('#navPages [data-page="land"]');
 await waitManagerState(dpage,false);

 // 4) Real "打开土地工具" entry from a land preview must also leave a clean build page, and returning is a manager.
 await openFirstDesktopPreview('open-build-group source preview');
 await dpage.click('[data-open-build-group="land"]');
 await assertNoPreviewOnPage('build',true);
 await dpage.click('#navPages [data-page="land"]');
 await waitManagerState(dpage,false);

 // 5) Challenge leave via real lesson button -> overview transition is clean; return to land is a manager.
 await dpage.click('#lessonOpen');
 await dpage.waitForFunction(()=>document.querySelector('#pageContent')?.dataset.page==='lesson',null,{timeout:10000});
 await dpage.click('[data-lesson="leave"]');
 await assertNoPreviewOnPage('overview');
 await dpage.click('#navPages [data-page="land"]');
 await waitManagerState(dpage,false);

 await desktopContext.close();

 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS F4 preview boundaries: shared clear path, mobile<->desktop migration, close cleanup, 3-target parity, condition waits, independent desktop context, page-transition closure');
} finally {
 await browser.close();
}
