// Frozen-condition economic comparison for the in-memory industrial warehouse prototype.
// Arms: baseline (no warehouse) and warehouse capacity 30 / 60 / 90.
// Same native world snapshot (seed77, 12y), same two watch construction sites, same planned
// warehouse site; warehouse is placed complete with sim.seedBuild so the experiment isolates
// storage-node logistics from construction cost/price (price and capacity are not decided yet).
// Public api.advance only after setup; no resources are injected; src/ is never modified.
//
// Usage:
//   node experiments/warehouse-experiment.mjs --snapshot=/path/warehouse-fixture-seed77-12y.json \
//     --years=4 --arms=baseline,wh30,wh60,wh90 --out=/tmp/warehouse-experiment.json
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {makeBuildingLaborLedger} from './building-labor-ledger.mjs';
import {warehouseRuntimePatch, warehouseSourcePatch} from './warehouse-prototype-patch.mjs';
import {pathHeapPatch} from './perf/path-heap-patch.mjs';
import {resolveCachePatch} from './perf/resolve-cache-patch.mjs';
import {woodQueryCachePatch} from './perf/wood-query-cache-patch.mjs';
import {incomingIndexPatch} from './perf/incoming-index-patch.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const snapshotPath=param('snapshot');
if(!snapshotPath){console.error('missing --snapshot=<path>');process.exit(2)}
const years=Number(param('years')||4);
const arms=(param('arms')||'baseline,wh30,wh60,wh90').split(',').filter(Boolean);
const outPath=param('out')||'/tmp/warehouse-experiment.json';
const DT=5, r2=v=>Math.round(Number(v)*100)/100;
const opt=param('opt')||'';
if(opt&&!['pathHeap','resolveCache','woodCache','incomingIndex'].includes(opt))throw new Error('unknown --opt='+opt);
const optPatch=opt==='pathHeap'?pathHeapPatch:null;
const optExperiment=opt==='resolveCache'?resolveCachePatch():opt==='woodCache'?woodQueryCachePatch():opt==='incomingIndex'?incomingIndexPatch():'';
const raw=fs.readFileSync(snapshotPath,'utf8');
const fixtureSeed=JSON.parse(raw).world?.seed;
const fixtureMaterialVersion=JSON.parse(raw).world?.materialVersion;
assert.equal(fixtureSeed,77,'fixture root seed must be 77');
assert.equal(fixtureMaterialVersion,2,'fixture must be material v2');
const fixtureHash=crypto.createHash('sha256').update(raw).digest('hex').slice(0,16);

const LOGI_AUDIT=`globalThis.__logiAudit={buildingHasInputBuffer,buildingInputEntries,buildingInputStock,buildingInputIncoming,buildingInputRoom,buildingInputReady,buildingWantsInputSupply,buildingOutputFull,buildingGlobalInputAvailable,buildingCanTakeGlobalInput,productionJobOpen,productionJobStopped,productionTargets,jobLimit,millableGrain,flourBufferTarget,flourCommitted,gatherDiag:(b)=>({year,seasonIndex,seasonTime,left:forageLeft(b),stats:forageRangeStats(b),forestTrees:forestTrees(b).length})};`;

function dist(ax,az,bx,bz){return Math.hypot(ax-bx,az-bz)}

