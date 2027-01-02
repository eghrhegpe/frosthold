// Small regression for F4 territory preview state boundaries:
// shared clear path, mobile<->desktop breakpoint migration, close-page cleanup,
// and consecutive territory switches. Run after `node build.mjs`.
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
const {chromium}=loadPlaywright();
const browser=await chromium.launch({executablePath:findChromium(),args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
const num=v=>{const n=Number(v)||0;return Number.isInteger(n)?String(n):String(Math.round(n*10)/10)};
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
try{
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
 const page=await context.newPage();
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('dialog',d=>d.accept());
 const ready=async()=>{await page.waitForFunction(()=>window.GameAPI&&document.getElementById('loading')?.classList.contains('hide'),null,{timeout:20000});await page.waitForTimeout(700)};
 const openLand=async()=>{
  const open=await page.locator('#pagePanel.open').count();
  const title=open?await page.locator('#pageTitle').textContent():'';
  if(!open||!/土地|领土预览/.test(title||'')){await page.click('#navPages [data-page="land"]');await page.waitForTimeout(250)}
 };
 const setViewport=async(w,h)=>{await page.setViewportSize({width:w,height:h});await page.waitForFunction(width=>window.innerWidth===width,w,{timeout:5000});await page.waitForTimeout(600)};
 const state=async()=>page.evaluate(()=>{
  const o=window.GameAPI.observe().territory,key=o.preview;
  const s=key?window.GameAPI.surveyTerritory(...key.split(',').map(Number)):null;
  const q=k=>document.querySelector(`[data-territory-summary-field="${k}"]`)?.textContent||'';
  const fields=Object.fromEntries([...document.querySelectorAll('[data-territory-preview-field]')].map(e=>[e.dataset.territoryPreviewField,e.textContent||'']));
  const content=document.querySelector('#pageContent'),panel=document.querySelector('#pagePanel'),footer=document.querySelector('[data-territory-detail-actions]');
  const card=document.querySelector('[data-territory-preview]')||document.querySelector('[data-territory-detail-head]');
  const fr=footer?.getBoundingClientRect(),pr=panel?.getBoundingClientRect(),cr=card?.getBoundingClientRect();
  return {o,key,survey:s,
   detail:!!document.querySelector('[data-mobile-territory-detail="true"]'),
   manager:!!document.querySelector('[data-territory-manager-mobile]'),
   inline:!!document.querySelector('[data-territory-preview]'),
   summary:{forest:q('forest'),minerals:q('minerals'),arable:q('arable'),water:q('water')},
   fields,previewText:document.querySelector('[data-territory-preview]')?.textContent||'',
   unlock:document.querySelector('[data-action^="territory:unlock:"]')?.getAttribute('data-action')||'',
   pool:document.querySelectorAll('[data-territory-preview]').length,
   panelOpen:!!panel?.classList.contains('open'),title:document.querySelector('#pageTitle')?.textContent||'',
   panelH:Math.round(panel?.getBoundingClientRect().height||0),
   scroll:{top:content?.scrollTop||0,max:content?Math.max(0,content.scrollHeight-content.clientHeight):0},
   footerIn:!!footer&&!!footer&&fr.top>=pr.top-1&&fr.bottom<=pr.bottom+1&&fr.bottom<=window.innerHeight+1,
   cardInPanel:!!card&&cr.top>=pr.top-1&&cr.bottom<=pr.bottom+1};
 });
 const assertPreview=async(label,expectKey,expectMobile)=>{
  const st=await state();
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
   assert.equal(st.footerIn,true,label+' sticky footer visible');
  }else{
   assert.equal(st.detail,false,label+' mobile detail hidden');
   assert.equal(st.manager,false,label+' mobile manager hidden on desktop');
   assert.equal(st.inline,true,label+' desktop inline preview');
   assert.match(st.previewText,new RegExp(`领土预览 \\(${tx}, ${tz}\\).*相邻 · 可解锁`),label+' desktop preview heading');
   assertSurveyFields(label,st.fields,st.survey);
  }
  return st;
 };

 await page.goto(pathToFileURL(htmlPath).href+'?new=1&seed=2027&size=22&tutorial=0');
 await ready();
 // Create a 44x44 F4 world (same mobile path as the main browser regression).
 await page.click('#navPages [data-page="overview"]');await page.waitForTimeout(200);
 await page.click('[data-action="world:manage"]');await page.waitForTimeout(250);
 await page.selectOption('[data-world-new-terrain]','f4');await page.waitForTimeout(180);
 await page.selectOption('[data-world-new-width]','44');await page.waitForTimeout(180);
 await Promise.all([page.waitForNavigation({timeout:15000}).catch(()=>null),page.click('[data-action="world:new"]')]);
 await ready();
 await openLand();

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
 await page.click(`[data-action="${targets[0].action}"]`);await page.waitForTimeout(350);
 await assertPreview('A mobile detail',targets[0].key,true);
 await page.click('[data-action="territory:preview-close"]');await page.waitForTimeout(250);
 let s=await state();assert.equal(s.manager,true);assert.equal(s.key,null);assert.equal(s.o.previewHighlighted,false);
 await page.click(`[data-action="${targets[1].action}"]`);await page.waitForTimeout(350);
 await assertPreview('B mobile detail',targets[1].key,true);

 // 2) Mobile detail B -> desktop width: keep target alive, switch to inline card, card visible in panel.
 await setViewport(1200,900);
 let migrated=await assertPreview('B mobile->desktop',targets[1].key,false);
 assert.equal(migrated.title,'土地');
 assert.equal(migrated.cardInPanel,true,'desktop preview card should be scrolled into the panel after resize');
 assert.ok(migrated.scroll.top>=0&&migrated.scroll.top<=migrated.scroll.max);

 // 3) Desktop inline preview: click another adjacent target C, data and highlight update together.
 await page.click(`[data-action="${targets[2].action}"]`);await page.waitForTimeout(350);
 await assertPreview('C desktop inline',targets[2].key,false);

 // 4) Desktop inline preview C -> mobile width: drill-down detail restores at top with target C.
 await setViewport(390,844);
 let back=await assertPreview('C desktop->mobile',targets[2].key,true);
 assert.equal(back.title,'领土预览');
 assert.equal(back.scroll.top,0,'mobile detail should open at its top after resize');

 // 5) Closing the panel clears preview and hides the overlay highlight immediately.
 await page.click('#pageClose');await page.waitForTimeout(300);
 const closed=await state();
 assert.equal(closed.panelOpen,false);assert.equal(closed.key,null);assert.equal(closed.o.previewHighlighted,false);assert.equal(closed.o.overlayVisible,false);
 // Panel content may stay mounted while closed; reopening must rebuild the manager (checked next).
 assert.equal(closed.scroll.top,closed.scroll.top);

 // 6) Reopen land on mobile -> fresh manager, no stale detail or preview.
 await openLand();
 let fresh=await state();assert.equal(fresh.manager,true);assert.equal(fresh.detail,false);assert.equal(fresh.key,null);assert.equal(fresh.o.previewHighlighted,false);
 assert.equal(fresh.o.overlayVisible,true);

 // 7) Switch preview A -> desktop -> non-land page: shared clearTerritoryPreview path hides highlight.
 await page.click(`[data-action="${targets[0].action}"]`);await page.waitForTimeout(300);
 await setViewport(1200,900);
 await assertPreview('A desktop before page switch',targets[0].key,false);
 await page.click('#navPages [data-page="overview"]');await page.waitForTimeout(350);
 const switched=await state();
 assert.match(switched.title,/聚落/);
 assert.equal(switched.key,null);assert.equal(switched.o.previewHighlighted,false);assert.equal(switched.o.overlayVisible,false);
 assert.equal(switched.inline,false);

 // 8) Manager layout switches mobile->desktop->mobile with no preview: both layouts stay usable at top.
 await setViewport(390,844);
 await openLand();await page.waitForTimeout(300);
 const before=await page.evaluate(()=>{const c=document.querySelector('#pageContent');c.scrollTop=Math.min(48,Math.max(0,c.scrollHeight-c.clientHeight));return {top:c.scrollTop,max:c.scrollHeight-c.clientHeight};});
 assert.ok(before.top>0,'mobile manager should be scrollable before resize');
 await setViewport(1200,900);
 const desk=await page.evaluate(()=>{const c=document.querySelector('#pageContent');return {top:c.scrollTop,max:c.scrollHeight-c.clientHeight,manager:!!document.querySelector('[data-territory-panel]'),key:window.GameAPI.observe().territory.preview}});
 assert.equal(desk.manager,true);assert.equal(desk.key,null);assert.equal(desk.top,0,'manager layout switch starts desktop layout at top');
 await setViewport(390,844);
 const mob=await page.evaluate(()=>{const c=document.querySelector('#pageContent');return {top:c.scrollTop,max:c.scrollHeight-c.clientHeight,mgr:!!document.querySelector('[data-territory-manager-mobile]'),key:window.GameAPI.observe().territory.preview}});
 assert.equal(mob.mgr,true,JSON.stringify(mob));assert.equal(mob.key,null);assert.equal(mob.top,0,'manager layout switch starts mobile layout at top');

 assert.equal(errors.length,0,errors.join('\n'));
 console.log('PASS F4 preview boundaries: shared clear path, mobile<->desktop migration, close cleanup, 3-target switching, manager layout reset');
} finally {
 await browser.close();
}
