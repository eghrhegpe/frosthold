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
check('H4 enough unbound output suppresses duplicate production before delivery; coverage is capped at house demand', () => {
  const sufficient = lot(1);
  const s1 = stock(); assert.deepEqual(s1.slice(0,2), [14,5]); assert.ok(Math.abs(s1[2]-5.4)<1e-9);
  assert.deepEqual(decision(cutter), [0,false,true]);
  syntheticDeliver(sufficient);
  const s2 = stock(); assert.deepEqual(s2.slice(0,2), [14,6]); assert.ok(Math.abs(s2[2]-5.4)<1e-9);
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
check('H7 winter heating reserve follows remaining season heat need instead of a fixed full-season constant', () => {
  const w = bootGame(37);
  const ws = w.sim, wa = w.api;
  const h = ws.buildings.find(b => b.type === 'hall');
  h.progress = 1; h.stage = 'complete'; h.occupants = 5; h.inputs.firewood = 0;
  const site = wa.sites('bakery', ws.grid.length).find(([x, z, rot]) =>
    ws.footprintCells('bakery', x, z, rot).every(t => t.type === 'grass'));
  assert.ok(site, 'bakery site');
  assert.ok(ws.placeBuilding('bakery', ...site, true));
  const b2 = ws.buildings.at(-1);
  b2.progress = 1; b2.materialsDelivered = b2.materialsRequired; b2.stage = 'complete';
  b2.inputs = {flour: 8, firewood: 1};
  ws.setSeasonForWorkTest(3);
  ws.setSeasonTimeForWorkTest(60);
  ws.resources.firewood = 2;
  const t = ws.productionTargets().firewood.target;
  assert.ok(Math.abs(t - 1.8) < 1e-9, 'remaining 30s hall heat need is 1.8, got ' + t);
  assert.equal(ws.p2.bakery.fuelReady(b2), true);
});
check('H8 winter fuel-locked bakery pauses new flour demand while preserving in-machine batches; non-winter demand unchanged', () => {
  const w = bootGame(37);
  const ws = w.sim, wa = w.api;
  const h = ws.buildings.find(b => b.type === 'hall');
  h.progress = 1; h.stage = 'complete'; h.occupants = 5; h.inputs.firewood = 0;
  const site = wa.sites('bakery', ws.grid.length).find(([x, z, rot]) =>
    ws.footprintCells('bakery', x, z, rot).every(t => t.type === 'grass'));
  assert.ok(site, 'bakery site');
  assert.ok(ws.placeBuilding('bakery', ...site, true));
  const b2 = ws.buildings.at(-1);
  b2.progress = 1; b2.materialsDelivered = b2.materialsRequired; b2.stage = 'complete';
  b2.inputs = {flour: 0, firewood: 1};
  ws.resources.flour = 0;
  ws.resources.foodTypes = {grain: 30, vegetable: 0, protein: 0, fruit: 0, bread: 0};
  ws.setSeasonForWorkTest(3);
  ws.setSeasonTimeForWorkTest(60);
  ws.resources.firewood = 1; // winter gate 1.8 not covered by housing pool; bakery local firewood does not count
  assert.equal(ws.p2.bakery.fuelReady(b2), false);
  assert.equal(ws.flourBufferTarget(), 0);
  ws.resources.firewood = 2; // covers remaining heat need; bakery local fuel >= 1
  assert.equal(ws.p2.bakery.fuelReady(b2), true);
  assert.equal(ws.flourBufferTarget(), 12);
  ws.resources.firewood = 1;
  ws.setSeasonForWorkTest(1);
  assert.equal(ws.flourBufferTarget(), 12); // spring preserves the original demand contract
});
function setupWinterHomeFixture(secondsIntoWinter=45){
 const w=bootGame(37), s=w.sim, a=w.api;
 const h=s.buildings.find(b=>b.type==='hall');
 h.progress=1; h.stage='complete'; h.occupants=5; h.inputs.firewood=0;
 s.setSeasonForWorkTest(3); s.setSeasonTimeForWorkTest(secondsIntoWinter);
 s.resources.firewood=0;
 const place=t=>{
  const site=a.sites(t,s.grid.length).find(([x,z,rot])=>s.footprintCells(t,x,z,rot).every(cell=>cell.type==='grass'));
  assert.ok(site,'site '+t);
  assert.ok(s.placeBuilding(t,...site,true));
  const b=s.buildings.at(-1); b.progress=1; b.materialsDelivered=b.materialsRequired; b.stage='complete'; return b;
 };
 const cutter=place('woodcutter'); cutter.inputs.wood=6;
 return {w,s,cutter,place};
}
check('H9 two reachable homes with total local stock above demand but excess locked in house A: public shortfall still opens the automatic cutter', () => {
 const {s,cutter,place}=setupWinterHomeFixture(45);
 const h=s.buildings.find(b=>b.type==='hall'); h.inputs.firewood=3; // covers hall 2.7, surplus 0.3 locked here
 const a=place('house'); a.occupants=3; a.inputs.firewood=4; // covers A 1.62, surplus 2.38 locked here
 const b=place('house'); b.occupants=3; b.inputs.firewood=0; // B needs 1.62 from public stock
 let t=s.productionTargets().firewood;
 assert.ok(Math.abs(t.target-5.94)<1e-9,'effective demand 5.94, got '+t.target);
 assert.ok(Math.abs(t.stock-4.32)<1e-9,'reachable covered 4.32, got '+t.stock);
 assert.equal(s.productionJobStopped(cutter),false);
 assert.equal(s.jobLimit(cutter),1);
 s.resources.firewood=1; // still below B gap 1.62
 assert.equal(s.productionJobStopped(cutter),false);
 s.resources.firewood=2; // covers gap; A excess never counted
 assert.ok(Math.abs(s.productionTargets().firewood.stock-5.94)<1e-9);
 assert.equal(s.productionJobStopped(cutter),true);
 assert.equal(s.jobLimit(cutter),0);
});
check('H10 unreachable home does not create infinite demand and does not stop the cutter for reachable homes', () => {
 const {s,cutter,place}=setupWinterHomeFixture(45);
 const h=s.buildings.find(b=>b.type==='hall'); h.inputs.firewood=3;
 const a=place('house'); a.occupants=3; a.inputs.firewood=4;
 const b=place('house'); b.occupants=3; b.inputs.firewood=0;
 assert.ok(Math.abs(s.productionTargets().firewood.target-5.94)<1e-9);
 // Seal every walkable boundary cell around house B in this synthetic fixture.
 const foot=new Set(s.footprintCells('house',b.x,b.z,b.rot||0).map(t=>t.z*s.GRID_W+t.x));
 for(const t of [...s.footprintCells('house',b.x,b.z,b.rot||0)]){
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=t.x+dx,z=t.z+dz,k=z*s.GRID_W+x;
   if(x<0||z<0||x>=s.GRID_W||z>=s.GRID_H||foot.has(k))continue;
   const q=s.grid[k];
   if(q.build)continue;
   Object.assign(q,{type:'water',road:false,roadSite:false,roadStone:false,bridge:false});
  }
 }
 s.invalidateWalkConnectivity('H10seal');
 s.depotGuardState().sigA=-999;
 const t=s.productionTargets().firewood;
 assert.ok(Math.abs(t.target-4.32)<1e-9,'unreachable house demand excluded: expected 4.32, got '+t.target);
 assert.ok(Math.abs(t.stock-4.32)<1e-9,'reachable demand covered: expected 4.32, got '+t.stock);
 s.resources.firewood=0;
 assert.equal(s.productionJobStopped(cutter),true,'cutter stops instead of producing forever for a sealed house');
 assert.equal(s.jobLimit(cutter),0);
});
console.log('HEATING-FUEL-CONTRACTS 10/10 (synthetic, 0 simulated seconds)');
