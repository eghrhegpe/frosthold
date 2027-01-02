// F3 36x36 seed719 32-person legal save: A near-huts / B outer hut / C outer hut+road /
// D outer hut+road+regional barn (current legal "仓库" stores food only; no wood-storage rule).
// Every arm clones the same native save; all actions public GameAPI; 720 game seconds each.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';
import {snap} from './economy-accounting.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const defaultSave=fileURLToPath(new URL('./fixtures/wilderness/f3-mid719-32.json', import.meta.url));
const savePath=arg('save',defaultSave);
const outPath=arg('out',''),seconds=Number(arg('seconds','720'));
const raw=fs.readFileSync(savePath,'utf8');
const OUTER={x:-11,z:-8,rot:0};
const size=36,W=36,H=36;
const probePatch=`
globalThis.__experimentProbe=(()=>{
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
 return P;
})();
`;
const pathGrid=JSON.parse(arg('path-grid','[[14,13],[14,12],[13,12],[12,12],[11,12],[10,11],[9,11],[9,10],[8,10]]'));
function setupArm(arm){
 const {sim,api}=bootGame(719,{nativeRaw:raw,tutorial:false,sourcePatch:makeF3SourcePatch(size),experimentPatch:probePatch});
 const P=sim.experimentProbe;
 const init={t:sim.gameTime,obs:api.observe(),deliveries:{...sim.deliveries}};
 // tag lots already in flight in the save by nearest lumber hut
 for(const l of sim.groundLots||[]){if(l.kind==='wood'&&l.source==='lumber'&&!P.lots.has(l.id)){const hs=sim.buildings.filter(b=>b.type==='lumber');let best=null,bd=Infinity;for(const b of hs){const d=Math.hypot((l.fx??b.x)-b.x,(l.fz??b.z)-b.z);if(d<bd){bd=d;best=b;}}if(best)P.lots.set(l.id,{hut:best.id,t:sim.gameTime,qty:l.amount,id:l.id});}}
 const startSnap=snap(sim);
 const gatherStats0=sim.buildings.filter(b=>b.type==='gather').map(b=>({id:b.id,x:b.x,z:b.z,...sim.forageRangeStats(b)}));
 const initState={time:init.obs.time,pop:init.obs.population.count,cap:init.obs.population.cap,food:init.obs.resources.food,wood:init.obs.resources.wood,stone:init.obs.resources.stone,tools:init.obs.tools.stock,plots:init.obs.buildings.filter(b=>b.type==='plot').length,nearGather:gatherStats0,totalMature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size,physicalWood:startSnap.wood};
 const actions=[],notes=[];
 const act=(a,phase)=>{const r=api.execute(a);actions.push({t:+sim.gameTime.toFixed(2),phase,action:a,ok:!!r.ok,error:r.error||'',result:r.ok?r.result:null});return r;};
 let outerId=null,barnId=null,roadPlanned=false,roadCells=[],roadCost=null,clearQueued=false,clearQueuedT=null,roadPlannedT=null,roadDoneT=null,roadPaid=0,barnDoneT=null;
 const pathTiles=pathGrid.map(([x,z])=>sim.grid[z*W+x]);
 const nonGrass=pathTiles.filter(t=>t.type==='forest'||t.type==='rock');
 let barnSite=null;
 if(arm!=='A'){
  // Build outer lumber hut at the same site in B/C/D.
  const r=act({type:'build',building:'lumber',x:OUTER.x,z:OUTER.z,rot:OUTER.rot},'outer-hut');assert.ok(r.ok,JSON.stringify(r));outerId=r.result.buildingId;P.outerId=outerId;
  const pr=act({type:'setPriority',buildingId:outerId,priority:2},'outer-hut');if(!pr.ok)notes.push('priority not accepted immediately: '+pr.error);
  if(arm==='D'){
   // Regional storage: closest legal barn site to outer hut, not on hut or road corridor.
   const forb=new Set([...sim.footprintCells('lumber',OUTER.x,OUTER.z,OUTER.rot).map(t=>t.z*W+t.x),...pathGrid.map(([x,z])=>z*W+x)]);
   const bc=api.sites('barn',400).map(([x,z,rot])=>{const fp=sim.footprintCells('barn',x,z,rot);return {x,z,rot,fp,d:Math.hypot(x-OUTER.x,z-OUTER.z),overlap:fp.some(t=>forb.has(t.z*W+t.x))};}).filter(c=>!c.overlap).sort((a,b)=>a.d-b.d||b.x-a.x||b.z-a.z);
   barnSite=bc[0]?{x:bc[0].x,z:bc[0].z,rot:bc[0].rot,d:+bc[0].d.toFixed(2),cells:bc[0].fp.length}:null;
   if(barnSite){const br=act({type:'build',building:'barn',x:barnSite.x,z:barnSite.z,rot:barnSite.rot},'regional-barn');if(br.ok){barnId=br.result.buildingId;}else notes.push('barn build failed: '+br.error);}
   else notes.push('no legal barn site near outer hut');
  }
  if(arm==='C'||arm==='D'){
   // Road path is queried through the public read API; forest/grass land is traversable
   // (spaceCompat does not block forest), so no clearLand is needed. planRoad queues real roadJobs.
   const rp=api.roadPath({x:14,z:13},{x:8,z:10});
   if(rp.ok){const pr=act({type:'planRoad',from:{x:14,z:13},to:{x:8,z:10}},'outer-road');if(pr.ok){roadPlanned=true;roadPlannedT=sim.gameTime;roadCells=pr.result.path;roadPaid=pr.result.wood;roadCost={wood:pr.result.wood,fresh:pr.result.fresh,cells:pr.result.path.length,bridges:pr.result.bridges,pathQuoteWood:rp.wood};}else notes.push('planRoad failed: '+pr.error);}
   else notes.push('roadPath not ok: '+rp.why);
  }
 }
 // 720 seconds (minimum remaining after setup) from initial save time; setup ticks count toward the horizon.
 let lastOuterPriority=false;
 while(sim.gameTime-init.t<seconds-1e-6){
  if(outerId!=null&&!lastOuterPriority){const b=sim.buildings.find(x=>x.id===outerId);if(b&&b.progress>=1){const pr=api.execute({type:'setPriority',buildingId:outerId,priority:2});if(pr.ok){actions.push({t:+sim.gameTime.toFixed(2),phase:'outer-hut-ready',action:{type:'setPriority',buildingId:outerId,priority:2},ok:true,result:null});lastOuterPriority=true;}}}
  if(barnId!=null&&barnDoneT==null){const b=sim.buildings.find(x=>x.id===barnId);if(b&&b.progress>=1)barnDoneT=sim.gameTime;}
  if(roadPlanned&&roadDoneT==null){const built=roadCells.every(([x,z])=>sim.grid[z*W+x].road);const pending=(sim.roadJobs||[]).filter(j=>roadCells.some(([x,z])=>j.x===x&&j.z===z)).length;if(built&&pending===0)roadDoneT=sim.gameTime;}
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
 const r={arm,seconds:seconds,wallMs:0,outer:{site:OUTER,id:outerId,barnId,barnSite,roadGrid:roadCells,roadCells,roadPaid,roadCost,clearQueued,clearQueuedT,roadPlannedT,roadDoneT,barnDoneT},initial:initState,end,
  deltas:{physicalWood:end.physicalWood-initState.physicalWood,deliveredWood:end.deliveries.wood-init.deliveries.wood,nearGatherCapacity:end.nearGather.map((g,i)=>({id:g.id,before:initState.nearGather[i]?.seasonCapacity??null,after:g.seasonCapacity,lost:(initState.nearGather[i]?.seasonCapacity??0)-g.seasonCapacity})),mature:end.totalMature-initState.totalMature,stumps:end.stumps-initState.stumps,saplings:end.saplings-initState.saplings},
  probe:{deliveredWood:P.deliveredWood,clearingWoodDelivered:P.clearingWoodDelivered,deliveredByHut:P.deliveredByHut,cutsByHut:P.cutsByHut,plantsByHut:P.plantsByHut,transport:P.transport,road:P.road,clear:P.clear,construction:P.construction,lumberJob:P.lumberJob,workerStates:P.workerStates,lotsProduced:P.lots.size,lots:[...P.lots.values()].slice(-30),odd:P.odd,deliveredIds:P.deliveredIds},
  actions,notes,events:P.events.slice(0,200)};
 return {sim,api,r};
}
const arms=(arg('arms','A,B,C,D')).split(',');
const results=[];
for(const arm of arms){
 console.error('ARM START',arm,savePath);
 const t0=performance.now();
 const {r}=setupArm(arm);
 r.wallMs=Math.round(performance.now()-t0);
 results.push(r);
 console.error('ARM DONE',arm,JSON.stringify({outer:r.outer.id,road:r.outer.roadCost,clear:r.outer.clearQueuedT,roadPlan:r.outer.roadPlannedT,roadDone:r.outer.roadDoneT,barn:r.outer.barnId,delta:r.deltas,deliv:r.probe.deliveredByHut,trans:r.probe.transport,wall:r.wallMs}));
 if(outPath)fs.writeFileSync(outPath,JSON.stringify({schema:'frosthold-wilderness-f3-development-abcd-v1',savePath,seconds,outer:OUTER,pathGrid,arms:results},null,2)+'\n');
}
