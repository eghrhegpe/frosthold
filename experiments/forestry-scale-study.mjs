// Research-only scale study for Frosthold forestry: larger maps/radii, token removal, yield 1/2/3,
// and normal hauling/replanting over multiple oak maturity cycles. Never edits src/ or built HTML.
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';
import { makeStudyPatch } from './forestry-district-study.mjs';

const SEASON = 90, DT = 0.05;
const TRAVEL_STATES = ['toWork', 'return', 'toPickup', 'toSupply', 'toSite', 'toBuild', 'toRock', 'toRoad', 'toDeposit', 'toStore'];

const RADIUS = {
  R0: { forestry: 4.8, gather: 4.5 },
  R7: { forestry: 7, gather: 7 },
  R10: { forestry: 10, gather: 10 },
  R15: { forestry: 15, gather: 15 },
  Rfull: { forestry: 40, gather: 40 },
};

export function parseArm(id) {
  const m = /^R(full|\d+)-([TN])(?:-Y([123]))?$/.exec(id);
  if (!m) throw new Error('unknown scale arm id: ' + id);
  const rk = 'R' + m[1];
  if (!RADIUS[rk]) throw new Error('unknown radius key: ' + rk);
  return {
    id, forestry: RADIUS[rk].forestry, gather: RADIUS[rk].gather,
    ratedLumber: null, ratedGather: null, sharedEco: false,
    noTokens: m[2] === 'N', woodYield: m[3] ? Number(m[3]) : 1,
  };
}

function mustReplaceOnce(s, find, repl) {
  const p = s.split(find);
  if (p.length !== 2) throw new Error(`patch anchor count ${p.length - 1}: ${find.slice(0, 80)}`);
  return p.join(repl);
}

const EXPOSE = `globalThis.__experimentProbe = {
 counters: () => ({ cuts: __study.cuts, wood: __study.wood, plants: __study.plants, cutsByHut: {...__study.cutsByHut}, woodByHut: {...__study.woodByHut}, lastCutAt: __study.lastCutAt, lastPlantAt: __study.lastPlantAt }),
 matureIds: b => Array.from(forestRangeTreeIds(b)).filter(id => { const p=treePositions[id]; return p && p.cell!==undefined && !removedForest.has(id) && !stumps.has(id); }),
 forageIds: b => { try { return Array.from(forageRangeIds(b)); } catch (e) { return []; } },
 treeInfo: id => { const p=treePositions[id]; return p ? ({cell:p.cell,type:p.type,species:p.species}) : null; },
};`;

export function bootScale(arm, seed, mapSize = 36) {
  const base = makeStudyPatch(arm, { isolateOutput: false });
  const search = mapSize === 22 ? undefined : `?new=1&seed=${seed}&size=${mapSize}&tutorial=0`;
  return bootGame(seed, {
    tutorial: false,
    ...(search ? { search } : {}),
    sourcePatch: (source) => {
      let s = base(source);
      if (arm.noTokens) {
        s = mustReplaceOnce(s,
          'function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b))){',
          'function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b))){ return 9999;');
        s = mustReplaceOnce(s, 'function forestCutTokensPreview(b){\n', 'function forestCutTokensPreview(b){\n return 9999;\n');
      }
      return s;
    },
    experimentPatch: EXPOSE,
  });
}

function freeCellsNear(sim, centers, count, minD = 2.2, maxD = 4.5) {
  const cells = [];
  for (const t of sim.grid) {
    if (!t || t.build || t.type === 'water' || t.type === 'rock' || t.road) continue;
    const d = Math.min(...centers.map(c => Math.hypot(t.wx - c.x, t.wz - c.z)));
    if (d >= minD && d <= maxD) cells.push({ x: t.wx, z: t.wz, d });
  }
  cells.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
  return cells.slice(0, count);
}

function resetVillagers(sim) {
  for (const v of sim.villagers) {
    v.job = null; v.state = 'idle'; v.path = []; v.retryAt = 1e9; v.readyAt = 1e9;
    v.post = null; v.farmPost = null; v.wandering = false; v.treeId = null; v.planting = false;
    v.carry = null; v.carryAmount = 0; v.carryLeather = 0; v.wait = 0;
    if (v.cargo) v.cargo.visible = false;
    delete v.__quotaBlockedAt; delete v.__reserveBlockedAt; delete v.workCycleBasis;
  }
}

