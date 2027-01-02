// F4 regional consumption-side experiment on the legal F3 32-person save.
// Warehouse is ordered through public GameAPI build (formal cost 8 wood + 5 stone and real
// construction duration), not free-seeded. Arms:
//   A0: outer lumber hut only
//   A1: outer lumber hut + legally built industrial warehouse near the hut (production buffer)
//   A2: A1 + legally built woodcutter near the warehouse (regional processing / wood demand)
//   A3: A1 + legally built house near the warehouse (regional construction wood demand)
// No order system / automatic transfer is added; consumption relies on existing input and
// construction pick/delivery rules in the warehouse prototype runtime.
//
// Usage:
//   node experiments/wilderness-f4-regional-consumption.mjs --arms=A0,A1,A2,A3 \
//     --seconds=900 --out=/tmp/f4-regional.json
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {warehouseRuntimePatch, warehouseSourcePatch} from './warehouse-prototype-patch.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {snap} from './economy-accounting.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const defaultSave=fileURLToPath(new URL('./fixtures/wilderness/f3-mid719-32.json', import.meta.url));
const savePath=arg('save',defaultSave);
const outPath=arg('out','');
const seconds=Number(arg('seconds','900'));
const impl=arg('impl','proto');
const oreOff=arg('oreOff','0')==='1';
const arms=(arg('arms','A0,A1,A2,A3')).split(',').filter(Boolean);
const raw=fs.readFileSync(savePath,'utf8');
const OUTER={x:-11,z:-8,rot:0};
const W=36,H=36;
const round=(v,d=2)=>Number.isFinite(v)?+v.toFixed(d):null;

const probePatch=`
(()=>{
 const P={outerId:null,setOuterId(id){P.outerId=id},lots:new Map(),outerDelivered:{wood:0,lots:0},outerTransport:{sec:0,loaded:0,empty:0,dist:0,loadedDist:0,emptyDist:0},whAdd:{wood:0,stone:0,ore:0},whTake:{wood:0,stone:0,ore:0},oreLog:[]};
 const origSP=stockpileApproach;
 stockpileApproach=function(v,anyStore){const r=origSP.apply(this,arguments);const lot=v&&v.lot;if(lot&&lot.kind==='ore'&&P.oreLog.length<80){P.oreLog.push({t:Math.round(gameTime*10)/10,vx:Math.round((v.x||0)*10)/10,vz:Math.round((v.z||0)*10)/10,lx:Math.round((lot.x||0)*10)/10,lz:Math.round((lot.z||0)*10)/10,store:r&&r.store?r.store.id:null,storeType:r&&r.store?r.store.type:'central',cost:r&&r.pathCost!=null?Math.round(r.pathCost*100)/100:null,anyStore:!!anyStore});}return r;};
 const add=(o,k,n)=>{o[k]=(o[k]||0)+n};
 const origWhAdd=typeof industrialWarehouseAdd==='function'?industrialWarehouseAdd:null;
 if(origWhAdd){industrialWarehouseAdd=function(b,kind,amount,...rest){const r=origWhAdd.call(this,b,kind,amount,...rest);if(r>0)add(P.whAdd,kind,r);return r;};}
 const origWhTake=typeof industrialWarehouseTake==='function'?industrialWarehouseTake:null;
 if(origWhTake){industrialWarehouseTake=function(store,kind,amount,...rest){const r=origWhTake.call(this,store,kind,amount,...rest);if(store&&r>0)add(P.whTake,kind,r);return r;};}
 const origDrop=dropGoods;
 dropGoods=function(v,b,kind,...args){
  const idBefore=groundLotSeq,res=origDrop.apply(this,arguments);
  if(kind==='wood'&&b&&b.id===P.outerId){
   for(const l of groundLots.filter(l=>l.id>idBefore&&l.kind==='wood'&&l.source==='lumber')){l._outer=true;P.lots.set(l.id,{t:gameTime,qty:l.amount,hut:b.id});}
  }
  return res;
 };
 const origFinish=finishLot;
 finishLot=function(v){
  const lot=v.lot;const before=deliveries.wood;
  const res=origFinish.apply(this,arguments);
  const delta=deliveries.wood-before;
  if(lot&&(lot._outer||P.lots.has(lot.id))&&delta>0){P.outerDelivered.wood+=delta;P.outerDelivered.lots++;}
  return res;
 };
 const origSV=stepVillagers;
 stepVillagers=function(dt){
  const snap=[];
  for(const v of villagers){const l=v.lot;if(l&&l.kind==='wood'&&(l._outer||P.lots.has(l.id))){snap.push({v,x:v.x,z:v.z,loaded:!!(v.carry==='wood'&&v.carryAmount>0)});}}
  const res=origSV.apply(this,arguments);
  for(const a of snap){
   const q=P.outerTransport;q.sec+=dt;q[a.loaded?'loaded':'empty']+=dt;
   const dd=Math.hypot(a.v.x-a.x,a.v.z-a.z);q.dist+=dd;q[a.loaded?'loadedDist':'emptyDist']+=dd;
  }
  return res;
 };
 globalThis.__experimentProbe=Object.assign(globalThis.__experimentProbe||{},P);
})();
`;