// Fixed site plan derived only from the frozen fixture (independent of arm and warehouse capacity).
function planSites(sim,api){
  const blds=sim.buildings.filter(b=>b&&!b.removed&&b.progress>=1);
  const hall=blds.find(b=>b.type==='hall');
  if(!hall)throw new Error('fixture hall missing');
  const wp=sim.experimentProbe;
  const targets=[];
  for(const b of blds){
    if(b.type==='lumber')targets.push({x:b.x,z:b.z,w:3,type:b.type});
    else if(b.type==='mine')targets.push({x:b.x,z:b.z,w:3,type:b.type});
    else if(b.type==='blacksmith')targets.push({x:b.x,z:b.z,w:2,type:b.type});
    else if(b.type==='woodcutter')targets.push({x:b.x,z:b.z,w:2,type:b.type});
  }
  if(!targets.length)throw new Error('fixture industrial targets missing');
  const others=blds.filter(b=>!['plot','gather'].includes(b.type));
  const whCandidates=api.sites('warehouse',200);
  let bestWh=null;
  for(const [x,z,rot] of whCandidates){
    const p=wp.findPath(hall.x,hall.z,x,z);
    if(!p||!p.length)continue;
    // Keep the experiment warehouse off the existing building perimeter so placement does not
    // pinch residential/service corridors (the 7,-4 site next to house#49 changed baseline work timing).
    let minClear=Infinity;
    for(const b of others)minClear=Math.min(minClear,dist(x,z,b.x,b.z));
    if(minClear<2.2)continue;
    let score=0;
    for(const t of targets)score+=t.w*dist(x,z,t.x,t.z);
    if(!bestWh||score<bestWh.score-1e-9||(Math.abs(score-bestWh.score)<1e-9&&(x<bestWh.x||(x===bestWh.x&&z<bestWh.z))))bestWh={x,z,rot:rot??0,score,minClear};
  }
  if(!bestWh)throw new Error('no reachable warehouse site');
  const watchCandidates=api.sites('watch',200);
  const pickWatches=[];
  for(const [x,z,rot] of watchCandidates){
    if(dist(x,z,bestWh.x,bestWh.z)<5)continue;
    const p=wp.findPath(hall.x,hall.z,x,z);
    if(!p||!p.length)continue;
    if(pickWatches.some(w=>dist(x,z,w.x,w.z)<5))continue;
    pickWatches.push({x,z,rot:rot??0,score:dist(x,z,bestWh.x,bestWh.z)});
  }
  pickWatches.sort((a,b)=>a.score-b.score||a.x-b.x||a.z-b.z);
  const watches=pickWatches.slice(0,2);
  if(watches.length<2)throw new Error('need two clear watch sites');
  return {warehouse:{x:bestWh.x,z:bestWh.z,rot:bestWh.rot,score:r2(bestWh.score),minClearance:r2(bestWh.minClear)},watches:watches.map(w=>({x:w.x,z:w.z,rot:w.rot})),targets:targets.map(t=>({type:t.type,x:t.x,z:t.z,w:t.w}))};
}

function makeExpProbe(simRef){
  const probe={dt:0,cat:{},whMax:0,whSum:0,whSamples:0,whNonZeroSec:0,watch:{}};
  const add=(o,k,v)=>{o[k]=(o[k]||0)+v};
  const catOf=(v,tok)=>{
    const l=v.lot, st=tok.state;
    if(l){
      if((l.kind==='wood'||l.kind==='ore')){
        if(l.dest)return 'industrial_input';
        if(!l.mill)return 'industrial_output';
      }
      return 'other';
    }
    if((st==='toSupply'||st==='toSite')&&v.job&&v.job.type&&v.job.type!=='warehouse')return 'construction';
    return 'other';
  };
  probe.wrapLedger=base=>{
    const bw=base.worldBegin.bind(base), bs=base.actorStart.bind(base), be=base.actorEnd.bind(base), bwe=base.worldEnd.bind(base);
    base.worldBegin=function(...a){probe.dt=Number(a[0])||0;return bw(...a)};
    base.actorStart=function(v,ready){
      const tok=bs(v,ready);
      tok._whCat=catOf(v,tok);
      tok._whLoaded=!!v.carry&&Number(v.carryAmount)>0&&(tok.state==='return'||tok.state==='toSite');
      tok._whHaul=tok.state==='toPickup'||tok.state==='toSupply'||tok.state==='return'||tok.state==='toSite';
      return tok;
    };
    base.actorEnd=function(v,tok,blocked,cancelled){
      const d=Math.hypot((Number(v.x)||0)-(Number(tok.x)||0),(Number(v.z)||0)-(Number(tok.z)||0));
      if(tok._whHaul){
        const c=probe.cat[tok._whCat]??={loadedDist:0,emptyDist:0,loadedSec:0,emptySec:0,loadedMotionSec:0,emptyMotionSec:0};
        if(tok._whLoaded){c.loadedSec+=probe.dt;if(d>1e-10){c.loadedDist+=d;c.loadedMotionSec+=probe.dt}}
        else{c.emptySec+=probe.dt;if(d>1e-10){c.emptyDist+=d;c.emptyMotionSec+=probe.dt}}
      }
      return be(v,tok,blocked,cancelled);
    };
    base.worldEnd=function(...a){
      const sim=simRef.sim;
      if(sim){
        const wp=sim.experimentProbe||simRef.fn&&simRef.wh;
        if(wp&&wp.warehouseCount){
          const ws=wp.warehouses();
          let tot=0;
          for(const w of ws)tot+=Number(w.total)||0;
          probe.whSum+=tot;probe.whSamples++;if(tot>probe.whMax)probe.whMax=tot;if(tot>1e-9)probe.whNonZeroSec+=probe.dt;
        }
        const f=simRef.fn;
        for(const b of sim.buildings){
          if(!b||b.type!=='watch'||b.removed)continue;
          const row=probe.watch[b.id]??={completedAt:null,pendingSec:0,noWorkerSec:0};
          if(b.progress>=1){if(row.completedAt==null)row.completedAt=sim.gameTime;}
          else{
            row.pendingSec+=probe.dt;
            const hadWorker=(b.workers&&b.workers.length>0)||(b.deliveryWorkers&&b.deliveryWorkers.length>0);
            if(!hadWorker)row.noWorkerSec+=probe.dt;
          }
        }
      }
      return bwe(...a);
    };
  };
  return probe;
}

