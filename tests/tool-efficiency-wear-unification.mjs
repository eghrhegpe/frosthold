// 统一连续工时磨损（tau=9s/点，统一采石场 η=0.6+0.4c）正式规则不变量测试。
// 不再依赖历史实验 sourcePatch；直接验证已迁移的正式引擎。
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.stack)}}
const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<=eps,`${a} != ${b}`);
const RULE=9, DT=.05;

function disableAll(sim){
 sim.scenario.policies.immigration.mode='none';
 if(sim.scenario.policies.family)sim.scenario.policies.family.mode='none';
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',path:[],lot:null,wait:0,readyAt:0,retryAt:0,wandering:false,age:3600});
}
function prepMini(){
 const g=bootGame(37,{tutorial:false}),{sim}=g;
 disableAll(sim);
 const hall=sim.buildings.find(b=>b.type==='hall');hall.progress=1;hall.stage='complete';hall.active=false;
 Object.assign(sim.resources,{wood:12,stone:0,ore:0,firewood:8,leather:0,clothes:0,health:100,happiness:100,toolWear:0});
 if(sim.resources.foodTypes){for(const k of Object.keys(sim.resources.foodTypes))sim.resources.foodTypes[k]=0;sim.resources.foodTypes.grain=50;}
 sim.resources.food=50;sim.resources.tools=0;
 return g;
}
function addGather(sim){
 const camp=sim.grid.frontierLayoutPlan.selectedCamp;
 sim.seedBuild('gather',camp[0],camp[1]);
 const b=sim.buildings.at(-1);b.progress=1;b.active=true;b.priority=3;b.staffLimit=1;
 return b;
}
function addPit(sim){
 let best=null;
 for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++){
  const cells=sim.footprintCells('stonePit',x,z,0);
  if(!cells.every(t=>t&&t.type!=='water'&&!t.build&&!t.road))continue;
  const rc=cells.filter(t=>t&&t.type==='rock').length;
  if(rc>0&&(!best||rc>best.rc))best={x,z,rc};
 }
 assert.ok(best,'rock pit site');
 sim.seedBuild('stonePit',best.x,best.z);
 const b=sim.buildings.at(-1);b.progress=1;b.active=true;b.priority=3;b.staffLimit=1;
 return b;
}
function wrapWear(sim){
 const acc={points:0,spent:0,events:[]},orig=sim.p2.afterCycle;
 sim.p2.afterCycle=function(v,b,points,action){
  const before=sim.resources.tools;
  const r=orig.apply(this,arguments);
  if(Number(points)>0&&action===null){acc.points+=Number(points);acc.events.push({points:Number(points),type:b?.type??null});}
  acc.spent+=Math.max(0,before-sim.resources.tools);
  return r;
 };
 return acc;
}
function advanceStable(g,seconds,step=DT,keepWood=false){
 const {sim,api}=g,n=Math.round(seconds/step);
 for(let i=0;i<n;i++){
  sim.resources.health=100;sim.resources.happiness=100;
  if(keepWood)sim.resources.wood=Math.max(sim.resources.wood,12);
  const r=api.advance(step);assert.ok(r.ok);
 }
}
function syntheticCycle(kind,tools){
 const g=prepMini(),{sim,api}=g;
 const b=kind==='stonePit'?addPit(sim):addGather(sim);
 sim.resources.tools=tools;sim.resources.toolWear=0;
 const v=sim.villagers[0];
 b.workers=[v];Object.assign(v,{job:b,state:'working',x:b.x-.5,z:b.z-.5,wait:0,workCycleBasis:6,bed:undefined});
 const wear=wrapWear(sim);
 const drop=kind==='stonePit'?()=>sim.groundLots.some(l=>l.kind==='stone'):()=>sim.groundLots.some(l=>l.kind==='food');
 let ticks=0;
 while(!drop()&&ticks<1200){sim.stepVillagers(DT);ticks++;}
 assert.ok(drop(),'cycle completed '+kind+' tools='+tools);
 return {seconds:+(ticks*DT).toFixed(5),wearPoints:wear.points,toolsAfter:sim.resources.tools,toolWear:sim.resources.toolWear,coverage:sim.p2.tools.coverage()};
}

