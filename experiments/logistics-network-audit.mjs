// 道路接入只读审计（实验 A）：
// 不改变任何选址规则、道路规则或生产数值，只读取合法存档的当前道路图与建筑入口几何。
//
// 口径：
// - 路网节点 = 已完工道路格（t.road，含木路/石路/桥；不含 roadSite 在建道路），四邻连通为分量。
// - 聚落主路网 = 与议事厅边界格重合或四邻相接的道路分量；其余为未接入聚落的孤立路段。
// - 建筑入口格 = 建筑声明了 accessPoints 时取 buildingAccessCells(b,'cargo')；
//   未声明时退回 buildingAccessBoundaryCells(b)（仅几何边界，不代表正式服务入口）。
// - 接入判定：入口格自身是道路，或与道路四邻相接；严格主路接入要求该道路属于聚落主路网。
import fs from 'node:fs';
import path from 'node:path';
import {bootGame} from './game-api.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const i = a.indexOf('=');
  return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const OUT = path.resolve(ROOT, args.out || 'experiments/fixtures/logistics-2027-01-02/road-access-audit.json');

const SAVES = [
  {id: 'f4-medium-32p', file: 'experiments/fixtures/f4-medium/seed2027-32-baseline.json', note: '本轮 32 人合法 F4 中型基线（无道路）'},
  {id: 'legal-77p-highdensity', file: 'experiments/fixtures/legal-growth-77-highdensity/final-save.json', note: '合法 22×22 高密度成长终局'},
  {id: 'legal-77p-lowdensity', file: 'experiments/fixtures/legal-growth-50-100/final-save.json', note: '合法 22×22 成长终局'},
  {id: 'pop53-stable3y', file: 'experiments/fixtures/food-growth-50/saves/pop50-stable-3y-save-t6480.json', note: '合法 50 人口线稳定存档'},
  {id: 'pop50-reached', file: 'experiments/fixtures/food-growth-50/saves/pop50-reached-save-t5280.json', note: '合法 50 人口线到达存档'},
  {id: 'pop29-legal', file: 'experiments/fixtures/food-growth-50/pop29-g2-legal-save-4320.json', note: '合法 29 人存档'},
  {id: 'pop25-legal', file: 'experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json', note: '合法 25 人存档'},
  {id: 'warehouse-32p-12y', file: 'experiments/fixtures/warehouse-fixture-seed77-12y.json', note: '32 人仓库夹具（无道路）'},
];
const LOGISTICS_TYPES = ['mill', 'warehouse', 'barn', 'granary', 'market', 'tradingPost'];
const TARGET_TYPES = ['hall', ...LOGISTICS_TYPES];

const PROBE_PATCH = `
globalThis.__experimentProbe={
  roads(){return grid.filter(t=>t.road).map(t=>({gx:t.x,gz:t.z,wx:t.wx,wz:t.wz,stone:!!t.roadStone,bridge:!!t.bridge}))},
  roadSites(){return grid.filter(t=>t.roadSite).length},
  boundary(b){return buildingAccessBoundaryCells(b)},
  accessCells(b,purpose){return buildingAccessCells(b,purpose)},
  accessFacts(b,purpose){return buildingAccessFacts(b,purpose)},
  hasAccessDef(type){return buildingAccessHasDef(type)},
  depot(){const g=depotGeometry();return {depot:g.depot.map(k=>({gx:grid[k].x,gz:grid[k].z})),ring:g.ring.map(k=>({gx:grid[k].x,gz:grid[k].z}))}}
};
`;

function round(v, d = 3) { return Number.isFinite(Number(v)) ? Number(Number(v).toFixed(d)) : v; }
const key = (gx, gz) => gx + ',' + gz;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function componentsOfRoads(roads) {
  const byKey = new Map(roads.map(r => [key(r.gx, r.gz), r]));
  const seen = new Set(), comps = [];
  for (const r of roads) {
    const k = key(r.gx, r.gz);
    if (seen.has(k)) continue;
    const q = [r], comp = [];
    seen.add(k);
    while (q.length) {
      const a = q.shift();
      comp.push(a);
      for (const [dx, dz] of DIRS) {
        const nk = key(a.gx + dx, a.gz + dz);
        if (seen.has(nk) || !byKey.has(nk)) continue;
        seen.add(nk); q.push(byKey.get(nk));
      }
    }
    comps.push(comp);
  }
  return comps;
}

