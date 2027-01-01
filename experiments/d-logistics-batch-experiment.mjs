// Frozen D-economy logistics experiment runner. Modes: l0 baseline, l1/l2 merge-only probes,
// l3 production-side merge + bounded wait, l4 water-mill whole-batch supply request, l5 both.
// Gameplay variants are injected in memory only; src/ and the built HTML are never changed.
// Public GameAPI actions only, no resource injection. The runner also attaches the read-only
// building-labor-ledger observer and emits buildingLabor + actorFlow in each result.
//
// Canonical final observation (reproduces docs/building-labor-ledger-2027-01-01.md):
//   node build.mjs && node experiments/d-logistics-batch-experiment.mjs --preset=final --out=/tmp/building-labor-ledger-final.json > /tmp/building-labor-ledger-final.log
// High-storage/high-population follow-up (optional policy variant, same read-only observer):
//   node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=16 --modes=l0 --variant=storage --out=/tmp/storage16.json
// Frozen L0-L5 suite:
//   node build.mjs && node experiments/d-logistics-batch-experiment.mjs --seeds=77,23 --years=6 --modes=l0,l3,l4,l5 --radius=1.5 --wait=6 --cap=2 --out=/tmp/logi-exp-6y.json
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {logisticsBatchPatch} from './logistics-batch-patch.mjs';
import {prepareAccessPointSource,accessPointPatch} from './access-point-patch.mjs';
import {makeBuildingLaborLedger} from './building-labor-ledger.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const preset=param('preset')||'';
if(preset&&preset!=='final'){console.error(`unknown preset: ${preset} (available: final)`);process.exit(2)}
const finalPreset=preset==='final';
const seeds=(param('seeds')||(finalPreset?'77':'77,23')).split(',').map(Number);
const years=Number(param('years')||(finalPreset?6:5));
const outPath=param('out');
const modes=(param('modes')||(finalPreset?'l0,l3':'l0,l3,l4,l5')).split(',').map(x=>x.trim()).filter(Boolean);
const KNOWN_MODES=new Set(['l0','l1','l2','l3','l4','l5']);
if(!seeds.length||seeds.some(n=>!Number.isFinite(n))){console.error('invalid --seeds');process.exit(2)}
if(!(years>0)){console.error('invalid --years');process.exit(2)}
if(!modes.length||modes.some(m=>!KNOWN_MODES.has(m))){console.error(`unknown mode in --modes=${modes.join(',')} (available: l0,l1,l2,l3,l4,l5)`);process.exit(2)}
const radius=Number(param('radius')||1.5);
const waitSec=Number(param('wait')||6);
const cap=Number(param('cap')||2);
const variant=param('variant')||'baseline';
if(!['baseline','storage'].includes(variant)){console.error(`unknown variant: ${variant} (available: baseline, storage)`);process.exit(2)}
const placement=param('placement')||'first';
if(!['first','food','depot','food+depot'].includes(placement)){console.error(`unknown placement: ${placement} (available: first, food, depot, food+depot)`);process.exit(2)}
const schedule=param('schedule')||'threshold';
if(!['threshold','fixed'].includes(schedule)){console.error(`unknown schedule: ${schedule} (available: threshold, fixed)`);process.exit(2)}
const pressure=param('pressure')||'active';
if(!['active','delayed','never'].includes(pressure)){console.error(`unknown pressure: ${pressure} (available: active, delayed, never)`);process.exit(2)}
if(schedule==='fixed'&&pressure!=='active'){console.error('schedule=fixed requires pressure=active');process.exit(2)}
const depotCapRaw=param('depot-cap');
const depotCap=depotCapRaw==null?270:Number(depotCapRaw);
if(!Number.isFinite(depotCap)||depotCap<=0){console.error(`invalid depot-cap: ${depotCapRaw}`);process.exit(2)}
const supplySource=param('supply-source')||'first';
if(!['first','nearest'].includes(supplySource)){console.error(`unknown supply-source: ${supplySource} (available: first, nearest)`);process.exit(2)}
const roadCost=param('road-cost')||'legacy';
if(!['legacy','speed'].includes(roadCost)){console.error(`unknown road-cost: ${roadCost} (available: legacy, speed)`);process.exit(2)}
const accessMode=param('access-mode')||'off';
if(!['off','A','B','C','D'].includes(accessMode)){console.error(`unknown access-mode: ${accessMode} (available: off, A, B, C, D)`);process.exit(2)}
const millRotRaw=param('mill-rot');
const millRot=millRotRaw==null||millRotRaw==='auto'?null:Number(millRotRaw);
if(millRot!=null&&!(Number.isInteger(millRot)&&millRot>=0&&millRot<=3)){console.error(`invalid mill-rot: ${millRotRaw} (available: auto, 0..3)`);process.exit(2)}
const snapshotOut=param('snapshot-out')||null;
const DT=5;
const SAMPLE_STEP=1; // seconds for building-level demand/stop counters; labor uses exact leaf dt

const pct=(a,b)=>b>0?+(100*a/b).toFixed(2):0;
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:v;
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:v;
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
const quantile=(a,q)=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(q*(s.length-1)))]};
const add=(o,k,v)=>o[k]=(o[k]||0)+v;