function activatePlacements(sim, placements) {
  const total = placements.reduce((n, p) => n + p.count, 0);
  while (sim.villagers.length < total) sim.spawnVillager();
  resetVillagers(sim);
  const workers = [];
  let idx = 0;
  for (const pl of placements) {
    const spots = freeCellsNear(sim, [{ x: pl.x, z: pl.z }], pl.count);
    while (spots.length < pl.count) spots.push({ x: pl.x + 2.4 + spots.length * 0.2, z: pl.z + 2.4 });
    for (let k = 0; k < pl.count; k++, idx++) {
      const v = sim.villagers[idx], spot = spots[k];
      v.readyAt = 0; v.retryAt = 0; v.state = 'idle'; v.job = null; v.path = [];
      v.x = spot.x; v.z = spot.z; v.tx = spot.x; v.tz = spot.z; v.wait = 0; v.wandering = false;
      v.health = 100; v.happiness = 100;
      workers.push(v);
    }
  }
  return workers;
}

function groundWood(sim) {
  return +Number((sim.groundLots || []).filter(l => l.kind === 'wood').reduce((n, l) => n + (Number(l.amount) || 0), 0)).toFixed(3);
}
function groundFood(sim) {
  const kinds = new Set(['food', 'hunter', 'rawGrain', 'fruit', 'flour']);
  return +Number((sim.groundLots || []).filter(l => kinds.has(l.kind)).reduce((n, l) => n + (Number(l.amount) || 0), 0)).toFixed(3);
}
function countForestCells(sim) {
  let n = 0; for (const t of sim.grid) if (t && t.type === 'forest') n++; return n;
}
function treeTotals(sim) {
  const recs = sim.treeRecords || [];
  let mature = 0, sapling = 0, stump = 0;
  for (const r of recs) { if (r.state === 'mature') mature++; else if (r.state === 'sapling') sapling++; else if (r.state === 'stump') stump++; }
  return { records: recs.length, mature, sapling, stump };
}
function roundObj(o) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +Number(v).toFixed(2)])); }

export function setupNormalWorld(sim, { site, stopAt = null, plant = true, tools = 20, food = 200, firewood = 200 } = {}) {
  for (const b of sim.buildings) { b.active = false; b.workers = []; b.deliveryWorkers = []; }
  const hall = sim.buildings.find(b => b.type === 'hall');
  if (hall) { hall.active = true; hall.staffLimit = 0; hall.workers = []; hall.deliveryWorkers = []; }
  sim.seedBuild('lumber', site.x, site.z);
  const hut = sim.buildings.at(-1);
  hut.active = true; hut.progress = 1; hut.staffLimit = 2; hut.stopAt = stopAt;
  hut.forestCut = true; hut.forestPlant = plant; hut.plantSpecies = 'oak';
  hut.workers = []; hut.deliveryWorkers = []; hut.removed = false;
  delete hut.forestCutTokens; delete hut.forestCutClock;
  Object.assign(sim.resources, { wood: 0, food, firewood, stone: 300, flour: 0, ore: 0, tools, toolWear: 0, health: 100, happiness: 100, leather: 0, clothes: 0 });
  sim.raidTimer = 1e9;
  return { hall, hut };
}

