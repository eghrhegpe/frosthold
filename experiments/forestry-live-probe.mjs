// 森林经营实机探针（实验用，不改生产规则/不重录 golden）
// 用真实村民状态机跑一个 12 格合成林场，量化不同密度、树种、护林员人数与采伐政策下的
// 年木材产量、林下食物容量、成熟/幼苗/树桩库存、劳动利用率与闲置原因。
//
// 仅本探针使用的实验补丁（通过 game-api 的 sourcePatch 注入内存中的构建产物）：
//  1. 林下采集改按“林格”每季 2 粮记账（仍保留树记录/桩/苗的格子都算，占格建屋/道路不算）。
//  2. p2.forestry.reserve / burst 从 globalThis.__forestCfg 读取，用于对照保护储备/采伐令牌政策。
//  3. 在 lumberWork/gatherWork 注入计数钩子（采伐棵数、补种棵数、产木、采集食物）。
// 合成林场：在一个 12 格林片内预置每格 D 棵独立 TreeRecord（1–3 天然密度外推；4/6/8 密植），
// 按树种成熟季数均匀错开树龄（成熟 1/cycle + 幼苗 growLeft=1..cycle-1），每格内树干位置错开不重合。
// 用法：
//   node experiments/forestry-live-probe.mjs                # 默认快速子集（约 1–2 分钟）
//   node experiments/forestry-live-probe.mjs --full         # 更完整的实机对照（较慢）
//   node experiments/forestry-live-probe.mjs --out=experiments/fixtures/forestry-2027-01-01/live.json
import fs from 'node:fs';
import path from 'node:path';
import {bootGame} from './game-api.mjs';

const args={}; for(const a of process.argv.slice(2)){if(a.startsWith('--')){const i=a.indexOf('=');args[a.slice(2,i<0?undefined:i)]=i<0?true:a.slice(i+1);}}
const SEED=37, W=22, YEAR=360, DT=1;
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:null;
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:null;

