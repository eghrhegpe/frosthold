// Research-only study for the forest industry district proposal (A/B/C/D arms).
// Never modifies src/ or built HTML; all caps/shared eco/yield transforms live in sourcePatch.
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';

const DT = 0.05;
const SEASON = 90;
const DURATION = 89.9;
const HALL_STORAGE_SEED = 0; // unused placeholder

export const ARMS = Object.freeze({
  A: { label: 'A-current', forestry: 4.8, gather: 4.5, ratedLumber: null, ratedGather: null, sharedEco: false, woodYield: 1 },
  B: { label: 'B-expand', forestry: 7.0, gather: 6.0, ratedLumber: null, ratedGather: null, sharedEco: false, woodYield: 1 },
  C: { label: 'C-rated', forestry: 7.0, gather: 6.0, ratedLumber: 6, ratedGather: 16, sharedEco: true, woodYield: 1 },
  D: { label: 'D-rated-yield2', forestry: 7.0, gather: 6.0, ratedLumber: 6, ratedGather: 16, sharedEco: true, woodYield: 2 },
});

function mustReplace(source, find, replacement) {
  const parts = source.split(find);
  if (parts.length !== 2) throw new Error(`patch anchor must occur once, got ${parts.length - 1}: ${find.slice(0, 100)}`);
  return parts.join(replacement);
}

export function makeStudyPatch(arm, opts = {}) {
  const { forestry, gather, ratedLumber, ratedGather, sharedEco, woodYield } = arm;
  const isolateOutput = !!opts.isolateOutput;
  return (source) => {
    let s = `globalThis.__study = { cuts: 0, wood: 0, plants: 0, cutsByHut: {}, woodByHut: {}, lastCutAt: null, lastPlantAt: null, ignoreOutputBuffer: ${isolateOutput}, gatherCap: ${ratedGather == null ? 'null' : ratedGather}, ratedLumber: ${ratedLumber == null ? 'null' : ratedLumber}, sharedEco: ${!!sharedEco} };\n` + source;
    s = mustReplace(s, 'function buildingOutputFull(b) {\n', 'function buildingOutputFull(b) {\n if(globalThis.__study&&globalThis.__study.ignoreOutputBuffer)return false;\n');
    s = mustReplace(s, 'const FORESTRY_RADIUS=4.8;', `const FORESTRY_RADIUS=${forestry};`);
    s = mustReplace(s, 'const FOREST_FOOD_RADIUS=4.5;', `const FOREST_FOOD_RADIUS=${gather};`);
    s = mustReplace(s, 'function treeLumberYield(p){return 1}', `function treeLumberYield(p){return ${woodYield}}`);
    s = mustReplace(s, " dropGoods(v,b,'wood',1);return true;", ` globalThis.__study.cuts++;globalThis.__study.wood+=${woodYield};globalThis.__study.cutsByHut[b.id]=(globalThis.__study.cutsByHut[b.id]||0)+1;globalThis.__study.woodByHut[b.id]=(globalThis.__study.woodByHut[b.id]||0)+${woodYield};globalThis.__study.lastCutAt=gameTime;dropGoods(v,b,'wood',${woodYield});return true;`);
    s = mustReplace(s, ' stumps.delete(id);removedForest.add(id);saplings.set(id,dur);invalidateDispatchForestWork();', ' globalThis.__study.plants++;globalThis.__study.lastPlantAt=gameTime;stumps.delete(id);removedForest.add(id);saplings.set(id,dur);invalidateDispatchForestWork();');
    if (ratedGather != null) {
      s = mustReplace(s,
        "function forageTicket(b,v,limit=9){\n const state=forageSeasonState(),hut=b.x+','+b.z;\n return forageQuotaParts(forageRangeIds(b),state.used,limit).map(p=>({...p,hut,season:state.key}));\n}",
        "function forageTicket(b,v,limit=9){\n const state=forageSeasonState(),hut=b.x+','+b.z;\n if(globalThis.__study.gatherCap!=null)limit=Math.min(limit,Math.max(0,globalThis.__study.gatherCap-(Number(state.huts[hut])||0)));\n return forageQuotaParts(forageRangeIds(b),state.used,limit).map(p=>({...p,hut,season:state.key}));\n}");
      s = mustReplace(s,
        ' const state=forageSeasonState(),policy=foragePolicy();\n let cells=null;',
        " const state=forageSeasonState(),policy=foragePolicy();\n if(globalThis.__study.gatherCap!=null&&(Number(state.huts[b.x+','+b.z])||0)>=globalThis.__study.gatherCap-1e-7)return false;\n let cells=null;");
      s = mustReplace(s,
        '  const take=Math.min(part.amount,limit-taken,policy.perTreeSeasonYield-treeUsed,policy.perCellSeasonYield-cellUsed);',
        '  const __hutLeft=globalThis.__study.gatherCap==null?Infinity:Math.max(0,globalThis.__study.gatherCap-(Number(state.huts[part.hut])||0));\n  const take=Math.min(part.amount,limit-taken,policy.perTreeSeasonYield-treeUsed,policy.perCellSeasonYield-cellUsed,__hutLeft);');
    }
    if (ratedLumber != null || sharedEco) {
      const helpers = `
let __studyEcoTokens=0,__studyEcoClock=null,__studyEcoInit=false;
function __studyActiveLumberHuts(){
 const out=[];
 for(const h of buildings)if(h.type==='lumber'&&h.progress>=1&&h.active!==false&&forestOptions(h).cut)out.push(h);
 return out;
}
function __studyMatureUnionIds(){
 const ids=new Set();
 for(const h of __studyActiveLumberHuts()){
  for(const id of forestRangeTreeIds(h)){
   const p=treePositions[id];
   if(p&&p.cell!==undefined&&!removedForest.has(id)&&!stumps.has(id))ids.add(id);
  }
 }
 return ids;
}
function __studyEcoCap(){
 return Math.max(1,Number(p2.forestry.burst)||1)*Math.max(1,__studyActiveLumberHuts().length);
}
function __studyEcoSync(){
 if(!__studyEcoInit){__studyEcoInit=true;__studyEcoClock=gameTime;__studyEcoTokens=0;}
 const dt=Math.max(0,gameTime-(__studyEcoClock??gameTime));__studyEcoClock=gameTime;
 if(dt>0){const m=__studyMatureUnionIds().size;__studyEcoTokens=Math.min(__studyEcoCap(),__studyEcoTokens+dt*m/FOREST_REGROW_SECONDS);}
 return __studyEcoTokens;
}
function __studyEcoPreview(){
 if(!__studyEcoInit)return 0;
 const dt=Math.max(0,gameTime-(__studyEcoClock??gameTime));
 const m=__studyMatureUnionIds().size;
 return Math.min(__studyEcoCap(),__studyEcoTokens+dt*m/FOREST_REGROW_SECONDS);
}
function __studyEcoSpend(){__studyEcoSync();if(__studyEcoTokens>=1)__studyEcoTokens-=1;}
function __studyEcoInitHut(){__studyEcoSync();const burst=Math.max(1,Number(p2.forestry.burst)||1);__studyEcoTokens=Math.min(__studyEcoCap(),__studyEcoTokens+burst);}
`;
      s = mustReplace(s, 'function forestCutBudget(b,period=', helpers + 'function forestCutBudget(b,period=');
      if (ratedLumber != null) {
        s = mustReplace(s, 'function forestCutBudget(b,period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b))){', `function forestCutBudget(b,period=((p2.forestry.regrow||FOREST_REGROW_SECONDS)/6)/${ratedLumber}){`);
        s = mustReplace(s, ' if(!(b.forestCutTokens>=0)||b.forestCutClock==null){b.forestCutTokens=burst;b.forestCutClock=gameTime;}', ' if(!(b.forestCutTokens>=0)||b.forestCutClock==null){b.forestCutTokens=burst;b.forestCutClock=gameTime;__studyEcoInitHut();}');
        s = mustReplace(s, ' const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b));', ` const period=((p2.forestry.regrow||FOREST_REGROW_SECONDS)/6)/${ratedLumber};`);
      }
      if (sharedEco) {
        s = mustReplace(s, 'function forestCutSpend(b){if(b.forestCutTokens>=1)b.forestCutTokens-=1;b.forestCutClock=gameTime;}', 'function forestCutSpend(b){if(b.forestCutTokens>=1)b.forestCutTokens-=1;b.forestCutClock=gameTime;__studyEcoSpend();}');
        const oldTokens = ' const tokens=raw.cut.length?(readOnly?forestCutTokensPreview(b):forestCutBudget(b,(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,mature))):0;';
        const periodExpr = ratedLumber != null ? `((p2.forestry.regrow||FOREST_REGROW_SECONDS)/6)/${ratedLumber}` : '(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,mature)';
        const newTokens = ` let tokens=raw.cut.length?(readOnly?forestCutTokensPreview(b):forestCutBudget(b,${periodExpr})):0;\n const __ecoT=readOnly?__studyEcoPreview():__studyEcoSync();\n if(tokens>0&&__ecoT<1)tokens=0;`;
        s = mustReplace(s, oldTokens, newTokens);
      }
    }
    const marker = ' const plan=forestryPlan(b,v,false,raw);\n';
    s = mustReplace(s, marker, marker + ' if(plan.tokens<1&&raw.cut.length>plan.reserve)v.__quotaBlockedAt=gameTime;\n if(!plan.cutAllowed&&raw.cut.length>0&&raw.cut.length<=plan.reserve)v.__reserveBlockedAt=gameTime;\n');
    return s;
  };
}

