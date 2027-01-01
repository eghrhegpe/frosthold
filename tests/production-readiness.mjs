// Controlled local work-cycle fixtures: distinguish productive labor from
// unavailable inputs, depleted quota and blocked product delivery.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {BALANCE} from './balance-contracts.mjs';
const near=(a,b)=>Math.abs(a-b)<1e-7;
function fixture(type){
 const {sim,api}=bootGame(37,{tutorial:false,experimentPatch:'globalThis.__experimentProbe={ready:toolWorkReady,full:buildingOutputFull,cycle:v=>p2.jobs[v.job.type].cycle(v),consume:b=>forageDebit(forageTicket(b,null,10000),10000)};'});
 sim.resources.happiness=100;sim.resources.tools=1;sim.resources.toolWear=0;sim.groundLots.length=0;
 sim.buildings.find(b=>b.type==='hall').progress=1;
 for(const b of sim.buildings){b.active=false;b.workers=[];}
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',retryAt:1e9,wait:1e9,readyAt:0,path:[],wandering:false});
 const site=api.sites(type,1)[0];assert.ok(site);sim.seedBuild(type,...site);const b=sim.buildings.at(-1),v=sim.villagers[0];Object.assign(b,{active:true,stopAt:100,staffLimit:1});
 const assign=()=>{b.workers=[v];Object.assign(v,{job:b,state:'working',wait:0,retryAt:1e9,path:[]})};assign();
 if(type==='woodcutter')b.inputs={...BALANCE.recipes.woodcutter.inputs};if(type==='blacksmith')b.inputs={...BALANCE.recipes.blacksmith.inputs};
 const q=sim.experimentProbe,tick=n=>{for(let i=0;i<n;i++){sim.stepVillagers(.05);sim.setTimeForWorkTest(sim.gameTime+.05)}};
 const output=()=>sim.groundLots.filter(l=>l.source===type),until=()=>{let n=0;while(!output().length&&n<500){tick(1);n++}assert.ok(output().length);return n};
 return {sim,b,v,q,tick,assign,output,until};
}
const expected={woodcutter:['firewood',BALANCE.recipes.woodcutter.outputs.firewood],blacksmith:['tool',BALANCE.recipes.blacksmith.outputs.tools],gather:['food',BALANCE.recipes.gather.outputs.food]};
const WC_IN=BALANCE.recipes.woodcutter.inputs.wood;
function checkOutput(a,type){const [kind,amount]=expected[type];assert.equal(a.output().length,1);assert.equal(a.output()[0].kind,kind);assert.equal(a.output()[0].amount,amount);}
let checks=0;
function pass(name){console.log('PASS PR'+(++checks)+' '+name);}
for(const type of Object.keys(expected))for(const paid of [false,true]){
 const a=fixture(type),prior=paid?60:0,duration=type==='woodcutter'?12:6;
 a.tick(prior);const wear=a.sim.resources.toolWear,wait=a.v.wait;
 if(type==='gather')a.q.consume(a.b);else a.b.inputs.wood=0;
 a.tick(100);assert.ok(near(a.sim.resources.toolWear,wear));assert.equal(a.output().length,0);
 if(paid)assert.ok(near(a.v.wait,wait));else assert.equal(a.v.job,null);
 if(type==='gather')a.sim.setSeasonForWorkTest(1);else a.b.inputs.wood=type==='woodcutter'?WC_IN:BALANCE.recipes.blacksmith.inputs.wood;
 if(!paid)a.assign();const n=a.until();assert.ok(n*.05>=duration-prior*.05-1e-7&&n*.05<=duration-prior*.05+.051);
 assert.ok(near(a.sim.resources.toolWear,(prior+n)*.05/9));checkOutput(a,type);pass(type+' '+(paid?'partial':'initial'));
}
for(const paid of [false,true]){
 const a=fixture('woodcutter'),prior=paid?60:0;a.tick(prior);const wear=a.sim.resources.toolWear,wait=a.v.wait;
 for(let i=0;i<2;i++)a.sim.groundLots.push({id:i+100,fx:a.b.x,fz:a.b.z,x:a.v.x,z:a.v.z,kind:'firewood',amount:BALANCE.recipes.woodcutter.outputs.firewood,source:'woodcutter'});
 assert.ok(a.q.full(a.b));a.tick(100);assert.ok(near(a.sim.resources.toolWear,wear));assert.equal(a.output().length,2);
 if(paid)assert.ok(near(a.v.wait,wait));else assert.equal(a.v.job,null);
 a.sim.groundLots.length=0;if(!paid)a.assign();const n=a.until();assert.ok(n*.05>=12-prior*.05-1e-7&&n*.05<=12-prior*.05+.051);
 assert.ok(near(a.sim.resources.toolWear,(prior+n)*.05/9));checkOutput(a,'woodcutter');pass('outputFull '+(paid?'partial':'initial'));
}
for(const mode of ['stopAt','pause']){
 const a=fixture('woodcutter');a.tick(60);const wear=a.sim.resources.toolWear;
 if(mode==='pause')a.b.active=false;else a.b.stopAt=0;
 a.tick(1);assert.equal(a.v.job,null);assert.ok(near(a.sim.resources.toolWear,wear));pass(mode+' interrupts previously paid work');
}
console.log('PRODUCTION-READINESS '+checks+'/10');