const FORAGE_BLOCK=`function forageCurrentUsed(){const st=resources.forestForage;return st?.key===forageSeasonKey()&&st.used&&typeof st.used==='object'?st.used:{};}
function forageRangeCells(b,footprint=null){
 const cells=new Map();
 for(const p of treePositions){
  if(p.cell==null)continue;const t=grid[p.cell];if(!t||t.build||t.road||footprint?.has(t))continue;
  if(t.type!=='forest'&&!(globalThis.__forestMask&&globalThis.__forestMask.has(p.cell)))continue;
  const d=Math.hypot(t.wx-b.x,t.wz-b.z);if(d>4.5)continue;
  if(!cells.has(p.cell))cells.set(p.cell,d);
 }
 return [...cells.entries()].sort((a,b)=>a[1]-b[1]||a[0]-b[0]).map(x=>x[0]);
}
function forageRangeIds(b,footprint=null){return forestTrees(b).filter(i=>!footprint?.has(grid[treePositions[i].cell]))}
function forageQuotaParts(cells,used,limit=Infinity){
 const policy=foragePolicy(),perCell=policy.perCellSeasonYield,parts=[];let left=limit;
 for(const cell of cells){
  if(left<=1e-7)break;const key='c'+cell,cu=Number(used[key])||0;
  const amount=Math.min(left,perCell-cu);
  if(amount>1e-7){parts.push({cell,key,amount});left-=amount;}
 }
 return parts;
}
function forageRangeStats(b,footprint=null){
 const cells=forageRangeCells(b,footprint),used=forageCurrentUsed(),policy=foragePolicy();
 let seasonUsed=0;const capacity=cells.length*policy.perCellSeasonYield;
 for(const cell of cells)seasonUsed+=Math.max(0,Number(used['c'+cell])||0);
 const seasonRemaining=forageQuotaParts(cells,used).reduce((n,t)=>n+t.amount,0);
 const set=new Set(cells);let matureTrees=0;
 for(const i of forestTrees(b))if(!footprint?.has(grid[treePositions[i].cell])&&set.has(treePositions[i].cell))matureTrees++;
 return {forestCells:cells.length,matureTrees,seasonCapacity:capacity,seasonUsed,seasonRemaining};
}
function forageRangeText(stats){
 const n=x=>Number(x.toFixed(2));
 return \`有效林地 \${stats.forestCells} 格 · 成树 \${stats.matureTrees} 棵 · 本季共享额度 \${n(stats.seasonCapacity)} · 已采 \${n(stats.seasonUsed)} · 可采 \${n(stats.seasonRemaining)} 粮\`;
}
function forageTicket(b,v,limit=9){
 const state=forageSeasonState(),hut=b.x+','+b.z;
 return forageQuotaParts(forageRangeCells(b),state.used,limit).map(p=>({...p,hut,season:state.key}));
}
function forageLeft(b){
 const state=forageSeasonState(),policy=foragePolicy();
 for(const cell of forageRangeCells(b)){
  if(policy.perCellSeasonYield-(Number(state.used['c'+cell])||0)>1e-7)return true;
 }
 return false;
}
function forageDebit(parts,limit){
 const state=forageSeasonState(),policy=foragePolicy();let taken=0;
 for(const part of parts){
  if(taken>=limit-1e-7)break;
  if(part.season!==state.key)continue;
  const cell=part.cell,t=grid[cell];
  if(!t||t.build||t.road)continue;
  if(!treePositions.some(p=>p.cell===cell))continue;
  const key='c'+cell,cu=Number(state.used[key])||0;
  const take=Math.min(part.amount,limit-taken,policy.perCellSeasonYield-cu);
  if(!(take>1e-7))continue;
  state.used[key]=cu+take;state.huts[part.hut]=(state.huts[part.hut]||0)+take;taken+=take;
 }
 return taken;
}
function forageConsume(v,b,limit){
 if(v.forage)v.forage=null;
 return forageDebit(forageTicket(b,null,limit),limit);
}
`;
function makeSourcePatch(cfg,{cellForage=false,forestMask=null}={}){
 return source=>{
  if(cellForage){
   const a=source.indexOf('function forageRangeIds(b,footprint=null){');
   const b=source.indexOf('function regularForageUsed()');
   if(a<0||b<0||b<a)throw new Error('forage block anchor missing');
   source=source.slice(0,a)+FORAGE_BLOCK+source.slice(b);
  }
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
  const workAnchor='function lumberWork(v,b){';
  if(!source.includes(workAnchor))throw new Error('lumberWork anchor missing');
  source=source.replace(workAnchor,'globalThis.__forestProbe={cuts:0,plants:0,wood:0,food:0,cutSpecies:{},plantSpecies:{}};\n'+workAnchor);
  const plantDone='drawRegrowth(id,dur);\n  releaseVillager(v);return;';
  if(!source.includes(plantDone))throw new Error('plant anchor missing');
  source=source.replace(plantDone,'drawRegrowth(id,dur);\n  if(globalThis.__forestProbe){const q=globalThis.__forestProbe,sk=(rec?.species)||(sp?.label)||\'oak\';q.plants++;q.plantSpecies[sk]=(q.plantSpecies[sk]||0)+1}\n  releaseVillager(v);return;');
  const cutDoneV2="dropGoods(v,b,'wood',entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2));return true;";
  const cutDoneV1=" const mult=p2.nonToolYieldMult(v,b);stumps.add(v.treeId);if(rec)rec.state='stump';\n dropGoods(v,b,'wood',+(treeLumberYield(rec)*mult).toFixed(2));return true;";
  if(source.includes(cutDoneV2)){
   source=source.replace(cutDoneV2,"const __wy=entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2);dropGoods(v,b,'wood',__wy);\n if(globalThis.__forestProbe){const q=globalThis.__forestProbe;q.cuts++;q.wood+=__wy;const sk=(rec?.species)||'oak';q.cutSpecies[sk]=(q.cutSpecies[sk]||0)+1}\n return true;");
  }else if(source.includes(cutDoneV1)){
   source=source.replace(cutDoneV1," const mult=p2.nonToolYieldMult(v,b);stumps.add(v.treeId);if(rec)rec.state='stump';\n const __wy=+(treeLumberYield(rec)*mult).toFixed(2);dropGoods(v,b,'wood',__wy);\n if(globalThis.__forestProbe){const q=globalThis.__forestProbe;q.cuts++;q.wood+=__wy;const sk=(rec?.species)||'oak';q.cutSpecies[sk]=(q.cutSpecies[sk]||0)+1}\n return true;");
  }else throw new Error('cut anchor missing');
  const foodDone='if(got>1e-7){dropGoods(v,b,\'food\',got);return true}';
  if(!source.includes(foodDone))throw new Error('gather anchor missing');
  source=source.replace(foodDone,'if(got>1e-7){dropGoods(v,b,\'food\',got);if(globalThis.__forestProbe)globalThis.__forestProbe.food+=got;return true}');
  return source;
 };
}

