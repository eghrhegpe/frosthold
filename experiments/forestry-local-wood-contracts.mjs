// Controlled mechanism fixture, separate from the legal 32-person campaign.
// Completed buildings/isolated actors are test setup only: no granted wood,
// no direct lumberWork, no instant finishLot. Native routes, clocks and
// stepVillagers transport every produced unit.
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {localWoodRuntimePatch} from './forestry-local-wood-prototype.mjs';
const {sim,api}=bootGame(37,{tutorial:false,experimentPatch:localWoodRuntimePatch({hutId:2,capacity:6})+'\nglobalThis.__experimentProbe={localWoodFacts,assignProduction,reserveLot,pickupRoute,offerBuildingInputLot,buildingCanTakeGlobalInput,buildingApproach};'});
const p=sim.experimentProbe;
assert.ok(sim.canPlace('lumber',2,3,0));sim.seedBuild('lumber',2,3);
const hut=sim.buildings.at(-1);assert.equal(hut.id,2);
assert.ok(sim.canPlace('woodcutter',3,1,0));sim.seedBuild('woodcutter',3,1);
const cutter=sim.buildings.at(-1);
for(const b of sim.buildings){b.active=b===hut||b===cutter;b.workers=[];}
hut.forestCut=true;hut.forestPlant=false;hut.stopAt=null;cutter.stopAt=16;
const [worker,carrier]=sim.villagers;
function freeze(v){assert.equal(v.state,'idle');Object.assign(v,{wait:1e9,retryAt:1e9,wandering:false,readyAt:0});}
for(const v of sim.villagers){sim.releaseVillager(v);freeze(v);}
assert.equal(sim.resources.wood,0);assert.equal(p.localWoodFacts().stock,0);assert.equal(sim.resources.tools,0);
const trace=[],dt=.05;
function tick(){sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt);}
function waitUntil(fn,max=200){let n=0;while(!fn()&&n<max/dt){tick();n++;}assert.ok(fn(),'native task did not complete within '+max+'s');}
function physical(){return sim.resources.wood+p.localWoodFacts().stock+sim.groundLots.filter(l=>l.kind==='wood').reduce((n,l)=>n+l.amount,0)+sim.buildings.reduce((n,b)=>n+(b.inputs?.wood||0),0);}
for(let i=1;i<=7;i++){
 // Wait for actual native token/route; don't create or replenish tokens manually.
 let attempts=0;
 while(!p.assignProduction(worker,[hut])){freeze(worker);for(let j=0;j<20;j++)tick();assert.ok(++attempts<150,'no reachable tree');}
 const tree=worker.treeId;waitUntil(()=>sim.groundLots.some(l=>l.kind==='wood'&&l.source==='lumber'));
 const l=sim.groundLots.find(l=>l.kind==='wood'&&l.source==='lumber');assert.equal(l.amount,1);assert.ok(sim.stumps.has(tree));
 const landed=sim.gameTime;assert.equal(physical(),i);
 if(worker.state==='idle')freeze(worker);
 let mover=l.worker??carrier;
 if(!l.worker){const route=p.pickupRoute(mover,l);assert.ok(route);assert.ok(p.reserveLot(mover,l,route.path));}
 if(i<=6)assert.equal(p.localWoodFacts().reserved,1);else assert.equal(p.localWoodFacts().reserved,0);
 if(i===1){sim.releaseVillager(mover);assert.ok(sim.groundLots.includes(l));assert.equal(p.localWoodFacts().reserved,0);assert.equal(physical(),1);freeze(mover);const route=p.pickupRoute(mover,l);assert.ok(route);assert.ok(p.reserveLot(mover,l,route.path));assert.equal(p.localWoodFacts().reserved,1);}
 waitUntil(()=>!sim.groundLots.includes(l));freeze(mover);if(worker!==mover&&worker.state==='idle')freeze(worker);
 assert.equal(p.localWoodFacts().stock,Math.min(i,6));assert.equal(sim.resources.wood,Math.max(0,i-6));assert.equal(physical(),i);
 trace.push({tree,lot:l.id,dropAt:landed,arrival:sim.gameTime,...p.localWoodFacts(),central:sim.resources.wood,physical:physical()});
}
const transfer=p.offerBuildingInputLot(carrier,cutter,'wood');assert.ok(transfer&&transfer.localWoodExport);
assert.equal(transfer.amount,1);assert.equal(p.localWoodFacts().stock,5);assert.equal(cutter.inputs?.wood??0,0);assert.equal(physical(),7);
waitUntil(()=>!sim.groundLots.includes(transfer));assert.equal(cutter.inputs.wood,1);assert.equal(sim.resources.wood,1);assert.equal(p.localWoodFacts().stock,5);assert.equal(physical(),7);
trace.push({inputLot:transfer.id,arrival:sim.gameTime,central:sim.resources.wood,local:p.localWoodFacts().stock,cutterWood:cutter.inputs.wood,physical:physical()});
// New experiment guard: stopping an idle completed store removes geometric
// eligibility for new orders but must never hide the physical 5 units.
assert.ok(api.execute({type:'setActive',buildingId:hut.id,active:false}).ok);
assert.equal(p.localWoodFacts().geometricallyEligible,false);
assert.equal(p.localWoodFacts().stock,5);
assert.equal(physical(),7);
assert.ok(api.execute({type:'setActive',buildingId:hut.id,active:true}).ok);
assert.equal(p.localWoodFacts().geometricallyEligible,true);
assert.equal(p.localWoodFacts().stock,5);
assert.equal(physical(),7);
console.log(JSON.stringify({fixture:'controlled mechanism only; native movement and work',trace,passed:['six local arrivals','cancel keeps same lot/returns reserved capacity','seventh full-store fallback to central','physical local-to-woodcutter input','pause/resume preserves physical stock while gating new local eligibility']},null,2));
