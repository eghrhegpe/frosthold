import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { BALANCE } from './balance-contracts.mjs';
import { fixtureSite, prepositionWorkshopWorker, watchWorkshopBatch } from './workshop-batch-fixture.mjs';

const seed = 37;
const { sim, api } = bootGame(seed);
function seedAtAvailableSite(game, type) {
  const [x,z] = fixtureSite(game,type);
  game.sim.seedBuild(type, x, z);
  return game.sim.buildings.at(-1);
}
const bakery = seedAtAvailableSite({ sim, api }, 'bakery');
const { id, x, z } = bakery;
const action = { type: 'upgradeBakery', buildingId: id };
const build = { type: 'build', building: 'bakery', variant: 'coveredPrep', x, z };
assert.equal(api.execute(build).code, 'blocked');
assert.equal(api.execute({ ...build, type: 'buildArea', cells: [[x,z]] }).code, 'blocked');
const legal = () => api.legalActions({ types: [action.type], sites: false }).actions.find(row => row.buildingId === id);
const view = game => game.api.observe().buildings.find(b => b.id === id);
const recipe = JSON.stringify(sim.buildingDefs.bakery.recipe);
assert.ok(sim.save());
const beforeUpgrade = sim.savedRaw;

sim.resources.stone = 1;
assert.equal(legal().cost.stone, 2);
assert.equal(api.execute(action).code, 'shortage');
assert.equal(sim.resources.stone, 1);
sim.resources.stone = 2;
assert.ok(api.execute(action).ok);
assert.equal(sim.resources.stone, 0);
assert.equal(api.execute(action).code, 'blocked');
assert.equal(view({api}).variant, null);

for (let i = 0; i < 1800 && bakery.upgradeProgress < .2; i++) sim.stepWorld(.05);
assert.ok(bakery.upgradeProgress >= .2 && bakery.upgradeProgress < 1);
sim.save();
const next = bootGame(seed, { nativeRaw: sim.savedRaw });
const restored = next.sim.buildings.find(b => b.id === id);
assert.equal(restored.upgradeProgress, bakery.upgradeProgress);

function order(key, expected) {
  const carrier = next.sim.villagers.find(v => !v.lot);
  const before = next.sim.resources[key];
  const local = restored.inputs[key] || 0;
  const lot = next.sim.offerBuildingInputLot(carrier, restored, key);
  assert.equal(lot?.amount, expected);
  assert.equal(next.sim.resources[key], before - expected);
  assert.equal(restored.inputs[key] || 0, local);
  next.sim.finishLot(carrier);
  carrier.state = 'idle'; carrier.path = []; carrier.job = null;
  assert.equal(restored.inputs[key], local + expected);
  assert.ok(!next.sim.groundLots.includes(lot));
}

// 施工期间原批量，运送相同 4 面粉需要两次。
restored.inputs.flour = 0;
next.sim.resources.flour = 4;
order('flour', 2);
order('flour', 2);

for (let i = 0; i < 1800 && !restored.variant; i++) next.sim.stepWorld(.05);
assert.equal(restored.variant, 'coveredPrep');
assert.equal(view(next).label, '备料面包房');
assert.equal(view(next).maxJobs, 1);
assert.equal(JSON.stringify(next.sim.buildingDefs.bakery.recipe), recipe);
assert.ok(next.sim.footprintCells('bakery', x, z, 0).every(t => t.build === restored));
assert.equal(next.api.execute(action).code, 'blocked');
assert.ok(next.sim.save());
const afterUpgrade = next.sim.savedRaw;

// A refill-size upgrade must not change the actual baking batch or cycle.
// Explicit isolated mechanism setup, separate from the original logistics contracts.
function bakeBatch(raw, checkFuel=false) {
  const game=bootGame(seed,{nativeRaw:raw}), {sim}=game, b=sim.buildings.find(q=>q.id===id);
  const expected=BALANCE.recipes.bakery;
  sim.resources.food=0; sim.resources.happiness=100; sim.resources.tools=1; sim.resources.toolWear=0;
  Object.assign(b.inputs,expected.inputs);
  const demand=sim.productionTargets('firewood').firewood.target;
  assert.ok(demand>0,'fixture has no heating reserve');
  if(checkFuel){
    // Both local inputs are present; the protected fuel outside the bakery is missing.
    sim.resources.firewood=0;
    const v=prepositionWorkshopWorker(game,b), batch=watchWorkshopBatch(game,b,v,'food');
    assert.equal(batch.status().reason,'fuelReserved');
    assert.throws(()=>batch.runToDrop(1),/fuelReserved/);
    for(let i=0;i<240;i++)batch.tick();
    assert.equal(batch.lots().length,0);
    for(const [key,amount] of Object.entries(expected.inputs))assert.equal(b.inputs[key],amount);
  }
  sim.resources.firewood=Math.ceil(demand);
  const v=prepositionWorkshopWorker(game,b), batch=watchWorkshopBatch(game,b,v,'food');
  const breadBefore=sim.resources.foodTypes.bread, bakedBefore=sim.resources.breadBaked;
  const ticks=batch.runToDrop(250), [lot]=batch.lots();
  assert.equal(batch.lots().length,1);
  assert.equal(lot.foodKind,'bread');
  assert.equal(lot.produced,expected.outputs.bread);
  assert.equal(lot.received,0);
  assert.equal(sim.resources.foodTypes.bread,breadBefore);
  assert.equal(sim.resources.breadBaked-bakedBefore,expected.outputs.bread);
  for(const key of Object.keys(expected.inputs))assert.equal(b.inputs[key],0);
  const actual=sim.groundLots.find(l=>l.id===lot.id);
  assert.ok(actual);
  if(!actual.worker)assert.ok(sim.offerPickup(sim.villagers[1],[actual],new Set(),false,false),'no reachable bread carrier');
  batch.runToReceipt(lot.id,expected.outputs.bread,1200);
  assert.equal(sim.resources.foodTypes.bread-breadBefore,expected.outputs.bread);
  assert.ok(!sim.groundLots.some(l=>l.id===lot.id));
  return ticks;
}
const baseTicks=bakeBatch(beforeUpgrade,true), upgradedTicks=bakeBatch(afterUpgrade);
assert.equal(upgradedTicks,baseTicks,'refill upgrade must not speed up baking');
console.log('bakery physical batch+receipt and fuel guard OK; work ticks '+baseTicks+' → '+upgradedTicks);

restored.inputs.flour = 0;
next.sim.resources.flour = 4;
order('flour', 4);

// 全村够 4，但没有单仓能出大批，仍可从同一来源出普通批。
const granary = seedAtAvailableSite(next, 'granary');
granary.flourStock = 2;
next.sim.resources.flour = 4;
restored.inputs.flour = 0;
order('flour', 2);
assert.equal(granary.flourStock, 2);
order('flour', 2);
assert.equal(granary.flourStock, 0);

restored.inputs.flour = 6;
next.sim.resources.flour = 8;
order('flour', 2);
restored.inputs.firewood = 0;
next.sim.resources.firewood = 50;
order('firewood', 2);

next.sim.save();
const finished = bootGame(seed, { nativeRaw: next.sim.savedRaw });
assert.equal(view(finished).variant, 'coveredPrep');
assert.equal(finished.sim.buildings.find(b => b.id === id).inputs.flour, 8);
console.log('bakery upgrade: construction, persistence, refill trips, split-source fallback and conservation passed');
