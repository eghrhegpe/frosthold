// One falsifiable, deliberately linear rule player. NOT a tutorial, unlock or balance rule.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {bootGame} from './game-api.mjs';

// The hall starts as a starter blueprint. Targets are cumulative COMPLETED buildings.
// Two trial plots give 16 nominal food/year: one extra annual ration plus a margin,
// only if sown, harvested and delivered. Land and paper yield do not pass a stage.
// No mine, mill or tools are prerequisites for an immigrant. Deadlines are hypotheses.
export const STAGES=[
 {id:'first-meal',by:90,pop:5,build:[['gather',1],['hall',1]]},
 {id:'first-new-resident',by:360,pop:6,build:[['plot',2],['house',1]]}
];
const rnd=n=>Math.round(n*1000)/1000;
const count=(o,type)=>o.buildings.filter(b=>b.type===type && b.complete && b.active!==false).length;
const outstanding=(stage,o)=>stage.build.find(([type,n])=>count(o,type)<n);
export function passed(stage,o,entry){
 return !outstanding(stage,o) && o.population.count>=stage.pop && o.population.health>=50 &&
   (stage.id==='first-meal' ? o.resources.food>0 : o.resources.food>=entry.resources.food);
}
// Only public player information. One actual construction order at a time, one tree-clearing
// job at a time. No future trial, resource grant, god mode or custom economic simulation.
function step(api,o,stage,act){
 const goal=outstanding(stage,o);
 if(!goal)return;
 const [type]=goal;
 if(type==='hall'||o.buildings.some(b=>b.type!=='hall'&&!b.complete))return;
 const quote=api.explain({building:type}).building;
 if(!quote||quote.disabled||!quote.hasLegalSite)return;
 if(quote.funded){
   const [x,z,rot]=quote.sites[0];
   return act({type:'build',building:type,x,z,rot});
 }
 if((quote.cost.wood||0)>o.wood.available && o.clearing.length===0){
   const sites=api.clearingSites('fell',12,{forageImpact:true});
   const c=sites.find(c=>c.forageImpact.seasonCapacityLoss===0)||sites[0];
   if(c)return act({type:'clearCells',tool:'fell',cells:[{x:c.x,z:c.z}]});
 }
}
function summary(o){
 return {t:o.time,pop:o.population.count,beds:o.population.cap,health:o.population.health,food:o.resources.food,
   heat:o.firewood.housingStock,wood:o.wood.available,standingSown:o.fields.flatMap(f=>f.cells).reduce((n,c)=>n+c.sown,0),
   deliveredRawThisYear:o.challenge.annual?.raw,
   complete:Object.fromEntries([...new Set(o.buildings.map(b=>b.type))].map(t=>[t,count(o,t)]))};
}
export function run(seed=11,through=2){
 assert.ok(Number.isInteger(through)&&through>=1&&through<=STAGES.length);
 const {api,sim}=bootGame(seed,{challenge:true,tutorial:false});
 let o=api.observe();
 assert.ok(o.frontierVersion===1&&api.challenge.active&&Object.values(o.resources).every(n=>n===0));
 assert.ok(o.population.count===5&&o.buildings.length===1&&o.buildings[0].type==='hall'&&!o.buildings[0].complete);
 const world=JSON.parse(api.snapshot().raw).world;
 const actions=[],stages=[],seasonEnds=[],initial=summary(o);
 const firstBuilt={},firstOrder={},firstSown={};
 const act=a=>{const res=api.execute(a);if(a.type==='build'&&res.ok)firstOrder[a.building]??=o.time;actions.push({t:o.time,a,ok:res.ok,...(!res.ok?{why:res.error}:{})});assert.ok(res.ok,res.error);};
 for(const stage of STAGES.slice(0,through)){
   const entry=o,receipts0=sim.deliveries.food||0; // bookkeeper only; never an input to step or passed
   let longStop=null,firstGroupComplete=null,gateAtCompletion=null;
   const gates={},gatesAfterBuild={};let firstHousingOnly=null;
   for(;;){
     const gap=outstanding(stage,o);
     if(!gap&&firstGroupComplete===null){
       firstGroupComplete=o.time;gateAtCompletion=api.explain({topic:'growth'}).growth;
     }
     if(passed(stage,o,entry)||o.time>=stage.by)break;
     step(api,o,stage,act);
     const dt=Math.min(5,stage.by-o.time);
     const gate=api.explain({topic:'growth'}).growth;
     gates[gate.firstGate]=(gates[gate.firstGate]||0)+dt; // interval-start samples, NOT tick-exact
     if(firstGroupComplete!==null)gatesAfterBuild[gate.firstGate]=(gatesAfterBuild[gate.firstGate]||0)+dt;
     if(firstHousingOnly===null&&!gate.housing.passes&&[gate.timerStock,gate.settlement,gate.health,gate.forecast].every(x=>x.passes))firstHousingOnly=o.time;
     const r=api.advance(dt);assert.ok(r.ok);assert.equal(r.result.advanced,dt);o=api.observe();
     for(const b of o.buildings)if(b.complete)firstBuilt[b.type]??=o.time;
     if(o.fields.some(f=>f.cells.some(c=>c.sown>0)))firstSown[o.year]??=o.time;
     if(o.time%90===0)seasonEnds.push(summary(o));
   }
   const ok=passed(stage,o,entry);
   if(!ok)longStop=outstanding(stage,o)?'construction-incomplete':o.population.count<stage.pop?'population-not-reached':o.population.health<50?'unhealthy':stage.id==='first-meal'?'no-edible-stock':'food-stock-down';
   stages.push({id:stage.id,from:entry.time,to:o.time,deadline:stage.by,status:ok?'passed':'blocked',reason:longStop,
     targetPopulation:stage.pop,required:stage.build,missing:stage.build.filter(([t,n])=>count(o,t)<n),
     firstGroupComplete,gateAtCompletion,entry:summary(entry),end:summary(o),
     foodDelivered:rnd((sim.deliveries.food||0)-receipts0),edibleStockNet:rnd(o.resources.food-entry.resources.food),
     gateSampleSeconds:gates,gateSampleSecondsAfterGroupComplete:gatesAfterBuild,firstHousingOnlySample:firstHousingOnly,growth:api.explain({topic:'growth'}).growth});
   if(!ok)break; // later groups must never hide an earlier failure
 }
 const fingerprint=url=>createHash('sha256').update(readFileSync(url)).digest('hex');
 return {kind:'staged-growth-candidate',schema:1,policySha256:fingerprint(new URL(import.meta.url)),engineSha256:fingerprint(new URL('../frosthold-threejs.html',import.meta.url)),source:execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim(),
   world:{seed:world.seed,width:world.width,height:world.height},initial,through,stages,seasonEnds,firstOrder,firstBuilt,firstSownSample:firstSown,actions,
   completedYears:o.challenge.history,stop:stages.at(-1).status==='blocked'?'first-missed-stage':'requested-stage-complete',challenge:api.challenge.current().result};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const arg=(key,fallback)=>process.argv.slice(2).find(a=>a.startsWith('--'+key+'='))?.split('=').slice(1).join('=')??fallback;
 const seed=Number(arg('seed',11));assert.ok(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff);
 const result=run(seed,Number(arg('through',2))),out=arg('out',null);
 if(out)writeFileSync(out,JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({world:result.world,stop:result.stop,stages:result.stages.map(s=>({stage:s.id,status:s.status,reason:s.reason,t:s.to,
    allBuilt:s.firstGroupComplete,from:s.entry.pop,pop:s.end.pop,beds:s.end.beds,deliveries:s.foodDelivered,netStock:s.edibleStockNet,
    health:s.end.health,done:s.end.complete,gate:s.growth.firstGate}))},null,2));
}