function buildSeasonSnapshot(sim, { hut, hall, season, stats, cap0 }) {
  const c = sim.experimentProbe.counters();
  const tt = treeTotals(sim);
  const capNow = sim.forageRangeStats({ x: hut.x, z: hut.z }).seasonCapacity;
  return {
    season, time: +sim.gameTime.toFixed(2),
    woodStored: +Number(sim.resources.wood || 0).toFixed(2), woodGround: groundWood(sim), woodProduced: c.wood,
    cuts: c.cuts, plants: c.plants, lastCutAt: c.lastCutAt == null ? null : +Number(c.lastCutAt).toFixed(2), lastPlantAt: c.lastPlantAt == null ? null : +Number(c.lastPlantAt).toFixed(2),
    matureInHut: sim.forestMatureIn(hut), matureGlobal: tt.mature, saplingsGlobal: tt.sapling, stumpsGlobal: tt.stump,
    forestCellsGlobal: countForestCells(sim), forageRefCapacity: +Number(capNow).toFixed(2), forageRefLoss: +(cap0 - capNow).toFixed(2),
    tools: +Number(sim.resources.tools || 0).toFixed(2), toolWear: +Number(sim.resources.toolWear || 0).toFixed(2),
    food: +Number(sim.resources.food || 0).toFixed(1), firewood: +Number(sim.resources.firewood || 0).toFixed(1),
    cutTokens: hut.forestCutTokens == null ? null : +Number(hut.forestCutTokens).toFixed(2),
    workerSeconds: roundObj(stats),
  };
}

export function runScaleLumber({ armId, seed = 7, mapSize = 36, site = { x: 8, z: -8 }, duration = 1440, dt = 0.05, food = 200, stopAt = null, drainPerSeason = 0 } = {}) {
  const arm = parseArm(armId);
  const { sim } = bootScale(arm, seed, mapSize);
  const { hall, hut } = setupNormalWorld(sim, { site, stopAt, plant: true, food });
  const workers = activatePlacements(sim, [
    { x: site.x, z: site.z, count: 2 },
    { x: hall?.x ?? 0, z: hall?.z ?? 0, count: 3 },
  ]);
  const posts = new Set(workers.slice(0, 2));
  const haulers = new Set(workers.slice(2));
  sim.setSeasonForWorkTest(0); sim.setSeasonTimeForWorkTest(0); sim.setTimeForWorkTest(0);
  const cap0 = sim.forageRangeStats({ x: site.x, z: site.z }).seasonCapacity;
  const mature0 = sim.forestMatureIn(hut);
  const totals0 = treeTotals(sim);
  const stats = {
    postCutWork: 0, postPlantWork: 0, postOtherWork: 0, postTravel: 0, postIdleOrWait: 0, postOther: 0,
    haulWork: 0, haulTravel: 0, haulIdleOrWait: 0, haulOther: 0,
  };
  const seasons = [];
  let lastCompleted = 0;
  let drained = 0;
  const steps = Math.round(duration / dt);
  for (let i = 0; i < steps; i++) {
    sim.stepWorld(dt);
    if (drainPerSeason > 0) {
      const d = Math.min(Number(sim.resources.wood) || 0, drainPerSeason * dt / SEASON);
      sim.resources.wood = Math.max(0, (Number(sim.resources.wood) || 0) - d);
      drained += d;
    }
    for (const v of workers) {
      const isPost = posts.has(v);
      if (v.state === 'working' && v.job === hut) {
        if (isPost) { if (v.planting) stats.postPlantWork += dt; else stats.postCutWork += dt; }
        else stats.haulOther += dt;
      } else if (v.state === 'working' && v.job) {
        if (isPost) stats.postOtherWork += dt; else stats.haulWork += dt;
      } else if (TRAVEL_STATES.includes(v.state)) {
        if (isPost) stats.postTravel += dt; else stats.haulTravel += dt;
      } else if (v.state === 'idle') {
        if (isPost) stats.postIdleOrWait += dt; else stats.haulIdleOrWait += dt;
      } else {
        if (isPost) stats.postOther += dt; else stats.haulOther += dt;
      }
    }
    const sNo = Math.floor((sim.gameTime + 1e-9) / SEASON);
    while (lastCompleted < sNo && seasons.length < 40) {
      lastCompleted++;
      seasons.push(buildSeasonSnapshot(sim, { hut, hall, season: lastCompleted, stats, cap0 }));
    }
  }
  const final = buildSeasonSnapshot(sim, { hut, hall, season: null, stats, cap0 });
  final.gameTime = +sim.gameTime.toFixed(2);
  final.seasonIndex = sim.seasonIndex;
  final.mature0 = mature0; final.treeTotals0 = totals0;
  final.workerStates = workers.map(v => ({ state: v.state, job: v.job?.type ?? null, planting: !!v.planting }));
  final.cutsByHut = sim.experimentProbe.counters().cutsByHut;
  final.woodByHut = sim.experimentProbe.counters().woodByHut;
  final.drainedWood = +drained.toFixed(2);
  return {
    armId, arm, seed, mapSize, site, duration, dt, stopAt, drainPerSeason,
    initial: { matureInHut: mature0, treeTotals: totals0, forestCells: countForestCells(sim), forageRefCapacity: +cap0.toFixed(2) },
    seasons, final,
  };
}

