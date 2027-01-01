// D-economy logistics health check: read-only observation, lawful public GameAPI actions only.
// Usage: node build.mjs && node experiments/d-logistics-audit.mjs --seeds=77,23 --years=5 [--out=file.json]
// No source changes, no resource injection, no challenge hooks. The fixed policy is only an audit
// stimulus (opening -> houses/fields -> mill -> bakery -> mine/blacksmith), not a player-strength claim.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const seeds=(param('seeds')||'77,23').split(',').map(Number);
const years=Number(param('years')||5);
const outPath=param('out');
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

function buildPolicy(api){
 const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:v;
 const log=[];let rejects=0,opened=false,lastClear=-1,lastStone=0,quarryQ=0;const cleared=new Set();
 const act=(a,reason)=>{const r=api.execute(a);const o=api.observe();log.push({t:r2(o.time),ok:r.ok,reason,action:a,error:r.error||''});if(!r.ok)rejects++;return r.ok};
 const done=(o,t)=>o.buildings.filter(b=>b.type===t&&b.complete).length;
 const pend=(o,t)=>o.buildings.filter(b=>b.type===t&&!b.complete).length;
 const legal=()=>api.legalActions({sites:false}).actions;
 function buildType(o,type,reason){
  const row=legal().find(a=>a.type==='build'&&a.building===type);if(!row?.allowed)return false;
  if(type==='gather'){
   const spots=api.sites('gather',24);let best=null;
   for(const s of spots){let cap=0;try{cap=api.explain({building:'gather',x:s[0],z:s[1],rot:s[2]}).building?.forage?.seasonCapacity||0}catch{}const existing=o.buildings.filter(b=>b.type==='gather');const sep=Math.min(99,...existing.map(b=>Math.hypot(b.x-s[0],b.z-s[1])));const score=cap+Math.min(sep,8)*2;if(!best||score>best.score)best={s,score,cap,sep}}
   if(!best)return false;const [x,z,rot]=best.s;return act({type:'build',building:type,x,z,rot:rot??0},reason+` cap${r2(best.cap)} sep${r2(best.sep)}`);
  }
  const s=api.sites(type,1)[0];if(!s)return false;return act({type:'build',building:type,x:s[0],z:s[1],rot:s[2]??0},reason);
 }
 function addPlots(o,n,reason){const spots=api.sites('plot',n);if(!spots.length)return false;return act({type:'buildArea',building:'plot',cells:spots.map(([x,z])=>({x,z})),rot:0},reason+` +${spots.length}`)}
 function needStone(o,target){
  const want=Math.max(0,Math.ceil((target-o.resources.stone)/5)-quarryQ);if(want<=0||o.time<lastClear)return false;
  const sites=api.clearingSites('quarry',Math.min(4,want)).filter(c=>!cleared.has(c.x+','+c.z));if(!sites.length)return false;
  if(act({type:'clearCells',tool:'quarry',cells:sites.map(({x,z})=>({x,z}))},`采石 目标${target} 现${r2(o.resources.stone)} 队列${quarryQ}`)){for(const c of sites)cleared.add(c.x+','+c.z);quarryQ+=sites.length;lastClear=o.time+30;return true}return false;
 }
 function step(){
  const o=api.observe();if(o.time>=years*360-1e-6)return false;
  if(quarryQ>0&&o.resources.stone>lastStone){const d=Math.min(quarryQ,Math.floor((o.resources.stone-lastStone)/5+1e-9));quarryQ-=d}lastStone=o.resources.stone;
  if(!opened){opened=true;buildType(o,'gather','开局：采集小屋');buildType(o,'woodcutter','开局：劈柴场');addPlots(o,6,'开局扩田到15');return true}
  const wood=Number(o.resources.wood)||0,food=Number(o.resources.food)||0,pop=o.population.count,cap=o.population.cap;
  const foodSafe=!!o.needs.foodOutlook.safe&&food>=Math.max(42,Number(o.needs.annualFoodDemand||0)*1.05);
  const fireOk=o.firewood.shortfall<=0.01||o.firewood.coverage>=1;
  const plots=done(o,'plot')+pend(o,'plot');
  const pending=o.buildings.some(b=>!b.complete);
  // Keep starter production alive if anything blocks it.
  if(done(o,'gather')+pend(o,'gather')===0&&wood>=10){if(buildType(o,'gather','补采集'))return true}
  if(done(o,'woodcutter')+pend(o,'woodcutter')===0&&wood>=15){if(buildType(o,'woodcutter','补劈柴'))return true}
  // Spring fields first; 15 before pop 8, 20 after.
  const targetPlots=pop>=8?20:15;
  if(o.seasonIndex===0&&plots<targetPlots&&o.labor.idle>=2){const addN=Math.min(targetPlots-plots,Math.max(1,o.labor.idle-1));if(addPlots(o,addN,`春播前扩田到${targetPlots}`))return true}
  if(pop>=8&&done(o,'gather')+pend(o,'gather')<2&&wood>=10&&o.labor.idle>=1&&foodSafe){if(buildType(o,'gather','人口8+第二采集'))return true}
  if(done(o,'house')+pend(o,'house')>=1&&done(o,'lumber')+pend(o,'lumber')<2&&wood>=15&&o.labor.idle>=2&&foodSafe&&wood<35){if(buildType(o,'lumber','第二护林小屋'))return true}
  // Audit stimulus: bring the processing chain online before later houses so 5 years contains live chain logistics.
  if(done(o,'mill')+pend(o,'mill')===0&&pop>=8&&done(o,'house')>=2&&wood>=20&&foodSafe){
   if(o.resources.stone>=8)return buildType(o,'mill','审计刺激：第2民居后建水磨');
   if(!pending&&needStone(o,8))return true;
  }
  if(done(o,'mill')>=1&&done(o,'bakery')+pend(o,'bakery')===0&&pop>=11&&wood>=30&&foodSafe){
   if(o.resources.stone>=12)return buildType(o,'bakery','审计刺激：水磨后建面包房');
   if(!pending&&needStone(o,12))return true;
  }
  if(done(o,'bakery')>=1&&pop>=11&&foodSafe){
   if(done(o,'mine')+pend(o,'mine')===0){
    if(o.resources.stone>=10&&buildType(o,'mine','审计刺激：加工链后补矿场'))return true;
    if(!pending&&o.resources.stone<10&&needStone(o,10))return true;
   }else if(done(o,'mine')>=1&&done(o,'blacksmith')+pend(o,'blacksmith')===0){
    if(o.resources.stone>=10&&buildType(o,'blacksmith','审计刺激：补铁匠铺'))return true;
    if(!pending&&o.resources.stone<10&&needStone(o,10))return true;
   }
  }
  // Houses: pause at pop>=11 until the tool chain is built so five years actually exercise ore/wood inputs.
  const holdForTools=pop>=11&&done(o,'bakery')>=1&&(done(o,'mine')===0||done(o,'blacksmith')===0);
  const targetHouses=o.year>=4?5:o.year>=2?Math.min(5,1+o.year):2;
  if(!holdForTools&&done(o,'house')+pend(o,'house')<targetHouses&&pend(o,'house')===0&&pop>=cap-1&&wood>=25&&foodSafe&&fireOk&&!pending){if(buildType(o,'house',`民居 ${done(o,'house')+pend(o,'house')+1} pop${pop}/${cap}`))return true}
  if(o.storage.utilization>=0.78&&done(o,'granary')+pend(o,'granary')===0&&wood>=20&&foodSafe){if(buildType(o,'granary','仓容紧张补粮仓'))return true}
  return false;
 }
 return {step,get log(){return log},get rejects(){return rejects},get opened(){return opened}};
}

