// R10-G controlled processing lab: abundant grain, short run, many carriers.
// The game source is unchanged; __R10_GRIND__ is enabled only in this VM.
import {boot} from '../balance/sim.mjs';
import {writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url));
const DT=.05;
const SECONDS=180;
const DEPOT={x:1.8,z:1.8};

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
function queueSnapshot(s){
 let rawWaiting=0,foodWaiting=0,millIncoming=0,waitingLots=0;
 for(const l of s.groundLots){
  if(l.kind==='rawGrain'){
   if(l.mill)millIncoming+=l.amount||0;
   else if(!l.worker)rawWaiting+=l.amount||0;
  }else if(l.kind==='food'&&!l.worker)foodWaiting+=l.amount||0;
  if(!l.worker)waitingLots++;
 }
 return {rawWaiting,foodWaiting,millIncoming,waitingLots};
}
function runVariant(v){
 const s=boot({factor:'r10Grind'});
 s.seed=101;
 s.raid=Infinity;
 s.resources.wood=2000;
 s.resources.firewood=200;
 s.resources.autoFarm=false;
 for(const b of s.buildings)if(b.type==='lumber')b.active=false;
 if(v.mill){
  if(!freeGrass(s,'mill',6,4))throw new Error('mill site unavailable');
  s.seedBuild('mill',6,4);
 }
 const granaries=placeNear(s,'granary',10);
 while(s.villagers.length<12)s.spawnVillager();
 // R10-review：强制人数接口已移除，手磨改由工作量/劳力驱动；此处仅保留历史脚本可运行性。
 if(s.p2.r10Grind){s.p2.r10Grind.setWorkers?.(v.workers);if(v.force!=null)s.p2.r10Grind.force?.(v.force)}
 else console.warn(`[process-lab] p2.r10Grind 已移除，${v.id} 变体按自动工作量规则运行`);
 // p2.food.add('grain') books edible grain/food types; the hand-mill input is
 // the rawGrain ledger. Set it directly for this controlled supply test.
 s.resources.rawGrain=240;
 const grainAdded=240;
 const start={food:s.resources.food,raw:s.totalGrain(),deliveries:{...s.deliveries}};
 let hallDropped=0,millDropped=0,hallWork=0,millWork=0,haulSeconds=0,personSeconds=0;
 let samples=0,q={rawWaiting:0,foodWaiting:0,millIncoming:0,waitingLots:0};
 s.observe({
  sow(){},frost(){},consume(){},
  drop(_v,b,kind,amount){
   if(kind!=='food')return;
   if(b?.type==='hall')hallDropped+=amount;
   if(b?.type==='mill')millDropped+=amount;
  }
 });
 for(let i=0;i<SECONDS/DT;i++){
  for(const villager of s.villagers){
   personSeconds+=DT;
   if(villager.state==='working'&&villager.job?.type==='hall')hallWork+=DT;
   if(villager.state==='working'&&villager.job?.type==='mill')millWork+=DT;
   if(['toPickup','return'].includes(villager.state))haulSeconds+=DT;
  }
  s.stepWorld(DT);
  if(i%40===0){
   const qq=queueSnapshot(s);samples++;
   for(const k of Object.keys(q))q[k]+=qq[k];
  }
 }
 const end={
  food:s.resources.food,rawStore:s.totalGrain(),
  millGrain:s.buildings.reduce((a,b)=>a+(b.millGrain||0),0),
  rawLoose:s.groundLots.filter(l=>l.kind==='rawGrain').reduce((a,l)=>a+(l.amount||0),0),
  foodLoose:s.groundLots.filter(l=>l.kind==='food').reduce((a,l)=>a+(l.amount||0),0),
  hallCrew:s.buildings.find(b=>b.type==='hall')?.workers?.length||0,
  millCrew:s.buildings.filter(b=>b.type==='mill').reduce((a,b)=>a+(b.workers?.length||0),0)
 };
 const deliveries={food:(s.deliveries.food||0)-(start.deliveries.food||0)};
 return {
  id:v.id,mill:v.mill,workers:v.workers,force:v.force??null,granaries,grainAdded,
  start,end,
  hallDropped:+hallDropped.toFixed(2),millDropped:+millDropped.toFixed(2),
  foodDelivered:+deliveries.food.toFixed(2),
  hallWorkSeconds:+hallWork.toFixed(1),millWorkSeconds:+millWork.toFixed(1),
  haulSeconds:+haulSeconds.toFixed(1),personSeconds:+personSeconds.toFixed(1),
  hallWorkPct:+(100*hallWork/personSeconds).toFixed(2),
  millWorkPct:+(100*millWork/personSeconds).toFixed(2),
  haulPct:+(100*haulSeconds/personSeconds).toFixed(2),
  queueAvg:Object.fromEntries(Object.entries(q).map(([k,x])=>[k,+(x/Math.max(1,samples)).toFixed(2)])),
  grindState:s.p2.r10Grind?.state??null
 };
}
const variants=[
 {id:'hand1',mill:0,workers:1,force:1},
 {id:'hand3',mill:0,workers:3,force:3},
 {id:'hand5',mill:0,workers:5,force:5},
 {id:'hand3-auto',mill:0,workers:3,force:null},
 {id:'water1',mill:1,workers:1,force:0},
 {id:'water+hand3',mill:1,workers:3,force:3}
];
const rows=variants.map(runVariant);
writeFileSync(resolve(here,'output/process-lab.json'),JSON.stringify(rows,null,2)+'\n');
const cols=['id','mill','workers','force','grainAdded','hallDropped','millDropped','foodDelivered','hallWorkSeconds','millWorkSeconds','haulPct','end.rawStore','end.millGrain','end.foodLoose','queueAvg'];
writeFileSync(resolve(here,'output/process-lab.csv'),cols.join(',')+'\n'+rows.map(r=>cols.map(k=>{
 const v=k.startsWith('end.')?r.end[k.slice(4)]:k==='queueAvg'?JSON.stringify(r.queueAvg):r[k];
 return JSON.stringify(v??'');
}).join(',')).join('\n')+'\n');
console.table(rows.map(r=>({id:r.id,hall:r.hallDropped,water:r.millDropped,delivered:r.foodDelivered,hallSec:r.hallWorkSeconds,millSec:r.millWorkSeconds,raw:r.end.rawStore,foodLoose:r.end.foodLoose,queue:r.queueAvg})));
