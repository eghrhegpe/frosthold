// 合成人口规模性能探针：仅用于 stepWorld 吞吐/耗时研究，不是合法经济可持续性证据。
// 通过直接注入资源/居民/预完工建筑构造 50/100/200/500 压力世界；不调用生产规则、不保存为玩家档。
// 运行：node experiments/population-scale-probe.mjs --out=experiments/fixtures/population-capacity/scale.json
import fs from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import inspector from 'node:inspector';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';

const args=process.argv.slice(2);
const arg=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const outPath=arg('out',path.resolve(import.meta.dirname,'fixtures/population-capacity/scale.json'));
const ticksArg=Number(arg('ticks',30));
const warmArg=arg('warm','');
const only=arg('suite','all');
const profile=arg('profile','0')==='1';
const useF3=arg('f3','0')==='1';
const profileOut=arg('profileOut',path.resolve(import.meta.dirname,'fixtures/population-capacity/step-profile.cpuprofile'));
const r2=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const maxPatch=s=>s.replace('const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;','const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=256;');

function placeBuildings(sim,type,want,startX=0,startZ=0){
 const d=sim.buildingDefs[type],w=d.w,dep=d.d,hw=sim.GRID_W/2,hh=sim.GRID_H/2;
 let placed=0;
 for(let wz=startZ;wz<sim.GRID_H-dep+1&&placed<want;wz++)for(let wx=startX;wx<sim.GRID_W-w+1&&placed<want;wx++){
  const x=wx-hw+w/2,z=wz-hh+dep/2;
  const cells=sim.footprintCells(type,x,z,0);
  if(cells.every(t=>t&&t.type==='grass'&&!t.build&&!t.road)){
   sim.seedBuild(type,x,z);placed++;
   wx+=w-1;
  }
 }
 return placed;
}

async function runScenario({id,suite,size,pop,housingMode='wood',plots=null,mapLabel=null}){
 const seed=11;const wallStart=performance.now();
 const {sim,api}=bootGame(seed,{search:`?new=1&seed=${seed}&size=${size}`,sourcePatch:useF3?makeF3SourcePatch(size):maxPatch});
 const hall=sim.buildings[0];hall.progress=1;hall.materialsRequired=0;hall.materialsDelivered=0;hall.stage='complete';
 // Synthetic resource injection for performance only.
 const r=sim.resources;r.wood=1e7;r.stone=1e7;r.firewood=1e7;r.tools=1e4;
 for(const k of Object.keys(r.foodTypes||{}))r.foodTypes[k]=1e7;
 r.health=100;
 try{sim.scenario.environment.events.raids=false;}catch{}
 const beds=housingMode==='stone'?5:3;
 const houseNeed=Math.max(0,Math.ceil((pop-5)/beds));
 const placedHouses=placeBuildings(sim,housingMode==='stone'?'stoneHouse':'house',houseNeed);
 const plotNeed=plots??pop;
 const placedPlots=placeBuildings(sim,'plot',plotNeed);
 const placedLumber=placeBuildings(sim,'lumber',Math.max(1,Math.ceil(pop/100)));
 const placedGather=placeBuildings(sim,'gather',Math.max(1,Math.ceil(pop/100)));
 let placedWoodcutter=0;
 try{placedWoodcutter=placeBuildings(sim,'woodcutter',Math.max(1,Math.ceil(pop/100)));}catch{}
 // Spawn exactly target population (strict frontier starts with 5).
 const toSpawn=Math.max(0,pop-sim.villagers.length);
 const tSpawn0=performance.now();
 for(let i=0;i<toSpawn;i++)sim.spawnVillager();
 const spawnMs=performance.now()-tSpawn0;
 // Make all synthetic villagers immediately work-eligible (no 30s settling), then assign real jobs via real AI.
 for(const v of sim.villagers){v.readyAt=0;}
 let assigned=0;
 for(const v of sim.villagers){try{if(sim.assignIdle(v))assigned++;}catch{}}
 let activeSlots=0;for(const v of sim.villagers)if(v.slot>=0)activeSlots++;
 // Warmup 1 game-second, then measured ticks. dt=0.05 (one world tick).
 const warm=warmArg!==''?Number(warmArg):(pop>=400?2:pop>=200?4:8);
 for(let i=0;i<warm;i++)sim.stepWorld(0.05);
 const n=Number(arg('ticks',profile?20:(pop>=400?2:pop>=200?4:Math.min(ticksArg,12))));
 const samples=new Array(n);
 let session=null;
 if(profile){session=new inspector.Session();session.connect();const post=(m,p)=>new Promise((res,rej)=>session.post(m,p,(e,r)=>e?rej(e):res(r)));await post('Profiler.enable');await post('Profiler.setSamplingInterval',{interval:500});await post('Profiler.start');}
 const t0=performance.now();
 for(let i=0;i<n;i++){const a=performance.now();sim.stepWorld(0.05);samples[i]=performance.now()-a;}
 const totalMs=performance.now()-t0;
 const rawSamples=samples.slice();
 if(profile){const post=(m,p)=>new Promise((res,rej)=>session.post(m,p,(e,r)=>e?rej(e):res(r)));const r=await post('Profiler.stop');session.disconnect();fs.mkdirSync(path.dirname(profileOut),{recursive:true});fs.writeFileSync(profileOut,JSON.stringify(r.profile));}
 samples.sort((a,b)=>a-b);
 const pct=p=>samples[Math.min(samples.length-1,Math.floor((samples.length-1)*p))];
 const counts={};for(const t of sim.grid)counts[t.type]=(counts[t.type]||0)+1;
 const states={};for(const v of sim.villagers)states[v.state]=(states[v.state]||0)+1;
 const jobs={};for(const v of sim.villagers){const k=v.job?.type||'none';jobs[k]=(jobs[k]||0)+1;}
 const obs=api.observe();
 return {
  id,suite,synthetic:true,variant:useF3?'F3':'default-current',evidence:'synthetic-performance-only-not-legal-sustainability',
  seed,size,mapCells:sim.grid.length,terrain:counts,mapLabel,
  requested:{pop,houses:houseNeed,housingMode,plots:plotNeed},
  placed:{houses:placedHouses,plots:placedPlots,lumber:placedLumber,gather:placedGather,woodcutter:placedWoodcutter,totalBuildings:sim.buildings.length},
  pop:sim.villagers.length,popCap:sim.popCap(),housed:sim.villagers.filter(v=>v.homeHouseKey).length,renderSlots:activeSlots,unrendered:sim.villagers.length-activeSlots,
  assignedJobs:assigned,states,jobs,
  spawnMs:r2(spawnMs,1),ticks:n,dt:0.05,
  tickMs:{mean:r2(totalMs/n,3),median:r2(samples[Math.floor(n/2)],3),p95:r2(pct(.95),3),max:r2(samples[n-1],3),total:r2(totalMs,1),raw:rawSamples.map(v=>r2(v,2))},
  observed:{time:r2(obs.time,1),season:obs.seasonIndex,food:r2(obs.resources.food,1),laborIdle:obs.labor?.idle??null,buildings:obs.buildings?.length??null},
 };
}

