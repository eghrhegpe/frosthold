// P5 independent experiment: reverse selection ("tasks pick people first").
//
// This is an extended copy of experiments/bidirectional-labor-match.mjs (same
// A/B/C source-patch framework; original file and its default semantics are
// untouched).  On main 4e9e7e8 the R5 idle-task facts and R4 job-candidate
// pruning changed two anchors, so this copy carries minimal compatibility
// fixes:
//   1. chooseIdleTask keeps the R5 idleTaskPublicEmpty gate; the B production
//      branch is inserted after it (public-empty is equivalent to an empty
//      per-v productionQueue), and productionQueue is still the per-v filter.
//   2. __blmApproach mirrors assignProduction's R4 path:
//      buildingWorkerApproachPruned + workerStartComponent when enabled,
//      legacy buildingApproach otherwise.
//
// Additions for P5 (measurement only; no src/ changes):
//   - global counters for assignIdle/taskOffers/productionQueue/reachableApproach/
//     findPath/lumberApproach/reserveLot, productionQueue row-length samples,
//     per-second timeline and end-of-run saveDigest.
//   - --mode=scale: 500/1000 fixed-pop synthetic 64x64 towns for computational
//     complexity only (NOT economic conclusions). First tick is measured and
//     counters are reset before the steady-state window.
//
// Boundary: B changes WHO is selected and WHEN (behavior change), it is NOT a
// strict behavior-equivalence optimization. It must be reported separately from
// P1-P4/R1-R6 equivalence work. If results are indeterminate or any contract
// (farmPost, role priority, lumber quota, material claims, retryAt, digest
// consistency) is broken, the conclusion is "do not ship in default production".
//
// Only in-memory sourcePatch is used; src/, build output and fixtures untouched.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {bootGame} from '../game-api.mjs';
import {completeAllBuildings, hashSave, patchWorldSize, R6_DT} from './r6-fixture-lib.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const snapshotPath=param('snapshot')||new URL('../fixtures/warehouse-fixture-seed77-12y.json',import.meta.url).pathname;
const horizon=param('seconds')!=null?Number(param('seconds')):Number(param('years')||1)*360;
const scenarioIds=(param('scenarios')||'E1,E2,E3,E4,E5').split(',').filter(Boolean);
const arms=(param('arms')||'A,B,C').split(',').filter(Boolean);
const verifyRepeat=param('verify-repeat');
const outPath=param('out')||null;
const outDir=param('outdir')||null;
const mode=(param('mode')||'economic');
const scalePops=(param('pops')||'500,1000').split(',').map(Number).filter(n=>Number.isFinite(n)&&n>0);
const scaleSeconds=Number(param('seconds')||10);
const scaleSize=Number(param('size')||64);
const staffCap=Number(param('staff-cap')||2);
if(!['economic','scale','all'].includes(mode))throw new Error(`unknown --mode=${mode}`);

const SCENARIOS={
 E1:{pop:32,kind:'seed77',farmCap:2,extras:{},label:'32 pop / labor surplus (farm cap 2)'},
 E2:{pop:32,kind:'seed77',farmCap:null,extras:{gather:3,lumber:3},label:'32 pop / near labor-job balance'},
 E3:{pop:32,kind:'seed77',farmCap:null,extras:{gather:6,lumber:6,mine:3},label:'32 pop / jobs surplus'},
 E4:{pop:50,kind:'seed77',farmCap:null,extras:{gather:1,lumber:1},label:'50 pop / larger labor surplus'},
 E5:{pop:100,kind:'map36',farmCap:null,extras:{},label:'100 pop / large labor surplus (synthetic 36x36)',buildings36:{granary:5,barn:4,house:34,plot:32,gather:10,lumber:6,mine:4,woodcutter:1,mill:1,bakery:1,blacksmith:1}},
};
for(const id of scenarioIds)assert.ok(SCENARIOS[id],`unknown scenario ${id}`);
for(const arm of arms)assert.ok(['A','B','C'].includes(arm),`unknown arm ${arm}`);
if(verifyRepeat)assert.ok(['A','B','C'].includes(verifyRepeat),`unknown verify arm ${verifyRepeat}`);

const raw=fs.readFileSync(snapshotPath,'utf8');
const fixtureHash=crypto.createHash('sha256').update(raw).digest('hex').slice(0,16);
const root=JSON.parse(raw);
assert.equal(root.world?.seed,77,'fixture root seed must be 77');
assert.equal(root.world?.materialVersion,2,'fixture must be material v2');

const r2=v=>Number.isFinite(v)?Number(v.toFixed(2)):v;
const r3=v=>Number.isFinite(v)?Number(v.toFixed(3)):v;
const add=(o,k,v)=>{if(v)o[k]=r3((o[k]||0)+v)};
const bump=(o,k,n=1)=>{o[k]=(o[k]||0)+n};
const box=(o,k)=>o[k]||(o[k]={});
const stateLoaded=s=>s==='return'||s==='toSite'||s==='toSupply';
const stateUnloaded=s=>s==='toWork'||s==='toPickup'||s==='toBuild'||s==='toRock'||s==='toRoad'||s==='idle';
const stateGroup=s=>({
 toWork:'commute',toBuild:'commute',toRock:'commute',toRoad:'commute',
 toPickup:'haulEmpty',return:'haulLoaded',toSupply:'haulLoaded',toSite:'haulLoaded',
 working:'work',building:'work',workingRock:'work',clearingSite:'work',workingRoad:'work',idle:'idle',
}[s]||'other');
const jobRole=b=>b?(b.type==='plot'||b.type==='farm'?'farm':b.type):'none';