function runArm(arm,plan){
  const phaseMs={boot:0,setup:0,advance:0,collect:0};
  let phaseT=Date.now();
  const markPhase=(k)=>{const now=Date.now();phaseMs[k]=now-phaseT;phaseT=now;};
  const capacity=arm==='baseline'?60:Number(arm.replace(/^wh/,''));
  assert.ok(arm==='baseline'||[30,60,90].includes(capacity),`unknown arm ${arm}`);
  const simRef={sim:null,fn:null};
  const probe=makeExpProbe(simRef);
  const baseLedger=makeLaborLedger();
  probe.wrapLedger(baseLedger);
  const buildingLedger=makeBuildingLaborLedger();
  buildingLedger.wrap(baseLedger);
  let sandboxRef=null;
  const patch=warehouseRuntimePatch({capacity})+'\n'+LOGI_AUDIT;
  const boot=bootGame(77,{tutorial:false,ledger:baseLedger,nativeRaw:raw,sourcePatch:(src,sb)=>{sandboxRef=sb;const w=warehouseSourcePatch(src);return optPatch?optPatch(w):w},experimentPatch:patch+optExperiment});
  const {api,sim}=boot;
  simRef.sim=sim;
  simRef.fn=sandboxRef.__logiAudit;
  simRef.wh=sim.experimentProbe;
  buildingLedger.attach(sim,sandboxRef.__logiAudit);
  markPhase('boot');
  const initial=api.observe();
  const log=[];
  const act=(a,label)=>{const r=api.execute(a);const o=api.observe();log.push({t:r2(o.time),ok:r.ok,label,action:a,error:r.error||''});assert.ok(r.ok,`${arm} action failed ${label}: ${JSON.stringify(r)}`);return r};
  // Same two watch sites first in every arm (initial stone 10 = exactly 2 * 5).
  for(let i=0;i<plan.watches.length;i++){
    const w=plan.watches[i];
    act({type:'build',building:'watch',x:w.x,z:w.z,rot:w.rot},`watch${i+1}`);
  }
  if(arm!=='baseline'){
    assert.ok(sim.canPlace('warehouse',plan.warehouse.x,plan.warehouse.z,plan.warehouse.rot),'planned warehouse site blocked after watch placement');
    sim.seedBuild('warehouse',plan.warehouse.x,plan.warehouse.z);
    assert.equal(sim.experimentProbe.warehouseCount(),1,'warehouse not seeded');
    log.push({t:r2(api.observe().time),ok:true,label:'warehouse-seeded-free',action:{type:'experiment-seedBuild',building:'warehouse',x:plan.warehouse.x,z:plan.warehouse.z,capacity}});
  }
  markPhase('setup');
  const start=api.observe();
  const horizon=start.time+years*360;
  let guard=0,t=start.time;
  // advance() already returns the authoritative rounded game time; calling observe()
  // only to read .time rebuilt the full GameAPI projection twice per step.
  while(t<horizon-1e-6){
    if(++guard>20000)throw new Error('experiment loop guard');
    const step=Math.min(DT,horizon-t);
    if(step>0){
      const r=api.advance(step);assert.ok(r.ok,`advance failed: ${JSON.stringify(r)}`);
      const nextT=r.result?.time;assert.ok(Number.isFinite(nextT),`advance returned no time: ${JSON.stringify(r)}`);
      t=nextT;
    }
  }
  markPhase('advance');
  buildingLedger.finish(sim);
  const lr=baseLedger.result();
  const buildingLabor=buildingLedger.summary();
  const flow=buildingLedger.flowSummary(sim);
  const final=api.observe();
  const wp=sim.experimentProbe;
  // Aggregate exact labor from labor-ledger periods + producer events.
  const roles={};
  for(const p of lr.periods)for(const [role,v] of Object.entries(p.byRole||{}))for(const k of ['work','walk','haul','wait','idle','other']){
    (roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0})[k]+=Number(v[k]||0);
  }
  const haulRole=(...keys)=>keys.reduce((s,k)=>s+Number(roles[k]?.haul||0),0);
  const production={};
  for(const e of lr.events||[])if(e.type==='drop'){
    const key=[e.role||'?',e.kind||'?',e.foodKind||''].filter(Boolean).join(':');
    production[key]=(production[key]||0)+Number(e.amount||0);
  }
  const shortage={};
  for(const type of ['blacksmith','woodcutter','mill','bakery','lumber','mine','gather']){
    const row=buildingLabor[type]; if(!row)continue;
    shortage[type]={lackingInput:r2(row.lackingInput||0),lackingInputWithWorker:r2(row.lackingInputWithWorker||0),lackingInputNoWorker:r2(row.lackingInputNoWorker||0)};
  }
  const stores=arm==='baseline'?[]:wp.warehouses().map(w=>({id:w.id,x:w.x,z:w.z,total:r2(w.total),wood:r2(w.storage.wood||0),ore:r2(w.storage.ore||0)}));
  const constructionWatches=Object.entries(probe.watch).map(([id,row])=>{const b=sim.buildings.find(x=>x.id===Number(id));return {id:Number(id),x:b?.x,z:b?.z,completedAt:row.completedAt==null?null:r2(row.completedAt),pendingSec:r2(row.pendingSec),noWorkerSec:r2(row.noWorkerSec),progress:r2(b?.progress??0)}});
  const result={
    arm,capacity:arm==='baseline'?null:capacity,horizon:r2(horizon),initial:{time:r2(start.time),pop:start.population?.count??null,food:r2(start.resources?.food),wood:r2(start.resources?.wood),ore:r2(start.resources?.ore),stone:r2(start.resources?.stone),tools:r2(start.resources?.tools)},
    actions:log,
    final:{time:r2(final.time),pop:final.population?.count??null,food:r2(final.resources?.food),wood:r2(final.resources?.wood),ore:r2(final.resources?.ore),stone:r2(final.resources?.stone),tools:r2(final.resources?.tools),firewood:r2(final.firewood?.housingStock),foodCap:r2(typeof sim.foodCap==='function'?sim.foodCap():sim.foodCap),grain:r2(final.resources?.foodTypes?.grain),bread:r2(final.resources?.foodTypes?.bread),flour:r2(final.resources?.flour),leather:r2(final.resources?.leather),foodTypes:final.resources?.foodTypes||null,productionTargets:sim.productionTargets?sim.productionTargets():null,buildingTypes:sim.buildings.filter(b=>b&&!b.removed).reduce((o,b)=>{o[b.type]=(o[b.type]||0)+1;return o},{}),centralWood:r2(wp.central('wood')),centralOre:r2(wp.central('ore')),totalWood:r2(wp.total('wood')),totalOre:r2(wp.total('ore')),warehouseWood:r2(wp.warehouseTotal('wood')),warehouseOre:r2(wp.warehouseTotal('ore')),buildings:final.buildings?.length??sim.buildings.filter(b=>b&&!b.removed).length},
    transportPersonSeconds:{industrialOutput:r2(haulRole('transport:lumber','transport:mine')),industrialInput:r2(haulRole('input:blacksmith','input:woodcutter')),constructionSupply:r2(haulRole('construction-supply:watch')),allHaul:r2(Object.values(roles).reduce((s,r)=>s+Number(r.haul||0),0)),byRole:Object.fromEntries(Object.entries(roles).map(([k,v])=>[k,{haul:r2(v.haul),walk:r2(v.walk),work:r2(v.work),wait:r2(v.wait),idle:r2(v.idle)}]))},
    transportDistance:probe.cat,
    shortage,
    production,
    warehouse:{capacity:arm==='baseline'?null:capacity,count:wp.warehouseCount(),finalStores:stores,stats:wp.stats(),sampledTotal:{max:r2(probe.whMax),avg:probe.whSamples?r2(probe.whSum/probe.whSamples):0,nonZeroSec:r2(probe.whNonZeroSec),samples:probe.whSamples}},
    constructionWatches,
    ledgerEvents:{byType:Object.fromEntries(Object.entries(lr.events.reduce((o,e)=>{o[e.type]=(o[e.type]||0)+1;return o},{}))),frost:lr.events.filter(e=>e.type==='frost').map(e=>({t:r2(e.t),lost:e.lost})).slice(0,20),drops:lr.events.filter(e=>e.type==='drop').length},
    flow,
    phaseMs:{...phaseMs}
  };
  markPhase('collect');
  result.phaseMs.collect=phaseMs.collect;
  result.phaseMs.total=Object.values(result.phaseMs).reduce((a,b)=>a+b,0);
  return result;
}