function lerp(a,b,t){return a+(b-a)*t}
function chooseForestPlan(){
 const {sim}=bootGame(SEED,{tutorial:false});
 const lum=sim.buildings.find(b=>b.type==='lumber');
 let best=null;
 for(const g of sim.grid){
  if(g.road||g.type==='water'||g.type==='rock')continue;
  const fp=sim.footprintCells('gather',g.wx,g.wz,0);
  if(fp.some(t=>!t||t.build||t.road||t.type==='water'))continue;
  const cells=sim.grid.filter(t=>!t.build&&!t.road&&t.type!=='water'&&t.type!=='rock'&&!fp.includes(t)&&Math.hypot(t.wx-lum.x,t.wz-lum.z)<=4.4&&Math.hypot(t.wx-g.wx,t.wz-g.wz)<=4.0)
   .sort((a,b)=>Math.hypot(a.wx-lum.x,a.wz-lum.z)-Math.hypot(b.wx-lum.x,b.wz-lum.z)||a.z-b.z||a.x-b.x);
  if(!best||cells.length>best.cells.length)best={g,cells,fp};
 }
 if(!best||best.cells.length<12)throw new Error('seed37 找不到 12 格共享林地');
 return {lum:{x:lum.x,z:lum.z},gather:{x:best.g.wx,z:best.g.wz},cells:best.cells.slice(0,12).map(t=>({x:t.x,z:t.z,cell:t.z*W+t.x,wx:t.wx,wz:t.wz,type:t.type})),gatherFootprint:best.fp.map(t=>t.z*W+t.x)};
}

function makeTrees(plan,{density,species,cellSpecies}){
 const recs=[];let id=0;const bySpecies={};
 for(let ci=0;ci<plan.cells.length;ci++){
  const c=plan.cells[ci],sp=species==='mixed'?(ci%2===0?'oak':'pine'):species;
  const cycle=sp==='pine'?4:6;
  for(let k=0;k<density;k++){
   const n=bySpecies[sp]=(bySpecies[sp]||0);
   bySpecies[sp]=n+1;
   const phase=n%cycle; // 1/cycle mature，其余 growLeft=1..cycle-1 均匀错开
   const ang=phase*2.399963+k*0.7+ci*0.31,rad=density===1?0:0.12+0.026*Math.min(k,density-1);
   const x=c.wx+Math.cos(ang)*rad,z=c.wz+Math.sin(ang)*rad;
   recs.push({id:id++,species:sp,cell:c.cell,x,z,s:sp==='pine'?1.08:0.92,ageSeasons:1,health:1,
    state:phase===0?'mature':'sapling',growLeft:phase===0?0:phase,planted:false});
  }
 }
 return recs.map((r,i)=>({...r,id:i}));
}

