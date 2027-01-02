// 五年挑战回归：驱动层只推进世界；经营决策由独立 Policy 通过 GameAPI 完成。
import assert from 'node:assert/strict';
import {createHistoricalSchedulePolicy} from './policy.mjs';

const dt=.05, seeds=[11,23,37,53,71];
const n=x=>+x.toFixed(2);
const sum=(items,fn)=>items.reduce((a,b)=>a+fn(b),0);

export function runCampaign(boot,seed,variant='base',verbose=false,report=null,quota=null,quiet=false){
 let s=boot(seed,true);
 assert.equal(s.resources.stone,0,'new challenge must not receive stone');
 assert.equal(s.resources.tools,0,'new challenge must not receive tools');
 assert.equal(s.deliveries.stone,0);assert.equal(s.deliveries.tools,0);
 if(seed)s.routeSeed=seed;
 let api=s.api;
 assert(api&&typeof api.observe==='function','boot must expose GameAPI');
 if(variant==='poor'){
  const fn=s.p2.yieldMult;
  s.p2.yieldMult=(v,b)=>fn(v,b)*(b?.type==='plot'?.9:1);
 }
 const policy=createHistoricalSchedulePolicy(variant);
 const finished=new Set(),fkey=b=>b.type+b.x+','+b.z;
 const logged=new Set();
 const samples=[];
 function sample(){
  const f=s.lessonFlow();
  samples.push([n(s.resources.food),n(f.store),s.villagers.length,n(f.field+f.supply+f.inside+f.flourGround+f.finished),s.deliveries.tools]);
 }
 if(report)sample();
 let toolTime=null;
 for(let tick=0;tick<36000;tick++){
  const t=tick/20;
  if(!(tick%20)){
   const flow=s.lessonFlow();
   assert(Number.isFinite(flow.edible)&&Number.isFinite(flow.store),'non-finite lesson flow at '+t);
   assert(s.resources.food>=0&&s.resources.flour>=0&&s.totalGrain()>=0,'negative grain/flour at '+t);
   const before=policy.ordered().length;
   policy.step(api);
   if(verbose&&policy.ordered().length>before){
    for(const id of policy.ordered().slice(before))if(!logged.has(id)){logged.add(id);console.log(t,id,'queued','wood',n(s.resources.wood),'food',n(s.resources.food));}
   }
   for(const b of s.buildings)if(b.progress>=1&&b.type!=='plot'&&!finished.has(fkey(b))){finished.add(fkey(b));if(verbose)console.log(t,'finished',b.type,b.x,b.z);}
   if(s.deliveries.tools>=1&&toolTime===null)toolTime=t;
   if(variant==='reload'&&t===713){
    s.save();const raw=s.savedRaw;s=boot(seed,true);s.savedRaw=raw;s.load();api=s.api;
   }
  }
  s.stepWorld(dt);
  if(report&&!((tick+1)%100))sample();
  if(verbose&&!((tick+1)%1800))console.log('season',n(s.gameTime),s.villagers.length,'food',n(s.resources.food),'grain',n(s.totalGrain()),'wood',n(s.resources.wood),'fuel',n(s.resources.firewood),'ore',n(s.resources.ore),'tools',n(s.resources.tools),'plots',s.buildings.filter(b=>b.type==='plot').length);
 }
 const years=s.lesson.years;
 assert.equal(years.length,5,'five winters must be recorded');
 assert(s.paused&&s.lesson.result,'winter 5 must stop and record a score');
 for(const y of years)assert(y.raw>=0&&y.grain>=0&&y.dry>=0,'bad yearly ledger '+y.year);
 const row={seed,variant,pop:s.villagers.length,tools:s.deliveries.tools,toolTime,best:s.lesson.bestWater,
  dry:n(sum(years,y=>y.dry)),cold:n(sum(years,y=>y.cold)),lost:sum(years,y=>y.lost),
  food:n(s.resources.food),low:n(Math.min(...years.map(y=>y.minFood))),grain:n(s.totalGrain()),wood:n(s.resources.wood),
  missed:policy.missed(),...s.lessonGoals()};
 if(report)report[variant]={row,samples};
 if(!quiet)console.log(JSON.stringify(row));
 if(verbose)console.table(years.map(y=>Object.fromEntries(Object.entries(y).map(([k,v])=>[k,typeof v==='number'?n(v):v]))));
 return row;
}
export function run(boot,args){
 if(args.includes('--lesson30'))return contracts(boot);
 if(args.includes('--first30')){
  console.error('HISTORICAL SCHEDULE (not current zero-stock growth): npm run experiment:growth for staged economic diagnosis.');
  const seedListArg=args.find(a=>a.startsWith('--seeds='))?.slice(8);
  const runSeeds=args.includes('--all')?seeds:seedListArg?seedListArg.split(',').map(Number):[Number(args.find(a=>a.startsWith('--seed='))?.slice(7)||11)];
  for(const seed of runSeeds){
   const variant=args.find(a=>a.startsWith('--variant='))?.slice(10)||'base';
   assert(['base','early','late','hand','poor','noland','slow','reload','agrarian'].includes(variant),'unknown variant '+variant);
   runCampaign(boot,seed,variant,args.includes('--verbose'),null,null);
  }
  return;
 }
 throw new Error('unknown train command');
}