function placeBuildings(sim,type,want,nearCenter=false){
 const d=sim.buildingDefs[type],w=d.w,dep=d.d,hw=sim.GRID_W/2,hh=sim.GRID_H/2;
 const cols=sim.GRID_W-w+1,rows=sim.GRID_H-dep+1;
 const cand=[];
 for(let wz=0;wz<rows;wz++)for(let wx=0;wx<cols;wx++){
  const x=wx-hw+w/2,z=wz-hh+dep/2;
  const score=nearCenter?((wx+w/2-sim.GRID_W/2)**2+(wz+dep/2-sim.GRID_H/2)**2):(wz*1000+wx);
  cand.push({x,z,score});
 }
 if(nearCenter)cand.sort((a,b)=>a.score-b.score);
 if(!nearCenter){
  let placed=0;
  for(const {x,z} of cand){
   if(placed>=want)break;
   const cells=sim.footprintCells(type,x,z,0);
   if(cells.every(t=>t&&t.type==='grass'&&!t.build&&!t.road)){sim.seedBuild(type,x,z);placed++;}
  }
  return placed;
 }
 // Synthetic E5 map: keep non-walkable footprints at least one empty tile apart,
 // and never place them on water/rock; plots are walkable lanes after completion.
 const nonWalk=type!=='plot';
 const key=t=>t.wx*1000+t.wz;
 const reserved=new Set();
 const hall=sim.buildings.find(b=>b.type==='hall');
 if(hall){
  for(const t of sim.footprintCells('hall',hall.x,hall.z,hall.rot||0)){
   for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
    const g=sim.grid[(t.z+dz)*sim.GRID_H+t.x+dx];if(g)reserved.add(g);
   }
  }
 }
 // Prefer the existing reserved set only for non-walkable types; plots may use gaps.
 const blocked=new Set();
 const grid=sim.grid;
 const isGrass=t=>t&&t.type==='grass'&&!t.build&&!t.road;
 let placed=0;
 for(const {x,z} of cand){
  if(placed>=want)break;
  const cells=sim.footprintCells(type,x,z,0);
  if(!cells.every(isGrass))continue;
  if(nonWalk){
   if(cells.some(t=>reserved.has(t)))continue;
   // At least one accessible empty neighbour must remain for a work/delivery stop.
   // The footprint itself blocks, so all four orthogonal neighbours are checked later by the moat.
   // Requiring them not to be water/rock prevents unreachable buildings placed against cliffs/water.
   let moatOk=true;
   for(const t of cells)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const gx=t.x+dx,gz=t.z+dz;
    if(gx<0||gz<0||gx>=sim.GRID_W||gz>=sim.GRID_H){moatOk=false;break;}
    const g=grid[gz*sim.GRID_W+gx];
    if(!g||g.type==='water'||g.type==='rock'){moatOk=false;break;}
   }
   if(!moatOk)continue;
  }
  if(cells.some(t=>blocked.has(t)))continue;
  sim.seedBuild(type,x,z);placed++;for(const t of cells)blocked.add(t);
  if(nonWalk){
   for(const t of cells)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
    const gx=t.x+dx,gz=t.z+dz;
    if(gx<0||gz<0||gx>=sim.GRID_W||gz>=sim.GRID_H)continue;
    const g=grid[gz*sim.GRID_W+gx];if(g)reserved.add(g);
   }
  }
 }
 return placed;
}
function scaleResources(sim,factor){
 const r=sim.resources;
 for(const k of Object.keys(r.foodTypes||{}))if(Number.isFinite(r.foodTypes[k])&&r.foodTypes[k]>0)r.foodTypes[k]*=factor;
 for(const k of ['flour','wood','firewood','stone','ore','leather'])if(Number.isFinite(r[k]))r[k]*=factor;
 if(Number.isFinite(r.tools))r.tools=Math.min(30,r.tools*factor);
 if(Number.isFinite(r.toolWear))r.toolWear*=factor;
}
function setupScenario(api,sim,sb,cfg){
 let setup={};
 if(cfg.kind==='map36'){
  const hall=sim.buildings[0];hall.progress=1;hall.materialsRequired=0;hall.materialsDelivered=0;hall.stage='complete';
  const placed={};
  for(const [type,n] of Object.entries(cfg.buildings36)){placed[type]=placeBuildings(sim,type,n,true);assert.equal(placed[type],n,`E5 placement ${type}: ${placed[type]}/${n}`);}
  sim.rebuildPlots();
  while(sim.villagers.length<cfg.pop)sim.spawnVillager();
  assert.equal(sim.villagers.length,cfg.pop);
  for(const v of sim.villagers)v.readyAt=0;
  const r=sim.resources;
  r.foodTypes.grain=139.94;r.foodTypes.vegetable=55.64;r.foodTypes.fruit=44.19;r.foodTypes.bread=45.62;r.foodTypes.protein=0;
  r.flour=6;r.wood=192;r.firewood=21.704;r.stone=10;r.ore=1;r.leather=0;
  scaleResources(sim,cfg.pop/32);
  r.tools=30;
  setup.placed=placed;setup.scaledResources=cfg.pop/32;
 }else{
  if(cfg.pop>32){
   const houseWant=Math.ceil((cfg.pop-32)/3)+3;
   const h=placeBuildings(sim,'house',houseWant);setup.houses=h;
   while(sim.villagers.length<cfg.pop)sim.spawnVillager();
   assert.equal(sim.villagers.length,cfg.pop,`spawned pop ${cfg.pop}`);
   for(const v of sim.villagers)v.readyAt=0;
   assert.ok(sim.popCap()>=cfg.pop,`popCap ${sim.popCap()} < ${cfg.pop}`);
   scaleResources(sim,cfg.pop/32);
   setup.scaledResources=cfg.pop/32;
  }
  if(cfg.extras&&Object.keys(cfg.extras).length){
   const ex={};
   for(const [type,n] of Object.entries(cfg.extras)){ex[type]=placeBuildings(sim,type,n);assert.equal(ex[type],n,`${type} placement ${ex[type]}/${n}`);}
   setup.extraBuildings=ex;
  }
 }
 if(sb.__blmProbe.assignHome){for(const v of sim.villagers)if(!v.homeHouseKey){try{sb.__blmProbe.assignHome(v);}catch{}}}
 sim.scenario.policies.immigration.mode='fixed';
 sb.__blmProbe.toggle();
 if(cfg.farmCap!=null){const capRes=api.execute({type:'setRoleCap',role:'farm',limit:cfg.farmCap});assert.ok(capRes.ok,`setRoleCap failed: ${JSON.stringify(capRes)}`);}
 setup.pop=sim.villagers.length;
 setup.housed=sim.villagers.filter(v=>v.homeHouseKey).length;
 setup.farmCap=cfg.farmCap;
 setup.populationFixed=true;
 setup.map=cfg.kind==='seed77'?'seed77:22x22:native':'seed11:36x36:synthetic';
 setup.storageCap=api.observe().storage?.cap??null;
 setup.startResources={food:r2(sim.resources.food),wood:r2(sim.resources.wood),firewood:r2(sim.resources.firewood),tools:r2(sim.resources.tools),stone:r2(sim.resources.stone),ore:r2(sim.resources.ore)};
 return setup;
}

