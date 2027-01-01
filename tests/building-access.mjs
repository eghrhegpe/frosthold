// Production building-access contracts (short fixtures, no economy run).
// Run: node tests/building-access.mjs   (requires built frosthold-threejs.html)
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const PROBE = `
globalThis.__experimentProbe = Object.assign(globalThis.__experimentProbe || {}, {
  cellsFor:(b,purpose)=>buildingAccessCells(b,purpose),
  rawCells:b=>buildingAccessRawCells(b),
  boundary:b=>buildingAccessBoundaryCells(b),
  facts:(b,purpose)=>buildingAccessFacts(b,purpose),
  approach:(b,v,purpose)=>buildingApproach(b,v,purpose),
  legacy:(b,v)=>buildingLegacyApproach(b,v),
  reachable:(v,candidates)=>reachableApproach(v,candidates)
});
`;

let checks = 0;
const pass = name => console.log(`PASS BA${++checks} ${name}`);
const key = c => `${c.gx},${c.gz}`;

function fresh() {
  const {sim, api} = bootGame(11, {tutorial: false, experimentPatch: PROBE});
  return {sim, api, p: sim.experimentProbe};
}
function openBoundary(sim, b) {
  for (const c of sim.experimentProbe.boundary(b)) {
    const t = sim.grid[c.gz * sim.GRID_W + c.gx];
    if (!t) continue;
    Object.assign(t, {type: 'grass', build: null, road: false, bridge: false, roadStone: false});
    delete t.build;
  }
}
function seedMill(sim, api) {
  const spot = api.sites('mill', 1)[0];
  assert.ok(spot, 'need a valid mill site');
  sim.seedBuild('mill', ...spot);
  const b = sim.buildings.filter(x => x.type === 'mill').at(-1);
  assert.ok(b, 'mill seeded');
  openBoundary(sim, b);
  return b;
}
function resetWalker(sim, v, x, z) {
  for (const w of sim.villagers) {
    sim.releaseVillager(w);
    Object.assign(w, {state: 'idle', job: null, path: [], lot: null, retryAt: 1e9, wait: 0});
  }
  Object.assign(v, {x, z, state: 'idle', job: null, path: [], lot: null, retryAt: 1e9, wait: 0});
}
function singleCell(sim, b, point) {
  sim.buildingDefs.mill.accessPoints = [point];
  const cells = sim.experimentProbe.cellsFor({...b}, 'worker');
  assert.equal(cells.length, 1, 'fixture local point must map to exactly one boundary cell');
  return cells[0];
}

// BA1: P0 footprint reuse + production mill declares real service faces and purposes.
{
  const {sim, api, p} = fresh();
  const b = seedMill(sim, api);
  assert.equal(p.boundary(b).length, 8, '2x2 mill exterior boundary is 8 cells');
  const worker = p.cellsFor(b, 'worker'), input = p.cellsFor(b, 'input'), output = p.cellsFor(b, 'output');
  assert.equal(worker.length, 8); assert.equal(input.length, 8); assert.equal(output.length, 8);
  const maxGz = Math.max(...worker.map(c => c.gz));
  const front = worker.filter(c => c.gz === maxGz);
  assert.equal(front.length, 2, 'front face spans two boundary cells');
  assert.ok(front.every(c => c.penalty === 0), 'front service face is preferred (penalty 0)');
  assert.ok(worker.filter(c => c.gz !== maxGz).every(c => c.penalty === 2), 'other declared sides carry fallback penalty');
  assert.ok(worker.every(c => c.roles.includes('worker') && c.roles.includes('input') && c.roles.includes('output')));
  // Undeclared building keeps legacy approach (granary has no accessPoints).
  assert.equal(sim.buildingDefs.granary.accessPoints, undefined);
  const spot = api.sites('granary', 1)[0];
  sim.seedBuild('granary', ...spot);
  const g = sim.buildings.filter(x => x.type === 'granary').at(-1);
  openBoundary(sim, g);
  const v = sim.villagers[0];
  const gb = p.boundary(g)[0];
  resetWalker(sim, v, gb.x, gb.z);
  const a = p.approach(g, v), l = p.legacy(g, v);
  assert.ok(a && l);
  assert.equal(key(a), key(l), 'undeclared building uses legacy siteApproach');
  pass('footprint boundary, mill face roles/penalties and undeclared legacy preserved');
}

// BA2: reachableApproach keeps candidate penalty; weighted score selects per candidate.
{
  const {sim, api, p} = fresh();
  const b = seedMill(sim, api);
  const frontLeft = singleCell(sim, b, {x: -0.5, z: 1.5, role: 'worker', penalty: 0});
  const frontRight = singleCell(sim, b, {x: 0.5, z: 1.5, role: 'worker', penalty: 0});
  const v = sim.villagers[0];
  resetWalker(sim, v, frontLeft.x, frontLeft.z);
  const ap = p.reachable(v, [{...frontRight, penalty: 7}]);
  assert.ok(ap);
  assert.equal(ap.penalty, 7, 'candidate penalty field is preserved by reachableApproach');
  assert.equal(key(ap), key(frontRight));
  // Weighted selection: near cell costs 0+5; adjacent cell costs 1+0.
  sim.buildingDefs.mill.accessPoints = [
    {x: -0.5, z: 1.5, role: 'worker', penalty: 5},
    {x: 0.5, z: 1.5, role: 'worker', penalty: 0}
  ];
  const chosen = p.approach(b, v, 'worker');
  assert.ok(chosen);
  assert.equal(key(chosen), key(frontRight), 'choose lower pathCost+penalty, not nearest path then penalty');
  assert.equal(chosen.penalty, 0);
  assert.equal(chosen.accessPenalty, 0);
  assert.ok(Math.abs(chosen.accessScore - chosen.pathCost) < 1e-9);
  assert.ok(chosen.accessScore < 5, 'far zero-penalty cell beats near penalized cell');
  pass('reachableApproach keeps penalty; weighted choice is per candidate');
}

