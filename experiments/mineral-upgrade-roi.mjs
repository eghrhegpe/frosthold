// Mechanism A/B, not a legal zero-stock settlement. Run: node experiments/mineral-upgrade-roi.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {fixtureSite,prepositionWorkshopWorker,watchWorkshopBatch} from '../tests/workshop-batch-fixture.mjs';

const seed=37,dt=.05;
const specs=[
 {type:'mine',action:'upgradeMine',variant:'bracedShaft',good:'ore',price:4},
 {type:'stonePit',action:'upgradeStonePit',variant:'derrickYard',good:'stone',price:3}
];
function fixture(s){
 const {sim,api}=bootGame(seed,{tutorial:false});
 sim.seedBuild(s.type,...fixtureSite({sim,api},s.type));
 const b=sim.buildings.at(-1);
 sim.resources.stone=20; // Declared input for the controlled construction comparison.
 sim.resources.happiness=100;
 b.staffLimit=0; // No background extraction before the paid work finishes.
 assert.ok(sim.save());
 return {raw:sim.savedRaw,id:b.id};
}
function paired(s,root,upgrade,tools,caseName){
 const game=bootGame(seed,{nativeRaw:root.raw,tutorial:false}),{sim,api}=game;
 const b=sim.buildings.find(q=>q.id===root.id);
 let construction=null;
 const positions=sim.villagers.map(({x,z})=>({x,z,tx:x,tz:z}));
 if(upgrade){
  const result=api.execute({type:s.action,buildingId:b.id});
  assert.equal(result.result?.stone,s.price,JSON.stringify(result));
  let ticks=0,activeTicks=0;
  while(b.variant!==s.variant&&ticks<2000){
   if(sim.villagers.some(v=>v.job===b&&v.state==='building'))activeTicks++;
   sim.stepWorld(dt);ticks++;
  }
  assert.equal(b.variant,s.variant);
  construction={stone:s.price,elapsedSeconds:ticks*dt,observedBuilderSeconds:activeTicks*dt};
 }
 sim.villagers.forEach((v,i)=>Object.assign(v,positions[i]));
 b.staffLimit=1;
 const v=prepositionWorkshopWorker(game,b);
 sim.resources.happiness=100;
 sim.resources.tools=tools;sim.resources.toolWear=0;
 sim.resources[s.good]=caseName==="saturated"?100:0;
 const stop=api.execute({type:'setStopAt',buildingId:b.id,value:caseName==='saturated'?0:100});
 if(s.type==='mine')assert.ok(stop.ok);
 else assert.equal(stop.code,'blocked','quarry unexpectedly gained stock-stop policy');
 let pitIds=null;
 if(s.type==='stonePit'){
  const width=api.observe().world?.width??22;
  pitIds=sim.footprintCells(b.type,b.x,b.z,b.rot).map(t=>t.z*width+t.x);
  if(caseName==='lastStone')sim.resources.pitLeft=Object.fromEntries(pitIds.map((id,i)=>[id,i===0?1:0]));
 }
 const remaining=()=>pitIds?.reduce((n,id)=>n+(sim.resources.pitLeft?.[id]??15),0)??null;
 const initial=remaining(), batch=watchWorkshopBatch(game,b,v,s.good);
 if(caseName==='saturated'){
  const reason=batch.status().reason;
  for(let i=0;i<500;i++)batch.tick();
  if(s.type==="stonePit"){
   assert.equal(reason,null);assert.ok(batch.lots().length>0);
   return {construction,caseName,tools,upgrade,reason,produced:batch.lots().reduce((n,l)=>n+l.produced,0),wear:sim.resources.toolWear,initialRemaining:initial,remaining:remaining()};
  }
  assert.equal(reason,'stockReached');assert.deepEqual(batch.lots(),[]);
  assert.equal(sim.resources.toolWear,0);assert.equal(remaining(),initial);
  return {construction,caseName,tools,upgrade,reason,produced:0,wear:0};
 }
 const workTicks=batch.runToDrop(500), [lot]=batch.lots(), wear=sim.resources.toolWear;
 assert.equal(lot.produced,1);assert.equal(lot.received,0);
 if(pitIds)assert.equal(remaining(),initial-1);
 const actual=sim.groundLots.find(l=>l.id===lot.id);
 if(!actual.worker)assert.ok(sim.offerPickup(sim.villagers[1],[actual],new Set(),false,false));
 const haulTicks=batch.runToReceipt(lot.id,1,1200);
 if(caseName==='lastStone'){
  assert.equal(remaining(),0);
  assert.equal(api.explain({buildingId:b.id}).building.production.reason?.code,'stoneExhausted');
 }
 return {construction,caseName,tools,upgrade,workTicks,workSeconds:workTicks*dt,haulTicks,haulSeconds:haulTicks*dt,produced:lot.produced,received:lot.received,wear,initialRemaining:initial,remaining:remaining()};
}
const results=specs.map(s=>{
 const root=fixture(s);
 const cases=[['active',20],['active',0],['saturated',20],...(s.type==='stonePit'?[['lastStone',20]]:[])];
 const pairs=cases.map(([name,tools])=>{
  const a=paired(s,root,false,tools,name), b=paired(s,root,true,tools,name);
  if(name!=='saturated'){
   assert.ok(Math.abs(b.workTicks-a.workTicks*.8)<=1);
   // Native receipt includes carrier routing; do not assume equal transport.
   assert.equal(a.remaining,b.remaining);
  }
  return {base:a,upgrade:b};
 });
 return {...s,pairs};
});
console.log(JSON.stringify({sha:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),seed,dt,fixture:'shared native save, seeded building and declared stock; native ticks and receipt',results},null,2));