// Fast contracts for the decoupled tutorial/challenge model.
function contracts(boot){
 // tests/core.mjs 的默认夹具已切到历史前沿旧布局（开局自带 7 木等材料）。
 // 本契约验证的是零库存新世界上的 lesson/challenge 解耦，必须显式走新世界的 search。
 const NEW={search:'?new=1&seed=11&first30=1'};
 const s=boot(11,true,null,NEW);
 assert(s.lesson&&s.challengeActive);
 const same=boot(11,false,null,{search:'?new=1&seed=11'});
 assert(!same.lesson&&!same.challengeActive);
 for(const sim of [s,same]){assert.equal(sim.resources.stone,0);assert.equal(sim.resources.tools,0);assert.equal(sim.resources.wood,0);assert.equal(sim.deliveries.stone,0);assert.equal(sim.deliveries.tools,0);}
 assert(s.saveSlot===same.saveSlot,'task must share the world save slot');
 assert(s.buildings.length===same.buildings.length,'default world must have same starter buildings');
 assert(s.grid.map(t=>t.type).join('')===same.grid.map(t=>t.type).join(''),'default world terrain must match');
 assert(s.world.id!==same.world.id,'separate worlds still get separate ids');
 // Attach/detach must not mutate core state.
 s.save();
 const raw=JSON.parse(s.savedRaw);
 assert(raw.challenge,'challenge task is stored on the world save');
 assert(!raw.lesson,'legacy lesson field is no longer written');
 same.savedRaw=JSON.stringify({...raw,challenge:undefined});
 same.load();
 assert(!same.lesson,'loading a world without challenge yields no task');
 same.save();
 const plain=JSON.parse(same.savedRaw);
 assert(!plain.challenge,'detached task is not persisted');
 // Legacy challenge save: lesson field is read as task, world/buildings preserved.
 const legacy=JSON.parse(JSON.stringify(raw));
 legacy.lesson=legacy.challenge;delete legacy.challenge;
 const old=boot(11,true,null,NEW);
 old.savedRaw=JSON.stringify(legacy);old.load();
 assert(old.lesson&&old.lesson.years.length===0&&old.buildings.some(b=>b.type==='hall'));
 // Tutorial catalog is condition-driven: no fixed timestamps, categories present, pending is state-derived.
 assert(s.lessonPlans.every(p=>!('at' in p)),'tutorial goals must not carry fixed schedule timestamps');
 assert(s.lessonPlans.every(p=>typeof p.done==='function'&&p.category),'tutorial goals need done predicate and category');
 const api=s.api;
 assert.equal(api.tutorial.enabled,true);
 const goals=api.tutorial.goals();
 assert(goals.length===s.lessonPlans.length&&goals.some(g=>g.category==='food'));
 const pending=s.lessonPending();
 assert(pending.length>0&&pending.every(p=>typeof p.title==='string'&&typeof p.priority==='number'));
 assert(api.tutorial.advice()&&typeof api.tutorial.advice().title==='string');
 // Changing tutorial copy/priority/enabled must not be necessary for challenge spec/evaluation.
 const spec=api.challenge.spec;
 assert.equal(spec.timeLimitSeconds,1800);assert.equal(spec.durationYears,5);
 assert.equal(api.challenge.evaluate({pop:14,stable:true}).won,true);
 assert.equal(api.challenge.evaluate({pop:20,stable:true}).challenge,true);
 assert.equal(api.challenge.evaluate({pop:13,stable:true}).won,false);
 assert.equal(api.tutorial.setGoalEnabled('water',false),true);
 assert.ok(!api.tutorial.pending().some(p=>p.id==='water'));
 api.tutorial.setEnabled(false);assert.equal(api.tutorial.enabled,false);
 assert.equal(s.lessonPending().length,0);
 assert.equal(s.lessonOrder('quarry'),false,'disabled tutorial must not place buildings');
 api.tutorial.reset();
 assert.equal(api.tutorial.enabled,true);
 // Pending tutorial construction goals must have a legal site when they ask for one.
 for(const p of s.lessonPending()){
  if(p.kind==='knowledge'||p.id==='quarry'||!p.type)continue;
  if(p.type==='plot')assert(s.lessonFieldCells(p).length>0||s.buildings.filter(b=>b.type==='plot').length>=(p.count||1));
  else assert(s.lessonSpot(p),'no legal spot for '+p.id);
 }
 // Quarry goal creates ordinary clearing jobs, not any inventory.
 const fresh=boot(11,true,null,NEW),quarry=fresh.lessonPlans.find(p=>p.id==='quarry');
 assert.ok(quarry&&!fresh.lessonPlanDone(quarry)&&fresh.lessonOrder(quarry.id));
 assert.equal(fresh.resources.stone,0);assert.equal(fresh.deliveries.stone,0);
 assert.ok(!fresh.lessonPlanDone(quarry));
 for(let i=0;i<7200&&!fresh.lessonPlanDone(quarry);i++)fresh.stepWorld(.05);
 assert.ok(fresh.lessonPlanDone(quarry)&&fresh.deliveries.stone>0&&fresh.resources.stone===fresh.deliveries.stone);
 assert.equal(fresh.resources.tools,0);
 console.log('lesson30 OK · condition-driven tutorial, independent challenge spec, shared world/save contracts');
}

