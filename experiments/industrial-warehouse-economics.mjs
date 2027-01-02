// 32 人合法中期存档：工业堆场正式化 V1 的合法 GameAPI 经济对照。
// 对照臂：T0（原布局）、T2a（原布局+矿石专用堆场）、T3（迁建基准）、
// T4a（迁建+同址矿石专用堆场）、T4b（迁建+同址混合物资堆场）。
// 所有建设、拆除、迁建、物资接收开关均通过公开 GameAPI 执行；无任何内存原型/资源注入。
// 起点：同一 seed77 12 年合法快照，先合法停用矿场/铁匠铺推进 900 秒得到低工具库存分支。
// T0：原单套矿冶链（mine (3,7) → 中央堆场 → blacksmith (0,-3)）。
// T1：在矿场→堆场的可行走土路上，对 roadLand 连续段合法 planRoad 铺木路（plot 区不能铺路）。
// T3：合法拆除旧矿场，并在 blacksmith 附近的合法矿点重建矿场（计入拆除回收与新打造成本/工期）。
// 只做合法 GameAPI 动作与只读统计；不注入资源、不改规则、不使用 warehouse 内存原型。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const fixturePath=param('snapshot')||path.resolve(import.meta.dirname,'fixtures/warehouse-fixture-seed77-12y.json');
const warmSeconds=Number(param('warm')||900);
const seconds=Number(param('seconds')||720);
const arms=(param('arms')||'T0,T2a,T3,T4a,T4b').split(',').filter(Boolean);
const outPath=param('out')||path.resolve(import.meta.dirname,'fixtures/tool-investment-32/results-industrial-warehouse-720s.json.gz');
const raw=fs.readFileSync(fixturePath,'utf8');
const fixture=JSON.parse(raw);
assert.equal(fixture.world.seed,77);assert.equal(fixture.world.materialVersion,2);
const round=(v,d=3)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const clone=o=>JSON.parse(JSON.stringify(o));
function sectorOf(role){
 if(String(role).startsWith('transport:')||String(role).startsWith('input:'))return '物流搬运';
 if(String(role).startsWith('construction'))return '建设';
 if(role==='no-task')return '空闲';
 if(role==='farm'||role==='plot')return '农业';
 if(['gather','hunter','fisher','forage'].includes(role))return '采集';
 if(role==='lumber'||role==='woodcutter')return '林业';
 if(role==='mine'||role==='blacksmith')return '矿冶工具';
 if(['mill','bakery','tailor'].includes(role))return '加工';
 if(role==='hall')return '建设与服务';
 return '其他';
}
const OUT_KEYS=['food','grain','flour','bread','wood','firewood','stone','ore','tools','leather','clothes'];
// 统一从 GameAPI.observe 的聚合库存口径读取：木材/石材/矿石含工业堆场物理库存。
const physical=api=>{const r=api.observe().resources;return Object.fromEntries(['food','wood','stone','ore','tools','grain','flour','bread','firewood','leather','clothes'].map(k=>[k,round(r[k]??0)]));};

// 1) 合法低工具库存分叉：停用矿场/铁匠铺并推进 warmSeconds（不修改资源）。
let branchRaw=raw,warm=null;
if(warmSeconds>0){
 const {sim,api}=bootGame(77,{nativeRaw:raw,tutorial:false});
 const warmActions=[];
 const before={time:round(sim.gameTime),tools:round(sim.resources.tools||0,2),wear:round(sim.resources.toolWear||0,2),food:round(sim.resources.food||0,2),wood:round(sim.resources.wood||0,2),stone:round(sim.resources.stone||0,2),pop:sim.villagers.length};
 for(const b of sim.buildings.filter(b=>['mine','blacksmith'].includes(b.type)&&!b.removed)){
  if(b.active!==false){const r=api.execute({type:'setActive',buildingId:b.id,active:false});assert.ok(r.ok,JSON.stringify(r));warmActions.push({t:round(sim.gameTime,2),action:{type:'setActive',buildingId:b.id,active:false},ok:true});}
 }
 for(let t=0;t<warmSeconds;t++){const r=api.advance(1);assert.ok(r.ok,JSON.stringify(r));}
 const snap=api.snapshot();assert.ok(snap.saved&&snap.raw,'warm snapshot failed');branchRaw=snap.raw;
 warm={seconds:warmSeconds,warmActions,before,after:{time:round(sim.gameTime),tools:round(sim.resources.tools||0,2),wear:round(sim.resources.toolWear||0,2),food:round(sim.resources.food||0,2),wood:round(sim.resources.wood||0,2),stone:round(sim.resources.stone||0,2),pop:sim.villagers.length},rawSha256:crypto.createHash('sha256').update(branchRaw).digest('hex')};
 console.error('warm low-tool state',JSON.stringify(warm));
}

