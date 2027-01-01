// Tool semantics unification contracts: all non-service production/processing jobs
// share tool posts + actual users + work-time speed + per-action wear; service jobs
// stay excluded; recipes and fixed batches never receive a tool yield multiplier.
// Contract split: job classification/recipe/fixed-batch/cycle-speed are mechanism
// invariants; the literal `toolWear===1` receipt in TC3 pins the current per-action
// balance contract and is a migration input, not a universal invariant.
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import {snap,diffSnap,sameSnap,expectedRecipe} from '../experiments/economy-accounting.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.stack)}}
const dt=.05, near=(a,b,eps=1e-8)=>Math.abs(a-b)<=eps;
const BASE=BALANCE.workInterval;
const etaFor=(tools,posts=2)=>TOOL_RULE.noToolMult+TOOL_RULE.fullSpan*Math.min(1,tools/posts);
const ticks=duration=>{let x=0,n=0;while(x<duration){x+=dt;n++}return n};
function assertBlacksmithDelta(f,before){
 const actual=diffSnap(before,snap(f.sim)), expected=expectedRecipe('blacksmith',true,1);
 assert.ok(expected&&sameSnap(actual,expected,2e-6),'blacksmith material delta '+JSON.stringify({actual,expected}));
}
function assertSchoolRule(sim){
 assert.ok(sim.p2.isJobType('school')&&sim.p2.jobs.school,'school job must be statically registered');
 return sim.p2.jobs.school;
}

function baseFixture(tools=0){
 const {sim,api,snapshot}=bootGame(37,{tutorial:false,searchSuffix:'&wildlife=1'});
 const hall=sim.buildings.find(b=>b.type==='hall');if(hall){hall.progress=1;hall.stage='complete';}
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers){Object.assign(v,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false});}
 sim.resources.happiness=100;sim.resources.tools=tools;sim.resources.toolWear=0;
 sim.groundLots.length=0;
 function add(type,at=null){
  const sites=api.sites(type,sim.grid.length);
  const site=at?sites.sort((a,b)=>Math.hypot(a[0]-at.x,a[1]-at.z)-Math.hypot(b[0]-at.x,b[1]-at.z))[0]:sites[0];
  assert.ok(site,'missing site '+type);
  sim.seedBuild(type,site[0],site[1],site[2]);return sim.buildings.at(-1);
 }
 const target=add('gather');
 const v=sim.villagers[0],w=sim.villagers[1];
 target.active=true;target.staffLimit=1;target.workers=[w];
 Object.assign(w,{job:target,state:'working',wait:-1000});
 const step=()=>{sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt)};
 return {sim,api,snapshot,add,target,v,w,step};
}

function processingFixture(type,tools){
 const f=baseFixture(tools),{sim,api}=f,{v}=f;
 let target;
 if(type==='hall'){
  target=sim.buildings.find(x=>x.type==='hall');
  assert.ok(target);
  target.active=true;target.workers=[v];
 }else{
  target=f.add(type);
  target.active=true;target.workers=[v];
 }
 let lotSelector;
 if(type==='blacksmith'){
  target.inputs={ore:2,wood:1};target.stopAt=100;
  lotSelector=()=>sim.groundLots.find(l=>l.source==='blacksmith'&&l.kind==='tool');
 }else if(type==='tailor'){
  target.inputs={leather:2};target.stopAt=100;sim.resources.clothes=0;sim.resources.leatherUsed=0;
  lotSelector=()=>sim.groundLots.find(l=>l.source==='tailor'&&l.kind==='clothes');
 }else if(type==='bakery'){
  target.inputs={flour:2,firewood:1};target.stopAt=100;
  sim.resources.foodTypes={grain:0,vegetable:0,protein:0,fruit:0,bread:0};sim.resources.food=0;sim.resources.firewood=50;
  lotSelector=()=>sim.groundLots.find(l=>l.source==='bakery'&&l.kind==='food');
 }else if(type==='mill'){
  target.stopAt=100;target.millGrain=6;
  const bakery=f.add('bakery');bakery.active=true;bakery.staffLimit=0; // enables flour buffer without adding a tool post
  sim.resources.foodTypes={grain:24,vegetable:0,protein:0,fruit:0,bread:0};sim.resources.food=24;sim.resources.flour=0;
  lotSelector=()=>sim.groundLots.find(l=>l.source==='mill'&&l.kind==='flour');
 }else if(type==='hall'){
  target.stopAt=100;
  const bakery=f.add('bakery');bakery.active=true;bakery.staffLimit=0; // enables flour buffer without adding a tool post
  sim.resources.foodTypes={grain:24,vegetable:0,protein:0,fruit:0,bread:0};sim.resources.food=24;sim.resources.flour=0;
  lotSelector=()=>sim.groundLots.find(l=>l.source==='hall'&&l.kind==='flour');
 }else if(type==='hunter'){
  target.stopAt=100;sim.resources.food=0;
  lotSelector=()=>sim.groundLots.find(l=>l.source==='hunter');
 }else throw new Error('unknown fixture '+type);
 Object.assign(v,{job:target,state:'working',wait:0,x:target.x+1,z:target.z,tx:target.x+1,tz:target.z});
 assert.equal(sim.p2.tools.posts(),2,'nominal posts include '+type+' and helper gather');
 assert.equal(sim.p2.tools.actual(),2,'actual users include '+type+' worker and helper');
 return {...f,target,lot:lotSelector};
}
function runOneCycle(f,max=420){
 let n=0;while(!f.lot()&&n<max){f.step();n++;}
 assert.ok(f.lot(),'no completed batch');
 return n;
}