// ---------- 36x36 district fixture ----------
function tileKey(t, size) { return t.z * size + t.x; }

export function tryBuildDistrict(sim, hub, size = 36, maxDist = 8, types = ['lumber', 'gather', 'gather', 'hunter', 'house'], roadCount = 8) {
  const before = new Map(); for (const t of sim.grid) if (t) before.set(tileKey(t, size), t.type);
  const baseHub = { gather: sim.forageRangeStats({ x: hub.x, z: hub.z }), mature: sim.forestMatureIn({ x: hub.x, z: hub.z }) };
  const placed = [];
  const lim = Math.ceil(size / 2);
  for (const type of types) {
    const cand = [];
    for (let z = -lim; z <= lim; z++) for (let x = -lim; x <= lim; x++) {
      if (!sim.canPlace(type, x, z, 0)) continue;
      const d = Math.hypot(x - hub.x, z - hub.z);
      if (d <= maxDist) cand.push({ x, z, d });
    }
    cand.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
    if (!cand.length) return null;
    const c = cand[0]; sim.seedBuild(type, c.x, c.z);
    const b = sim.buildings.at(-1); if (!b || b.type !== type) return null;
    placed.push(b);
  }
  const woodWas = sim.resources.wood; sim.resources.wood = Math.max(1000, woodWas || 0);
  const roads = []; const roadCand = [];
  for (const t of sim.grid) {
    if (!t || t.build || t.road || t.type === 'water' || t.type === 'rock') continue;
    const d = Math.hypot(t.wx - hub.x, t.wz - hub.z);
    if (d <= maxDist) roadCand.push({ t, d });
  }
  roadCand.sort((a, b) => a.d - b.d || tileKey(a.t, size) - tileKey(b.t, size));
  for (const { t } of roadCand) {
    if (roads.length >= roadCount) break;
    if (t.build || t.road) continue;
    try { const r = sim.pave([t], true); if (r && t.road) roads.push({ i: tileKey(t, size), x: t.wx, z: t.wz }); } catch (e) { /* next */ }
  }
  sim.resources.wood = woodWas;
  if (roads.length < roadCount) return null;
  const occupied = new Set();
  for (const b of placed) for (const t of sim.footprintCells(b.type, b.x, b.z, 0)) if (t) occupied.add(tileKey(t, size));
  for (const r of roads) occupied.add(r.i);
  let occupiedForestCells = 0; for (const i of occupied) if (before.get(i) === 'forest') occupiedForestCells++;
  const afterHub = { gather: sim.forageRangeStats({ x: hub.x, z: hub.z }), mature: sim.forestMatureIn({ x: hub.x, z: hub.z }) };
  const gatherStats = [], matureStats = [];
  for (const b of placed) {
    if (b.type === 'gather') gatherStats.push({ id: b.id, x: b.x, z: b.z, ...sim.forageRangeStats(b) });
    if (b.type === 'lumber') matureStats.push({ id: b.id, x: b.x, z: b.z, mature: sim.forestMatureIn(b) });
  }
  return { hub, placements: placed.map(b => ({ type: b.type, x: b.x, z: b.z })), roads, occupiedCells: occupied.size, occupiedForestCells,
    beforeHub: baseHub, afterHub, gatherStats, matureStats };
}

function findDistrictLayout(armId, seed, hub, size = 36) {
  const { sim } = bootScale(parseArm(armId), seed, size);
  sim.resources.wood = 1000;
  const layout = tryBuildDistrict(sim, hub, size);
  return layout;
}