function makeProbe(simRef){
 const probe={
  dt:0, nextSample:SAMPLE_STEP, lastSample:0,
  loadedHaulSec:0, emptyHaulSec:0, loadedHaulDist:0, emptyHaulDist:0, loadedMotionSec:0, emptyMotionSec:0,
  trips:[], constructionLoads:[], starvedTime:{}, starveCats:{}, waitEpisodes:[], openEpisodes:new Map(), openNoWorker:{}, outputFull:{}, targetMet:{}, gateBlocked:{}, globalShortage:{}, stockAvailableStarved:{}, openNoWorkerTotal:0,
  wrapLedger(base){
   const bw=base.worldBegin.bind(base), bs=base.actorStart.bind(base), be=base.actorEnd.bind(base), bwe=base.worldEnd.bind(base);
   base.worldBegin=function(...a){probe.dt=a[0];return bw(...a)};
   base.actorStart=function(v,ready){const tok=bs(v,ready);tok._loadedHaul=!!v.carry&&Number(v.carryAmount)>0&&(tok.state==='return'||tok.state==='toSite');tok._startState=tok.state;return tok};
   base.actorEnd=function(v,tok,blocked,cancelled){
    const d=Math.hypot((Number(v.x)||0)-(Number(tok.x)||0),(Number(v.z)||0)-(Number(tok.z)||0));
    const st=tok.state;
    if(st==='toPickup'||st==='toSupply'){probe.emptyHaulSec+=probe.dt;if(d>1e-10){probe.emptyHaulDist+=d;probe.emptyMotionSec+=probe.dt}}
    else if(st==='return'||st==='toSite'){
      if(tok._loadedHaul){probe.loadedHaulSec+=probe.dt;if(d>1e-10){probe.loadedHaulDist+=d;probe.loadedMotionSec+=probe.dt}}
      else{probe.emptyHaulSec+=probe.dt;if(d>1e-10){probe.emptyHaulDist+=d;probe.emptyMotionSec+=probe.dt}}
    }
    const now=v.state||'none';
    if(tok._startState!==now){
      if(tok._startState==='toSupply'&&now==='toSite'&&Number(v.carryAmount)>0)
        probe.constructionLoads.push({t:r2(simRef.sim.gameTime),amount:Number(v.carryAmount),kind:v.carry||'wood'});
    }
    return be(v,tok,blocked,cancelled);
   };
   base.worldEnd=function(...a){
    const sim=simRef.sim, t=sim.gameTime;
    if(t+1e-9>=probe.nextSample){
      const step=Math.max(0,t-probe.lastSample);
      if(step>0)probe.sampleBuildings(sim,step);
      probe.lastSample=t;
      probe.nextSample=Math.floor(t/SAMPLE_STEP+1e-9)*SAMPLE_STEP+SAMPLE_STEP;
    }
    return bwe(...a);
   };
  },
  sampleBuildings(sim,dt){
   const fn=simRef.fn; if(!fn)return;
   for(const b of sim.buildings){
    if(!b||b.removed||!(b.progress>=1)||b.active===false)continue;
    if((b.staffLimit??1)<=0)continue;
    if(fn.buildingHasInputBuffer&&!fn.buildingHasInputBuffer(b))continue;
    const wants=!!fn.buildingWantsInputSupply(b);
    const outFull=!!fn.buildingOutputFull(b);
    if(outFull)add(probe.outputFull,b.type,dt);
    const limit=typeof fn.jobLimit==='function'?fn.jobLimit(b):1;
    const open=!!fn.productionJobOpen(b)&&(Number.isFinite(limit)?limit>0:true);
    if(open){
      const assigned=sim.villagers.some(v=>v.job===b&&(v.state==='working'||v.state==='toWork'));
      if(!assigned){probe.openNoWorkerTotal+=dt;add(probe.openNoWorker,b.type,dt)}
    }
    if(b.type==='mill'){
      const key='grain',id=b.id+':'+key;
      const local=Number(b.millGrain)||0;
      const incoming=sim.groundLots.reduce((n,l)=>n+(l.mill===b?Number(l.amount)||0:0),0);
      const millWant=(fn.flourBufferTarget?fn.flourBufferTarget():0)>(fn.flourCommitted?fn.flourCommitted():0)+1e-7;
      if(!millWant){probe.openEpisodes.delete(id);continue}
      const need=1;
      if(local+incoming+1e-9>=need){
        const ep=probe.openEpisodes.get(id);if(ep){probe.waitEpisodes.push({buildingId:b.id,type:b.type,key,duration:tNow(sim)-ep.start,start:ep.start});probe.openEpisodes.delete(id)}
        continue;
      }
      const globalAvail=(fn.millableGrain?fn.millableGrain():0)+1e-9>=need;
      const room=12-local-incoming;
      let cat=!globalAvail?'global_unavailable':incoming>0?'in_transit':room<need?'room_blocked':'global_available_not_claimed';
      add(probe.starvedTime,b.type+':'+key,dt);add(probe.starveCats,cat,dt);
      if(cat==='global_unavailable')add(probe.globalShortage,key,dt);
      if(globalAvail)add(probe.stockAvailableStarved,b.type+':'+key,dt);
      if(!probe.openEpisodes.has(id))probe.openEpisodes.set(id,{start:tNow(sim),type:b.type,key});
      continue;
    }
    if(!wants){
      for(const e of fn.buildingInputEntries(b.type))probe.openEpisodes.delete(b.id+':'+e.key);
      continue;
    }
    for(const e of fn.buildingInputEntries(b.type)){
      const need=Number(e.need||e.batch||1), key=e.key;
      const local=Number(fn.buildingInputStock(b,key))||0;
      const incoming=Number(fn.buildingInputIncoming(b,key))||0;
      const id=b.id+':'+key;
      const starved=local+1e-9<need;
      if(!starved){
        const ep=probe.openEpisodes.get(id);
        if(ep){probe.waitEpisodes.push({buildingId:b.id,type:b.type,key,duration:tNow(sim)-ep.start,start:ep.start});probe.openEpisodes.delete(id)}
        continue;
      }
      const globalAvail=!!fn.buildingGlobalInputAvailable(key,need);
      const canTake=!!fn.buildingCanTakeGlobalInput(b,key,need);
      const room=Number(fn.buildingInputRoom(b,key))||0;
      let cat;
      if(!globalAvail)cat='global_unavailable';
      else if(!canTake)cat='gate_blocked';
      else if(incoming>0)cat='in_transit';
      else if(room<need)cat='room_blocked';
      else cat='global_available_not_claimed';
      add(probe.starvedTime,b.type+':'+key,dt);
      add(probe.starveCats,cat,dt);
      if(cat==='global_unavailable')add(probe.globalShortage,key,dt);
      if(cat==='gate_blocked')add(probe.gateBlocked,key,dt);
      if(globalAvail&&canTake)add(probe.stockAvailableStarved,b.type+':'+key,dt);
      if(!probe.openEpisodes.has(id))probe.openEpisodes.set(id,{start:tNow(sim),type:b.type,key});
    }
   }
  },
  finish(sim){
   const t=tNow(sim);
   for(const [id,ep] of probe.openEpisodes){
    probe.waitEpisodes.push({buildingId:Number(id.split(':')[0]),type:ep.type,key:ep.key,duration:t-ep.start,start:ep.start,openAtEnd:true});
   }
   probe.openEpisodes.clear();
  }
 };
 return probe;
}
function tNow(sim){return Number(sim.gameTime)||0}


function makePrecheck(){
 const drops=[],claims=new Map(); let installed=false;
 const hooks={
  drop(v,b,kind,amount,l,t){
   drops.push({id:l.id,t:Number(t),x:Number(l.x),z:Number(l.z),source:l.source||null,kind:l.kind,foodKind:l.foodKind||null,amount:Number(l.amount)||0,buildingId:b?.id??null,producerId:v?.id??null,dest:l.dest?l.dest.type:null,mill:!!l.mill});
  },
  claim(v,l,t){
   if(!claims.has(l.id))claims.set(l.id,{t:Number(t),actorId:v?.id??null});
  }
 };
 return {
  install(sb){
   if(installed)return;installed=true;
   if(typeof sb.__installLogiPrecheck!=='function')throw Error('precheck installer missing');
   sb.__installLogiPrecheck(hooks);
  },
  summary(){
   const output=drops.filter(d=>d.amount>1e-8&&!d.dest&&!d.mill);
   const keyOf=d=>d.kind+(d.foodKind?':'+d.foodKind:'');
   const food=output.filter(d=>d.kind==='food');
   const selfHaul=output.filter(d=>{const c=claims.get(d.id);return c&&c.actorId===d.producerId&&c.t-d.t<=0.06}).length;
   const byKey={},bySource={};
   for(const d of output){const k=keyOf(d);const r=byKey[k]??={drops:0,units:0,amounts:[]};r.drops++;r.units+=d.amount;r.amounts.push(d.amount);
    const sk=(d.source||'none')+'|'+k;const sr=bySource[sk]??={drops:0,units:0,amounts:[]};sr.drops++;sr.units+=d.amount;sr.amounts.push(d.amount)}
   const fmt=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,{drops:v.drops,units:r2(v.units),avgAmount:r3(v.units/v.drops),maxAmount:r3(Math.max(...v.amounts))}]));
   // Same-cell duplicate share (any earlier output drop at exact coords).
   const cells=new Map();let sameCell=0;
   for(const d of output){const key=keyOf(d)+'|'+(d.source||'')+'|'+d.x.toFixed(2)+','+d.z.toFixed(2);if(cells.has(key))sameCell++;cells.set(key,(cells.get(key)||0)+1)}
   function mergeSim(list,R,windowSec,cap){
    const arr=[...list].sort((a,b)=>a.t-b.t);const batches=[];
    for(const d of arr){
     const key=keyOf(d)+'|'+(d.source||'');
     let best=null,bd=Infinity;
     for(const b of batches){
      if(b.key!==key||b.count>=cap||d.t-b.lastT>windowSec+1e-9)continue;
      const dist=Math.hypot(d.x-b.x,d.z-b.z);
      if(dist<=R+1e-9&&dist<bd){best=b;bd=dist}
     }
     if(best){best.count++;best.units+=d.amount;best.lastT=d.t}
     else batches.push({key,x:d.x,z:d.z,firstT:d.t,lastT:d.t,count:1,units:d.amount});
    }
    const waits=batches.map(b=>b.lastT-b.firstT);
    const n=arr.length,b=batches.length;
    return {drops:n,batches:b,savedTrips:n-b,savedPct:pct(n-b,n),avgFirstWaitSec:r2(avg(waits)),p90FirstWaitSec:r2(quantile(waits,.9)),maxFirstWaitSec:r2(Math.max(0,...waits))};
   }
   const sims={};
   for(const [label,list] of [['food',food],['allOutput',output]]){
    sims[label]={};
    for(const R of [0.75,1.5,3.0])for(const W of [0,3,6,10]){
     sims[label][`r${R}_w${W}_cap2`]=mergeSim(list,R,W,2);
     sims[label][`r${R}_w${W}_cap4`]=mergeSim(list,R,W,4);
    }
   }
   return {
    definition:'Offline geometry/timing feasibility only from actual drop coordinates/times on disk lots (excludes dest/mill supply lots). Merge simulation is an upper-bound greedy window model, not a live rule change.',
    outputDrops:output.length,foodDrops:food.length,sameCellDuplicateDrops:sameCell,sameCellDuplicatePct:pct(sameCell,output.length),
    selfHauledImmediately:selfHaul,selfHauledPct:pct(selfHaul,output.length),claims:claims.size,
    byKey:fmt(byKey),bySource:fmt(bySource),mergeSimulations:sims
   };
  }
 };
}

