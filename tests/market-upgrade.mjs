import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const seed = 37;
const { sim, api } = bootGame(seed);
const [x,z] = api.sites('market', sim.grid.length)
  .filter(([x,z]) => sim.footprintCells('market', x, z, 0).every(t => t.type === 'grass'))
  .sort((a,b) => Math.hypot(...a) - Math.hypot(...b))[0];
const build = { type: 'build', building: 'market', variant: 'coveredStalls', x, z };
assert.equal(api.execute(build).code, 'blocked');
assert.equal(api.execute({ ...build, type: 'buildArea', cells: [[x,z]] }).code, 'blocked');
sim.seedBuild('market', x, z);
const market = sim.buildings.at(-1);
const id = market.id;
const action = { type: 'upgradeMarket', buildingId: id };
const legal = () => api.legalActions({ types: [action.type], sites: false }).actions.find(row => row.buildingId === id);
const view = game => game.observe().buildings.find(b => b.id === id);

sim.resources.stone = 1;
assert.equal(legal().cost.stone, 2);
assert.equal(legal().allowed, false);
assert.equal(api.execute(action).code, 'shortage');
assert.equal(sim.resources.stone, 1);
sim.resources.stone = 2;
assert.equal(legal().allowed, true);
assert.ok(api.execute(action).ok);
assert.equal(sim.resources.stone, 0);
assert.equal(api.execute(action).code, 'blocked');
assert.equal(view(api).market.radius, 8);
assert.equal(view(api).maxJobs, 1);
market.workers.push(sim.villagers[0]);
assert.equal(sim.marketYieldFactor({ x: x+8, z }), 1.05);
assert.equal(sim.marketYieldFactor({ x: x+9, z }), 1);
market.workers.pop();

for (let i = 0; i < 1800 && market.upgradeProgress < .2; i++) sim.stepWorld(.05);
assert.ok(market.upgradeProgress >= .2 && market.upgradeProgress < 1);
assert.equal(view(api).market.radius, 8);
sim.save();
const next = bootGame(seed, { nativeRaw: sim.savedRaw });
const inProgress = next.snapshot.capture();
const restored = next.sim.buildings.find(b => b.id === id);
assert.equal(restored.upgradeProgress, market.upgradeProgress);
assert.equal(view(next.api).market.radius, 8);
assert.equal(next.sim.resources.stone, 0);
const mesh = restored.mesh;
for (let i = 0; i < 1800 && !restored.variant; i++) next.sim.stepWorld(.05);
assert.equal(restored.variant, 'coveredStalls');
assert.equal(restored.site, null);
assert.notEqual(restored.mesh, mesh);
assert.ok(next.sim.footprintCells('market', x, z, 0).every(t => t.build === restored));
assert.equal(view(next.api).label, '有棚市集');
assert.equal(view(next.api).maxJobs, 1);
assert.equal(view(next.api).market.radius, 9);
assert.equal(next.api.execute(action).code, 'blocked');
const upgradedSnapshot = next.snapshot.capture();
assert.equal(next.snapshot.restore(inProgress).ok, true);
assert.equal(view(next.api).market.radius, 8);
assert.equal(next.snapshot.restore(upgradedSnapshot).ok, true);
assert.equal(view(next.api).market.radius, 9);

const currentMarket = next.sim.buildings.find(b => b.id === id);
const yieldAt = d => next.sim.marketYieldFactor({ x: x+d, z });
const crew = currentMarket.workers.slice();
currentMarket.workers.length = 0;
assert.equal(yieldAt(8), 1);
assert.equal(view(next.api).market.staffed, false);
currentMarket.workers.push(next.sim.villagers[0]);
assert.equal(yieldAt(9), 1.05);
assert.equal(view(next.api).market.staffed, true);
assert.equal(yieldAt(9.01), 1);
currentMarket.active = false;
assert.equal(yieldAt(8), 1);
currentMarket.active = true;
const overlap = { type: 'market', progress: 1, x, z, workers: [next.sim.villagers[0]] };
next.sim.buildings.push(overlap);
assert.equal(yieldAt(8), 1.05);
assert.equal(yieldAt(9), 1.05);
next.sim.buildings.pop();
currentMarket.workers.splice(0, currentMarket.workers.length, ...crew);

next.sim.save();
const finished = bootGame(seed, { nativeRaw: next.sim.savedRaw });
assert.equal(view(finished.api).variant, 'coveredStalls');
assert.equal(view(finished.api).market.radius, 9);

console.log('market upgrade: stone cost, construction, save/restore, and staffed coverage passed');