function rebuildDistrict(sim, layout, size = 36) {
  sim.resources.wood = Math.max(1000, sim.resources.wood || 0);
  for (const p of layout.placements) sim.seedBuild(p.type, p.x, p.z);
  for (const r of layout.roads) { const t = sim.grid[r.i]; if (t && !t.build && !t.road) sim.pave([t], true); }
  return sim.buildings.slice(-layout.placements.length);
}

export function districtStatic(armId, seed = 7, mapSize = 36, hub = { x: 8, z: -8 }, layout = null) {
  const arm = parseArm(armId);
  const { sim } = bootScale(arm, seed, mapSize);
  sim.resources.wood = 1000;
  const beforeHub = { gather: sim.forageRangeStats({ x: hub.x, z: hub.z }), mature: sim.forestMatureIn({ x: hub.x, z: hub.z }) };
  let lay = layout;
  const built = lay ? rebuildDistrict(sim, lay, mapSize) : null;
  if (!lay) throw new Error('layout required for deterministic district static rebuild');
  const afterHub = { gather: sim.forageRangeStats({ x: hub.x, z: hub.z }), mature: sim.forestMatureIn({ x: hub.x, z: hub.z }) };
  const gatherStats = [], matureStats = [];
  for (const b of built) {
    if (b.type === 'gather') gatherStats.push({ type: b.type, x: b.x, z: b.z, ...sim.forageRangeStats(b) });
    if (b.type === 'lumber') matureStats.push({ type: b.type, x: b.x, z: b.z, mature: sim.forestMatureIn(b) });
  }
  return { armId, seed, mapSize, layout: { hub, occupiedCells: lay.occupiedCells, occupiedForestCells: lay.occupiedForestCells, roads: lay.roads.length },
    beforeHub, afterHub, gatherStats, matureStats };
}

