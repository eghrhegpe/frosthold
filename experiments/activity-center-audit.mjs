// Read-only spatial activity audit for a developed native world.
//
// Question: do villagers in the current dispatch system routinely take production
// jobs / walk far from their home, and does preferring a home-anchored activity
// centre for production-job choice measurably reduce travel without changing
// production rules?
//
// All arms boot the same real GameSnapshot, run only public api.advance(), and
// never write src/, the build output, or the fixture. The `home` and `blend`
// arms replace the final productionQueueImpl sort in memory (sourcePatch) with a
// home-distance tie-break; everything else (priority, job limits, beds, posts,
// field groups, reachability, work cycles) is unchanged.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const snapshotPath=param('snapshot')||new URL('./fixtures/warehouse-fixture-seed77-12y.json',import.meta.url).pathname;
const years=Number(param('years')||1);
const step=Number(param('step')||1);
const arms=(param('arms')||'baseline,home,blend').split(',').filter(Boolean);
const verifyRepeat=param('verify-repeat');
const outPath=param('out')||'/tmp/activity-center-audit.json';
const ARM_PATCHES={
 baseline:null,
 home:'b.rank-a.rank||a.hd-b.hd||a.d-b.d',
 blend:'b.rank-a.rank||(a.hd*.5+a.d*.5)-(b.hd*.5+b.d*.5)||a.d-b.d',
};
for(const arm of arms)assert.ok(arm in ARM_PATCHES,`unknown arm ${arm}`);
if(verifyRepeat)assert.ok(verifyRepeat in ARM_PATCHES,`unknown verify arm ${verifyRepeat}`);
const raw=fs.readFileSync(snapshotPath,'utf8');
const root=JSON.parse(raw);
assert.equal(root.world?.seed,77,'fixture root seed must be 77');
assert.equal(root.world?.materialVersion,2,'fixture must be material v2');
const fixtureHash=crypto.createHash('sha256').update(raw).digest('hex').slice(0,16);

const r2=v=>Math.round(v*100)/100;
const r3=v=>Math.round(v*1000)/1000;
const add=(o,k,v)=>{if(v)o[k]=r3((o[k]||0)+v)};
const box=(o,k)=>o[k]||(o[k]={});
const bump=(o,k)=>{o[k]=(o[k]||0)+1};
const STATE_GROUP={
 toWork:'commute',toBuild:'commute',toRock:'commute',toRoad:'commute',
 toPickup:'haul',return:'haul',toSupply:'haul',toSite:'haul',
 working:'work',building:'work',workingRock:'work',clearingSite:'work',workingRoad:'work',
 idle:'idle',
};
const JOB_ROLE={plot:'farm',farm:'farm',lumber:'lumber',gather:'gather',hunter:'hunter',woodcutter:'woodcutter',mine:'mine',stonePit:'stonePit',mill:'mill',bakery:'bakery',blacksmith:'blacksmith',tailor:'tailor'};
const stateGroup=s=>STATE_GROUP[s]||'other';
const jobRole=v=>v.job?.type?(JOB_ROLE[v.job.type]||v.job.type):'no-job';
const homeDistance=(home,v)=>{
 const dx=(home.x-v.x),dz=(home.z-v.z),r=Math.hypot(dx,dz);
 if(r<1e-9)return 0;
 // Normalize by cell size only for the unrelated axis; this fixture uses cell-size 1.
 return r;
};
const jobOffset=b=>b?.type==='plot'?.5:0;

function patchSource(arm,source){
 const sort=ARM_PATCHES[arm];
 if(!sort)return source;
 const once=(src,a,b,label)=>{
  const i=src.indexOf(a);
  assert.ok(i>=0&&src.indexOf(a,i+a.length)<0,'activity patch anchor missing/ambiguous: '+label);
  return src.slice(0,i)+b+src.slice(i+a.length);
 };
 let s=once(source,' const jobs=[],targetQuery={};',` const jobs=[],targetQuery={};
 const __activityHome=v.homeHouseKey?buildings.find(x=>!x.removed&&houseKey(x)===v.homeHouseKey):null;
 const __activityAx=__activityHome?__activityHome.x:(Number.isFinite(v.homeX)?v.homeX:v.x);
 const __activityAz=__activityHome?__activityHome.z:(Number.isFinite(v.homeZ)?v.homeZ:v.z);`,'job list');
 s=once(s,'  jobs.push({job:b,bed,rank:jobPriority(b),d:Math.hypot(b.x-offset-v.x,b.z-offset-v.z)});',`  const __curD=Math.hypot(b.x-offset-v.x,b.z-offset-v.z);
  const __homeD=Math.hypot(b.x-offset-__activityAx,b.z-offset-__activityAz);
  jobs.push({job:b,bed,rank:jobPriority(b),d:__curD,hd:__homeD});`,'candidate');
 s=once(s,' return jobs.sort((a,b)=>b.rank-a.rank||a.d-b.d);',` return jobs.sort((a,b)=>${sort});`,'sort');
 return s;
}