// Mill route/labor experiment (kept for --mill30). It now runs on the same free baseline world.
function measureMill(boot,seed,route,harvest){
 const mills={hand:null,near:[6,4],far:[-7,-10]};
 const s=boot(seed,!0);
 s.routeSeed=seed;s.raidTimer=9999;
 function fixture(type,x,z){
  assert(s.canPlace(type,x,z,0),type+' blocked at '+[x,z]);
  s.seedBuild(type,x,z);
 }
 fixture('house',3,4);fixture('house',3,0);
 while(s.villagers.length<11)s.spawnVillager();
 if(mills[route])fixture('mill',...mills[route]);
 for(let z=1;z<=4;z++)for(let x=-6;x<=-2;x++)if(!s.buildings.some(b=>b.x===x&&b.z===z))fixture('plot',x,z);
 s.rebuildPlots();
 for(const b of s.buildings)if(b.type==='lumber'||(!harvest&&b.type==='plot'))b.active=false;
 if(!s.resources.autoFarm)s.toggleReserve();
 s.resources.rawGrain=harvest?84:60;s.resources.food=harvest?16.25:86;
 let first=null,at60=null;
 for(let tick=1;tick<=20*(harvest?360:750);tick++){
  s.stepWorld(dt);
  const arrived=s.deliveries.food;
  if(arrived&&!first)first=n(s.gameTime);
  if(!at60&&arrived>=60){at60=n(s.gameTime);if(!harvest)break;}
 }
 return {seed,route,harvest,first,at60,foodIn:n(s.deliveries.food)};
}
