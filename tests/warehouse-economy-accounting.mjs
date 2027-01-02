// Independent physical accounting across real warehouse arrival, supply, refund and cold read.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {snap, sameSnap} from '../experiments/economy-accounting.mjs';

const {sim, api, worldSeed} = bootGame(11, {tutorial:false});
const [wx, wz] = api.sites('warehouse', 120).find(([x,z]) =>
  sim.footprintCells('warehouse', x, z, 0).every(t => t && !t.build && !t.road && t.type !== 'water'));
sim.seedBuild('warehouse', wx, wz);
const wh = sim.buildings.at(-1);
const pos = sim.grid.find(t => !t.build && !['rock','water'].includes(t.type) &&
  Math.hypot(t.wx-wx,t.wz-wz) <= 4 &&
  ['wood','stone','ore'].every(kind => sim.stockpileApproach({x:t.wx,z:t.wz,lot:{kind,amount:1}})?.store === wh));
assert.ok(pos, 'fixture picks an actual warehouse deposit route');
for (const [i,kind,amount] of [[0,'wood',12],[1,'stone',3],[2,'ore',2]]) {
  // Transfer already accounted central goods to a physical lot; its actual delivery is dispatched and run normally.
  sim.resources[kind] = amount;
  const before = snap(sim);
  const v = sim.villagers[0]; sim.releaseVillager(v);
  v.x = pos.wx; v.z = pos.wz;
  const lot = {id:900000+i, kind, amount, x:pos.wx, z:pos.wz, since:sim.gameTime-2};
  sim.resources[kind] -= amount;
  sim.groundLots.push(lot);
  assert.equal(sim.reserveLot(v, lot, null), true);
  assert.equal(lot.store, wh);
  for(let step=0; step<60 && sim.groundLots.includes(lot); step++) api.advance(.5);
  assert.ok(!sim.groundLots.includes(lot));
  assert.equal(wh.storage[kind], amount);
  assert.ok(sameSnap(before, snap(sim)), `${kind} lost in transfer to warehouse`);
}

const watchSite = api.sites('watch',80).filter(([x,z]) => sim.footprintCells('watch', x,z,0)
  .every(t=>t && !t.build && !['forest','rock','water'].includes(t.type)))
  .sort((a,b)=>Math.hypot(a[0]-wx,a[1]-wz)-Math.hypot(b[0]-wx,b[1]-wz))[0];
const [x,z] = watchSite;
assert.equal(api.execute({type:'build',building:'watch',x,z,rot:0}).ok,true);
const site = sim.buildings.at(-1);
const beforeSupply = snap(sim);
let carrier;
for(let step=0;step<100 && !carrier;step++){
  api.advance(.25);
  carrier = sim.villagers.find(v=>v.state==='toSite' && v.job===site && v.woodSourceStore===wh && v.carryAmount>0);
}
assert.ok(carrier, 'construction picks up physical warehouse wood');
assert.equal(snap(sim).wood,beforeSupply.wood,'withdrawn wood must be counted only as in transit');
sim.releaseVillager(carrier);
assert.equal(snap(sim).wood,beforeSupply.wood,'cancellation refunds that batch');
for(let step=0;step<200 && site.progress<1;step++) api.advance(.5);
assert.equal(site.progress,1);
assert.equal(snap(sim).wood,beforeSupply.wood-9,'completed watch consumes exactly 9 wood');
assert.ok(sim.save());
const cold = bootGame(worldSeed, {nativeRaw:sim.savedRaw,tutorial:false});
const stored = snap(sim);
const storedKinds = ['wood','stone','ore'];
for (const kind of storedKinds) assert.equal(snap(cold.sim)[kind],stored[kind],`${kind} cold read`);
assert.equal(api.execute({type:'demolish',buildingId:wh.id}).ok,true);
for (const kind of storedKinds) assert.equal(snap(sim)[kind],stored[kind],`${kind} demolition refund`);
console.log('PASS warehouse economy oracle: deposit, withdraw/refund, consume, cold read, demolition');