function buildRaw(plan,cfg){
 const {sim}=bootGame(SEED,{tutorial:false});sim.save();
 const raw=JSON.parse(sim.savedRaw);
 raw.buildings=raw.buildings.filter(b=>b.type==='hall'||b.type==='lumber');
 raw.groundLots=[];raw.deliveries={};raw.roadJobs=[];
 raw.roads=[];raw.roadPaidWood=[];raw.bridges=[];raw.excavations=[]; // 让走位从零开始，排除既有路网差异（v2 存档需同步清空道路实付价）
 raw.trees=makeTrees(plan,cfg);raw.treeIdSeq=raw.trees.length;raw.plantedTrees=[];
 raw.resources={...raw.resources,food:100000,flour:0,wood:0,woodReserve:0,stone:0,firewood:100000,ore:0,tools:0,toolWear:0,health:100,happiness:100};
 raw.resources.famineGrace=0;
 if(raw.resources.foodTypes)for(const k of Object.keys(raw.resources.foodTypes))raw.resources.foodTypes[k]=k==='grain'?100000:0;
 if(raw.resources.nutritionRate)for(const k of Object.keys(raw.resources.nutritionRate))raw.resources.nutritionRate[k]=0;
 raw.year=0;raw.seasonIndex=0;raw.seasonTime=0;raw.gameTime=0;raw.rngState=7;
 raw.buildings=raw.buildings.map(b=>b.type==='lumber'?{...b,forestCut:true,forestPlant:true,forestCutTokens:-1,forestCutClock:null,stopAt:null}:b);
 return raw;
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
function soilUnderstory(sim){// 与树种/树数无关的林格变量：本季林下额度（格数×2）
 const cells=new Map();
 for(const p of sim.treeRecords){const t=sim.grid[p.cell];if(!t||t.build||t.road)continue;cells.set(p.cell,t);}
 return {forestCells:cells.size};
}

function runScenario(cfg){
 const plan=chooseForestPlan();
 const raw=buildRaw(plan,cfg);
 const {sim,api}=bootGame(SEED,{tutorial:false,nativeRaw:JSON.stringify(raw),sourcePatch:(src,sb)=>{sb.__forestMask=new Set(plan.cells.map(c=>c.cell));sb.__forestCfg=cfg;return makeSourcePatch(cfg,{cellForage:true,forestMask:true})(src,sb);}});
 const lumber=sim.buildings.find(b=>b.type==='lumber');
 sim.seedBuild('gather',plan.gather.x,plan.gather.z);const gather=sim.buildings.at(-1);
 const hall=sim.buildings.find(b=>b.type==='hall');
 if(hall){hall.active=false;hall.staffLimit=0;}
 lumber.active=true;lumber.staffLimit=cfg.foresters;lumber.forestCut=true;lumber.forestPlant=true;lumber.forestCutTokens=-1;lumber.forestCutClock=null;lumber.stopAt=null;lumber.plantSpecies=cfg.species==='pine'?'pine':'oak';
 gather.active=!!cfg.gatherer;gather.staffLimit=cfg.gatherer?1:0;
 // 释放初始岗位让自动派工重新按本场景分配
 for(const v of sim.villagers){try{sim.releaseVillager(v)}catch{} v.state='idle';v.job=null;v.path=[];v.wait=0;v.treeId=undefined;v.planting=false;}
 const T=cfg.years*YEAR;
 const acc={cutSec:0,plantSec:0,walkSec:0,otherAssignedSec:0,assignedSec:0,vacantSec:0,idleToken:0,idleReserve:0,idleGrowth:0,idleOther:0,workEvents:0};
 const years=[];
 let foodAtGather=0,soilMin=Infinity,soilMax=0,minMature=Infinity,maxMature=0;
 let ticks=0;
 while(sim.gameTime<T-1e-6){
  const r=api.advance(DT);if(!r.ok)throw new Error('advance failed '+JSON.stringify(r));
  ticks++;
  const probe=sim.forestProbe;
  const ts=treeStats(sim);
  minMature=Math.min(minMature,ts.mature);maxMature=Math.max(maxMature,ts.mature);
  const soil=soilUnderstory(sim);soilMin=Math.min(soilMin,soil.forestCells);soilMax=Math.max(soilMax,soil.forestCells);
  let assignedNow=0,working=0;
  for(const v of sim.villagers){
   if(v.job&&v.job.type==='lumber'){
    assignedNow++;acc.assignedSec+=DT;working++;
    if(v.state==='working'&&v.planting)acc.plantSec+=DT;
    else if(v.state==='working'){acc.cutSec+=DT;acc.workEvents++;}
    else if(v.state==='toWork')acc.walkSec+=DT;
    else acc.otherAssignedSec+=DT;
   }
  }
  const vacancy=Math.max(0,cfg.foresters-assignedNow);
  if(vacancy>0){
   acc.vacantSec+=vacancy*DT;
   const planNow=sim.forestryPlan(lumber);
   let stumps=0;for(const p of sim.treeRecords)if(sim.stumps.has(p.id)&&Math.hypot(p.x-lumber.x,p.z-lumber.z)<4.8)stumps++;
   let plantClaims=0;for(const v of sim.villagers)if(v.job?.type==='lumber'&&v.planting)plantClaims++;
   const unclaimedStumps=Math.max(0,stumps-plantClaims);
   if(unclaimedStumps>0)acc.idleOther+=vacancy*DT;
   else if(planNow.tokens<1)acc.idleToken+=vacancy*DT;
   else if(planNow.mature<=planNow.reserve)acc.idleReserve+=vacancy*DT;
   else acc.idleGrowth+=vacancy*DT;
  }
  if(ticks*DT%YEAR===0||sim.gameTime>=T-1e-6){
   years.push({year:Math.round(sim.gameTime/YEAR),t:r2(sim.gameTime),cuts:probe.cuts,plants:probe.plants,wood:r2(probe.wood),food:r2(probe.food),
    ...treeStats(sim),woodStock:r2(sim.resources.wood),foodStock:r2(sim.resources.food)});
   const fs=sim.forageRangeStats(gather);
   years.at(-1).forageCells=fs.forestCells;years.at(-1).forageCapacity=fs.seasonCapacity;
  }
 }
 const probe=sim.forestProbe,fs=sim.forageRangeStats(gather);
 const cap=cfg.foresters*T;
 const ts=treeStats(sim);
 const labor={capacityPersonSec:cap,assignedPersonSec:r2(acc.assignedSec),cutShare:r3(acc.cutSec/cap),plantShare:r3(acc.plantSec/cap),walkShare:r3(acc.walkSec/cap),otherAssignedShare:r3(acc.otherAssignedSec/cap),vacantShare:r3(acc.vacantSec/cap),idleReason:{token:r2(acc.idleToken),reserve:r2(acc.idleReserve),growth:r2(acc.idleGrowth),other:r2(acc.idleOther)}};
 if(args.debug){
  const fs2=sim.forageRangeStats(gather);
  console.log('DEBUG gather',{x:gather.x,z:gather.z,active:gather.active,staff:gather.staffLimit,workers:gather.workers?.length,stats:fs2,forageLedger:JSON.stringify(sim.resources.forestForage)?.slice(0,400)});
  console.log('DEBUG lots',sim.groundLots.map(l=>({kind:l.kind,amount:l.amount,source:l.source,x:r2(l.x),z:r2(l.z),fx:r2(l.fx),fz:r2(l.fz),worker:!!l.worker,dest:l.dest?.type||l.destId,reserved:!!l.reserved})));
  console.log('DEBUG gatherTerrain',sim.footprintCells('gather',gather.x,gather.z,0).map(t=>t?[t.x,t.z,t.type,t.build===gather,t.road]:null));
  console.log('DEBUG villagers',sim.villagers.map(v=>({job:v.job?.type||null,state:v.state,planting:v.planting,ready:sim.readyWorker(v),retry:r2(v.retryAt),block:v.lastBlockReason,claim:v.lastClaim,x:r2(v.x),z:r2(v.z)})));
  console.log('DEBUG jobs',{lumberLimit:sim.jobLimit(lumber),gatherLimit:sim.jobLimit(gather),lumberOpen:sim.productionJobOpen(lumber,null),gatherOpen:sim.productionJobOpen(gather,null),gatherLeft:sim.forageLeft(gather)});
 }
 const woodTotal=r2(probe.wood), foodTotal=r2(probe.food);
 return {config:{density:cfg.density,species:cfg.species,foresters:cfg.foresters,years:cfg.years,reserve:cfg.reserve,burst:cfg.burst,gatherer:!!cfg.gatherer},
  endTime:r2(sim.gameTime),trees:ts,woodProduced:woodTotal,cuts:probe.cuts,plants:probe.plants,foodGathered:foodTotal,
  woodPerForesterYear:r2(woodTotal/(cfg.foresters*cfg.years)),treesPerForesterYear:r2(probe.cuts/(cfg.foresters*cfg.years)),
  laborSecPerWood:woodTotal>0?r3(acc.assignedSec/woodTotal):null,cutSpecies:probe.cutSpecies,
  understory:{cells:fs.forestCells,seasonCapacity:fs.seasonCapacity,seasonRemaining:r2(fs.seasonRemaining)},understoryCellsMin:soilMin,understoryCellsMax:soilMax,
  matureRange:[minMature,maxMature],labor,years,plan:{cells:plan.cells.length,gather:plan.gather,lumber:plan.lum}};
}

const scenarios=[];
function add(over){scenarios.push({density:4,species:'mixed',foresters:2,years:3,reserve:6,burst:2,gatherer:true,...over});}
if(!args.full){
 // 快速子集：12 格合成林场，默认实机跑 3 年（1080s）；覆盖密度、树种、人数与采伐政策
 for(const density of [3,4,6,8])add({density,years:3});
 add({density:6,species:'oak',years:3});
 add({density:6,species:'pine',years:3});
 add({density:6,foresters:1,years:3});
 add({density:6,foresters:3,years:3});
 add({density:6,reserve:6,burst:1e9,years:3});   // 无令牌（只靠储备+自然生长）
 add({density:6,reserve:0,burst:2,years:3});       // 无储备（只靠令牌+自然生长）
 add({density:6,reserve:0,burst:1e9,years:3});     // 都不设：只靠成熟树供给
 add({density:3,reserve:6,burst:1e9,years:3});
 add({density:3,reserve:0,burst:2,years:3});
} else {
 for(const density of [3,4,6,8])for(const species of ['oak','pine','mixed'])for(const foresters of [1,2,3])add({density,species,foresters,years:5});
 for(const [reserve,burst] of [[6,2],[6,1e9],[0,2],[0,1e9]])add({density:6,species:'mixed',foresters:2,years:5,reserve,burst});
 add({density:6,species:'mixed',foresters:3,years:5,reserve:6,burst:1e9});
 add({density:3,species:'mixed',foresters:2,years:5,reserve:0,burst:1e9});
}
const out=[];
const limit=args.limit?Math.min(scenarios.length,Number(args.limit)):scenarios.length;
for(const sc of scenarios.slice(0,limit)){
 const t0=Date.now();const r=runScenario(sc);r.elapsedMs=Date.now()-t0;out.push(r);
 console.log(`RUN d=${sc.density} ${sc.species} f=${sc.foresters} y=${sc.years} r=${sc.reserve} b=${sc.burst} | wood=${r.woodProduced} cuts=${r.cuts} plants=${r.plants} food=${r.foodGathered} trees=${JSON.stringify(r.trees)} labor=${JSON.stringify(r.labor)} (${r.elapsedMs}ms)`);
}
if(args.out){const abs=path.resolve(args.out);fs.mkdirSync(path.dirname(abs),{recursive:true});fs.writeFileSync(abs,JSON.stringify({seed:SEED,meta:{yearSeconds:YEAR,dt:DT,cells:12,note:'experimental live probe; cell-based understory + configurable reserve/burst'},runs:out},null,2));console.log('WROTE',abs);}