check('TC1 unified non-service classification and legacy yieldMult alias',()=>{
 const {sim}=bootGame(37,{tutorial:false});
 for(const t of ['blacksmith','hall','mill','tailor','bakery','hunter','mine','woodcutter','gather','lumber','stonePit'])
  assert.ok(!sim.P2_SERVICE_TYPES.includes(t),t+' must be a tool post');
 for(const t of ['school','market','tradingPost'])
  assert.ok(sim.P2_SERVICE_TYPES.includes(t)&&sim.P2_NO_TOOL_POST_TYPES.includes(t)&&sim.P2_NO_TOOL_WEAR_TYPES.includes(t),t+' must stay service-only');
 assert.deepEqual([...sim.P2_NO_TOOL_POST_TYPES],[...sim.P2_NO_TOOL_WEAR_TYPES]);
 assert.equal(sim.productionToolAction({type:'school'}),'service');
 assert.equal(sim.productionToolAction({type:'market'}),'service');
 assert.equal(sim.productionToolAction({type:'tradingPost'}),'service');
 for(const t of ['blacksmith','mill','hall','tailor','bakery','hunter'])assert.equal(sim.productionToolAction({type:t}),'production');
 // Yield helpers no longer carry tool coverage; tools only enter cycle duration.
 const v=sim.villagers[0],b={type:'gather'},h={type:'hunter'};
 for(const tools of [0,1,2]){
  sim.resources.tools=tools;
  assert.equal(sim.p2.yieldMult(v,b),sim.p2.nonToolYieldMult(v,b));
  assert.equal(sim.p2.yieldMult(v,h),sim.p2.nonToolYieldMult(v,h));
  assert.equal(sim.p2.yieldMult(v,b),1);
 }
});

check('TC2 ordinary construction remains outside tool execution users and posts',()=>{
 const f=baseFixture(0);
 // Existing helper gather is one post; a normal house site worker must not join posts/actual.
 const site=f.add('house');
 site.progress=.5;site.active=true;site.workers=[f.v];
 const beforePosts=f.sim.p2.tools.posts();
 Object.assign(f.v,{job:site,state:'building',wait:0});
 assert.equal(f.sim.toolUsingWorker(f.v),false);
 assert.equal(f.sim.p2.tools.posts(),beforePosts);
 assert.equal(f.sim.p2.tools.actual(),1,'only the helper gather remains an actual tool user');});