function runAudit(seed){
 const baseLedger=makeLaborLedger();
 const simRef={sim:null,fn:null};
 const probe=makeProbe(simRef);
 probe.wrapLedger(baseLedger);
 let sandboxRef=null;
 const boot=bootGame(seed,{
  ledger:baseLedger,tutorial:false,
  sourcePatch(src,sb){sandboxRef=sb;return src},
  experimentPatch:`globalThis.__logiAudit={buildingHasInputBuffer,buildingInputEntries,buildingInputStock,buildingInputIncoming,buildingInputRoom,buildingInputReady,buildingWantsInputSupply,buildingOutputFull,buildingGlobalInputAvailable,buildingCanTakeGlobalInput,productionJobOpen,productionJobStopped,productionTargets,jobLimit,millableGrain,flourBufferTarget,flourCommitted};
globalThis.__installLogiPrecheck=function(hooks){
 const origDrop=dropGoods,origReserve=reserveLot;
 dropGoods=function(v,b,kind,amount){
  const beforeId=groundLotSeq;
  const result=origDrop.apply(this,arguments);
  for(const l of groundLots)if(l.id>beforeId)hooks.drop(v,b,kind,amount,l,gameTime);
  return result;
 };
 reserveLot=function(v,l,path){
  const result=origReserve.apply(this,arguments);
  if(result&&l&&l.worker===v)hooks.claim(v,l,gameTime);
  return result;
 };
};`
 });
 const {api,sim}=boot;
 simRef.sim=sim;simRef.fn=sandboxRef.__logiAudit;
 const initial=api.observe();
 const precheck=makePrecheck();precheck.install(sandboxRef);
 const policy=buildPolicy(api);
 const horizon=years*360;
 let guard=0;
 while(api.observe().time<horizon-1e-6){
  if(++guard>20000)throw Error('policy loop guard');
  policy.step();
  const t=api.observe().time;const step=Math.min(DT,horizon-t);
  if(step>0){const r=api.advance(step);assert.ok(r.ok,`advance failed: ${JSON.stringify(r)}`);}
 }
 probe.finish(sim);
 const lr=baseLedger.result();
 const final=api.observe();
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
  seed,years,horizon,initial:{time:initial.time,pop:initial.population.count,food:r2(initial.resources.food),wood:r2(initial.resources.wood),firewood:r2(initial.firewood.housingStock)},
  final:{time:r2(final.time),pop:final.population.count,cap:final.population.cap,food:r2(final.resources.food),grain:r2(final.resources.grain),flour:r2(final.resources.flour),bread:r2(final.resources.bread),wood:r2(final.resources.wood),firewood:r2(final.firewood.housingStock),tools:r2(final.tools.stock),buildings:final.buildings.reduce((m,b)=>{if(b.complete)m[b.type]=(m[b.type]||0)+1;return m},{}),groundLots:sim.groundLots.reduce((m,l)=>{m[l.kind]=(m[l.kind]||0)+l.amount;return m},{}),groundLotCount:sim.groundLots.length},
  actions:{total:policy.log.length,rejects:policy.rejects,built:buildingsBuilt},
  labor:{populationSeconds:r2(acc.popSeconds),readySeconds:r2(acc.readySeconds),workPct:pct(acc.work,acc.popSeconds),walkPct:pct(acc.walk,acc.popSeconds),haulPct:pct(acc.haul,acc.popSeconds),waitPct:pct(acc.wait,acc.popSeconds),idlePct:pct(acc.idle,acc.popSeconds),haulReadyPct:pct(acc.haul,acc.readySeconds),haulSeconds:r2(acc.haul),haulByRole:Object.fromEntries(Object.entries(haulByRole).map(([k,v])=>[k,r2(v)])),inputHaulSeconds:r2(inputHaul),outputHaulSeconds:r2(outputHaul),constructionHaulSeconds:r2(constructionHaul),otherHaulSeconds:r2(otherHaul),inputHaulShareOfHaulPct:pct(inputHaul,acc.haul),outputHaulShareOfHaulPct:pct(outputHaul,acc.haul),constructionHaulShareOfHaulPct:pct(constructionHaul,acc.haul),season:Object.fromEntries(Object.entries(seasonLabor).map(([s,v])=>[s,{haulPct:pct(v.haul,v.pop),inputPct:pct(v.input,v.pop),outputPct:pct(v.output,v.pop),constructionPct:pct(v.construction,v.pop),workPct:pct(v.work,v.pop),idlePct:pct(v.idle,v.pop)}])),
   loadedHaulSeconds:r2(probe.loadedHaulSec),emptyHaulSeconds:r2(probe.emptyHaulSec),loadedHaulDistance:r2(probe.loadedHaulDist),emptyHaulDistance:r2(probe.emptyHaulDist),loadedMotionSeconds:r2(probe.loadedMotionSec),emptyMotionSeconds:r2(probe.emptyMotionSec),avgLoadedSpeed:probe.loadedMotionSec>0?r3(probe.loadedHaulDist/probe.loadedMotionSec):null,avgEmptySpeed:probe.emptyMotionSec>0?r3(probe.emptyHaulDist/probe.emptyMotionSec):null},
  loads:{ordinaryTrips:deliveryTrips,averageLoad:deliveryTrips?r3(avg(allOrdLoads)):0,medianLoad:deliveryTrips?r3(quantile(allOrdLoads,.5)):0,maxLoad:deliveryTrips?r3(Math.max(...allOrdLoads)):0,constructionTrips:cLoads.length,constructionAvgLoad:cLoads.length?r3(avg(cLoads)):0,constructionMaxLoad:cLoads.length?r3(Math.max(...cLoads)):0,byKind:summarize(byKind),byDestination:summarize(byDest),bySource:summarize(bySource)},
  latency:{producedLotToDeliverySec:latSummary,unmatchedDeliveries:deliveries.length-deliveredMatched.length,drops:drops.size,deliveries:deliveries.length,eventCounts:keyEvents},
  demandAndStops:{waitEpisodes:waitSummary,starvedSecondsByBuildingKey:starvedByType,starvedCategorySeconds:finalCats,stockAvailableButStarvedSecondsByBuildingKey:stockAvailByType,gateBlockedSecondsByResource:Object.fromEntries(Object.entries(probe.gateBlocked).map(([k,v])=>[k,r2(v)])),globalShortageSecondsByResource:Object.fromEntries(Object.entries(probe.globalShortage).map(([k,v])=>[k,r2(v)])),openNoWorkerSecondsByType:Object.fromEntries(Object.entries(probe.openNoWorker).map(([k,v])=>[k,r2(v)])),outputFullSecondsByType:Object.fromEntries(Object.entries(probe.outputFull).map(([k,v])=>[k,r2(v)]))},
  chain,
  precheck:precheck.summary()
 };
}

