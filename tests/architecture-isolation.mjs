// 架构隔离验证：教程条件/文案/优先级、挑战定义、经营策略三者不应改变核心模拟结果。
//   node tests/architecture-isolation.mjs
//   node tests/architecture-isolation.mjs --full   # 三地图同版五年挑战，原版与改教程实际配对
//   node tests/architecture-isolation.mjs --verify-shared-baseline # 独立重复基准，逐项验证复用（短）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootGame} from '../experiments/game-api.mjs';
import {createHistoricalSchedulePolicy} from '../experiments/policy.mjs';
import {runCampaign} from '../experiments/first-30.mjs';
import {runRows,seeds,sha256} from './t64-worker.mjs';

const full=process.argv.includes('--full');
function advance(api,seconds){for(let left=seconds;left>1e-9;left-=10)assert.ok(api.advance(Math.min(10,left)).ok);}
function sanitizeSave(raw,keepChallenge=false){const o=JSON.parse(raw);delete o.savedAt;if(!keepChallenge)delete o.challenge;delete o.tutorial;if(o.world)delete o.world.id;return JSON.stringify(o);}
function captureState(sim,api,keepChallenge=false){
 assert.equal(sim.save(),true,'isolation evidence requires actual native save');
 return {state:JSON.stringify(api.observe()),raw:sanitizeSave(sim.savedRaw,keepChallenge)};
}
// The same exact comparator guards fixed commands, short strategy and full campaign.
function sameState(label,a,b){
 assert.deepEqual(a.actions,b.actions,label+': player commands and results must be identical');
 assert.equal(a.state,b.state,label+': observe state must be identical');
 assert.equal(a.raw,b.raw,label+': saved simulation state must be identical');
}
// The public API now exposes the optional task observer. Validate its presence/shape
// before removing exactly that one presentation-only field in the cross-entry test.
function worldObservation(record,expectChallenge){
 const state=JSON.parse(record.state),task=state.challenge;
 if(expectChallenge){
  assert.ok(task&&typeof task==='object','challenge entry must expose its task observer');
  assert.equal(task.year,state.year);assert.equal(task.durationYears,5);
  assert.deepEqual(task.goals.map(g=>g.id),['settle','stable']);
 }else assert.equal(task,null,'ordinary entry must expose no challenge task');
 delete state.challenge;
 return {...record,state:JSON.stringify(state)};
}
function trackActions(api){
 const actions=[],execute=api.execute;
 api.execute=function(action){const input=JSON.parse(JSON.stringify(action)),result=execute.call(this,action);actions.push({input,result:JSON.parse(JSON.stringify(result))});return result;};
 return actions;
}
function changeTutorial(api){
 assert.ok(api.tutorial.setGoalEnabled('water',false));
 api.tutorial.setGoalCopy('gather','教程文案修改回归');
 api.tutorial.setGoalPriority('quarry',1000);
}
function bootCampaign(seed,mutate=null){
 // Do not override search with '?first30': that omits seed and silently boots 719.
 const g=bootGame(seed,{first30:true});
 if(mutate)mutate(g.api);
 return g;
}
function terrainHash(sim){return sha256(JSON.stringify(sim.grid.map(t=>[t.x,t.z,t.type,t.y])));}
function nativeWorld(sim,seed){
 const raw=JSON.parse(sim.savedRaw);assert.equal(raw.world.seed,seed,'actual saved world seed must match case');
 assert.ok(raw.world.id,'actual world ID required');return raw.world;
}
function fixedWorld(opts={},mutate=null){
 const {sim,api}=bootGame(11,opts);
 if(mutate)mutate(api);
 const actions=trackActions(api);
 function build(type){
  const spots=api.sites(type,1);
  if(!spots.length){actions.push([type,false,'no-site']);return;}
  const [x,z,rot]=spots[0];
  api.execute({type:'build',building:type,x,z,rot});
 }
 build('gather');advance(api,30);
 build('house');advance(api,40);
 build('plot');advance(api,60);
 const rocks=api.clearingSites('quarry',2);
 if(rocks.length)api.execute({type:'clearCells',tool:'quarry',cells:rocks.map(({x,z})=>({x,z}))});
 advance(api,60);
 return {...captureState(sim,api),actions,pending:api.tutorial.pending().map(p=>p.id)};
}
function sameRun(label,a,b){
 sameState(label,a,b);
 console.log('OK',label,'actions='+a.actions.length+', pendingA='+a.pending.length+', pendingB='+b.pending.length);
}

// Sections 1 and 2 use exactly the same seed11 ordinary fixed 190s commands.
// Materialize immutable serialized evidence once; each consumer gets its own parsed
// value (including distinct nested actions/pending arrays), not shared simulation state.
const ordinaryBaseline=JSON.stringify(fixedWorld());
const ordinary=()=>JSON.parse(ordinaryBaseline);
if(process.argv.includes('--verify-shared-baseline')){
 assert.ok(!full,'choose either full paired campaigns or focused baseline verification');
 const expected=JSON.parse(JSON.stringify(fixedWorld())),first=ordinary();
 assert.deepEqual(first,expected,'shared baseline must equal independent actual run in all fields');
 first.actions[0].input.x+=1;first.pending.push('fixture-only');
 assert.deepEqual(ordinary(),expected,'mutating one consumer must not change the shared evidence');
 console.log('OK 共享基准与独立真实190s逐项一致，嵌套命令/待办修改不污染下一读取');
 process.exit(0);
}

