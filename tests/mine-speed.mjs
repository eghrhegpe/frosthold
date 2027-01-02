// Short actual production fixtures; controlled actor assignments only in MS1-7.
// MS8 starts the real zero-tool world and executes only legal public actions.
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import {snap,diffSnap,ZERO,sameSnap} from '../experiments/economy-accounting.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.stack)}}
const dt=.05,near=(a,b,eps=1e-8)=>Math.abs(a-b)<=eps;
const BASE=BALANCE.workInterval, WEAR_EDGE=BALANCE.toolWearLimit-1, ORE=BALANCE.recipes.mine.outputs.ore;
const SMITH=BALANCE.recipes.blacksmith;
const etaFor=(tools,posts=2)=>TOOL_RULE.noToolMult+TOOL_RULE.fullSpan*Math.min(1,tools/posts);
const WEAR_PER_POINT=BALANCE.toolWearSecondsPerPoint??9;
const totalWear=(ticks,tools,actual=2)=>ticks*dt*Math.min(actual,tools)/WEAR_PER_POINT;
function fixture(tools,bonus=false){
 const {sim,api,snapshot}=bootGame(37,{tutorial:false});
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers){Object.assign(v,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false});}
 function add(type,at=null){
  const sites=api.sites(type,sim.grid.length);
  const [x,z,rot]=at?sites.sort((a,b)=>Math.hypot(a[0]-at.x,a[1]-at.z)-Math.hypot(b[0]-at.x,b[1]-at.z))[0]:sites[0];
  sim.seedBuild(type,x,z,rot);return sim.buildings.at(-1);
 }
 const mine=add('mine'),v=sim.villagers[0],second=add('gather'),w=sim.villagers[1];
 sim.resources.happiness=100;sim.resources.tools=tools;sim.resources.toolWear=0;sim.resources.ore=0;
 mine.stopAt=100;mine.active=true;mine.workers=[v];
 Object.assign(v,{job:mine,state:'working',wait:0,x:mine.x+1,z:mine.z,tx:mine.x+1,tz:mine.z});
 // Second real roster member keeps half coverage stable without completing a cycle.
 second.active=true;second.workers=[w];Object.assign(w,{job:second,state:'working',wait:-1000});
 if(bonus){
  sim.resources.peopleExperiment=true;for(const actor of sim.villagers)actor.age=3600;v.educated=true;
  const market=add('market',v),vendor=sim.villagers[2];
  market.workers=[vendor];vendor.job=market;vendor.state='working';vendor.wait=-1000;
 }
 assert.equal(sim.p2.tools.actual(),2);
 const step=()=>{sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt)};
 return {sim,api,snapshot,mine,v,w,step,lot:()=>sim.groundLots.find(l=>l.source==='mine'&&l.kind==='ore')};
}
function cycle(f,max=250){let n=0;while(!f.lot()&&n<max){f.step();n++;}assert.ok(f.lot(),'no production batch');return n;}
function ticks(duration){let x=0,n=0;while(x<duration){x+=dt;n++}return n;}
function checkBatch(f,before,want=ORE){const delta=diffSnap(before,snap(f.sim));assert.ok(sameSnap(delta,{...ZERO(),ore:want}),JSON.stringify(delta));assert.equal(f.lot().amount,want);}
for(const tools of [0,1,2])check('MS1 constant stock '+tools+' fixed physical batch and elapsed speed',()=>{
 const f=fixture(tools),before=snap(f.sim),eta=etaFor(tools);
 const n=cycle(f);console.log('MS OBSERVED',JSON.stringify({tools,seconds:n*dt,woodConsumed:before.wood-snap(f.sim).wood,batch:f.lot().amount}));assert.equal(n,ticks(BASE/eta));checkBatch(f,before);
 assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(n,tools))<.01,`wear ${f.sim.resources.toolWear}`);
 const lot=f.lot(),carrier=f.sim.villagers[3];
 carrier.lot=lot;lot.worker=carrier;const d=f.sim.deliveries.ore;f.sim.finishLot(carrier);
 assert.equal(f.sim.deliveries.ore-d,ORE);assert.equal(f.sim.resources.ore,ORE);
 assert.ok(sameSnap(diffSnap(before,snap(f.sim)),{...ZERO(),ore:ORE}));
 console.log('MS RECEIPT',JSON.stringify({tools,eta,seconds:n*dt,woodConsumed:0,batch:ORE,delivered:ORE}));
});
check('MS2 actual arrival mid-cycle changes only remaining work',()=>{
 const f=fixture(0),before=snap(f.sim);for(let i=0;i<60;i++)f.step();
 assert.ok(near(f.v.wait/f.v.workCycleBasis,3*TOOL_RULE.noToolMult/BASE));
 const c=f.sim.villagers[3],lot={id:99999,kind:'tool',amount:2,worker:c};f.sim.groundLots.push(lot);c.lot=lot;f.sim.finishLot(c);
 assert.equal(f.sim.resources.tools,2);const extra=cycle(f),expected=ticks(BASE-3*TOOL_RULE.noToolMult);assert.ok(Math.abs(extra-expected)<=1,`arrival continuation ${extra} vs ${expected} ticks`);assert.equal(f.lot().amount,ORE);
 assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(extra,2))<.01,`wear ${f.sim.resources.toolWear}`);
 console.log('MS RECEIPT',JSON.stringify({switch:'arrival',seconds:(60+extra)*dt,woodConsumed:before.wood-snap(f.sim).wood,batch:f.lot().amount}));
});
check('MS3 actual wear mid-cycle does not erase prior work',()=>{
 const f=fixture(2);for(let i=0;i<60;i++)f.step();assert.ok(near(f.v.wait/f.v.workCycleBasis,.5));
 f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);
 assert.equal(f.sim.resources.tools,0);const extra=cycle(f),expected=ticks((BASE-3)/TOOL_RULE.noToolMult);assert.ok(Math.abs(extra-expected)<=1,`wear continuation ${extra} vs ${expected} ticks`);assert.equal(f.lot().amount,ORE);
 console.log('MS RECEIPT',JSON.stringify({switch:'wear',seconds:(60+extra)*dt,batch:f.lot().amount}));
});
check('MS4 education yield remains active alongside a logistics market',()=>{
 const f=fixture(1,true),before=snap(f.sim);assert.equal(cycle(f),ticks(BASE/etaFor(1)));checkBatch(f,before,ORE*1.2);
});
check('MS5 stop target, pause and invalid ore source cannot create ore or wear',()=>{
 const f=fixture(1),before=snap(f.sim);for(let i=0;i<60;i++)f.step();
 f.sim.releaseVillager(f.w);
 const wearBefore=f.sim.resources.toolWear;assert.ok(wearBefore>0);
 assert.ok(f.api.execute({type:'setStopAt',buildingId:f.mine.id,value:0}).ok);f.step();
 assert.ok(!f.lot());assert.ok(sameSnap(before,snap(f.sim)));assert.equal(f.sim.resources.toolWear,wearBefore,'stopped target adds no wear');
 assert.notEqual(f.v.job,f.mine);assert.equal(f.v.workCycleBasis,undefined);
 assert.ok(f.api.execute({type:'setActive',buildingId:f.mine.id,active:false}).ok);
 const invalid={...f.mine,x:10000,z:10000,active:true};
 assert.equal(f.sim.p2.jobs.mine.work(f.v,invalid),false);
 assert.ok(sameSnap(before,snap(f.sim)));assert.equal(f.sim.resources.toolWear,wearBefore);
});
check('MS6 exact GameSnapshot mid-cycle restore keeps completed work and outcome',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();
 const saved=f.snapshot.capture();const held=f.v.wait/f.v.workCycleBasis;
 assert.ok(near(held,3*TOOL_RULE.noToolMult/6));const n=cycle(f),future=f.snapshot.capture();
 assert.ok(f.snapshot.restore(saved).ok);assert.ok(f.snapshot.compare(saved,f.snapshot.capture()).equal);
 assert.equal(cycle(f),n);const cmp=f.snapshot.compare(future,f.snapshot.capture());assert.ok(cmp.equal,JSON.stringify(cmp.differences));
});
check('MS7 native matching live task restores prior basis; cold reopen does not inherit in-progress labor',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();
 const basis=f.v.workCycleBasis,elapsed=f.v.wait;assert.ok(f.sim.save());const raw=f.sim.savedRaw;
 for(let i=0;i<20;i++)f.step();assert.ok(f.v.wait>elapsed);
 assert.ok(f.sim.load());assert.ok(near(f.v.wait,elapsed)&&near(f.v.workCycleBasis,basis));
 const cold=bootGame(37,{nativeRaw:raw,tutorial:false});assert.ok(cold.sim.villagers.every(v=>v.workCycleBasis===undefined));assert.equal(cold.sim.resources.tools,0);
});
check('MS8 true fresh public clear/build mine→blacksmith→first tool',()=>{
 const {sim,api}=bootGame(719,{tutorial:false,historicalFrontierFixture:true});sim.resources.wood=28;const start=api.observe();
 assert.deepEqual([start.resources.wood,start.resources.ore,start.tools.stock,start.resources.stone],[28,0,0,0]);
 const actions=[],production=[],receipts=[],smithSpent=[];
 const submit=action=>{const r=api.execute(action);assert.ok(r.ok,JSON.stringify({action,r}));actions.push({t:sim.gameTime,action,result:r.result});return r;};
 function build(type){
  if(sim.buildings.some(b=>b.type===type))return false;
  const cost=sim.buildingDefs[type].cost;if(Object.entries(cost).some(([k,n])=>sim.resources[k]+1e-8<n))return false;
  if(!api.explain({building:type}).building?.allowed)return false;
  const spots=api.sites(type,24).map(p=>({p,cells:sim.footprintCells(type,...p)}));
  spots.sort((a,b)=>{const n=a=>{const q=sim.clearingQuote(a.cells,'clear');return q.wood+q.stone;};return n(a)-n(b);});
  const [x,z,rot]=spots[0].p;submit({type:'build',building:type,x,z,rot});return true;
 }
 build('gather');
 const nearestRocks=api.clearingSites('quarry',4);
 assert.equal(nearestRocks.length,4);submit({type:'clearCells',tool:'quarry',cells:nearestRocks.map(({x,z})=>({x,z}))});
 const protect=sim.buildings.filter(b=>['gather','lumber'].includes(b.type));
 const timber=api.clearingSites('fell',64).map(s=>({...s,tile:sim.grid.find(t=>t.x===s.x&&t.z===s.z)}))
  .sort((a,b)=>{const score=r=>Math.hypot(r.tile.wx,r.tile.wz)+(protect.some(p=>Math.hypot(r.tile.wx-p.x,r.tile.wz-p.z)<5.5)?100:0);return score(a)-score(b);});
 let wood=0;const trees=[];for(const a of timber){trees.push({x:a.x,z:a.z});wood+=a.wood;if(wood>=36)break;}
 assert.ok(wood>=36);submit({type:'clearCells',tool:'fell',cells:trees});
 sim.installLaborEvents({drop(v,b,job,lots){for(const l of lots)if(['mine','blacksmith'].includes(l.source))production.push({t:sim.gameTime,id:l.id,source:l.source,kind:l.kind,amount:l.amount});},finishLot(v,b,remaining,d0,d1){if(b&&['ore','tool','stone'].includes(b.kind))receipts.push({t:sim.gameTime,kind:b.kind,amount:d1[b.kind==='tool'?'tools':b.kind]-d0[b.kind==='tool'?'tools':b.kind]});},sow(){},frost(){}});
 const rule=sim.p2.jobs.blacksmith,work=rule.work;
 rule.work=function(v,b){const before={...b.inputs},ok=work.call(this,v,b);if(ok)smithSpent.push({t:sim.gameTime,ore:before.ore-b.inputs.ore,wood:before.wood-b.inputs.wood});return ok;};
 for(let t=0;t<420&&sim.deliveries.tools===0;t+=5){
  if(build('mine'))submit({type:'setStopAt',buildingId:sim.buildings.find(b=>b.type==='mine').id,value:2});
  if(build('blacksmith'))submit({type:'setStopAt',buildingId:sim.buildings.find(b=>b.type==='blacksmith').id,value:1});
  assert.ok(api.advance(5).ok);
 }
 const summary={time:sim.gameTime,stone:sim.deliveries.stone,ore:sim.deliveries.ore,tools:sim.deliveries.tools,pop:sim.villagers.length,health:sim.resources.health,food:sim.resources.food,production,receipts,smithSpent,actions};
 console.log('MS BOOT OBSERVED',JSON.stringify(summary));
 const needStone=sim.buildingDefs.mine.cost.stone+sim.buildingDefs.blacksmith.cost.stone;
 assert.ok(sim.deliveries.stone>=needStone&&sim.deliveries.ore>=SMITH.inputs.ore&&sim.deliveries.tools>=SMITH.outputs.tools);
 assert.ok(production.some(p=>p.source==='mine')&&production.filter(p=>p.source==='mine').every(p=>p.amount===ORE));
 assert.ok(smithSpent.length===1&&smithSpent[0].ore===SMITH.inputs.ore&&smithSpent[0].wood===SMITH.inputs.wood);
 assert.equal(sim.villagers.length,5);assert.ok(sim.resources.health>=80&&sim.resources.food>0);
});
console.log('MINE-SPEED-CONTRACTS '+passed+'/'+(passed+failed));process.exitCode=failed?1:0;