const sectorOf=role=>{
 if(String(role).startsWith('construction-supply:'))return 'construction-supply';
 if(String(role).startsWith('construction:'))return 'construction';
 if(String(role).startsWith('transport:')||String(role).startsWith('input:'))return 'haul';
 if(role==='woodcutter')return 'woodcutter';
 if(role==='lumber')return 'lumber';
 if(role==='no-task')return 'idle';
 return 'other';
};
function aggregateRoles(periods){
 const roles={};
 for(const p of periods)for(const [role,row] of Object.entries(p.byRole||{})){
  const d=roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};
  for(const k of Object.keys(d))d[k]+=Number(row[k])||0;
 }
 return roles;
}
const roleTotal=r=>round((r.work||0)+(r.walk||0)+(r.haul||0)+(r.wait||0),2);
const roleSummary=roles=>{
 const sectors={};
 for(const [role,row] of Object.entries(roles)){
  const k=sectorOf(role);const d=sectors[k]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};
  for(const c of Object.keys(d))d[c]+=Number(row[c])||0;
 }
 return {
  focus:Object.fromEntries(Object.entries(roles).filter(([k])=>/^(construction|woodcutter$|lumber$|transport:lumber$|input:woodcutter$|no-task$)/.test(k)).map(([k,v])=>[k,{...Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,2)])),total:roleTotal(v)}])),
  sectors:Object.fromEntries(Object.entries(sectors).map(([k,v])=>[k,{...Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,2)])),total:roleTotal(v)}])),
 };
};

function chooseWarehouseSite(sim,api){
 const vx=sim.depotCenter.x-OUTER.x, vz=sim.depotCenter.z-OUTER.z, vlen=Math.hypot(vx,vz)||1;
 const clearFromCorridor=(x,z)=>{const px=x-OUTER.x,pz=z-OUTER.z;const t=Math.max(0,Math.min(1,(px*vx+pz*vz)/(vlen*vlen)));return Math.hypot(px-t*vx,pz-t*vz);};
 const cand=api.sites('warehouse',800).map(([x,z,rot])=>({x,z,rot,d:Math.hypot(x-OUTER.x,z-OUTER.z),clear:clearFromCorridor(x,z)}))
  .filter(c=>c.rot===0&&c.d>=2.5&&c.clear>=2.5&&sim.canPlace('warehouse',c.x,c.z,0))
  .sort((a,b)=>a.d-b.d||b.clear-a.clear||a.x-b.x||a.z-b.z);
 if(!cand.length)throw new Error('no legal warehouse site');
 return {...cand[0],d:round(cand[0].d,2),corridorClearance:round(cand[0].clear,2)};
}
function chooseNearSite(sim,api,type,warehouse,minD=2.5,maxD=8){
 const vx=sim.depotCenter.x-OUTER.x, vz=sim.depotCenter.z-OUTER.z, vlen=Math.hypot(vx,vz)||1;
 const clearFromCorridor=(x,z)=>{const px=x-OUTER.x,pz=z-OUTER.z;const t=Math.max(0,Math.min(1,(px*vx+pz*vz)/(vlen*vlen)));return Math.hypot(px-t*vx,pz-t*vz);};
 const cand=api.sites(type,800).map(([x,z,rot])=>({x,z,rot,d:Math.hypot(x-warehouse.x,z-warehouse.z),clear:clearFromCorridor(x,z)}))
  .filter(c=>c.rot===0&&c.d>=minD&&c.d<=maxD&&c.clear>=2.2&&sim.canPlace(type,c.x,c.z,0))
  .sort((a,b)=>a.d-b.d||b.clear-a.clear||a.x-b.x||a.z-b.z);
 if(!cand.length)throw new Error('no legal '+type+' site');
 return {...cand[0],d:round(cand[0].d,2),corridorClearance:round(cand[0].clear,2)};
}