const MATCH_SUPPORT=String.raw`
let __blmBatch=[];
const __blmMode='__MODE__';
function __blmPathLen(v,ap){
 let px=v.x,pz=v.z,len=0;
 for(const p of (ap.path||[])){const dx=p.x-px,dz=p.z-pz;len+=Math.hypot(dx,dz);px=p.x;pz=p.z;}
 len+=Math.hypot((ap.x??px)-px,(ap.z??pz)-pz);
 return len;
}
function __blmRole(b){return b?(b.type==='plot'||b.type==='farm'?'farm':b.type):'none';}
function __blmFindRow(rows,job){for(const r of rows)if(r.job===job)return r;return null;}
function __blmApproach(v,row){
 if(row.job.type==='lumber')return lumberApproach(row.job,v);
 // Mirror assignProduction's R4 branch: pruned worker-start geometry when the
 // connectivity/job-prune switches are live and the building has access defs.
 const pruneOn=typeof p2!=='undefined'&&!(p2.jobPrune?.isDisabled?.()||p2.reachability?.isDisabled?.());
 if(pruneOn&&typeof buildingAccessHasDef==='function'&&buildingAccessHasDef(row.job)){
  if(!v.__blmStartInfo)v.__blmStartInfo=workerStartComponent(v);
  return buildingWorkerApproachPruned(row.job,v,v.__blmStartInfo);
 }
 return buildingApproach(row.job,v,'worker');
}
function __blmAssign(v,row,ap){
 if(!ap)return false;
 if(!sendVillager(v,ap.x,ap.z,'toWork',row.job,ap.path))return false;
 row.job.workers.push(v);
 if(row.job.type==='lumber'&&workOptions.posts&&SCENARIO.policies.labor.fixedPosts)v.post=row.job;
 if(isField(row.job)){v.bed=row.bed;if(v.farmPost)v.farmPost=row.job;}
 delete v.__pendingProd;delete v.__prodTried;
 v.lastClaim='production';v.retryAt=0;v.lastBlockReason='';
 return true;
}
function __blmFinishPending(v,board){
 delete v.__pendingProd;
 const tried=v.__prodTried||new Set();delete v.__prodTried;
 const queue=resources.autoFarm&&v.farmPost?farmerTasks:workerTasks;
 let after=false;
 for(const key of queue){
  if(key==='production'){after=true;continue;}
  if(!after)continue;
  if(v.post&&key==='production')continue;
  if(taskOffers[key](v,board,tried)){v.lastClaim=key;v.retryAt=0;v.lastBlockReason='';return true;}
 }
 if(!(v.retryAt>gameTime)&&(excavations.length||board.sites.some(b=>b.progress<1)))v.retryAt=gameTime+.5;
 return false;
}
function __blmSwapPair(a,b,initialRows){
 if(a.row.job===b.row.job)return false;
 // lumberApproach mutates tree claims and spends a cut token per call; speculative swaps would double-spend it.
 if(a.row.job.type==='lumber'||b.row.job.type==='lumber')return false;
 if(a.v.state!=='toWork'||b.v.state!=='toWork'||a.v.job!==a.row.job||b.v.job!==b.row.job)return false;
 const ra=__blmFindRow(initialRows.get(a.v)||[],b.row.job);
 const rb=__blmFindRow(initialRows.get(b.v)||[],a.row.job);
 if(!ra||!rb)return false;
 if(__blmRole(a.row.job)!==__blmRole(b.row.job))return false;
 if(ra.d+rb.d>=a.estD+b.estD-0.25)return false;
 globalThis.__blmProbe.stats.swapTry++;
 const oldA=a.row,oldB=b.row,origCost=a.cost+b.cost;
 releaseVillager(a.v);releaseVillager(b.v);
 const rowsA=productionQueue(a.v,new Set(),null),rowsB=productionQueue(b.v,new Set(),null);
 const nra=__blmFindRow(rowsA,oldB.job),nrb=__blmFindRow(rowsB,oldA.job);
 let swapped=false,ca=0,cb=0;
 if(nra&&nrb){
  const apa=__blmApproach(a.v,nra),apb=__blmApproach(b.v,nrb);
  if(apa&&apb&&apa.path?.length&&apb.path?.length){
   ca=__blmPathLen(a.v,apa);cb=__blmPathLen(b.v,apb);
   if(ca+cb<origCost-0.25&&__blmAssign(a.v,nra,apa)&&__blmAssign(b.v,nrb,apb)){
    a.row=nra;b.row=nrb;a.cost=ca;b.cost=cb;a.estD=ra.d;b.estD=rb.d;
    globalThis.__blmProbe.stats.swaps++;globalThis.__blmProbe.stats.swapGain+=origCost-ca-cb;swapped=true;
   }
  }
 }
 if(!swapped){
  if(a.v.state!=='idle'||a.v.job)releaseVillager(a.v);
  if(b.v.state!=='idle'||b.v.job)releaseVillager(b.v);
  const restA=__blmFindRow(productionQueue(a.v,new Set(),null),oldA.job);
  const dapA=restA?__blmApproach(a.v,restA):null;
  const okA=dapA&&dapA.path?.length?__blmAssign(a.v,restA,dapA):false;
  let restB=null,dapB=null,okB=false;
  if(okA){
   restB=__blmFindRow(productionQueue(b.v,new Set(),null),oldB.job);
   dapB=restB?__blmApproach(b.v,restB):null;
   okB=dapB&&dapB.path?.length?__blmAssign(b.v,restB,dapB):false;
  }
  if(!okA||!okB){globalThis.__blmProbe.stats.restoreFails++;return false;}
  a.row=restA;b.row=restB;a.cost=__blmPathLen(a.v,dapA);b.cost=__blmPathLen(b.v,dapB);
 }
 return swapped;
}
function __blmLocalSwaps(matched,initialRows){
 if(matched.length<2)return;
 for(let pass=0;pass<2;pass++){
  let any=false;
  for(let i=0;i<matched.length;i++)for(let j=i+1;j<matched.length;j++){
   if(__blmSwapPair(matched[i],matched[j],initialRows))any=true;
  }
  if(!any)break;
 }
}
function __blmResolveBatch(){
 if(!__blmBatch.length)return;
 const st=globalThis.__blmProbe.stats;
 const t0=performance.now();
 const batch=__blmBatch;__blmBatch=[];
 const pending=[],initialRows=new Map();
 for(const v of batch){
  if(v.__pendingProd&&v.state==='idle'&&readyWorker(v)){
   pending.push(v);initialRows.set(v,productionQueue(v,v.__prodTried||new Set(),null));
  }else{delete v.__pendingProd;delete v.__prodTried;}
 }
 const matched=[];
 let remaining=pending.slice();
 let order=0;
 for(const v of pending)v.__blmOrder=order++;
 while(remaining.length){
  let best=null;
  for(const v of remaining){
   if(v.state!=='idle'||!readyWorker(v))continue;
   const tried=v.__prodTried||(v.__prodTried=new Set());
   const rows=productionQueue(v,tried,null);st.queueCalls++;
   if(!rows.length)continue;
   const row=rows[0];
   if(tried.has(row.job))continue;
   const better=!best||row.rank>best.rank||(row.rank===best.rank&&(row.d<best.d-1e-9||(Math.abs(row.d-best.d)<=1e-9&&((row.job.id??0)<(best.row.job.id??0)||((row.job.id??0)===(best.row.job.id??0)&&(v.__blmOrder??0)<(best.v.__blmOrder??0))))));
   if(better)best={v,row,rank:row.rank,d:row.d,cost:0};
  }
  if(!best)break;
  const tried=best.v.__prodTried;
  const ap=__blmApproach(best.v,best.row);st.pathChecks++;
  if(!ap||!ap.path?.length){tried.add(best.row.job);st.pathFails++;continue;}
  const cost=__blmPathLen(best.v,ap);
  if(!__blmAssign(best.v,best.row,ap)){tried.add(best.row.job);st.pathFails++;continue;}
  st.matched++;best.cost=cost;matched.push(best);
  remaining=remaining.filter(x=>x!==best.v);
 }
 if(remaining.length){
  const board={};publishTasks(board);
  for(const v of remaining){if((initialRows.get(v)?.length)&&!(v.retryAt>gameTime)){v.retryAt=gameTime+2;st.retryDelayed++;}__blmFinishPending(v,board);if(v.state==='idle'&&readyWorker(v))st.emptyDispatch++;}
 }
 if(__blmMode==='C')__blmLocalSwaps(matched,initialRows);
 st.resolverMs+=performance.now()-t0;
}
`;