check('TU1 standard full coverage: gather 6s saves 4s and accrues 4/6 point -> S/W=6',()=>{
 const full=syntheticCycle('gather',1),bare=syntheticCycle('gather',0);
 near(full.seconds,6,0.06);near(full.wearPoints,full.seconds/RULE,1e-6);
 near(bare.seconds,10,0.06);assert.equal(bare.wearPoints,0);
 const saved=bare.seconds-full.seconds;
 near(saved,4,0.08);near(saved/full.wearPoints,6,0.2);
});

check('TU2 unified stone curve: full 12s wear 4/3, bare 20s zero wear, S/W=6',()=>{
 const full=syntheticCycle('stonePit',1),bare=syntheticCycle('stonePit',0);
 near(full.seconds,12,0.06);near(full.wearPoints,full.seconds/RULE,1e-6);
 near(bare.seconds,20,0.06);assert.equal(bare.wearPoints,0);
 const saved=bare.seconds-full.seconds;
 near(saved,8,0.08);near(saved/full.wearPoints,6,0.2);
});

check('TU3 fractional wear survives native save/restore and continuation matches',()=>{
 const g=prepMini();addGather(g.sim);g.sim.resources.tools=1;
 advanceStable(g,12,0.05,true);
 const wear0=g.sim.resources.toolWear,time0=g.sim.gameTime,tools0=g.sim.resources.tools;
 assert.ok(wear0>0&&wear0<40&&wear0%1>1e-6,'fractional wear produced: '+wear0);
 const raw=g.api.snapshot().raw;
 const re=bootGame(37,{tutorial:false,nativeRaw:raw});
 near(re.sim.resources.toolWear,wear0,1e-9);
 assert.ok(re.sim.resources.toolWear%1>1e-6,'fraction preserved not floored');
 assert.equal(re.sim.resources.tools,tools0);near(re.sim.gameTime,time0,1e-9);
 // Two cold loads must continue deterministically from the same fractional remainder.
 const re2=bootGame(37,{tutorial:false,nativeRaw:raw});
 advanceStable(re,10,0.05,true);advanceStable(re2,10,0.05,true);
 near(re.sim.resources.toolWear,re2.sim.resources.toolWear,1e-9);
 assert.equal(re.sim.resources.tools,re2.sim.resources.tools);
 assert.equal(re.sim.gameTime,re2.sim.gameTime);
 assert.ok(re.sim.resources.toolWear>wear0,'fraction participates in further wear');
});

check('TU4 crossing 40-threshold spends exactly one tool, keeps fractional remainder and bounds S/W',()=>{
 const g=prepMini();const b=addGather(g.sim);
 g.sim.resources.tools=2;g.sim.resources.toolWear=39.9;
 const wear=wrapWear(g.sim);
 let crossed=false;
 for(let i=0;i<160&&!crossed;i++){
  g.api.advance(0.05);
  if(g.sim.resources.tools===1){
   crossed=true;
   assert.ok(g.sim.resources.toolWear>=0&&g.sim.resources.toolWear<0.5,'remainder '+g.sim.resources.toolWear);
   assert.equal(wear.spent,1);
  }
 }
 assert.ok(crossed,'threshold crossing observed');
 const wAfter=g.sim.resources.toolWear;
 g.api.advance(0.05);
 assert.equal(g.sim.resources.tools,1);
 assert.ok(g.sim.resources.toolWear>=wAfter-1e-9);
});