function gridGW(sim){return sim.GRID_W}
function walkableForCensus(t){return !!t&&(!t.build||t.build.type==='plot'||t.build.type==='farm')&&t.type!=='water'}
function bfs(sim,sx,sz,tx,tz){
 const G=gridGW(sim),H=sim.GRID_H,q=[[sx,sz]],dist=new Map([[''+sx+','+sz,0]]);
 for(let i=0;i<q.length;i++){
  const [x,z]=q[i];if(x===tx&&z===tz)return dist.get(''+x+','+z);
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const nx=x+dx,nz=z+dz;if(nx<0||nz<0||nx>=G||nz>=H)continue;const k=''+nx+','+nz;if(dist.has(k))continue;
   const t=sim.grid[nz*G+nx];if(!walkableForCensus(t))continue;dist.set(k,dist.get(''+x+','+z)+1);q.push([nx,nz]);
  }
 }
 return null;
}
function adjFootprint(sim,b){const f=sim.footprintCells(b.type,b.x,b.z,b.rot),out=[];for(const t of f)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const q=sim.grid[(t.z+dz)*gridGW(sim)+t.x+dx];if(q&&!f.includes(q))out.push(q);}return out;}
function chooseMineSite(sim,api,smith){
 const G=gridGW(sim),H=sim.GRID_H;
 const spot=sim.stockpileApproach(sim.villagers[0]);
 const dc=sim.grid[Math.floor(spot.z+11)*G+Math.floor(spot.x+11)];
 const sc=adjFootprint(sim,smith);
 const out=[];
 for(const [x,z,rot] of api.sites('mine',300)){
  const f=sim.footprintCells('mine',x,z,rot);if(!f.length)continue;
  const adj=[];for(const t of f)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const q=sim.grid[(t.z+dz)*G+t.x+dx];if(q&&!f.includes(q)&&walkableForCensus(q))adj.push(q);}
  let dDep=Infinity,dSmith=Infinity;
  for(const a of adj){const dd=bfs(sim,a.x,a.z,dc.x,dc.z);if(dd!=null&&dd<dDep)dDep=dd;}
  for(const a of adj)for(const s of sc){const v=bfs(sim,a.x,a.z,s.x,s.z);if(v!=null&&v<dSmith)dSmith=v;}
  // 用“从堆场向外 BFS 的可达格数损失”识别会堵住村庄通道的仓址；仅允许只占自身占地 4 格の候选。
  const reachCount=(blockSet)=>{const q=[dc],seen=new Set([dc]);for(let i=0;i<q.length;i++){const c=q[i];for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const nx=c.x+dx,nz=c.z+dz;if(nx<0||nz<0||nx>=G||nz>=H)continue;const a2=sim.grid[nz*G+nx];if(!a2||seen.has(a2)||!walkableForCensus(a2)||blockSet?.has(a2))continue;seen.add(a2);q.push(a2);}}return seen.size;};
  const baseReach=reachCount(null),afterReach=reachCount(new Set(f));
  const reachLoss=baseReach-afterReach,own=4;
  if(Number.isFinite(dDep)&&Number.isFinite(dSmith))out.push({x,z,rot,dDep,dSmith,score:dDep+dSmith,reachLoss,own,baseReach,afterReach});
 }
 out.sort((a,b)=>(a.reachLoss-b.reachLoss)||a.score-b.score||a.dDep-b.dDep||a.x-b.x||a.z-b.z);
 // 仅允许“只挡住自己占地的 4 格”的候选；挡住更多说明它切断了居民可达通道。
 const safe=out.filter(r=>r.reachLoss<=r.own);
 return safe[0]||null;
}
// 固定的 T1 道路规划：从矿场外侧可行走格沿实际土路走到 plot 区边缘，只铺 roadLand 连续段。
function planRoadCells(sim,api){
 const G=gridGW(sim),H=sim.GRID_H;
 // 沿矿场→堆场的实际可行走路线（允许穿越 plot），只截取连续可铺路（roadLand）的前缀：
 // plot/build 区不能铺路，因此道路只能覆盖矿场到 plot 区边缘的一段，不能直接连进堆场。
 const spot=sim.stockpileApproach(sim.villagers[0]);const dc=sim.grid[Math.floor(spot.z+11)*G+Math.floor(spot.x+11)];
 const start=sim.grid[19*G+13];
 const prev=new Map([[''+start.x+','+start.z,null]]),q=[[start.x,start.z]];
 let goal=null;
 for(let i=0;i<q.length&&!goal;i++){
  const [x,z]=q[i];if(x===dc.x&&z===dc.z){goal=sim.grid[z*G+x];break;}
  for(const [dx,dz] of [[0,-1],[0,1],[-1,0],[1,0]]){
   const nx=x+dx,nz=z+dz;if(nx<0||nz<0||nx>=G||nz>=H)continue;const k=''+nx+','+nz;if(prev.has(k))continue;
   const t=sim.grid[nz*G+nx];if(!walkableForCensus(t))continue;prev.set(k,'' + x + ',' + z);q.push([nx,nz]);
  }
 }
 let path=[];if(goal){let cur=goal;const seen=new Set();while(cur&&!seen.has(cur)){path.push(cur);seen.add(cur);const pk=''+cur.x+','+cur.z;const pp=prev.get(pk);if(!pp)break;const [px,pz]=pp.split(',').map(Number);cur=sim.grid[pz*G+px];}path.reverse();}
 const cells=[];for(const t of path){if(!sim.roadLand(t))break;cells.push([t.x,t.z]);}
 return {cells,start:[start.x,start.z],end:cells.length?cells.at(-1):null,wood:cells.length,pathLength:path.length};
}

