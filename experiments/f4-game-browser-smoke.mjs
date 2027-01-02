// Real-browser smoke + screenshots for F4 integrated into the full game.
// Uses preinstalled Chromium/Playwright; no network needed.
// Run: node build.mjs && node experiments/f4-game-browser-smoke.mjs [--out-dir=/tmp/f4-game-smoke]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const here=path.dirname(fileURLToPath(import.meta.url));
let outDir='/tmp/f4-game-smoke';
for(const arg of process.argv.slice(2))if(arg.startsWith('--out-dir='))outDir=path.resolve(arg.slice(10));
fs.mkdirSync(outDir,{recursive:true});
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
let ok=true,summaries=[];
try{
 for(const [seed,size,expectedCells] of [[2027,22,484],[2027,44,1936]]){
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1});
  const page=await context.newPage(),errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(pathToFileURL(htmlPath).href+`?new=1&seed=${seed}&terrain=f4&size=${size}&tutorial=0`);
  await page.waitForTimeout(2500);
  const info=await page.evaluate(()=>{
   const o=window.GameAPI?.observe();
   return {api:!!window.GameAPI,canvas:!!document.querySelector('canvas'),terrain:o?.terrainVersion,owned:o?.territory?.owned?.length,
    initialTerritory:o?.territory?.initialTerritorySize,pop:o?.population?.count,buildings:o?.buildings?.length,status:document.getElementById('status')?.textContent||''};
  });
  const pass=errors.length===0&&info.api&&info.canvas&&info.terrain===3&&info.owned===4&&info.initialTerritory===22&&info.pop===5&&info.buildings===1;
  if(!pass)ok=false;
  const shot=path.join(outDir,`frosthold-f4-game-seed${seed}-${size}.png`);
  await page.screenshot({path:shot});
  summaries.push({seed,size,expectedCells,pass,errors:errors.slice(0,5),info,shot});
  await context.close();
 }
}finally{await browser.close();}
console.log(JSON.stringify({ok,summaries},null,2));
if(!ok)process.exit(1);