function adjacentRoadKeys(cells) {
  const own = new Set(), near = new Set();
  for (const c of cells) {
    own.add(key(c.gx, c.gz));
    for (const [dx, dz] of DIRS) near.add(key(c.gx + dx, c.gz + dz));
  }
  return {own, near};
}

function auditSave(spec) {
  const file = path.resolve(ROOT, spec.file);
  const raw = fs.readFileSync(file, 'utf8');
  const saved = JSON.parse(raw);
  const seed = Number(saved.world?.seed) || 2027;
  const {sim} = bootGame(seed, {nativeRaw: raw, experimentPatch: PROBE_PATCH});
  const P = sim.experimentProbe;
  const roads = P.roads();
  const roadKeys = new Set(roads.map(r => key(r.gx, r.gz)));
  const comps = componentsOfRoads(roads);
  const hall = sim.buildings.find(b => b.type === 'hall');
  const hallBoundary = hall ? P.boundary(hall) : [];
  const hallTouch = new Set();
  for (const c of hallBoundary) {
    hallTouch.add(key(c.gx, c.gz));
    for (const [dx, dz] of DIRS) hallTouch.add(key(c.gx + dx, c.gz + dz));
  }
  const mainKeys = new Set(), strayKeys = new Set();
  let mainComps = 0, strayComps = 0;
  const compSummaries = [];
  for (const comp of comps) {
    const touchesHall = comp.some(r => hallTouch.has(key(r.gx, r.gz)));
    const target = touchesHall ? mainKeys : strayKeys;
    if (touchesHall) mainComps++; else strayComps++;
    for (const r of comp) target.add(key(r.gx, r.gz));
    compSummaries.push({
      tiles: comp.length,
      touchesHall,
      stone: comp.filter(r => r.stone).length,
      sample: comp.slice(0, 6).map(r => [r.gx, r.gz]),
    });
  }
  const completed = sim.buildings.filter(b => b.progress >= 1 && !b.removed);
  const relevant = completed.filter(b => TARGET_TYPES.includes(b.type));
  const rows = [];
  for (const b of relevant) {
    const hasDef = P.hasAccessDef(b.type);
    const facts = P.accessFacts(b, 'cargo');
    const cells = hasDef ? P.accessCells(b, 'cargo') : P.boundary(b);
    const {own, near} = adjacentRoadKeys(cells);
    const onRoad = cells.filter(c => own.has(key(c.gx, c.gz)) && roadKeys.has(key(c.gx, c.gz)));
    const adjacent = cells.filter(c => DIRS.some(([dx, dz]) => roadKeys.has(key(c.gx + dx, c.gz + dz))));
    const touchesAnyRoad = onRoad.length > 0 || adjacent.length > 0;
    const onMain = cells.some(c => mainKeys.has(key(c.gx, c.gz))) || adjacent.some(c => mainKeys.has(key(c.gx + dx, c.gz + dz)));
    const touchesStrayOnly = touchesAnyRoad && !onMain;
    rows.push({
      id: b.id, type: b.type, label: b.type,
      x: b.x, z: b.z, rot: b.rot || 0, active: b.active !== false,
      hasAccessDef: hasDef,
      validAccessCells: hasDef ? facts.validCells : cells.length,
      walkableCells: hasDef ? facts.walkableCells : cells.filter(c => c.walkable !== false).length,
      roadOnCell: onRoad.length,
      roadAdjacent4: adjacent.length,
      touchesAnyRoad,
      connectedToMainRoad: onMain,
      touchesStrayRoadOnly: touchesStrayOnly,
    });
  }
  const logistics = rows.filter(r => LOGISTICS_TYPES.includes(r.type));
  const summary = {
    id: spec.id, file: spec.file, note: spec.note,
    grid: [sim.GRID_W, sim.GRID_H], population: sim.villagers.length,
    roadsCompleted: roads.length, roadsStone: roads.filter(r => r.stone).length,
    roadsBridge: roads.filter(r => r.bridge).length, roadsPending: P.roadSites(),
    roadComponents: comps.length, mainComponents: mainComps, strayComponents: strayComps,
    mainRoadTiles: mainKeys.size, strayRoadTiles: strayKeys.size,
    mainRoadTouchesHall: mainComps > 0,
    componentDetails: compSummaries,
    logisticsTotal: logistics.length,
    logisticsConnectedToMainRoad: logistics.filter(r => r.connectedToMainRoad).length,
    logisticsTouchingAnyRoad: logistics.filter(r => r.touchesAnyRoad).length,
    logisticsStrayOnly: logistics.filter(r => r.touchesStrayRoadOnly).length,
    declaredAccessTypes: [...new Set(rows.filter(r => r.hasAccessDef).map(r => r.type))],
    byType: LOGISTICS_TYPES.reduce((m, t) => {
      const list = logistics.filter(r => r.type === t);
      m[t] = {count: list.length, connectedToMain: list.filter(r => r.connectedToMainRoad).length, touchesAnyRoad: list.filter(r => r.touchesAnyRoad).length};
      return m;
    }, {}),
    buildings: rows,
  };
  return summary;
}