function buildPolicy(api, opts={}){
 const storageVariant=opts.variant==='storage';
 const millRotOverride=opts.millRot??null;
 const storagePlacement=opts.placement||'first';
 const storageSchedule=opts.schedule||'threshold';
 const storagePressure=opts.pressure||'active';
 const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:v;
 const storageStats={samples:0,maxUtil:0,avgUtil:0,timeAt80:0,timeAt90:0,timeFull:0,minCap:Infinity,finalCap:0,observSec:0,sumUtilT:0,lastT:null};
 const log=[];let rejects=0,opened=false,nextFellAt=-99,nextQuarryAt=-99;
 const act=(a,reason)=>{const r=api.execute(a);const o=api.observe();log.push({t:r2(o.time),ok:r.ok,reason,action:a,error:r.error||''});if(!r.ok)rejects++;return r.ok};
 const done=(o,t)=>o.buildings.filter(b=>b.type===t&&b.complete).length;
 const pend=(o,t)=>o.buildings.filter(b=>b.type===t&&!b.complete).length;
 const legal=()=>api.legalActions({sites:false}).actions;
 const hasPending=o=>o.buildings.some(b=>!b.complete);
 function buildType(o,type,reason){
  const row=legal().find(a=>a.type==='build'&&a.building===type);if(!row?.allowed)return false;
  if(type==='gather'){
   const spots=api.sites('gather',24);let best=null;
   for(const s of spots){let cap=0;try{cap=api.explain({building:'gather',x:s[0],z:s[1],rot:s[2]}).building?.forage?.seasonCapacity||0}catch{}const existing=o.buildings.filter(b=>b.type==='gather');const sep=Math.min(99,...existing.map(b=>Math.hypot(b.x-s[0],b.z-s[1])));const score=cap+Math.min(sep,8)*2;if(!best||score>best.score)best={s,score,cap,sep}}
   if(!best)return false;const [x,z,rot]=best.s;return act({type:'build',building:type,x,z,rot:rot??0},reason+` cap${r2(best.cap)} sep${r2(best.sep)}`);
  }
  let s=api.sites(type,1)[0];if(!s)return false;
  if((type==='granary'||type==='barn')&&storagePlacement!=='first'){
   const cands=api.sites(type,32), src=[];
   for(const b of o.buildings){if(!b.complete)continue;const w=b.type==='gather'?4:b.type==='plot'?1:b.type==='farm'?2:(b.type==='mill'||b.type==='bakery')?2:0;if(w>0)src.push({x:b.x,z:b.z,w})}
   const hall=o.buildings.find(b=>b.type==='hall'&&b.complete), hx=hall?hall.x:0, hz=hall?hall.z:0, sw=src.reduce((n,a)=>n+a.w,0);
   if(cands.length){
    const score=q=>{
     const food=sw>0?src.reduce((n,a)=>n+a.w*Math.hypot(q[0]-a.x,q[1]-a.z),0)/sw:0;
     const dep=Math.hypot(q[0]-hx,q[1]-hz);
     return storagePlacement==='food'?food:storagePlacement==='depot'?dep:0.7*food+0.3*dep;
    };
    s=[...cands].sort((a,b)=>score(a)-score(b))[0];
   }
  }
  const rot=(type==='mill'&&millRotOverride!=null)?millRotOverride:(s[2]??0);
  return act({type:'build',building:type,x:s[0],z:s[1],rot},reason+(type==='mill'&&millRotOverride!=null?` rot${rot}`:'')+(storagePlacement!=='first'&&(type==='granary'||type==='barn')?` site[${s[0]},${s[1]}]`:''));
 }
 function addPlots(o,n,reason){
  const spots=api.sites('plot',n);if(!spots.length)return false;
  return act({type:'buildArea',building:'plot',cells:spots.map(([x,z])=>({x,z})),rot:0},reason+` +${spots.length}`);
 }
 function queueClear(tool,n,reason){
  const o=api.observe();
  const row=legal().find(a=>a.type==='clearCells'&&a.tool===tool);if(!row?.allowed)return false;
  const sites=api.clearingSites(tool,n).filter(c=>c&&(c.wood||c.stone));if(!sites.length)return false;
  const ok=act({type:'clearCells',tool,cells:sites.map(({x,z})=>({x,z}))},reason);
  if(ok){if(tool==='fell')nextFellAt=o.time+12;else nextQuarryAt=o.time+12}
  return ok;
 }
 function step(){
  const o=api.observe();if(o.time>=years*360-1e-6)return false;
  if(storageVariant&&o.storage){
   const st=o.storage, u=Number(st.utilization)||0, dt=storageStats.lastT==null?0:Math.max(0,o.time-storageStats.lastT);
   storageStats.samples++;storageStats.maxUtil=Math.max(storageStats.maxUtil,u);storageStats.minCap=Math.min(storageStats.minCap,Number(st.cap)||Infinity);storageStats.finalCap=Number(st.cap)||0;storageStats.lastT=o.time;
   if(dt>0){storageStats.observSec+=dt;storageStats.sumUtilT+=u*dt;if(u>=0.8)storageStats.timeAt80+=dt;if(u>=0.9)storageStats.timeAt90+=dt;if(u>=0.999)storageStats.timeFull+=dt;}
  }
  if(!opened){opened=true;buildType(o,'gather','开局：免费采集营地');queueClear('fell',1,'开局：砍1棵备木');return true}
  const wood=Number(o.resources.wood)||0,food=Number(o.resources.food)||0,stone=Number(o.resources.stone)||0;
  const pop=o.population.count,cap=o.population.cap;
  const pending=hasPending(o);
  const plots=done(o,'plot')+pend(o,'plot');
  const millDone=done(o,'mill')>=1,bakeryDone=done(o,'bakery')>=1,chainDone=millDone&&bakeryDone;
  // Keep starter production alive.
  if(done(o,'gather')+pend(o,'gather')===0){if(buildType(o,'gather','补采集营地'))return true}
  // Small clearing batches only while nobody is building; a cooldown prevents clear-job pileups
  // that would pull every hand away from gathering and hauling.
  if(!pending&&done(o,'gather')>=1&&o.labor.idle>=1){
   const fellTarget=chainDone?40:52,quarryTarget=14;
   if(wood<fellTarget&&o.time>=nextFellAt){if(queueClear('fell',1,`备木 现${r2(wood)} 目标${fellTarget}`))return true}
   if(food>=10&&stone<quarryTarget&&o.time>=nextQuarryAt){if(queueClear('quarry',1,`备石 现${r2(stone)} 目标${quarryTarget}`))return true}
  }
  // Bootstrap order: early spring plots first (first harvest is the only way one gather camp
  // can feed 5 people), then woodcutter/first house/first lumber/second house/second lumber,
  // then save for mill (20w/8s) -> bakery (30w/12s) -> growth/industry.
  const houses=done(o,'house')+pend(o,'house');
  const lumbers=done(o,'lumber')+pend(o,'lumber');
  const targetPlots=storageVariant?(chainDone?(pop>=24?32:pop>=16?28:pop>=10?24:16):(pop>=8?12:8)):(chainDone?(pop>=8?20:16):(pop>=8?12:8));
  if(plots<targetPlots&&wood>=1&&!pending&&o.time<years*360-180&&(plots<6||done(o,'woodcutter')>=1)){
   const room=Math.min(targetPlots-plots,Math.max(1,Math.floor(wood/(plots<6?1:2))),plots<6?4:3);
   if(room>0){if(addPlots(o,room,`扩田到${targetPlots}`))return true}
  }
  if(done(o,'gather')+pend(o,'gather')<2&&wood>=3&&!pending&&plots>=3&&(o.labor.idle>=1||pop>=5)){if(buildType(o,'gather','第二采集营地 稳口粮'))return true}
  if(done(o,'woodcutter')+pend(o,'woodcutter')===0&&wood>=4&&!pending&&plots>=6){if(buildType(o,'woodcutter','劈柴场 备冬柴'))return true}
  if(houses<1&&wood>=7&&!pending&&plots>=6&&food>=8){if(buildType(o,'house','民居1 扩床位'))return true}
  if(lumbers<((chainDone&&pop>=8)?3:2)&&wood>=4&&!pending&&plots>=6&&(o.labor.idle>=1||pop>=8)){if(buildType(o,'lumber','护林小屋 补木材'))return true}
  if(houses<2&&wood>=7&&!pending&&plots>=6&&food>=8){if(buildType(o,'house','民居2 扩床位'))return true}
  if(!millDone&&done(o,'mill')+pend(o,'mill')===0&&pop>=5&&houses>=1&&wood>=20&&stone>=8&&food>=15&&!pending){
   if(buildType(o,'mill','审计刺激：水磨'))return true;
  }
  if(millDone&&!bakeryDone&&done(o,'bakery')+pend(o,'bakery')===0&&pop>=5&&wood>=30&&stone>=12&&food>=15&&!pending){
   if(buildType(o,'bakery','审计刺激：面包房'))return true;
  }
  if(chainDone){
   // Growth and second gather after the processing chain is online.
   const houseTarget=storageVariant?(o.year>=8?9:o.year>=6?8:o.year>=4?7:o.year>=2?Math.min(5,1+o.year):2):(o.year>=4?5:o.year>=2?Math.min(5,1+o.year):2);
   const holdForTools=pop>=11&&(done(o,'mine')===0||done(o,'blacksmith')===0);
   if(!holdForTools&&houses<houseTarget&&!pending&&wood>=7&&food>=18){if(buildType(o,'house',`民居 ${houses+1} pop${pop}/${cap}`))return true}
   if(pop>=8&&done(o,'gather')+pend(o,'gather')<(storageVariant&&pop>=16?3:2)&&wood>=3&&food>=15&&!pending&&o.labor.idle>=1){if(buildType(o,'gather','第二采集营地'))return true}
   if(!pending&&food>=18){
    if(done(o,'mine')+pend(o,'mine')===0&&wood>=10&&stone>=10){if(buildType(o,'mine','审计刺激：补矿场'))return true}
    else if(done(o,'mine')>=1&&done(o,'blacksmith')+pend(o,'blacksmith')===0&&wood>=15&&stone>=10){if(buildType(o,'blacksmith','审计刺激：补铁匠铺'))return true}
   }
   if(storageVariant&&storagePressure!=='never'){
    const storageUtil=Number(o.storage?.utilization)||0;
    const granaries=done(o,'granary')+pend(o,'granary'), barns=done(o,'barn')+pend(o,'barn');
    if(storageSchedule==='fixed'){
     // Placement isolation: storage additions follow a clock, not utilization feedback.
     const gLimit=o.time>=2400?2:o.time>=1800?1:0;
     const bLimit=o.time>=4500?4:o.time>=4200?3:o.time>=3900?2:o.time>=3600?1:0;
     if(granaries<gLimit&&!pending){if(buildType(o,'granary',`固定排程：补粮仓 ${granaries+1}/${gLimit}`))return true}
     if(barns<bLimit&&!pending){if(buildType(o,'barn',`固定排程：补仓库 ${barns+1}/${bLimit}`))return true}
    }else{
     const gThr=storagePressure==='delayed'?0.90:0.50;
     const bThr=storagePressure==='delayed'?0.90:0.55;
     const tag=storagePressure==='delayed'?'延迟扩容压力：':'高仓储实验：';
     if(storageUtil>=gThr&&granaries<2&&!pending){if(buildType(o,'granary',tag+'补粮仓'))return true}
     if(storageUtil>=bThr&&barns<4&&!pending){if(buildType(o,'barn',tag+'补仓库'))return true}
    }
   }else if(!storageVariant&&o.storage.utilization>=0.78&&done(o,'granary')+pend(o,'granary')===0&&wood>=20&&!pending){if(buildType(o,'granary','仓容紧张补粮仓'))return true}
  }
  return false;
 }
 const finishStats=()=>{if(!storageVariant)return null;return {...storageStats,avgUtil:storageStats.observSec>0?r2(storageStats.sumUtilT/storageStats.observSec):0,maxUtil:r2(storageStats.maxUtil),timeAt80:r2(storageStats.timeAt80),timeAt90:r2(storageStats.timeAt90),timeFull:r2(storageStats.timeFull),minCap:Number.isFinite(storageStats.minCap)?storageStats.minCap:null}};
 return {step,get log(){return log},get rejects(){return rejects},get opened(){return opened},get storageStats(){return finishStats()}};
}
function runAudit(seed,mode,variant='baseline',depotCapOverride=270,supplySourceOverride='first',roadCostOverride='legacy',accessModeOverride='off',millRotOverride=null,snapshotOut=null){
 const baseLedger=makeLaborLedger();
 const simRef={sim:null,fn:null};
 const probe=makeProbe(simRef);
 const buildingLedger=makeBuildingLaborLedger();
 probe.wrapLedger(baseLedger);
 buildingLedger.wrap(baseLedger);
 let sandboxRef=null;
 const boot=bootGame(seed,{
  ledger:baseLedger,tutorial:false,
  sourcePatch(src,sb){sandboxRef=sb;if(depotCapOverride!==270){const anchor='const depotFoodCapacity=270;';if(!src.includes(anchor))throw new Error('depotFoodCapacity anchor missing');src=src.replace(anchor,`const depotFoodCapacity=${depotCapOverride};`)}
   if(supplySourceOverride!=='first'){
    sb.__expSupplySource=supplySourceOverride;
    const flourAnchor=`  if (key === 'flour') {\n    for (const candidate of [null, ...granaries()]) {\n      if (storedFlour(candidate) + 1e-9 < amount) continue;\n      const ap = candidate ? buildingApproach(candidate, v) : stockpileApproach(v);\n      if (ap) { source = ap; store = candidate; break; }\n    }\n  }`;
    const flourRepl=`  if (key === 'flour') {\n    const candidates = [null, ...granaries()];\n    if (globalThis.__expSupplySource === 'nearest') {\n      let best = null;\n      for (const candidate of candidates) {\n        if (storedFlour(candidate) + 1e-9 < amount) continue;\n        const ap = candidate ? buildingApproach(candidate, v) : stockpileApproach(v);\n        if (!ap) continue;\n        const destAp = buildingApproach(b, { x: ap.x, z: ap.z });\n        if (!destAp) continue;\n        const total = ap.pathCost + destAp.pathCost;\n        if (!best || total < best.total) best = { candidate, ap, total };\n      }\n      if (best) { source = best.ap; store = best.candidate; }\n    } else {\n      for (const candidate of candidates) {\n        if (storedFlour(candidate) + 1e-9 < amount) continue;\n        const ap = candidate ? buildingApproach(candidate, v) : stockpileApproach(v);\n        if (ap) { source = ap; store = candidate; break; }\n      }\n    }\n  }`;
    if(!src.includes(flourAnchor))throw new Error('flour supply anchor missing');
    src=src.replace(flourAnchor,flourRepl,1);
    const grainAnchor=`  for(const store of [null,...granaries()]){\n   const available=Math.min(storedFood(store),millableGrain());\n   const amount=Math.min(GRAIN_PROCESS.waterBatch,room,need,available);\n   if(amount<1e-8)continue;\n   const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});\n   if(!source)continue;\n   const lot={id:groundLotId(),x:source.x,z:source.z,kind:'rawGrain',foodKind:'grain',amount,since:gameTime-.75,mill};\n   if(!reserveLot(v,lot,source.path))continue;\n   const took=p2.food.consumeKind('grain',amount,store);\n   if(took<amount-1e-9){\n    // 理论上只有并发变化才会到这里：把已创建批次的误差扣回，不制造原粮。\n    lot.amount=Math.max(0,took);\n    if(!(lot.amount>1e-8)){groundLots.splice(groundLots.indexOf(lot),1);leaveLot(v);return false;}\n   }\n   groundLots.push(lot);\n   syncDrops();\n   return true;\n  }`;
    const grainRepl=`  const stores=[null,...granaries()];\n  let pick=null;\n  if(globalThis.__expSupplySource === 'nearest'){\n   for(const store of stores){\n    const available=Math.min(storedFood(store),millableGrain());\n    const amount=Math.min(GRAIN_PROCESS.waterBatch,room,need,available);\n    if(amount<1e-8)continue;\n    const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});\n    if(!source)continue;\n    const destAp=buildingApproach(mill,{x:source.x,z:source.z});\n    if(!destAp)continue;\n    const total=source.pathCost+destAp.pathCost;\n    if(!pick||total<pick.total)pick={store,amount,source,total};\n   }\n  }else{\n   for(const store of stores){\n    const available=Math.min(storedFood(store),millableGrain());\n    const amount=Math.min(GRAIN_PROCESS.waterBatch,room,need,available);\n    if(amount<1e-8)continue;\n    const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});\n    if(!source)continue;\n    pick={store,amount,source};break;\n   }\n  }\n  if(pick){\n   const {store,amount,source}=pick;\n   const lot={id:groundLotId(),x:source.x,z:source.z,kind:'rawGrain',foodKind:'grain',amount,since:gameTime-.75,mill};\n   if(!reserveLot(v,lot,source.path))return false;\n   const took=p2.food.consumeKind('grain',amount,store);\n   if(took<amount-1e-9){\n    lot.amount=Math.max(0,took);\n    if(!(lot.amount>1e-8)){groundLots.splice(groundLots.indexOf(lot),1);leaveLot(v);return false;}\n   }\n   groundLots.push(lot);\n   syncDrops();\n   return true;\n  }`;
    if(!src.includes(grainAnchor))throw new Error('rawGrain supply anchor missing');
    src=src.replace(grainAnchor,grainRepl,1);
   }
   if(accessModeOverride!=='off')src=prepareAccessPointSource(src,sb,{mode:accessModeOverride});
   if(roadCostOverride!=='legacy'){
    const roadAnchor='return buildingDefs[t.build?.type]?.walkCost??(t.road?(t.roadStone?STONE_ROAD_TRAVEL_COST:.82):1);';
    if(!src.includes(roadAnchor))throw new Error('road cost anchor missing');
    src=src.replace(roadAnchor,'return buildingDefs[t.build?.type]?.walkCost??(t.road?(t.roadStone?STONE_ROAD_TRAVEL_COST:(1/ROAD_SPEED_MULT)):1);',1);
    const heurAnchor='const hStep=hasStoneRoad?STONE_ROAD_TRAVEL_COST:.82;';
    if(!src.includes(heurAnchor))throw new Error('A* heuristic anchor missing');
    src=src.replace(heurAnchor,'const hStep=hasStoneRoad?STONE_ROAD_TRAVEL_COST:(1/ROAD_SPEED_MULT);',1);
   }
   return src},
  experimentPatch:`globalThis.__logiAudit={buildingHasInputBuffer,buildingInputEntries,buildingInputStock,buildingInputIncoming,buildingInputRoom,buildingInputReady,buildingWantsInputSupply,buildingOutputFull,buildingGlobalInputAvailable,buildingCanTakeGlobalInput,productionJobOpen,productionJobStopped,productionTargets,jobLimit,millableGrain,flourBufferTarget,flourCommitted,gatherDiag:(b)=>({year,seasonIndex,seasonTime,left:forageLeft(b),stats:forageRangeStats(b),forestTrees:forestTrees(b).length})};
` + logisticsBatchPatch({mode,radius,waitSec,cap}) + accessPointPatch({mode:accessModeOverride})
 });
 const {api,sim}=boot;
 simRef.sim=sim;simRef.fn=sandboxRef.__logiAudit;
 buildingLedger.attach(sim,sandboxRef.__logiAudit);
 const initial=api.observe();
 const policy=buildPolicy(api,{variant,placement,schedule,pressure,millRot:millRotOverride});
 const horizon=years*360;
 let guard=0;
 while(api.observe().time<horizon-1e-6){
  if(++guard>20000)throw Error('policy loop guard');
  policy.step();
  const t=api.observe().time;const step=Math.min(DT,horizon-t);
  if(step>0){const r=api.advance(step);assert.ok(r.ok,`advance failed: ${JSON.stringify(r)}`);}
 }
 probe.finish(sim);
 buildingLedger.finish(sim);
 const buildingLabor=buildingLedger.summary();
 const actorFlow=buildingLedger.flowSummary(sim);
 const lr=baseLedger.result();
 const final=api.observe();
 if(snapshotOut){
  const saved=sim.save();
  if(!saved)throw new Error('snapshot save failed');
  fs.mkdirSync(new URL('.', 'file://'+snapshotOut).pathname||'.',{recursive:true});
  fs.writeFileSync(snapshotOut,sim.savedRaw);
 }
 // Aggregate exact labor person-time.
 const acc={work:0,walk:0,haul:0,wait:0,idle:0,other:0,popSeconds:0,readySeconds:0};const roleAcc={};
 for(const p of lr.periods){
  for(const k of Object.keys(acc)){if(k==='popSeconds')acc[k]+=p.populationSeconds||0;else if(k==='readySeconds')acc[k]+=p.readySeconds||0;else acc[k]+=p.counts[k]||0}
  for(const [role,v] of Object.entries(p.byRole)){const row=roleAcc[role]??=( {work:0,walk:0,haul:0,wait:0,idle:0,other:0} );for(const k of Object.keys(row))row[k]+=v[k]||0}
 }
 const haulByRole={};
 for(const [role,v] of Object.entries(roleAcc)){if(v.haul>0)haulByRole[role]=r2(v.haul)}
 const inputHaul=Object.entries(haulByRole).filter(([k])=>k.startsWith('input:')).reduce((s,[,v])=>s+v,0);
 const outputHaul=Object.entries(haulByRole).filter(([k])=>k.startsWith('transport:')).reduce((s,[,v])=>s+v,0);
 const constructionHaul=Object.entries(haulByRole).filter(([k])=>k.startsWith('construction-supply:')).reduce((s,[,v])=>s+v,0);
 const otherHaul=Math.max(0,acc.haul-inputHaul-outputHaul-constructionHaul);
 const seasonLabor={};
 for(const p of lr.periods){const s=seasonLabor[p.season]??={pop:0,ready:0,haul:0,input:0,output:0,construction:0,work:0,idle:0};
  s.pop+=p.populationSeconds;s.ready+=p.readySeconds;s.haul+=p.counts.haul||0;s.work+=p.counts.work||0;s.idle+=p.counts.idle||0;
  for(const [role,v] of Object.entries(p.byRole)){if(role.startsWith('input:'))s.input+=v.haul||0;else if(role.startsWith('transport:'))s.output+=v.haul||0;else if(role.startsWith('construction-supply:'))s.construction+=v.haul||0}
 }
 // Delivery trips and output latency from actual ledger events.
 const drops=new Map(),deliveries=[];
 for(const e of lr.events){
  if(e.type==='drop')drops.set(e.lotId,e);
  if(e.type==='delivery')deliveries.push(e);
 }
 const deliveredMatched=[];
 const byKind={},byDest={},bySource={},latencies={};
 for(const d of deliveries){
  const drop=drops.get(d.id);const amount=Number(d.amount)||0;const rawKind=d.kind||'unknown';const kind=rawKind==='food'&&d.foodKind?'food:'+d.foodKind:rawKind;
  const key=kind+'|'+(d.destType||d.millId?'mill-in':'storage-or-drop');
  const krow=byKind[kind]??={trips:0,units:0,min:Infinity,max:0,amounts:[]};
  krow.trips++;krow.units+=amount;krow.min=Math.min(krow.min,amount);krow.max=Math.max(krow.max,amount);krow.amounts.push(amount);
  const destKey=d.millId?'input:mill':d.destType?'input:'+d.destType:'storage';
  const drow=byDest[destKey]??={trips:0,units:0,amounts:[]};drow.trips++;drow.units+=amount;drow.amounts.push(amount);
  const skey=d.source||'unknown';const srow=bySource[skey]??={trips:0,units:0,amounts:[]};srow.trips++;srow.units+=amount;srow.amounts.push(amount);
  if(drop){
   const lat=Number(d.t)-Number(drop.t);deliveredMatched.push({kind,role:drop.role,amount,lat,dropT:drop.t,deliverT:d.t});
   const lrow=latencies[kind]??={n:0,values:[]};lrow.n++;lrow.values.push(lat);
  }
 }
 const summarize=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,{trips:v.trips,units:r2(v.units),avgLoad:r3(v.units/Math.max(1,v.trips)),maxLoad:r3(v.max??Math.max(0,...v.amounts))}]));
 const latSummary={};for(const [k,v] of Object.entries(latencies)){latSummary[k]={n:v.n,avgSec:r2(avg(v.values)),medianSec:r2(quantile(v.values,.5)),p90Sec:r2(quantile(v.values,.9)),maxSec:r2(Math.max(...v.values))}}
 const xs=sandboxRef.__logiExpStats;
 const claims=xs.claims||[];
 const waitClaims=claims.filter(c=>c.waitable);
 const waits=waitClaims.map(c=>c.waitSec);
 const selfClaims=claims.filter(c=>c.claimerId!=null&&c.claimerId===c.producerId);
 const foodClaims=claims.filter(c=>c.foodKind);
 const selfFoodClaims=foodClaims.filter(c=>c.claimerId!=null&&c.claimerId===c.producerId);
 const ms=xs.millSupplies||[];
 const mill={calls:xs.millCalls||0,gate:xs.millGate||0,blocked:xs.millBlocked||0,successes:ms.length,avgAmount:ms.length?r3(avg(ms.map(x=>x.amount))):0,medianAmount:ms.length?r3(quantile(ms.map(x=>x.amount),.5)):0,maxAmount:ms.length?r3(Math.max(...ms.map(x=>x.amount))):0,amounts:ms.map(x=>x.amount),initialBatchNeedAvg:ms.length?r3(avg(ms.map(x=>x.batchNeed))):0,initialNeedAvg:ms.length?r3(avg(ms.map(x=>x.need))):0,initialAvailableAvg:ms.length?r3(avg(ms.map(x=>x.available))):0};
 const exp={mode,stats:{outputDrops:xs.outputDrops||0,foodOutputDrops:xs.foodOutputDrops||0,mergedDrops:xs.mergedDrops||0,mergedUnits:r2(xs.mergedUnits||0),waitCreated:xs.waitCreated||0,waitCapReleased:xs.waitCapReleased||0,urgentBypass:xs.urgentBypass||0,pressureBypass:xs.pressureBypass||0,immediateSelfHaul:xs.immediateSelfHaul||0,foodImmediateSelfHaul:xs.foodImmediateSelfHaul||0},
  claims:{total:claims.length,waitable:waitClaims.length,merged:claims.filter(c=>c.merged).length,selfHaul: selfClaims.length,selfHaulPct:pct(selfClaims.length,claims.length),foodClaims:foodClaims.length,foodSelfHaul:selfFoodClaims.length,foodSelfHaulPct:pct(selfFoodClaims.length,foodClaims.length),waitAvgSec:waitClaims.length?r2(avg(waits)):0,waitP90Sec:waitClaims.length?r2(quantile(waits,.9)):0,waitMaxSec:waitClaims.length?r2(Math.max(...waits)):0},
  mill,
  firstDailyConsumeT:(()=>{const e=lr.events.find(e=>e.type==='consume'&&e.reason==='daily'&&(e.actual||0)>0);return e?r2(e.t):null})(),
  firstFoodDeliveryT:(()=>{const e=lr.events.find(e=>e.type==='delivery'&&(e.kind==='food'||e.kind==='rawGrain')&&((e.deliveryDelta?.food||0)+(e.deliveryDelta?.rawGrain||0)+(e.deliveryDelta?.protein||0)+(e.deliveryDelta?.vegetable||0)+(e.deliveryDelta?.fruit||0)+(e.deliveryDelta?.bread||0))>1e-9);return e?r2(e.t):null})(),
  firstFoodDropT:(()=>{const e=lr.events.find(e=>e.type==='drop'&&(e.kind==='food'||e.kind==='rawGrain'||e.kind==='hunter'));return e?r2(e.t):null})(),
  minFood:(()=>{let m=Infinity;for(const p of lr.periods)m=Math.min(m,Number(p.minFood)||0);return Number.isFinite(m)?r2(m):null})(),
  foodShortfallSeconds:r2(lr.periods.reduce((n,p)=>n+(p.foodShortfallSeconds||0),0))};
 const cLoads=probe.constructionLoads.map(x=>x.amount);
 const allOrdLoads=deliveries.map(d=>Number(d.amount)||0);
 const deliveryTrips=deliveries.length;
 const finalCats={};for(const [k,v] of Object.entries(probe.starveCats))finalCats[k]=r2(v);
 const starvedByType={};for(const [k,v] of Object.entries(probe.starvedTime))starvedByType[k]=r2(v);
 const stockAvailByType={};for(const [k,v] of Object.entries(probe.stockAvailableStarved))stockAvailByType[k]=r2(v);
 const waitSummary={episodes:probe.waitEpisodes.length,completed:probe.waitEpisodes.filter(e=>!e.openAtEnd).length,openAtEnd:probe.waitEpisodes.filter(e=>e.openAtEnd).length,avgSec:r2(avg(probe.waitEpisodes.map(e=>e.duration))),medianSec:r2(quantile(probe.waitEpisodes.map(e=>e.duration),.5)),p90Sec:r2(quantile(probe.waitEpisodes.map(e=>e.duration),.9)),maxSec:r2(Math.max(0,...probe.waitEpisodes.map(e=>e.duration)))};
 // Actual transport legs observed for the grain -> flour -> bread chain and tool/fuel inputs.
 const chainStages={};
 const leg=(stage,amount)=>{
  const row=chainStages[stage]??={trips:0,units:0,amounts:[]};
  row.trips++;row.units+=amount;row.amounts.push(amount);
 };
 for(const d of deliveries){
  const amount=Number(d.amount)||0;const rawKind=d.kind||'unknown';const kind=rawKind==='food'&&d.foodKind?'food:'+d.foodKind:rawKind;
  const destKey=d.millId?'input:mill':d.destType?'input:'+d.destType:'storage';
  if(kind==='rawGrain'&&destKey==='storage')leg('1_harvest_grain_to_storage',amount);
  else if(kind==='rawGrain'&&destKey==='input:mill')leg('2_storage_grain_to_mill',amount);
  else if(kind==='flour'&&destKey==='storage')leg('3_mill_flour_to_storage',amount);
  else if(kind==='flour'&&destKey==='input:bakery')leg('4_storage_flour_to_bakery',amount);
  else if(kind==='food:bread'&&destKey==='storage')leg('5_bakery_bread_to_storage',amount);
  else if(kind==='wood'&&destKey==='input:woodcutter')leg('wood_to_woodcutter',amount);
  else if(kind==='firewood'&&destKey==='input:bakery')leg('firewood_to_bakery',amount);
  else if(kind==='ore'&&destKey==='input:blacksmith')leg('ore_to_blacksmith',amount);
  else if(kind==='wood'&&destKey==='input:blacksmith')leg('wood_to_blacksmith',amount);
  else if(kind==='firewood'&&(destKey==='input:house'||destKey==='input:stoneHouse'))leg('firewood_to_housing',amount);
 }
 const chainStageSummary=Object.fromEntries(Object.entries(chainStages).map(([k,v])=>[k,{trips:v.trips,units:r2(v.units),avgLoad:r3(v.units/Math.max(1,v.trips)),tripsPerUnit:r3(v.trips/Math.max(1e-9,v.units)),maxLoad:r3(Math.max(...v.amounts))}]));
 const breadUnits=chainStages['5_bakery_bread_to_storage']?.units||0;
 const breadLegs=['1_harvest_grain_to_storage','2_storage_grain_to_mill','3_mill_flour_to_storage','4_storage_flour_to_bakery','5_bakery_bread_to_storage'];
 const breadTrips=breadLegs.reduce((n,k)=>n+(chainStages[k]?.trips||0),0);
 const chain={breadDeliveredUnits:r2(breadUnits),breadChainStagesObserved:breadLegs.filter(k=>chainStages[k]?.trips>0).length,breadChainTrips:breadTrips,chainTripsPerBreadUnit:breadUnits>0?r3(breadTrips/breadUnits):null,stages:chainStageSummary,definition:'Window totals: trips of the five observed grain->flour->bread legs divided by bread units delivered to storage; includes grain/flour not eventually baked into delivered bread, so a traffic-intensity ratio rather than attribution.'};
 const buildingsBuilt=policy.log.filter(x=>x.ok&&x.action.type==='build').map(x=>({t:x.t,type:x.action.building,reason:x.reason}));
 const keyEvents=((()=>{const c={};for(const e of lr.events)add(c,e.type,1);return c})());
 return {
  seed,mode,years,horizon,initial:{time:initial.time,pop:initial.population.count,food:r2(initial.resources.food),wood:r2(initial.resources.wood),firewood:r2(initial.firewood.housingStock)},
  storage:{final:final.storage||null,flow:policy.storageStats},
  final:{time:r2(final.time),pop:final.population.count,cap:final.population.cap,food:r2(final.resources.food),grain:r2(final.resources.grain),flour:r2(final.resources.flour),bread:r2(final.resources.bread),wood:r2(final.resources.wood),firewood:r2(final.firewood.housingStock),tools:r2(final.tools.stock),buildings:final.buildings.reduce((m,b)=>{if(b.complete)m[b.type]=(m[b.type]||0)+1;return m},{}),groundLots:sim.groundLots.reduce((m,l)=>{m[l.kind]=(m[l.kind]||0)+l.amount;return m},{}),groundLotCount:sim.groundLots.length},
  actions:{total:policy.log.length,rejects:policy.rejects,built:buildingsBuilt},
  labor:{populationSeconds:r2(acc.popSeconds),readySeconds:r2(acc.readySeconds),workPct:pct(acc.work,acc.popSeconds),walkPct:pct(acc.walk,acc.popSeconds),haulPct:pct(acc.haul,acc.popSeconds),waitPct:pct(acc.wait,acc.popSeconds),idlePct:pct(acc.idle,acc.popSeconds),haulReadyPct:pct(acc.haul,acc.readySeconds),haulSeconds:r2(acc.haul),haulByRole:Object.fromEntries(Object.entries(haulByRole).map(([k,v])=>[k,r2(v)])),inputHaulSeconds:r2(inputHaul),outputHaulSeconds:r2(outputHaul),constructionHaulSeconds:r2(constructionHaul),otherHaulSeconds:r2(otherHaul),inputHaulShareOfHaulPct:pct(inputHaul,acc.haul),outputHaulShareOfHaulPct:pct(outputHaul,acc.haul),constructionHaulShareOfHaulPct:pct(constructionHaul,acc.haul),season:Object.fromEntries(Object.entries(seasonLabor).map(([s,v])=>[s,{haulPct:pct(v.haul,v.pop),inputPct:pct(v.input,v.pop),outputPct:pct(v.output,v.pop),constructionPct:pct(v.construction,v.pop),workPct:pct(v.work,v.pop),idlePct:pct(v.idle,v.pop)}])),
   loadedHaulSeconds:r2(probe.loadedHaulSec),emptyHaulSeconds:r2(probe.emptyHaulSec),loadedHaulDistance:r2(probe.loadedHaulDist),emptyHaulDistance:r2(probe.emptyHaulDist),loadedMotionSeconds:r2(probe.loadedMotionSec),emptyMotionSeconds:r2(probe.emptyMotionSec),avgLoadedSpeed:probe.loadedMotionSec>0?r3(probe.loadedHaulDist/probe.loadedMotionSec):null,avgEmptySpeed:probe.emptyMotionSec>0?r3(probe.emptyHaulDist/probe.emptyMotionSec):null},
  loads:{ordinaryTrips:deliveryTrips,averageLoad:deliveryTrips?r3(avg(allOrdLoads)):0,medianLoad:deliveryTrips?r3(quantile(allOrdLoads,.5)):0,maxLoad:deliveryTrips?r3(Math.max(...allOrdLoads)):0,constructionTrips:cLoads.length,constructionAvgLoad:cLoads.length?r3(avg(cLoads)):0,constructionMaxLoad:cLoads.length?r3(Math.max(...cLoads)):0,byKind:summarize(byKind),byDestination:summarize(byDest),bySource:summarize(bySource)},
  latency:{producedLotToDeliverySec:latSummary,unmatchedDeliveries:deliveries.length-deliveredMatched.length,drops:drops.size,deliveries:deliveries.length,eventCounts:keyEvents},
  buildingLabor,
  actorFlow,
  demandAndStops:{waitEpisodes:waitSummary,starvedSecondsByBuildingKey:starvedByType,starvedCategorySeconds:finalCats,stockAvailableButStarvedSecondsByBuildingKey:stockAvailByType,gateBlockedSecondsByResource:Object.fromEntries(Object.entries(probe.gateBlocked).map(([k,v])=>[k,r2(v)])),globalShortageSecondsByResource:Object.fromEntries(Object.entries(probe.globalShortage).map(([k,v])=>[k,r2(v)])),openNoWorkerSecondsByType:Object.fromEntries(Object.entries(probe.openNoWorker).map(([k,v])=>[k,r2(v)])),outputFullSecondsByType:Object.fromEntries(Object.entries(probe.outputFull).map(([k,v])=>[k,r2(v)]))},
  chain,
  access:sandboxRef&&sandboxRef.__accessStats?JSON.parse(JSON.stringify(sandboxRef.__accessStats)):null,
  experiment:exp
 };
}