// 选择矿场附近、可由 GameAPI 合法建成的最近 3×3 堆场址。
function chooseWarehouseSite(sim,api,near){
 const G=sim.GRID_W,H=sim.GRID_H;
 const cands=api.sites('warehouse',900).map(([x,z,rot])=>({x,z,rot,d:Math.hypot(x-near.x,z-near.z)}))
  .sort((a,b)=>a.d-b.d||a.x-b.x||a.z-b.z);
 for(const c of cands){
  if(c.rot!==0||!sim.canPlace('warehouse',c.x,c.z,0))continue;
  const f=sim.footprintCells('warehouse',c.x,c.z,0);
  if(!f.length||f.some(t=>!t||t.build||t.road||t.type==='water'))continue;
  // 与矿场/铁匠铺占地至少留一格距离，避免把堆场贴到建筑入口。
  if(near&&Math.hypot(c.x-near.x,c.z-near.z)<2.2)continue;
  return c;
 }
 return null;
}
const probePatch=`
(()=>{
 const P={add:{wood:0,stone:0,ore:0},take:{wood:0,stone:0,ore:0},bindEvents:[],addEvents:[],takeEvents:[]};
 const add=(o,k,n)=>{o[k]=(o[k]||0)+n};
 const origAdd=industrialWarehouseAdd;
 industrialWarehouseAdd=function(b,kind,amount){
  const r=origAdd.apply(this,arguments);
  if(r>0){add(P.add,kind,r);P.addEvents.push({t:gameTime,kind,amount:r,warehouseId:b?.id??null});}
  return r;
 };
 const origTake=industrialWarehouseTake;
 industrialWarehouseTake=function(store,kind,amount){
  const r=origTake.apply(this,arguments);
  if(r>0&&store){add(P.take,kind,r);P.takeEvents.push({t:gameTime,kind,amount:r,warehouseId:store?.id??null});}
  return r;
 };
 const origBind=industrialBindDestination;
 industrialBindDestination=function(lot,dest){
  const r=origBind.apply(this,arguments);
  if(dest&&dest.type==='warehouse')P.bindEvents.push({t:gameTime,kind:lot?.kind??null,lotId:lot?.id??null,warehouseId:dest.id,amount:lot?.amount??null});
  return r;
 };
 return globalThis.__experimentProbe=P;
})();
`;
function warehouseView(sim,api){
 const ob=api.observe();
 return ob.buildings.filter(b=>b.type==='warehouse').map(b=>({id:b.id,x:b.x,z:b.z,complete:b.complete,warehouse:b.warehouse||null,accept:b.warehouse?.accept||null}));
}