// BA3: same grid cell keeps role-specific penalties (worker vs input) without Math.min loss.
{
  const {sim, api, p} = fresh();
  const b = seedMill(sim, api);
  sim.buildingDefs.mill.accessPoints = [
    {x: 0, z: 1.5, role: 'worker', penalty: 5},
    {x: 0, z: 1.5, role: 'input', penalty: 0}
  ];
  const workerCells = p.cellsFor(b, 'worker'), inputCells = p.cellsFor(b, 'input');
  assert.equal(workerCells.length, 2); assert.equal(inputCells.length, 2);
  assert.ok(workerCells.every(c => c.penalty === 5 && c.roles.includes('input') && c.roles.includes('worker')));
  assert.ok(inputCells.every(c => c.penalty === 0 && c.roles.includes('worker') && c.roles.includes('input')));
  assert.ok(p.rawCells(b).every(c => new Set(c.rules.map(r => `${r.role}:${r.penalty}`)).size === 2), 'raw rules keep both roles');
  const v = sim.villagers[0];
  resetWalker(sim, v, workerCells[0].x, workerCells[0].z);
  const w = p.approach(b, v, 'worker'), inp = p.approach(b, v, 'input');
  assert.ok(w && inp);
  assert.equal(w.penalty, 5); assert.equal(w.accessPenalty, 5);
  assert.equal(inp.penalty, 0); assert.equal(inp.accessPenalty, 0);
  assert.equal(key(w), key(inp), 'same physical cell, different purpose cost');
  pass('same-cell worker/input rules preserve separate penalties');
}

// BA4: a blocked declared face cannot silently fall back to an undeclared side;
// an explicitly declared side remains legal; facts stay geometry/terrain only.
{
  const {sim, api, p} = fresh();
  const b = seedMill(sim, api);
  sim.buildingDefs.mill.accessPoints = [{x: 0, z: 1.5, role: 'worker', penalty: 0}];
  const frontAll = p.cellsFor(b, 'worker');
  const front = frontAll[0];
  for (const c of frontAll) sim.grid[c.gz * sim.GRID_W + c.gx].type = 'rock';
  // side point maps a single right-side boundary cell.
  sim.buildingDefs.mill.accessPoints = [{x: 1.5, z: -0.5, role: 'worker', penalty: 0}];
  const side = p.cellsFor(b, 'worker')[0];
  const v = sim.villagers[0];
  resetWalker(sim, v, side.x, side.z);
  sim.buildingDefs.mill.accessPoints = [{x: 0, z: 1.5, role: 'worker', penalty: 0}];
  assert.equal(p.approach(b, v, 'worker'), null, 'blocked front + undeclared side must be unreachable');
  sim.buildingDefs.mill.accessPoints = [
    {x: 0, z: 1.5, role: 'worker', penalty: 0},
    {x: 1.5, z: -0.5, role: 'worker', penalty: 0}
  ];
  const ap = p.approach(b, v, 'worker');
  assert.ok(ap, 'explicitly declared side is legal');
  assert.equal(key(ap), key(side));
  assert.ok(frontAll.some(c => key(c) === key(front)));
  const facts = p.facts(b, 'worker');
  assert.ok(facts.cells.some(c => key(c) === key(side) && c.walkable));
  assert.ok(facts.cells.every(c => !('pathCost' in c) && !('occupied' in c) && !('free' in c)));
  pass('blocked front does not use undeclared side; explicit side is legal and facts stay pure');
}

// BA5: wide warehouse face is represented as multiple declared stops (parallel loading capacity).
{
  const {sim, p} = fresh();
  sim.buildingDefs.storageProbe = {label: 'probe', w: 3, d: 3, jobs: 0};
  sim.buildingDefs.storageProbe.accessPoints = [
    {x: -1, z: 1.5, role: 'storage', penalty: 0},
    {x: 0, z: 1.5, role: 'storage', penalty: 0},
    {x: 1, z: 1.5, role: 'storage', penalty: 0}
  ];
  const b = {type: 'storageProbe', x: 4, z: 2, rot: 0};
  const cells = p.cellsFor(b, 'storage');
  assert.equal(cells.length, 3, '3x3 front face exposes three distinct loading stops');
  assert.equal(new Set(cells.map(key)).size, 3);
  assert.equal(new Set(cells.map(c => c.gz)).size, 1, 'stops share the same front row');
  assert.ok(cells.every(c => c.roles.includes('storage') && c.penalty === 0));
  assert.equal(p.boundary(b).length, 12);
  pass('multi-stop wide loading face is declarative data (3 parallel stops)');
}
console.log(`BUILDING-ACCESS-CONTRACTS ${checks}/5`);
