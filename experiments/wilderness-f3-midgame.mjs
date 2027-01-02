// Build a legal F3 36x36 mid-game native save from a strict zero-resource opening.
// No resource injection, no rule changes, public GameAPI only (clearing helper mirrors zero-start-bootstrap).
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';
import {makeAgent} from './adaptive-village-policy.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const seed=Number(arg('seed','719')),size=36,target=Number(arg('target','32')),maxYears=Number(arg('max-years','12')),out=arg('out',''),saveOut=arg('save','');
const t0=performance.now();
const {sim,api}=bootGame(seed,{search:`?new=1&seed=${seed}&size=${size}&tutorial=0`,sourcePatch:makeF3SourcePatch(size)});
const actions=[];
function act(a){const r=api.execute(a);if(r.ok)actions.push({t:+sim.gameTime.toFixed(2),action:a});return r;}
function bestGatherSite(){
 const spots=api.sites('gather',500).filter(([x,z])=>Math.hypot(x,z)<=10).map(([x,z,rot])=>{const exp=api.explain({building:'gather',x,z,rot});const cells=sim.footprintCells('gather',x,z,rot);const trees=sim.treeRecords.filter(t=>cells.includes(sim.grid[t.cell])).length;const q=sim.clearingQuote(cells,'clear');return {x,z,rot,cap:exp.building?.forage?.seasonCapacity??0,trees,wood:q.wood??0,dist:Math.hypot(x,z)};});
 // Prefer legal footprint with >=4 trees (clearing yields starter wood), then season capacity, then shorter path.
 const wood=spots.filter(s=>s.trees>=4).sort((a,b)=>b.cap-a.cap||b.trees-a.trees||a.x-b.x||a.z-b.z)[0];
 return wood||spots.sort((a,b)=>b.cap-a.cap||a.x-b.x||a.z-b.z)[0];
}
const gs=bestGatherSite();assert.ok(gs,'no legal gather site');
const gr=act({type:'build',building:'gather',x:gs.x,z:gs.z,rot:gs.rot});assert.ok(gr.ok,JSON.stringify(gr));
act({type:'setPriority',buildingId:gr.result.buildingId,priority:3});
const log=[];
const wrapApi={...api,execute:(a)=>{const r=api.execute(a);log.push({t:+sim.gameTime.toFixed(2),action:a,ok:!!r.ok,error:r.error||''});return r;}};
// Explicit first-year bootstrap: zero-cost gather at t0; use starter wood for a
// woodcutter before optional extra plots, and legally fell a few extra near trees
// (clearCells) to fund spring plots/lumber. Maps grid indices to world coords for distance checks.
const plotSites=()=>api.sites('plot',64).map(([x,z,rot])=>({x,z,rot,d:Math.hypot(x,z)})).sort((a,b)=>a.d-b.d);
function legalAction(type){return api.legalActions({sites:false}).actions.find(a=>a.type==='build'&&a.building===type&&a.allowed);}
function tryBuild(type){const a=legalAction(type);if(!a)return false;let sp;if(type==='plot')sp=plotSites()[0];else{const q=api.sites(type,1)[0];if(q)sp={x:q[0],z:q[1],rot:q[2]};}if(!sp)return false;const r=wrapApi.execute({type:'build',building:type,x:sp.x,z:sp.z,rot:sp.rot});if(r.ok&&(type==='plot'||type==='gather'))wrapApi.execute({type:'setPriority',buildingId:r.result.buildingId,priority:3});return r.ok;}
function fellOne(){
 const g=sim.buildings.find(b=>b.type==='gather');
 const cands=api.clearingSites('fell',64).map(c=>{const wx=c.x-size/2+.5,wz=c.z-size/2+.5;return {...c,wx,wz,d:Math.hypot(wx,wz),nearG:g&&Math.hypot(wx-g.x,wz-g.z)<5.1};}).filter(c=>!c.nearG&&c.wood>0).sort((a,b)=>a.d-b.d||a.x-b.x||a.z-b.z);
 const c=cands[0];if(!c)return false;const r=wrapApi.execute({type:'clearCells',tool:'fell',cells:[{x:c.x,z:c.z}]});return r.ok;
}
let idx=0;
while(sim.gameTime<360-1e-6&&sim.villagers.length>=5){
 const o=api.observe();const t=o.time;const has=type=>sim.buildings.filter(b=>b.type===type);
 const camp=has('gather')[0];const plots=has('plot').length,unfinished=sim.buildings.some(b=>b.progress<1&&b.type!=='hall');
 const pendingClear=(api.observe().clearing||[]).length;
 if(idx%5===0){
  const wood=o.resources.wood;
  if(camp?.progress>=1&&o.seasonIndex===0&&plots<10&&wood>=1&&(has('woodcutter').length>0||wood>=5))tryBuild('plot');
  else if(camp?.progress>=1&&has('woodcutter').length===0&&wood>=4)tryBuild('woodcutter');
  else if(camp?.progress>=1&&has('woodcutter').length>0&&has('lumber').length===0&&wood>=4)tryBuild('lumber');
  else if(camp?.progress>=1&&o.seasonIndex===0&&plots<10&&wood>=1)tryBuild('plot');
  else if(t>=60&&!pendingClear&&wood<(has('woodcutter').length?2:5))fellOne();
 }
 if(api.advance(1).ok===false)throw Error('bootstrap advance failed');
 idx++;
}
// Scalable legal policy: one build/management action per 5s; public GameAPI only.
const milestones=[];let lastPop=0,lastYear=-1,minFood=1e9,minHealth=100,minPop=100;
const samples=[];let lastLogT=-1;
const prioritiesSet=new Set();
function cnt(o,type){return o.buildings.filter(b=>b.type===type).length;}
function done(o,type){return o.buildings.filter(b=>b.type===type&&b.complete!==false&&b.active!==false).length;}
function canType(type){const a=api.legalActions({sites:false}).actions.find(x=>x.type==='build'&&x.building===type);return a&&a.allowed?a:null;}
function chooseSite(type){
 if(type==='gather'){
  const existing=sim.buildings.filter(b=>b.type==='gather');
  const arr=api.sites('gather',400).map(([x,z,rot])=>{let cap=0;try{cap=api.explain({building:'gather',x,z,rot}).building?.forage?.seasonCapacity??0}catch(e){}
   const cells=sim.footprintCells('gather',x,z,rot);const trees=sim.treeRecords.filter(t=>cells.includes(sim.grid[t.cell])).length;
   return {x,z,rot,cap,trees,d:Math.hypot(x,z),sep:Math.min(...existing.map(b=>Math.hypot(b.x-x,b.z-z)),99)};}).filter(s=>s.d<=16);
  arr.sort((a,b)=>Number(b.sep>=5.5)-Number(a.sep>=5.5)||b.cap-a.cap||b.trees-a.trees||b.d-a.d);
  return arr[0];
 }
 if(type==='plot')return plotSites()[0];
 const q=api.sites(type,1)[0];return q?{x:q[0],z:q[1],rot:q[2]}:null;
}
function buildOne(type,reason){const a=canType(type);if(!a)return false;const sp=chooseSite(type);if(!sp)return false;const r=wrapApi.execute({type:'build',building:type,x:sp.x,z:sp.z,rot:sp.rot});if(r.ok&&type==='gather')wrapApi.execute({type:'setPriority',buildingId:r.result.buildingId,priority:3});if(r.ok&&type==='woodcutter')wrapApi.execute({type:'setPriority',buildingId:r.result.buildingId,priority:3});if(r.ok&&type==='lumber')wrapApi.execute({type:'setPriority',buildingId:r.result.buildingId,priority:2});return r.ok;}
function fellForWood(){const g=sim.buildings.filter(b=>b.type==='gather');const cands=api.clearingSites('fell',64).map(c=>{const wx=c.x-size/2+.5,wz=c.z-size/2+.5;return {...c,wx,wz,d:Math.hypot(wx,wz),nearG:g.some(b=>Math.hypot(wx-b.x,wz-b.z)<5.1)};}).filter(c=>!c.nearG&&c.wood>0).sort((a,b)=>a.d-b.d||a.x-b.x||a.z-b.z);const c=cands[0];if(!c)return false;const r=wrapApi.execute({type:'clearCells',tool:'fell',cells:[{x:c.x,z:c.z}]});return r.ok;}
function quarryOne(){const cands=api.clearingSites('quarry',64).map(c=>{const wx=c.x-size/2+.5,wz=c.z-size/2+.5;return {...c,wx,wz,d:Math.hypot(wx,wz)};}).filter(c=>c.stone>0).sort((a,b)=>a.d-b.d||a.x-b.x||a.z-b.z);const c=cands[0];if(!c)return false;const r=wrapApi.execute({type:'clearCells',tool:'quarry',cells:[{x:c.x,z:c.z}]});return r.ok;}
while(sim.gameTime<maxYears*360-1e-6&&sim.villagers.length<target){
 {
  const o=api.observe();const t=o.time,totalPop=o.population.count,cap=o.population.cap;
  const wood=o.resources.wood,food=o.resources.food,stone=o.resources.stone;
  const demand=o.needs.annualFoodDemand||totalPop*8;
  const plots=cnt(o,'plot'),gathers=cnt(o,'gather'),lumber=cnt(o,'lumber'),woodcutters=cnt(o,'woodcutter');
  const pendingClear=(o.clearing||[]).length;
  const unfinished=o.buildings.some(b=>!b.complete&&b.type!=='plot');
  const targetPlots=Math.min(50,Math.max(8,Math.ceil(Math.max(demand,totalPop*8.01)/6)+3));
  // keep crop fast on newly completed plots if setting is accepted
  for(const b of o.buildings.filter(b=>b.type==='plot'&&b.complete&&!prioritiesSet.has('crop'+b.id))){const r=wrapApi.execute({type:'setFieldCrop',buildingId:b.id,crop:'beans'});if(r.ok)prioritiesSet.add('crop'+b.id);}
  for(const b of o.buildings.filter(b=>b.type==='plot'&&!prioritiesSet.has('pp'+b.id))){prioritiesSet.add('pp'+b.id);wrapApi.execute({type:'setPriority',buildingId:b.id,priority:3});}
  let acted=false;
  // normalize priorities for existing key buildings
  for(const b of o.buildings){const key=b.type+b.id;if(b.type==='woodcutter'&&b.priority!==3&&!prioritiesSet.has('wcP'+b.id)){prioritiesSet.add('wcP'+b.id);if(wrapApi.execute({type:'setPriority',buildingId:b.id,priority:3}).ok)acted=true;}
   if(b.type==='lumber'&&b.priority!==2&&!prioritiesSet.has('lmP'+b.id)){prioritiesSet.add('lmP'+b.id);if(wrapApi.execute({type:'setPriority',buildingId:b.id,priority:2}).ok)acted=true;}}
  const maxGathers=totalPop>=24?3:totalPop>=12?2:1;
  const needFood=food<Math.max(28,demand*0.7);
  const foodOk=food>=Math.max(22,demand*0.65)&&o.needs.foodOutlook?.safe!==false;
  const fuelOk=o.firewood.housingStock>=(o.firewood.winterTarget||5)*0.65;
  const pendingHouses=o.buildings.filter(b=>b.type==='house'&&b.complete===false).length;
  const houseReady=totalPop<target&&totalPop>=cap-1&&pendingHouses===0&&plots>=Math.min(targetPlots,Math.max(6,Math.ceil(totalPop*1.5)))&&food>=Math.max(45,demand*1.15)&&o.needs.foodOutlook?.safe!==false&&fuelOk&&wood>=8&&cnt(o,'house')<12;
  const needStone=(cnt(o,'mine')===0?5:0)+(cnt(o,'blacksmith')===0?5:0)+(cnt(o,'barn')===0&&totalPop>=24?5:0);
  if(!acted){
   if(gathers===0&&canType('gather'))acted=buildOne('gather','first food');
   else if(o.seasonIndex===0&&plots<Math.min(targetPlots,Math.max(8,Math.ceil(totalPop*1.25)+2))&&wood>=1&&(woodcutters>0||wood>=5))acted=buildOne('plot','spring field');
   else if(gathers>0&&woodcutters===0&&o.buildings.some(b=>b.type==='gather'&&b.complete)&&wood>=4)acted=buildOne('woodcutter','winter fuel');
   else if(gathers>0&&woodcutters>0&&lumber===0&&wood>=4)acted=buildOne('lumber','renewable wood');
   else if(houseReady)acted=buildOne('house','capacity '+totalPop+'/'+cap+' food '+food.toFixed(0));
   else if(gathers<maxGathers&&needFood&&plots>=Math.min(6,targetPlots)&&wood>=(canType('gather')?.cost?.wood??6)+4&&gathers>0&&o.buildings.some(b=>b.type==='gather'&&b.complete))acted=buildOne('gather','extra food '+totalPop+'p');
   else if(totalPop>=10&&cnt(o,'granary')===0&&wood>=9&&(o.storage.utilization>=0.5||totalPop>=12))acted=buildOne('granary','storage');
   else if(totalPop>=12&&cnt(o,'granary')>0&&cnt(o,'mine')===0&&stone>=5&&wood>=8)acted=buildOne('mine','tool chain');
   else if(totalPop>=12&&cnt(o,'mine')>0&&cnt(o,'blacksmith')===0&&stone>=5&&wood>=10)acted=buildOne('blacksmith','tool chain');
   else if(o.seasonIndex===0&&plots<targetPlots&&wood>=1)acted=buildOne('plot','spring field fill');
   else if(totalPop>=10&&stone<needStone&&pendingClear===0)acted=quarryOne();
   else if(wood<4&&pendingClear===0&&lumber===0)acted=fellForWood();
   else if(totalPop>=14&&lumber<2&&wood>=12&&plots>=targetPlots*0.8)acted=buildOne('lumber','second timber');
   else if(totalPop>=16&&woodcutters<2&&wood>=10)acted=buildOne('woodcutter','second fuel');
  }
  if(false&&acted&&log.length&&log.at(-1).t===+t.toFixed(2))console.error('ACT',o.time,log.at(-1).action.type,log.at(-1).action.building||log.at(-1).action.priority,log.at(-1).action.buildingId||'',log.at(-1).ok); }
 const adv=api.advance(Math.min(15,maxYears*360-sim.gameTime));assert.ok(adv.ok,JSON.stringify(adv));
 const o=api.observe();minFood=Math.min(minFood,o.resources.food);minHealth=Math.min(minHealth,o.population.health);minPop=Math.min(minPop,o.population.count);
 if(o.year!==lastYear||o.population.count!==lastPop){lastYear=o.year;lastPop=o.population.count;milestones.push({t:o.time,year:o.year,season:o.seasonIndex,pop:o.population.count,cap:o.population.cap,food:+o.resources.food.toFixed(1),wood:+o.resources.wood.toFixed(1),stone:+o.resources.stone.toFixed(1),tools:o.tools.stock,health:+o.population.health.toFixed(1),demand:+o.needs.annualFoodDemand.toFixed(1),buildings:o.buildings.reduce((m,b)=>{const k=b.type+(b.complete!==false?'':'?');m[k]=(m[k]||0)+1;return m;},{}),geoms:o.buildings.filter(b=>b.type!=='plot').map(b=>({type:b.type,x:b.x,z:b.z,complete:b.complete}))});}
 if(Math.round(o.time)%60===0&&o.time>lastLogT){lastLogT=o.time;samples.push({t:o.time,pop:o.population.count,cap:o.population.cap,food:+o.resources.food.toFixed(1),wood:+o.resources.wood.toFixed(1),stone:+o.resources.stone.toFixed(1),tools:o.tools.stock,health:+o.population.health.toFixed(1),demand:+o.needs.annualFoodDemand.toFixed(1),plots:o.buildings.filter(b=>b.type==='plot').length});}
 if(false&&o.time>=1440&&o.time<1476)console.error('PLOTS',JSON.stringify(o.buildings.filter(b=>b.type==='plot').map(b=>({id:b.id,complete:b.complete,crop:b.crop,sown:b.sown,progress:b.progress}))),JSON.stringify(o.fields&&o.fields.slice?o.fields.slice(0,3):o.fields),'FIELDS_KEYS',o.fields?Object.keys(o.fields):null);
 if(false&&o.time>=1800&&o.time<1816)console.error('DIAG',JSON.stringify({t:o.time,pop:o.population,food:o.resources.food,wood:o.resources.wood,firewood:o.firewood,needs:o.needs,storage:o.storage,tools:o.tools,ore:o.resources.ore,labor:o.labor,bld:o.buildings.filter(b=>b.type!=='plot').map(b=>({id:b.id,type:b.type,active:b.active,complete:b.complete,priority:b.priority,stopAt:b.stopAt,workers:b.workers?.length,progress:b.progress}))}));
 if(Math.abs(o.time%360)<1e-6)console.error('YEAR',Math.round(o.time/360),'pop',o.population.count+'/'+o.population.cap,'food',o.resources.food.toFixed(0),'wood',o.resources.wood.toFixed(0),'stone',o.resources.stone.toFixed(0),'tools',o.tools.stock,'plots',o.buildings.filter(b=>b.type==='plot').length,'b',o.buildings.map(b=>b.type+(b.complete?'':'?')).filter((v,i,a)=>a.indexOf(v)===i).join(','));
}
const o=api.observe();const snap=api.snapshot();assert.ok(snap.saved&&snap.raw);
const result={seed,size,variant:'F3',target,maxYears,reachedTarget:o.population.count>=target,endTime:o.time,endYear:o.year,pop:o.population.count,cap:o.population.cap,food:o.resources.food,wood:o.resources.wood,stone:o.resources.stone,tools:o.tools.stock,health:o.population.health,minFood,minHealth,minPop,elapsedMs:Math.round(performance.now()-t0),buildings:o.buildings.filter(b=>b.type!=='plot').map(b=>({id:b.id,type:b.type,x:b.x,z:b.z,rot:b.rot,progress:b.progress,active:b.active,priority:b.priority})),plots:o.buildings.filter(b=>b.type==='plot').length,samples,milestones,actions:log.length,actionLog:log.slice(-400),notes:[]};
if(out)fs.writeFileSync(out,JSON.stringify({...result,rawSave:undefined},null,2));
if(saveOut)fs.writeFileSync(saveOut,snap.raw);
if(arg('raw-out',''))fs.writeFileSync(arg('raw-out',''),snap.raw);
console.log(JSON.stringify({seed,reachedTarget:result.reachedTarget,endTime:result.endTime,endYear:result.endYear,pop:result.pop,food:+result.food.toFixed(1),wood:+result.wood.toFixed(1),stone:+result.stone.toFixed(1),tools:result.tools,minFood:+minFood.toFixed(1),minHealth:+minHealth.toFixed(1),minPop,plots:result.plots,elapsedMs:result.elapsedMs,actions:actions.length,notes:[]}));