const EXPOSE = `globalThis.__experimentProbe = {
 counters: () => ({ cuts: __study.cuts, wood: __study.wood, plants: __study.plants, cutsByHut: {...__study.cutsByHut}, woodByHut: {...__study.woodByHut}, lastCutAt: __study.lastCutAt, lastPlantAt: __study.lastPlantAt }),
 matureIds: b => Array.from(forestRangeTreeIds(b)).filter(id => { const p=treePositions[id]; return p && p.cell!==undefined && !removedForest.has(id) && !stumps.has(id); }),
 allRangeIds: b => Array.from(forestRangeTreeIds(b)),
 forageIds: b => { try { return Array.from(forageRangeIds(b)); } catch (e) { return []; } },
 treeInfo: id => { const p=treePositions[id]; return p ? ({cell:p.cell,type:p.type,species:p.species}) : null; },
 ecoState: () => typeof __studyActiveLumberHuts === 'function' ? ({tokens:__studyEcoTokens, preview:__studyEcoPreview(), cap:__studyEcoCap(), unionMature:__studyMatureUnionIds().size, init:__studyEcoInit}) : null,
};`;

function boot(arm, seed, opts = {}) {
  return bootGame(seed, { tutorial: false, sourcePatch: makeStudyPatch(arm, opts), experimentPatch: EXPOSE, ...opts });
}

function scanSites(seed, kind, targets, arm) {
  const { sim } = boot(ARMS.A, seed);
  const rows = [];
  for (let z = -10; z <= 10; z++) for (let x = -10; x <= 10; x++) {
    if (!sim.canPlace(kind, x, z, 0)) continue;
    const value = kind === 'lumber' ? sim.forestMatureIn({ x, z }) : sim.forageRangeStats({ x, z }).seasonCapacity;
    rows.push({ x, z, value, dist: Math.hypot(x, z) });
  }
  return ['low', 'mid', 'high'].map((label, i) => {
    const target = targets[i];
    rows.sort((a, b) => Math.abs(a.value - target) - Math.abs(b.value - target) || a.dist - b.dist);
    const p = rows[0];
    return { label, x: p.x, z: p.z, scanValue: +Number(p.value).toFixed(2) };
  });
}

function freeCellsNear(sim, centers, count, minD = 2.2, maxD = 4.5) {
  const cells = [];
  for (const t of sim.grid) {
    if (!t || t.build || t.type === 'water' || t.type === 'rock' || t.road) continue;
    const dmin = Math.min(...centers.map(c => Math.hypot(t.wx - c.x, t.wz - c.z)));
    if (dmin >= minD && dmin <= maxD) cells.push({ x: t.wx, z: t.wz, d: dmin });
  }
  cells.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
  return cells.slice(0, count);
}

function setupWorkers(sim, centers, workersPerHut = 1) {
  const count = centers.length * workersPerHut;
  const spots = freeCellsNear(sim, centers, count);
  while (spots.length < count) spots.push(spots[0] || { x: centers[0].x, z: centers[0].z + 3 });
  const others = sim.villagers;
  const workers = [];
  const need = Math.max(count, 0);
  while (sim.villagers.length < need) sim.spawnVillager();
  for (let i = 0; i < sim.villagers.length; i++) {
    const v = sim.villagers[i];
    v.job = null; v.state = 'idle'; v.path = []; v.retryAt = 1e9; v.readyAt = 1e9;
    v.post = null; v.farmPost = null; v.wandering = false; v.treeId = null; v.planting = false;
    v.carry = null; v.carryAmount = 0; v.carryLeather = 0;
    if (v.cargo) v.cargo.visible = false;
    delete v.__quotaBlockedAt; delete v.__reserveBlockedAt; delete v.workCycleBasis; delete v.wait;
  }
  for (let i = 0; i < count; i++) {
    const v = sim.villagers[i]; const s = spots[i];
    v.readyAt = 0; v.retryAt = 0; v.state = 'idle'; v.job = null; v.path = [];
    v.x = s.x; v.z = s.z; v.tx = s.x; v.tz = s.z; v.wait = 0; v.wandering = false;
    v.health = 100; v.happiness = 100;
    workers.push(v);
  }
  return workers;
}