// One throwaway boot only to derive the deterministic fixed site plan from the fixture.
let plan;
{
  const simRef={sim:null,fn:null};
  const probe=makeExpProbe(simRef);
  const baseLedger=makeLaborLedger();probe.wrapLedger(baseLedger);
  const buildingLedger=makeBuildingLaborLedger();buildingLedger.wrap(baseLedger);
  let sandboxRef=null;
  const boot=bootGame(77,{tutorial:false,ledger:false,nativeRaw:raw,sourcePatch:(src,sb)=>{sandboxRef=sb;const w=warehouseSourcePatch(src);return optPatch?optPatch(w):w},experimentPatch:warehouseRuntimePatch({capacity:60})+'\n'+LOGI_AUDIT+optExperiment});
  simRef.sim=boot.sim;simRef.wh=boot.sim.experimentProbe;
  plan=planSites(boot.sim,boot.api);
}
const results=[];
for(const arm of arms){
  const t0=Date.now();
  const r=runArm(arm,plan);
  r.wallMs=Date.now()-t0;
  results.push(r);
  console.log(arm,JSON.stringify({ms:r.wallMs,phases:r.phaseMs,pop:r.final.pop,food:r.final.food,wood:r.final.wood,ore:r.final.ore,warehouseWood:r.final.warehouseWood,warehouseOre:r.final.warehouseOre,haul:r.transportPersonSeconds,pStores:r.warehouse.finalStores,stats:r.warehouse.stats,watches:r.constructionWatches.map(w=>({id:w.id,done:w.completedAt,pend:w.pendingSec}))}));
}
const report={meta:{fixture:snapshotPath,fixtureHash,seed:fixtureSeed,years,horizonSeconds:years*360,arms,opt:opt||null,planned:plan,note:'warehouse seeded free via sim.seedBuild to isolate storage-node logistics; price/capacity/persistence/demolition not final; production src unchanged'},results};
fs.writeFileSync(outPath,JSON.stringify(report,null,2));
console.log('wrote',outPath);
