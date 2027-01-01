// Actual completion branches with controlled near-complete tasks (no long simulation).
// WA1-WA9 pin the historical discrete action-wear balance contract (1 point per
// action, stonePit 4, surfaceRock 1, service 0). The service exemption and exactly-
// one-stone/no-duplicate mechanism checks are invariants; point values are not
// universal invariants and must be re-baselined if unified work-time wear is adopted.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {BALANCE} from './balance-contracts.mjs';
let passed=0,failed=0;
const ROCK_WEAR=1, PIT_WEAR=4;
const BASE=BALANCE.workInterval, LIMIT=BALANCE.toolWearLimit;
const EDGE=LIMIT-1, ROCK_FIXTURE_WEAR=LIMIT-ROCK_WEAR;
function check(label,fn){try{fn();passed++;console.log('PASS',label)}catch(e){failed++;console.log('FAIL',label,e.stack)}}
function fixture(){
 const g=bootGame(37,{tutorial:false}),{sim}=g;
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',path:[],readyAt:0,retryAt:1e9,wait:1e9,wandering:false,age:3600});
 Object.assign(sim.resources,{tools:2,toolWear:ROCK_FIXTURE_WEAR,happiness:100,peopleExperiment:true});
 sim.groundLots.length=0;
 const events=[],original=sim.p2.afterCycle;sim.p2.afterCycle=function(v,b,points,action){events.push({points,action,type:b?.type??null});return original.apply(this,arguments);};
 return {...g,events,v:sim.villagers[0],step:()=>sim.stepVillagers(.05)};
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
for(const type of ['house','school','market','tradingPost'])check('WA1 '+type+' site stone completion costs exactly one wear',()=>{
 const f=fixture(),{b,o}=rockSite(f,type),initial=o.t.rockRemaining;f.step();
 console.log('WA RECEIPT',JSON.stringify({type,state:state(f.sim),cleared:b.clearedStone,rock:o.t.type}));
 assert.deepEqual(state(f.sim),[1,0,1]);assert.deepEqual(f.events,[{points:1,action:'surfaceRock',type}]);assert.equal(b.clearedStone,1);assert.equal(o.t.rockRemaining,initial-1);assert.equal(o.t.type,initial===1?'grass':'rock');
 f.step();assert.deepEqual(state(f.sim),[1,0,1]);
});
check('WA2 independent public quarry has the same one wear and one stone',()=>{
 const f=fixture(),q=independentRock(f),initial=q.t.rockRemaining;f.step();assert.deepEqual(state(f.sim),[1,0,1]);assert.deepEqual(f.events,[{points:1,action:'surfaceRock',type:null}]);assert.equal(q.t.rockRemaining,initial-1);
 // Even a repeated completion attempt cannot debit another tool or duplicate the stone.
 assert.equal(f.sim.completeSurfaceRock(f.v,null,q.t,initial),0);assert.deepEqual(state(f.sim),[1,0,1]);
});
check('WA3 stale independent rock identity cannot create stone or wear',()=>{
 const f=fixture(),q=independentRock(f),stale={...q.t};assert.ok(f.sim.removeBoulder(q.t));
 q.t=stale;q.progress=.999;q.worker=f.v;f.sim.queueClearJob(q);f.v.job=q;f.v.state='workingRock';
 f.step();console.log('WA STALE',JSON.stringify({state:state(f.sim),job:f.v.state}));
 assert.deepEqual(state(f.sim),[2,ROCK_FIXTURE_WEAR,0]);assert.deepEqual(f.events,[]);assert.notEqual(f.v.job,q);assert.ok(!f.sim.excavations.includes(q));
});
check('WA4 stale automatic rock identity cannot create stone or wear',()=>{
 const f=fixture(),{b,o}=rockSite(f,'school'),stale={...o.t};assert.ok(f.sim.removeBoulder(o.t));o.t=stale;o.progress=.999;
 f.step();assert.deepEqual(state(f.sim),[2,ROCK_FIXTURE_WEAR,0]);assert.deepEqual(f.events,[]);assert.equal(b.clearedStone||0,0);
});
check('WA5 zero tools still removes actual rock and preserves historical wear remainder',()=>{
 const f=fixture(),q=independentRock(f),initial=q.t.rockRemaining;f.sim.resources.tools=0;f.sim.resources.toolWear=EDGE;f.step();
 assert.deepEqual(state(f.sim),[0,EDGE,1]);assert.equal(q.t.rockRemaining,initial-1);
});
check('WA6 normal service cycle still incurs zero wear',()=>{
 const f=fixture(),{api,sim,v}=f;
 const spot=api.sites('market',1)[0];sim.seedBuild('market',...spot);const b=sim.buildings.at(-1);
 b.active=true;b.workers=[v];v.job=b;v.state='working';v.wait=BASE-.001;v.workCycleBasis=BASE;f.step();
 assert.deepEqual(state(sim),[2,ROCK_FIXTURE_WEAR,0]);assert.deepEqual(f.events,[{points:0,action:'service',type:'market'}]);assert.equal(v.wait,0);
});
check('WA7 underground stone has the existing four wear and one stone',()=>{
 const f=fixture(),{api,sim,v}=f;const spot=api.sites('stonePit',1)[0];sim.seedBuild('stonePit',...spot);const b=sim.buildings.at(-1);
 b.active=true;b.workers=[v];v.job=b;v.state='working';v.wait=BASE-.001;v.workCycleBasis=BASE;sim.resources.toolWear=LIMIT-PIT_WEAR;
 f.step();assert.deepEqual(state(sim),[1,0,1]);assert.deepEqual(f.events,[{points:4,action:'stonePit',type:'stonePit'}]);
});
check('WA8 ordinary completed recipe has one wear',()=>{
 const f=fixture(),{api,sim,v}=f;
 const spot=api.sites('woodcutter',1)[0];sim.seedBuild('woodcutter',...spot);const b=sim.buildings.at(-1);
 b.active=true;b.workers=[v];b.stopAt=100;b.inputs.wood=BALANCE.recipes.woodcutter.inputs.wood;v.job=b;v.state='working';v.wait=12-.001;v.workCycleBasis=12;
 sim.resources.toolWear=EDGE;f.step();assert.equal(sim.resources.tools,1);assert.equal(sim.resources.toolWear,0);
 assert.deepEqual(f.events,[{points:1,action:'production',type:'woodcutter'}]);
 assert.equal(sim.groundLots.find(l=>l.kind==='firewood').amount,BALANCE.recipes.woodcutter.outputs.firewood);
});
check('WA9 field harvest incurs one wear, not a production double charge',()=>{
 const f=fixture(),{sim,v}=f;let b=sim.buildings.find(b=>b.type==='plot');
 if(!b){const site=f.api.sites('plot',1)[0];assert.ok(site,'plot fixture site');sim.seedBuild('plot',...site);b=sim.buildings.find(b=>b.type==='plot');}
 for(const p of sim.buildings.filter(p=>p.type==='plot')){p.active=true;p.staffLimit=1;}
 sim.sowBed(b,0);b.sown[0].heat=200;sim.setSeasonForWorkTest(2);
 b.workers=[v];Object.assign(v,{job:b,state:'working',bed:0,x:b.x-.5,z:b.z-.5,wait:12-.001,workCycleBasis:12});
 sim.resources.toolWear=EDGE;f.step();assert.equal(sim.resources.tools,1);assert.equal(sim.resources.toolWear,0);
 assert.deepEqual(f.events,[{points:1,action:'harvest',type:'plot'}]);
 assert.equal(sim.groundLots.find(l=>l.kind==='rawGrain').amount,8);
});
console.log('WEAR-ACTION-CONTRACTS '+passed+'/'+(passed+failed));process.exitCode=failed?1:0;
