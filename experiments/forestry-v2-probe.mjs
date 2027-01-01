// v2 正式材料单位下的森林经营探针（实验用，不改生产规则/不重录 golden）
// 目标：
//  A) 真实 v2 世界（seed11/37/719）天然林 10 年：现有令牌 / 仅储备去令牌 / 无令牌无储备；
//     记录 1/3/5/10 年砍伐、补种、成熟树、林地、劳动利用率。
//  B) 12 格合成林：初始固定 3 棵/格天然树（同一批 TreeRecord），额外 D-3 个“空树位”= 预置无木树桩，
//     只能由护林员真实补种 6s 变成幼苗，再按 4/6 季成熟；成本身不增加任何成熟树/木材。
//     对 D=3/4/6/8 × 1/2/3 护林员做无令牌仅储备对照。
//  C) D6 2 人橡/松/混交：现有 v2 共享林食（perTree .5 / perCell 1）下的木材与林下食物收益。
// 用法：node experiments/forestry-v2-probe.mjs --part=natural|cap|all --out=...
import fs from 'node:fs';
import path from 'node:path';
import {bootGame} from './game-api.mjs';

const args={}; for(const a of process.argv.slice(2)){if(a.startsWith('--')){const i=a.indexOf('=');args[a.slice(2,i<0?undefined:i)]=i<0?true:a.slice(i+1);}}
const YEAR=360, DT=1, CELLS=12;
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:null;
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:null;

function makePatch(cfg,{forestMask=null}={}){
 return source=>{
  if(forestMask){
   const landAnchor="return t&&!t.road&&!t.roadSite&&!t.build&&!t.clearing&&(t.type==='grass'||t.type==='forest')&&\n  (t.x!==Math.floor(depotCenter.x+HALF_W)||t.z!==Math.floor(depotCenter.z+HALF_H));";
   if(!source.includes(landAnchor))throw new Error('forestLand anchor missing');
   source=source.replace(landAnchor,"return t&&!t.road&&!t.roadSite&&!t.build&&!t.clearing&&(t.type==='grass'||t.type==='forest')&&\n  (t.x!==Math.floor(depotCenter.x+HALF_W)||t.z!==Math.floor(depotCenter.z+HALF_H))&&globalThis.__forestMask.has(t.z*GRID_W+t.x);");
  }
  const capAnchor='const depotFoodCapacity=270;';
  if(!source.includes(capAnchor))throw new Error('depotFoodCapacity anchor missing');
  source=source.replace(capAnchor,'const depotFoodCapacity=1000000;');
  const forestAnchor='p2.forestry={reserve:6,burst:2,regrow:FOREST_REGROW_SECONDS};';
  if(!source.includes(forestAnchor))throw new Error('p2.forestry anchor missing');
  source=source.replace(forestAnchor,'p2.forestry={reserve:(globalThis.__forestCfg?.reserve??6),burst:(globalThis.__forestCfg?.burst??2),regrow:FOREST_REGROW_SECONDS};');
  const budgetAnchor='function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b))){';
  if(!source.includes(budgetAnchor))throw new Error('forestCutBudget anchor missing');
  source=source.replace(budgetAnchor,'function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b))){const __floor=globalThis.__forestCfg?.tokenFloor||0;if(__floor)period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b),__floor);');
  const previewAnchor='const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b));';
  if(!source.includes(previewAnchor))throw new Error('preview anchor missing');
  source=source.replace(previewAnchor,'const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b),globalThis.__forestCfg?.tokenFloor||0);');
  const workAnchor='function lumberWork(v,b){';
  if(!source.includes(workAnchor))throw new Error('lumberWork anchor missing');
  source=source.replace(workAnchor,'globalThis.__forestProbe={cuts:0,plants:0,wood:0,food:0,cutSpecies:{},plantSpecies:{}};\n'+workAnchor);
  const plantDone='drawRegrowth(id,dur);\n  releaseVillager(v);return;';
  if(!source.includes(plantDone))throw new Error('plant anchor missing');
  source=source.replace(plantDone,'drawRegrowth(id,dur);\n  if(globalThis.__forestProbe){const q=globalThis.__forestProbe,sk=(rec?.species)||(sp?.label)||\'oak\';q.plants++;q.plantSpecies[sk]=(q.plantSpecies[sk]||0)+1}\n  releaseVillager(v);return;');
  const cutDoneV2="dropGoods(v,b,'wood',entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2));return true;";
  if(!source.includes(cutDoneV2))throw new Error('cut anchor missing');
  source=source.replace(cutDoneV2,"const __wy=entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2);dropGoods(v,b,'wood',__wy);\n if(globalThis.__forestProbe){const q=globalThis.__forestProbe;q.cuts++;q.wood+=__wy;const sk=(rec?.species)||'oak';q.cutSpecies[sk]=(q.cutSpecies[sk]||0)+1}\n return true;");
  const foodDone='if(got>1e-7){dropGoods(v,b,\'food\',got);return true}';
  if(!source.includes(foodDone))throw new Error('gather anchor missing');
  source=source.replace(foodDone,'if(got>1e-7){dropGoods(v,b,\'food\',got);if(globalThis.__forestProbe)globalThis.__forestProbe.food+=got;return true}');
  return source;
 };
}