function prepareWorld(sim, kind, sites, { isolate = true, keepWorld = false } = {}) {
  // Disable existing buildings (hall remains usable for normal storage when keepWorld).
  for (const b of sim.buildings) { b.active = false; b.workers = []; b.deliveryWorkers = []; }
  if (keepWorld) {
    const hall = sim.buildings.find(b => b.type === 'hall');
    if (hall) { hall.active = true; hall.staffLimit = 0; hall.workers = []; }
  }
  const huts = [];
  for (const site of sites) {
    sim.seedBuild(kind, site.x, site.z);
    const hut = sim.buildings.at(-1);
    hut.active = true; hut.progress = 1; hut.staffLimit = 2; hut.workers = []; hut.deliveryWorkers = [];
    hut.stopAt = null; hut.priority = 1; hut.removed = false;
    if (kind === 'lumber') { hut.forestCut = true; hut.forestPlant = false; delete hut.forestCutTokens; delete hut.forestCutClock; }
    huts.push(hut);
  }
  if (isolate) {
    // Ample food/tools/full storage: blocks self-hauling and output-buffer pause stays off only if patched.
    Object.assign(sim.resources, { wood: 1e6, food: 1e6, firewood: 1e6, stone: 1e6, flour: 1e6, ore: 1e3, tools: 10, toolWear: 0, health: 100, happiness: 100, leather: 100, clothes: 100 });
  } else {
    Object.assign(sim.resources, { wood: 0, food: 80, firewood: 40, stone: 30, flour: 0, ore: 0, tools: 6, toolWear: 0, health: 100, happiness: 100, leather: 0, clothes: 0 });
  }
  sim.raidTimer = 1e9;
  return huts;
}

function workerStatsInit() { return { work: 0, travel: 0, quotaWait: 0, reserveWait: 0, otherIdle: 0, other: 0 }; }

function classifyTick(sim, kind, huts, workers, stats, dt, hutSet, remainingFn) {
  for (const v of workers) {
    if (v.state === 'working' && hutSet.has(v.job)) {
      if (kind === 'gather') {
        const h = v.job;
        if (sim.forageRangeStats(h).seasonRemaining <= 1e-6 || !sim.forageLeft(h)) stats.quotaWait += dt;
        else stats.work += dt;
      } else stats.work += dt;
    } else if (['toWork', 'return', 'toPickup', 'toSupply', 'toSite', 'toBuild', 'toRock', 'toRoad'].includes(v.state)) stats.travel += dt;
    else if (v.state === 'working') stats.other += dt;
    else if (v.state === 'idle') {
      if (kind === 'lumber') {
        if (sim.gameTime - (v.__quotaBlockedAt ?? -99) <= 2.25) stats.quotaWait += dt;
        else if (sim.gameTime - (v.__reserveBlockedAt ?? -99) <= 2.25) stats.reserveWait += dt;
        else stats.otherIdle += dt;
      } else if (!huts.some(h => sim.forageLeft(h))) stats.quotaWait += dt;
      else stats.otherIdle += dt;
    } else stats.other += dt;
  }
}

function totalForageUsed(sim) {
  const st = sim.forageSeasonState();
  return Object.values(st.used || {}).reduce((n, x) => n + (Number(x) || 0), 0);
}

function runIsolatedSeason({ armName, kind, seed, sites, workersPerHut = 2, duration = DURATION, trackSeason = 0 }) {
  const arm = ARMS[armName];
  const { sim } = boot(arm, seed, { isolateOutput: true });
  const huts = prepareWorld(sim, kind, sites, { isolate: true });
  const hutSet = new Set(huts);
  const centers = huts.map(h => ({ x: h.x, z: h.z }));
  const workers = setupWorkers(sim, centers, workersPerHut);
  // Isolated probe ignores output-buffer pause (research isolation).
  const initial = kind === 'lumber'
    ? { mature: huts.map(h => sim.forestMatureIn(h)), eco: sim.experimentProbe?.ecoState?.() ?? null }
    : { stats: huts.map(h => sim.forageRangeStats(h)), remaining: huts.map(h => sim.forageRangeStats(h).seasonRemaining) };
  const used0 = totalForageUsed(sim);
  const st0 = sim.stumps.size;
  const stats = workerStatsInit();
  sim.setSeasonForWorkTest(trackSeason); sim.setSeasonTimeForWorkTest(0); sim.setTimeForWorkTest(trackSeason * SEASON);
  // Need season key trackSeason; if boot had previous seasons, ledger reset via setSeason.
  const remainingFn = () => huts.reduce((m, h) => Math.min(m, sim.forageRangeStats(h).seasonRemaining), Infinity);
  let steps = 0;
  while (sim.gameTime + DT < (trackSeason + 1) * SEASON - 1e-7 && steps * DT < duration - 1e-7) {
    sim.stepWorld(DT); steps++;
    classifyTick(sim, kind, huts, workers, stats, DT, hutSet, remainingFn);
  }
  const study = sim.experimentProbe.counters();
  const final = {
    seasonIndex: sim.seasonIndex,
    stumpsDelta: sim.stumps.size - st0,
    cuts: study.cuts,
  };
  const used1 = totalForageUsed(sim);
  return {
    arm: armName, kind, seed, sites: sites.map(s => ({ ...s })), initial, final,
    output: kind === 'lumber' ? study.cuts : +(used1 - used0).toFixed(3),
    wood: study.wood,
    cutsByHut: study.cutsByHut,
    woodByHut: study.woodByHut,
    workerSeconds: roundObj(stats),
    workerStates: workers.map(v => ({ state: v.state, job: v.job?.type ?? null })),
    forageUsedByHut: sim.forageSeasonState().huts,
    eco: sim.experimentProbe?.ecoState?.() ?? null,
    matureEnd: huts.map(h => sim.forestMatureIn(h)),
  };
}

function roundObj(o) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +Number(v).toFixed(2)])); }


