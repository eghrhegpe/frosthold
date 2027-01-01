import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

// Only seed the original cottage and stone; use actual dispatch and native saves.
const {sim,api}=bootGame(37);
const [x,z]=api.sites('house',sim.grid.length).filter(([x,z])=>
  sim.footprintCells('house',x,z,0).every(t=>t.type==='grass'))
  .sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))[0];
sim.seedBuild('house',x,z);
const b=sim.buildings.at(-1), action={type:'upgradeHouse',buildingId:b.id};
sim.resources.stone=19;
assert.equal(api.execute(action).code,'shortage');
assert.equal(b.upgradeProgress,undefined);
assert.equal(sim.resources.stone,19);
sim.resources.stone=40;
const wood=sim.resources.wood;
assert.ok(api.execute(action).ok);
assert.equal(api.execute(action).code,'blocked');
assert.equal(sim.resources.stone,20);
assert.equal(sim.resources.wood,wood);
for(let i=0;i<1000&&b.upgradeProgress<.25;i++)sim.stepWorld(.05);
assert.ok(b.upgradeProgress>=.25&&b.upgradeProgress<1);
assert.equal(b.progress,1);
assert.equal(b.variant,undefined);
sim.save();
const next=bootGame(37,{nativeRaw:sim.savedRaw});
const house=next.sim.buildings.find(q=>q.id===b.id);
assert.equal(house.upgradeProgress,b.upgradeProgress);
assert.ok(house.site);
const mesh=house.mesh;
for(let i=0;i<1500&&!house.variant;i++)next.sim.stepWorld(.05);
assert.equal(house.variant,'stone');
assert.notEqual(house.mesh,mesh);
assert.equal(house.site,null);
assert.equal(house.workers.length,0);
assert.equal(next.api.execute(action).code,'blocked');
assert.ok(next.sim.footprintCells('house',x,z,0).every(t=>t.build===house));
console.log('house upgrade passed');