function runArm(arm){
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(77,{nativeRaw:branchRaw,tutorial:false,ledger,experimentPatch:probePatch});
 const actions=[]; const plan=[];
 function act(a,source='setup'){
  const r=api.execute(a);actions.push({t:round(sim.gameTime,2),action:a,ok:r.ok,error:r.error||null,source,result:r.result?clone(r.result):undefined});assert.ok(r.ok,JSON.stringify(r)+' action '+JSON.stringify(a));return r;
 }
 const industry=sim.buildings.filter(b=>['mine','blacksmith'].includes(b.type)&&!b.removed);
 for(const b of industry)if(b.active===false)act({type:'setActive',buildingId:b.id,active:true},'setup');
 const oldMine=sim.buildings.find(b=>b.type==='mine'&&!b.removed);
 const smith=sim.buildings.find(b=>b.type==='blacksmith'&&!b.removed);
 let spatial={};
 let wh=null,whSite=null,whAcceptPending=false,whTogglesDone=false,whId=null;
 const startWhState=()=>{};
 if(arm==='T1'){
  const rp=planRoadCells(sim,api);plan.push(rp);
  const res=act({type:'planRoad',cells:rp.cells.map(([x,z])=>({x,z}))},'T1-road');
  spatial={road:{plannedCells:rp.cells.length,start:rp.start,end:rp.end,endpointNote:'plot 区不可铺路，因此只铺到 plot 区边缘；堆场与铁匠铺被 plot 包围，没有合法道路通路',woodPaid:res.result?.wood??null,fresh:res.result?.fresh??null,bridges:res.result?.bridges??null,cells:rp.cells}};
 }
 if(arm==='T3'||arm==='T4a'||arm==='T4b'){
  const site=chooseMineSite(sim,api,smith);assert.ok(site,'no legal mine site near smith');
  const oldFoot=sim.footprintCells('mine',oldMine.x,oldMine.z,oldMine.rot);
  const adjOld=[];for(const t of oldFoot)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const q=sim.grid[(t.z+dz)*gridGW(sim)+t.x+dx];if(q&&!oldFoot.includes(q)&&walkableForCensus(q))adjOld.push(q);}
  const spot=sim.stockpileApproach(sim.villagers[0]);const dc=sim.grid[Math.floor(spot.z+11)*gridGW(sim)+Math.floor(spot.x+11)];
  let oldDep=Infinity,oldSmith=Infinity;const sc=adjFootprint(sim,smith);
  for(const a of adjOld){const v=bfs(sim,a.x,a.z,dc.x,dc.z);if(v!=null)oldDep=Math.min(oldDep,v);for(const s of sc){const v2=bfs(sim,a.x,a.z,s.x,s.z);if(v2!=null)oldSmith=Math.min(oldSmith,v2);}}
  const before={wood:sim.resources.wood,stone:sim.resources.stone,oldMine:{id:oldMine.id,x:oldMine.x,z:oldMine.z,approxWalkStepsToDepot:oldDep,approxWalkStepsToSmith:oldSmith}};
  act({type:'demolish',buildingId:oldMine.id},'T3-demolish-old-mine');
  const bres=act({type:'build',building:'mine',x:site.x,z:site.z,rot:site.rot},'T3-build-new-mine');
  spatial={relocation:{site,oldMine:before.oldMine,newMineId:bres.result?.buildingId??null,woodBefore:before.wood,stoneBefore:before.stone,woodAfter:sim.resources.wood,stoneAfter:sim.resources.stone,approxNewWalkStepsToDepot:site.dDep,approxNewWalkStepsToSmith:site.dSmith}};
 }
 // 正式工业堆场臂：通过 GameAPI 合法建造；T2a/T4a 矿石专用（关闭木/石接收），T4b 混合物资（默认全开）。
 let whBuild=null;
 if(arm==='T2a'||arm==='T4a'||arm==='T4b'){
  const near=arm==='T2a'?{x:oldMine.x,z:oldMine.z}:{x:spatial.relocation.site.x,z:spatial.relocation.site.z};
  whSite=chooseWarehouseSite(sim,api,near);
  assert.ok(whSite,'no legal warehouse site near mine');
  const beforeW={wood:sim.resources.wood,stone:sim.resources.stone};
  const whBuildRes=act({type:'build',building:'warehouse',x:whSite.x,z:whSite.z,rot:0},'warehouse-build');
  whId=whBuildRes.result.buildingId;
  wh=sim.buildings.find(b=>b.id===whId);
  assert.ok(wh&&wh.type==='warehouse','legal warehouse site created');
  const pure=arm!=='T4b';
  whAcceptPending=pure; // 完工后立刻用公开 GameAPI 关闭木材/石材接收，只留矿石
  whBuild={mode:pure?'ore-only':'mixed',site:{x:whSite.x,z:whSite.z,rot:0,distanceToMine:+Math.hypot(whSite.x-near.x,whSite.z-near.z).toFixed(2)},buildingId:whId,placedAt:round(sim.gameTime,2),cost:{wood:8,stone:5},woodBefore:beforeW.wood,stoneBefore:beforeW.stone,actionOk:true};
 }
 const start={time:round(sim.gameTime),pop:sim.villagers.length,resources:physical(api),deliveries:clone(sim.deliveries),tools:clone(api.observe().tools),buildings:sim.buildings.filter(b=>['mine','blacksmith','warehouse'].includes(b.type)&&!b.removed).map(b=>({id:b.id,type:b.type,active:b.active!==false,progress:round(b.progress,2),x:b.x,z:b.z}))};
 const startEvents=new Set((sim.resources.eventLog||[]).map(e=>e.id));
 const samples=[];const adverse={};
 let prevWear=Number(sim.resources.toolWear)||0,wearWraps=0,prevStock=Number(sim.resources.tools)||0,stockDrops=0;
 let minFood=Infinity,minHealth=Infinity,minFirewood=Infinity,minPop=Infinity,maxPop=0,minCoverage=Infinity,minToolStock=Infinity,maxToolStock=0;
 let coverSum=0,coverSamples=0,belowFullSamples=0,actualMultSum=0,actualCoverageSum=0,actualUsersSamples=0;
 function sample(){
  const o=api.observe();const cover=Number(o.tools.coverage)||0;
  coverSum+=cover;coverSamples++;if(cover<0.999)belowFullSamples++;
  actualMultSum+=Number(o.tools.mult)||0;actualCoverageSum+=Number(o.tools.actualCoverage)||0;if((Number(o.tools.actualUsers)||0)>0)actualUsersSamples++;
  const stock=Number(sim.resources.tools)||0,wear=Number(sim.resources.toolWear)||0;
  if(wear+1e-6<prevWear)wearWraps++;if(stock+1e-6<prevStock)stockDrops++;prevWear=wear;prevStock=stock;
  minFood=Math.min(minFood,Number(o.resources.food)||0);minHealth=Math.min(minHealth,Number(o.population.health)??Infinity);
  minFirewood=Math.min(minFirewood,Number(o.firewood?.housingStock)||0);minPop=Math.min(minPop,o.population.count);maxPop=Math.max(maxPop,o.population.count);
  minCoverage=Math.min(minCoverage,cover);minToolStock=Math.min(minToolStock,stock);maxToolStock=Math.max(maxToolStock,stock);
  const roads=sim.grid.filter(t=>t.road).length,roadSites=sim.grid.filter(t=>t.roadSite).length;
  samples.push({t:round(sim.gameTime,1),season:o.seasonIndex,pop:o.population.count,food:round(o.resources.food,2),wood:round(o.resources.wood,2),ore:round(o.resources.ore,2),tools:round(stock,2),toolWear:round(wear,2),wearWraps,toolsCoverage:round(cover,3),actualUsers:o.tools.actualUsers,actualCoverage:round(o.tools.actualCoverage,3),actualMult:round(o.tools.actualMult,3),roadTiles:roads,roadSites,deliveries:Object.fromEntries(OUT_KEYS.map(k=>[k,round(sim.deliveries[k]||0,2)])),laborNow:{working:o.labor.working,traveling:o.labor.traveling,idle:o.labor.idle}});
 }
 applyWhAcceptIfReady();
 sample();
 function applyWhAcceptIfReady(){
  if(!wh||wh.progress<1||wh.warehouseCompletedAt!=null)return;
  wh.warehouseCompletedAt=round(sim.gameTime,2);
  if(whAcceptPending){
   for(const kind of ['wood','stone']){
    const cur=sim.p2.isWarehouseAccept(wh,kind);
    if(cur){
     const r=act({type:'setWarehouseAccept',buildingId:whId,kind,enabled:false},'warehouse-ore-only');
     assert.equal(r.ok,true,JSON.stringify(r));
    }
   }
   whTogglesDone=true;whAcceptPending=false;
  }
 }
 for(let t=0;t<seconds;t++){
  if(wh&&!whAcceptPending&&wh.progress<1&&!wh.failed){/* construction in progress */}
  const r=api.advance(1);assert.ok(r.ok,'advance failed '+r.error);
  applyWhAcceptIfReady();
  sample();
  for(const e of sim.resources.eventLog||[])if(!startEvents.has(e.id)&&['food_empty','food_short','firewood_empty_winter','villager_left','health_critical'].includes(e.type)){adverse[e.type]=(adverse[e.type]||0)+1;startEvents.add(e.id);}
 }
 const endObs=api.observe();
 const endWarehouses=warehouseView(sim,api);
 let whSummary=null;
 if(wh){
  whSummary={id:whId,mode:whBuild?.mode||null,site:whBuild?.site||null,placedAt:whBuild?.placedAt??null,warehouseCompletedAt:wh.warehouseCompletedAt??null,acceptTogglesDone:whTogglesDone,accept:{wood:sim.p2.isWarehouseAccept(wh,'wood'),stone:sim.p2.isWarehouseAccept(wh,'stone'),ore:sim.p2.isWarehouseAccept(wh,'ore')},capacity:60,storedWood:round(Number(wh.storage?.wood)||0,2),storedStone:round(Number(wh.storage?.stone)||0,2),storedOre:round(Number(wh.storage?.ore)||0,2),end:endWarehouses.find(w=>w.id===whId)||null};
 }
 const end={time:round(sim.gameTime),pop:sim.villagers.length,resources:physical(api),central:{wood:round(sim.resources.wood,2),stone:round(sim.resources.stone,2),ore:round(sim.resources.ore,2)},warehouses:endWarehouses,deliveries:clone(sim.deliveries),tools:clone(endObs.tools),buildings:sim.buildings.filter(b=>['mine','blacksmith','warehouse'].includes(b.type)&&!b.removed).map(b=>({id:b.id,type:b.type,active:b.active!==false,progress:round(b.progress,2),workers:(b.workers||[]).length,x:b.x,z:b.z})),roads:{built:sim.grid.filter(t=>t.road).length,sites:sim.grid.filter(t=>t.roadSite).length,jobs:sim.roadJobs?.length??null}};
 const led=ledger.result();const roles={};
 for(const p of led.periods)for(const [role,row] of Object.entries(p.byRole||{})){const dst=roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const k of Object.keys(dst))dst[k]+=Number(row[k])||0;}
 const sector={};for(const [role,row] of Object.entries(roles)){const k=sectorOf(role);const dst=sector[k]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const c of Object.keys(dst))dst[c]+=row[c];}
 const roundTotals=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,1)]))]));
 const delta=(k)=>round((Number(end.deliveries[k])||0)-(Number(start.deliveries[k])||0),3);
 // 矿石物流明细（真实 ledger drop/delivery 事件；来源批次从矿场落地到送堆场；补料批次从堆场到铁匠铺）
 const ev=led.events||[];
 const drops=ev.filter(e=>e.type==='drop'&&e.kind==='ore');
 const dropByLot=new Map(drops.map(e=>[e.lotId,e]));
 const deliveries=ev.filter(e=>e.type==='delivery'&&e.kind==='ore');
 const toStock=deliveries.filter(e=>!e.destType);
 const toSmith=deliveries.filter(e=>e.destType==='blacksmith');
 const stat=(del,joinDrop)=>{const rows=del.map(d=>{const dr=joinDrop?dropByLot.get(d.id):null;return {id:d.id,amount:d.amount,dropT:dr?.t??null,deliverT:d.t,age:dr?+(d.t-dr.t).toFixed(2):null};});const ages=rows.map(r=>r.age).filter(v=>v!=null);return {count:rows.length,amount:round(rows.reduce((s,r)=>s+(Number(r.amount)||0),0),2),ageMean:ages.length?round(ages.reduce((a,b)=>a+b,0)/ages.length,2):null,ageMin:ages.length?Math.min(...ages):null,ageMax:ages.length?Math.max(...ages):null};};
 const batchAmounts=toSmith.map(d=>Number(d.amount)||0).filter(a=>a>0);
 const batchHistogram={};for(const a of batchAmounts){const k=String(round(a,2));batchHistogram[k]=(batchHistogram[k]||0)+1;}
 const toSmithStat={...stat(toSmith,false),batchMean:batchAmounts.length?round(batchAmounts.reduce((a,b)=>a+b,0)/batchAmounts.length,2):null,batchHistogram,fullRecipeShare:batchAmounts.length?round(batchAmounts.filter(a=>a>=2-1e-9).length/batchAmounts.length,3):null};
 const logistics={stockpileOreTrips:stat(toStock,true),blacksmithOreTrips:toSmithStat,warehouse:whSummary?{...whSummary,build:whBuild}:null,
  roles:Object.fromEntries(Object.entries(roles).filter(([k])=>/^(mine|blacksmith|transport:mine|input:blacksmith|transport:blacksmith|road|construction)/.test(k)).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,1)]))])),
  directToolLabor:round(((roles.mine?.work||0)+(roles.mine?.walk||0)+(roles.mine?.wait||0)+(roles.blacksmith?.work||0)+(roles.blacksmith?.walk||0)+(roles.blacksmith?.wait||0)+(roles['transport:mine']?.haul||0)+(roles['transport:mine']?.walk||0)+(roles['transport:mine']?.wait||0)+(roles['input:blacksmith']?.haul||0)+(roles['input:blacksmith']?.walk||0)+(roles['input:blacksmith']?.wait||0)+(roles['transport:blacksmith']?.haul||0)+(roles['transport:blacksmith']?.walk||0)+(roles['transport:blacksmith']?.wait||0)),1),
  oreHaulLabor:round(((roles['transport:mine']?.haul||0)+(roles['input:blacksmith']?.haul||0)+(roles['transport:mine']?.wait||0)+(roles['input:blacksmith']?.wait||0)),1),
  toolHaulLabor:round(((roles['transport:blacksmith']?.haul||0)+(roles['transport:blacksmith']?.walk||0)+(roles['transport:blacksmith']?.wait||0)),1),
  roadLabor:round(Object.entries(roles).filter(([k])=>k==='road').reduce((s,[,v])=>s+(v.work||0)+(v.walk||0)+(v.wait||0),0),1),
  constructionLabor:round(Object.entries(roles).filter(([k])=>k.startsWith('construction')).reduce((s,[,v])=>s+(v.work||0)+(v.walk||0)+(v.wait||0),0),1)};
 const whFlow=sim.experimentProbe?{add:{...sim.experimentProbe.add},take:{...sim.experimentProbe.take},bindCount:sim.experimentProbe.bindEvents.length,addEvents:clone(sim.experimentProbe.addEvents),takeEvents:clone(sim.experimentProbe.takeEvents),bindEvents:clone(sim.experimentProbe.bindEvents)}:null;
 return {arm,spatial,warehouse:whSummary?{...whSummary,build:whBuild}:null,warehouseFlow:whFlow,start,end,outputs:Object.fromEntries(OUT_KEYS.map(k=>[k,delta(k)])),
  toolEconomy:{stockStart:round(Number(start.tools.stock)||0,2),stockEnd:round(end.tools.stock,2),stockMin:round(minToolStock,2),stockMax:round(maxToolStock,2),coverageStart:round(start.tools.coverage,3),coverageEnd:round(end.tools.coverage,3),coverageMin:round(minCoverage,3),coverageBelowFullShare:round(belowFullSamples/Math.max(1,coverSamples),3),toolsDelivered:delta('tools'),oreDelivered:delta('ore'),wearCounterStart:round(Number(start.tools.toolWear)||0,2),wearCounterEnd:round(end.tools.toolWear,2),coverageAvg:round(coverSum/Math.max(1,coverSamples),3),actualMultAvg:round(actualMultSum/Math.max(1,coverSamples),3),actualCoverageAvg:round(actualCoverageSum/Math.max(1,coverSamples),3),actualUsersTimeShare:round(actualUsersSamples/Math.max(1,coverSamples),3),wearCounterWrapEventsObserved:wearWraps,stockDropSamplesObserved:stockDrops,wearLossImplied:round((Number(start.tools.stock)||0)+delta('tools')-Number(end.tools.stock),3)},
  safety:{minFood:round(minFood,2),minFirewood:round(minFirewood,2),minHealth:round(minHealth,1),minPop,maxPop,adverse},
  labor:{roles:roundTotals(roles),sectors:roundTotals(sector),closure:round(led.periods.reduce((n,p)=>n+(Number(p.populationSeconds)||0),0),1)},
  logistics,actions,samples};
}

