// R10-G2: 180s single-water-mill logistics decomposition.
// Uses the exact R10-G process-lab bootstrap; no production values are changed.
import {boot} from '../balance/sim.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url));
const DT=.05, SECONDS=180, DEPOT={x:1.8,z:1.8};
function freeGrass(s,type,x,z){
 return s.canPlace(type,x,z,0)&&s.footprintCells(type,x,z,0).every(c=>c&&c.type==='grass');
}
function placeNear(s,type,count,center=DEPOT){
 const spots=[];
 for(const t of s.grid){
  const x=t.wx+.5,z=t.wz+.5;
  if(freeGrass(s,type,x,z))spots.push({x,z});
 }
 spots.sort((a,b)=>Math.hypot(a.x-center.x,a.z-center.z)-Math.hypot(b.x-center.x,b.z-center.z)||a.x-b.x||a.z-b.z);
 let n=0;
 for(const p of spots){
  if(n>=count)break;
  if(!freeGrass(s,type,p.x,p.z))continue;
  s.seedBuild(type,p.x,p.z);n++;
 }
 return n;
}
function lotStats(s,mill){
 const raw=s.groundLots.filter(l=>l.kind==='rawGrain');
 const food=s.groundLots.filter(l=>l.kind==='food'&&l.fx===mill.x&&l.fz===mill.z);
 const incoming=raw.filter(l=>l.mill===mill);
 return {
  rawStore:s.totalGrain(),
  millGrain:mill.millGrain||0,
  incomingAmount:incoming.reduce((a,l)=>a+l.amount,0),
  incomingLots:incoming.length,
  rawLooseAmount:raw.filter(l=>!l.mill).reduce((a,l)=>a+l.amount,0),
  rawUnreservedAmount:raw.filter(l=>!l.mill&&!l.worker).reduce((a,l)=>a+l.amount,0),
  rawReservedAmount:raw.filter(l=>!l.mill&&l.worker).reduce((a,l)=>a+l.amount,0),
  rawInTransitAmount:raw.filter(l=>l.mill&&l.worker).reduce((a,l)=>a+l.amount,0),
  foodWaitLots:food.filter(l=>!l.worker).length,
  foodWaitAmount:food.filter(l=>!l.worker).reduce((a,l)=>a+l.amount,0),
  foodReservedLots:food.filter(l=>l.worker).length,
  foodReservedAmount:food.filter(l=>l.worker).reduce((a,l)=>a+l.amount,0)
 };
}

