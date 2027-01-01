// Experiment-only A/B/C comparison for farmer standby location vs deadline-aware
// hauling support tasks, on the real seed77 developed snapshot with fixed farm
// posts enabled through the native toggleReserve() action.
//
// A baseline : current mainline rules.
// B standby  : idle farmers wait near their own field instead of stockpile/home spots.
// C deadline : winter farmers skip a pickup haul when outbound + lot-to-field
//              return + 4s pad does not fit before spring start; earlier winter
//              pickups are still allowed, and within one food class nearer lots
//              are tried first. Only offerPickup is gated; no other rules change.
//
// No src/, build output, or fixture is written. Every arm boots the same native
// snapshot, toggles fixed farm posts via the real toggleReserve(), and advances
// only through public api.advance(1). Labor ledger supplies exact role/period
// accounting; a spatial sampler attributes movement to farmers vs non-farmers.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const snapshotPath=param('snapshot')||new URL('./fixtures/warehouse-fixture-seed77-12y.json',import.meta.url).pathname;
const years=Number(param('years')||1);
const arms=(param('arms')||'baseline,standby,deadline').split(',').filter(Boolean);
const verifyRepeat=param('verify-repeat');
const outPath=param('out')||'/tmp/farmer-support-tasks.json';
for(const arm of arms)assert.ok(['baseline','standby','deadline'].includes(arm),`unknown arm ${arm}`);
const raw=fs.readFileSync(snapshotPath,'utf8');
const root=JSON.parse(raw);
assert.equal(root.world?.seed,77,'fixture root seed must be 77');
assert.equal(root.world?.materialVersion,2,'fixture must be material v2');
const fixtureHash=crypto.createHash('sha256').update(raw).digest('hex').slice(0,16);

const r2=v=>Math.round(Number(v)*100)/100;
const r3=v=>Math.round(Number(v)*1000)/1000;
const add=(o,k,v)=>{if(v)o[k]=r3((o[k]||0)+v)};
const box=(o,k)=>o[k]||(o[k]={});
const bump=(o,k)=>{o[k]=(o[k]||0)+1};
const fieldJob=v=>v.job&&(v.job.type==='plot'||v.job.type==='farm');
const stateGroup=s=>['toPickup','return','toSupply','toSite'].includes(s)?'haul':['toWork','toBuild','toRock','toRoad'].includes(s)?'commute':['working','building','workingRock','clearingSite','workingRoad'].includes(s)?'work':s==='idle'?'idle':'other';
const SPEED=1.35;
const estHaulSeconds=(v,l,farm)=> (Math.hypot(l.x-v.x,l.z-v.z)+Math.hypot(farm.x-l.x,farm.z-l.z))/SPEED+4;

