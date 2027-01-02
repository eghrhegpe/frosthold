import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const seed = 37;
const { sim, api } = bootGame(seed);
function seedAtAvailableSite(game, type) {
  const [x,z] = game.api.sites(type, game.sim.grid.length)
    .filter(([x,z]) => game.sim.footprintCells(type, x, z, 0).every(t => t.type === 'grass'))
    .sort((a,b) => Math.hypot(...a) - Math.hypot(...b))[0];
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