// 1) 教程启停、文案、优先级、增删 water 教学目标都不改核心模拟。
{
 const base=ordinary();
 const off=fixedWorld({},api=>api.tutorial.setEnabled(false));
 sameRun('教程关闭 vs 开启',base,off);
 const copy=fixedWorld({},api=>{api.tutorial.setGoalCopy('gather','这里换成完全不同的教学文案');api.tutorial.setGoalCopy('water','水磨文案已修改');});
 sameRun('教程文案修改',base,copy);
 const priority=fixedWorld({},api=>{api.tutorial.setGoalPriority('quarry',1000);api.tutorial.setGoalPriority('gather',1);});
 sameRun('教程优先级修改',base,priority);
 const water=fixedWorld({},api=>api.tutorial.setGoalEnabled('water',false));
 sameRun('教程移除 water 目标',base,water);
 assert.ok(!water.pending.includes('water'));
}

// 2) 挑战定义/附加不改变模拟经济规则。
{
 const free=ordinary();
 const chal=fixedWorld({first30:true});
 const f=worldObservation(free,false),c=worldObservation(chal,true);
 sameRun('附加五年挑战 vs 自由经营',f,c);
 assert.throws(()=>worldObservation(free,true),/challenge entry/);
 const wrong=JSON.parse(c.state);wrong.resources.food+=1;
 assert.throws(()=>sameState('跨入口非任务差异',f,{...c,state:JSON.stringify(wrong)}),/observe state/);
 const {api}=bootGame(11,{first30:true});
 const spec=api.challenge.spec;
 assert.equal(spec.timeLimitSeconds,1800);
 assert.equal(JSON.stringify(spec.goals.map(g=>g.id)),JSON.stringify(['settle','stable']));
 assert.equal(api.challenge.evaluate({pop:20,stable:true}).won,true);
 assert.equal(api.challenge.evaluate({pop:20,stable:true}).challenge,true);
 assert.equal(api.challenge.evaluate({pop:13,stable:true}).won,false);
 console.log('OK 挑战目标谓词独立求值');
}

// 3) 独立经营策略不读取教程定义/状态。
function runPolicy(mutate=null,ticks=4800){
 const {sim,api}=bootCampaign(11,mutate),actions=trackActions(api);
 const policy=createHistoricalSchedulePolicy('base');
 for(let tick=0;tick<ticks;tick++){
  if(!(tick%20))policy.step(api);
  sim.stepWorld(.05);
 }
 return {...captureState(sim,api),actions,ordered:policy.ordered()};
}
{
 const a=runPolicy();
 const b=runPolicy(api=>{api.tutorial.setEnabled(false);api.tutorial.setGoalCopy('water','已改教程文案');api.tutorial.setGoalPriority('quarry',999);});
 const c=runPolicy(api=>api.tutorial.setGoalEnabled('water',false));
 sameState('教程关闭与策略独立',a,b);sameState('移除目标与策略独立',a,c);
 assert.deepEqual(a.ordered,b.ordered);assert.deepEqual(a.ordered,c.ordered);
 const src=fs.readFileSync(new URL('../experiments/policy.mjs',import.meta.url),'utf8');
 assert.ok(!/lessonPending|lessonOrder|lessonPlanDone|tutorial/i.test(src),'policy.mjs 不应引用教程实现');
 console.log('OK 独立策略在教程关闭/改文案/移除水磨目标后结果及实际命令完全一致');
}

// 4) Short controls exercise the same full-campaign boot and exact-state comparator.
// A real paid build is a deliberately changed simulation input, not a fabricated receipt.
{
 for(const seed of seeds){
  const a=bootCampaign(seed),b=bootCampaign(seed,changeTutorial);
  const before={...captureState(a.sim,a.api,true),actions:[]},after={...captureState(b.sim,b.api,true),actions:[]};
  const wa=nativeWorld(a.sim,seed),wb=nativeWorld(b.sim,seed);assert.notEqual(wa.id,wb.id);assert.equal(terrainHash(a.sim),terrainHash(b.sim));
  sameState('当前同种子开局 '+seed,before,after);
  if(seed===seeds[0]){
   const trace=trackActions(b.api),[x,z,rot]=b.api.sites('gather',1)[0];
   assert.ok(b.api.execute({type:'build',building:'gather',x,z,rot}).ok);
   const changed={...captureState(b.sim,b.api,true),actions:trace};
   assert.throws(()=>sameState('真实命令分叉',before,changed),/player commands/);
   // Even if an action trace were missing, different live/save results must not pass.
   assert.throws(()=>sameState('实际状态分叉',before,{...changed,actions:[]}),/observe state/);
   assert.throws(()=>sameState('实际存档分叉',before,{...changed,actions:[],state:before.state}),/saved simulation state/);
  }
 }
 const wrong=bootGame(seeds[0],{first30:true,search:'?first30'});captureState(wrong.sim,wrong.api,true);
 assert.throws(()=>nativeWorld(wrong.sim,seeds[0]),/actual saved world seed/);
 console.log('OK 三个真实开局 seed/独立世界身份/地形，旧漏seed入口与实际付费建造分叉负控拒绝');
}