// ---------- shared worker activation ----------
function resetVillagers(sim) {
  for (const v of sim.villagers) {
    v.job = null; v.state = 'idle'; v.path = []; v.retryAt = 1e9; v.readyAt = 1e9;
    v.post = null; v.farmPost = null; v.wandering = false; v.treeId = null; v.planting = false;
    v.carry = null; v.carryAmount = 0; v.carryLeather = 0; v.wait = 0;
    if (v.cargo) v.cargo.visible = false;
    delete v.__quotaBlockedAt; delete v.__reserveBlockedAt; delete v.workCycleBasis;
  }
}

function activateWorkerPlacements(sim, placements) {
  const total = placements.reduce((n, p) => n + p.count, 0);
  while (sim.villagers.length < total) sim.spawnVillager();
  resetVillagers(sim);
  const workers = [];
  let idx = 0;
  for (const pl of placements) {
    const spots = freeCellsNear(sim, [{ x: pl.x, z: pl.z }], pl.count);
    while (spots.length < pl.count) spots.push({ x: pl.x + 2.4 + spots.length * 0.2, z: pl.z + 2.4 });
    for (let k = 0; k < pl.count; k++, idx++) {
      const v = sim.villagers[idx]; const spot = spots[k];
      v.readyAt = 0; v.retryAt = 0; v.state = 'idle'; v.job = null; v.path = [];
      v.x = spot.x; v.z = spot.z; v.tx = spot.x; v.tz = spot.z; v.wait = 0; v.wandering = false;
      v.health = 100; v.happiness = 100;
      workers.push(v);
    }
  }
  return workers;
}

// ---------- district fixture ----------
function tileKey(t) { return t.z * 22 + t.x; }
function tryBuildDistrict(sim, hub, maxDist = 7, types = ['lumber', 'gather', 'gather', 'hunter', 'house'], roadCount = 8) {
  const before = new Map();
  for (const t of sim.grid) if (t) before.set(tileKey(t), t.type);
  const baseHub = {
    gather: sim.forageRangeStats({ x: hub.x, z: hub.z }),
    mature: sim.forestMatureIn({ x: hub.x, z: hub.z }),
  };
  const placed = [];
  for (const type of types) {
    const cand = [];
    for (let z = -10; z <= 10; z++) for (let x = -10; x <= 10; x++) {
      if (!sim.canPlace(type, x, z, 0)) continue;
      const d = Math.hypot(x - hub.x, z - hub.z);
      if (d <= maxDist) cand.push({ x, z, d });
    }
    cand.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
    if (!cand.length) return null;
    const c = cand[0];
    sim.seedBuild(type, c.x, c.z);
    const b = sim.buildings.at(-1);
    if (!b || b.type !== type) return null;
    placed.push(b);
  }
  const woodWas = sim.resources.wood;
  sim.resources.wood = Math.max(1000, woodWas || 0);
  const roads = [];
  const roadCand = [];
  for (const t of sim.grid) {
    if (!t || t.build || t.road || t.type === 'water' || t.type === 'rock') continue;
    const d = Math.hypot(t.wx - hub.x, t.wz - hub.z);
    if (d <= maxDist) roadCand.push({ t, d });
  }
  roadCand.sort((a, b) => a.d - b.d || tileKey(a.t) - tileKey(b.t));
  for (const { t } of roadCand) {
    if (roads.length >= roadCount) break;
    if (t.build || t.road) continue;
    try {
      const r = sim.pave([t], true);
      if (r && t.road) roads.push({ i: tileKey(t), x: t.wx, z: t.wz });
    } catch (e) { /* try next road tile */ }
  }
  sim.resources.wood = woodWas;
  if (roads.length < roadCount) return null;
  const occupied = new Set();
  for (const b of placed) {
    for (const t of sim.footprintCells(b.type, b.x, b.z, 0)) if (t) occupied.add(tileKey(t));
  }
  for (const r of roads) occupied.add(r.i);
  let occupiedForestCells = 0;
  for (const i of occupied) if (before.get(i) === 'forest') occupiedForestCells++;
  const afterHub = {
    gather: sim.forageRangeStats({ x: hub.x, z: hub.z }),
    mature: sim.forestMatureIn({ x: hub.x, z: hub.z }),
  };
  const gatherStats = [], matureStats = [];
  for (const b of placed) {
    if (b.type === 'gather') gatherStats.push({ id: b.id, x: b.x, z: b.z, ...sim.forageRangeStats(b) });
    if (b.type === 'lumber') matureStats.push({ id: b.id, x: b.x, z: b.z, mature: sim.forestMatureIn(b) });
  }
  return {
    hub, placements: placed.map(b => ({ type: b.type, x: b.x, z: b.z, id: b.id })),
    roads, occupiedCells: occupied.size, occupiedForestCells,
    beforeHub: baseHub, afterHub, gatherStats, matureStats,
    roadsCount: roads.length,
  };
}