export function runScaleDistrict({ armId, seed = 7, mapSize = 36, layout, hub = { x: 8, z: -8 }, duration = 1440, dt = 0.05, food = 150, haulers = 3 } = {}) {
  const arm = parseArm(armId);
  const { sim } = bootScale(arm, seed, mapSize);
  for (const b of sim.buildings) { b.active = false; b.workers = []; b.deliveryWorkers = []; }
  const hall = sim.buildings.find(b => b.type === 'hall');
  if (hall) { hall.active = true; hall.staffLimit = 0; hall.workers = []; hall.deliveryWorkers = []; }
  const built = rebuildDistrict(sim, layout, mapSize);
  const lumber = built.find(b => b.type === 'lumber');
  const gathers = built.filter(b => b.type === 'gather');
  for (const b of built) { b.active = false; b.progress = 1; b.staffLimit = 0; b.workers = []; b.deliveryWorkers = []; }
  lumber.active = true; lumber.staffLimit = 2; lumber.stopAt = null; lumber.forestCut = true; lumber.forestPlant = true; lumber.plantSpecies = 'oak'; delete lumber.forestCutTokens; delete lumber.forestCutClock;
  for (const g of gathers) { g.active = true; g.staffLimit = 2; g.stopAt = null; }
  Object.assign(sim.resources, { wood: 0, food, firewood: 200, stone: 300, flour: 0, ore: 0, tools: 20, toolWear: 0, health: 100, happiness: 100, leather: 0, clothes: 0 });
  sim.raidTimer = 1e9;
  const placements = [
    { x: lumber.x, z: lumber.z, count: 2 },
    ...gathers.map(g => ({ x: g.x, z: g.z, count: 2 })),
    { x: hall?.x ?? 0, z: hall?.z ?? 0, count: haulers },
  ];
  const workers = activatePlacements(sim, placements);
  const postSet = new Set(workers.slice(0, 2));
  const roleOf = new Map();
  workers.slice(0, 2).forEach(v => roleOf.set(v, 'post'));
  workers.slice(2, 6).forEach(v => roleOf.set(v, 'gather'));
  workers.slice(6).forEach(v => roleOf.set(v, 'haul'));
  const gatherSet = new Set(gathers);
  sim.setSeasonForWorkTest(0); sim.setSeasonTimeForWorkTest(0); sim.setTimeForWorkTest(0);
  const mature0 = sim.forestMatureIn(lumber);
  const trees0 = treeTotals(sim);
  const stats = { postCutWork: 0, postPlantWork: 0, postTravel: 0, postIdleOrWait: 0, gatherWork: 0, gatherTravel: 0, gatherIdleOrWait: 0, haulWork: 0, haulTravel: 0, haulIdleOrWait: 0, other: 0 };
  const seasons = [];
  let lastCompleted = 0;
  let usedClosed = 0;
  const stateKey = () => sim.forageSeasonState().key;
  const sumUsed = () => Object.values(sim.forageSeasonState().used || {}).reduce((n, x) => n + (Number(x) || 0), 0);
  const steps = Math.round(duration / dt);
  for (let i = 0; i < steps; i++) {
    const keyBefore = stateKey();
    const usedBefore = sumUsed();
    sim.stepWorld(dt);
    const keyAfter = stateKey();
    if (keyAfter !== keyBefore) usedClosed += usedBefore;
    const usedTotalNow = () => usedClosed + sumUsed();
    for (const v of workers) {
      const role = roleOf.get(v);
      if (role === 'post') {
        if (v.state === 'working' && v.job === lumber) { if (v.planting) stats.postPlantWork += dt; else stats.postCutWork += dt; }
        else if (TRAVEL_STATES.includes(v.state)) stats.postTravel += dt;
        else if (v.state === 'idle') stats.postIdleOrWait += dt;
        else stats.other += dt;
      } else if (role === 'gather') {
        if (v.state === 'working' && gatherSet.has(v.job)) stats.gatherWork += dt;
        else if (TRAVEL_STATES.includes(v.state)) stats.gatherTravel += dt;
        else if (v.state === 'idle') stats.gatherIdleOrWait += dt;
        else stats.other += dt;
      } else {
        if (v.state === 'working') stats.haulWork += dt;
        else if (TRAVEL_STATES.includes(v.state)) stats.haulTravel += dt;
        else if (v.state === 'idle') stats.haulIdleOrWait += dt;
        else stats.other += dt;
      }
    }
    const sNo = Math.floor((sim.gameTime + 1e-9) / SEASON);
    while (lastCompleted < sNo && seasons.length < 40) {
      lastCompleted++;
      const c = sim.experimentProbe.counters(); const tt = treeTotals(sim);
      const used = usedTotalNow();
      seasons.push({
        season: lastCompleted, time: +sim.gameTime.toFixed(2),
        woodStored: +Number(sim.resources.wood || 0).toFixed(2), woodGround: groundWood(sim), woodProduced: c.wood, cuts: c.cuts, plants: c.plants,
        foodStored: +Number(sim.resources.food || 0).toFixed(1), foodGround: groundFood(sim),
        gatherUsedCumulative: +used.toFixed(2),
        matureInLumber: sim.forestMatureIn(lumber), matureGlobal: tt.mature, saplingsGlobal: tt.sapling, stumpsGlobal: tt.stump,
        gatherHuts: gathers.map(g => ({ x: g.x, z: g.z, remaining: +Number(sim.forageRangeStats(g).seasonRemaining).toFixed(2), capacity: +Number(sim.forageRangeStats(g).seasonCapacity).toFixed(2) })),
        tools: +Number(sim.resources.tools || 0).toFixed(2), toolWear: +Number(sim.resources.toolWear || 0).toFixed(2),
        workerSeconds: roundObj(stats),
      });
    }
  }
  const c = sim.experimentProbe.counters(); const tt = treeTotals(sim);
  const used = usedClosed + Object.values(sim.forageSeasonState().used || {}).reduce((n, x) => n + (Number(x) || 0), 0);
  const final = {
    gameTime: +sim.gameTime.toFixed(2), woodStored: +Number(sim.resources.wood || 0).toFixed(2), woodGround: groundWood(sim), woodProduced: c.wood, cuts: c.cuts, plants: c.plants,
    foodStored: +Number(sim.resources.food || 0).toFixed(1), foodGround: groundFood(sim), gatherUsedCumulative: +used.toFixed(2),
    matureInLumber: sim.forestMatureIn(lumber), mature0, matureGlobal: tt.mature, matureGlobal0: trees0.mature, saplingsGlobal: tt.sapling, stumpsGlobal: tt.stump,
    gatherHuts: gathers.map(g => ({ x: g.x, z: g.z, remaining: +Number(sim.forageRangeStats(g).seasonRemaining).toFixed(2), capacity: +Number(sim.forageRangeStats(g).seasonCapacity).toFixed(2) })),
    tools: +Number(sim.resources.tools || 0).toFixed(2), toolWear: +Number(sim.resources.toolWear || 0).toFixed(2), food: +Number(sim.resources.food || 0).toFixed(1),
    workerSeconds: roundObj(stats), workerCount: workers.length,
  };
  return { armId, arm, seed, mapSize, hub, duration, dt, layoutInfo: { occupiedCells: layout.occupiedCells, occupiedForestCells: layout.occupiedForestCells, placements: layout.placements, roads: layout.roads.length }, initial: { matureInLumber: mature0, treeTotals: trees0 }, seasons, final };
}

