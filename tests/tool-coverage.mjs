// Focused tool coverage contracts. Synthetic assignments isolate coverage, plus
// actual short world steps for wear and snapshot boundaries. Not a growth study.
// Contract split: C1-C3/C5-C12 are mechanism invariants (coverage, frozen epoch,
// snapshot/observe/plan semantics); C4/C6 and epoch delivery assertions pin the
// CURRENT discrete action-wear balance contract and are expected inputs when
// evaluating the unified work-time wear candidate.
// Fixture note (2027-01 world layout): new games start with only the hall; tests
// seed their own plots/road tiles instead of relying on removed starter farms.
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { BALANCE, TOOL_RULE } from './balance-contracts.mjs';
const LIMIT=BALANCE.toolWearLimit, W=LIMIT-1, ROCK_WEAR=1, R=W+ROCK_WEAR-LIMIT, BASE=BALANCE.workInterval;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8, `${a} != ${b}`);
let count=0;
function check(name,fn){fn();count++;console.log('PASS',name);}
function assign(v,b,state='working'){
 v.job=b;v.state=state;v.readyAt=0;v.bed=0;
 b.workers??=[];if(!b.workers.includes(v))b.workers.push(v);
}
function bootWithPlots(seed=37,n=4){
 const g=bootGame(seed),{sim,api}=g;
 let plots=sim.buildings.filter(b=>b.type==='plot');
 for(const [x,z,rot] of api.sites('plot',sim.grid.length)){
  if(plots.length>=n)break;
  sim.seedBuild('plot',x,z,rot);
  plots=sim.buildings.filter(b=>b.type==='plot');
 }
 assert.ok(plots.length>=n,'plot fixture sites '+plots.length);
 const road=sim.grid.find(t=>t.type==='grass'&&!t.build&&!t.road&&!t.trees?.length);
 assert.ok(road,'road fixture tile');road.road=true;
 return {...g,plots};
}
function ensureRoad(sim){let t=sim.grid.find(x=>x.road&&!x.build);if(!t){t=sim.grid.find(x=>x.type==='grass'&&!x.build&&!x.road&&!x.trees?.length);assert.ok(t,'road fixture tile');t.road=true;}return t;}
function idle(v){if(v.job?.workers)v.job.workers=v.job.workers.filter(w=>w!==v);v.job=null;v.state='idle';}
check('C1 four workers/four tools unaffected by 20 empty planned posts',()=>{
 const {sim,plots:fields}=bootWithPlots(37),t=sim.p2.tools;
 for(let i=0;i<4;i++)assign(sim.villagers[i],fields[i],i===0?'toWork':'working');
 sim.resources.tools=4;
 const expected=t.posts();
 assert.equal(t.actual(),4);near(t.mult(),1);near(t.coverage(),1);
 const empty=Array.from({length:20},(_,i)=>({id:10000+i,type:'gather',progress:1,active:true,staffLimit:1,workers:[]}));
 sim.buildings.push(...empty);assert.equal(t.posts(),expected+20);assert.equal(t.actual(),4);near(t.mult(),1);
 assert.equal(t.autoTarget(),Math.min(t.cap(),t.posts()+1));assert.ok(t.planMult()<1);
 // Actual coverage is not reduced by idle reserve or duplicate roster entries.
 fields[0].workers.push(sim.villagers[0]);assert.equal(t.actual(),4);
});
check('C2 zero stock/zero nominal plan, first manual rock worker not free full speed',()=>{
 const {sim}=bootWithPlots(37,0),t=sim.p2.tools;
 for(const b of sim.buildings)b.active=false;
 sim.resources.tools=0;assert.equal(t.posts(),0);assert.equal(t.actual(),0);near(t.mult(),TOOL_RULE.noToolMult);
 const rock=sim.grid.find(x=>x.type==='rock'&&!x.build&&!x.road);
 const q=sim.clearingQuote([rock],'quarry');assert.equal(q.jobs.size,1);
 const job=[...q.jobs.values()][0];sim.queueClearJob(job);
 const v=sim.villagers[0];v.job=job;v.state='toRock';v.readyAt=0;job.worker=v;
 assert.equal(t.posts(),0);assert.equal(t.actual(),1);near(t.coverage(),0);near(t.mult(),TOOL_RULE.noToolMult);
 sim.resources.tools=1;near(t.coverage(),1);
 v.state='workingRock';assert.equal(t.actual(),1);
 v.job.trees=[0];assert.equal(t.actual(),sim.removedTrees.has(0)?0:1);v.job.trees=[-1];assert.equal(t.actual(),0);
});
check('C3 cancellation, pause, no-ready and irrelevant tasks excluded; nominal plan invariant to A',()=>{
 const {sim,plots:fields}=bootWithPlots(37),t=sim.p2.tools;
 const [a,b,c,d]=sim.villagers;
 assign(a,fields[0]);assign(b,fields[1]);assign(c,fields[2]);assign(d,fields[3]);
 sim.resources.tools=2;const P=t.posts(),plan=t.planMult();assert.equal(t.actual(),4);near(t.coverage(),.5);
 idle(d);assert.equal(t.actual(),3);assert.equal(t.posts(),P);near(t.planMult(),plan);
 b.readyAt=sim.gameTime+10;assert.equal(t.actual(),2);near(t.coverage(),1);
 fields[0].active=false;assert.equal(t.actual(),1);
 c.state='toSupply';assert.equal(t.actual(),0);
 c.state='working';c.bed=undefined;assert.equal(t.actual(),0);
 assert.equal(sim.gameTime,0);
});
check('C4 actual wear completion uses frozen coverage until next world boundary',()=>{
 const g=bootWithPlots(37),{sim,api}=g;const {p2,resources}=sim,t=p2.tools;
 const site=api.sites('woodcutter',sim.grid.length).find(([x,z,rot])=>sim.footprintCells('woodcutter',x,z,rot).every(t=>t.type==='grass'));assert.ok(site);
 assert.ok(sim.placeBuilding('woodcutter',...site,true));const cut=sim.buildings.at(-1);
 cut.progress=1;cut.materialsDelivered=cut.materialsRequired;cut.stage='complete';cut.inputs.wood=6;cut.stopAt=100;resources.firewood=0;
 const a=sim.villagers[0];assign(a,cut);a.wait=12-.001;a.workCycleBasis=12;
 const b=sim.villagers[1],field=g.plots[0];assign(b,field);
 b.wait=0;b.workCycleBasis=BASE/(TOOL_RULE.noToolMult+TOOL_RULE.fullSpan*.5);
 resources.tools=1;resources.toolWear=W;
 assert.equal(t.actual(),2);near(t.coverage(),.5);near(t.mult(),.8);
 const events=[],orig=p2.afterCycle;
 p2.afterCycle=function(v,job,wear){const before=[resources.tools,t.coverage(),t.actual()];const r=orig.apply(this,arguments);events.push({type:job?.type,before,after:[resources.tools,t.coverage(),t.actual()]});return r;};
 sim.stepWorld(.05);p2.afterCycle=orig;
 const event=events.find(e=>e.type==='woodcutter');assert.ok(event,JSON.stringify(events));
 assert.deepEqual(event.before,[1,.5,2]);assert.deepEqual(event.after,[0,.5,2]);
 assert.equal(resources.tools,0);near(t.coverage(),0);near(t.mult(),TOOL_RULE.noToolMult);
 sim.stepWorld(.05);near(t.coverage(),0);
});
check('C5 bounded real step and read-only observe/restore without farm recursion',()=>{
 const {sim,api,snapshot}=bootGame(37);
 assert.ok(api.advance(2).ok);const before=snapshot.capture();
 assert.ok(Number.isFinite(sim.p2.tools.posts()));assert.ok(Number.isFinite(sim.p2.farmCalendar.maxJobs({type:'plot'})));
 api.observe();api.explain();api.legalActions({sites:false});
 assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 const fresh=bootGame(37),ss=fresh.snapshot,aa=fresh.api,t=fresh.sim.p2.tools;
 const projection=()=>[t.posts(),t.actual(),t.mult(),t.planMult()];
 const state=ss.capture();assert.ok(aa.advance(.1).ok);const future=ss.capture(),observed=JSON.stringify(aa.observe()),covered=projection();
 assert.ok(ss.restore(state).ok);assert.ok(aa.advance(.1).ok);
 assert.deepEqual(projection(),covered);assert.equal(JSON.stringify(aa.observe()),observed);
 const delta=ss.compare(future,ss.capture());
 assert.ok(delta.equal,JSON.stringify(delta.differences));
 const raw=api.snapshot().raw;const re=bootGame(37,{nativeRaw:raw});assert.equal(re.sim.resources.tools,sim.resources.tools);
 assert.ok(Number.isFinite(re.sim.p2.tools.actual()));
});
check('C6 real tool delivery is frozen for current stone action and effective next step',()=>{
 const {sim,plots}=bootWithPlots(37,1),t=sim.p2.tools;
 const rock=sim.grid.find(x=>x.type==='rock'&&!x.build&&!x.road);
 const q=[...sim.clearingQuote([rock],'quarry').jobs.values()][0];sim.queueClearJob(q);
 const [carrier,miner,farmer]=sim.villagers;
 miner.state='workingRock';miner.job=q;miner.readyAt=0;q.worker=miner;
 const field=plots[0];assign(farmer,field);
 // A synthetic already-carried batch at a real walkable stockpile station,
 // then let actual return/finishLot execute during world step.
 const {wx:x,wz:z}=sim.grid.find(x=>x.road&&!x.build);
 Object.assign(carrier,{x,z,tx:x,tz:z,path:[{x,z}],pathIndex:0,state:'return',job:null,carry:'tool',carryAmount:1});
 const lot={id:99999,kind:'tool',amount:1,x,z,since:0,worker:carrier,source:'blacksmith'};
 carrier.lot=lot;sim.groundLots.push(lot);sim.resources.tools=0;
 assert.equal(t.actual(),2);near(t.coverage(),0);
 const landed=[];
 sim.installLaborEvents({drop(){},sow(){},frost(){},finishLot(v,before,remaining,d0,d1){if(before?.kind==='tool')landed.push([sim.resources.tools,t.coverage(),(d1.tools||0)-(d0.tools||0)]);}});
 sim.stepWorld(.05);assert.deepEqual(landed,[[1,0,1]]);
 near(q.progress,.05/10);
 const nextCoverage=t.coverage();assert.ok(nextCoverage>0);
 const nextSeconds=6/(.6+.4*nextCoverage);
 sim.stepWorld(.05);near(q.progress,.05/10+.05/nextSeconds);
});
check('C7 actual API / overview separate plan shortage from execution shortage',()=>{
 const {sim,api,snapshot,plots:fields}=bootWithPlots(37);
 for(const v of sim.villagers)idle(v);
 sim.resources.tools=1;assign(sim.villagers[0],fields[0]);
 const p=sim.p2.tools.posts();assert.ok(p>1);
 const before=snapshot.capture(),o=api.observe().tools;
 assert.ok(snapshot.compare(before,snapshot.capture()).equal,JSON.stringify(snapshot.compare(before,snapshot.capture()).differences));
 const issues=api.explain().issues;
 assert.equal(o.posts,p);assert.equal(o.actualUsers,1);assert.equal(o.actualCoverage,1);assert.equal(o.actualMult,1);assert.equal(o.mult,1);
 assert.equal(o.coverage,o.planCoverage);assert.ok(o.planCoverage<1&&o.planMult<1);
 assert.ok(issues.some(i=>i.code==='tool_shortage'));assert.ok(!issues.some(i=>i.code==='tool_execution_shortage'));
 const blocker=sim.goalState().blockers.find(i=>i.id==='tools');assert.ok(blocker?.detail.includes('计划岗位')&&blocker.detail.includes('执行覆盖 100%'));
 const line=()=>sim.p2.pages.overviewLines.map(f=>String(f())).find(l=>l.includes('工具/皮革台账'));
 assert.ok(line().includes('计划岗位')&&line().includes('执行覆盖 100%'));
 assert.ok(snapshot.compare(before,snapshot.capture()).equal,JSON.stringify(snapshot.compare(before,snapshot.capture()).differences));
 assign(sim.villagers[1],fields[1]);
 const low=api.observe().tools;assert.equal(low.actualUsers,2);assert.equal(low.actualCoverage,.5);assert.equal(low.actualMult,.8);
 assert.ok(api.explain().issues.some(i=>i.code==='tool_execution_shortage'));assert.ok(line().includes('执行覆盖 50%'));
 for(const v of sim.villagers)idle(v);for(const b of sim.buildings)b.active=false;sim.resources.tools=0;
 const none=api.observe().tools;assert.equal(none.actualUsers,0);assert.equal(none.actualCoverage,0);assert.equal(none.coverage,1);
 assert.ok(!api.explain().issues.some(i=>i.code==='tool_execution_shortage'));assert.ok(line().includes('当前无用工具的已派工作业'));
});

