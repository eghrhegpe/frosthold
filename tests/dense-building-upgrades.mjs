import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { BALANCE } from './balance-contracts.mjs';
import { watchWorkshopBatch } from './workshop-batch-fixture.mjs';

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
  for (let i = 0; i < 4800 && !test(); i++) sim.stepWorld(dt);
  assert.ok(test(), 'construction did not reach the expected phase');
}

const view = id => api.observe().buildings.find(b => b.id === id);
const house = add('house');
add('bakery');
const workshops = [
  { b: add('mill'), action: 'upgradeMill', variant: 'twinMillstones', stone: 4, input: 'grain', output: 'flour' },
  { b: add('woodcutter'), action: 'upgradeWoodcutter', variant: 'dryingRack', stone: 3, input: 'wood', output: 'firewood' },
  { b: add('gather'), action: 'upgradeGather', variant: 'sortingShelf', stone: 2, output: 'food', amount: 1 },
  { b: add('fisher'), action: 'upgradeFisher', variant: 'netShelter', stone: 3, output: 'food', amount: 1 },
  { b: add('mine'), action: 'upgradeMine', variant: 'bracedShaft', stone: 4, output: 'ore' },
  { b: add('stonePit'), action: 'upgradeStonePit', variant: 'derrickYard', stone: 3, output: 'stone' },
  { b: add('tailor'), action: 'upgradeTailor', variant: 'displayBay', stone: 2, input: 'leather', output: 'clothes' },
];
const apartment = { type: 'upgradeApartment', buildingId: house.id };
assert.equal(api.execute(apartment).code, 'blocked');
sim.resources.stone = 39;

// Isolated mechanism fixture: start with one accepted batch and one worker already at work.
// This deliberately measures processing, not routing, staffing policy or a legal settlement.
function prepareBatch(game, { b: original, input, output, amount }) {
  const { sim } = game;
  const b = sim.buildings.find(q => q.id === original.id);
  for (const other of sim.buildings) { other.active = other === b || other.type === 'bakery'; other.workers = []; }
  for (const v of sim.villagers) {
    Object.assign(v, { job: null, state: 'idle', retryAt: 1e9, path: [], workCycleBasis: undefined });
  }
  b.stopAt = 100;
  sim.resources.happiness = 100;
  sim.resources.tools = 20;
  const recipe = BALANCE.recipes[b.type] ?? sim.buildingDefs[b.type].recipe;
  const inputAmount = recipe?.inputs?.[input];
  if (b.type === 'mill') b.millGrain = inputAmount;
  else if (input) b.inputs[input] = inputAmount;
  const v = sim.villagers[0];
  b.workers = [v];
  Object.assign(v, { job: b, state: 'working', wait: 0, x: b.x + 1, z: b.z, tx: b.x + 1, tz: b.z });
  return {b, v, inputAmount, expected:recipe?.outputs[output] ?? amount, batch:watchWorkshopBatch(game,b,v,output)};
}

function runBatch(game, w, verifyHaul=false) {
  const {b, inputAmount, expected, batch} = prepareBatch(game,w);
  const quota = b.type === 'fisher' ? () => game.sim.fisheryStats(b).seasonRemaining
    : b.type === 'gather' ? () => game.sim.forageRangeStats(b).seasonRemaining : null;
  const priorQuota = quota?.();
  const pitDebit = () => Object.values(game.sim.resources.pitLeft ?? {}).reduce((sum, left) => sum + 15 - left, 0);
  const priorDebit = pitDebit();
  const ticks = batch.runToDrop(320); // 16 s ceiling for these full-tool, prepositioned workers
  const [lot] = batch.lots();
  assert.equal(batch.lots().length,1);
  assert.equal(lot.produced,expected);
  if (w.input) assert.equal(b.type === 'mill' ? b.millGrain : b.inputs[w.input],0,
    `${b.type}: expected all ${inputAmount} accepted input units to be consumed`);
  if (quota) assert.ok(Math.abs(quota() - (priorQuota - expected)) < 1e-7);
  if (b.type === 'stonePit') assert.equal(pitDebit(), priorDebit + expected);
  assert.equal(lot.received,0,'produced is not delivered');
  if (verifyHaul) {
    const {sim} = game, actual = sim.groundLots.find(l => l.id === lot.id);
    assert.ok(actual);
    if (!actual.worker) assert.ok(sim.offerPickup(sim.villagers[1],[actual],new Set(),false,false),
      'fixture has no reachable carrier');
    const before = sim.totalFlour();
    const haulTicks = batch.runToReceipt(lot.id,expected,1200); // bounded logistics, after recording processing time
    assert.equal(sim.totalFlour()-before,expected);
    assert.ok(!sim.groundLots.some(l => l.id === lot.id));
    console.log(`mill lot #${lot.id}: dropped ${lot.produced}, initially credited 0, received ${lot.received} after ${haulTicks} haul ticks`);
  }
  return ticks;
}

assert.ok(sim.save());
const baselineRaw = sim.savedRaw;
// Same mill, worker and locally accepted grain, but no active downstream bakery.
{
  const game = bootGame(seed,{nativeRaw:baselineRaw}), w = workshops[0];
  const {b, v, batch, inputAmount} = prepareBatch(game,w);
  for (const q of game.sim.buildings) if (q.type === 'bakery') q.active=false;
  assert.equal(batch.status().reason,'noFlourDemand');
  assert.throws(() => batch.runToDrop(1), /noFlourDemand/);
  batch.tick(); // native gate rejects the worker too
  assert.notEqual(v.job,b);
  assert.equal(b.millGrain,inputAmount);
  assert.equal(batch.lots().length,0);
}
// Global wood alone cannot pay a woodcutter's local input requirement.
{
  const game = bootGame(seed,{nativeRaw:baselineRaw}), w = workshops[1];
  const {b,v,batch} = prepareBatch(game,w);
  b.inputs.wood=0;
  game.sim.resources.wood=10;
  const facts=batch.status();
  assert.ok(['waitingInput','inputDelivery'].includes(facts.reason),JSON.stringify(facts));
  assert.equal(facts.inputs.find(i=>i.key==='wood').local,0);
  batch.tick();
  assert.notEqual(v.job,b);
  assert.equal(batch.lots().length,0);
}
const baselines = workshops.map(w => runBatch(bootGame(seed,{nativeRaw:baselineRaw}), w, w.b.type === 'mill'));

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
const beforeWorkshopUpgrades = sim.resources.stone;
for (const { b, action, variant, stone } of workshops) {
  assert.equal(api.execute({ type: 'build', building: b.type, variant, x: b.x, z: b.z }).code, 'blocked', b.type);
  assert.equal(api.execute({ type: action, buildingId: b.id }).result.stone, stone);
  assert.equal(view(b.id).cycleMultiplier, 1);
}
assert.equal(sim.resources.stone, beforeWorkshopUpgrades - workshops.reduce((sum, w) => sum + w.stone, 0));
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
