// F3 外围林业正式工业堆场对照：36x36 seed719 32 人合法中期存档，外围护林小屋（OUTER）有无木材专用工业堆场。
// 对照臂：B = 仅外围护林小屋；W = 外围护林小屋 + 合法建造的木材专用工业堆场（完工后经 GameAPI 关闭石材/矿石接收）。
// 仓库完全由生产代码经公开 GameAPI 合法建造、计材料与建设劳动、可持久化；不使用任何内存原型或免费种子建筑。
// 两臂都建造同一座外围护林小屋；每臂推进 720 游戏秒。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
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
 const P={hut:null,outerId:null,lots:new Map(),lotSeq:{},targetLots:new Set(),cutsByHut:{},plantsByHut:{},deliveredByHut:{},deliveredWood:0,clearingWoodDelivered:0,transport:{},road:{},clear:{},construction:{},lumberJob:{},workerStates:{},events:[],odd:{},deliveredIds:{},whAdd:{wood:0,stone:0,ore:0},whTake:{wood:0,stone:0,ore:0},whBinds:0,whAddEvents:[],whTakeEvents:[]};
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
 const _whAdd=industrialWarehouseAdd;
 industrialWarehouseAdd=function(b,kind,amount){const r=_whAdd.apply(this,arguments);if(r>0){P.whAdd[kind]=(P.whAdd[kind]||0)+r;P.whAddEvents.push({t:gameTime,kind,amount:r,warehouseId:b?.id??null});}return r;};
 const _whTake=industrialWarehouseTake;
 industrialWarehouseTake=function(store,kind,amount){const r=_whTake.apply(this,arguments);if(r>0&&store){P.whTake[kind]=(P.whTake[kind]||0)+r;P.whTakeEvents.push({t:gameTime,kind,amount:r,warehouseId:store?.id??null});}return r;};
 const _whBind=industrialBindDestination;
 industrialBindDestination=function(lot,store){const r=_whBind.apply(this,arguments);if(store&&store.type==='warehouse')P.whBinds++;return r;};
 globalThis.__experimentProbe=Object.assign(globalThis.__experimentProbe||{},P);
 return globalThis.__experimentProbe;
})();
`;
const pathGrid=JSON.parse(arg('path-grid','[[14,13],[14,12],[13,12],[12,12],[11,12],[10,11],[9,11],[9,10],[8,10]]'));
function setupArm(arm){
 const withWh=arm==='W';
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(719,{nativeRaw:raw,tutorial:false,ledger,sourcePatch:(src)=>makeF3SourcePatch(size)(src),experimentPatch:probePatch});
 const P=sim.experimentProbe;
 const init={t:sim.gameTime,obs:api.observe(),deliveries:{...sim.deliveries}};
 for(const l of sim.groundLots||[]){if(l.kind==='wood'&&l.source==='lumber'&&!P.lots.has(l.id)){const hs=sim.buildings.filter(b=>b.type==='lumber');let best=null,bd=Infinity;for(const b of hs){const d=Math.hypot((l.fx??b.x)-b.x,(l.fz??b.z)-b.z);if(d<bd){bd=d;best=b;}}if(best)P.lots.set(l.id,{hut:best.id,t:sim.gameTime,qty:l.amount,id:l.id});}}
 const startSnap=snap(sim);
 const gatherStats0=sim.buildings.filter(b=>b.type==='gather').map(b=>({id:b.id,x:b.x,z:b.z,...sim.forageRangeStats(b)}));
 const initState={time:init.obs.time,pop:init.obs.population.count,cap:init.obs.population.cap,food:init.obs.resources.food,wood:init.obs.resources.wood,stone:init.obs.resources.stone,tools:init.obs.tools.stock,plots:init.obs.buildings.filter(b=>b.type==='plot').length,nearGather:gatherStats0,totalMature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size,physicalWood:startSnap.wood};
 const actions=[],notes=[];
 const act=(a,phase)=>{const r=api.execute(a);actions.push({t:+sim.gameTime.toFixed(2),phase,action:a,ok:!!r.ok,error:r.error||'',result:r.ok?r.result:null});return r;};
 let outerId=null,whSite=null,whBuild=null,whId=null,whDoneT=null,whTogglesDone=false,whToggleActions=[],outerDoneT=null;
 // 两臂都合法性建造同一座外围护林小屋。
 const hr=act({type:'build',building:'lumber',x:OUTER.x,z:OUTER.z,rot:OUTER.rot},'outer-hut');assert.ok(hr.ok,JSON.stringify(hr));outerId=hr.result.buildingId;P.outerId=outerId;
 const pr=act({type:'setPriority',buildingId:outerId,priority:2},'outer-hut');if(!pr.ok)notes.push('priority not accepted immediately: '+pr.error);
 if(withWh){
  // 确定性选址：离外围护林小屋最近的合法 rot0 3×3 堆场址，且距直线走廊≥2.5 格，避免堵住主通道。
  const vx=sim.depotCenter.x-OUTER.x, vz=sim.depotCenter.z-OUTER.z, vlen=Math.hypot(vx,vz)||1;
  const clearFromCorridor=(x,z)=>{const px=x-OUTER.x,pz=z-OUTER.z;const t=Math.max(0,Math.min(1,(px*vx+pz*vz)/(vlen*vlen)));return Math.hypot(px-t*vx,pz-t*vz);};
  const cand=api.sites('warehouse',600).map(([x,z,rot])=>({x,z,rot,d:Math.hypot(x-OUTER.x,z-OUTER.z),clear:clearFromCorridor(x,z)}))
   .filter(c=>c.rot===0&&c.d>=2.5&&c.clear>=2.5&&sim.canPlace('warehouse',c.x,c.z,0))
   .sort((a,b)=>a.d-b.d||b.clear-a.clear||a.x-b.x||a.z-b.z);
  if(!cand.length)throw new Error('no legal warehouse site near outer hut');
  whSite={x:cand[0].x,z:cand[0].z,rot:0,d:+cand[0].d.toFixed(2),corridorClearance:+cand[0].clear.toFixed(2)};
  const before={wood:Number(sim.resources.wood)||0,stone:Number(sim.resources.stone)||0};
  const wr=act({type:'build',building:'warehouse',x:whSite.x,z:whSite.z,rot:0},'warehouse-build');
  assert.ok(wr.ok,JSON.stringify(wr));whId=wr.result.buildingId;
  whBuild={id:whId,site:whSite,placedAt:+sim.gameTime.toFixed(2),cost:{wood:8,stone:5},woodBefore:before.wood,stoneBefore:before.stone,woodAfter:Number(sim.resources.wood)||0,stoneAfter:Number(sim.resources.stone)||0};
  P.mark('warehouse-build',{id:whId,x:whSite.x,z:whSite.z});
 }
 // 至少推进 seconds 秒；建造动作消耗的基建工时计入同一时间窗。
 let lastOuterPriority=false;
 while(sim.gameTime-init.t<seconds-1e-6){
  if(outerId!=null&&!lastOuterPriority){const b=sim.buildings.find(x=>x.id===outerId);if(b&&b.progress>=1){outerDoneT=sim.gameTime;const pr=api.execute({type:'setPriority',buildingId:outerId,priority:2});if(pr.ok){actions.push({t:+sim.gameTime.toFixed(2),phase:'outer-hut-ready',action:{type:'setPriority',buildingId:outerId,priority:2},ok:true,result:null});lastOuterPriority=true;}}}
  if(whId!=null&&!whTogglesDone){const b=sim.buildings.find(x=>x.id===whId);if(b&&b.progress>=1){
   whDoneT=+sim.gameTime.toFixed(2);
   for(const kind of ['stone','ore']){
    const r=act({type:'setWarehouseAccept',buildingId:whId,kind,enabled:false},'warehouse-wood-only');
    if(!r.ok)notes.push('toggle failed '+kind+': '+r.error);
    else whToggleActions.push({kind,enabled:false,t:+sim.gameTime.toFixed(2)});
   }
   const bw=sim.buildings.find(x=>x.id===whId);
   if(!sim.p2.isWarehouseAccept(bw,'wood')){const r=act({type:'setWarehouseAccept',buildingId:whId,kind:'wood',enabled:true},'warehouse-wood-only');if(!r.ok)notes.push('enable wood failed: '+r.error);}
   whTogglesDone=true;
  }}
  const step=Math.min(5,seconds-(sim.gameTime-init.t));assert.ok(api.advance(step).ok);
 }
 if(whId!=null&&!whTogglesDone){const b=sim.buildings.find(x=>x.id===whId);if(b&&b.progress>=1){whDoneT=+sim.gameTime.toFixed(2);for(const kind of ['stone','ore']){const r=act({type:'setWarehouseAccept',buildingId:whId,kind,enabled:false},'warehouse-wood-only');if(r.ok)whToggleActions.push({kind,enabled:false,t:+sim.gameTime.toFixed(2)});}whTogglesDone=true;}}
 const endObs=api.observe(),endSnap=snap(sim);
 const gatherStats1=sim.buildings.filter(b=>b.type==='gather').map(b=>({id:b.id,x:b.x,z:b.z,...sim.forageRangeStats(b)}));
 const whB=whId!=null?sim.buildings.find(b=>b.id===whId):null;
 const whStored=whB&&whB.type==='warehouse'?{wood:Number(whB.storage?.wood)||0,stone:Number(whB.storage?.stone)||0,ore:Number(whB.storage?.ore)||0}:{wood:0,stone:0,ore:0};
 const whAccept=whB?{wood:!!sim.p2.isWarehouseAccept(whB,'wood'),stone:!!sim.p2.isWarehouseAccept(whB,'stone'),ore:!!sim.p2.isWarehouseAccept(whB,'ore')}:null;
 const end={
  time:endObs.time,pop:endObs.population.count,cap:endObs.population.cap,food:endObs.resources.food,wood:endObs.resources.wood,stone:endObs.resources.stone,tools:endObs.tools.stock,health:endObs.population.health,
  plots:endObs.buildings.filter(b=>b.type==='plot').length,
  nearGather:gatherStats1,totalMature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size,
  physicalWood:Number(endObs.resources.wood)||0,centralWood:Number(sim.resources.wood)||0,warehouseWood:whStored.wood,warehouseStored:whStored,
  deliveries:{...sim.deliveries},
 };
 const producedByHut={};
 for(const [hut,c] of Object.entries(P.cutsByHut)) producedByHut[hut]={...producedByHut[hut],cuts:c.count,plants:P.plantsByHut[hut]?.count??0};
 const endTotalWood=end.physicalWood;
 const whSummary=withWh?{built:true,id:whId,site:whSite,placedAt:whBuild?.placedAt??null,completedAt:whDoneT,acceptTogglesDone:whTogglesDone,toggles:whToggleActions,accept:whAccept,capacity:60,stored:whStored,reserved:whB?Number(sim.industrialWarehouseReservedTotal?.(whB))||0:null,room:whB?Number(sim.industrialWarehouseRoom?.(whB,'wood',null,{ignoreActive:true}))??null:null,flow:{add:{...P.whAdd},take:{...P.whTake},binds:P.whBinds,addEvents:P.whAddEvents.slice(0,500),takeEvents:P.whTakeEvents.slice(0,500)}}:{built:false};
 const led=ledger.result();
 const roundTotals=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([c,n])=>[c,+n.toFixed(1)]))]));
 const sectorOf=role=>{const s=String(role);if(s.startsWith('transport:')||s.startsWith('input:'))return '物流搬运';if(s.startsWith('construction'))return '建设与服务';if(s==='no-task')return '空闲';if(s==='farm'||s==='plot')return '农业';if(['gather','hunter','fisher','forage'].includes(s))return '采集';if(s==='lumber'||s==='woodcutter')return '林业';if(s==='mine'||s==='blacksmith')return '矿冶工具';if(['mill','bakery','tailor'].includes(s))return '加工';if(s==='hall')return '建设与服务';return '其他';};
 const roles={};for(const p of led.periods)for(const [role,row] of Object.entries(p.byRole||{})){const dst=roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const k of Object.keys(dst))dst[k]+=Number(row[k])||0;}
 const sector={};for(const [role,row] of Object.entries(roles)){const k=sectorOf(role);const dst=sector[k]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const c of Object.keys(dst))dst[c]+=row[c];}
 const r={arm,withWarehouse:withWh,seconds:seconds,wallMs:0,outer:{site:OUTER,id:outerId,outerDoneT,warehouse:whSummary,roadGrid:[],roadCells:[],roadPaid:0,roadCost:null},initial:initState,
  end:{...end,totalWoodWithWarehouse:endTotalWood,warehouseWood:whStored.wood,centralWood:end.centralWood,warehouseCfg:whSummary.accept?{accept:whAccept}:null,warehouseStores:whSummary.built?whStored:null},
  warehouse:whSummary,
  deltas:{physicalWoodWithWarehouse:endTotalWood-initState.physicalWood,physicalWood:end.physicalWood-initState.physicalWood,centralWood:end.centralWood-initState.physicalWood,deliveredWood:end.deliveries.wood-init.deliveries.wood,nearGatherCapacity:end.nearGather.map((g,i)=>({id:g.id,before:initState.nearGather[i]?.seasonCapacity??null,after:g.seasonCapacity,lost:(initState.nearGather[i]?.seasonCapacity??0)-g.seasonCapacity})),mature:end.totalMature-initState.totalMature,stumps:end.stumps-initState.stumps,saplings:end.saplings-initState.saplings},
  probe:{deliveredWood:P.deliveredWood,clearingWoodDelivered:P.clearingWoodDelivered,deliveredByHut:P.deliveredByHut,cutsByHut:P.cutsByHut,plantsByHut:P.plantsByHut,transport:P.transport,road:P.road,clear:P.clear,construction:P.construction,lumberJob:P.lumberJob,workerStates:P.workerStates,lotsProduced:P.lots.size,lots:[...P.lots.values()].slice(-30),odd:P.odd,deliveredIds:P.deliveredIds},
  labor:{roles:roundTotals(roles),sectors:roundTotals(sector),closure:+led.periods.reduce((n,p)=>n+(Number(p.populationSeconds)||0),0).toFixed(1)},
  actions,notes,events:P.events.slice(0,200)};
 return {sim,api,r};
}
const arms=(arg('arms','B,W')).split(',');
const results=[];
for(const arm of arms){
 console.error('ARM START',arm,savePath);
 const t0=performance.now();
 const {r}=setupArm(arm);
 r.wallMs=Math.round(performance.now()-t0);
 results.push(r);
 console.error('ARM DONE',arm,JSON.stringify({outer:r.outer.id,outerDone:r.outer.outerDoneT,wh:r.warehouse,delta:{deliveredWood:r.deltas.deliveredWood,physicalWood:r.deltas.physicalWood,centralWood:r.deltas.centralWood},whFinal:r.end.warehouseStores,whFlow:r.warehouse?.flow&&{add:r.warehouse.flow.add,take:r.warehouse.flow.take,binds:r.warehouse.flow.binds},deliv:r.probe.deliveredByHut,trans:r.probe.transport,wall:r.wallMs}));
 if(outPath)fs.writeFileSync(outPath,JSON.stringify({schema:'frosthold-industrial-warehouse-wilderness-v1',savePath,seconds,outer:OUTER,arms:results},null,2)+'\n');
}