function patchSource(arm,source){
 const once=(src,a,b,label)=>{
  const i=src.indexOf(a);
  assert.ok(i>=0&&src.indexOf(a,i+a.length)<0,'farmer-support anchor missing/ambiguous: '+label);
  return src.slice(0,i)+b+src.slice(i+a.length);
 };
 let s=once(source,'function toggleReserve(){','globalThis.__activityToggle=toggleReserve;\nfunction toggleReserve(){','toggleReserve export');
 if(arm==='standby'){
  s=once(s,'     const spots=getFreeHomeSpots(),s=spots[Math.floor(rnd()*spots.length)];',`     const spots=getFreeHomeSpots();let s;
     if(resources.autoFarm&&v.farmPost)s={x:v.farmPost.x,z:v.farmPost.z};
     else s=spots[Math.floor(rnd()*spots.length)];`,'idle standby target');
 }
 if(arm==='deadline'){
  s=once(s," const queue=[...lots].sort((a,b)=>Number(b.kind==='food')-Number(a.kind==='food'));",` const __farmCheck=resources.autoFarm&&v.farmPost&&seasonIndex===3;
 const queue=[...lots].sort((a,b)=>Number(b.kind==='food')-Number(a.kind==='food')||(__farmCheck?Math.hypot(a.x-v.x,a.z-v.z)-Math.hypot(b.x-v.x,b.z-v.z):0));`,'pickup queue');
  s=once(s,"function sendVillager(v,x,z,state,job=null,route=null){","globalThis.__deadlineStats={checks:0,rejects:0};\nfunction sendVillager(v,x,z,state,job=null,route=null){",'deadline stats');
  // General support-task deadline guard for winter farmers. It runs only for a
  // fresh idle assignment, never mid-route; returning false lets the caller try
  // another offer without touching the villager's state.
  s=once(s," const path=route||findPath(v.x,v.z,x,z);if(!path.length){v.job=null;v.state='idle';v.path=[];v.retryAt=gameTime+2;if(job?.workers)job.workers=job.workers.filter(w=>w!==v);if(job?.deliveryWorkers)job.deliveryWorkers=job.deliveryWorkers.filter(w=>w!==v);return false}",` const path=route||findPath(v.x,v.z,x,z);if(!path.length){v.job=null;v.state='idle';v.path=[];v.retryAt=gameTime+2;if(job?.workers)job.workers=job.workers.filter(w=>w!==v);if(job?.deliveryWorkers)job.deliveryWorkers=job.deliveryWorkers.filter(w=>w!==v);return false}
 if(resources.autoFarm&&v.farmPost&&seasonIndex===3&&v.state==='idle'){
  const __support=state!=='toWork'||!(job&&(job.type==='plot'||job.type==='farm'));
  if(__support){
   let __route=0,__px=v.x,__pz=v.z;
   for(const __p of path){__route+=Math.hypot(__p.x-__px,__p.z-__pz);__px=__p.x;__pz=__p.z;}
   const __back=Math.hypot(x-v.farmPost.x,z-v.farmPost.z);
   const __pad=state==='toBuild'?12:state==='toWork'?8:state==='toRock'||state==='toRoad'?8:4;
   globalThis.__deadlineStats.checks++;
   if((__route+__back)/1.35+__pad>90-seasonTime){globalThis.__deadlineStats.rejects++;return false;}
  }
 }`,'sendVillager deadline guard');
 }
 return s;
}

