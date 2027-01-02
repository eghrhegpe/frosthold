// F4-3 mechanism experiment: F3 36x36 seed719 32-person legal save, outer lumber hut
// with/without the in-memory industrial warehouse prototype (wood/ore only, capacity 30/60).
// Arms: B = outer hut; W30/W60 = outer hut + warehouse seeded free near the hut.
// The warehouse is NOT production code: no legal construction cost/persistence yet. All
// settlement and hut-building actions remain public GameAPI; 720 game seconds per arm.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';
import {warehouseRuntimePatch,warehouseSourcePatch} from './warehouse-prototype-patch.mjs';
import {snap} from './economy-accounting.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const defaultSave=fileURLToPath(new URL('./fixtures/wilderness/f3-mid719-32.json', import.meta.url));
const savePath=arg('save',defaultSave);
const outPath=arg('out',''),seconds=Number(arg('seconds','720'));
const raw=fs.readFileSync(savePath,'utf8');
const OUTER={x:-11,z:-8,rot:0};
const size=36,W=36,H=36;
const probePatch=`
(()=>{
 const P={hut:null,outerId:null,lots:new Map(),lotSeq:{},targetLots:new Set(),cutsByHut:{},plantsByHut:{},deliveredByHut:{},deliveredWood:0,clearingWoodDelivered:0,transport:{},road:{},clear:{},construction:{},lumberJob:{},workerStates:{},events:[],odd:{},deliveredIds:{}};
 const add=(o,k,n)=>{o[k]=(o[k]||0)+n};
 const origWork=p2.jobs.lumber.work;
 p2.jobs.lumber.work=function(v,b){
  const plant=!!v.planting,res=origWork.apply(this,arguments);
  if(res){const k=b.id;const dst=plant?(P.plantsByHut[k]??={}) : (P.cutsByHut[k]??={});add(dst,'count',1);add(dst,'tLast',gameTime);}
  return res;
 };
 const origDrop=dropGoods;
 dropGoods=function(v,b,kind,...args){
  const idBefore=groundLotSeq;const res=origDrop.apply(this,arguments);
  if(kind==='wood'&&b&&b.type==='lumber'){
   for(const l of groundLots.filter(l=>l.id>idBefore&&l.kind==='wood'&&l.source==='lumber')){P.lots.set(l.id,{hut:b.id,t:gameTime,qty:l.amount,id:l.id});}
  }
  return res;
 };
 const origFinish=finishLot;
 finishLot=function(v){
  const lot=v.lot, before=deliveries.wood;
  const res=origFinish.apply(this,arguments);
  const delta=deliveries.wood-before;
  if(lot&&lot.kind==='wood'&&lot.source==='clearing'&&delta>0)P.clearingWoodDelivered+=delta;
  if(lot&&lot.kind==='wood'&&delta>0&&lot.source==='lumber'){
   const info=P.lots.get(lot.id);const hut=info?.hut??'unknown';const q=P.deliveredByHut[hut]??={qty:0,lots:0,firstT:null,lastT:null};
   q.qty+=delta;q.lots++;(P.deliveredIds[hut]??=[]).push({id:lot.id,source:lot.source,kind:lot.kind});q.firstT??=gameTime;q.lastT=gameTime;P.deliveredWood+=delta;
  }
  return res;
 };
 const origSV=stepVillagers;
 stepVillagers=function(dt){
  const snapActors=[];
  for(const v of villagers){
   const lot=v.lot;
   const isLumberLot=!!(lot&&lot.kind==='wood'&&lot.source==='lumber'),isClearLot=!!(lot&&lot.kind==='wood'&&lot.source==='clearing');
   const _cell=grid[Math.floor(v.z+HALF_W)*GRID_W+Math.floor(v.x+HALF_W)];
   const tok={v,x:v.x,z:v.z,onRoad:!!_cell?.road,transport:isLumberLot,clearTransport:isClearLot,lotId:lot?.id??null,loaded:!!(v.carry==='wood'&&v.carryAmount>0),lumber:!!(v.job&&v.job.type==='lumber'),road:(v.state==='toRoad'||v.state==='workingRoad'),clear:(v.state==='toRock'||v.state==='workingRock'||v.state==='clearingSite'),build:(v.state==='toBuild'||v.state==='building'),state:v.state,job:v.job?.type??null,planting:!!v.planting};
   if(tok.transport||tok.clearTransport||tok.lumber||tok.road||tok.clear||tok.build)snapActors.push(tok);
  }
  const res=origSV.apply(this,arguments);
  for(const a of snapActors){
   const d=dt;
   add(P.workerStates,a.state,d);
   if(a.lumber)add(P.lumberJob,'all',d);
   if(a.transport||a.clearTransport){const key=a.lotId;const info=P.lots.get(key);const hut=a.transport?(info?.hut??'unknown'):'clearingWood';const q=P.transport[hut]??={sec:0,loaded:0,empty:0,dist:0,loadedDist:0,emptyDist:0,onRoadSec:0};
    q.sec+=d;if(a.onRoad)q.onRoadSec+=d;q[a.loaded?'loaded':'empty']+=d;const dist=Math.hypot(a.v.x-a.x,a.v.z-a.z);q.dist+=dist;q[a.loaded?'loadedDist':'emptyDist']+=dist;}
   if(a.road)add(P.road,'sec',d);
   if(a.clear)add(P.clear,'sec',d);
   if(a.build)add(P.construction,'sec',d);
  }
  return res;
 };
 P.mark=(kind,extra={})=>P.events.push({t:gameTime,type:kind,...extra});
 return Object.assign(globalThis.__experimentProbe||{},P);
})();
`;
const pathGrid=JSON.parse(arg('path-grid','[[14,13],[14,12],[13,12],[12,12],[11,12],[10,11],[9,11],[9,10],[8,10]]'));
function setupArm(arm){
 const cap=arm==='B'?null:Number(arm.replace(/^W/,''));
 const {sim,api}=bootGame(719,{nativeRaw:raw,tutorial:false,sourcePatch:(src)=>warehouseSourcePatch(makeF3SourcePatch(size)(src)),experimentPatch:warehouseRuntimePatch({capacity:cap??60})+'\n'+probePatch});
 const P=sim.experimentProbe;
 const init={t:sim.gameTime,obs:api.observe(),deliveries:{...sim.deliveries}};
 // tag lots already in flight in the save by nearest lumber hut
 for(const l of sim.groundLots||[]){if(l.kind==='wood'&&l.source==='lumber'&&!P.lots.has(l.id)){const hs=sim.buildings.filter(b=>b.type==='lumber');let best=null,bd=Infinity;for(const b of hs){const d=Math.hypot((l.fx??b.x)-b.x,(l.fz??b.z)-b.z);if(d<bd){bd=d;best=b;}}if(best)P.lots.set(l.id,{hut:best.id,t:sim.gameTime,qty:l.amount,id:l.id});}}
 const startSnap=snap(sim);
 const gatherStats0=sim.buildings.filter(b=>b.type==='gather').map(b=>({id:b.id,x:b.x,z:b.z,...sim.forageRangeStats(b)}));
 const initState={time:init.obs.time,pop:init.obs.population.count,cap:init.obs.population.cap,food:init.obs.resources.food,wood:init.obs.resources.wood,stone:init.obs.resources.stone,tools:init.obs.tools.stock,plots:init.obs.buildings.filter(b=>b.type==='plot').length,nearGather:gatherStats0,totalMature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size,physicalWood:startSnap.wood};
 const actions=[],notes=[];
 const act=(a,phase)=>{const r=api.execute(a);actions.push({t:+sim.gameTime.toFixed(2),phase,action:a,ok:!!r.ok,error:r.error||'',result:r.ok?r.result:null});return r;};
 let outerId=null,barnId=null,roadPlanned=false,roadCells=[],roadCost=null,clearQueued=false,clearQueuedT=null,roadPlannedT=null,roadDoneT=null,roadPaid=0,barnDoneT=null,whSite=null,whId=null,whSeededT=null,outerDoneT=null;
 const pathTiles=pathGrid.map(([x,z])=>sim.grid[z*W+x]);
 const nonGrass=pathTiles.filter(t=>t.type==='forest'||t.type==='rock');
 let barnSite=null;
 // Build outer lumber hut at the same site in every arm.
 const hr=act({type:'build',building:'lumber',x:OUTER.x,z:OUTER.z,rot:OUTER.rot},'outer-hut');assert.ok(hr.ok,JSON.stringify(hr));outerId=hr.result.buildingId;P.outerId=outerId;
 const pr=act({type:'setPriority',buildingId:outerId,priority:2},'outer-hut');if(!pr.ok)notes.push('priority not accepted immediately: '+pr.error);
 if(cap!=null){
  // Deterministic warehouse site: nearest legal rot0 3x3 site to the outer hut that keeps
  // >=2.5 tiles clearance from the straight hut->depot corridor, so we do not park the
  // warehouse on the main walking line. Seeded complete free via sim.seedBuild: this arm
  // isolates storage-node logistics only (construction price/persistence not modeled).
  const vx=sim.depotCenter.x-OUTER.x, vz=sim.depotCenter.z-OUTER.z, vlen=Math.hypot(vx,vz)||1;
  const clearFromCorridor=(x,z)=>{const px=x-OUTER.x,pz=z-OUTER.z;const t=Math.max(0,Math.min(1,(px*vx+pz*vz)/(vlen*vlen)));return Math.hypot(px-t*vx,pz-t*vz);};
  const cand=api.sites('warehouse',600).map(([x,z,rot])=>({x,z,rot,d:Math.hypot(x-OUTER.x,z-OUTER.z),clear:clearFromCorridor(x,z)}))
   .filter(c=>c.rot===0&&c.d>=2.5&&c.clear>=2.5&&sim.canPlace('warehouse',c.x,c.z,0))
   .sort((a,b)=>a.d-b.d||b.clear-a.clear||a.x-b.x||a.z-b.z);
  if(!cand.length)throw new Error('no legal warehouse site near outer hut');
  whSite={x:cand[0].x,z:cand[0].z,rot:0,d:+cand[0].d.toFixed(2),corridorClearance:+cand[0].clear.toFixed(2),capacity:cap};
  sim.seedBuild('warehouse',whSite.x,whSite.z,0);
  assert.equal(sim.experimentProbe.warehouseCount(),1,'warehouse not seeded');
  whId=sim.buildings.find(b=>b.type==='warehouse')?.id??null;
  whSeededT=sim.gameTime;
  actions.push({t:+sim.gameTime.toFixed(2),phase:'warehouse-seeded-free',action:{type:'experiment-seedBuild',building:'warehouse',x:whSite.x,z:whSite.z,rot:0,capacity:cap},ok:true,result:null});
  P.mark('warehouse-seeded-free',{x:whSite.x,z:whSite.z,capacity:cap});
 }
 // 720 seconds (minimum remaining after setup) from initial save time; setup ticks count toward the horizon.
 let lastOuterPriority=false;
 while(sim.gameTime-init.t<seconds-1e-6){
  if(outerId!=null&&!lastOuterPriority){const b=sim.buildings.find(x=>x.id===outerId);if(b&&b.progress>=1){outerDoneT=sim.gameTime;const pr=api.execute({type:'setPriority',buildingId:outerId,priority:2});if(pr.ok){actions.push({t:+sim.gameTime.toFixed(2),phase:'outer-hut-ready',action:{type:'setPriority',buildingId:outerId,priority:2},ok:true,result:null});lastOuterPriority=true;}}}
  const step=Math.min(5,seconds-(sim.gameTime-init.t));assert.ok(api.advance(step).ok);
 }
 const endObs=api.observe(),endSnap=snap(sim);
 const gatherStats1=sim.buildings.filter(b=>b.type==='gather').map(b=>({id:b.id,x:b.x,z:b.z,...sim.forageRangeStats(b)}));
 const end={
  time:endObs.time,pop:endObs.population.count,cap:endObs.population.cap,food:endObs.resources.food,wood:endObs.resources.wood,stone:endObs.resources.stone,tools:endObs.tools.stock,health:endObs.population.health,
  plots:endObs.buildings.filter(b=>b.type==='plot').length,
  nearGather:gatherStats1,totalMature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size,physicalWood:endSnap.wood,
  deliveries:{...sim.deliveries},
 };
 const producedByHut={};
 for(const [hut,c] of Object.entries(P.cutsByHut)) producedByHut[hut]={...producedByHut[hut],cuts:c.count,plants:P.plantsByHut[hut]?.count??0};
 const whProbe=sim.experimentProbe;
 const whStores=whProbe.warehouses();
 const whEndWood=whProbe.warehouseTotal('wood');
 const whCfg=whProbe.cfg();
 const whStats=whProbe.stats();
 const endTotalWood=end.physicalWood+whEndWood; // snap excludes prototype storage
 const r={arm,capacity:cap,seconds:seconds,wallMs:0,outer:{site:OUTER,id:outerId,outerDoneT,warehouse:whSite?{...whSite,id:whId,seededT:whSeededT}:null,barnId:null,barnSite:null,roadGrid:[],roadCells:[],roadPaid:0,roadCost:null,clearQueued:false,clearQueuedT:null,roadPlannedT:null,roadDoneT:null,barnDoneT:null},initial:initState,
  end:{...end,totalWoodWithWarehouse:endTotalWood,warehouseWood:whEndWood,centralWood:whProbe.central('wood'),warehouseCfg:whCfg,warehouseStores:whStores},
  warehouse:{seeded:cap!=null,finalStores:whStores,stats:whStats,cfg:whCfg,capacity:cap},
  deltas:{physicalWoodWithWarehouse:endTotalWood-initState.physicalWood,physicalWood:end.physicalWood-initState.physicalWood,deliveredWood:end.deliveries.wood-init.deliveries.wood,nearGatherCapacity:end.nearGather.map((g,i)=>({id:g.id,before:initState.nearGather[i]?.seasonCapacity??null,after:g.seasonCapacity,lost:(initState.nearGather[i]?.seasonCapacity??0)-g.seasonCapacity})),mature:end.totalMature-initState.totalMature,stumps:end.stumps-initState.stumps,saplings:end.saplings-initState.saplings},
  probe:{deliveredWood:P.deliveredWood,clearingWoodDelivered:P.clearingWoodDelivered,deliveredByHut:P.deliveredByHut,cutsByHut:P.cutsByHut,plantsByHut:P.plantsByHut,transport:P.transport,road:P.road,clear:P.clear,construction:P.construction,lumberJob:P.lumberJob,workerStates:P.workerStates,lotsProduced:P.lots.size,lots:[...P.lots.values()].slice(-30),odd:P.odd,deliveredIds:P.deliveredIds},
  actions,notes,events:P.events.slice(0,200)};
 return {sim,api,r};
}
const arms=(arg('arms','B,W30,W60')).split(',');
const results=[];
for(const arm of arms){
 console.error('ARM START',arm,savePath);
 const t0=performance.now();
 const {r}=setupArm(arm);
 r.wallMs=Math.round(performance.now()-t0);
 results.push(r);
 console.error('ARM DONE',arm,JSON.stringify({outer:r.outer.id,outerDone:r.outer.outerDoneT,wh:r.outer.warehouse,delta:{deliveredWood:r.deltas.deliveredWood,physicalWood:r.deltas.physicalWood,physicalWoodWithWarehouse:r.deltas.physicalWoodWithWarehouse},whFinal:r.end.warehouseStores,whStats:r.warehouse.stats,deliv:r.probe.deliveredByHut,trans:r.probe.transport,wall:r.wallMs}));
 if(outPath)fs.writeFileSync(outPath,JSON.stringify({schema:'frosthold-wilderness-f4-warehouse-v1',savePath,seconds,outer:OUTER,pathGrid,arms:results},null,2)+'\n');
}