function treeStats(sim){
 let mature=0,sapling=0,stump=0,removed=0;
 for(const p of sim.treeRecords){
  if(sim.stumps.has(p.id))stump++;
  else if(sim.saplingIds.has(p.id))sapling++;
  else if(sim.removedTrees.has(p.id))removed++;
  else mature++;
 }
 return {mature,sapling,stump,removed};
}
function rangeTreeCells(sim,b){
 const s=new Set();let n=0;
 for(const p of sim.treeRecords){
  if(sim.removedTrees.has(p.id)||sim.stumps.has(p.id)||sim.saplingIds.has(p.id))continue;
  const t=sim.grid[p.cell];if(!t||t.build||t.road)continue;
  if(Math.hypot(p.x-b.x,p.z-b.z)<4.8){s.add(p.cell);n++;}
 }
 return {matureTrees:n,cellCount:s.size};
}
function resetVillagers(sim){
 for(const v of sim.villagers){try{sim.releaseVillager(v)}catch{} v.state='idle';v.job=null;v.path=[];v.wait=0;v.treeId=undefined;v.planting=false;}
}
function prepareResources(raw){
 raw.resources={...raw.resources,food:100000,flour:0,wood:0,woodReserve:0,stone:0,firewood:100000,ore:0,tools:0,toolWear:0,health:100,happiness:100};
 raw.resources.famineGrace=0;
 if(raw.resources.foodTypes)for(const k of Object.keys(raw.resources.foodTypes))raw.resources.foodTypes[k]=k==='grain'?100000:0;
 if(raw.resources.nutritionRate)for(const k of Object.keys(raw.resources.nutritionRate))raw.resources.nutritionRate[k]=0;
 raw.year=0;raw.seasonIndex=0;raw.seasonTime=0;raw.gameTime=0;raw.rngState=7;
 raw.groundLots=[];raw.deliveries={};
 return raw;
}
function runLive({seed,cfg,rawBase,setup,title}){
 const {sim,api}=bootGame(seed,{tutorial:false,nativeRaw:JSON.stringify(rawBase),sourcePatch:(src,sb)=>{sb.__forestCfg=cfg;if(cfg.forestMask)sb.__forestMask=cfg.forestMask;return makePatch(cfg,{forestMask:cfg.forestMask?true:false})(src,sb);}});
 setup(sim);
 const lumber=sim.buildings.find(b=>b.type==='lumber');
 const gather=sim.buildings.find(b=>b.type==='gather');
 const T=cfg.years*YEAR;
 const acc={cutSec:0,plantSec:0,walkSec:0,otherAssignedSec:0,assignedSec:0,vacantSec:0,idleToken:0,idleReserve:0,idleGrowth:0,idleOther:0};
 const years=[];let minMature=Infinity,maxMature=0,minCells=Infinity,maxCells=0,ticks=0;
 while(sim.gameTime<T-1e-6){
  const r=api.advance(DT);if(!r.ok)throw new Error('advance failed '+JSON.stringify(r));
  ticks++;
  const probe=sim.forestProbe,ts=treeStats(sim),rc=rangeTreeCells(sim,lumber);
  minMature=Math.min(minMature,ts.mature);maxMature=Math.max(maxMature,ts.mature);
  minCells=Math.min(minCells,rc.cellCount);maxCells=Math.max(maxCells,rc.cellCount);
  let assignedNow=0;
  for(const v of sim.villagers){
   if(v.job&&v.job.type==='lumber'){
    assignedNow++;acc.assignedSec+=DT;
    if(v.state==='working'&&v.planting)acc.plantSec+=DT;
    else if(v.state==='working')acc.cutSec+=DT;
    else if(v.state==='toWork')acc.walkSec+=DT;
    else acc.otherAssignedSec+=DT;
   }
  }
  const vacancy=Math.max(0,cfg.foresters-assignedNow);
  if(vacancy>0){
   acc.vacantSec+=vacancy*DT;
   const planNow=sim.forestryPlan(lumber);
   let unclaimed=0;for(const p of sim.treeRecords)if(sim.stumps.has(p.id)&&Math.hypot(p.x-lumber.x,p.z-lumber.z)<4.8)unclaimed++;
   if(unclaimed>0)acc.idleOther+=vacancy*DT;
   else if(planNow.tokens<1)acc.idleToken+=vacancy*DT;
   else if(planNow.mature<=planNow.reserve)acc.idleReserve+=vacancy*DT;
   else acc.idleGrowth+=vacancy*DT;
  }
  if(ticks*DT%YEAR===0||sim.gameTime>=T-1e-6){
   const y={year:Math.round(sim.gameTime/YEAR),t:r2(sim.gameTime),cuts:probe.cuts,plants:probe.plants,wood:r2(probe.wood),food:r2(probe.food),...ts,
    filled:ts.mature+ts.sapling,cells:rc.cellCount,rangeMature:rc.matureTrees,woodStock:r2(sim.resources.wood),foodStock:r2(sim.resources.food)};
   if(gather){const fs=sim.forageRangeStats(gather);y.forageCells=fs.forestCells;y.forageCapacity=fs.seasonCapacity;}
   years.push(y);
  }
 }
 const probe=sim.forestProbe,ts=treeStats(sim),cap=cfg.foresters*T;
 const labor={capacityPersonSec:cap,assignedPersonSec:r2(acc.assignedSec),cutShare:r3(acc.cutSec/cap),plantShare:r3(acc.plantSec/cap),walkShare:r3(acc.walkSec/cap),otherAssignedShare:r3(acc.otherAssignedSec/cap),vacantShare:r3(acc.vacantSec/cap),
  idleReason:{token:r2(acc.idleToken),reserve:r2(acc.idleReserve),growth:r2(acc.idleGrowth),other:r2(acc.idleOther)}};
 let fs=null;if(gather)fs=sim.forageRangeStats(gather);
 return {title,seed,config:{density:cfg.density??null,initialDensity:cfg.initialDensity??null,species:cfg.species??null,foresters:cfg.foresters,years:cfg.years,reserve:cfg.reserve,burst:cfg.burst,policy:cfg.policy??null,tokenFloor:cfg.tokenFloor??null},
  woodProduced:r2(probe.wood),cuts:probe.cuts,plants:probe.plants,foodGathered:r2(probe.food),trees:ts,filled:ts.mature+ts.sapling,
  cellsRange:[minCells,maxCells],matureRange:[minMature,maxMature],woodPerForesterYear:r2(probe.wood/(cfg.foresters*cfg.years)),
  labor,cutSpecies:probe.cutSpecies,plantSpecies:probe.plantSpecies,understory:fs?{cells:fs.forestCells,seasonCapacity:fs.seasonCapacity,seasonRemaining:r2(fs.seasonRemaining)}:null,years,elapsedMs:null};
}