function runArm(arm){
 const t0=Date.now();
 const baseLedger=makeLaborLedger();
 let sandboxRef=null;
 const boot=bootGame(77,{
  tutorial:false,nativeRaw:raw,ledger:baseLedger,
  sourcePatch:(src,sb)=>{sandboxRef=sb;return patchSource(arm,src)},
 });
 const {api,sim}=boot;
 assert.equal(typeof sandboxRef.__activityToggle,'function','toggleReserve export missing');
 sandboxRef.__activityToggle();
 assert.equal(sim.resources.autoFarm,true,'autoFarm must be on after native toggle');
 const startObs=api.observe();
 const startTime=Number(startObs?.time)||0;
 const startResources={food:sim.resources.food,wood:sim.resources.wood,stone:sim.resources.stone,ore:sim.resources.ore,tools:sim.resources.tools,firewood:sim.resources.firewood};
 const initPop=sim.villagers.length;
 const initFields=sim.buildings.filter(b=>b&&!b.removed&&b.progress>=1&&(b.type==='plot'||b.type==='farm')).length;

 const actorIds=new WeakMap();let actorSeq=0;
 const actorId=v=>{if(!actorIds.has(v))actorIds.set(v,++actorSeq);return actorIds.get(v)};
 const lastPos=new Map(),lastAtField=new Map(),lastState=new Map();
 const acc={};
 const sample=()=>{
  const out={t:Number(sim.gameTime)||0};
  const now=Number(sim.gameTime)||0;
  let farmCount=0,lateWinter=false;
  if(sim.seasonIndex===3&&90-sim.seasonTime<=30)lateWinter=true;
  for(const v of sim.villagers){
   const id=actorId(v),prev=lastPos.get(id);
   const dist=prev?Math.hypot(v.x-prev.x,v.z-prev.z):0;
   lastPos.set(id,{x:v.x,z:v.z});
   const isFarmer=!!v.farmPost;
   const grp=stateGroup(v.state);
   const prevState=lastState.get(id)||null;
   lastState.set(id,v.state);
   if(isFarmer)farmCount++;
   const prefix=isFarmer?'farmer':'other';
   if(dist>0){
    add(box(out,prefix+'MoveByGroup'),grp,dist);
    add(out,'totalMove',dist);
    if(isFarmer&&grp==='haul')add(out,'farmerHaulMove',dist);
    if(isFarmer&&grp==='commute')add(out,'farmerCommuteMove',dist);
    if(isFarmer&&grp==='idle')add(out,'farmerIdleMove',dist);
    if(isFarmer&&grp==='work')add(out,'farmerWorkMove',dist);
   }
   if(isFarmer){
    const f=v.farmPost;
    const fd=Math.hypot(f.x-v.x,f.z-v.z);
    add(box(out,'farmerFieldDistByGroup'),grp,fd);
    bump(box(out,'farmerSamplesByGroup'),grp);
    if(v.state==='idle'){
     add(out,'farmerIdleFieldDist',fd);bump(out,'farmerIdleSamples');
     if(lateWinter){add(out,'lateWinterIdleFieldDist',fd);bump(out,'lateWinterIdleSamples');}
    }
    if(grp==='haul'){
     const lot=v.lot;
     const far=fd>8;
     if(far){add(out,'farmerHaulMoveFar8',dist);bump(out,'farmerHaulFarSamples');}
     if(lateWinter){
      add(out,'lateWinterHaulMove',dist);bump(out,'lateWinterHaulSamples');
      if(far)add(out,'lateWinterHaulMoveFar8',dist);
     }
     if(prevState==='idle'&&lot&&lateWinter){
      bump(out,'lateWinterHaulStarts');
      add(out,'lateWinterHaulStartDist',Math.hypot(lot.x-v.x,lot.z-v.z));
      add(out,'lateWinterHaulStartEst',estHaulSeconds(v,lot,v.farmPost));
     }
    }
    if(v.state==='toWork'&&fieldJob(v)){
     bump(out,'fieldReturnTrips');
     const t0f=lastAtField.get(id);
     if(t0f!=null)add(out,'fieldReturnDelayFromLastField',now-t0f);
     if(lateWinter)bump(out,'lateWinterFieldReturnTrips');
    }
    if(isFarmer&&(grp==='work'||grp==='commute')&&!fieldJob(v)){
     bump(out,'supportTaskSamples');
     if(lateWinter)bump(out,'lateWinterSupportTaskSamples');
    }
    const atField=v.state==='working'&&fieldJob(v)||fd<=1.5;
    if(atField)lastAtField.set(id,now);
   }
  }
  out.farmPosts=farmCount;
  return out;
 };
 const horizon=years*360;
 let time=startTime,guard=0;
 while(time<startTime+horizon-1e-6){
  if(++guard>20000)throw new Error('advance loop guard');
  const dt=Math.min(1,startTime+horizon-time);
  const r=api.advance(dt);assert.ok(r.ok,`advance failed ${arm}: ${JSON.stringify(r)}`);
  time=Number(r.result?.time);assert.ok(Number.isFinite(time),'advance returned no time');
  const s=sample();
  for(const [k,v] of Object.entries(s)){
   if(typeof v==='number'){if(k==='farmPosts'){acc.maxFarmPosts=Math.max(acc.maxFarmPosts||0,v);if(v>0)acc.farmPostSamples++;}else if(k!=='t')add(acc,k,v);continue;}
   if(v&&typeof v==='object'){
    const dst=box(acc,k);
    for(const [kk,vv] of Object.entries(v))if(typeof vv==='number')add(dst,kk,vv);
   }
  }
 }
 const endObs=api.observe();
 const obsHash=crypto.createHash('sha256').update(JSON.stringify(endObs)).digest('hex').slice(0,16);
 const lr=baseLedger.result();
 const totalWork={},totalByRole={};
 for(const p of lr.periods){
  for(const k of ['work','walk','haul','wait','idle','other'])add(totalWork,k,p.counts[k]||0);
  for(const [role,v] of Object.entries(p.byRole||{})){
   const dst=box(totalByRole,role);
   for(const k of ['work','walk','haul','wait','idle','other'])add(dst,k,v[k]||0);
  }
 }
 const farmDrops=lr.events.filter(e=>e.type==='drop'&&e.role==='farm');
 const harvestAmount=r3(farmDrops.reduce((n,e)=>n+Number(e.amount||0),0));
 const endPop=sim.villagers.length;
 const endFields=sim.buildings.filter(b=>b&&!b.removed&&b.progress>=1&&(b.type==='plot'||b.type==='farm')).length;
 const meanField=(grp,key)=>{const n=acc.farmerSamplesByGroup?.[grp]||0;return n?r3((acc.farmerFieldDistByGroup?.[grp]||0)/n):0};
 const result={
  arm,years,snapshot:{hash:fixtureHash,seed:77,startTime:r2(startTime),pop:initPop,fields:initFields},
  wallMs:Date.now()-t0,
  farmers:{
   endFarmPosts:sim.villagers.filter(v=>v.farmPost).length,maxFarmPosts:acc.maxFarmPosts||0,farmPostSamples:acc.farmPostSamples||0,
   meanFieldDistByGroup:{work:meanField('work'),commute:meanField('commute'),haul:meanField('haul'),idle:meanField('idle')},
   idleFieldDistMean:acc.farmerIdleSamples?r3((acc.farmerIdleFieldDist||0)/acc.farmerIdleSamples):0,
   lateWinterIdleFieldDistMean:acc.lateWinterIdleSamples?r3((acc.lateWinterIdleFieldDist||0)/acc.lateWinterIdleSamples):0,
   fieldReturnTrips:acc.fieldReturnTrips||0,fieldReturnDelayMean:acc.fieldReturnTrips?r3((acc.fieldReturnDelayFromLastField||0)/acc.fieldReturnTrips):0,
   supportTaskSamples:acc.supportTaskSamples||0,lateWinterSupportTaskSamples:acc.lateWinterSupportTaskSamples||0,
  },
  movement:{
   total:r2(acc.totalMove||0),
   farmer:Object.fromEntries(Object.entries(acc.farmerMoveByGroup||{}).map(([k,v])=>[k,r2(v)])),
   other:Object.fromEntries(Object.entries(acc.otherMoveByGroup||{}).map(([k,v])=>[k,r2(v)])),
  },
  hauling:{
   farmerHaulMove:r2(acc.farmerHaulMove||0),
   farmerHaulMoveFar8:r2(acc.farmerHaulMoveFar8||0),
   farmerHaulFarShare:(acc.farmerHaulMove||0)>0?r2((acc.farmerHaulMoveFar8||0)/(acc.farmerHaulMove||0)):0,
   lateWinterHaulMove:r2(acc.lateWinterHaulMove||0),
   lateWinterHaulMoveFar8:r2(acc.lateWinterHaulMoveFar8||0),
   lateWinterHaulStarts:acc.lateWinterHaulStarts||0,
   lateWinterHaulStartEstMean:acc.lateWinterHaulStarts?r3((acc.lateWinterHaulStartEst||0)/acc.lateWinterHaulStarts):0,
   lateWinterHaulStartDistMean:acc.lateWinterHaulStarts?r3((acc.lateWinterHaulStartDist||0)/acc.lateWinterHaulStarts):0,
  },
  labor:{
   seconds:Object.fromEntries(Object.entries(totalWork).map(([k,v])=>[k,r2(v)])),
   byRole:Object.fromEntries(Object.entries(totalByRole).map(([role,v])=>[role,Object.fromEntries(Object.entries(v).map(([k,x])=>[k,r2(x)]))])),
   harvestDrops:farmDrops.length,harvestAmount,
   farmWorkSeconds:r2(totalByRole.farm?.work||0),
  },
  end:{
   time:r2(Number(endObs?.time)||0),pop:endPop,fields:endFields,
   food:r2(sim.resources.food),wood:r2(sim.resources.wood),stone:r2(sim.resources.stone),ore:r2(sim.resources.ore),tools:r2(sim.resources.tools),firewood:r2(sim.resources.firewood),
   completedBuildings:sim.buildings.filter(b=>b&&!b.removed&&b.progress>=1).length,
   obsHash,
  },
  deadlineStats:sandboxRef.__deadlineStats||null,
 };
 return result;
}

const results=[];
for(const arm of arms){const r=runArm(arm);results.push(r);console.log(JSON.stringify(r,null,2));}
let repeat=null;
if(verifyRepeat){
 const r=runArm(verifyRepeat);
 const strip=x=>{const {wallMs,...rest}=x;return JSON.stringify(rest)};
 assert.equal(strip(r),strip(results.find(x=>x.arm===verifyRepeat)),`${verifyRepeat} repeat differs`);
 repeat={arm:verifyRepeat,identical:true};
 console.log(`repeat ${verifyRepeat}: identical`);
}
fs.writeFileSync(outPath,JSON.stringify({generatedAt:new Date().toISOString(),fixtureHash,arms:results,repeat},null,2));
console.log('wrote '+outPath);