const extraFactors=process.env.G2_FACTORS?process.env.G2_FACTORS.split(','):[];
const tag=process.env.G2_TAG||'baseline';
const s=boot({factor:['r10Grind',...extraFactors]});
s.seed=101;s.raid=Infinity;
s.resources.wood=2000;s.resources.firewood=200;s.resources.autoFarm=false;
for(const b of s.buildings)if(b.type==='lumber')b.active=false;
if(!freeGrass(s,'mill',6,4))throw new Error('mill site unavailable');
s.seedBuild('mill',6,4);
const granaries=placeNear(s,'granary',10);
while(s.villagers.length<12)s.spawnVillager();
// R10-review：强制人数接口已移除；水磨连续性改由本机原料/成品缓冲决定。
if(s.p2.r10Grind){s.p2.r10Grind.setWorkers?.(1);s.p2.r10Grind.force?.(0)}
else console.warn('[logistics-lab] p2.r10Grind 已移除，按当前生产规则运行');
s.resources.rawGrain=240;
const mill=s.buildings.find(b=>b.type==='mill');
const start={food:s.resources.food,raw:s.totalGrain(),deliveries:{...s.deliveries}};
const events={supply:[],output:[],releases:[],millReceipts:[]};
let millFood=0, rawReceived=0;
const phaseSeconds={process:0,rawSupply:0,outputHaul:0,walkToMill:0,sourceWait:0,outputBlock:0,noRawAnywhere:0,other:0};
const personStateSeconds={};
const samples=[];
const origPush=s.groundLots.push.bind(s.groundLots);
s.groundLots.push=function(l){
 if(l?.kind==='rawGrain'&&l.mill===mill){
  events.supply.push({t:+s.time.toFixed(2),amount:l.amount,sourceX:+l.x.toFixed(2),sourceZ:+l.z.toFixed(2),distance:+Math.hypot(l.x-mill.x,l.z-mill.z).toFixed(2)});
 }
 return origPush(l);
};
const origSplice=s.groundLots.splice.bind(s.groundLots);
s.groundLots.splice=function(start,deleteCount,...rest){
 const removed=this.slice(start,start+(deleteCount??this.length-start));
 for(const l of removed){
  if(l?.mill===mill&&l.kind==='rawGrain'){
   rawReceived+=l.amount;
   events.millReceipts.push({t:+s.time.toFixed(2),amount:l.amount});
  }
 }
 return origSplice(start,deleteCount,...rest);
};
s.observe({sow(){},frost(){},consume(){},drop(_v,b,kind,amount){
 if(kind==='food'&&b?.type==='mill'){
  millFood+=amount;
  events.output.push({t:+s.time.toFixed(2),amount});
 }
}});
for(let i=0;i<SECONDS/DT;i++){
 const before=s.villagers.map(v=>({job:v.job?.type,state:v.state}));
 const q0=lotStats(s,mill);
 s.stepWorld(DT);
 const q=lotStats(s,mill);
 const millWorker=s.villagers.find(v=>v.job?.type==='mill');
 const rawCarrier=s.villagers.some(v=>v.lot?.mill||(v.carry==='rawGrain'&&v.state==='return'));
 const outputCarrier=s.villagers.some(v=>(v.lot?.fx===mill.x&&v.lot?.fz===mill.z&&v.lot?.kind==='food')||(v.carry==='food'&&v.state==='return'));
 let phase='other';
 if(millWorker?.state==='working')phase='process';
 else if(rawCarrier)phase='rawSupply';
 else if(outputCarrier)phase='outputHaul';
 else if(millWorker?.state==='toWork')phase='walkToMill';
 else if(q.foodWaitLots>=2)phase='outputBlock';
 else if(q.millGrain+q.incomingAmount<=0&&q.rawStore>0)phase='sourceWait';
 else if(q.rawStore<=0&&q.rawLooseAmount<=0)phase='noRawAnywhere';
 phaseSeconds[phase]+=DT;
 for(const v of s.villagers){
  let key=v.state;
  if(v.lot?.mill)key='rawSupply_'+v.state;
  else if(v.lot?.kind==='food'&&v.lot.fx===mill.x&&v.lot.fz===mill.z)key='foodOutput_'+v.state;
  personStateSeconds[key]=(personStateSeconds[key]||0)+DT;
 }
 for(let j=0;j<s.villagers.length;j++){
  const b=before[j],v=s.villagers[j];
  if(b?.job==='mill'&&v.job?.type!=='mill'&&v.state==='idle'){
   let reason='other';
   if(q.foodWaitLots>=2)reason='outputWaiting';
   else if(q.millGrain<=0&&q.incomingAmount<=0&&q.rawStore>0)reason='noMillGrainButStore';
   else if(q.millGrain<=0&&q.incomingAmount<=0)reason='noRawAvailable';
   events.releases.push({t:+s.time.toFixed(2),reason,...q});
  }
 }
 if(i%40===0)samples.push({t:+s.time.toFixed(1),phase,...q});
}
const end=lotStats(s,mill);
const foodDelivered=(s.deliveries.food||0)-(start.deliveries.food||0);
const rawDeliveredToStorage=(s.deliveries.rawGrain||0)-(start.deliveries.rawGrain||0);
const summary={
 tag,factors:['r10Grind',...extraFactors],
 seed:101,seconds:SECONDS,granaries,mill:{x:mill.x,z:mill.z},
 theoreticalFood:SECONDS/5*6,
 foodDropped:millFood,foodDelivered,
 batches:events.output.length,
 rawReceivedToMill:rawReceived,
 rawSupplyTrips:events.supply.length,
 rawSupplyDistanceAvg:events.supply.reduce((a,e)=>a+e.distance,0)/Math.max(1,events.supply.length),
 rawSupplyDistanceMax:Math.max(0,...events.supply.map(e=>e.distance)),
 releaseCount:events.releases.length,
 releaseReasons:events.releases.reduce((a,e)=>(a[e.reason]=(a[e.reason]||0)+1,a),{}),
 phaseSeconds:Object.fromEntries(Object.entries(phaseSeconds).map(([k,v])=>[k,+v.toFixed(1)])),
 personStateSeconds:Object.fromEntries(Object.entries(personStateSeconds).map(([k,v])=>[k,+v.toFixed(1)])),
 end,
 rawDeliveredToStorage,
 conservation:{
  startRaw:240,
  stored:end.rawStore,
  millBuffer:end.millGrain+end.incomingAmount,
  groundRaw:end.rawLooseAmount,
  consumedToFood:millFood,
  accounted:end.rawStore+end.millGrain+end.incomingAmount+end.rawLooseAmount+millFood,
  unaccounted:240-(end.rawStore+end.millGrain+end.incomingAmount+end.rawLooseAmount+millFood)
 },
 events
};
mkdirSync(resolve(here,'output'),{recursive:true});
writeFileSync(resolve(here,`output/logistics-lab-${tag}.json`),JSON.stringify(summary,null,2)+'\n');
writeFileSync(resolve(here,`output/logistics-samples-${tag}.json`),JSON.stringify(samples,null,2)+'\n');
console.log(JSON.stringify({theoretical:summary.theoreticalFood,dropped:millFood,delivered:foodDelivered,batches:summary.batches,rawReceived,supplyTrips:summary.rawSupplyTrips,avgDist:+summary.rawSupplyDistanceAvg.toFixed(2),releases:summary.releaseCount,reasons:summary.releaseReasons,phase:summary.phaseSeconds,end,conservation:summary.conservation},null,2));