// 32p 基线：若现在把道路接入变成硬门槛，会怎样影响候选选址？只查询，不落规则。
function auditBaselineSites() {
  const file = path.resolve(ROOT, 'experiments/fixtures/f4-medium/seed2027-32-baseline.json');
  const raw = fs.readFileSync(file, 'utf8');
  const {sim, api} = bootGame(2027, {nativeRaw: raw, experimentPatch: PROBE_PATCH});
  const P = sim.experimentProbe;
  const roads = P.roads();
  const roadKeys = new Set(roads.map(r => key(r.gx, r.gz)));
  const out = {};
  for (const type of ['market', 'warehouse', 'barn', 'granary', 'tradingPost', 'mill']) {
    const sites = api.sites(type, 5000);
    let touchRoad = 0, touchMain = 0;
    for (const [x, z, rot] of sites) {
      const b = {type, x, z, rot: rot || 0};
      const cells = P.hasAccessDef(type) ? P.accessCells(b, 'cargo') : P.boundary(b);
      const any = cells.some(c => roadKeys.has(key(c.gx, c.gz)) || DIRS.some(([dx, dz]) => roadKeys.has(key(c.gx + dx, c.gz + dz))));
      if (any) touchRoad++;
      if (any) touchMain++;
    }
    out[type] = {legalSites: sites.length, sitesTouchingRoad: touchRoad, sitesTouchingMainRoad: touchMain};
  }
  return {file: 'experiments/fixtures/f4-medium/seed2027-32-baseline.json', roads: roads.length, legalSites: out};
}

const result = {
  generatedAt: new Date().toISOString(),
  method: {
    roadNode: 't.road (completed; wood/stone/bridge; excludes roadSite)',
    connectivity: '4-neighbour',
    mainRoadNetwork: 'road component touching hall boundary cells (equal or 4-adjacent)',
    buildingAccessCells: 'declared buildingAccessCells(b,cargo) when accessPoints exists; otherwise buildingAccessBoundaryCells(b) geometry only',
    strictRoadAccess: 'access cell is a road tile or 4-adjacent to a main-road tile',
  },
  saves: SAVES.map(auditSave),
  baselineSites: auditBaselineSites(),
};
fs.mkdirSync(path.dirname(OUT), {recursive: true});
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));

for (const s of result.saves) {
  console.log(`${s.id}: pop=${s.population} roads=${s.roadsCompleted} main=${s.mainRoadTiles} stray=${s.strayRoadTiles} comps=${s.roadComponents} | logistics ${s.logisticsConnectedToMainRoad}/${s.logisticsTotal} main-road, ${s.logisticsTouchingAnyRoad} touch any, ${s.logisticsStrayOnly} stray-only | declaredAccess=${s.declaredAccessTypes.join(',') || '-'}`);
  for (const b of s.buildings.filter(b => LOGISTICS_TYPES.includes(b.type))) {
    console.log(`  ${b.type}#${b.id}@(${b.x},${b.z}) def=${b.hasAccessDef} cells=${b.validAccessCells} walk=${b.walkableCells} onRoad=${b.roadOnCell} adj=${b.roadAdjacent4} main=${b.connectedToMainRoad}`);
  }
}
console.log('baseline legal sites:', JSON.stringify(result.baselineSites.legalSites));
console.log('wrote', path.relative(ROOT, OUT));