// P5 global query/contract counters. Installed for BOTH arms so A/B compare
// the same instrumentation. All wrappers are observation-only; they never
// change arguments, return values, retryAt or claims.
const P5_INSTR=`
;(function(){
 const P=globalThis.__blmProbe;
 if(!P||P.__p5Wrapped)return;P.__p5Wrapped=true;
 P.resetCounters=function(){
  P.counters.calls={};P.counters.queueLenSum=0;P.counters.queueLenMax=0;P.counters.queueLenSamples=0;
  P.counters.lumberApproach=0;P.counters.reserveAttempts=0;P.counters.reserveSuccess=0;P.counters.reserveFail=0;
  P.counters.assignIdleOk=0;P.counters.assignIdleFail=0;P.counters.taskOffers={};
  P.counters.productionCandidatesLen=0;P.counters.productionCandidatesSamples=0;
  P.tickMs=0;P.tickCalls=0;
  for(const k of Object.keys(P.stats))P.stats[k]=0;
 };
 const wrapFn=(name,key,after)=>{
  const orig=globalThis[name];
  if(typeof orig!=='function'||orig.__p5wrapped)return;
  const w=function(...a){
   P.counters.calls[key]=(P.counters.calls[key]||0)+1;
   const r=orig.apply(this,a);
   if(after)after(r,a);
   return r;
  };
  w.__p5wrapped=true;
  globalThis[name]=w;
 };
 wrapFn('assignIdle','assignIdle',r=>{if(r)P.counters.assignIdleOk++;else P.counters.assignIdleFail++;});
 wrapFn('productionQueue','productionQueue',r=>{if(Array.isArray(r)){P.counters.queueLenSum+=r.length;P.counters.queueLenMax=Math.max(P.counters.queueLenMax,r.length);P.counters.queueLenSamples++;}});
 wrapFn('productionCandidates','productionCandidates',r=>{if(Array.isArray(r)){P.counters.productionCandidatesLen+=r.length;P.counters.productionCandidatesSamples++;}});
 wrapFn('reachableApproach','reachableApproach');
 wrapFn('findPath','findPath');
 wrapFn('buildingApproach','buildingApproach');
 wrapFn('buildingWorkerApproachPruned','buildingWorkerApproachPruned');
 wrapFn('lumberApproach','lumberApproach');
 wrapFn('forestCutSpend','forestCutSpend');
 wrapFn('reserveLot','reserveLot',r=>{if(r)P.counters.reserveSuccess++;else P.counters.reserveFail++;});
 if(typeof taskOffers==='object'&&taskOffers){
  for(const k of Object.keys(taskOffers)){
   const orig=taskOffers[k];
   if(typeof orig!=='function'||orig.__p5wrapped)continue;
   taskOffers[k]=function(...a){P.counters.taskOffers[k]=(P.counters.taskOffers[k]||0)+1;return orig.apply(this,a);};
   taskOffers[k].__p5wrapped=true;
  }
 }
})();
`;

function patchSource(arm,source,sandbox){
 const probe={tickMs:0,tickCalls:0,stats:{queueCalls:0,pathChecks:0,pathFails:0,matched:0,swaps:0,swapGain:0,resolverMs:0,emptyDispatch:0,restoreFails:0,swapTry:0,enqueued:0,retryDelayed:0},outputs:{dropByKind:{},harvestBeds:0,harvestDrops:0,harvestAmount:0,sows:0},counters:{calls:{},queueLenSum:0,queueLenMax:0,queueLenSamples:0,lumberApproach:0,reserveAttempts:0,reserveSuccess:0,assignIdleOk:0,assignIdleFail:0,taskOffers:{},productionCandidatesLen:0,productionCandidatesSamples:0}};
 sandbox.__blmProbe=probe;
 const once=(src,a,b,label)=>{
  const i=src.indexOf(a);
  assert.ok(i>=0&&src.indexOf(a,i+a.length)<0,`bidirectional patch anchor missing/ambiguous: ${label}`);
  return src.slice(0,i)+b+src.slice(i+a.length);
 };
 let s=source;
 s=once(s,'function toggleReserve(){','globalThis.__blmToggle=toggleReserve;\nfunction toggleReserve(){','toggleReserve');
 // Time only stepVillagers for every arm so CPU comparisons share the same wrapper.
 s=once(s,`function stepVillagers(dt){
 if(_dispatchCacheDisabled)return stepVillagersImpl(dt);
 return withTickDispatchCache(()=>{resetYieldWalkerBuckets();resetSpatialBuckets();try{return stepVillagersImpl(dt);}finally{resetYieldWalkerBuckets();resetSpatialBuckets();}});
}`,`function stepVillagers(dt){
 const __st=performance.now();
 try{
  if(_dispatchCacheDisabled)return stepVillagersImpl(dt);
  return withTickDispatchCache(()=>{resetYieldWalkerBuckets();resetSpatialBuckets();try{return stepVillagersImpl(dt);}finally{resetYieldWalkerBuckets();resetSpatialBuckets();}});
 }finally{globalThis.__blmProbe.tickMs+=performance.now()-__st;globalThis.__blmProbe.tickCalls++;}
}`,'stepVillagers timing');
 s=once(s,'function dropGoods(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){',`function dropGoods(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){
 const __out=globalThis.__blmProbe.outputs;__out.dropByKind[kind]=(__out.dropByKind[kind]||0)+amount;if(b&&typeof isField==='function'&&isField(b)){__out.harvestDrops++;__out.harvestAmount+=amount;}`,'dropGoods probe');
 s=once(s,'function sowBed(b,bed){\n b.sown??=[];','function sowBed(b,bed){\n globalThis.__blmProbe.outputs.sows++;b.sown??=[];','sowBed probe');
 s=once(s,'     const b=v.job;\n     b.sown[v.bed]=null;','     const b=v.job;\n     globalThis.__blmProbe.outputs.harvestBeds++;b.sown[v.bed]=null;','harvest probe');
 s=once(s,' const task=chooseIdleTask(v,board);\n if(task){',' const task=chooseIdleTask(v,board);\n if(!task)globalThis.__blmProbe.stats.emptyDispatch++;\n if(task){','empty dispatch probe');
 if(arm==='B'||arm==='C'){
  s=once(s,`  if(taskOffers[key](v,board,tried))return key;`,
`  // P5/R5: the facts gate above may already have skipped an empty public board.
  // For production, batch the per-v queue check instead of calling assignProduction
  // immediately; an empty per-v queue is equivalent to the old offer returning false.
  if(key==='production'){
   if(productionQueue(v,tried,null).length){v.__pendingProd=true;v.__prodTried=tried;__blmBatch.push(v);globalThis.__blmProbe.stats.enqueued++;return 'production';}
   continue;
  }
  if(taskOffers[key](v,board,tried))return key;`,'chooseIdleTask production batching (R5-aware)');
  s=once(s,'   if(gameTime>=(v.retryAt||0))assignIdle(v,board);\n   if(v.state===\'idle\'){','   if(gameTime>=(v.retryAt||0))assignIdle(v,board);\n   if(v.state===\'idle\'&&!v.__pendingProd){','skip idle wander while pending');
  s=once(s,'function stepVillagersImpl(dt){\n const board={};','function stepVillagersImpl(dt){\n __blmBatch=[];\n const board={};','reset batch');
  s=once(s,' commitVillagerInstances();\n}',' __blmResolveBatch();\n commitVillagerInstances();\n}','resolve batch at end');
  s += '\n' + MATCH_SUPPORT.replace('__MODE__',arm) + '\n';
 }
 s += '\n' + P5_INSTR + '\n';
 s += '\nglobalThis.__blmProbe.toggle=toggleReserve;\nglobalThis.__blmProbe.assignHome=assignHome;\n';
 return s;
}

function summarizeOpen(sim,cfg){
 const rawBy={};let nominal=0;const seenFarm=new Set();
 for(const b of sim.buildings){
  if(b.removed||b.progress<1||b.active===false)continue;
  let lim=0;
  // handmillTarget() mutates handmillPlan.nextAt, so hall/mill capacity is read
  // from staffLimit only; all other jobLimit gates are pure with dispatch cache off.
  if(b.type==='hall'||b.type==='mill'){lim=b.staffLimit??sim.buildingDefs[b.type]?.jobs??0;}
  else{try{lim=sim.jobLimit(b,null)??0;if(!sim.productionJobOpen(b,null))lim=0;}catch{continue;}}
  if(!(lim>0))continue;
  if(b.type==='plot'||b.type==='farm'){
   const head=b.region?b.region[0]:b;if(seenFarm.has(head))continue;seenFarm.add(head);
   rawBy.farm=(rawBy.farm||0)+lim;nominal+=lim;
  }else{rawBy[b.type]=(rawBy[b.type]||0)+lim;nominal+=lim;}
 }
 let capacity=0,free=0;const capBy={};
 for(const [key,lim] of Object.entries(rawBy)){
  const cap=(key==='farm'&&cfg.farmCap!=null)?cfg.farmCap:Infinity;
  const slots=Math.min(lim,cap);capacity+=slots;capBy[key]=slots;
  let assigned=0;try{assigned=sim.roleWorkers(key).length;}catch{}
  free+=Math.max(0,slots-assigned);
 }
 return {nominal,capacity,free,rawBy,capBy};
}