function runArm(arm){
 const t0=performance.now();
 const ledger=makeLaborLedger();
 const useWh=arm!=='A0';
 const useProto=useWh&&impl!=='prod';
 const src=useProto?warehouseSourcePatch:undefined;
 const ep=(useProto?warehouseRuntimePatch({capacity:60})+'\n':'')+probePatch;
 const {sim,api}=bootGame(719,{nativeRaw:raw,tutorial:false,ledger,sourcePatch:src,experimentPatch:ep});
 const P=sim.experimentProbe;
 const initObs=api.observe(),initSnap=snap(sim);
 const init={t:round(sim.gameTime,2),pop:initObs.population.count,cap:initObs.population.cap,food:round(initObs.resources.food,2),wood:round(initObs.resources.wood,2),stone:round(initObs.resources.stone,2),tools:round(initObs.tools.stock,2),deliveries:{...sim.deliveries},physicalWood:round(initSnap.wood,2),forestCells:sim.grid.filter(t=>t.type==='forest').length,firewood:round(sim.resources.firewood||0,2)};
 const actions=[],planned=[],completed={},orderTimes={},errors=[];
 const act=(a,phase)=>{const r=api.execute(a);actions.push({t:round(sim.gameTime,2),phase,action:a,ok:!!r.ok,error:r.error||'',result:r.ok?r.result:null});if(!r.ok)errors.push({phase,error:r.error});return r;};
 // Outer lumber hut ordered in every arm.
 const hr=act({type:'build',building:'lumber',x:OUTER.x,z:OUTER.z,rot:OUTER.rot},'outer-lumber');
 assert.ok(hr.ok,JSON.stringify(hr));const outerId=hr.result.buildingId;P.setOuterId(outerId);orderTimes.outer=sim.gameTime;planned.push({key:'outer',type:'lumber',id:outerId,x:OUTER.x,z:OUTER.z,cost:{wood:4,stone:0}});
 const pr=act({type:'setPriority',buildingId:outerId,priority:2},'outer-lumber');if(!pr.ok)errors.push({phase:'outer-priority',error:pr.error});
 let whSite=null,whId=null,woodcutterSite=null,woodcutterId=null,houseSites=[],houseIds=[];
 if(useWh){
  whSite=chooseWarehouseSite(sim,api);
  const r=act({type:'build',building:'warehouse',x:whSite.x,z:whSite.z,rot:0},'warehouse');assert.ok(r.ok,JSON.stringify(r));
  whId=r.result.buildingId;orderTimes.warehouse=sim.gameTime;planned.push({key:'warehouse',type:'warehouse',id:whId,x:whSite.x,z:whSite.z,cost:{wood:8,stone:5},site:whSite});
 }
 let oldWoodcuttersDeactivated=false;
 let oreOffApplied=false;
 // Dynamic legal triggers after the warehouse is complete: only then can local consumption
 // actually pull from it (ordering A2/A3 before completion would test central logistics only).
 function maybeTrigger(remaining){
  if(!useWh||whId==null)return;
  const whb=sim.buildings.find(b=>b.id===whId);
  if(!whb||whb.progress<1)return;
  const whWood=useProto?Number(sim.experimentProbe.warehouseTotal?.('wood')||0):Number(api.observe().warehouses?.stored?.wood||0);
  if(useWh&&oreOff&&!oreOffApplied){
   const r=act({type:'setWarehouseAccept',buildingId:whId,kind:'ore',enabled:false},'ore-off');
   if(r.ok)oreOffApplied=true;else errors.push({phase:'ore-off',error:r.error});
  }
  if(arm==='A2'&&woodcutterId==null&&whWood>=4&&remaining>=150){
   woodcutterSite=chooseNearSite(sim,api,'woodcutter',whSite);
   const w=act({type:'build',building:'woodcutter',x:woodcutterSite.x,z:woodcutterSite.z,rot:0},'woodcutter');
   if(!w.ok)errors.push({phase:'woodcutter',error:w.error});
   else{woodcutterId=w.result.buildingId;orderTimes.woodcutter=sim.gameTime;planned.push({key:'woodcutter',type:'woodcutter',id:woodcutterId,x:woodcutterSite.x,z:woodcutterSite.z,cost:{wood:4},site:woodcutterSite});}
  }
  if(arm==='A2'&&woodcutterId!=null&&!oldWoodcuttersDeactivated){
   const wb=sim.buildings.find(b=>b.id===woodcutterId);
   if(wb&&wb.progress>=1){
    for(const b of sim.buildings.filter(b=>b.type==='woodcutter'&&b.id!==woodcutterId&&!b.removed&&b.active!==false)){
     const r=act({type:'setActive',buildingId:b.id,active:false},'A2-deactivate-old-woodcutter');
     if(r.ok)oldWoodcuttersDeactivated=true;else errors.push({phase:'deactivate-old-woodcutter',error:r.error});
    }
    const p2r=act({type:'setPriority',buildingId:woodcutterId,priority:2},'A2-local-woodcutter-priority');
    if(!p2r.ok)errors.push({phase:'woodcutter-priority',error:p2r.error});
   }
  }
  if(arm==='A3'&&houseIds.length<2&&whWood>=7&&remaining>=180){
   const pendingHouse=sim.buildings.some(b=>b.type==='house'&&!b.removed&&b.progress<1);
   if(!pendingHouse){
    const site=chooseNearSite(sim,api,'house',whSite);
    const h=act({type:'build',building:'house',x:site.x,z:site.z,rot:0},'house-'+(houseIds.length+1));
    if(!h.ok)errors.push({phase:'house',error:h.error});
    else{const id=h.result.buildingId;const key='house'+(houseIds.length+1);houseSites.push(site);houseIds.push(id);const idx=houseIds.length;orderTimes[key]=sim.gameTime;planned.push({key,type:'house',id,x:site.x,z:site.z,cost:{wood:7},site});}
   }
  }
 }
 const samples=[];
 function sample(){
  const o=api.observe();const w=sim.experimentProbe;
  const st=useProto&&w.warehouseCount?w.stats():null;
  const whStores=useProto&&w.warehouseCount?w.warehouses():o.buildings.filter(b=>b.type==='warehouse').map(b=>({id:b.id,storage:{wood:b.warehouse?.items?.wood||0,stone:b.warehouse?.items?.stone||0,ore:b.warehouse?.items?.ore||0},total:b.warehouse?.stored||0,reserved:b.warehouse?.reserved||0}));
  samples.push({t:round(sim.gameTime,1),food:round(o.resources.food,2),wood:round(o.resources.wood,2),stone:round(o.resources.stone,2),firewood:round(sim.resources.firewood||0,2),deliveredWood:round(sim.deliveries.wood||0,2),deliveredFirewood:round(sim.deliveries.firewood||0,2),pop:o.population.count,health:round(o.population.health,1),warehouse:{total:whStores.reduce((n,x)=>n+(x.storage?.wood||0),0),stores:whStores.map(x=>({id:x.id,wood:round(x.storage?.wood||0,2),total:round(x.total||0,2)})),stats:st?{depositedWood:round(st.deposited.wood||0,2),inputFromWarehouseWood:round(st.inputFromWarehouse.wood||0,2),constructionFromWarehouseWood:round(st.constructionFromWarehouse.wood||0,2),constructionTripsFromWarehouse:st.constructionTripsFromWarehouse||0}:null}});
 }
 sample();
 const total=seconds;let nextSample=30;
 while(sim.gameTime-init.t<total-1e-6){
  maybeTrigger(total-(sim.gameTime-init.t));
  const step=Math.min(1,total-(sim.gameTime-init.t));const adv=api.advance(step);if(!adv.ok){errors.push({phase:'advance',error:adv.error});break;}
  for(const pl of planned){
   if(completed[pl.key]==null){const b=sim.buildings.find(x=>x.id===pl.id);if(b&&b.progress>=1)completed[pl.key]={t:round(sim.gameTime,2),materialsDelivered:round(b.materialsDelivered||0,2)};}
  }
  if(sim.gameTime-init.t>=nextSample-1e-6){sample();nextSample+=30;}
 }
 const endObs=api.observe(),endSnap=snap(sim);
 const roles=aggregateRoles(ledger.result().periods);
 const summary=roleSummary(roles);
 const whProbe=sim.experimentProbe;
 const whStores=useProto&&whProbe.warehouseCount?whProbe.warehouses():endObs.buildings.filter(b=>b.type==='warehouse').map(b=>({id:b.id,x:b.x,z:b.z,active:b.active,storage:b.warehouse?.items||{},total:b.warehouse?.stored||0,reserved:b.warehouse?.reserved||0,room:b.warehouse?.room||0,accept:b.warehouse?.accept||null}));
 const whStats=useProto&&whProbe.warehouseCount?whProbe.stats():(endObs.warehouses||null);
 const whCfg=useProto&&whProbe.cfg?whProbe.cfg():(endObs.warehouses?{capacity:endObs.warehouses.capacityPer,accepts:['wood','stone','ore']}:null);
 const whEndWood=whStores.reduce((n,s)=>n+(s.storage?.wood||0),0);
 const physicalWood=round(endSnap.wood,2);
 const totalWood=round(physicalWood+whEndWood,2);
 const nearGathers=sim.buildings.filter(b=>b.type==='gather').map(b=>({id:b.id,x:b.x,z:b.z,cap:round(sim.forageRangeStats(b).seasonCapacity,2)}));
 const buildTimes={};
 for(const pl of planned){const c=completed[pl.key];buildTimes[pl.key]={orderT:round(orderTimes[pl.key],2),completeT:c?c.t:null,duration:c?round(c.t-orderTimes[pl.key],2):null,materialsDelivered:c?c.materialsDelivered:null,cost:pl.cost,site:pl.site??null,id:pl.id};}
 const r={
  arm,warehouseMode:useWh,impl,oreOff,seconds,wallMs:Math.round(performance.now()-t0),errors,
  outer:{site:OUTER,id:outerId},planned,orderTimes,buildTimes,
  init,end:{t:round(sim.gameTime,2),pop:endObs.population.count,cap:endObs.population.cap,food:round(endObs.resources.food,2),wood:round(endObs.resources.wood,2),stone:round(endObs.resources.stone,2),firewood:round(sim.resources.firewood||0,2),tools:round(endObs.tools.stock,2),health:round(endObs.population.health,1),
   physicalWood,warehouseWood:round(whEndWood,2),totalWoodWithWarehouse:totalWood,centralWood:round(useProto&&whProbe.central?whProbe.central('wood'):(endObs.wood?.central??endObs.resources.wood),2),
   warehouseStores:whStores,warehouseCfg:whCfg,warehouseStats:whStats,deliveries:{...sim.deliveries},nearGathers,totalMature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size},
  deltas:{physicalWood:round(physicalWood-init.physicalWood,2),totalWoodWithWarehouse:round(totalWood-init.physicalWood,2),deliveredWood:round((sim.deliveries.wood||0)-init.deliveries.wood,2),deliveredFirewood:round((sim.deliveries.firewood||0)-(init.deliveries.firewood||0),2),food:round(endObs.resources.food-init.food,2),firewoodStock:round((sim.resources.firewood||0)-init.firewood,2)},
  probe:{outerDeliveredWood:round(P.outerDelivered.wood,2),outerDeliveredLots:P.outerDelivered.lots,outerTransport:Object.fromEntries(Object.entries(P.outerTransport).map(([k,v])=>[k,round(v,2)])),lotsTracked:P.lots.size,whAdd:Object.fromEntries(Object.entries(P.whAdd).map(([k,v])=>[k,round(v,2)])),whTake:Object.fromEntries(Object.entries(P.whTake).map(([k,v])=>[k,round(v,2)])),oreLog:P.oreLog},outerId,
  logistics:{warehouseStats:whStats,roles:summary.focus,sectors:summary.sectors},
  samples,actions,
 };
 return r;
}
// Use production buildingDefs cost for non-warehouse buildings via a lightweight probe.
const results=[];
for(const arm of arms){
 console.error('ARM START',arm);
 const r=runArm(arm);
 results.push(r);
 console.error('ARM DONE',arm,JSON.stringify({errors:r.errors,buildTimes:r.buildTimes,outerDelivered:r.probe.outerDeliveredWood,outerTransport:r.probe.outerTransport,wh:r.end.warehouseStores,whStats:r.end.warehouseStats,totalWood:r.end.totalWoodWithWarehouse,deliveredFirewood:r.deltas.deliveredFirewood,wall:r.wallMs}));
 if(outPath)fs.writeFileSync(outPath,JSON.stringify({schema:'frosthold-f4-regional-consumption-v1',savePath,seconds,outer:OUTER,arms:results},null,2)+'\n');
}
