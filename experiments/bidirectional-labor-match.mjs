// Bidirectional labour matching experiment (A/B/C) on native fixtures.
//
// A baseline: existing resident-driven productionQueue/assignProduction.
// B task-first: when idle villagers reach the production stage, collect them and let
//   open production tasks pick the eligible idle resident with the lowest estimated
//   distance (priority rank first, then distance). Non-production tasks, recruitment,
//   post, farmPost, role caps, inputs, beds and work rules stay on the existing paths.
// C local joint matching: B greedy, then local pairwise swaps between already
//   assigned residents of the same role when both are eligible for the other's job
//   and total path cost drops. Lumber swaps are excluded because lumberApproach()
//   mutates tree claims/cut tokens; C is deliberately a small local add-on to B.
// All scenarios freeze population after setup (immigration mode fixed) so matching,
// not new arrivals, drives differences. Production jobs only; haul/construction/
// supply/refill/mill tasks remain on the resident-driven path in this first round.
//
// Only sourcePatch is used in memory; src/, build output and fixture are untouched.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {bootGame} from './game-api.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const snapshotPath=param('snapshot')||new URL('./fixtures/warehouse-fixture-seed77-12y.json',import.meta.url).pathname;
const horizon=param('seconds')!=null?Number(param('seconds')):Number(param('years')||1)*360;
const scenarioIds=(param('scenarios')||'E1,E2,E3,E4,E5').split(',').filter(Boolean);
const arms=(param('arms')||'A,B,C').split(',').filter(Boolean);
const verifyRepeat=param('verify-repeat');
const outPath=param('out')||'/tmp/bidirectional-labor-match.json';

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
function __blmApproach(v,row){return row.job.type==='lumber'?lumberApproach(row.job,v):buildingApproach(row.job,v,'worker');}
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
  for(const v of remaining){if((initialRows.get(v)?.length)&&!(v.retryAt>gameTime))v.retryAt=gameTime+2;__blmFinishPending(v,board);if(v.state==='idle'&&readyWorker(v))st.emptyDispatch++;}
 }
 if(__blmMode==='C')__blmLocalSwaps(matched,initialRows);
 st.resolverMs+=performance.now()-t0;
}
`;

function patchSource(arm,source,sandbox){
 const probe={tickMs:0,tickCalls:0,stats:{queueCalls:0,pathChecks:0,pathFails:0,matched:0,swaps:0,swapGain:0,resolverMs:0,emptyDispatch:0,restoreFails:0,swapTry:0,},outputs:{dropByKind:{},harvestBeds:0,harvestDrops:0,harvestAmount:0,sows:0}};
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
  s=once(s,` const queue=resources.autoFarm&&v.farmPost?farmerTasks:workerTasks;
 for(const key of queue){
  if(v.post&&key==='production')continue;
  if(taskOffers[key](v,board,tried))return key;
 }
 return '';
}`,` const queue=resources.autoFarm&&v.farmPost?farmerTasks:workerTasks;
 for(const key of queue){
  if(v.post&&key==='production')continue;
  if(key==='production'){
   if(productionQueue(v,tried,null).length){v.__pendingProd=true;v.__prodTried=tried;__blmBatch.push(v);return 'production';}
   continue;
  }
  if(taskOffers[key](v,board,tried))return key;
 }
 return '';
}`,'chooseIdleTask batching');
  s=once(s,'   if(gameTime>=(v.retryAt||0))assignIdle(v,board);\n   if(v.state===\'idle\'){','   if(gameTime>=(v.retryAt||0))assignIdle(v,board);\n   if(v.state===\'idle\'&&!v.__pendingProd){','skip idle wander while pending');
  s=once(s,'function stepVillagersImpl(dt){\n const board={};','function stepVillagersImpl(dt){\n __blmBatch=[];\n const board={};','reset batch');
  s=once(s,' commitVillagerInstances();\n}',' __blmResolveBatch();\n commitVillagerInstances();\n}','resolve batch at end');
  s += '\n' + MATCH_SUPPORT.replace('__MODE__',arm) + '\n';
 }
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
for(const scenarioId of scenarioIds){
 for(const arm of arms){
  const cfg=SCENARIOS[scenarioId];
  const t0=performance.now();
  const boot=bootFor(scenarioId,arm);
  const {api,sim}=boot;
  const probe=lastProbe;assert.ok(probe,'probe missing');
  const setup=setupScenario(api,sim,{__blmProbe:probe,__blmToggle:probe.toggle},cfg);
  const startObs=api.observe();
  const startTime=Number(startObs?.time)||0;
  const actorIds=new WeakMap();let actorSeq=0;const actorId=v=>{if(!actorIds.has(v))actorIds.set(v,++actorSeq);return actorIds.get(v)};
  const lastPos=new Map(),lastJob=new Map();
  const acc={moveByState:{},moveByStateExact:{},jobStartDistByRole:{},jobStartsByRole:{},idleReady:0,openCapacity:0,openFree:0,openNominal:0,maxOpen:0,waitingOpen:0,seasonSlots:{},seasonSamples:{}};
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
     add(box(acc,'jobStartDistByRole'),role,d);bump(box(acc,'jobStartsByRole'),role);
    }
    if(jid!=null)lastJob.set(id,jid);else if(oldJid!=null)lastJob.delete(id);
   }
   add(acc,'idleReady',idleReady);
   if(idleReady>0&&open.free>0)acc.waitingOpen+=Math.min(idleReady,open.free);
  }
  const endObs=api.observe();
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
   advanceWallMs:{total:r2(wallTotal),mean:r2(wallTotal/samples.length),p95:r2(pct(.95)),max:r2(wallSorted[wallSorted.length-1]||0)},
   stepVillagersMs:{total:r2(probe.tickMs),calls:probe.tickCalls,meanPerTick:r3(probe.tickMs/Math.max(1,probe.tickCalls))},
   dispatchStats:{...probe.stats,resolverMs:r2(probe.stats.resolverMs),swapGain:r3(probe.stats.swapGain)},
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
fs.mkdirSync(path.dirname(outPath),{recursive:true});
fs.writeFileSync(outPath,JSON.stringify({kind:'bidirectional-labor-matching',fixture:'warehouse-fixture-seed77-12y.json',fixtureHash,horizonSeconds:horizon,scenarios:Object.fromEntries(scenarioIds.map(id=>[id,SCENARIOS[id]])),arms,results},null,2)+'\n');
console.error('wrote',outPath);