let lastProbe=null;
const _patchSource=patchSource;
function bootFor(scenarioId,arm){
 const cfg=SCENARIOS[scenarioId];
 const base=cfg.kind==='map36'?{tutorial:false,search:'?new=1&seed=11&size=36'}:{tutorial:false,nativeRaw:raw};
 return bootGame(cfg.kind==='map36'?11:77,{...base,sourcePatch:(src,sb)=>{
   // patchSource is called synchronously; capture sandbox probe via globalThis after assignment.
   const out=_patchSource(arm,src,sb);
   lastProbe=sb.__blmProbe;
   return out;
 }});
}

const results=[];
if(mode!=='scale'){
for(const scenarioId of scenarioIds){
 for(const arm of arms){
  const cfg=SCENARIOS[scenarioId];
  const t0=performance.now();
  const cpu0=process.cpuUsage();
  const boot=bootFor(scenarioId,arm);
  const {api,sim}=boot;
  const probe=lastProbe;assert.ok(probe,'probe missing');
  const setup=setupScenario(api,sim,{__blmProbe:probe,__blmToggle:probe.toggle},cfg);
  const startObs=api.observe();
  const startTime=Number(startObs?.time)||0;
  const actorIds=new WeakMap();let actorSeq=0;const actorId=v=>{if(!actorIds.has(v))actorIds.set(v,++actorSeq);return actorIds.get(v)};
  const lastPos=new Map(),lastJob=new Map();
  const acc={moveByState:{},moveByStateExact:{},jobStartDistByRole:{},jobStartsByRole:{},idleReady:0,openCapacity:0,openFree:0,openNominal:0,maxOpen:0,waitingOpen:0,seasonSlots:{},seasonSamples:{},jobStartsTotal:0};
  const timeline=[];
  const samples=[];let time=startTime;
  while(time<startTime+horizon-1e-6){
   const dt=Math.min(1,startTime+horizon-time);
   const a0=performance.now();
   const r=api.advance(dt);assert.ok(r.ok,`advance failed ${scenarioId}/${arm}: ${JSON.stringify(r)}`);
   const wall=performance.now()-a0;samples.push(wall);
   time=Number(r.result?.time);assert.ok(Number.isFinite(time),'advance returned no time');
   const dc=sim.p2?.dispatchCache;
   const wasDisabled=dc?.isDisabled?.()||false;if(dc)dc.setDisabled(true);
   let open;try{open=summarizeOpen(sim,cfg);}finally{if(dc)dc.setDisabled(wasDisabled);}
   add(acc,'openCapacity',open.capacity);add(acc,'openFree',open.free);add(acc,'openNominal',open.nominal);acc.maxOpen=Math.max(acc.maxOpen||0,open.capacity);
   const season=Number(sim.seasonIndex??0);
   acc.seasonSlots[season]=(acc.seasonSlots[season]||0)+open.capacity;acc.seasonSamples[season]=(acc.seasonSamples[season]||0)+1;
   let idleReady=0;
   for(const v of sim.villagers){
    const id=actorId(v);const prev=lastPos.get(id);
    const dist=prev?Math.hypot(v.x-prev.x,v.z-prev.z):0;
    lastPos.set(id,{x:v.x,z:v.z});
    if(dist>0){
     const grp=stateGroup(v.state);add(box(acc,'moveByState'),grp,dist);add(box(acc,'moveByStateExact'),v.state,dist);
     acc.totalMove=(acc.totalMove||0)+dist;
     if(stateLoaded(v.state))acc.loadedMove=(acc.loadedMove||0)+dist;else acc.unloadedMove=(acc.unloadedMove||0)+dist;
    }
    if(v.readyAt<=time&&v.state==='idle')idleReady++;
    const jid=v.job&&v.job.id!=null?v.job.id:null;const oldJid=lastJob.get(id);
    if(jid!=null&&jid!==oldJid&&v.state==='toWork'){
     const b=v.job,off=b.type==='plot'?.5:0;
     const d=Math.hypot((b.x-off)-v.x,(b.z-off)-v.z);const role=jobRole(b);
     add(box(acc,'jobStartDistByRole'),role,d);bump(box(acc,'jobStartsByRole'),role);acc.jobStartsTotal++;
    }
    if(jid!=null)lastJob.set(id,jid);else if(oldJid!=null)lastJob.delete(id);
   }
   add(acc,'idleReady',idleReady);
   if(idleReady>0&&open.free>0)acc.waitingOpen+=Math.min(idleReady,open.free);
   const dk=probe.outputs.dropByKind;
   timeline.push({t:r2(time),food:r2(dk.food||0),wood:r2(dk.wood||0),firewood:r2(dk.firewood||0),ore:r2(dk.ore||0),starts:acc.jobStartsTotal,idle:idleReady,openFree:open.free});
  }
  const endObs=api.observe();
  const cpu=process.cpuUsage(cpu0);
  let saveDigest=null,digestNote=null;
  try{saveDigest=hashSave(sim);}catch(e){digestNote=String(e?.message||e);}
  // Lightweight contract integrity audit (observation only): duplicated worker
  // membership, v.job/b.workers drift, farmPost/region mismatch, stuck working,
  // pending retry cooldown and lumberApproach call count. B never swaps lumber.
  const integrity={duplicateWorkerMembership:0,workerJobDrift:0,farmPostRegionMismatch:0,workingWithoutJob:0,retryPendingAtEnd:0};
  {
   const seenWorkers=new Set();
   for(const b of sim.buildings){
    for(const w of (b.workers||[])){
     if(seenWorkers.has(w))integrity.duplicateWorkerMembership++;
     seenWorkers.add(w);
     if(w.job!==b)integrity.workerJobDrift++;
    }
   }
   for(const v of sim.villagers){
    if(v.state==='working'&&!v.job)integrity.workingWithoutJob++;
    if(v.farmPost&&v.job&&v.job.region&&v.farmPost.region&&v.job.region!==v.farmPost.region)integrity.farmPostRegionMismatch++;
    if((v.retryAt||0)>time)integrity.retryPendingAtEnd++;
   }
  }
  const outputs=probe.outputs;
  const wallTotal=samples.reduce((a,b)=>a+b,0);
  const wallSorted=samples.slice().sort((a,b)=>a-b);
  const pct=p=>wallSorted[Math.min(wallSorted.length-1,Math.floor((wallSorted.length-1)*p))]||0;
  const allStarts=Object.values(acc.jobStartsByRole).reduce((a,b)=>a+b,0);
  const allDist=Object.values(acc.jobStartDistByRole).reduce((a,b)=>a+b,0);
  const byRoleJobStart={};
  for(const [role,d] of Object.entries(acc.jobStartDistByRole))byRoleJobStart[role]={starts:acc.jobStartsByRole[role]||0,meanDistance:r2(d/Math.max(1,acc.jobStartsByRole[role]||1))};
  const result={
   scenario:scenarioId,arm,label:cfg.label,pop:sim.villagers.length,horizonSeconds:horizon,fixtureHash,setup,
   wallMs:r2(performance.now()-t0),
   cpuMs:{user:r2(cpu.user/1000),system:r2(cpu.system/1000)},
   saveDigest,digestNote,
   integrity,
   timeline,
   advanceWallMs:{total:r2(wallTotal),mean:r2(wallTotal/samples.length),p95:r2(pct(.95)),max:r2(wallSorted[wallSorted.length-1]||0)},
   stepVillagersMs:{total:r2(probe.tickMs),calls:probe.tickCalls,meanPerTick:r3(probe.tickMs/Math.max(1,probe.tickCalls))},
   dispatchStats:{...probe.stats,resolverMs:r2(probe.stats.resolverMs),swapGain:r3(probe.stats.swapGain),counters:probe.counters},
   productionOpen:{meanCapacity:r2((acc.openCapacity||0)/samples.length),maxCapacity:acc.maxOpen||0,meanFree:r2((acc.openFree||0)/samples.length),meanNominal:r2((acc.openNominal||0)/samples.length),seasonMeanCapacity:Object.fromEntries(Object.entries(acc.seasonSlots).map(([s,v])=>[s,r2(v/Math.max(1,acc.seasonSamples[s]||1))]))},
   labour:{idleReadyMean:r2((acc.idleReady||0)/samples.length),waitingOpenSum:r2(acc.waitingOpen||0),emptyDispatch:probe.stats.emptyDispatch},
   movement:{total:r2(acc.totalMove||0),loaded:r2(acc.loadedMove||0),unloaded:r2(acc.unloadedMove||0),byGroup:Object.fromEntries(Object.entries(acc.moveByState||{}).map(([k,v])=>[k,r2(v)])),byState:Object.fromEntries(Object.entries(acc.moveByStateExact||{}).map(([k,v])=>[k,r2(v)]))},
   jobStart:{starts:allStarts,meanDistanceOverall:allStarts?r2(allDist/allStarts):null,byRole:byRoleJobStart},
   agriculture:{sows:outputs.sows,harvestBeds:outputs.harvestBeds,harvestDrops:outputs.harvestDrops,harvestAmount:r2(outputs.harvestAmount),bedCompletionRate:outputs.sows?r3(outputs.harvestBeds/outputs.sows):null},
   outputs:{dropByKind:Object.fromEntries(Object.entries(outputs.dropByKind).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,r2(v)]))},
   endResources:{food:r2(endObs.resources?.food??0),wood:r2(endObs.resources?.wood??0),firewood:r2(endObs.resources?.firewood??0),tools:r2(endObs.resources?.tools??0),ore:r2(endObs.resources?.ore??0),stone:r2(endObs.resources?.stone??0)},
   end:{pop:endObs.population??sim.villagers.length,time:endObs.time??null},
  };
  results.push(result);
  const capMean=result.productionOpen.meanCapacity;
  console.error(`${scenarioId} ${arm}: pop=${result.pop} openMean=${capMean} move=${result.movement.total} harvest=${result.agriculture.harvestBeds}/${outputs.sows} wall=${result.wallMs}ms stepMs=${result.stepVillagersMs.total} resolver=${result.dispatchStats.resolverMs}ms swaps=${result.dispatchStats.swaps}`);
 }
}
if(verifyRepeat){
 const first=results.find(x=>x.arm===verifyRepeat&&x.scenario===scenarioIds[0]);
 // repeat first scenario/arm from scratch and compare deterministic fields
 const scenarioId=scenarioIds[0],cfg=SCENARIOS[scenarioId],arm=verifyRepeat;
 const boot=bootFor(scenarioId,arm);const {api,sim}=boot;const probe=lastProbe;
 setupScenario(api,sim,{__blmProbe:probe,__blmToggle:probe.toggle},cfg);
 const startTime=Number(api.observe().time)||0;let time=startTime;
 const actorIds=new WeakMap();let actorSeq=0;const actorId=v=>{if(!actorIds.has(v))actorIds.set(v,++actorSeq);return actorIds.get(v)};
 const lp=new Map();let move=0;
 while(time<startTime+horizon-1e-6){const dt=Math.min(1,startTime+horizon-time);const r=api.advance(dt);assert.ok(r.ok);time=Number(r.result.time);
  for(const v of sim.villagers){const id=actorId(v),p=lp.get(id);if(p)move+=Math.hypot(v.x-p.x,v.z-p.z);lp.set(id,{x:v.x,z:v.z});}
 }
 const endObs=api.observe();
 const det={move:r2(move),sows:probe.outputs.sows,harvestBeds:probe.outputs.harvestBeds,harvestAmount:r2(probe.outputs.harvestAmount),food:r2(endObs.resources.food),wood:r2(endObs.resources.wood),tools:r2(endObs.resources.tools),time:endObs.time};
 const orig={move:first.movement.total,sows:first.agriculture.sows,harvestBeds:first.agriculture.harvestBeds,harvestAmount:first.agriculture.harvestAmount,food:first.endResources.food,wood:first.endResources.wood,tools:first.endResources.tools,time:first.end.time};
 assert.deepEqual(det,orig,`repeat ${verifyRepeat} mismatch: ${JSON.stringify({det,orig})}`);
 console.error(`repeat ${verifyRepeat}/${scenarioId}: identical`);
 results.push({scenario:scenarioId,arm:verifyRepeat,repeatOf:verifyRepeat,identical:true});
 }
}