check('TU5 zero stock freezes wear; replenishment resumes from fractional remainder',()=>{
 const g=prepMini();addGather(g.sim);
 g.sim.resources.tools=1;g.sim.resources.toolWear=39.9;
 const wear=wrapWear(g.sim);
 let exhausted=false;
 for(let i=0;i<200&&!exhausted;i++){g.api.advance(0.05);if(g.sim.resources.tools===0)exhausted=true;}
 assert.ok(exhausted,'only tool consumed');
 const wearAt=wear.points,rem=g.sim.resources.toolWear;
 advanceStable(g,8,0.05,true);
 assert.equal(g.sim.resources.tools,0);
 assert.equal(wear.points,wearAt,'no wear without stock');
 near(g.sim.resources.toolWear,rem,1e-9);
 g.sim.resources.tools=1;
 advanceStable(g,3,0.05,true);
 assert.ok(wear.points>wearAt,'wear resumes after replenishment');
 assert.ok(g.sim.p2.tools.coverage()>0);
});

check('TU6 interruption keeps fractional work-time wear with no completed action charge',()=>{
 const g=prepMini();const b=addGather(g.sim);g.sim.resources.tools=1;
 const wear=wrapWear(g.sim);
 let interrupted=false;
 for(let i=0;i<200&&!interrupted;i++){
  g.api.advance(0.05);
  const v=g.sim.villagers.find(v=>v.job===b&&v.state==='working'&&v.wait>=0.6);
  if(v){
   assert.equal(g.sim.groundLots.filter(l=>l.kind==='food').length,0,'no completed action before interruption');
   const w0=wear.points,ev0=wear.events.length;
   assert.ok(w0>0&&w0<1,'fractional wear before interrupt '+w0);
   g.sim.releaseVillager(v);b.staffLimit=0;
   for(const w of g.sim.villagers)if(w!==v)Object.assign(w,{job:null,state:'idle',retryAt:1e9});
   interrupted=true;
   advanceStable(g,6,0.05,true);
   near(wear.points,w0,1e-9);
   assert.equal(wear.events.length,ev0,'no discrete completion charge after interrupt');
   assert.equal(g.sim.groundLots.filter(l=>l.kind==='food').length,0);
  }
 }
 assert.ok(interrupted,'interruption observed');
});

check('TU7 same duration with 0.05 vs 0.5 outer advance matches wear, tools and deliveries',()=>{
 function run(step){
  const g=prepMini();addGather(g.sim);g.sim.resources.tools=1;
  advanceStable(g,30,step,true);
  return {t:+g.sim.gameTime.toFixed(6),tools:g.sim.resources.tools,wear:+g.sim.resources.toolWear.toFixed(6),deliveries:Object.fromEntries(Object.entries(g.sim.deliveries).map(([k,v])=>[k,+v.toFixed(6)]))};
 }
 assert.deepEqual(run(0.05),run(0.5));
});

check('TU8 service work accrues zero wear while selected production work accrues continuous wear',()=>{
 const g=prepMini();const {api,sim}=g;const v=sim.villagers[0];
 const spot=api.sites('market',sim.grid.length)[0];assert.ok(spot,'market site');sim.seedBuild('market',...spot);const market=sim.buildings.at(-1);
 market.active=true;market.workers=[v];v.job=market;v.state='working';v.wait=6-.001;v.workCycleBasis=6;
 sim.resources.tools=2;sim.resources.toolWear=0;
 const wear=wrapWear(sim);
 sim.stepVillagers(DT);
 assert.equal(wear.points,0);assert.equal(sim.resources.toolWear,0);assert.equal(sim.resources.tools,2);
 const b=addGather(sim);const w=sim.villagers[1];b.workers=[w];Object.assign(w,{job:b,state:'working',x:b.x-.5,z:b.z-.5,wait:0,workCycleBasis:6});
 for(let i=0;i<20;i++)sim.stepVillagers(DT);
 near(wear.points,1/RULE*DT*20,1e-9);
});

console.log('TOOL-CONTINUOUS-WEAR '+passed+'/'+(passed+failed));
process.exitCode=failed?1:0;
