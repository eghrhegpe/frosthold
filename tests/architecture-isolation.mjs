// 架构隔离验证：教程条件/文案/优先级、挑战定义、经营策略三者不应改变核心模拟结果。
//   node tests/architecture-isolation.mjs
//   node tests/architecture-isolation.mjs --full   # 额外跑三地图五年挑战，验证改水磨教学目标不改 golden
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bootGame} from '../experiments/game-api.mjs';
import {createHistoricalSchedulePolicy} from '../experiments/policy.mjs';
import {runCampaign} from '../experiments/first-30.mjs';

const full=process.argv.includes('--full');
const n=x=>+x.toFixed(6);
function advance(api,seconds){for(let left=seconds;left>1e-9;left-=10)api.advance(Math.min(10,left));}
function sanitizeSave(raw){const o=JSON.parse(raw);delete o.savedAt;delete o.challenge;delete o.tutorial;if(o.world)delete o.world.id;return JSON.stringify(o);}
function fixedWorld(opts={},mutate=null){
 const {sim,api}=bootGame(11,opts);
 if(mutate)mutate(api);
 const actions=[];
 function build(type){
  const spots=api.sites(type,1);
  if(!spots.length){actions.push([type,false,'no-site']);return;}
  const [x,z,rot]=spots[0];
  const r=api.execute({type:'build',building:type,x,z,rot});
  actions.push([type,!!r.ok,r.ok?'queued':r.error]);
 }
 build('gather');advance(api,30);
 build('house');advance(api,40);
 build('plot');advance(api,60);
 const rocks=api.clearingSites('quarry',2);
 if(rocks.length){const r=api.execute({type:'clearCells',tool:'quarry',cells:rocks.map(({x,z})=>({x,z}))});actions.push(['clearCells',!!r.ok,r.ok?r.result.queued:r.error]);}
 advance(api,60);
 sim.save();
 return {state:JSON.stringify(api.observe()),raw:sanitizeSave(sim.savedRaw),actions,pending:api.tutorial.pending().map(p=>p.id)};
}
function sameRun(label,a,b){
 assert.deepEqual(a.actions,b.actions,label+': fixed player commands must behave identically');
 assert.equal(a.state,b.state,label+': observe state must be identical');
 assert.equal(a.raw,b.raw,label+': saved simulation state must be identical');
 console.log('OK',label,'actions='+a.actions.length+', pendingA='+a.pending.length+', pendingB='+b.pending.length);
}

// 1) 教程启停、文案、优先级、增删 water 教学目标都不改核心模拟。
{
 const base=fixedWorld();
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
 const free=fixedWorld();
 const chal=fixedWorld({first30:true});
 sameRun('附加五年挑战 vs 自由经营',free,chal);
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
 const {sim,api}=bootGame(11,{first30:true});
 if(mutate)mutate(api);
 const policy=createHistoricalSchedulePolicy('base');
 for(let tick=0;tick<ticks;tick++){
  if(!(tick%20))policy.step(api);
  sim.stepWorld(.05);
 }
 sim.save();
 return {state:JSON.stringify(api.observe()),raw:sanitizeSave(sim.savedRaw),ordered:policy.ordered()};
}
{
 const a=runPolicy();
 const b=runPolicy(api=>{api.tutorial.setEnabled(false);api.tutorial.setGoalCopy('water','已改教程文案');api.tutorial.setGoalPriority('quarry',999);});
 const c=runPolicy(api=>api.tutorial.setGoalEnabled('water',false));
 assert.deepEqual(a.ordered,b.ordered);
 assert.equal(a.state,b.state);assert.equal(a.raw,b.raw);
 assert.equal(a.state,c.state);assert.equal(a.raw,c.raw);
 const src=fs.readFileSync(new URL('../experiments/policy.mjs',import.meta.url),'utf8');
 assert.ok(!/lessonPending|lessonOrder|lessonPlanDone|tutorial/i.test(src),'policy.mjs 不应引用教程实现');
 console.log('OK 独立策略在教程关闭/改文案/移除水磨目标后结果完全一致');
}

// 4) 完整三地图五年挑战：改教程 water 步骤后仍与 challenge_golden.json 逐字段一致。
if(full){
 const golden=JSON.parse(fs.readFileSync(new URL('./challenge_golden.json',import.meta.url),'utf8'));
 for(const seed of [11,3,19]){
  const bootWithTutorialChanges=(s,first30)=>{
   const g=bootGame(s,{first30:true,search:'?first30'});
   g.sim.routeSeed=s;
   assert(g.api.tutorial.setGoalEnabled('water',false));
   g.api.tutorial.setGoalCopy('gather','教程文案修改回归');
   g.api.tutorial.setGoalPriority('quarry',1000);
   return g.sim;
  };
  const row=runCampaign(bootWithTutorialChanges,seed,'base',false,null,null,true);
  const g=golden.seeds[String(seed)];
  assert.ok(g,'golden missing seed '+seed);
  assert.deepEqual(row,g,'seed '+seed+' 与五挑战 golden 不一致');
  console.log('OK 五年挑战 seed',seed,'修改 water 教学步骤后与 golden 完全一致');
 }
}