// Near-complete public quarry jobs and real finishLot delivery exercise one
// synchronous world substep in a controlled, deterministic actor order.
function epochFixture(stock,wear){
 const g=bootGame(37,{tutorial:false}),{sim}=g;ensureRoad(sim);
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',path:[],readyAt:0,retryAt:1e9,wait:1e9,wandering:false,age:3600});
 Object.assign(sim.resources,{tools:stock,toolWear:wear,happiness:100,peopleExperiment:true});
 sim.groundLots.length=0;
 const events=[],orig=sim.p2.afterCycle;
 sim.p2.afterCycle=function(v,b,wear,action){
  const before=[sim.resources.tools,sim.resources.toolWear,sim.p2.tools.coverage()];
  const r=orig.apply(this,arguments);
  events.push({action,before,after:[sim.resources.tools,sim.resources.toolWear,sim.p2.tools.coverage()]});
  return r;
 };
 sim.installLaborEvents({drop(){},sow(){},frost(){},finishLot(v,before,remaining,d0,d1){
  if(before?.kind==='tool')events.push({delivery:(d1.tools||0)-(d0.tools||0),stock:sim.resources.tools,coverage:sim.p2.tools.coverage()});
 }});
 return {...g,events};
}
function queueRock(f,v){
 const {sim,api}=f,tile=api.clearingSites('quarry',1)[0];
 assert.ok(tile,'valid rock for public action');
 assert.ok(api.execute({type:'clearCells',tool:'quarry',cells:[{x:tile.x,z:tile.z}]}).ok);
 const q=sim.excavations.at(-1);q.fixtureInitial=q.t.rockRemaining;q.worker=v;q.progress=.999;
 Object.assign(v,{job:q,state:'workingRock',x:q.t.wx+.5,z:q.t.wz,tx:q.t.wx+.5,tz:q.t.wz,wait:0});
 return q;
}
function queueToolDelivery(f,v){
 const {sim}=f,{wx:x,wz:z}=sim.grid.find(t=>t.road&&!t.build);
 Object.assign(v,{x,z,tx:x,tz:z,path:[{x,z}],pathIndex:0,state:'return',job:null,carry:'tool',carryAmount:1});
 const lot={id:99999,kind:'tool',amount:1,x,z,since:0,worker:v,source:'blacksmith'};
 v.lot=lot;sim.groundLots.push(lot);
}
const wearState=sim=>[sim.resources.tools,sim.resources.toolWear];
check('C8 zero epoch stock: same-step delivered tool cannot pay the old completed rock wear',()=>{
 const f=epochFixture(0,W),[carrier,miner]=f.sim.villagers;
 queueToolDelivery(f,carrier);const rock=queueRock(f,miner);
 f.sim.stepWorld(.05);
 assert.equal(rock.t.rockRemaining,rock.fixtureInitial-1);
 assert.deepEqual(f.events,[
  {delivery:1,stock:1,coverage:0},
  {action:'surfaceRock',before:[1,W,0],after:[1,W,0]},
 ]);
 assert.deepEqual(wearState(f.sim),[1,W]);
});
check('C9 last old tool breaks; delivery between later completed actions is not old wear budget',()=>{
 const f=epochFixture(1,W),[miner1,carrier,miner2,miner3]=f.sim.villagers;
 const rocks=[queueRock(f,miner1),queueRock(f,miner2),queueRock(f,miner3)];
 queueToolDelivery(f,carrier);
 f.sim.stepWorld(.05);
 assert.ok(rocks.every(q=>q.t.rockRemaining===q.fixtureInitial-1));
 assert.deepEqual(f.events,[
  {action:'surfaceRock',before:[1,W,1/3],after:[0,R,1/3]},
  {delivery:1,stock:1,coverage:1/3},
  {action:'surfaceRock',before:[1,R,1/3],after:[1,R,1/3]},
  {action:'surfaceRock',before:[1,R,1/3],after:[1,R,1/3]},
 ]);
 assert.deepEqual(wearState(f.sim),[1,R]);
 // A native save preserves the historical remainder, but never a transient
 // epoch budget. The next real substep must be able to wear the delivered tool.
 const saved=f.api.snapshot().raw,re=bootGame(37,{nativeRaw:saved,tutorial:false});
 assert.deepEqual(wearState(re.sim),[1,R]);
 // Both native cold restore and precise runtime restore must start fresh
 // epoch budgets, not inherit depleted transient state from the old step.
 const nextTwoRocks=g=>{
  for(const v of g.sim.villagers)Object.assign(v,{state:'idle',job:null,path:[],lot:null,retryAt:1e9,readyAt:0,age:3600});
  queueRock(g,g.sim.villagers[0]);queueRock(g,g.sim.villagers[2]);
  g.sim.stepWorld(.05);
  assert.deepEqual(wearState(g.sim),[1,2]);
 };
 nextTwoRocks(re);
 const precise=f.snapshot.capture(),expectedCount=f.events.length;
 nextTwoRocks(f);
 assert.equal(f.events.length,expectedCount+2);
 const future=f.snapshot.capture();
 assert.ok(f.snapshot.restore(precise).ok);
 assert.deepEqual(wearState(f.sim),[1,R]);
 nextTwoRocks(f);
 const replay=f.snapshot.compare(future,f.snapshot.capture());
 assert.ok(replay.equal,JSON.stringify(replay.differences));
});
check('C10 without delivery the original two tools pay their ordered existing action wear',()=>{
 const f=epochFixture(2,W),actors=f.sim.villagers.slice(0,4);
 assert.equal(actors.length,4);
 const rocks=actors.map(v=>queueRock(f,v));
 f.sim.stepWorld(.05);
 assert.ok(rocks.every(q=>q.t.rockRemaining===q.fixtureInitial-1));
 assert.deepEqual(f.events.map(e=>e.after?.slice(0,2)),[[1,R],[1,1],[1,2],[1,3]]);
 assert.deepEqual(wearState(f.sim),[1,3]);
});
check('C11 legal inter-step tool trades change the next epoch, not the earlier wear',()=>{
 const f=epochFixture(1,W),{sim,api}=f;
 const place=api.sites('tradingPost',1)[0];assert.ok(place);
 sim.seedBuild('tradingPost',...place);sim.buildings.at(-1).active=true;
 sim.p2.trade.openVisit();
 // Sell the one tool via the existing trade entry; no step is in progress.
 sim.resources.foodTypes={grain:5,vegetable:0,protein:0,fruit:0,bread:0};
 assert.ok(sim.p2.trade.execute('tools_to_food',1).ok);
 assert.deepEqual(wearState(sim),[0,W]);
 queueRock(f,sim.villagers[0]);sim.stepWorld(.05);
 assert.deepEqual(wearState(sim),[0,W]);
 // Trade buys one real tool, available from the next step.
 sim.resources.ore=4;
 assert.ok(sim.p2.trade.execute('ore_to_tools',1).ok);
 assert.deepEqual(wearState(sim),[1,W]);
 queueRock(f,sim.villagers[1]);sim.stepWorld(.05);
 assert.deepEqual(wearState(sim),[0,R]);
});
check('C12 legacy fractional old stock cannot charge the delivered new tool',()=>{
 const f=epochFixture(.5,W),[carrier,miner]=f.sim.villagers;
 queueToolDelivery(f,carrier);queueRock(f,miner);f.sim.stepWorld(.05);
 assert.deepEqual(f.events,[
  {delivery:1,stock:1.5,coverage:.5},
  {action:'surfaceRock',before:[1.5,W,.5],after:[1,R,.5]},
 ]);
 assert.deepEqual(wearState(f.sim),[1,R]);
});
console.log(`TOOL-COVERAGE-CONTRACTS ${count}/12 (short fixtures)`);