const targets=[
 {id:'target-50',suite:'target',size:22,pop:50,plots:50},
 {id:'target-100',suite:'target',size:36,pop:100,plots:100},
 {id:'target-200',suite:'target',size:36,pop:200,plots:200},
 {id:'target-500',suite:'target',size:64,pop:500,plots:500,housingMode:'stone'},
];
const sweeps=[
 // Fixed map (36) + fixed building layout, vary population only (population cap is intentionally over-subscribed).
 {id:'pop-50-on36',suite:'population-sweep',size:36,pop:50,plots:60},
 {id:'pop-100-on36',suite:'population-sweep',size:36,pop:100,plots:60},
 {id:'pop-200-on36',suite:'population-sweep',size:36,pop:200,plots:60},
 {id:'pop-500-on36',suite:'population-sweep',size:36,pop:500,plots:60},
 // Fixed pop=100 + fixed ~buildings, vary map area.
 {id:'map-22',suite:'map-sweep',size:22,pop:100,plots:60},
 {id:'map-36',suite:'map-sweep',size:36,pop:100,plots:60},
 {id:'map-64',suite:'map-sweep',size:64,pop:100,plots:60},
 {id:'map-96',suite:'map-sweep',size:96,pop:100,plots:60},
 // Fixed pop=100 + map36, vary plot count (building density).
 {id:'plots-40',suite:'building-sweep',size:36,pop:100,plots:40},
 {id:'plots-120',suite:'building-sweep',size:36,pop:100,plots:120},
 {id:'plots-240',suite:'building-sweep',size:36,pop:100,plots:240},
];
let list=only==='all'?[...targets,...sweeps]:only==='target'?targets:only==='sweeps'?sweeps:[...targets,...sweeps].filter(s=>s.id.includes(only)||s.suite===only);
const results=[];
for(const cfg of list){
 const r=await runScenario(cfg);results.push(r);
 console.error(r.id,'pop',r.pop,'buildings',r.placed.totalBuildings,'meanMs',r.tickMs.mean,'p95',r.tickMs.p95,'renderSlots',r.renderSlots,'unrendered',r.unrendered);
}
fs.mkdirSync(path.dirname(outPath),{recursive:true});
fs.writeFileSync(outPath,JSON.stringify({kind:'population-scale-synthetic-probe',note:'合成压力世界仅用于性能/吞吐研究，不代表合法经济可持续性；直接注入资源、完工建筑、居民并清零 readyAt。',generatedAt:new Date().toISOString(),ticks:ticksArg,results},null,2)+'\n');
console.error('wrote',outPath);
