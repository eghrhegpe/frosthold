// Short actual production fixtures; controlled local material only in WS1-7.
// WS8 starts the real zero-tool world and executes only legal public actions.
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import {snap,diffSnap,ZERO,sameSnap} from '../experiments/economy-accounting.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.stack)}}
const dt=.05,near=(a,b,eps=1e-8)=>Math.abs(a-b)<=eps;
const BASE=12, WEAR_EDGE=BALANCE.toolWearLimit-1, WC=BALANCE.recipes.woodcutter;
const etaFor=(tools,posts=2)=>TOOL_RULE.noToolMult+TOOL_RULE.fullSpan*Math.min(1,tools/posts);
const WEAR_PER_POINT=BALANCE.toolWearSecondsPerPoint??9;
const totalWear=(ticks,tools,actual=2)=>ticks*dt*Math.min(actual,tools)/WEAR_PER_POINT;
function fixture(tools,wood=WC.inputs.wood,bonus=false){
 const {sim,api,snapshot}=bootGame(37,{tutorial:false});
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers){Object.assign(v,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false});}
 function add(type,at=null){
  const sites=api.sites(type,sim.grid.length);
  const [x,z,rot]=at?sites.sort((a,b)=>Math.hypot(a[0]-at.x,a[1]-at.z)-Math.hypot(b[0]-at.x,b[1]-at.z))[0]:sites[0];
  sim.seedBuild(type,x,z,rot);return sim.buildings.at(-1);
 }
 const wc=add('woodcutter'),v=sim.villagers[0],second=add('gather'),w=sim.villagers[1];
 sim.resources.happiness=100;sim.resources.tools=tools;sim.resources.toolWear=0;sim.resources.firewood=0;
 wc.inputs.wood=wood;wc.stopAt=100;wc.active=true;wc.workers=[v];
 Object.assign(v,{job:wc,state:'working',wait:0,x:wc.x+1,z:wc.z,tx:wc.x+1,tz:wc.z});
 // Second real roster member keeps half coverage stable without completing a cycle.
 second.active=true;second.workers=[w];Object.assign(w,{job:second,state:'working',wait:-1000});
 if(bonus){
  sim.resources.peopleExperiment=true;for(const actor of sim.villagers)actor.age=3600;v.educated=true;
  const market=add('market',v),vendor=sim.villagers[2];
  market.workers=[vendor];vendor.job=market;vendor.state='working';vendor.wait=-1000;
 }
 assert.equal(sim.p2.tools.actual(),2);
 const step=()=>{sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt)};
 return {sim,api,snapshot,wc,v,w,step,lot:()=>sim.groundLots.find(l=>l.source==='woodcutter'&&l.kind==='firewood')};
}
function cycle(f,max=450){let n=0;while(!f.lot()&&n<max){f.step();n++;}assert.ok(f.lot(),'no production batch');return n;}
function ticks(duration){let x=0,n=0;while(x<duration){x+=dt;n++}return n;}
function checkBatch(f,before,want=WC.outputs.firewood){const delta=diffSnap(before,snap(f.sim));assert.ok(sameSnap(delta,{...ZERO(),wood:-WC.inputs.wood,firewood:want}),JSON.stringify(delta));assert.equal(f.lot().amount,want);}
for(const tools of [0,1,2])check('WS1 constant stock '+tools+' fixed physical batch and elapsed speed',()=>{
 const f=fixture(tools),before=snap(f.sim),eta=etaFor(tools);
 const n=cycle(f);console.log('WS OBSERVED',JSON.stringify({tools,seconds:n*dt,wood:before.wood-snap(f.sim).wood,batch:f.lot().amount}));assert.equal(n,ticks(BASE/eta));checkBatch(f,before);
 assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(n,tools))<.01,`wear ${f.sim.resources.toolWear}`);
 const lot=f.lot(),carrier=f.sim.villagers[3];
 carrier.lot=lot;lot.worker=carrier;const d=f.sim.deliveries.firewood;f.sim.finishLot(carrier);
 assert.equal(f.sim.deliveries.firewood-d,WC.outputs.firewood);assert.equal(f.sim.resources.firewood,WC.outputs.firewood);
 assert.ok(sameSnap(diffSnap(before,snap(f.sim)),{...ZERO(),wood:-WC.inputs.wood,firewood:WC.outputs.firewood}));
 console.log('WS RECEIPT',JSON.stringify({tools,eta,seconds:n*dt,wood:WC.inputs.wood,batch:WC.outputs.firewood,delivered:WC.outputs.firewood}));
});
check('WS2 actual arrival mid-cycle changes only remaining work',()=>{
 const f=fixture(0),before=snap(f.sim);for(let i=0;i<60;i++)f.step();
 assert.ok(near(f.v.wait/f.v.workCycleBasis,3*TOOL_RULE.noToolMult/BASE));
 const c=f.sim.villagers[3],lot={id:99999,kind:'tool',amount:2,worker:c};f.sim.groundLots.push(lot);c.lot=lot;f.sim.finishLot(c);
 assert.equal(f.sim.resources.tools,2);const extra=cycle(f),expected=ticks(BASE-3*TOOL_RULE.noToolMult);assert.ok(Math.abs(extra-expected)<=1,`arrival continuation ${extra} vs ${expected} ticks`);assert.equal(f.lot().amount,WC.outputs.firewood);assert.equal(f.wc.inputs.wood,0);
 assert.ok(Math.abs(f.sim.resources.toolWear-totalWear(extra,2))<.01,`wear ${f.sim.resources.toolWear}`);
 console.log('WS RECEIPT',JSON.stringify({switch:'arrival',seconds:(60+extra)*dt,wood:before.wood-snap(f.sim).wood,batch:f.lot().amount}));
});
check('WS3 actual wear mid-cycle does not erase prior work',()=>{
 const f=fixture(2);for(let i=0;i<60;i++)f.step();assert.ok(near(f.v.wait/f.v.workCycleBasis,3/BASE));
 f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);f.sim.resources.toolWear=WEAR_EDGE;f.sim.p2.afterCycle(null,null,1);
 assert.equal(f.sim.resources.tools,0);const extra=cycle(f),expected=ticks((BASE-3)/TOOL_RULE.noToolMult);assert.ok(Math.abs(extra-expected)<=1,`wear continuation ${extra} vs ${expected} ticks`);assert.equal(f.lot().amount,WC.outputs.firewood);assert.equal(f.wc.inputs.wood,0);
 console.log('WS RECEIPT',JSON.stringify({switch:'wear',seconds:(60+extra)*dt,batch:f.lot().amount}));
});
check('WS4 indivisible wood conversion cannot gain material from education or market',()=>{
 const f=fixture(1,WC.inputs.wood,true),before=snap(f.sim);assert.equal(cycle(f),ticks(BASE/etaFor(1)));checkBatch(f,before,WC.outputs.firewood);
});
check('WS5 missing input, pause and real cancellation do not create goods or wear',()=>{
 const f=fixture(1,WC.inputs.wood-1),before=snap(f.sim);f.sim.releaseVillager(f.w);for(let i=0;i<230;i++)f.step();
 assert.ok(!f.lot());assert.ok(sameSnap(before,snap(f.sim)));assert.equal(f.sim.resources.toolWear,0);
 assert.ok(f.api.execute({type:'setActive',buildingId:f.wc.id,active:false}).ok);
 f.step();assert.notEqual(f.v.job,f.wc);assert.equal(f.v.workCycleBasis,undefined);assert.ok(sameSnap(before,snap(f.sim)));
});
check('WS6 exact GameSnapshot mid-cycle restore keeps completed work and outcome',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();
 const saved=f.snapshot.capture();const held=f.v.wait/f.v.workCycleBasis;
 assert.ok(near(held,3*TOOL_RULE.noToolMult/BASE));const n=cycle(f),future=f.snapshot.capture();
 assert.ok(f.snapshot.restore(saved).ok);assert.ok(f.snapshot.compare(saved,f.snapshot.capture()).equal);
 assert.equal(cycle(f),n);const cmp=f.snapshot.compare(future,f.snapshot.capture());assert.ok(cmp.equal,JSON.stringify(cmp.differences));
});
check('WS7 native matching live task restores prior basis; cold reopen does not inherit in-progress labor',()=>{
 const f=fixture(0);for(let i=0;i<60;i++)f.step();
 const basis=f.v.workCycleBasis,elapsed=f.v.wait;assert.ok(f.sim.save());const raw=f.sim.savedRaw;
 for(let i=0;i<20;i++)f.step();assert.ok(f.v.wait>elapsed);
 assert.ok(f.sim.load());assert.ok(near(f.v.wait,elapsed)&&near(f.v.workCycleBasis,basis));
 const cold=bootGame(37,{nativeRaw:raw,tutorial:false});assert.ok(cold.sim.villagers.every(v=>v.workCycleBasis===undefined));assert.equal(cold.sim.resources.tools,0);
});
check('WS8 true fresh no-tools/no-stone public build and delivery',()=>{
 const {sim,api}=bootGame(719,{tutorial:false,historicalFrontierFixture:true}),start=api.observe();
 assert.deepEqual([start.resources.wood,start.resources.firewood,start.tools.stock,start.resources.stone],[7,12,0,0]);
 const spot=api.sites('woodcutter',1)[0],r=api.execute({type:'build',building:'woodcutter',x:spot[0],z:spot[1],rot:spot[2]});
 assert.ok(r.ok,JSON.stringify(r));const wc=sim.buildings.find(b=>b.type==='woodcutter');
 assert.ok(api.execute({type:'setStopAt',buildingId:wc.id,value:16}).ok);
 const produced=[];sim.installLaborEvents({drop(v,b,job,lots){for(const l of lots)if(l.source==='woodcutter'&&l.kind==='firewood')produced.push(l.amount);},finishLot(){},sow(){},frost(){}});
 for(let t=0;t<120&&sim.deliveries.firewood<WC.outputs.firewood;t+=5){assert.ok(api.advance(5).ok);}
 assert.ok(produced.length>0&&produced.every(amount=>amount===WC.outputs.firewood));
 console.log('WS BOOT OBSERVED',JSON.stringify({time:sim.gameTime,delivered:sim.deliveries.firewood,tools:sim.resources.tools,stone:sim.resources.stone,wood:sim.resources.wood}));assert.ok(sim.deliveries.firewood>=WC.outputs.firewood,JSON.stringify(api.observe().resources));assert.equal(sim.deliveries.firewood%WC.outputs.firewood,0);
 assert.equal(sim.resources.tools,0);assert.equal(sim.resources.stone,0);assert.equal(sim.resources.toolWear,0);
 console.log('WS RECEIPT',JSON.stringify({mode:'legal bootstrap',time:sim.gameTime,delivered:sim.deliveries.firewood,tools:sim.resources.tools,stone:sim.resources.stone,firewood:sim.resources.firewood,wood:sim.resources.wood,produced}));
});
console.log('WOODCUTTER-SPEED-CONTRACTS '+passed+'/'+(passed+failed));process.exitCode=failed?1:0;
