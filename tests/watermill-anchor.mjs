// Watermill production-anchor contract: per-worker rate comes from consumption,
// two job slots scale linearly, tools scale cycle only, and hall handmill is gone.
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0, failed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log('PASS ' + name); }
  catch (e) { failed++; console.error('FAIL ' + name, e.stack); }
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function findSpot(sim, type) {
  for (const centralOnly of [true, false]) for (const t of sim.grid) {
    if (type !== 'mill' && centralOnly && (Math.abs(t.wx) > 4 || Math.abs(t.wz) > 4)) continue;
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (sim.canPlace(type, x, z, 0)) return [x, z];
  }
  return null;
}

function makeMillWorld(staff = 2, tools = 100) {
  const { sim } = bootGame(37, { tutorial: false });
  for (const b of sim.buildings) b.active = false;
  sim.groundLots.splice(0, sim.groundLots.length);
  const millSpot = findSpot(sim, 'mill');
  assert.ok(millSpot, 'legal mill site');
  sim.seedBuild('mill', millSpot[0], millSpot[1]);
  const mill = sim.buildings.at(-1);
  mill.active = true; mill.progress = 1; mill.materialsRequired = 0; mill.materialsDelivered = 0;
  mill.staffLimit = staff; mill.inputs = {}; mill.millGrain = 0;
  const bakerySpot = findSpot(sim, 'bakery');
  assert.ok(bakerySpot, 'legal bakery site');
  sim.seedBuild('bakery', bakerySpot[0], bakerySpot[1]);
  const bakery = sim.buildings.at(-1);
  bakery.active = true; bakery.progress = 1; bakery.staffLimit = 0; bakery.inputs = {};
  sim.resources.foodTypes = { grain: 42, vegetable: 0, protein: 0, fruit: 0, bread: 0 };
  sim.resources.food = 42; sim.resources.flour = 0; sim.resources.tools = tools;
  for (const v of sim.villagers) v.readyAt = 0;
  return { sim, mill, bakery };
}

check('A1 anchor rate is per job and two jobs fit in one watermill', () => {
  const { sim, mill } = makeMillWorld(2);
  const gp = sim.GRAIN_PROCESS;
  assert.equal(sim.buildingDefs.mill.jobs, 2);
  assert.equal(gp.waterAnchorPeople, 6);
  assert.ok(near(gp.waterRatePerJob, 6 * gp.annualFoodPerPop / gp.yearSeconds, 1e-12));
  assert.ok(near(gp.waterRatePerJob, 48.06 / 360, 1e-12));
  assert.equal(mill.staffLimit, 2);
});

check('A2 hall has no handmill job before or after watermill', () => {
  const { sim } = makeMillWorld(1);
  const hall = sim.buildings.find(b => b.type === 'hall');
  hall.active = true;
  hall.staffLimit = 1;
  assert.equal(sim.buildingDefs.hall.jobs, 0, 'hall has no job slots');
  assert.equal(sim.p2.jobs.hall, undefined, 'hall has no grinding job');
  assert.equal(sim.jobLimit(hall), 0, 'completed mill world: hall job limit is zero');
  const pre = bootGame(37, { tutorial: false }).sim;
  for (const b of pre.buildings) if (b.type !== 'hall') b.active = false;
  const preHall = pre.buildings.find(b => b.type === 'hall');
  preHall.active = true; preHall.staffLimit = 1;
  pre.seedBuild('bakery', ...findSpot(pre, 'bakery'));
  const bakery = pre.buildings.at(-1);
  bakery.active = true; bakery.progress = 1; bakery.staffLimit = 0;
  pre.resources.foodTypes = { grain: 42, vegetable: 0, protein: 0, fruit: 0, bread: 0 };
  pre.resources.food = 42; pre.resources.flour = 0;
  for (const v of pre.villagers) v.readyAt = 0;
  assert.equal(pre.jobLimit(preHall), 0, 'pre-mill world: hall job limit is zero too');
  assert.equal(pre.buildingDefs.hall.recipe, undefined, 'hall has no flour recipe');
  assert.equal(pre.p2.jobs.hall, undefined, 'hall stays out of p2.jobs');
});

check('A3 mill with two batches admits two workers and finishes both batches concurrently', () => {
  const run = (staff, batches) => {
    const { sim, mill } = makeMillWorld(staff, 100);
    mill.millGrain = batches * sim.GRAIN_PROCESS.waterBatch;
    const limit = sim.jobLimit(mill);
    const workers = sim.villagers.slice(0, Math.min(staff, batches));
    for (const v of workers) {
      delete v.workCycleBasis;
      Object.assign(v, { job: mill, state: 'working', wait: 0, x: mill.x + 1, z: mill.z, tx: mill.x + 1, tz: mill.z });
    }
    const flourTotal = () => (sim.resources.flour || 0) + (mill.inputs?.flour || 0) + (sim.groundLots || []).reduce((n, l) => n + ((l.kind === 'flour' || l.foodKind === 'flour') ? l.amount : 0), 0);
    const before = flourTotal();
    for (let i = 0; i < 1000; i++) { sim.stepVillagers(0.05); sim.setTimeForWorkTest(sim.gameTime + 0.05); }
    return { limit, flour: flourTotal() - before, millGrain: mill.millGrain, sim, hallLimit: sim.jobLimit(sim.buildings.find(b => b.type === 'hall')) };
  };
  const one = run(1, 1), two = run(2, 2);
  assert.equal(one.limit, 1); assert.equal(two.limit, 2);
  assert.ok(near(one.flour, 6, 1e-6), `one worker flour ${one.flour}`);
  assert.ok(near(two.flour, 12, 1e-6), `two workers flour ${two.flour}`);
  assert.ok(near(one.millGrain, 0, 1e-6) && near(two.millGrain, 0, 1e-6));
  assert.equal(one.hallLimit, 0);
  const { sim, mill } = makeMillWorld(2, 100);
  mill.millGrain = 6;
  assert.equal(sim.jobLimit(mill), 1, 'one batch reserves one worker, not two');
});

console.log(`WATERMILL-ANCHOR ${passed}/${passed + failed}`);
process.exitCode = failed ? 1 : 0;