const results=arms.map(a=>{console.error('run arm',a,'seconds',seconds);const r=runArm(a);console.error('done',a,'tools',r.toolEconomy.stockStart+'->'+r.toolEconomy.stockEnd,'delivered',r.toolEconomy.toolsDelivered,'oreTrips',r.logistics.stockpileOreTrips.count,'directToolLabor',r.logistics.directToolLabor);return r;});
const base=results.find(r=>r.arm==='T0');
const summary={kind:'industrial-warehouse-economics-32-legal-midgame',fixture:{path:path.basename(fixturePath),sha256:crypto.createHash('sha256').update(raw).digest('hex'),seed:77,time:fixture.gameTime,pop:results[0]?.start.pop??null},warm,seconds,arms:results.map(r=>({arm:r.arm,spatial:r.spatial,warehouse:r.warehouse,warehouseFlow:r.warehouseFlow,toolEconomy:r.toolEconomy,outputs:r.outputs,safety:r.safety,sectors:r.labor.sectors,logistics:r.logistics,startBuildings:r.start.buildings,endBuildings:r.end.buildings,endCentral:r.end.central,endWarehouses:r.end.warehouses,actions:r.actions||[]}))};
if(base)summary.deltaVsT0=results.filter(r=>r.arm!=='T0').map(r=>({arm:r.arm,outputs:Object.fromEntries(OUT_KEYS.map(k=>[k,round((Number(r.outputs[k])||0)-(Number(base.outputs[k])||0),3)])),workSecondsBySector:Object.fromEntries(Object.keys({...r.labor.sectors,...base.labor.sectors}).map(k=>[k,round(((r.labor.sectors[k]?.work||0)+(r.labor.sectors[k]?.haul||0))-((base.labor.sectors[k]?.work||0)+(base.labor.sectors[k]?.haul||0)),1)])),warehouse:r.warehouse?{storedWood:r.warehouse.storedWood,storedStone:r.warehouse.storedStone,storedOre:r.warehouse.storedOre,accept:r.warehouse.accept,completedAt:r.warehouse.warehouseCompletedAt}:null,toolsDeliveredDelta:round(r.toolEconomy.toolsDelivered-base.toolEconomy.toolsDelivered,3),directToolLaborDelta:round(r.logistics.directToolLabor-base.logistics.directToolLabor,1),oreHaulLaborDelta:round(r.logistics.oreHaulLabor-base.logistics.oreHaulLabor,1),stockpileOreAgeMeanDelta:round((r.logistics.stockpileOreTrips.ageMean??0)-(base.logistics.stockpileOreTrips.ageMean??0),2)}));
fs.mkdirSync(path.dirname(outPath),{recursive:true});
const outText=JSON.stringify({summary,results},null,2)+'\n';
fs.writeFileSync(outPath,outPath.endsWith('.gz')?zlib.gzipSync(outText,{level:9}):outText);
console.log(JSON.stringify(summary,null,2));
console.log('wrote',outPath);
