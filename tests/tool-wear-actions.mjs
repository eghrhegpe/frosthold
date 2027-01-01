// Actual completion branches with controlled near-complete tasks (no long simulation).
// Unified continuous work-time wear baseline (tau=9s/point):
//   WA1-WA5 surface-rock clearing correctness invariants (one stone, no stale duplicate,
//   zero tools no wear). WA6-WA9 completion branches still produce their real output while
//   wear is accrued ONLY by the work-time tick, never as an extra discrete action charge;
//   service work still accrues zero. Fractional wear exact values pin the continuous rule.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {BALANCE} from './balance-contracts.mjs';
let passed=0,failed=0;
const RULE=BALANCE.toolWearSecondsPerPoint??9, DT=.05, TICK=DT/RULE;
const LIMIT=BALANCE.toolWearLimit, EDGE=LIMIT-1;
const near=(a,b,eps=1e-7)=>assert.ok(Math.abs(a-b)<=eps,`${a} != ${b}`);
function check(label,fn){try{fn();passed++;console.log('PASS',label)}catch(e){failed++;console.log('FAIL',label,e.stack)}}
function fixture(){
 const g=bootGame(37,{tutorial:false}),{sim}=g;
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',path:[],readyAt:0,retryAt:1e9,wait:1e9,wandering:false,age:3600});
 Object.assign(sim.resources,{tools:2,toolWear:0,happiness:100,peopleExperiment:true});
 sim.groundLots.length=0;
 const events=[],original=sim.p2.afterCycle;
 sim.p2.afterCycle=function(v,b,points,action){
  const before=[sim.resources.toolWear,sim.resources.tools];
  const r=original.apply(this,arguments);
  if(Number(points)>0&&action===null)events.push({points:Number(points),action,type:b?.type??v?.job?.type??null,before,after:[sim.resources.toolWear,sim.resources.tools]});
  return r;
 };
 return {...g,events,v:sim.villagers[0],step:()=>sim.stepVillagers(DT)};
}
function rockSite(f,type){
 const {api,sim,v}=f;
 const sites=api.sites(type,sim.grid.length);
 const pos=sites.find(p=>sim.footprintCells(type,...p).some(t=>t.type==='rock'));
 assert.ok(pos,type+' has a real legal rock-overlapping site');
 assert.ok(sim.placeBuilding(type,...pos,true));const b=sim.buildings.at(-1),idx=b.obstacles.findIndex(o=>o.kind==='rock');assert.ok(idx>=0);
 b.active=true;b.obstacleIndex=idx;b.workers=[v];const o=b.obstacles[idx];o.progress=.999;
 Object.assign(v,{job:b,state:'clearingSite',x:o.t.wx+.5,z:o.t.wz,tx:o.t.wx+.5,tz:o.t.wz,wait:0});
 assert.equal(f.sim.p2.tools.actual(),1);
 return {b,o};
}
function independentRock(f){
 const {api,sim,v}=f,tile=api.clearingSites('quarry',1)[0];
 assert.ok(api.execute({type:'clearCells',tool:'quarry',cells:[{x:tile.x,z:tile.z}]}).ok);
 const q=sim.excavations.at(-1);q.progress=.999;q.worker=v;
 Object.assign(v,{job:q,state:'workingRock',x:q.t.wx+.5,z:q.t.wz,tx:q.t.wx+.5,tz:q.t.wz,wait:0});return q;
}
const stoneLots=sim=>sim.groundLots.filter(l=>l.kind==='stone');
const state=sim=>[sim.resources.tools,sim.resources.toolWear,stoneLots(sim).reduce((n,l)=>n+l.amount,0)];
for(const type of ['house','school','market','tradingPost'])check('WA1 '+type+' site stone completion: one stone + continuous tick wear, no discrete charge',()=>{
 const f=fixture(),{b,o}=rockSite(f,type),initial=o.t.rockRemaining;f.step();
 const s=state(f.sim);assert.equal(s[0],2);near(s[1],TICK);assert.equal(s[2],1);
 assert.equal(f.events.length,1);near(f.events[0].points,TICK);assert.equal(f.events[0].action,null);assert.equal(f.events[0].type,type);
 assert.equal(b.clearedStone,1);assert.equal(o.t.rockRemaining,initial-1);assert.equal(o.t.type,initial===1?'grass':'rock');
 f.step();const s2=state(f.sim);assert.equal(s2[0],2);assert.equal(s2[2],1);assert.ok(s2[1]>=TICK);
});
check('WA2 independent public quarry has same one wear tick and one stone; duplicate completion no-op',()=>{
 const f=fixture(),q=independentRock(f),initial=q.t.rockRemaining;f.step();
 const s=state(f.sim);assert.equal(s[0],2);near(s[1],TICK);assert.equal(s[2],1);assert.equal(f.events.length,1);
 assert.equal(q.t.rockRemaining,initial-1);
 assert.equal(f.sim.completeSurfaceRock(f.v,null,q.t,initial),0);assert.deepEqual(state(f.sim),s);
});
check('WA3 stale independent rock identity cannot create stone or wear',()=>{
 const f=fixture(),q=independentRock(f),stale={...q.t};assert.ok(f.sim.removeBoulder(q.t));
 q.t=stale;q.progress=.999;q.worker=f.v;f.sim.queueClearJob(q);f.v.job=q;f.v.state='workingRock';
 f.step();
 assert.deepEqual(state(f.sim),[2,0,0]);assert.deepEqual(f.events,[]);assert.notEqual(f.v.job,q);assert.ok(!f.sim.excavations.includes(q));
});
check('WA4 stale automatic rock identity cannot create stone or wear',()=>{
 const f=fixture(),{b,o}=rockSite(f,'school'),stale={...o.t};assert.ok(f.sim.removeBoulder(o.t));o.t=stale;o.progress=.999;
 f.step();assert.deepEqual(state(f.sim),[2,0,0]);assert.deepEqual(f.events,[]);assert.equal(b.clearedStone||0,0);
});
check('WA5 zero tools still removes actual rock and preserves fractional remainder',()=>{
 const f=fixture(),q=independentRock(f),initial=q.t.rockRemaining;f.sim.resources.tools=0;f.sim.resources.toolWear=EDGE;f.step();
 assert.deepEqual(state(f.sim),[0,EDGE,1]);assert.equal(q.t.rockRemaining,initial-1);assert.deepEqual(f.events,[]);
});
check('WA6 normal service cycle still accrues zero wear',()=>{
 const f=fixture(),{api,sim,v}=f;
 const spot=api.sites('market',1)[0];sim.seedBuild('market',...spot);const b=sim.buildings.at(-1);
 b.active=true;b.workers=[v];v.job=b;v.state='working';v.wait=BALANCE.workInterval-.001;v.workCycleBasis=BALANCE.workInterval;f.step();
 assert.deepEqual(state(sim),[2,0,0]);assert.deepEqual(f.events,[]);assert.equal(v.wait,0);
});
check('WA7 underground stonePit crossing threshold spends one tool from continuous work only',()=>{
 const f=fixture(),{api,sim,v}=f;const spot=api.sites('stonePit',1)[0];sim.seedBuild('stonePit',...spot);const b=sim.buildings.at(-1);
 b.active=true;b.workers=[v];v.job=b;v.state='working';v.wait=BALANCE.workInterval-.001;v.workCycleBasis=BALANCE.workInterval;
 sim.resources.tools=2;sim.resources.toolWear=LIMIT-TICK;
 f.step();
 assert.equal(stoneLots(sim).reduce((n,l)=>n+l.amount,0),1);
 assert.equal(sim.resources.tools,1);near(sim.resources.toolWear,0,1e-7);
 assert.equal(f.events.length,1);near(f.events[0].points,TICK);assert.equal(f.events[0].action,null);
});
check('WA8 ordinary completed recipe gets only continuous tick, not a discrete second wear point',()=>{
 const f=fixture(),{api,sim,v}=f;
 const spot=api.sites('woodcutter',1)[0];sim.seedBuild('woodcutter',...spot);const b=sim.buildings.at(-1);
 b.active=true;b.workers=[v];b.stopAt=100;b.inputs.wood=BALANCE.recipes.woodcutter.inputs.wood;v.job=b;v.state='working';v.wait=12-.001;v.workCycleBasis=12;
 f.step();
 assert.equal(sim.resources.tools,2);near(sim.resources.toolWear,TICK);assert.equal(f.events.length,1);near(f.events[0].points,TICK);assert.equal(f.events[0].action,null);
 assert.equal(sim.groundLots.find(l=>l.kind==='firewood').amount,BALANCE.recipes.woodcutter.outputs.firewood);
});
check('WA9 field harvest gets continuous tick only, not a production double charge',()=>{
 const f=fixture(),{sim,v}=f;let b=sim.buildings.find(b=>b.type==='plot');
 if(!b){const site=f.api.sites('plot',1)[0];assert.ok(site,'plot fixture site');sim.seedBuild('plot',...site);b=sim.buildings.find(b=>b.type==='plot');}
 for(const p of sim.buildings.filter(p=>p.type==='plot')){p.active=true;p.staffLimit=1;}
 sim.sowBed(b,0);b.sown[0].heat=200;sim.setSeasonForWorkTest(2);
 b.workers=[v];Object.assign(v,{job:b,state:'working',bed:0,x:b.x-.5,z:b.z-.5,wait:12-.001,workCycleBasis:12});
 f.step();
 assert.equal(sim.resources.tools,2);near(sim.resources.toolWear,TICK);assert.equal(f.events.length,1);near(f.events[0].points,TICK);assert.equal(f.events[0].action,null);
 assert.equal(sim.groundLots.find(l=>l.kind==='rawGrain').amount,8);
});
console.log('WEAR-ACTION-CONTRACTS '+passed+'/'+(passed+failed));process.exitCode=failed?1:0;