// ---------------------------------------------------------------------------
// Scale mode: 500/1000 fixed-pop synthetic 64x64 towns. Complexity only.
// ---------------------------------------------------------------------------
const SCALE_JOB_TYPES=new Set(['gather','lumber','woodcutter','mine','blacksmith','mill','bakery']);
function countIdleReady(sim){let n=0;for(const v of sim.villagers)if(v.state==='idle'&&v.readyAt<=sim.gameTime)n++;return n;}
function countRetryPending(sim){let n=0;for(const v of sim.villagers)if((v.retryAt||0)>sim.gameTime)n++;return n;}
function nominalSlots(sim){let slots=0,workers=0;for(const b of sim.buildings){if(!SCALE_JOB_TYPES.has(b.type)||b.progress<1)continue;slots+=Math.max(0,b.staffLimit??0);workers+=b.workers?.length||0;}return {slots,workers};}
function auditContracts(sim){
 const out={duplicateWorkerMembership:0,workerJobDrift:0,farmPostRegionMismatch:0,workingWithoutJob:0,retryPendingAtEnd:0};
 const seen=new Set();
 for(const b of sim.buildings)for(const w of (b.workers||[])){if(seen.has(w))out.duplicateWorkerMembership++;seen.add(w);if(w.job!==b)out.workerJobDrift++;}
 for(const v of sim.villagers){
  if(v.state==='working'&&!v.job)out.workingWithoutJob++;
  if(v.farmPost&&v.job?.region&&v.farmPost.region&&v.job.region!==v.farmPost.region)out.farmPostRegionMismatch++;
  if((v.retryAt||0)>sim.gameTime)out.retryPendingAtEnd++;
 }
 return out;
}
// Deterministic 2x2 stride layout (same geometry as r6-fixture-lib's
// buildPressureTown), but production/storage buildings are placed BEFORE
// houses: at 1000 pop the standard house-first order consumes the whole 64²
// stride-3 grid (~400 footprints) and leaves zero job buildings, which makes
// the scale run a vacuous all-idle no-query fixture. Housing is not the measured
// subsystem (immigration is fixed and home assignment is best-effort), so houses
// are best-effort last. No economic rule, recipe or role cap is changed; only
// fixture layout order and an explicit staffLimit.
function buildScaleTown(sim,n,staffCap){
 const counts={
  house:Math.ceil(n/3),
  gather:Math.max(2,Math.ceil(n/15)),
  lumber:Math.max(1,Math.ceil(n/20)),
  woodcutter:Math.max(1,Math.ceil(n/30)),
  mine:Math.max(1,Math.ceil(n/40)),
  blacksmith:Math.max(1,Math.ceil(n/45)),
  mill:1,bakery:1,
  granary:Math.max(2,Math.ceil(n/100)),
  barn:Math.max(1,Math.ceil(n/150)),
 };
 const jobTypes=SCALE_JOB_TYPES;
 const used=new Set();
 const findSpot=()=>{
  const gw=sim.GRID_W,gh=sim.GRID_H;
  for(let gz=2;gz<gh-3;gz+=3)for(let gx=2;gx<gw-3;gx+=3){
   let ok=true;
   for(let dz=0;dz<2&&ok;dz++)for(let dx=0;dx<2;dx++){
    const x=gx+dx,z=gz+dz,t=sim.grid[z*gw+x];
    if(!t||t.type==='water'||t.type==='rock'||t.build||used.has(x+','+z)){ok=false;break;}
   }
   if(!ok)continue;
   for(let dz=0;dz<2;dz++)for(let dx=0;dx<2;dx++)used.add((gx+dx)+','+(gz+dz));
   return [gx+1-sim.HALF_W,gz+1-sim.HALF_Z];
  }
  return null;
 };
 const order=['gather','lumber','woodcutter','mine','blacksmith','mill','bakery','granary','barn','house'];
 const placed={};
 for(const type of order){
  placed[type]=0;
  for(let i=0;i<counts[type];i++){
   const s=findSpot();if(!s)break;
   sim.seedBuild(type,s[0],s[1]);placed[type]++;
   if(jobTypes.has(type)){const b=sim.buildings.at(-1);b.staffLimit=staffCap;}
  }
 }
 while(sim.villagers.length<n)sim.spawnVillager();
 Object.assign(sim.resources,{food:1e6,rawGrain:1e6,flour:1e6,wood:1e6,stone:1e6,tools:1e6,firewood:1e6});
 return {counts,placed,staffCap};
}
function runScaleOne(pop,arm){
 const bootMs0=performance.now();
 const boot=bootGame(77,{tutorial:false,search:`?new=1&seed=77&size=${scaleSize}&tutorial=0`,sourcePatch:(src,sb)=>{
  const sized=patchWorldSize(src,scaleSize);
  const out=patchSource(arm,sized,sb);
  lastProbe=sb.__blmProbe;
  return out;
 }});
 const bootMs=performance.now()-bootMs0;
 const {sim}=boot;const probe=lastProbe;assert.ok(probe,'scale probe missing');
 const setup0=performance.now();
 const town=buildScaleTown(sim,pop,staffCap);
 const capped=Object.entries(town.placed).filter(([t])=>SCALE_JOB_TYPES.has(t)).reduce((a,[,v])=>a+v,0);
 const completed=completeAllBuildings(sim);
 for(const v of sim.villagers){v.readyAt=0;try{probe.assignHome?.(v);}catch{}}
 sim.scenario.policies.immigration.mode='fixed';
 const setupMs=performance.now()-setup0;
 const cpuF0=process.cpuUsage();const tF0=performance.now();
 sim.stepWorld(R6_DT);
 const firstTickMs=performance.now()-tF0;const cpuF=process.cpuUsage(cpuF0);
 const first={wallMs:r2(firstTickMs),cpuUserMs:r2(cpuF.user/1000),cpuSystemMs:r2(cpuF.system/1000),
  idleReady:countIdleReady(sim),nominalSlots:nominalSlots(sim),
  stepVillagersMs:r2(probe.tickMs),resolverMs:r2(probe.stats.resolverMs),
  enqueued:probe.stats.enqueued,matched:probe.stats.matched,pathChecks:probe.stats.pathChecks,pathFails:probe.stats.pathFails,
  counters:JSON.parse(JSON.stringify(probe.counters))};
 probe.resetCounters();
 const ticks=Math.max(1,Math.round(scaleSeconds/R6_DT));
 const idleSamples=[];let retrySum=0;
 const cpuS0=process.cpuUsage();const tS0=performance.now();
 for(let i=0;i<ticks;i++){sim.stepWorld(R6_DT);idleSamples.push(countIdleReady(sim));retrySum+=countRetryPending(sim);}
 const steadyWall=performance.now()-tS0;const cpuS=process.cpuUsage(cpuS0);
 const endStates={};for(const v of sim.villagers)endStates[v.state]=(endStates[v.state]||0)+1;
 let digest=null,digestNote=null;
 try{digest=hashSave(sim);}catch(e){digestNote=String(e?.message||e);}
 const result={kind:'perf-p5-scale',pop,arm,size:scaleSize,dt:R6_DT,seconds:scaleSeconds,staffCap,
  bootMs:r2(bootMs),setupMs:r2(setupMs),completedBuildings:completed,
  town:{counts:town.counts,placed:town.placed,staffCap:town.staffCap,cappedBuildings:capped},
  firstTick:first,
  steady:{ticks,wallMs:r2(steadyWall),perTickMs:r3(steadyWall/ticks),cpuUserMs:r2(cpuS.user/1000),cpuSystemMs:r2(cpuS.system/1000),
   idleReadyMean:r2(idleSamples.reduce((a,b)=>a+b,0)/ticks),idleReadyMax:Math.max(...idleSamples),retryPendingMean:r2(retrySum/ticks),
   nominalSlots:nominalSlots(sim),stepVillagersMs:r2(probe.tickMs),stepCalls:probe.tickCalls,
   resolverMs:r2(probe.stats.resolverMs),enqueued:probe.stats.enqueued,matched:probe.stats.matched,
   pathChecks:probe.stats.pathChecks,pathFails:probe.stats.pathFails,retryDelayed:probe.stats.retryDelayed,emptyDispatch:probe.stats.emptyDispatch,
   counters:probe.counters},
  digest,digestNote,integrity:auditContracts(sim),
  final:{time:r2(sim.gameTime),pop:sim.villagers.length,states:endStates}};
 console.error(`scale ${pop}/${arm}: first=${firstTickMs.toFixed(0)}ms steady=${(steadyWall/1000).toFixed(1)}s idle=${result.steady.idleReadyMean} resolver=${result.steady.resolverMs}ms pq=${result.steady.counters.calls.productionQueue||0} taskOffers=${JSON.stringify(result.steady.counters.taskOffers)}`);
 return result;
}