// 5) Full isolation compares CURRENT runs with genuinely equal initial map/RNG and policy.
// No historical golden is used here; historical comparison remains an explicit core replay.
function captureCampaigns(mutate=null){
 const evidence=new Map();let current,trace,mapSha256;
 const records=runRows((seed)=>{current=bootCampaign(seed,mutate);trace=trackActions(current.api);mapSha256=terrainHash(current.sim);return current.sim;},
  (boot,seed,variant,verbose,_report,quota,quiet)=>{
   const report={},row=runCampaign(boot,seed,variant,verbose,report,quota,quiet);
   const state=captureState(current.sim,current.api,true),world=nativeWorld(current.sim,seed);
   assert.ok(Math.abs(current.sim.gameTime-1800)<1e-5,'five-year elapsed simulation must equal 1800s');
   evidence.set(seed,{...state,world,mapSha256,actions:trace,row,samples:report[variant].samples});
   return row;
  });
 return {records,evidence};
}
if(full){
 // runRows enforces 36,000 actual .05-second ticks and one independent boot per seed per arm.
 const base=captureCampaigns(),changed=captureCampaigns(changeTutorial);
 for(const [i,seed] of seeds.entries()){
  const a=base.evidence.get(seed),b=changed.evidence.get(seed);
  assert.notEqual(a.world.id,b.world.id);assert.equal(a.mapSha256,b.mapSha256);
  assert.equal(base.records[i].seed,seed);assert.equal(changed.records[i].seed,seed);
  sameState('当前同源五年挑战 '+seed,a,b);
  assert.deepEqual(a.row,b.row,'current campaign rows diverged at seed '+seed);
  assert.deepEqual(a.samples,b.samples,'current campaign trajectories diverged at seed '+seed);
  console.log('ISOLATION-CAMPAIGN '+JSON.stringify({seed,ticksPerArm:base.records[i].ticks,bootsPerArm:base.records[i].boots,
   terrainSha256:a.mapSha256,actions:a.actions.length,samples:a.samples.length,actionSha256:sha256(JSON.stringify(a.actions)),
   trajectorySha256:sha256(JSON.stringify(a.samples)),observeSha256:sha256(a.state),saveSha256:sha256(a.raw),base:a.row,changed:b.row}));
 }
}

// Exercise the real year rollover and archive with a headless observer at the popup entry point.
// The short clock fixture changes only calendar position, never the rollover logic.
{
 const setup=(options={})=>{
  const shown=[],probe={};
  const game=bootGame(11,{tutorial:false,...options,sourcePatch(source,sandbox){
   sandbox.__yearbookNote=y=>shown.push(y);
   sandbox.__yearbookProbe=probe;
   return source+`
    const originalYearbookPopup=ybFbShowYearbook;
    ybFbShowYearbook=function(y){__yearbookNote(y);return originalYearbookPopup(y);};
    __yearbookProbe.winterEnd=function(y=year){year=y;seasonIndex=3;seasonTime=89.95;};
    __yearbookProbe.detach=detachChallengeTask;
   `;
  }});
  return {...game,shown,probe};
 };
 const free=setup();
 free.probe.winterEnd();free.sim.stepWorld(.05);free.sim.stepWorld(.05);
 assert.deepEqual(free.shown,[1]);assert.equal(free.sim.resources.yearbookShownYear,2);
 const challenge=setup({challenge:true});
 challenge.probe.winterEnd();challenge.sim.stepWorld(.05);challenge.sim.stepWorld(.05);
 assert.deepEqual(challenge.shown,[]);assert.equal(challenge.api.challenge.current().history[0].year,1);
 assert.equal(challenge.sim.resources.yearbookShownYear,2);assert.ok(challenge.sim.save());
 const cold=setup({nativeRaw:challenge.sim.savedRaw});
 assert.equal(cold.api.challenge.active,true);assert.equal(cold.api.challenge.current().history[0].year,1);
 cold.probe.winterEnd();cold.sim.stepWorld(.05);cold.sim.stepWorld(.05);
 assert.deepEqual(cold.shown,[]);assert.equal(cold.api.challenge.current().history[1].year,2);
 cold.probe.winterEnd(5);cold.sim.stepWorld(.05);cold.sim.stepWorld(.05);
 assert.deepEqual(cold.shown,[]);assert.ok(cold.api.challenge.current().result);
 assert.equal(cold.api.challenge.current().recap,true);
 cold.probe.detach();cold.probe.winterEnd();cold.sim.stepWorld(.05);cold.sim.stepWorld(.05);
 assert.deepEqual(cold.shown,[6]);
 console.log('OK 年度回顾只在自由经营弹出；挑战年账、读档和最终结算保留');
}