function buildNow(sim,type,x,z){
 const n=sim.buildings.length;sim.seedBuild(type,x,z);
 const b=sim.buildings.find((q,i)=>i>=n&&q.type===type);
 if(!b)throw new Error('seedBuild failed '+type);
 return b;
}
function chooseLumberSite(sim){
 let best=null;
 for(const t of sim.grid){
  if(t.build||t.road||t.roadSite||t.water||t.type==='water'||t.type==='rock')continue;
  const fp=sim.footprintCells('lumber',t.wx,t.wz,0);
  if(!fp||fp.length<4||fp.some(q=>!q||q.build||q.road||q.type==='water'||q.type==='rock'))continue;
  const dist=Math.hypot(t.wx-1.8,t.wz-1.8);if(dist>11)continue;
  let trees=0;const cells=new Set();
  for(const p of sim.treeRecords){if(sim.removedTrees.has(p.id)||sim.saplingIds.has(p.id)||sim.stumps.has(p.id))continue;if(Math.hypot(p.x-t.wx,p.z-t.wz)<4.7){trees++;cells.add(p.cell)}}
  const score=trees*10+cells.size-dist*0.1;
  if(!best||score>best.score)best={x:t.wx,z:t.wz,score,trees,cells:cells.size};
 }
 if(!best)throw new Error('no legal lumber site');
 return best;
}
function chooseGatherSite(sim,lumber){
 let best=null;
 for(const t of sim.grid){
  if(t.build||t.road||t.roadSite||t.water||t.type==='water')continue;
  const fp=sim.footprintCells('gather',t.wx,t.wz,0);
  if(!fp||fp.some(q=>!q||q.build||q.road||q.type==='water'))continue;
  let trees=0;const cells=new Set();
  for(const p of sim.treeRecords){if(sim.removedTrees.has(p.id)||sim.saplingIds.has(p.id)||sim.stumps.has(p.id))continue;if(Math.hypot(p.x-t.wx,p.z-t.wz)<=4.5){trees++;cells.add(p.cell)}}
  const score=trees*10+cells.size;
  if(!best||score>best.score||(score===best.score&&Math.hypot(t.wx-lumber.x,t.wz-lumber.z)<best.d))best={x:t.x,z:t.z,wx:t.wx,wz:t.wz,score,d:Math.hypot(t.wx-lumber.x,t.wz-lumber.z),trees,cells:cells.size};
 }
 return best;
}