// ---------- CLI ----------
function parseArgs(argv) {
  const a = { mode: 'rotation', out: '/tmp/forestry-scale.json', seed: 7, map: 36, duration: 1440, dt: 0.05, food: 200, stopAt: null, drain: 0, site: { x: 8, z: -8 }, arms: ['R0-N', 'R7-N', 'R10-N', 'R15-N', 'Rfull-N'] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (k === '--mode') { a.mode = v; i++; }
    else if (k === '--out') { a.out = v; i++; }
    else if (k === '--seed') { a.seed = Number(v); i++; }
    else if (k === '--map') { a.map = Number(v); i++; }
    else if (k === '--duration') { a.duration = Number(v); i++; }
    else if (k === '--dt') { a.dt = Number(v); i++; }
    else if (k === '--food') { a.food = Number(v); i++; }
    else if (k === '--site') { const p = v.split(',').map(Number); a.site = { x: p[0], z: p[1] }; i++; }
    else if (k === '--arms') { a.arms = v.split(',').map(s => s.trim()).filter(Boolean); i++; }
    else if (k === '--seeds') { a.seeds = v.split(',').map(Number); i++; }
    else if (k === '--sizes') { a.sizes = v.split(',').map(Number); i++; }
    else if (k === '--seedCount') { a.seedCount = Number(v); i++; }
    else if (k === '--districtProd') { a.districtProd = true; }
    else if (k === '--haulers') { a.haulers = Number(v); i++; }
    else if (k === '--drain') { a.drain = Number(v); i++; }
    else if (k === '--stopAt') { a.stopAt = Number(v); i++; }
  }
  return a;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const rows = [];
  if (args.mode === 'census') {
    const sizes = args.sizes || [22, 36];
    const seeds = args.seeds || Array.from({ length: args.seedCount || 10 }, (_, i) => i + 1);
    for (const size of sizes) for (const seed of seeds) {
      const { sim } = bootGame(seed, { tutorial: false, ...(size === 22 ? {} : { search: `?new=1&seed=${seed}&size=${size}&tutorial=0` }) });
      const types = { forest: 0, grass: 0, water: 0, rock: 0 };
      for (const t of sim.grid) if (t && types[t.type] != null) types[t.type]++;
      const tt = treeTotals(sim);
      let canLumber = 0, canGather = 0;
      const lim = Math.ceil(size / 2);
      for (let z = -lim; z <= lim; z++) for (let x = -lim; x <= lim; x++) {
        if (sim.canPlace('lumber', x, z, 0)) canLumber++;
        if (sim.canPlace('gather', x, z, 0)) canGather++;
      }
      rows.push({ size, seed, grid: sim.grid.length, ...types, ...tt, canLumber, canGather });
      console.error(`census ${size} s${seed} forest=${types.forest} trees=${tt.mature+tt.sapling} canL=${canLumber} canG=${canGather}`);
    }
  } else if (args.mode === 'rotation') {
    for (const armId of args.arms) {
      try {
        const r = runScaleLumber({ armId, seed: args.seed, mapSize: args.map, site: args.site, duration: args.duration, dt: args.dt, food: args.food, stopAt: args.stopAt, drainPerSeason: args.drain });
        rows.push(r);
        const s = r.seasons;
        const last = s.at(-1);
        const avgLast8 = (arr) => { const x = s.slice(Math.max(0, s.length - 8)); return (x.reduce((n, q) => n + q.woodProduced, 0) / Math.max(1, x.length)).toFixed(2); };
        console.error(`${armId} s${args.seed} ${args.map}x${args.map} seasons=${s.length} final wood=${r.final.woodProduced} cuts=${r.final.cuts} plants=${r.final.plants} M=${r.final.matureInHut} drained=${r.final.drainedWood ?? 0} saplings=${r.final.saplingsGlobal} matureG=${r.initial.treeTotals.mature}->${r.final.matureGlobal} F=${r.initial.forageRefCapacity}->${r.final.forageRefCapacity} tools=${r.final.tools}/${r.final.toolWear} food=${r.final.food} postWork(cut/plant/travel/idle)=${last.workerSeconds.postCutWork}/${last.workerSeconds.postPlantWork}/${last.workerSeconds.postTravel}/${last.workerSeconds.postIdleOrWait} haul(idle/travel)=${last.workerSeconds.haulIdleOrWait}/${last.workerSeconds.haulTravel}`);
      } catch (e) { console.error('ERR', armId, e.stack); rows.push({ armId, error: String(e.stack || e) }); }
    }
  } else if (args.mode === 'district') {
    const hub = args.site;
    const layout = findDistrictLayout(args.arms[0], args.seed, hub, args.map);
    if (!layout) throw new Error('no district layout found around hub ' + JSON.stringify(hub));
    rows.push({ kind: 'layout', seed: args.seed, map: args.map, hub, ...layout });
    console.error(`layout hub ${hub.x},${hub.z} occ=${layout.occupiedCells} forestOcc=${layout.occupiedForestCells} placements=${layout.placements.map(p => p.type + '@' + p.x + ',' + p.z).join(' ')} roads=${layout.roads.length}`);
    for (const armId of args.arms) {
      try {
        const st = districtStatic(armId, args.seed, args.map, hub, layout);
        rows.push(st);
        console.error(`static ${armId} G ${st.beforeHub.gather.seasonCapacity}->${st.afterHub.gather.seasonCapacity} M ${st.beforeHub.mature}->${st.afterHub.mature} hutsG=${st.gatherStats.map(g => g.seasonCapacity).join('/')} hutM=${st.matureStats.map(m => m.mature).join('/')}`);
        if (args.districtProd) {
          const pr = runScaleDistrict({ armId, seed: args.seed, mapSize: args.map, layout, hub, duration: args.duration, dt: args.dt, food: args.food, haulers: args.haulers });
          rows.push(pr);
          const last = pr.seasons.at(-1);
          console.error(`prod ${armId} wood=${pr.final.woodProduced} cuts=${pr.final.cuts} plants=${pr.final.plants} food=${pr.final.foodStored} used=${pr.final.gatherUsedCumulative} Mlumber=${pr.initial.matureInLumber}->${pr.final.matureInLumber} matureG=${pr.initial.treeTotals.mature}->${pr.final.matureGlobal} foodLeft=${pr.final.food} workers=${pr.final.workerCount} postWork=${last.workerSeconds.postCutWork}/${last.workerSeconds.postPlantWork} gatherWork=${last.workerSeconds.gatherWork}/${last.workerSeconds.gatherIdleOrWait} gatherUsed=${pr.final.gatherUsedCumulative}`);
        }
      } catch (e) { console.error('ERR', armId, e.stack); rows.push({ armId, error: String(e.stack || e) }); }
    }
  } else {
    console.error('unknown mode', args.mode);
  }
  fs.writeFileSync(args.out, JSON.stringify({ generatedAt: new Date().toISOString(), mode: args.mode, args, rows }, null, 2));
  console.log(`wrote ${rows.length} rows -> ${args.out}`);
}
