// Production building-access contracts (short fixtures, no economy run).
// Run: node tests/building-access.mjs   (requires built frosthold-threejs.html)
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const PROBE = `
globalThis.__experimentProbe = Object.assign(globalThis.__experimentProbe || {}, {
  cellsFor:(b,purpose)=>buildingAccessCells(b,purpose),
  rawCells:b=>buildingAccessRawCells(b),
  boundary:b=>buildingAccessBoundaryCells(b),
  facts:(b,purpose,opts)=>buildingAccessFacts(b,purpose,opts),
  runtime:(b,v,purpose)=>buildingAccessRuntimeFacts(b,v,purpose),
  previewText:facts=>buildingAccessPreviewText(facts),
  hasDef:b=>buildingAccessHasDef(b),
  approach:(b,v,purpose)=>buildingApproach(b,v,purpose),
  legacy:(b,v)=>buildingLegacyApproach(b,v),
  reachable:(v,candidates,extra)=>reachableApproach(v,candidates,null,null,extra)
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
  assert.ok(front.every(c => c.preferencePenalty === 0 && c.penalty === 0), 'front service face is preferred (preferencePenalty 0)');
  assert.ok(worker.filter(c => c.gz !== maxGz).every(c => c.preferencePenalty === 2 && c.penalty === 2), 'other declared sides carry fallback preference');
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
  const ap = p.reachable(v, [{...frontRight, preferencePenalty: 7}]);
  assert.ok(ap);
  assert.equal(ap.preferencePenalty, 7, 'candidate preferencePenalty field is preserved by reachableApproach');
  assert.equal(key(ap), key(frontRight));
  assert.throws(() => p.reachable(v, [{...frontRight}], () => -1), /finite non-negative number/, 'negative extra selection cost is rejected');
  // Weighted selection: near cell costs 0+5; adjacent cell costs 1+0.
  sim.buildingDefs.mill.accessPoints = [
    {x: -0.5, z: 1.5, role: 'worker', penalty: 5}, // legacy penalty alias accepted
    {x: 0.5, z: 1.5, role: 'worker', preferencePenalty: 0}
  ];
  const chosen = p.approach(b, v, 'worker');
  assert.ok(chosen);
  assert.equal(key(chosen), key(frontRight), 'choose lower pathCost+preferencePenalty, not nearest path then preference');
  assert.equal(chosen.preferencePenalty, 0);
  assert.equal(chosen.penalty, 0, 'legacy penalty alias mirrors preferencePenalty');
  assert.equal(chosen.accessPreferencePenalty, 0);
  assert.equal(chosen.accessPenalty, 0, 'legacy accessPenalty alias mirrors accessPreferencePenalty');
  assert.ok(Math.abs(chosen.accessScore - chosen.pathCost) < 1e-9);
  assert.ok(chosen.accessScore < 5, 'far zero-preference cell beats near preferred cell');
  pass('reachableApproach keeps preference; weighted choice is per candidate');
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
  assert.ok(workerCells.every(c => c.preferencePenalty === 5 && c.penalty === 5 && c.roles.includes('input') && c.roles.includes('worker')));
  assert.ok(inputCells.every(c => c.preferencePenalty === 0 && c.penalty === 0 && c.roles.includes('worker') && c.roles.includes('input')));
  assert.ok(p.rawCells(b).every(c => new Set(c.rules.map(r => `${r.role}:${r.preferencePenalty}`)).size === 2 && c.rules.every(r => r.penalty === r.preferencePenalty)), 'raw rules keep both roles and mirror legacy alias');
  const v = sim.villagers[0];
  resetWalker(sim, v, workerCells[0].x, workerCells[0].z);
  const w = p.approach(b, v, 'worker'), inp = p.approach(b, v, 'input');
  assert.ok(w && inp);
  assert.equal(w.preferencePenalty, 5); assert.equal(w.accessPreferencePenalty, 5);
  assert.equal(inp.preferencePenalty, 0); assert.equal(inp.accessPreferencePenalty, 0);
  assert.equal(key(w), key(inp), 'same physical cell, different purpose cost');
  pass('same-cell worker/input rules preserve separate preference costs');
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
  assert.equal(facts.hasAccessDef, true);
  assert.equal(facts.validCells, 3);
  assert.equal(facts.walkableCells, 1);
  assert.equal(facts.cells.some(c => key(c) === key(side) && c.walkable), true);
  assert.ok(facts.cells.some(c => c.blockedReason === 'rock'));
  assert.equal('availableStations' in facts, false);
  assert.ok(facts.cells.every(c => !('pathCost' in c) && !('occupied' in c) && !('free' in c) && !('available' in c)));
  pass('blocked front does not use undeclared side; explicit side is legal and facts stay pure');
}

// BA5: wide warehouse face is represented as multiple declared stops (parallel loading capacity).
{
  const {sim, p} = fresh();
  sim.buildingDefs.storageProbe = {label: 'probe', w: 3, d: 3, jobs: 0};
  sim.buildingDefs.storageProbe.accessPoints = [
    {x: -1, z: 1.5, role: 'storage', preferencePenalty: 0},
    {x: 0, z: 1.5, role: 'storage', preferencePenalty: 0},
    {x: 1, z: 1.5, role: 'storage', preferencePenalty: 0}
  ];
  const b = {type: 'storageProbe', x: 4, z: 2, rot: 0};
  const cells = p.cellsFor(b, 'storage');
  assert.equal(cells.length, 3, '3x3 front face exposes three distinct loading stops');
  assert.equal(new Set(cells.map(key)).size, 3);
  assert.equal(new Set(cells.map(c => c.gz)).size, 1, 'stops share the same front row');
  assert.ok(cells.every(c => c.roles.includes('storage') && c.preferencePenalty === 0));
  assert.equal(p.boundary(b).length, 12);
  pass('multi-stop wide loading face is declarative data (3 parallel stops)');
}

// BA6: definition presence, mapped validity, terrain walkability, topology reachability and runtime availability are distinct.
{
  const {sim, api, p} = fresh();
  const b = seedMill(sim, api);
  const basePoints = sim.buildingDefs.mill.accessPoints.map(x => ({...x, roles: Array.isArray(x.roles) ? x.roles.slice() : undefined}));
  // Declared in buildingDefs but local point maps nowhere on the footprint boundary.
  sim.buildingDefs.mill.accessPoints = [{x: 99, z: 99, role: 'worker', preferencePenalty: 0}];
  const invalid = p.facts(b, 'worker');
  assert.equal(invalid.hasAccessDef, true, 'declaration survives invalid geometry');
  assert.equal(invalid.validCells, 0);
  assert.equal(invalid.walkableCells, 0);
  assert.equal(invalid.reachableCells, null, 'no origin means reachability is unknown, not zero');
  assert.equal('availableStations' in invalid, false, 'pure facts exclude runtime stations');
  assert.equal(p.previewText(invalid), '入口：已声明但未落到占地边界');
  // Restore all four declared faces and isolate one reachable walker with no occupied stations.
  sim.buildingDefs.mill.accessPoints = basePoints;
  const v = sim.villagers[0];
  const cells = p.cellsFor(b, 'worker');
  assert.equal(cells.length, 8);
  resetWalker(sim, v, cells[0].x, cells[0].z);
  const fromWalker = p.facts(b, 'worker', {from: v});
  assert.equal(fromWalker.validCells, 8);
  assert.equal(fromWalker.walkableCells, 8);
  assert.equal(fromWalker.reachableCells, 8, 'all open boundary cells are reachable from the walker');
  const runtime = p.runtime(b, v, 'worker');
  assert.equal(runtime.validCells, 8);
  assert.equal(runtime.walkableCells, 8);
  assert.equal(runtime.reachableCells, 8);
  assert.equal(runtime.availableStations, 8);
  assert.equal(runtime.reachableStations, 8);
  assert.ok(runtime.cells.every(c => c.available === true && c.preferencePenalty === 0 || c.preferencePenalty === 2));
  // One rock blocks terrain and station availability without changing definition or mapped count.
  const blocked = cells[2];
  sim.grid[blocked.gz * sim.GRID_W + blocked.gx].type = 'rock';
  const blockedFacts = p.facts(b, 'worker', {from: v});
  const blockedRuntime = p.runtime(b, v, 'worker');
  assert.equal(blockedFacts.hasAccessDef, true);
  assert.equal(blockedFacts.validCells, 8);
  assert.equal(blockedFacts.walkableCells, 7);
  assert.equal(blockedFacts.reachableCells, 7);
  assert.equal(blockedRuntime.availableStations, 7);
  assert.equal(blockedRuntime.reachableStations, 7);
  assert.equal(blockedFacts.cells.find(c => key(c) === key(blocked)).blockedReason, 'rock');
  const txt = p.previewText(blockedFacts);
  assert.ok(txt.includes('入口 7/8 格可走') && txt.includes('用途') && txt.includes('原料') && txt.includes('产出') && txt.includes('工人'));
  assert.ok(txt.includes('备用面偏好 +2'));
  assert.ok(txt.includes('阻挡 岩石 1'));
  assert.equal(p.hasDef('mill'), true);
  assert.equal(p.hasDef('granary'), false);
  pass('hasAccessDef/valid/walkable/reachable/availableStation are separate facts');
}

// BA7: GameAPI explain exposes the same facts for placed and positioned buildings without mixing definition with validity.
{
  const {sim, api, p} = fresh();
  const b = seedMill(sim, api);
  const placed = api.explain({buildingId: b.id}).building;
  assert.equal(placed.accessFacts.hasAccessDef, true);
  assert.equal(placed.accessFacts.validCells, 8);
  assert.equal(placed.accessFacts.walkableCells, 8);
  assert.equal(placed.accessFacts.reachableCells, null, 'placed explain without an origin does not guess reachability');
  assert.equal(placed.accessRuntime.availableStations, 8);
  assert.equal('availableStations' in placed.accessFacts, false);
  const spot = api.sites('mill', 1)[0];
  assert.ok(spot);
  const positioned = api.explain({building: 'mill', x: spot[0], z: spot[1], rot: 0}).building;
  assert.equal(positioned.hasAccessDef, true);
  assert.equal(positioned.accessFacts.hasAccessDef, true);
  assert.equal(positioned.accessFacts.validCells, 8);
  assert.ok(positioned.accessFacts.cells.every(c => c.preferencePenalty === 0 || c.preferencePenalty === 2));
  assert.equal(api.explain({building: 'granary'}).building.hasAccessDef, false);
  const gspot = api.sites('granary', 1)[0];
  assert.ok(gspot);
  sim.seedBuild('granary', ...gspot);
  const g = sim.buildings.filter(x => x.type === 'granary').at(-1);
  const ignored = api.explain({buildingId: g.id}).building;
  assert.equal(ignored.accessFacts.hasAccessDef, false);
  assert.equal(ignored.accessFacts.validCells, 0);
  assert.equal(p.previewText(ignored.accessFacts), '');
  pass('GameAPI explain exposes accessFacts/accessRuntime and keeps undeclared legacy buildings explicit');
}
console.log(`BUILDING-ACCESS-CONTRACTS ${checks}/${checks}`);