function partNatural(years=10){
 const out=[];
 for(const seed of [11,37,719]){
  for(const [policy,reserve,burst] of [['current_token',6,2],['reserve_only',6,1e9],['no_token_no_reserve',0,1e9]]){
   const {sim}=bootGame(seed,{tutorial:false});sim.save();
   const raw=prepareResources(JSON.parse(sim.savedRaw));
   const lumberSite=chooseLumberSite(sim);
   const cfg={seed,foresters:2,years,reserve,burst,policy,density:null,species:null,gatherer:true};
   const t0=Date.now();let chosen={lumberSite,gatherSite:null};
   let result=runLive({seed,cfg,rawBase:raw,setup:sim2=>{
    const h=sim2.buildings.find(b=>b.type==='hall');if(h){h.active=false;h.staffLimit=0;}
    const l=buildNow(sim2,'lumber',lumberSite.x,lumberSite.z);
    l.active=true;l.staffLimit=cfg.foresters;l.forestCut=true;l.forestPlant=true;l.forestCutTokens=-1;l.forestCutClock=null;l.stopAt=null;l.plantSpecies='oak';
    const site=chooseGatherSite(sim2,l);chosen.gatherSite={x:site.wx,z:site.wz,trees:site.trees,cells:site.cells};
    const g=buildNow(sim2,'gather',site.wx,site.wz);g.active=true;g.staffLimit=1;
    resetVillagers(sim2);
   },title:`seed${seed}/${policy}`});
   result.elapsedMs=Date.now()-t0;
   result.lumberSite={x:lumberSite.x,z:lumberSite.z,trees:lumberSite.trees,cells:lumberSite.cells};
   result.gatherSite=chosen.gatherSite;
   out.push(result);
   console.log(`NAT seed=${seed} ${policy} y=${years} | wood=${result.woodProduced} cuts=${result.cuts} plants=${result.plants} food=${result.foodGathered} trees=${JSON.stringify(result.trees)} cells=${result.cellsRange} matRange=${result.matureRange} vacant=${result.labor.vacantShare} (${result.elapsedMs}ms)`);
  }
 }
 return out;
}