const results=[];
for(const mode of modes)for(const seed of seeds)results.push(runAudit(seed,mode,variant,depotCap,supplySource,roadCost,accessMode,millRot,seeds.length===1&&modes.length===1?snapshotOut:null));
const payload={schema:1,preset:preset||null,variant,placement,schedule,pressure,depotCap,supplySource,roadCost,accessMode,millRot,generatedAt:new Date().toISOString(),buildSha256:crypto.createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex'),policyName:'fixed-d-chain-stimulus',modes,params:{radius,waitSec,cap,placement,schedule,pressure,depotCap,supplySource,roadCost,accessMode,millRot},note:'Frozen experiment-only in-memory variants; public GameAPI actions only; fixed audit stimulus policy; read-only building/actor flow observer; not production-rule change.',results};
if(outPath)fs.writeFileSync(outPath,JSON.stringify(payload,null,2)+'\n');
for(const r of results){
 const x=r.experiment;
 console.log(`\n=== ${r.mode.toUpperCase()} seed ${r.seed} · ${r.years}年 · pop ${r.final.pop} · 粮 ${r.final.food} · 木 ${r.final.wood} · 工具 ${r.final.tools} ===`);
 console.log(`建筑 ${JSON.stringify(r.final.buildings)} · 动作 ${r.actions.total} 拒绝 ${r.actions.rejects} · 地面滞留 ${r.final.groundLotCount} 批${r.storage?.flow?` · 仓储利用率 max${r.storage.flow.maxUtil} avg${r.storage.flow.avgUtil} / ≥90% ${r.storage.flow.timeAt90}s / 满 ${r.storage.flow.timeFull}s`:''}`);
 console.log(`搬运工时：占全村 ${r.labor.haulPct}% / ready ${r.labor.haulReadyPct}% · 输入 ${r.labor.inputHaulShareOfHaulPct}% / 产物 ${r.labor.outputHaulShareOfHaulPct}% / 施工 ${r.labor.constructionHaulShareOfHaulPct}%`);
 console.log(`装卸批次：普通 ${r.loads.ordinaryTrips} 趟均载 ${r.loads.averageLoad} / 最大 ${r.loads.maxLoad} · 施工 ${r.loads.constructionTrips} 趟均载 ${r.loads.constructionAvgLoad}`);
 console.log(`按物资 ${JSON.stringify(r.loads.byKind)}`);
 console.log(`原料等待 ${JSON.stringify(r.demandAndStops.waitEpisodes)} · 缺料分类 ${JSON.stringify(r.demandAndStops.starvedCategorySeconds)}`);
 console.log(`开岗无工人 ${JSON.stringify(r.demandAndStops.openNoWorkerSecondsByType)} · 成品满停 ${JSON.stringify(r.demandAndStops.outputFullSecondsByType)} · 安全门阻挡 ${JSON.stringify(r.demandAndStops.gateBlockedSecondsByResource)}`);
 console.log(`建筑工时账 ${JSON.stringify(r.buildingLabor)}`);
 console.log(`村民流动账 ${JSON.stringify(r.actorFlow)}`);
 console.log(`实验统计 ${JSON.stringify(x.stats)}`);
 if(r.access)console.log(`方向性交互 ${JSON.stringify(r.access)}`);
 console.log(`认领 ${JSON.stringify(x.claims)} · 首餐 ${x.firstDailyConsumeT}s / 首次食物交付 ${x.firstFoodDeliveryT}s / 首次食物产出 ${x.firstFoodDropT}s · minFood ${x.minFood} · 缺粮短耗 ${x.foodShortfallSeconds}s`);
 console.log(`水磨供料 ${JSON.stringify(x.mill)}`);
 console.log(`面包链 ${r.chain.breadChainStagesObserved} 段 · 面包入库 ${r.chain.breadDeliveredUnits} 单位 / 链路 ${r.chain.breadChainTrips} 趟 = ${r.chain.chainTripsPerBreadUnit} 趟每单位`);
 console.log(`  链路各段 ${JSON.stringify(r.chain.stages)}`);
}
console.log('\n=== 对照表 ===');
console.log('mode seed pop food grain flour bread wood tools haulPct trips grain->mill(mill trips/units/avg) chainBread breadTrips minFood shortfall');
for(const r of results){
 const st=r.chain.stages['2_storage_grain_to_mill']||{trips:0,units:0,avgLoad:0};
 console.log([r.mode,r.seed,r.final.pop,r.final.food,r.final.grain,r.final.flour,r.final.bread,r.final.wood,r.final.tools,r.labor.haulPct,r.loads.ordinaryTrips,`${st.trips}/${st.units}/${st.avgLoad}`,r.chain.breadDeliveredUnits,r.chain.breadChainTrips,r.experiment.minFood,r.experiment.foodShortfallSeconds].join(' | '));
}
