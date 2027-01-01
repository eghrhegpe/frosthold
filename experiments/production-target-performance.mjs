// Bounded native reproduction of the idle-worker dispatch hotspot.
// This is a controlled population-pressure mechanism fixture, not a growth test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
const base='4ea35d93ce33889364b06ce05d5495d126da2754';
const fixture=fs.readFileSync(new URL('harness/snapshots/P30-industry.seed37.snapshot.json',import.meta.url),'utf8');
const root=JSON.parse(fixture),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const files=['12c-building-buffers.js','19-bakery.js','45-villager-ai.js','47-production-targets.js','49-economy.js'];
// Historical baseline substitutes those exact defining modules before boot,
// leaving every other module, harness, fixture, and dt unchanged.
const old=files.map(f=>{
 const name='src/'+f;
 let current=fs.readFileSync(new URL('../'+name,import.meta.url),'utf8').replace(/\r\n/g,'\n');
 let before=execFileSync('git',['show',base+':'+name],{encoding:'utf8'}).replace(/\r\n/g,'\n');
 if(!current.endsWith('\n'))current+='\n';if(!before.endsWith('\n'))before+='\n';
 return [current,before];
});
function baseline(source){
 for(const [current,before] of old){
  assert.equal(source.split(current).length,2,'exact current source anchor');
  source=source.replace(current,before);
 }
 return source;
}
const instrument=`
const counters={};
for(const [name,original,set] of [
 ['productionTargets',productionTargets,x=>productionTargets=x],
 ['p2ToolPosts',p2ToolPosts,x=>p2ToolPosts=x],
 ['oreSupplyState',oreSupplyState,x=>oreSupplyState=x],
 ['heatingFuelSupply',heatingFuelSupply,x=>heatingFuelSupply=x],
 ['bakeryTarget',bakeryTarget,x=>bakeryTarget=x],
 ['chooseIdleTask',chooseIdleTask,x=>chooseIdleTask=x]
]){
 counters[name]=0;set(function(...args){counters[name]++;return original.apply(this,args)});
}
globalThis.__experimentProbe={counters};`;
function run(n,reference,profile=false){
 const {sim,snapshot}=bootGame(37,{historicalFrontierFixture:true,tutorial:false,...(reference?{sourcePatch:baseline}:{}),...(profile?{experimentPatch:instrument}:{})});
 assert.ok(snapshot.restore(root).ok);assert.ok(snapshot.compare(root,snapshot.capture()).equal);
 assert.equal(sim.villagers.length,12);
 while(sim.villagers.length<n){const v=sim.spawnVillager();v.readyAt=0;}
 const before=snapshot.capture();
 const counts=sim.experimentProbe?.counters;
 if(counts)for(const k of Object.keys(counts))counts[k]=0;
 const startTime=sim.gameTime;
 let cpuUs=0,ms=0;const states=[before];
 for(let i=0;i<5;i++){
  const t=performance.now(),c=process.cpuUsage();
  for(let j=0;j<20;j++)sim.stepWorld(.05);
  ms+=performance.now()-t;const u=process.cpuUsage(c);cpuUs+=u.user+u.system;
  states.push(snapshot.capture());
 }
 assert.equal(sim.villagers.length,n);assert.ok(Math.abs(sim.gameTime-startTime-5)<1e-6);
 return {sim,snapshot,states,ms,cpuMs:cpuUs/1000,counts:counts?{...counts}:null,end:{population:n,time:sim.gameTime,food:sim.resources.food,wood:sim.resources.wood,ore:sim.resources.ore,tools:sim.resources.tools}};
}
function pair(a,b){
 assert.equal(a.states.length,b.states.length);
 for(let i=0;i<a.states.length;i++){const c=b.snapshot.compare(a.states[i],b.states[i]);assert.ok(c.equal,JSON.stringify(c));}
 assert.deepEqual(a.end,b.end);
 return {oldMs:a.ms,newMs:b.ms,oldCpu:a.cpuMs,newCpu:b.cpuMs,checkpoints:a.states.length,end:a.end,...(a.counts?{oldCounts:a.counts,newCounts:b.counts}:{})};
}
const points=process.argv.includes('--large-only')?[100]:process.argv.includes('--short')?[12,30]:[12,30,100],results={};
for(const n of points){
 const pairs=[];
 for(let i=0;i<2;i++){
  let a,b;if(i===0){a=run(n,true);b=run(n,false)}else{b=run(n,false);a=run(n,true)}
  const r=pair(a,b);pairs.push(r);console.log(n,i,JSON.stringify(r));
 }
 const r=pair(run(n,true,true),run(n,false,true));console.log('PROFILE',n,JSON.stringify(r));
 results[n]={pairs,profile:r};
}
console.log(JSON.stringify({source:base,sourceSha:Object.fromEntries(files.map(f=>[f,sha(fs.readFileSync(new URL('../src/'+f,import.meta.url)))])),fixtureSha256:sha(fixture),dt:.05,ticks:100,results},null,2));