function chooseForestPlan(){
 const {sim}=bootGame(37,{tutorial:false});
 const lum=chooseLumberSite(sim);
 const lfp=new Set(sim.footprintCells('lumber',lum.x,lum.z,0));
 let best=null;
 for(const g of sim.grid){
  if(g.road||g.type==='water'||g.type==='rock')continue;
  const fp=sim.footprintCells('gather',g.wx,g.wz,0);
  if(!fp||fp.length<4||fp.some(t=>!t||t.build||t.road||t.type==='water'||t.type==='rock'||lfp.has(t)))continue;
  const cells=sim.grid.filter(t=>!t.build&&!t.road&&t.type!=='water'&&t.type!=='rock'&&!fp.includes(t)&&!lfp.has(t)&&Math.hypot(t.wx-lum.x,t.wz-lum.z)<4.4&&Math.hypot(t.wx-g.wx,t.wz-g.wz)<=4.0)
   .sort((a,b)=>Math.hypot(a.wx-lum.x,a.wz-lum.z)-Math.hypot(b.wx-lum.x,b.wz-lum.z)||a.z-b.z||a.x-b.x);
  if(!best||cells.length>best.cells.length)best={g,cells,fp};
 }
 if(!best||best.cells.length<12)throw new Error('cannot find 12 shared cells');
 return {lum:{x:lum.x,z:lum.z},gather:{x:best.g.wx,z:best.g.wz},gatherCell:best.g,cells:best.cells.slice(0,12).map(t=>({x:t.x,z:t.z,cell:t.z*22+t.x,wx:t.wx,wz:t.wz,type:t.type})),gatherFootprint:best.fp.map(t=>t.z*22+t.x)};
}
function makeTrees(plan,{density,initialDensity=3,species}){
 const recs=[];const bySpecies={};
 for(let ci=0;ci<plan.cells.length;ci++){
  const c=plan.cells[ci],sp=species==='mixed'?(ci%2===0?'oak':'pine'):species;
  const cycle=sp==='pine'?4:6;
  // 天然初始林：初始 3 棵/格，按树种周期均匀错开（各密度容量实验使用同一批初始树）
  for(let k=0;k<initialDensity;k++){
   const n=bySpecies[sp]=(bySpecies[sp]||0);
   bySpecies[sp]=n+1;
   const phase=n%cycle;
   const ang=phase*2.399963+k*0.7+ci*0.31,rad=initialDensity===1?0:0.12+0.026*Math.min(k,initialDensity-1);
   const x=c.wx+Math.cos(ang)*rad,z=c.wz+Math.sin(ang)*rad;
   recs.push({id:0,species:sp,cell:c.cell,x,z,s:sp==='pine'?1.08:0.92,ageSeasons:1,health:1,state:phase===0?'mature':'sapling',growLeft:phase===0?0:phase,planted:false});
  }
  // 人工容量空位：无木树桩占位，只能由真实补种 6s 变成幼苗再成熟；绝不预置成熟树
  for(let k=initialDensity;k<density;k++){
   const ang=1.1+k*1.7+ci*0.53,rad=0.18+0.03*k;
   recs.push({id:0,species:sp,cell:c.cell,x:c.wx+Math.cos(ang)*rad,z:c.wz+Math.sin(ang)*rad,s:sp==='pine'?1.08:0.92,ageSeasons:0,health:1,state:'stump',growLeft:0,planted:false});
  }
 }
 recs.forEach((r,i)=>r.id=i);
 return recs;
}
function buildSyntheticRaw(plan,cfg){
 const {sim}=bootGame(37,{tutorial:false});sim.save();
 const raw=prepareResources(JSON.parse(sim.savedRaw));
 raw.buildings=raw.buildings.filter(b=>b.type==='hall');
 raw.roads=[];raw.roadPaidWood=[];raw.bridges=[];raw.excavations=[];
 raw.trees=makeTrees(plan,{density:cfg.density,initialDensity:3,species:cfg.species});raw.treeIdSeq=raw.trees.length;
 return raw;
}
function runCapScenario(cfg){
 const plan=chooseForestPlan();
 const raw=buildSyntheticRaw(plan,cfg);cfg.forestMask=new Set(plan.cells.map(c=>c.cell));
 const t0=Date.now();
 const result=runLive({seed:37,cfg,rawBase:raw,setup:sim=>{
   const h=sim.buildings.find(b=>b.type==='hall');if(h){h.active=false;h.staffLimit=0;}
   const l=buildNow(sim,'lumber',plan.lum.x,plan.lum.z);
   const g=buildNow(sim,'gather',plan.gather.x,plan.gather.z);g.active=true;g.staffLimit=1;
   l.active=true;l.staffLimit=cfg.foresters;l.forestCut=true;l.forestPlant=true;l.forestCutTokens=-1;l.forestCutClock=null;l.stopAt=null;l.plantSpecies=cfg.species==='pine'?'pine':'oak';
   resetVillagers(sim);
 },title:`capD${cfg.density}/f${cfg.foresters}/${cfg.species}`});
 result.initialSlots=CELLS*cfg.density;result.initialNatural=CELLS*3;result.initialVacantSlots=CELLS*(cfg.density-3);
 result.elapsedMs=Date.now()-t0;
 const y=result.years.at(-1);
 console.log(`CAP D=${cfg.density} ${cfg.species} f=${cfg.foresters} y=${cfg.years} | wood=${result.woodProduced} cuts=${result.cuts} plants=${result.plants} filledEnd=${result.filled}/${result.initialSlots} food=${result.foodGathered} trees=${JSON.stringify(result.trees)} vacant=${result.labor.vacantShare} (${result.elapsedMs}ms)`);
 return result;
}
function partCap(){
 const out=[];
 // 同一批初始 3 棵/格天然树；D 只增加可补种空位，必须靠护林员真实种植填满
 for(const density of [3,4,6,8])for(const foresters of [1,2,3])out.push(runCapScenario({density,species:'mixed',foresters,years:5,reserve:6,burst:1e9,policy:'reserve_only'}));
 // 树种对照：D6、2 人、同一初始天然密度；同时测现有 token 与仅储备（判断令牌/树种是否混淆）
 for(const species of ['oak','pine'])out.push(runCapScenario({density:6,species,foresters:2,years:5,reserve:6,burst:1e9,policy:'reserve_only'}));
 for(const species of ['oak','mixed','pine'])out.push(runCapScenario({density:6,species,foresters:2,years:5,reserve:6,burst:2,policy:'current_token'}));
 // 现有令牌下的密度扫描（固定 2 人混交），验证密植收益与林下封顶
 for(const density of [3,4,8])out.push(runCapScenario({density,species:'mixed',foresters:2,years:5,reserve:6,burst:2,policy:'current_token'}));
 for(const foresters of [1,3])out.push(runCapScenario({density:6,species:'mixed',foresters,years:5,reserve:6,burst:2,policy:'current_token'}));
 // “修正令牌负反馈”候选：补充速率参考成熟树下限 tokenFloor（当前实现=当前成熟树数）
 for(const tokenFloor of [24,36,54,72])out.push(runCapScenario({density:6,species:'mixed',foresters:2,years:5,reserve:6,burst:2,policy:'token_floor_'+tokenFloor,tokenFloor}));
 return out;
}

function partSpecies10(){
 const out=[];
 for(const species of ['oak','mixed','pine'])out.push(runCapScenario({density:6,species,foresters:2,years:10,reserve:6,burst:2,policy:'current_token'}));
 return out;
}
function partExtra(){
 return [runCapScenario({density:8,species:'mixed',foresters:3,years:5,reserve:6,burst:2,policy:'current_token'})];
}
const part=args.part||'all';
const result={meta:{seed37:37,naturalSeeds:[11,37,719],years:{natural:10,cap:5},dt:DT,yearSeconds:YEAR,cells:CELLS,note:'v2 entity materials (1 wood/tree), real production understory (perTree .5/perCell 1), experimental reserve/burst injection only'},natural:null,cap:null};
if(part==='natural'||part==='all')result.natural=partNatural(10);
if(part==='cap'||part==='all')result.cap=partCap();
if(part==='species10')result.species10=partSpecies10();
if(part==='extra')result.extra=partExtra();
if(args.out){const abs=path.resolve(args.out);fs.mkdirSync(path.dirname(abs),{recursive:true});fs.writeFileSync(abs,JSON.stringify(result,null,2));console.log('WROTE',abs);}