function findDistrictLayout(armName, seed, preferred) {
  const { sim: scanSim } = boot(ARMS[armName], seed);
  const cands = [];
  for (let z = -8; z <= 8; z++) for (let x = -8; x <= 8; x++) {
    const d = Math.hypot(x - preferred.x, z - preferred.z);
    cands.push({ x, z, d });
  }
  cands.sort((a, b) => a.d - b.d || Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  let tried = 0;
  for (const hub of cands) {
    if (tried >= 60) break;
    tried++;
    const { sim } = boot(ARMS[armName], seed);
    sim.resources.wood = 1000;
    const layout = tryBuildDistrict(sim, hub);
    if (layout) return { ...layout, hubTried: tried, seed, arm: armName };
  }
  return null;
}

function rebuildDistrict(sim, layout) {
  for (const p of layout.placements) sim.seedBuild(p.type, p.x, p.z);
  for (const r of layout.roads) {
    const t = sim.grid[r.i];
    if (t && !t.build && !t.road) sim.pave([t], true);
  }
  const built = sim.buildings.slice(-layout.placements.length);
  return built;
}

function runDistrictSeason(armName, seed, layout, duration = DURATION) {
  const arm = ARMS[armName];
  const { sim } = boot(arm, seed, { isolateOutput: true });
  for (const b of sim.buildings) { b.active = false; b.workers = []; b.deliveryWorkers = []; }
  const hall = sim.buildings.find(b => b.type === 'hall');
  if (hall) { hall.active = true; hall.staffLimit = 0; hall.workers = []; }
  sim.resources.wood = 1000; // road construction cost, then restored below
  const built = rebuildDistrict(sim, layout);
  const lumber = built.find(b => b.type === 'lumber');
  const gathers = built.filter(b => b.type === 'gather');
  const gatherHut = gathers[0];
  for (const b of built) { b.active = false; b.progress = 1; b.staffLimit = 0; b.workers = []; b.deliveryWorkers = []; }
  lumber.active = true; lumber.staffLimit = 2; lumber.forestCut = true; lumber.forestPlant = false; lumber.stopAt = null; delete lumber.forestCutTokens; delete lumber.forestCutClock;
  gatherHut.active = true; gatherHut.staffLimit = 2; gatherHut.stopAt = null;
  Object.assign(sim.resources, { wood: 1e6, food: 1e6, firewood: 1e6, stone: 1e6, flour: 1e6, ore: 1e3, tools: 10, toolWear: 0, health: 100, happiness: 100, leather: 100, clothes: 100 });
  sim.raidTimer = 1e9;
  const workers = activateWorkerPlacements(sim, [
    { x: lumber.x, z: lumber.z, count: 2 },
    { x: gatherHut.x, z: gatherHut.z, count: 2 },
  ]);
  const st0 = sim.stumps.size, used0 = totalForageUsed(sim);
  const stats = { woodWork: 0, foodWork: 0, travel: 0, woodQuotaWait: 0, foodQuotaWait: 0, otherIdle: 0, other: 0 };
  sim.setSeasonForWorkTest(0); sim.setSeasonTimeForWorkTest(0); sim.setTimeForWorkTest(0);
  const steps = Math.round(duration / DT);
  for (let i = 0; i < steps; i++) {
    sim.stepWorld(DT);
    for (const v of workers) {
      if (v.state === 'working' && v.job === lumber) stats.woodWork += DT;
      else if (v.state === 'working' && v.job === gatherHut) {
        if (sim.forageRangeStats(gatherHut).seasonRemaining <= 1e-6 || !sim.forageLeft(gatherHut)) stats.foodQuotaWait += DT;
        else stats.foodWork += DT;
      } else if (['toWork', 'return', 'toPickup', 'toSupply', 'toSite', 'toBuild', 'toRock', 'toRoad'].includes(v.state)) stats.travel += DT;
      else if (v.state === 'working') stats.other += DT;
      else if (v.state === 'idle') {
        if (sim.gameTime - (v.__quotaBlockedAt ?? -99) <= 2.25) stats.woodQuotaWait += DT;
        else if (!sim.forageLeft(gatherHut)) stats.foodQuotaWait += DT;
        else stats.otherIdle += DT;
      } else stats.other += DT;
    }
    if (i === steps - 1) break;
  }
  const study = sim.experimentProbe.counters();
  const used1 = totalForageUsed(sim);
  return {
    arm: armName, seed, kind: 'district', layout,
    output: { wood: study.cuts, food: +(used1 - used0).toFixed(3) },
    wood: study.wood, woodYield: arm.woodYield,
    workerSeconds: roundObj(stats),
    stumpsDelta: sim.stumps.size - st0,
    matureEnd: { lumber: sim.forestMatureIn(lumber), gather: sim.forageRangeStats(gatherHut) },
    forageUsedByHut: sim.forageSeasonState().huts,
    eco: sim.experimentProbe?.ecoState?.() ?? null,
    buildings: built.map(b => ({ type: b.type, x: b.x, z: b.z, active: b.active })),
  };
}

// ---------- wood targets ----------
function copyStats(o) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +Number(v).toFixed(2)])); }
function stumpSpecies(sim) {
  const out = {};
  for (const id of sim.stumps.keys()) {
    const inf = sim.experimentProbe.treeInfo(Number(id)) || {};
    const k = String(inf.species ?? inf.type ?? 'unknown');
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}
function saplingCount(sim) { return sim.saplings?.size ?? 0; }

function runWoodTargets({ armName, seed, site, targets = [9, 18, 36], maxTime = 1200, dt = 0.1 }) {
  const arm = ARMS[armName];
  const { sim } = boot(arm, seed, { isolateOutput: true });
  const huts = prepareWorld(sim, 'lumber', [site], { isolate: true });
  const hut = huts[0];
  const workers = activateWorkerPlacements(sim, [{ x: site.x, z: site.z, count: 2 }]);
  const stats = workerStatsInit();
  sim.setSeasonForWorkTest(0); sim.setSeasonTimeForWorkTest(0); sim.setTimeForWorkTest(0);
  const cap0 = sim.forageRangeStats({ x: site.x, z: site.z }).seasonCapacity;
  const mature0 = sim.forestMatureIn(hut);
  const milestones = [];
  const nextTargets = [...targets];
  const hit = new Map();
  let steps = 0; const maxSteps = Math.round(maxTime / dt);
  while (steps < maxSteps && nextTargets.length) {
    sim.stepWorld(dt); steps++;
    classifyTick(sim, 'lumber', huts, workers, stats, dt, new Set(huts), () => 0);
    const c = sim.experimentProbe.counters();
    while (nextTargets.length && c.wood >= nextTargets[0]) {
      const target = nextTargets.shift();
      const capNow = sim.forageRangeStats({ x: site.x, z: site.z }).seasonCapacity;
      milestones.push({
        target, time: +sim.gameTime.toFixed(2), season: Math.floor(sim.gameTime / SEASON) + 1,
        wood: c.wood, cuts: c.cuts, crops: null,
        mature: sim.forestMatureIn(hut), mature0, stumps: sim.stumps.size, saplings: saplingCount(sim),
        stumpSpecies: stumpSpecies(sim),
        forageCapacity: +Number(capNow).toFixed(3), forageCapacityLoss: +(cap0 - capNow).toFixed(3),
        workerSeconds: copyStats(stats), eco: sim.experimentProbe?.ecoState?.() ?? null,
      });
    }
  }
  const endC = sim.experimentProbe.counters();
  const capEnd = sim.forageRangeStats({ x: site.x, z: site.z }).seasonCapacity;
  return {
    arm: armName, seed, site: { ...site }, targets, milestones,
    reachedAll: nextTargets.length === 0, timeEnd: +sim.gameTime.toFixed(2),
    end: {
      wood: endC.wood, cuts: endC.cuts, season: Math.floor(sim.gameTime / SEASON) + 1,
      mature: sim.forestMatureIn(hut), mature0, stumps: sim.stumps.size, saplings: saplingCount(sim),
      stumpSpecies: stumpSpecies(sim),
      forageCapacity: +Number(capEnd).toFixed(2), forageCapacityLoss: +(cap0 - capEnd).toFixed(2),
      workerSeconds: copyStats(stats), eco: sim.experimentProbe?.ecoState?.() ?? null,
    },
  };
}

// ---------- overlap pair finder ----------
function treeCellsInfo(sim, id) { return sim.experimentProbe.treeInfo(id); }
function gatherUnionCapacity(sim, idsA, idsB) {
  const cells = new Map();
  for (const id of new Set([...idsA, ...idsB])) {
    const inf = treeCellsInfo(sim, id); if (!inf) continue;
    cells.set(inf.cell, (cells.get(inf.cell) || 0) + 1);
  }
  let cap = 0;
  for (const n of cells.values()) cap += Math.min(0.5 * n, 1);
  return +cap.toFixed(3);
}
function findOverlapPairs(armName, seed, kind) {
  const { sim } = boot(ARMS[armName], seed);
  const sites = [];
  for (let z = -10; z <= 10; z++) for (let x = -10; x <= 10; x++) {
    if (!sim.canPlace(kind, x, z, 0)) continue;
    const ids = new Set(kind === 'gather' ? sim.experimentProbe.forageIds({ x, z }) : sim.experimentProbe.matureIds({ x, z }));
    const cap = kind === 'gather' ? sim.forageRangeStats({ x, z }).seasonCapacity : ids.size;
    if (cap > 0) sites.push({ x, z, ids, cap: +Number(cap).toFixed(3) });
  }
  const full = [], partial = [], disjoint = [];
  for (let i = 0; i < sites.length; i++) for (let j = i + 1; j < sites.length; j++) {
    const A = sites[i], B = sites[j];
    const [small, big] = A.ids.size <= B.ids.size ? [A, B] : [B, A];
    let inter = 0;
    for (const id of small.ids) if (big.ids.has(id)) inter++;
    const denom = Math.min(A.ids.size, B.ids.size);
    const ratio = denom ? inter / denom : 0;
    const rec = { a: A, b: B, ratio, minCap: Math.min(A.cap, B.cap), sumCap: A.cap + B.cap, dist: Math.hypot(A.x - B.x, A.z - B.z) };
    if (ratio >= 0.85) full.push(rec);
    else if (ratio >= 0.35 && ratio <= 0.65) partial.push(rec);
    else if (inter === 0) disjoint.push(rec);
  }
  const pick = (list, mode) => {
    if (!list.length) return null;
    let sorted = [...list];
    if (mode === 'full') sorted.sort((p, q) => q.ratio - p.ratio || q.minCap - p.minCap || q.sumCap - p.sumCap);
    if (mode === 'partial') sorted.sort((p, q) => q.sumCap - p.sumCap || q.minCap - p.minCap);
    if (mode === 'disjoint') sorted.sort((p, q) => q.sumCap - p.sumCap || q.minCap - p.minCap);
    // evaluate union capacity on the top candidates, prefer highest union while preserving filter.
    const top = sorted.slice(0, 80);
    const evald = top.map(r => {
      const unionCap = kind === 'gather' ? gatherUnionCapacity(sim, r.a.ids, r.b.ids) : new Set([...r.a.ids, ...r.b.ids]).size;
      return { ...r, unionCap };
    });
    if (mode === 'full') evald.sort((p, q) => q.ratio - p.ratio || q.unionCap - p.unionCap || q.minCap - p.minCap);
    else evald.sort((p, q) => q.unionCap - p.unionCap || q.minCap - p.minCap);
    const r = evald[0];
    const clean = (s) => ({ x: s.x, z: s.z, cap: s.cap, treeCount: s.ids.size });
    return {
      type: mode, arm: armName, seed, kind,
      a: clean(r.a), b: clean(r.b), overlapRatio: +Number(r.ratio).toFixed(3),
      unionCapacity: r.unionCap, sumCapacity: +Number(r.sumCap).toFixed(3), minCapacity: r.minCap,
      dist: +Number(r.dist).toFixed(2),
      sharedTreeIds: kind === 'lumber' ? [...new Set([...r.a.ids].filter(id => r.b.ids.has(id)))].slice(0, 20) : undefined,
    };
  };
  return { full: pick(full, 'full'), partial: pick(partial, 'partial'), disjoint: pick(disjoint, 'disjoint'),
    siteCount: sites.length, counts: { full: full.length, partial: partial.length, disjoint: disjoint.length } };
}

function runOverlapSeason(armName, kind, seed, pair) {
  const r = runIsolatedSeason({ armName, kind, seed, sites: [pair.a, pair.b] });
  r.pair = pair;
  return r;
}


// ---------- normal production rotation / demand stop ----------
function groundWoodAmount(sim) {
  return +Number((sim.groundLots || []).filter(l => l.kind === 'wood').reduce((n, l) => n + (Number(l.amount) || 0), 0)).toFixed(3);
}
function normalSnapshot(sim, hut, season, stats, cap0, mature0) {
  const c = sim.experimentProbe.counters();
  const capNow = sim.forageRangeStats({ x: hut.x, z: hut.z }).seasonCapacity;
  return {
    season, time: +sim.gameTime.toFixed(2),
    woodStored: +Number(sim.resources.wood || 0).toFixed(2), woodOnGround: groundWoodAmount(sim),
    cuts: c.cuts, plants: c.plants, woodProduced: c.wood,
    lastCutAt: c.lastCutAt == null ? null : +Number(c.lastCutAt).toFixed(2),
    lastPlantAt: c.lastPlantAt == null ? null : +Number(c.lastPlantAt).toFixed(2),
    mature: sim.forestMatureIn(hut), mature0,
    matureUnion: sim.experimentProbe?.ecoState?.()?.unionMature ?? sim.forestMatureIn(hut),
    stumps: sim.stumps.size, saplings: saplingCount(sim),
    forageCapacity: +Number(capNow).toFixed(3), forageCapacityLoss: +(cap0 - capNow).toFixed(3),
    tools: +Number(sim.resources.tools || 0).toFixed(2), toolWear: +Number(sim.resources.toolWear || 0).toFixed(2),
    workerSeconds: copyStats(stats),
    eco: sim.experimentProbe?.ecoState?.() ?? null,
  };
}

function runNormalLumber({ armName, seed, site, duration = 720, dt = 0.05, stopAt = null, plant = true }) {
  const arm = ARMS[armName];
  const { sim } = boot(arm, seed, { isolateOutput: false });
  for (const b of sim.buildings) { b.active = false; b.workers = []; b.deliveryWorkers = []; }
  const hall = sim.buildings.find(b => b.type === 'hall');
  if (hall) { hall.active = true; hall.staffLimit = 0; hall.workers = []; hall.deliveryWorkers = []; }
  sim.seedBuild('lumber', site.x, site.z);
  const hut = sim.buildings.at(-1);
  hut.active = true; hut.progress = 1; hut.staffLimit = 2; hut.stopAt = stopAt;
  hut.forestCut = true; hut.forestPlant = plant; hut.plantSpecies = 'oak';
  hut.workers = []; hut.deliveryWorkers = []; hut.removed = false;
  delete hut.forestCutTokens; delete hut.forestCutClock;
  Object.assign(sim.resources, { wood: 0, food: 2000, firewood: 2000, stone: 300, flour: 0, ore: 0, tools: 6, toolWear: 0, health: 100, happiness: 100, leather: 0, clothes: 0 });
  sim.raidTimer = 1e9;
  const workers = activateWorkerPlacements(sim, [
    { x: site.x, z: site.z, count: 2 },
    { x: hall?.x ?? 0, z: hall?.z ?? 0, count: 3 },
  ]);
  sim.setSeasonForWorkTest(0); sim.setSeasonTimeForWorkTest(0); sim.setTimeForWorkTest(0);
  const cap0 = sim.forageRangeStats({ x: site.x, z: site.z }).seasonCapacity;
  const mature0 = sim.forestMatureIn(hut);
  const stats = { cutWork: 0, plantWork: 0, otherWork: 0, travel: 0, quotaWait: 0, reserveWait: 0, idleOrWait: 0, other: 0 };
  const seasons = [];
  let lastCompleted = 0;
  let demandHit = null;
  const steps = Math.round(duration / dt);
  let stepsDone = 0;
  for (let i = 0; i < steps; i++) {
    sim.stepWorld(dt); stepsDone++;
    for (const v of workers) {
      if (v.state === 'working' && v.job === hut) {
        if (v.planting) stats.plantWork += dt;
        else stats.cutWork += dt;
      } else if (v.state === 'working' && v.job) stats.otherWork += dt;
      else if (['toWork', 'return', 'toPickup', 'toSupply', 'toSite', 'toBuild', 'toRock', 'toRoad'].includes(v.state)) stats.travel += dt;
      else if (v.state === 'idle') {
        if (sim.gameTime - (v.__quotaBlockedAt ?? -99) <= 2.25) stats.quotaWait += dt;
        else if (sim.gameTime - (v.__reserveBlockedAt ?? -99) <= 2.25) stats.reserveWait += dt;
        else stats.idleOrWait += dt;
      } else stats.other += dt;
    }
    const c = sim.experimentProbe.counters();
    if (stopAt != null && !demandHit && (sim.resources.wood || 0) >= stopAt - 1e-7) {
      demandHit = { time: +sim.gameTime.toFixed(2), cuts: c.cuts, woodStored: +Number(sim.resources.wood).toFixed(2), groundWood: groundWoodAmount(sim) };
    }
    const sNo = Math.floor((sim.gameTime + 1e-9) / SEASON);
    while (lastCompleted < sNo && seasons.length < 30) {
      lastCompleted++;
      seasons.push(normalSnapshot(sim, hut, lastCompleted, stats, cap0, mature0));
    }
  }
  const c = sim.experimentProbe.counters();
  const final = normalSnapshot(sim, hut, null, stats, cap0, mature0);
  final.stepsDone = stepsDone; final.gameTime = +sim.gameTime.toFixed(2);
  final.seasonIndex = sim.seasonIndex;
  final.workerStates = workers.map(v => ({ state: v.state, job: v.job?.type ?? null, planting: !!v.planting }));
  final.cutsByHut = c.cutsByHut; final.woodByHut = c.woodByHut;
  return {
    arm: armName, seed, kind: stopAt == null ? 'rotation' : 'demand', site: { ...site },
    duration, dt, stopAt, plant, cap0, mature0, seasons, demandHit,
    final,
    postHit: demandHit ? { cutsDelta: c.cuts - demandHit.cuts, extraTime: +(sim.gameTime - demandHit.time).toFixed(2), lastCutAt: c.lastCutAt == null ? null : +Number(c.lastCutAt).toFixed(2) } : null,
  };
}

// --- main ---
function parseArgs(argv) {
  const a = { mode: 'single', out: '/tmp/forestry-district-study.json', seeds: [7, 37, 11] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mode') a.mode = argv[++i];
    else if (argv[i] === '--out') a.out = argv[++i];
    else if (argv[i] === '--seed') a.seeds = argv[++i].split(',').map(Number);
    else if (argv[i] === '--only') a.only = argv[++i];
  }
  return a;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const rows = [];
  const write = () => fs.writeFileSync(args.out, JSON.stringify({ generatedAt: new Date().toISOString(), mode: args.mode, rows }, null, 2));
  if (args.mode === 'single') {
    const lumberTargets = [12, 24, 42], gatherTargets = [5, 10, 19];
    for (const seed of args.seeds) {
      const lumberSites = scanSites(seed, 'lumber', lumberTargets);
      const gatherSites = scanSites(seed, 'gather', gatherTargets);
      for (const armName of Object.keys(ARMS)) {
        for (const kind of ['lumber', 'gather']) {
          const sites = kind === 'lumber' ? lumberSites : gatherSites;
          for (const site of sites) {
            const key = `${kind}:${seed}:${site.label}:${armName}`;
            if (args.only && !key.includes(args.only)) continue;
            try {
              const r = runIsolatedSeason({ armName, kind, seed, sites: [site] });
              r.site = site.label; rows.push(r);
              console.error(`${armName} ${kind} s${seed} ${site.label}(${site.x},${site.z}) M/C=${kind === 'lumber' ? r.initial.mature[0] : r.initial.stats[0].seasonCapacity} out=${r.output} wood=${r.wood} work=${r.workerSeconds.work} quota=${r.workerSeconds.quotaWait} travel=${r.workerSeconds.travel} usedHuts=${JSON.stringify(r.forageUsedByHut)}`);
            } catch (e) { console.error('ERR', key, e.stack); rows.push({ arm: armName, kind, seed, site: site.label, error: String(e.stack || e) }); }
          }
        }
      }
    }
  } else if (args.mode === 'district') {
    const lumberTargets = [12, 24, 42], gatherTargets = [5, 10, 19];
    for (const seed of args.seeds) {
      const gatherSites = scanSites(seed, 'gather', gatherTargets);
      const preferred = gatherSites[2];
      for (const armName of Object.keys(ARMS)) {
        const key = `district:${seed}:${armName}`;
        if (args.only && !key.includes(args.only)) continue;
        try {
          const layout = findDistrictLayout(armName, seed, preferred);
          if (!layout) throw new Error('no legal district layout found within candidate hubs');
          const singleHubGather = layout.beforeHub.gather;
          const singleHubMature = layout.beforeHub.mature;
          rows.push({ arm: armName, seed, kind: 'district-static', layout, singleHubGather, singleHubMature });
          const prod = runDistrictSeason(armName, seed, layout);
          rows.push(prod);
          console.error(`${armName} district s${seed} hub(${layout.hub.x},${layout.hub.z}) tried=${layout.hubTried} occ=${layout.occupiedCells} forestOcc=${layout.occupiedForestCells} G ${singleHubGather.seasonCapacity}->${layout.afterHub.gather.seasonCapacity} M ${singleHubMature}->${layout.afterHub.mature} out=${JSON.stringify(prod.output)} workW=${prod.workerSeconds.woodWork} quotaW=${prod.workerSeconds.woodQuotaWait} workF=${prod.workerSeconds.foodWork} quotaF=${prod.workerSeconds.foodQuotaWait} travel=${prod.workerSeconds.travel}`);
        } catch (e) { console.error('ERR', key, e.stack); rows.push({ arm: armName, seed, kind: 'district', error: String(e.stack || e) }); }
      }
    }
  } else if (args.mode === 'wood') {
    const lumberTargets = [12, 24, 42];
    for (const seed of args.seeds) {
      const sites = scanSites(seed, 'lumber', lumberTargets);
      for (const armName of Object.keys(ARMS)) {
        const key = `wood:${seed}:${armName}`;
        if (args.only && !key.includes(args.only)) continue;
        try {
          const site = sites[1]; // mid-density site (~24 mature trees at current radius)
          const r = runWoodTargets({ armName, seed, site });
          rows.push(r);
          console.error(`${armName} wood s${seed} mid(${site.x},${site.z}) targets=${r.milestones.map(m => `${m.target}@${m.time}s(${m.cuts}cut,cap-${m.forageCapacityLoss})`).join(' ')} end=${r.end.wood}w/${r.end.cuts}c time=${r.timeEnd} work=${r.end.workerSeconds.work} quota=${r.end.workerSeconds.quotaWait} travel=${r.end.workerSeconds.travel}`);
        } catch (e) { console.error('ERR', key, e.stack); rows.push({ arm: armName, seed, kind: 'wood', error: String(e.stack || e) }); }
      }
    }
  } else if (args.mode === 'overlap') {
    for (const seed of args.seeds) {
      for (const armName of Object.keys(ARMS)) {
        for (const kind of ['lumber', 'gather']) {
          const key = `overlap:${seed}:${armName}:${kind}`;
          if (args.only && !key.includes(args.only)) continue;
          try {
            const pairs = findOverlapPairs(armName, seed, kind);
            rows.push({ arm: armName, seed, kind, pairs });
            for (const pt of ['full', 'partial', 'disjoint']) {
              const pair = pairs[pt];
              if (!pair) continue;
              const r = runOverlapSeason(armName, kind, seed, pair);
              r.pairType = pt; r.site = pt; rows.push(r);
              console.error(`${armName} ${kind} overlap s${seed} ${pt} ratio=${pair.overlapRatio} A(${pair.a.x},${pair.a.z})cap${pair.a.cap} B(${pair.b.x},${pair.b.z})cap${pair.b.cap} union=${pair.unionCapacity} sum=${pair.sumCapacity} out=${r.output} wood=${r.wood} hutOut=${JSON.stringify(kind === 'lumber' ? r.final.cuts : r.forageUsedByHut)} work=${r.workerSeconds.work} quota=${r.workerSeconds.quotaWait} travel=${r.workerSeconds.travel}`);
            }
          } catch (e) { console.error('ERR', key, e.stack); rows.push({ arm: armName, seed, kind, error: String(e.stack || e) }); }
        }
      }
    }
  } else if (args.mode === 'rotation') {
    const lumberTargets = [12, 24, 42];
    for (const seed of args.seeds) {
      const sites = scanSites(seed, 'lumber', lumberTargets);
      for (const armName of Object.keys(ARMS)) {
        const key = `rotation:${seed}:${armName}`;
        if (args.only && !key.includes(args.only)) continue;
        try {
          const site = sites[1];
          const r = runNormalLumber({ armName, seed, site, duration: 720, dt: 0.05, stopAt: null, plant: true });
          r.siteLabel = 'mid'; rows.push(r);
          console.error(`${armName} rotation s${seed} mid(${site.x},${site.z}) seasons=${r.seasons.map(x => `${x.season}:w${x.woodStored}/c${x.cuts}/p${x.plants}/M${x.mature}/F${x.forageCapacity}`).join(' ')} final wood=${r.final.woodStored} cuts=${r.final.cuts} plants=${r.final.plants} M=${r.final.mature} F=${r.final.forageCapacity} tools=${r.final.tools}/${r.final.toolWear} ws=${JSON.stringify(r.final.workerSeconds)}`);
        } catch (e) { console.error('ERR', key, e.stack); rows.push({ arm: armName, seed, kind: 'rotation', error: String(e.stack || e) }); }
      }
    }
  } else if (args.mode === 'demand') {
    const lumberTargets = [12, 24, 42];
    for (const seed of args.seeds) {
      const sites = scanSites(seed, 'lumber', lumberTargets);
      for (const armName of Object.keys(ARMS)) {
        const key = `demand:${seed}:${armName}`;
        if (args.only && !key.includes(args.only)) continue;
        try {
          const site = sites[1];
          const r = runNormalLumber({ armName, seed, site, duration: 360, dt: 0.05, stopAt: 6, plant: true });
          r.siteLabel = 'mid'; rows.push(r);
          console.error(`${armName} demand s${seed} mid(${site.x},${site.z}) hit=${JSON.stringify(r.demandHit)} post=${JSON.stringify(r.postHit)} final stored=${r.final.woodStored} ground=${r.final.woodOnGround} cuts=${r.final.cuts} plants=${r.final.plants} M=${r.final.mature} tools=${r.final.tools}/${r.final.toolWear} ws=${JSON.stringify(r.final.workerSeconds)}`);
        } catch (e) { console.error('ERR', key, e.stack); rows.push({ arm: armName, seed, kind: 'demand', error: String(e.stack || e) }); }
      }
    }
  } else {
    console.error('unknown mode', args.mode);
  }
  write();
  console.log(`wrote ${rows.length} rows -> ${args.out}`);
}