const scaleResults=[];
if(mode!=='economic'){
 for(const pop of scalePops){
  for(const arm of ['A','B']){
   scaleResults.push(runScaleOne(pop,arm));
  }
 }
}

// ---------------------------------------------------------------------------
// Output: per-run raw JSON + summary.
// ---------------------------------------------------------------------------
function pct(x,y){return y?r2((x-y)/y*100):null;}
function economicComparison(econResults){
 const rows=[];
 for(const id of scenarioIds){
  const a=econResults.find(r=>r.scenario===id&&r.arm==='A'&&!r.repeatOf);
  const b=econResults.find(r=>r.scenario===id&&r.arm==='B'&&!r.repeatOf);
  if(!a||!b)continue;
  const g=o=>o.movement?.byGroup||{};
  rows.push({scenario:id,
   moveTotal:{A:a.movement.total,B:b.movement.total,pct:pct(b.movement.total,a.movement.total)},
   commute:{A:g(a).commute||0,B:g(b).commute||0,pct:pct(g(b).commute||0,g(a).commute||0)},
   jobMeanDist:{A:a.jobStart.meanDistanceOverall,B:b.jobStart.meanDistanceOverall,pct:pct(b.jobStart.meanDistanceOverall,a.jobStart.meanDistanceOverall)},
   foodOut:{A:a.outputs.dropByKind.food||0,B:b.outputs.dropByKind.food||0,pct:pct(b.outputs.dropByKind.food||0,a.outputs.dropByKind.food||0)},
   woodOut:{A:a.outputs.dropByKind.wood||0,B:b.outputs.dropByKind.wood||0,pct:pct(b.outputs.dropByKind.wood||0,a.outputs.dropByKind.wood||0)},
   firewoodOut:{A:a.outputs.dropByKind.firewood||0,B:b.outputs.dropByKind.firewood||0,pct:pct(b.outputs.dropByKind.firewood||0,a.outputs.dropByKind.firewood||0)},
   oreOut:{A:a.outputs.dropByKind.ore||0,B:b.outputs.dropByKind.ore||0,pct:pct(b.outputs.dropByKind.ore||0,a.outputs.dropByKind.ore||0)},
   endFood:{A:a.endResources.food,B:b.endResources.food,pct:pct(b.endResources.food,a.endResources.food)},
   endFirewood:{A:a.endResources.firewood,B:b.endResources.firewood,pct:pct(b.endResources.firewood,a.endResources.firewood)},
   stepMs:{A:a.stepVillagersMs.total,B:b.stepVillagersMs.total,pct:pct(b.stepVillagersMs.total,a.stepVillagersMs.total)},
   resolverMs:{A:a.dispatchStats.resolverMs,B:b.dispatchStats.resolverMs},
   queueCalls:{A:a.dispatchStats.counters.calls.productionQueue||0,B:b.dispatchStats.counters.calls.productionQueue||0},
   taskOffersProduction:{A:a.dispatchStats.counters.taskOffers.production||0,B:b.dispatchStats.counters.taskOffers.production||0},
   reachableApproach:{A:a.dispatchStats.counters.calls.reachableApproach||0,B:b.dispatchStats.counters.calls.reachableApproach||0},
   digestA:a.saveDigest,digestB:b.saveDigest,
   integrityA:a.integrity,integrityB:b.integrity});
 }
 return rows;
}
function scaleComparison(scaleRows){
 const rows=[];
 const keys=[
  ['firstWallMs',r=>r.firstTick.wallMs],['steadyWallMs',r=>r.steady.wallMs],['perTickMs',r=>r.steady.perTickMs],
  ['stepMs',r=>r.steady.stepVillagersMs],['resolverMs',r=>r.steady.resolverMs],
  ['idleMean',r=>r.steady.idleReadyMean],['queueCalls',r=>r.steady.counters.calls.productionQueue||0],
  ['assignIdle',r=>r.steady.counters.calls.assignIdle||0],
  ['taskOffersAll',r=>Object.values(r.steady.counters.taskOffers).reduce((x,y)=>x+y,0)],
  ['taskOffersProduction',r=>r.steady.counters.taskOffers.production||0],
  ['reachableApproach',r=>r.steady.counters.calls.reachableApproach||0],
  ['findPath',r=>r.steady.counters.calls.findPath||0],['lumberApproach',r=>r.steady.counters.calls.lumberApproach||0],
  ['queueLenMax',r=>r.steady.counters.queueLenMax],['enqueued',r=>r.steady.enqueued],['matched',r=>r.steady.matched],
  ['pathChecks',r=>r.steady.pathChecks],['pathFails',r=>r.steady.pathFails],['retryDelayed',r=>r.steady.retryDelayed]];
 for(const pop of scalePops){
  const a=scaleRows.find(r=>r.pop===pop&&r.arm==='A');
  const b=scaleRows.find(r=>r.pop===pop&&r.arm==='B');
  if(!a||!b)continue;
  const row={pop};
  for(const [k,fn] of keys)row[k]={A:fn(a),B:fn(b)};
  row.digestA=a.digest;row.digestB=b.digest;row.integrityA=a.integrity;row.integrityB=b.integrity;
  rows.push(row);
 }
 return rows;
}