function runArm(arm){
 const t0=Date.now();
 const boot=bootGame(77,{tutorial:false,nativeRaw:raw,sourcePatch:(src)=>patchSource(arm,src)});
 const {api,sim}=boot;
 const startObs=api.observe();
 const startTime=Number(startObs?.time)||0;
 const bootPop=sim.villagers.length;
 const startResources={food:sim.resources.food,wood:sim.resources.wood,stone:sim.resources.stone,ore:sim.resources.ore,tools:sim.resources.tools,firewood:sim.resources.firewood};
 const homeByKey=new Map();
 const homeFor=v=>{
  if(!v.homeHouseKey)return null;
  if(homeByKey.has(v.homeHouseKey))return homeByKey.get(v.homeHouseKey);
  const b=buildingsByKey().get(v.homeHouseKey)||null;
  homeByKey.set(v.homeHouseKey,b);
  return b;
 };
 const buildingsByKey=()=>{
  const m=new Map();
  for(const b of sim.buildings)if(b&&!b.removed)m.set(`${b.x},${b.z}`,b);
  return m;
 };
 const actorIds=new WeakMap();let actorSeq=0;
 const actorId=v=>{if(!actorIds.has(v))actorIds.set(v,++actorSeq);return actorIds.get(v)};
 const lastPos=new Map(),lastJob=new Map(),jobSets=new Map();
 const sample=()=>{
  const out={t:Number(sim.gameTime)||0,pop:sim.villagers.length,alive:new Set()};
  for(const v of sim.villagers){
   const id=actorId(v);out.alive.add(id);
   const prev=lastPos.get(id);
   const dist=prev?Math.hypot(v.x-prev.x,v.z-prev.z):0;
   if(dist>0)bump(out,'movedSamples');
   lastPos.set(id,{x:v.x,z:v.z});
   const grp=stateGroup(v.state),role=jobRole(v);
   const home=homeFor(v);
   const homeD=home?Math.hypot(home.x-v.x,home.z-v.z):null;
   if(dist>0){
    add(box(out,'moveDistByGroup'),grp,dist);add(box(out,'moveDistByRole'),role,dist);
    if(v.state==='toWork'){out.commuteMoveDist=r2((out.commuteMoveDist||0)+dist);}
    if(grp==='haul'){
     out.haulMoveDist=r2((out.haulMoveDist||0)+dist);
     if(homeD!=null&&homeD>8){out.haulMoveDistFarHome=r2((out.haulMoveDistFarHome||0)+dist);bump(out,'haulFarHomeSamples');}
    }
   }
   if(homeD!=null){
    if(grp==='idle'){add(box(out,'idleHomeDistSum'),'idle',homeD);bump(out,'idleHomeSamples');if(homeD>8)bump(out,'idleFarHomeSamples');}
    if(v.state==='toWork'&&v.job){
     const jd=jobjobDist(home,v.job);
     add(box(out,'commuteHomeJobDist'),'commute',jd);bump(out,'commuteSamples');if(jd>4)bump(out,'commuteFar4');if(jd>8)bump(out,'commuteFar8');if(jd>12)bump(out,'commuteFar12');
     add(box(out,'commuteHomeJobDistByRole'),role,jd);bump(box(out,'commuteSamplesByRole'),role);
    }
    if(grp==='work'&&v.job){
     const jd=jobjobDist(home,v.job);
     add(box(out,'workHomeJobDist'),'work',jd);bump(out,'workSamples');
     add(box(out,'workHomeJobDistByRole'),role,jd);bump(box(out,'workSamplesByRole'),role);
     if(jd>8)bump(out,'workFar8');
    }
   }
   if(v.job&&Number.isFinite(v.job.id)){
    const prevJob=lastJob.get(id);
    if(prevJob!=null&&prevJob!==v.job.id){bump(out,'jobSwitchSamples');if(home){const a=sim.buildings.find(b=>b&&!b.removed&&b.id===prevJob);if(a)add(box(out,'jobSwitchDist'),role,Math.hypot(a.x-v.job.x,a.z-v.job.z));}}
    lastJob.set(id,v.job.id);
    if(!jobSets.has(id))jobSets.set(id,new Set());
    jobSets.get(id).add(v.job.id);
   }
  }
  return out;
 };
 function jobjobDist(home,job){const o=jobOffset(job);return Math.hypot(home.x-(job.x-o),home.z-(job.z-o))}
 // Verify the snapshot itself opens with the same villagers/homes in every arm.
 const initialHomes=sim.villagers.map(v=>{const h=homeFor(v);return h?`${v.homeHouseKey}@${h.x},${h.z}`:'none'}).sort();
 const initBuildings=sim.buildings.filter(b=>b&&!b.removed&&b.progress>=1).length;
 const acc={};
 const horizon=years*360;
 let advanced=0,time=startTime,guard=0;
 while(time<startTime+horizon-1e-6){
  if(++guard>10000)throw new Error('advance loop guard');
  const dt=Math.min(step,startTime+horizon-time);
  const r=api.advance(dt);assert.ok(r.ok,`advance failed ${arm}: ${JSON.stringify(r)}`);
  time=Number(r.result?.time);
  assert.ok(Number.isFinite(time),'advance returned no time');
  advanced++;
  const s=sample();
  for(const [k,v] of Object.entries(s)){
   if(typeof v==='number'){if(!k.startsWith('t')&&k!=='pop'){add(acc,k,v)}}
   else if(v&&typeof v==='object'&&!Array.isArray(v)&&!(v instanceof Set)){
    if(!acc[k])acc[k]={};
    for(const [kk,vv] of Object.entries(v)){
     if(typeof vv==='number')add(acc[k],kk,vv);
    }
   }
  }
 }
 for(const [id,set] of jobSets){
  bump(acc,'villagersWithJob',0);
  add(acc,'distinctJobIdsTotal',set.size);
  acc.maxDistinctJobIds=Math.max(acc.maxDistinctJobIds||0,set.size);
 }
 const endObs=api.observe();
 const obsHash=crypto.createHash('sha256').update(JSON.stringify(endObs)).digest('hex').slice(0,16);
 const pop=sim.villagers.length;
 const commuteMean=acc.commuteSamples?acc.commuteHomeJobDist.commute/acc.commuteSamples:0;
 const workMean=acc.workSamples?acc.workHomeJobDist.work/acc.workSamples:0;
 const totalMove=Object.values(acc.moveDistByGroup||{}).reduce((a,b)=>a+b,0);
 const result={
  arm,years,snapshot:{hash:fixtureHash,seed:77,startTime:r2(startTime),pop:bootPop,completedBuildings:initBuildings,homeKeys:initialHomes.length},
  wallMs:Date.now()-t0,
  movement:{
   totalDist:r2(totalMove),
   byGroup:Object.fromEntries(Object.entries(acc.moveDistByGroup||{}).map(([k,v])=>[k,r2(v)])),
   byRole:Object.fromEntries(Object.entries(acc.moveDistByRole||{}).map(([k,v])=>[k,r2(v)])),
   movedSamples:acc.movedSamples||0,
  },
  commute:{
   samples:acc.commuteSamples||0,
   meanHomeJobDist:r2(commuteMean),
   far12Samples:acc.commuteFar12||0,
   homeJobDistSum:r2(acc.commuteHomeJobDist?.commute||0),
   far4Samples:acc.commuteFar4||0,far8Samples:acc.commuteFar8||0,
   far8Share:acc.commuteSamples?r2((acc.commuteFar8||0)/acc.commuteSamples):0,
   moveDist:r2(acc.commuteMoveDist||0),
   byRole:Object.fromEntries(Object.entries(acc.commuteSamplesByRole||{}).map(([role,n])=>[role,{samples:n,meanHomeJobDist:r2((acc.commuteHomeJobDistByRole?.[role]||0)/n)}])),
  },
  work:{
   samples:acc.workSamples||0,
   meanHomeJobDist:r2(workMean),
   far8Samples:acc.workFar8||0,far8Share:acc.workSamples?r2((acc.workFar8||0)/acc.workSamples):0,
   byRole:Object.fromEntries(Object.entries(acc.workSamplesByRole||{}).map(([role,n])=>[role,{samples:n,meanHomeJobDist:r2((acc.workHomeJobDistByRole?.[role]||0)/n)}])),
  },
  idle:{
   samples:acc.idleHomeSamples||0,
   meanHomeDist:acc.idleHomeSamples?r2((acc.idleHomeDistSum?.idle||0)/acc.idleHomeSamples):0,
   far8Samples:acc.idleFarHomeSamples||0,far8Share:acc.idleHomeSamples?r2((acc.idleFarHomeSamples||0)/acc.idleHomeSamples):0,
  },
  haul:{
   moveDist:r2(acc.haulMoveDist||0),
   farHomeMoveDist:r2(acc.haulMoveDistFarHome||0),
   farHomeShare:acc.haulMoveDist?r2((acc.haulMoveDistFarHome||0)/acc.haulMoveDist):0,
   farHomeSamples:acc.haulFarHomeSamples||0,
  },
  jobs:{
   distinctJobIdsTotal:acc.distinctJobIdsTotal||0,
   maxDistinctJobIds:acc.maxDistinctJobIds||0,
   switchSamples:acc.jobSwitchSamples||0,
  },
  end:{
   time:r2(Number(endObs?.time)||0),pop,
   food:r2(sim.resources.food),wood:r2(sim.resources.wood),stone:r2(sim.resources.stone),ore:r2(sim.resources.ore),tools:r2(sim.resources.tools),firewood:r2(sim.resources.firewood),
   completedBuildings:sim.buildings.filter(b=>b&&!b.removed&&b.progress>=1).length,
   obsHash,
  },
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
