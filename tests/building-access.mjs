// Production building-access contracts (short fixtures, no economy run).
// Run: node tests/building-access.mjs   (requires built frosthold-threejs.html)
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const PROBE = `
function __reachableApproachSorted(v,candidates,extraCostOf,site=null,accept=null){
 function passable(x,z){if(walkable(x,z))return true;if(!site||x<0||z<0||x>=GRID_W||z>=GRID_H)return false;const t=grid[z*GRID_W+x];return t.build===site&&t.type!=='rock'&&t.type!=='water';}
 const goals=new Map();
 for(const p of candidates){const gx=Math.floor(p.x+HALF_W),gz=Math.floor(p.z+HALF_H);if(!passable(gx,gz))continue;const t=grid[gz*GRID_W+gx];if(t)goals.set(gz*GRID_W+gx,{...p,x:t.wx,z:t.wz})}
 if(!goals.size)return null;
 const rawX=clamp(Math.floor(v.x+HALF_W),0,GRID_W-1),rawZ=clamp(Math.floor(v.z+HALF_H),0,GRID_H-1);
 const start=site&&passable(rawX,rawZ)?{x:rawX,z:rawZ}:nearestWalkableCell(rawX,rawZ);if(!start)return null;
 const key=(x,z)=>z*GRID_W+x,startKey=key(start.x,start.z),dist=new Map([[startKey,0]]),came=new Map(),open=[{x:start.x,z:start.z,g:0}],closed=new Set();
 const goalPath=n=>{const path=[{x:n.x-HALF_W+.5,z:n.z-HALF_H+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF_W+.5,z:cur.z-HALF_H+.5})}return path.reverse()};
 let best=null;
 while(open.length){
  open.sort((a,b)=>a.g-b.g);
  if(best&&open[0].g>best.score+1e-12)break;
  const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;closed.add(nk);
  if(goals.has(nk)){
   const t=goals.get(nk),ap={...t,path:goalPath(n),pathCost:dist.get(nk)};
   if(!accept||accept(ap)){
    if(!extraCostOf)return ap;
    const extra=Number(extraCostOf(ap));
    if(!Number.isFinite(extra)||extra<0)throw new RangeError('finite non-negative');
    const score=(Number(ap.pathCost)||0)+extra;
    if(!best||score<best.score-1e-12)best={ap,score};
   }
  }
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!passable(x,z)||closed.has(k))continue;const ng=n.g+(travelCost(grid[k]));if(ng<(dist.get(k)??Infinity)){dist.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng})}}
 }
 return best?best.ap:null;
}
globalThis.__experimentProbe = Object.assign(globalThis.__experimentProbe || {}, {
  cellsFor:(b,purpose)=>buildingAccessCells(b,purpose),
  rawCells:b=>buildingAccessRawCells(b),
  boundary:b=>buildingAccessBoundaryCells(b),
  facts:(b,purpose,opts)=>buildingAccessFacts(b,purpose,opts),
  runtime:(b,v,purpose)=>buildingAccessRuntimeFacts(b,v,purpose),
  previewText:facts=>buildingAccessPreviewText(facts),
  hasDef:b=>buildingAccessHasDef(b),
  blockReason:(x,z)=>walkBlockReason(x,z),
  walkable:(x,z)=>walkable(x,z),
  approach:(b,v,purpose)=>buildingApproach(b,v,purpose),
  legacy:(b,v)=>buildingLegacyApproach(b,v),
  reachable:(v,candidates,extra,site=null,accept=null)=>reachableApproach(v,candidates,site,accept,extra),
  reachableSorted:(v,candidates,extra,site=null,accept=null)=>__reachableApproachSorted(v,candidates,extra,site,accept),
  blockedGroups:b=>buildingAccessBlockedGroups(b),
  serviceAccess:b=>buildingServiceAccessDiagnostic(b),
  diagnose:()=>diagnoseWorldSpatialConflicts(),
  spatial:()=>worldSpatialDiagnostics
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
// BA8: facts blockedReason agrees with walkable on every terrain rule; heap reachableApproach is exact-sort equivalent.
{
  const {sim, api, p} = fresh();
  const b = seedMill(sim, api);
  const cells = p.boundary(b);
  const target = cells[0], k = target.gz * sim.GRID_W + target.gx, tile = sim.grid[k];
  Object.assign(tile, {type: 'grass', build: null, road: false, bridge: false, roadStone: false});
  const check = (expected, label) => {
    const f = p.facts(b, 'worker');
    const c = f.boundary.find(q => key(q) === key(target));
    assert.equal(c.blockedReason, expected, label + ' reason');
    assert.equal(c.walkable, expected === null, label + ' walkable');
    assert.equal(p.blockReason(target.gx, target.gz), expected || '', label + ' shared helper');
    assert.equal(p.walkable(target.gx, target.gz), expected === null, label + ' walkable() parity');
  };
  check(null, 'open grass');
  tile.type = 'water';
  check('water', 'water');
  tile.bridge = true;
  check(null, 'bridge over water');
  Object.assign(tile, {type: 'rock', bridge: false});
  check('rock', 'rock');
  Object.assign(tile, {type: 'grass', build: {type: 'granary', progress: 0, x: target.x, z: target.z, rot: 0}});
  check('occupied', 'unfinished building');
  Object.assign(tile, {build: null});
  // Exact-sort parity for multi-target Dijkstra with and without preferences on open + 36x36 maps.
  const compare = (host, label) => {
    const {sim: s, p: q} = host;
    const walk = s.grid.filter(t => q.walkable(t.x, t.z));
    assert.ok(walk.length > 20);
    let rng = 17;
    const next = n => ((rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) % n);
    for (let i = 0; i < 24; i++) {
      const v = {x: walk[next(walk.length)].wx, z: walk[next(walk.length)].wz};
      const candidates = [];
      for (let j = 0; j < 1 + next(6); j++) {
        const t = walk[next(walk.length)];
        candidates.push({x: t.wx, z: t.wz, tag: j, preferencePenalty: next(3) === 0 ? 2 : 0});
      }
      const a = q.reachable(v, candidates, c => c.preferencePenalty);
      const b2 = q.reachableSorted(v, candidates, c => c.preferencePenalty);
      assert.equal(JSON.stringify(a), JSON.stringify(b2), label + ' weighted parity ' + i);
      const c = q.reachable(v, candidates);
      const d = q.reachableSorted(v, candidates);
      assert.equal(JSON.stringify(c), JSON.stringify(d), label + ' plain parity ' + i);
    }
  };
  const site = b;
  const footprint = sim.footprintCells(site.type, site.x, site.z, site.rot).filter(Boolean).map(t => ({x: t.wx, z: t.wz, tag: 0, preferencePenalty: 0}));
  const walkSeed = sim.grid.filter(t => p.walkable(t.x, t.z));
  const vSeed = {x: walkSeed[3].wx, z: walkSeed[3].wz};
  const outside = walkSeed.slice(0, 6).map((t, j) => ({x: t.wx, z: t.wz, tag: j, preferencePenalty: j % 2}));
  const siteCases = [
    ['site-inside', footprint, null],
    ['site-mixed-accept', [...footprint.slice(0, 1), ...outside], c => c.tag % 2 === 1],
    ['site-mixed-weighted-accept', [...footprint.slice(0, 1), ...outside], c => c.preferencePenalty ? 3 : 0],
    ['accept-none', outside, () => false],
  ];
  for (const [label, candidates, extra] of siteCases) {
    const accept = label.includes('accept') ? (label === 'accept-none' ? () => false : c => c.tag % 2 === 1) : null;
    assert.equal(JSON.stringify(p.reachable(vSeed, candidates, extra, site, accept)), JSON.stringify(p.reachableSorted(vSeed, candidates, extra, site, accept)), 'site/accept parity ' + label);
  }
  compare({sim, p}, 'seed11');
  const big = bootGame(719, {tutorial: false, search: '?new=1&seed=719&w=36&h=36&tutorial=0', experimentPatch: PROBE});
  compare({sim: big.sim, p: big.sim.experimentProbe}, 'seed719-36x36');
  pass('blockedReason shares walkability truth and heap reachableApproach matches exact sorted reference');
}
{
  const {sim, api, p} = fresh();
  const spot = api.sites('house', sim.grid.length)[0];
  assert.ok(spot, 'house site');
  assert.ok(sim.placeBuilding('house', ...spot, true));
  const house = sim.buildings.filter(b => b.type === 'house').at(-1);
  house.progress = 1; house.materialsDelivered = house.materialsRequired; house.stage = 'complete';
  sim.invalidateWalkConnectivity('testHouse');
  const boundary = p.boundary(house);
  const open = boundary.filter(c => {
    const t = sim.grid[c.gz * sim.GRID_W + c.gx];
    return p.walkable(c.gx, c.gz) && t && !t.build && !t.road && sim.placeBlockReason('plot', c.x, c.z, 0) === '';
  });
  assert.ok(open.length >= 2, 'need two open boundary cells, got ' + open.length);
  const [c1, c2] = open;
  for (const c of boundary) {
    if (c.gx === c1.gx && c.gz === c1.gz) continue;
    if (c.gx === c2.gx && c.gz === c2.gz) continue;
    const t = sim.grid[c.gz * sim.GRID_W + c.gx];
    if (!t || t.build) continue;
    Object.assign(t, {type: 'water', road: false, roadSite: false, roadStone: false, bridge: false});
  }
  sim.invalidateWalkConnectivity('testWaterRing');
  sim.depotGuardState().sigA = -999; // test mutates tile types directly; force mask rebuild
  const G = sim.depotGuardState();
  const inVillage = c => G.comp[c.gz * sim.GRID_W + c.gx] === G.village;
  assert.ok(inVillage(c1) && inVillage(c2), 'both remaining doors reachable from hall');
  assert.equal(sim.placeBlockReason('plot', c1.x, c1.z, 0), '', 'blocking one of two doors is allowed');
  const t2 = sim.grid[c2.gz * sim.GRID_W + c2.gx];
  Object.assign(t2, {type: 'water', road: false, roadSite: false, roadStone: false, bridge: false});
  sim.invalidateWalkConnectivity('testLastDoorWater');
  sim.depotGuardState().sigA = -999;
  const why = sim.placeBlockReason('plot', c1.x, c1.z, 0);
  assert.ok(/入口|通行/.test(why), 'last door placement must be rejected, got: ' + why);
  // Replace the closed water door with a plot construction site. Only its
  // completion changes the physical walk lane; no footprint/road/terrain diff.
  Object.assign(t2,{type:'grass',road:false,roadSite:false,roadStone:false,bridge:false});
  sim.seedBuild('plot',c2.x,c2.z,0);
  const lane=sim.buildings.at(-1);lane.progress=.5;
  sim.invalidateWalkConnectivity('testClosedPlotLane');sim.depotGuardState().sigA=-999;
  assert.match(sim.placeBlockReason('plot',c1.x,c1.z,0),/入口|通行/);
  const sites=()=>api.sites('plot',sim.grid.length),has=rows=>rows.some(([x,z])=>x===Math.round(c1.x)&&z===Math.round(c1.z));
  const before=sites();assert.ok(!has(before));const count=api.siteCount('plot');
  lane.progress=1;sim.invalidateWalkConnectivity('testOpenPlotLane');sim.depotGuardState().sigA=-999;
  assert.equal(sim.placeBlockReason('plot',c1.x,c1.z,0),'');
  assert.ok(has(sites()),'warm site cache follows walkable completed plot');
  assert.equal(api.siteCount('plot'),count+1);
  pass('placement rejects sealing the last reachable approach of an existing building');
}
// BA10: historical sealed building gets explicit diagnostics + GameAPI blocker, layout untouched.
{
  const {sim, api, p} = fresh();
  const spot = api.sites('house', sim.grid.length)[0];
  assert.ok(spot, 'house site');
  assert.ok(sim.placeBuilding('house', ...spot, true));
  const house = sim.buildings.filter(b => b.type === 'house').at(-1);
  house.progress = 1; house.materialsDelivered = house.materialsRequired; house.stage = 'complete';
  sim.invalidateWalkConnectivity('testSealedHouse');
  const boundary = p.boundary(house);
  for (const c of boundary) {
    const t = sim.grid[c.gz * sim.GRID_W + c.gx];
    if (!t || t.build) continue;
    Object.assign(t, {type: 'water', road: false, roadSite: false, roadStone: false, bridge: false});
  }
  sim.invalidateWalkConnectivity('testSealAllDoors');
  sim.depotGuardState().sigA = -999;
  const before = {x: house.x, z: house.z, rot: house.rot, progress: house.progress};
  assert.equal(p.serviceAccess(house)?.blocked, true, 'fixture must leave no reachable entrance');
  const diag = p.diagnose();
  const item = diag.items.find(i => i.kind === 'building-access-blocked' && i.buildingIds.includes(house.id));
  assert.ok(item, 'spatial diagnostics should report building-access-blocked');
  assert.match(item.message, /入口被封死.*民居.*#\d+.*拆除或调整/);
  const explain = api.explain({buildingId: house.id});
  const blocker = explain.blockers.find(b => b.code === 'accessBlocked');
  assert.ok(blocker && /入口被封死.*拆除或调整/.test(blocker.text), 'GameAPI blocker explains blocked entrance');
  assert.deepEqual({x: house.x, z: house.z, rot: house.rot, progress: house.progress}, before, 'diagnostics must not move or rewrite the building');
  assert.ok(sim.buildings.includes(house), 'diagnostics must not auto-demolish the building');
  pass('historical sealed building is diagnosed with repair hint via spatial diagnostics + GameAPI blocker without moving layout');
}
// BA11: construction sites are protected from losing their last reachable entrance as well.
{
  const {sim, api, p} = fresh();
  const spot = api.sites('house', sim.grid.length)[0];
  assert.ok(spot, 'site spot');
  assert.ok(sim.placeBuilding('house', ...spot, true));
  const site = sim.buildings.filter(b => b.type === 'house').at(-1);
  assert.ok(site.progress < 1, 'fixture must remain a construction site');
  const boundary = p.boundary(site);
  const open = boundary.filter(c => {
    const t = sim.grid[c.gz * sim.GRID_W + c.gx];
    return p.walkable(c.gx, c.gz) && t && !t.build && !t.road && sim.placeBlockReason('plot', c.x, c.z, 0) === '';
  });
  assert.ok(open.length >= 2, 'need at least two open site entrances, got ' + open.length);
  const [c1, c2] = open;
  for (const c of boundary) {
    if ((c.gx === c1.gx && c.gz === c1.gz) || (c.gx === c2.gx && c.gz === c2.gz)) continue;
    const t = sim.grid[c.gz * sim.GRID_W + c.gx];
    if (!t || t.build) continue;
    Object.assign(t, {type: 'water', road: false, roadSite: false, roadStone: false, bridge: false});
  }
  sim.invalidateWalkConnectivity('testSiteRing');
  sim.depotGuardState().sigA = -999;
  assert.equal(sim.placeBlockReason('plot', c1.x, c1.z, 0), '', 'blocking one site door is allowed');
  const t2 = sim.grid[c2.gz * sim.GRID_W + c2.gx];
  Object.assign(t2, {type: 'water', road: false, roadSite: false, roadStone: false, bridge: false});
  sim.invalidateWalkConnectivity('testSiteLastDoor');
  sim.depotGuardState().sigA = -999;
  const why = sim.placeBlockReason('plot', c1.x, c1.z, 0);
  assert.ok(/入口|通行/.test(why), 'sealing the last entrance of a construction site must be rejected, got: ' + why);
  pass('placement rejects sealing the last reachable entrance of a construction site');
}
console.log(`BUILDING-ACCESS-CONTRACTS ${checks}/${checks}`);