const meta={kind:'perf-p5-reverse-selection',date:'2027-01-02',baseCommit:'4e9e7e8',fixture:'warehouse-fixture-seed77-12y.json',fixtureHash,
 horizonSeconds:horizon,mode,arms:mode==='scale'?['A','B']:arms,
 scale:{pops:scalePops,seconds:scaleSeconds,size:scaleSize,staffCap},
 note:'B changes selection order/timing (behavior change), not a strict equivalence optimization. Scale fixtures measure computation only and make no economic claim.'};

if(outDir){
 fs.mkdirSync(outDir,{recursive:true});
 for(const r of results.filter(x=>!x.repeatOf)){
  fs.writeFileSync(path.join(outDir,`${r.scenario}-${r.arm}.json`),JSON.stringify(r,null,2)+'\n');
 }
 for(const r of results.filter(x=>x.repeatOf)){
  fs.writeFileSync(path.join(outDir,`repeat-${r.scenario}-${r.arm}.json`),JSON.stringify(r,null,2)+'\n');
 }
 for(const r of scaleResults){
  fs.writeFileSync(path.join(outDir,`scale-${r.pop}-${r.arm}.json`),JSON.stringify(r,null,2)+'\n');
 }
 // Rebuild the summary from every per-run file so separate economic/scale
 // invocations in the same outDir do not overwrite each other's sections.
 const econRows=[],scaleRows=[];
 for(const name of fs.readdirSync(outDir)){
  if(!name.endsWith('.json')||name==='summary.json')continue;
  const obj=JSON.parse(fs.readFileSync(path.join(outDir,name),'utf8'));
  if(obj.kind==='perf-p5-scale')scaleRows.push(obj);
  else if(obj.scenario&&obj.arm&&!obj.repeatOf)econRows.push(obj);
 }
 const summary={...meta,
  economic:econRows.sort((a,b)=>a.scenario.localeCompare(b.scenario)||a.arm.localeCompare(b.arm)),
  economicRepeat:results.filter(r=>r.repeatOf),
  economicComparison:economicComparison(econRows),
  scale:scaleRows.sort((a,b)=>a.pop-b.pop||a.arm.localeCompare(b.arm)),
  scaleComparison:scaleComparison(scaleRows)};
 fs.writeFileSync(path.join(outDir,'summary.json'),JSON.stringify(summary,null,2)+'\n');
 console.error('wrote per-run JSON to',outDir);
}
if(outPath){
 const summary={...meta,economic:results.filter(r=>!r.repeatOf),economicRepeat:results.filter(r=>r.repeatOf),
  economicComparison:economicComparison(results.filter(r=>!r.repeatOf)),
  scale:scaleResults,scaleComparison:scaleComparison(scaleResults)};
 fs.mkdirSync(path.dirname(path.resolve(outPath)),{recursive:true});
 fs.writeFileSync(outPath,JSON.stringify(summary,null,2)+'\n');
 console.error('wrote',outPath);
}
if(!outDir&&!outPath){
 const summary={...meta,economic:results.filter(r=>!r.repeatOf),economicRepeat:results.filter(r=>r.repeatOf),
  economicComparison:economicComparison(results.filter(r=>!r.repeatOf)),
  scale:scaleResults,scaleComparison:scaleComparison(scaleResults)};
 console.log(JSON.stringify(summary,null,2));
}