const results=seeds.map(runAudit);
const payload={schema:1,generatedAt:new Date().toISOString(),buildSha256:crypto.createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex'),policyName:'fixed-d-chain-stimulus',note:'Read-only D logistics audit; public GameAPI actions only; fixed audit stimulus policy; not player-strength or production-rule change. Building-level stop/starve counters are 1s-sampled; labor classes are exact leaf-dt person-time.',results};
if(outPath)fs.writeFileSync(outPath,JSON.stringify(payload,null,2)+'\n');
for(const r of results){
 console.log(`\n=== D 物流体检 seed ${r.seed} · ${r.years}年 · pop ${r.final.pop} · 粮 ${r.final.food} · 木 ${r.final.wood} · 工具 ${r.final.tools} ===`);
 console.log(`建筑 ${JSON.stringify(r.final.buildings)} · 动作 ${r.actions.total} 拒绝 ${r.actions.rejects} · 地面滞留 ${r.final.groundLotCount} 批`);
 console.log(`搬运工时：占全村 ${r.labor.haulPct}% / ready ${r.labor.haulReadyPct}% · 输入 ${r.labor.inputHaulShareOfHaulPct}% / 产物 ${r.labor.outputHaulShareOfHaulPct}% / 施工 ${r.labor.constructionHaulShareOfHaulPct}%`);
 console.log(`搬运路程：重载 ${r.labor.loadedHaulDistance} 格 / 空载 ${r.labor.emptyHaulDistance} 格 · 重载均速 ${r.labor.avgLoadedSpeed} 格/s · 空载均速 ${r.labor.avgEmptySpeed} 格/s`);
 console.log(`装卸批次：普通 ${r.loads.ordinaryTrips} 趟均载 ${r.loads.averageLoad} / 最大 ${r.loads.maxLoad} · 施工 ${r.loads.constructionTrips} 趟均载 ${r.loads.constructionAvgLoad}`);
 console.log(`按物资 ${JSON.stringify(r.loads.byKind)}`);
 console.log(`产物落地→交付 ${JSON.stringify(r.latency.producedLotToDeliverySec)}`);
 console.log(`原料等待 ${JSON.stringify(r.demandAndStops.waitEpisodes)}`);
 console.log(`缺料分类 ${JSON.stringify(r.demandAndStops.starvedCategorySeconds)} · 库存够却缺料 ${JSON.stringify(r.demandAndStops.stockAvailableButStarvedSecondsByBuildingKey)}`);
 console.log(`开岗无工人 ${JSON.stringify(r.demandAndStops.openNoWorkerSecondsByType)} · 成品满停 ${JSON.stringify(r.demandAndStops.outputFullSecondsByType)} · 安全门阻挡 ${JSON.stringify(r.demandAndStops.gateBlockedSecondsByResource)}`);
 const pc=r.precheck;console.log(`落点预检：产出批次 ${pc.outputDrops}（食物 ${pc.foodDrops}）· 同格重复 ${pc.sameCellDuplicatePct}% · 立即自搬 ${pc.selfHauledPct}%（${pc.selfHauledImmediately}）`);
 console.log(`合批模拟 food r1.5/w6/cap2 ${JSON.stringify(pc.mergeSimulations.food['r1.5_w6_cap2'])} · r1.5/w6/cap4 ${JSON.stringify(pc.mergeSimulations.food['r1.5_w6_cap4'])}`);
 console.log(`合批模拟 food r3/w10/cap4 ${JSON.stringify(pc.mergeSimulations.food['r3_w10_cap4'])} · 全部产出 r1.5/w6/cap4 ${JSON.stringify(pc.mergeSimulations.allOutput['r1.5_w6_cap4'])}`);
 console.log(`面包链 ${r.chain.breadChainStagesObserved} 段 · 面包入库 ${r.chain.breadDeliveredUnits} 单位 / 链路 ${r.chain.breadChainTrips} 趟 = ${r.chain.chainTripsPerBreadUnit} 趟每单位\n  链路各段 ${JSON.stringify(r.chain.stages)}`);
}
