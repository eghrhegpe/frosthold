// Zero-time synthetic contract: isolate inventory destinations and production decisions.
// No natural economy run, no changes to the source recipe or resource ledger.
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const { sim, api } = bootGame(37);
const { resources, buildings, groundLots, p2 } = sim;
const hall = buildings.find(b => b.type === 'hall');
assert.equal(sim.villagers.length, 5);
// This zero-time fixture isolates completed occupied housing. New worlds
// now start with a blueprint, not the old free completed hall.
hall.progress = 1;
hall.stage = 'complete';
hall.occupants = 5;
hall.inputs.firewood = 0;

// Synthetic completed sites: build with the actual placement function, then skip
// construction only for this contract microfixture (do not claim a legal strategy).
function completed(type) {
  const site = api.sites(type, sim.grid.length).find(([x,z,rot]) =>
    sim.footprintCells(type,x,z,rot).every(t => t.type === 'grass'));
  assert.ok(site, type);
  assert.ok(sim.placeBuilding(type, ...site, true));
  const b = buildings.at(-1);
  b.progress = 1;
  b.materialsDelivered = b.materialsRequired;
  b.stage = 'complete';
  return b;
}
const cutter = completed('woodcutter'), bakery = completed('bakery'), empty = completed('house');
empty.occupants = 0;
Object.assign(cutter.inputs, { wood: 6 });
Object.assign(bakery.inputs, { flour: 8, firewood: 4 });
empty.inputs.firewood = 0;
resources.firewood = 2;

function decision(b) {
  return [sim.jobLimit(b), sim.productionJobOpen(b), sim.productionJobStopped(b)];
}
function stock() {
  const heatSupply = sim.productionTargets().firewood.stock;
  assert.equal(p2.fuelCover.supply(), heatSupply);
  return [p2.fuelCover.stock(), p2.housingHeat.stock(), heatSupply];
}
function check(label, fn) {
  fn();
  console.log('PASS', label);
}
const target = sim.productionTargets().firewood.target;
assert.ok(Math.abs(target-5.4) < 1e-9);
check('H1 kitchen lock may satisfy physical stock but not heat supply; automatic cutter open, bakery remains closed', () => {
  assert.deepEqual(stock(), [6,2,2]);
  assert.deepEqual(decision(cutter), [1,true,false]);
  const t = sim.productionTargets().bakery;
  assert.ok(t.stock + t.pending < t.target);
  assert.ok(bakery.inputs.flour >= 2 && bakery.inputs.firewood >= 1 && p2.bakery.hasFoodRoom());
  assert.equal(p2.bakery.fuelReady(bakery), false);
  assert.deepEqual(decision(bakery).slice(1), [false,true]);

  // Once heat is covered the kitchen can run. If only food storage fills,
  // reject a new baker, but let an assigned baker wait and retry the batch.
  const savedFuel=resources.firewood, savedFood=resources.food;
  resources.firewood=target+1;
  assert.deepEqual(decision(bakery).slice(1), [true,false]);
  resources.food=sim.foodCap();
  assert.deepEqual(decision(bakery).slice(1), [false,false]);
  resources.food=savedFood; resources.firewood=savedFuel;
});

let id = 100000;
function lot(amount,dest) {
  const l = { id: ++id, kind: 'firewood', amount, x: 1.8, z: 1.8,
    since: sim.gameTime, ...(dest ? { dest, destKey: 'firewood' } : {}) };
  groundLots.push(l);
  return l;
}
bakery.inputs.firewood -= 1; // make space for the synthetic kitchen delivery
const output = lot(2), occupiedIncoming = lot(1,hall);
const kitchenIncoming = lot(1,bakery), emptyIncoming = lot(1,empty);
empty.inputs.firewood = 3;
check('H2 occupied in-transit and unbound output count once, kitchen/empty local and incoming do not', () => {
  assert.deepEqual(stock(), [13,3,5]);
  assert.deepEqual(decision(cutter), [1,true,false]);
});
function syntheticDeliver(l) {
  const i = groundLots.indexOf(l);
  assert.ok(i >= 0);
  groundLots.splice(i,1);
  if(l.dest) l.dest.inputs.firewood += l.amount;
  else resources.firewood += l.amount;
}
check('H3 no jump across synthetic unbound/occupied deliveries, physical total invariant', () => {
  syntheticDeliver(output);
  assert.deepEqual(stock(), [13,5,5]);
  syntheticDeliver(occupiedIncoming);
  assert.deepEqual(stock(), [13,5,5]);
  syntheticDeliver(kitchenIncoming);
  syntheticDeliver(emptyIncoming);
  assert.deepEqual(stock(), [13,5,5]);
});
check('H4 enough unbound output suppresses duplicate production before delivery', () => {
  const sufficient = lot(1);
  assert.deepEqual(stock(), [14,5,6]);
  assert.deepEqual(decision(cutter), [0,false,true]);
  syntheticDeliver(sufficient);
  assert.deepEqual(stock(), [14,6,6]);
  assert.deepEqual(decision(cutter), [0,false,true]);
});
check('H5 manual stopAt is the player global-stock limit, not physical or heat-supply stock', () => {
  assert.equal(resources.firewood,5);
  assert.ok(api.execute({type:'setStopAt',buildingId:cutter.id,value:0}).ok);
  assert.deepEqual(decision(cutter), [0,false,true]);
  assert.ok(api.execute({type:'setStopAt',buildingId:cutter.id,value:5}).ok);
  assert.deepEqual(decision(cutter), [0,false,true]);
  assert.ok(api.execute({type:'setStopAt',buildingId:cutter.id,value:6}).ok);
  assert.deepEqual(decision(cutter), [1,true,false]);
  resources.firewood = 0; // synthetic empty global depot with locked/local fuel
  assert.deepEqual(decision(cutter), [1,true,false]);
  assert.ok(api.execute({type:'setStopAt',buildingId:cutter.id,value:null}).ok);
  assert.deepEqual(decision(cutter), [1,true,false]);
  // A new cutter needs this batch of wood; an existing cutter waits for its delivery.
  cutter.inputs.wood=0;
  assert.deepEqual(decision(cutter), [0,false,false]);
});
check('H6 auto cutter covers an active bakery local firewood buffer above heat reserve, and stops once that buffer is full', () => {
  cutter.inputs.wood=6;
  hall.inputs.firewood = 0;
  empty.inputs.firewood = 0;
  resources.firewood = target;
  bakery.inputs.firewood = 0;
  assert.ok(sim.productionTargets().bakery.stock + sim.productionTargets().bakery.pending < sim.productionTargets().bakery.target);
  assert.deepEqual(decision(cutter), [1,true,false]); // heat reserve met, but bakery still misses its 4-firewood local buffer
  resources.firewood = target + 4;
  assert.deepEqual(decision(cutter), [0,false,true]); // reserve + 4 covered
  bakery.inputs.firewood = 4;
  resources.firewood = target;
  assert.deepEqual(decision(cutter), [0,false,true]); // full bakery buffer does not raise the target permanently
  sim.resources.foodTypes.grain = 200;
  bakery.inputs.firewood = 0;
  resources.firewood = target;
  assert.deepEqual(decision(cutter), [1,true,false]); // active bakery's unfilled fuel cache is maintained even while grain target is met
});
assert.equal(sim.gameTime,0);
console.log('HEATING-FUEL-CONTRACTS 6/6 (synthetic, 0 simulated seconds)');
