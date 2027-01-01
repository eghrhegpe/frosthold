// Real paid-site comparison of the experimental warehouse, not official storage gameplay.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {warehouseSourcePatch,warehouseRuntimePatch} from './warehouse-prototype-patch.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

// Historical source binding: later traffic/placement fixes must not masquerade as this run.
const measuredSource='3600bcc940e7f1892aa5fe44ea05aec8c01c1d6f';
const measuredSrcTree='0776e56c39b22a783194d76cb4c43d8f766c344d';
const gitRev=ref=>execFileSync('git',['rev-parse',ref],{encoding:'utf8'}).trim();
assert.equal(gitRev('HEAD:src'),measuredSrcTree,'Historical experiment: use the original source worktree '+measuredSource);

const raw=fs.readFileSync(new URL('./fixtures/warehouse-fixture-seed77-12y.json',import.meta.url),'utf8');
const arms=[{name:'central'},{name:'A',x:5,z:-6},{name:'B',x:1,z:-7}];
const horizon=Number(process.argv.find(a=>a.startsWith("--seconds="))?.slice(10)||360), dt=.05, callSeconds=5;
assert.ok(Number.isInteger(horizon)&&horizon>=60&&horizon<=360&&horizon%callSeconds===0);
const keys=['wood','ore','stone','food','firewood','tools'];
const round=n=>Math.round(n*1e6)/1e6;
const sum=(o,k,n)=>o[k]=round((o[k]||0)+n);
const clone=o=>JSON.parse(JSON.stringify(o));
const tracked=['woodcutter','blacksmith','mine','lumber','warehouse'];
const industrial=l=>l&&['wood','ore'].includes(l.kind);
const snapshotStock=sim=>({
 central:Object.fromEntries(keys.map(k=>[k,sim.resources[k]||0])),
 deliveries:Object.fromEntries(keys.map(k=>[k,sim.deliveries[k]||0])),
 population:sim.villagers.length,health:sim.resources.health,
 warehouses:sim.experimentProbe.warehouses(),
 pipelines:sim.groundLots.filter(industrial).map(l=>({id:l.id,kind:l.kind,amount:l.amount,x:l.x,z:l.z,worker:!!l.worker,storeId:l.store?.id??null,destId:l.dest?.id??null,reserved:l.reserved||0})),
 industry:sim.buildings.filter(b=>tracked.includes(b.type)).map(b=>({id:b.id,type:b.type,progress:b.progress,active:b.active,inputs:clone(b.inputs||{}),workers:b.workers?.length||0,stage:b.stage,obstacles:b.obstacles?.length||0,clearingRemaining:b.type==='warehouse'?sim.getSiteWorkState(b).clearing.automaticRemaining:null,materialsDelivered:b.materialsDelivered??null,materialsInTransit:b.materialsInTransit??null,jobLimit:sim.jobLimit(b)}))
});
const result={source:measuredSource,fixtureSha256:crypto.createHash('sha256').update(raw).digest('hex'),experiment:{capacity:60,mode:'D',fallbackPenalty:3,prototypeCost:{wood:8,stone:5},horizon,dt,callSeconds,actions:'only prototype paid build at t0 (A/B); central no build; all other policies untouched'},arms:[]};
let initialDigest;
const prefixPath=process.argv.find(a=>a.startsWith('--verify-prefix='))?.slice(16);
const prefix=prefixPath?JSON.parse(fs.readFileSync(prefixPath,'utf8')):null;
for(const arm of arms){
 const base=makeLaborLedger(), oldStart=base.actorStart,oldEnd=base.actorEnd,oldWorld=base.worldEnd,oldBegin=base.worldBegin;
 let sim,site=null,completedAt=null,startedAt,hauling={},trace=[],timeSamples=[],actualDt=dt;
 base.worldBegin=function(...a){actualDt=a[0];return oldBegin.apply(this,a)};
 base.actorStart=function(v,ready){
  const tok=oldStart.call(this,v,ready),l=v.lot;
  if(industrial(l))tok.whLot={id:l.id,kind:l.kind,amount:l.amount,storeId:l.store?.id??null,destId:l.dest?.id??null};
  tok.whCarry=!!v.carry&&Number(v.carryAmount)>0;
  tok.whCargo=v.carry;
  if(tok.whLot||v.job?.type==='warehouse')tok.whBefore=sim.experimentProbe.stats();
  return tok;
 };
 base.actorEnd=function(v,tok,blocked,cancelled){
  if(tok.whLot||v.job?.type==='warehouse'||tok.job?.type==='warehouse'){
   const d=Math.hypot(v.x-tok.x,v.z-tok.z),phase=['toPickup','toSupply','return','toSite'].includes(tok.state);
   if(phase){
    const group=tok.whLot?.destId?'industryInput':tok.whLot?'industryOutput':'warehouseConstruction';
    const row=hauling[group]??={};
    const load=tok.whCarry?'loaded':'empty';
    sum(row,load+'Seconds',actualDt);sum(row,load+'Distance',d);
    if(d>1e-10)sum(row,load+'MotionSeconds',actualDt);else sum(row,load+'StationarySeconds',actualDt);
    if(blocked)sum(row,'rerouteSeconds',actualDt);
   }
   if(tok.whBefore){
    const after=sim.experimentProbe.stats(), b=tok.whBefore;
    for(const kind of ['wood','ore']){
     const amount=after.deposited[kind]-b.deposited[kind];
     if(amount)trace.push({t:round(sim.gameTime),event:'warehouseIn',kind,amount,lot:tok.whLot??null});
    }
   }
  }
  return oldEnd.call(this,v,tok,blocked,cancelled);
 };
 base.worldEnd=function(...a){
  if(site?.progress>=1&&completedAt===null)completedAt=round(sim.gameTime-startedAt);
  return oldWorld.apply(this,a);
 };
 const probePatch=warehouseRuntimePatch({capacity:60})+'\nglobalThis.__buildingAccess.configure({mode:"D",building:"warehouse",fallbackPenalty:3});';
 const inputTracePatch=`
   const __whInputTrace=[];const __oldWhOffer=offerBuildingInputLot;
   offerBuildingInputLot=function(v,b,k){
    const before=__whStats.inputFromWarehouse[k]||0, lot=__oldWhOffer.apply(this,arguments);
    const amount=(__whStats.inputFromWarehouse[k]||0)-before;
    if(lot&&__whAccepts(k))__whInputTrace.push({t:gameTime,lotId:lot.id,kind:k,amount:lot.amount,warehouseAmount:amount,destId:b.id,destType:b.type});
    return lot;
   };
   globalThis.__experimentProbe.inputTrace=()=>__whInputTrace.slice();
 `;
 const h=bootGame(77,{tutorial:false,nativeRaw:raw,sourcePatch:warehouseSourcePatch,experimentPatch:probePatch+inputTracePatch,ledger:base});sim=h.sim;
 const {api}=h, wp=sim.experimentProbe;
 startedAt=sim.gameTime;
 assert.equal(sim.villagers.length,32);assert.equal(sim.buildings.length,59);
 const initial=snapshotStock(sim),digest=h.snapshot.digest(h.snapshot.capture());
 if(initialDigest===undefined)initialDigest=digest;else assert.equal(digest,initialDigest,'same native root');
 const geometry=arms.slice(1).map(a=>({x:a.x,z:a.z,rot:0,legal:sim.canPlace('warehouse',a.x,a.z,0),reason:sim.placeBlockReason('warehouse',a.x,a.z,0)}));
 assert.ok(geometry.every(g=>g.legal));
 const initialLots=new Set(initial.pipelines.map(l=>l.id));
 let receipt=null,siteFacts=null;
 if(arm.x!==undefined){
  receipt=api.execute({type:'build',building:'warehouse',x:arm.x,z:arm.z,rot:0});
  assert.ok(receipt.ok,JSON.stringify(receipt));
  site=sim.buildings.find(b=>b.id===receipt.result.buildingId);
  assert.equal(site.progress,0);
  siteFacts={id:site.id,obstacles:site.obstacles?.length||0,stage:site.stage,access:wp.accessApi().facts(site,'storage')};
 }
 const afterAction=snapshotStock(sim);
 let last=startedAt;
 console.error(arm.name,'start',siteFacts?.obstacles,afterAction.central);
 for(let elapsed=0;elapsed<horizon;elapsed+=callSeconds){
  const r=api.advance(callSeconds);assert.ok(r.ok,JSON.stringify(r));
  last=sim.gameTime;
  const s=snapshotStock(sim);
  timeSamples.push({elapsed:elapsed+callSeconds,central:s.central,warehouses:s.warehouses,deliveries:s.deliveries,site:site?s.industry.find(b=>b.id===site.id):null,stats:wp.stats(),pipelineUnassigned:s.pipelines.filter(l=>!l.worker).map(l=>l.id)});
 }
 assert.ok(Math.abs(last-startedAt-horizon)<1e-5);
 const final=snapshotStock(sim), led=base.result(), labor={}, byRole={}, production={}, industrialReceipts=[], recipeSuccess={}, recipeFailures={};
 for(const p of led.periods){
  for(const [k,n] of Object.entries(p.counts))sum(labor,k,n);
  for(const [role,counts] of Object.entries(p.byRole))for(const [k,n] of Object.entries(counts))sum(byRole[role]??={},k,n);
  for(const k of ['populationSeconds','routeBlockedSeconds','idleRetrySeconds','haulDistance','haulMotionSeconds'])sum(labor,k,p[k]);
 }
 for(const e of led.events){
  if(e.type==='drop'&&['wood','ore','firewood','tool'].includes(e.kind))sum(production,e.role+':'+e.kind,e.amount);
  if(e.type==='delivery'&&['wood','ore','firewood','tool'].includes(e.kind))industrialReceipts.push(e);
  if(e.type==='recipe'&&tracked.includes(e.job))sum(e.ok?recipeSuccess:recipeFailures,e.job,1);
 }
 const stats=wp.stats(), wh=stats.deposited;
 const originalLots={all:initial.pipelines.length,deliveredIds:industrialReceipts.filter(e=>initialLots.has(e.id)&&e.remaining===0).map(e=>e.id),remainingIds:final.pipelines.filter(l=>initialLots.has(l.id)).map(l=>l.id)};
 const row={name:arm.name,initialDigest,initial,geometry,receipt,siteFacts,afterAction,completedAt,final,deltaDeliveries:Object.fromEntries(keys.map(k=>[k,round(final.deliveries[k]-initial.deliveries[k])])),stats,labor,byRole,hauling,production,recipeSuccess,recipeFailures,originalLots,industrialReceipts,warehouseInTrace:trace,inputTrace:wp.inputTrace(),timeSamples};
 if(prefix){
  const prior=prefix.arms.find(a=>a.name===arm.name);assert.equal(row.initialDigest,prior.initialDigest);
  const comparable=s=>({central:s.central,warehouses:s.warehouses,deliveries:s.deliveries,stats:s.stats,pipelineUnassigned:s.pipelineUnassigned,site:s.site&&Object.fromEntries(Object.entries(s.site).filter(([k])=>k!=="clearingRemaining"))});
  assert.deepEqual(clone(row.timeSamples.slice(0,prior.timeSamples.length).map(comparable)),prior.timeSamples.map(comparable),'180s prefix drift '+arm.name);
  row.verifiedPrefixSeconds=prefix.experiment.horizon;
 }
 result.arms.push(row);
 console.error(arm.name,JSON.stringify({completedAt,delta:row.deltaDeliveries,central:final.central,warehouses:final.warehouses,stats,labor,hauling,production,recipeSuccess,originalLots}));
}
const out=process.argv.find(a=>a.startsWith('--out='))?.slice(6);
if(out)fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');else console.log(JSON.stringify(result));
