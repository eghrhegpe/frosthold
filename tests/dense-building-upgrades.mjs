import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const seed = 37;
let { sim, api } = bootGame(seed, { historicalFrontierFixture: true });
const dt = .05;

function add(type) {
  const [x, z] = api.sites(type, sim.grid.length)
    .filter(([x, z, rot]) => rot === 0 && sim.footprintCells(type, x, z, 0).every(t => t.type === 'grass'))
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
  sim.seedBuild(type, x, z);
  return sim.buildings.at(-1);
}

function advanceUntil(test) {
  for (let i = 0; i < 2400 && !test(); i++) sim.stepWorld(dt);
  assert.ok(test(), 'construction did not reach the expected phase');
}

const view = id => api.observe().buildings.find(b => b.id === id);
const house = add('house');
add('bakery');
const workshops = [
  { b: add('mill'), action: 'upgradeMill', variant: 'twinMillstones', stone: 4, input: 'grain', output: 'flour', amount: 1 },
  { b: add('woodcutter'), action: 'upgradeWoodcutter', variant: 'dryingRack', stone: 3, input: 'wood', output: 'firewood' },
  { b: add('tailor'), action: 'upgradeTailor', variant: 'displayBay', stone: 2, input: 'leather', output: 'clothes' },
];
const apartment = { type: 'upgradeApartment', buildingId: house.id };
assert.equal(api.execute(apartment).code, 'blocked');
sim.resources.stone = 27;

function runBatch(game, { b: original, input, output, amount }) {
  const { sim } = game;
  const b = sim.buildings.find(q => q.id === original.id);
  for (const other of sim.buildings) { other.active = other === b || other.type === 'bakery'; other.workers = []; }
  for (const v of sim.villagers) {
    Object.assign(v, { job: null, state: 'idle', retryAt: 1e9, path: [], workCycleBasis: undefined });
  }
  b.stopAt = 100;
  sim.resources.happiness = 100;
  sim.resources.tools = 20;
  const recipe = sim.buildingDefs[b.type].recipe;
  const inputAmount = recipe?.inputs[input] ?? amount;
  if (b.type === 'mill') b.millGrain = inputAmount;
  else b.inputs[input] = inputAmount;
  const v = sim.villagers[0];
  b.workers = [v];
  Object.assign(v, { job: b, state: 'working', wait: 0, x: b.x + 1, z: b.z, tx: b.x + 1, tz: b.z });
  let ticks = 0, consumed = 0;
  while (!consumed && ticks < 800) {
    sim.stepVillagers(dt);
    sim.setTimeForWorkTest(sim.gameTime + dt);
    ticks++;
    consumed = inputAmount - (b.type === 'mill' ? b.millGrain : b.inputs[input]);
  }
  assert.equal(consumed, inputAmount, b.type);
  assert.equal(sim.groundLots.filter(l => l.source === b.type && l.kind === output)
    .reduce((total, l) => total + l.amount, 0), recipe?.outputs[output] ?? amount, b.type);
  return ticks;
}

assert.ok(sim.save());
const baselineRaw = sim.savedRaw;
const baselines = workshops.map(w => runBatch(bootGame(seed, { nativeRaw: baselineRaw }), w));

assert.ok(api.execute({ type: 'upgradeHouse', buildingId: house.id }).ok);
advanceUntil(() => house.variant === 'stone');
const originalBeds = sim.popCap();
const homeKey = house.x + ',' + house.z;
const residents = sim.villagers.flatMap((v, i) => v.homeHouseKey === homeKey ? [i] : []);
assert.ok(residents.length);
const actions = api.legalActions({ types: ['upgradeApartment'], sites: false }).actions;
assert.equal(actions.find(a => a.buildingId === house.id)?.cost.stone, 10);
assert.ok(api.execute(apartment).ok);
assert.equal(view(house.id).beds, 5);
assert.equal(sim.popCap(), originalBeds);
for (const { b, action, variant, stone } of workshops) {
  assert.equal(api.execute({ type: 'build', building: b.type, variant, x: b.x, z: b.z }).code, 'blocked');
  assert.equal(api.execute({ type: action, buildingId: b.id }).result.stone, stone);
  assert.equal(view(b.id).cycleMultiplier, 1);
}
assert.equal(sim.resources.stone, 0);
advanceUntil(() => house.upgradeProgress > .2);
assert.ok(sim.save());

({ sim, api } = bootGame(seed, { nativeRaw: sim.savedRaw }));
const restoredHouse = sim.buildings.find(b => b.id === house.id);
assert.equal(restoredHouse.upgradeProgress, house.upgradeProgress);
assert.equal(view(house.id).beds, 5);
advanceUntil(() => restoredHouse.variant === 'apartment'
  && workshops.every(({ b, variant }) => view(b.id).variant === variant));
assert.equal(view(house.id).beds, 9);
assert.equal(sim.popCap(), originalBeds + 4);
assert.equal(sim.p2.housingHeat.capacity(restoredHouse), 6);
for (const resident of residents) {
  assert.equal(sim.villagers[resident]?.homeHouseKey, homeKey);
}
assert.equal(api.execute(apartment).code, 'blocked');
for (const old of [house, ...workshops.map(w => w.b)]) {
  const restored = sim.buildings.find(b => b.id === old.id);
  assert.ok(sim.footprintCells(old.type, old.x, old.z, old.rot).every(t => t.build === restored));
}

assert.ok(sim.save());
const completedRaw = sim.savedRaw;
const completed = bootGame(seed, { nativeRaw: completedRaw });
assert.equal(completed.api.observe().buildings.find(b => b.id === house.id).beds, 9);
for (const [i, w] of workshops.entries()) {
  const game = bootGame(seed, { nativeRaw: completedRaw });
  assert.equal(game.api.observe().buildings.find(b => b.id === w.b.id).cycleMultiplier, .8);
  const faster = runBatch(game, w);
  assert.ok(Math.abs(faster - baselines[i] * .8) <= 1, `${w.b.type}: ${baselines[i]} → ${faster} ticks`);
  console.log(`${w.b.type} matched output and reduced work ticks ${baselines[i]} → ${faster}`);
}
console.log('DENSE BUILDING UPGRADES OK');