const CASES=[
 {type:'blacksmith',base:6,check:(f,lot)=>{assert.equal(lot.amount,1);assert.equal(f.target.inputs.ore,0);assert.equal(f.target.inputs.wood,0);}},
 {type:'tailor',base:6,check:(f,lot)=>{assert.equal(lot.amount,1);assert.equal(f.sim.resources.leatherUsed,2);}},
 {type:'bakery',base:6,check:(f,lot)=>{assert.equal(lot.amount,3);assert.equal(f.sim.resources.breadBaked,3);assert.equal(f.sim.resources.flourUsed,2);}},
 {type:'mill',base:5,check:(f,lot)=>{assert.equal(lot.amount,6);assert.equal(f.target.millGrain,0);}},
 {type:'hall',base:12,check:(f,lot)=>{assert.equal(lot.amount,2);assert.equal(f.sim.resources.foodTypes.grain,22);}},
 {type:'hunter',base:6,check:(f,lot)=>{assert.equal(lot.amount,2.5);assert.equal(lot.leather,1);}},
];
for(const c of CASES){
 for(const tools of [0,1,2])check('TC3 '+c.type+' tools='+tools+' fixed batch, cycle=base/eta, wear consistent',()=>{
  const f=processingFixture(c.type,tools),eta=etaFor(tools),before=snap(f.sim);
  const n=runOneCycle(f),lot=f.lot();
  assert.equal(n,ticks(c.base/eta),'cycle duration');
  assert.ok(near(f.v.wait,0,1e-6)||f.v.wait>=0);
  c.check(f,lot);
  assert.equal(f.sim.resources.toolWear,tools?1:0,'one wear point only when stock exists');
  // The independent oracle counts local buffers, central stock and goods in transit.
  if(c.type==='blacksmith')assertBlacksmithDelta(f,before);
  console.log('TC RECEIPT',JSON.stringify({type:c.type,tools,eta,seconds:n*dt,amount:lot.amount,wear:f.sim.resources.toolWear}));
 });
}

check('TC4 zero-tool blacksmith can still bootstrap the first tool (no deadlock)',()=>{
 const f=processingFixture('blacksmith',0);
 const n=runOneCycle(f);
 assert.equal(f.lot().amount,1);
 assert.equal(n,ticks(6/TOOL_RULE.noToolMult));
 assert.equal(f.sim.resources.tools,0,'lot is still in transit');
 assert.equal(f.sim.resources.toolWear,0);
 // Both defects still create a one-tool lot; the observed material delta
 // must reject incorrect consumption.
 for(const mode of ['under','over']){
  const g=processingFixture('blacksmith',0);g.sim.resources.ore=1;
  const before=snap(g.sim),rule=g.sim.p2.jobs.blacksmith,orig=rule.work;
  rule.work=function(v,b){
   const ok=orig.call(this,v,b);
   if(ok){if(mode==='under')b.inputs.ore+=1;else g.sim.resources.ore-=1;}
   return ok;
  };
  try{runOneCycle(g);assert.equal(g.lot().amount,1);assert.throws(()=>assertBlacksmithDelta(g,before),/blacksmith material delta/);}
  finally{rule.work=orig;}
 }
});

check('TC5 education/market non-tool factors stay fixed-batch on migrated jobs',()=>{
 const f=processingFixture('hunter',0);
 f.sim.resources.peopleExperiment=true;for(const q of f.sim.villagers)q.age=3600;f.v.educated=true;
 const n=runOneCycle(f),lot=f.lot();
 assert.equal(n,ticks(6/TOOL_RULE.noToolMult),'tool speed still divides time at zero coverage');
 assert.equal(lot.amount,3,'2.5 food × 1.2 education, not × 0.6 tool');
 assert.equal(lot.leather,1.2);
 assert.equal(f.sim.resources.toolWear,0);
});

check('TC6 service worker excluded from nominal posts, actual users, and cycle speed',()=>{
 const f=baseFixture(0);
 const school=f.add('school');
 const rule=assertSchoolRule(f.sim);
 delete f.sim.p2.jobs.school;
 try{assert.throws(()=>assertSchoolRule(f.sim),/school job must be statically registered/);}
 finally{f.sim.p2.jobs.school=rule;}
 school.progress=1;school.active=true;school.workers=[f.v];
 const posts=f.sim.p2.tools.posts();
 Object.assign(f.v,{job:school,state:'working',wait:0});
 assert.equal(f.sim.toolUsingWorker(f.v),false);
 assert.equal(f.sim.p2.tools.posts(),posts,'school does not add posts');
 assert.equal(f.sim.p2.tools.actual(),1,'only helper gather is an actual user');
 if(typeof rule.cycle==='function')assert.equal(rule.cycle(f.v),BASE,'service cycle ignores tools');
 else assert.equal(rule.cycle??BASE,BASE);
});

console.log('TOOL-CAREER-CONTRACTS '+passed+'/'+(passed+failed));process.exitCode=failed?1:0;
