// 渔夫小屋（fisher）：独立 node 验证（不接入 tests/core.mjs 的计数）。
// 运行：node tests/verify_fisher.mjs
// 复用 core/housing 的 vm 惰性 DOM/THREE 桩，直接执行构建产物里的真实模块。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../experiments/game-api.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
if (!fs.existsSync(htmlPath)) {
  console.error('请先运行 node build.mjs（构建产物不入库）。');
  process.exit(2);
}
const html = fs.readFileSync(htmlPath, 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  const proxy = new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      if (p in t) return t[p];
      const v = makeStub();
      t[p] = v;
      return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); },
    construct() { return makeStub(); },
    has() { return true; },
  });
  return proxy;
}

const HOOK = `
globalThis.__sim = {
  get villagers(){return villagers}, get buildings(){return buildings}, get resources(){return resources},
  get groundLots(){return groundLots},get year(){return year},get seasonIndex(){return seasonIndex},setFishFixtureSeason(y,s){year=y;seasonIndex=s;seasonTime=0},
  get deliveries(){return deliveries}, get grid(){return grid}, get p2(){return p2},
  get buildingDefs(){return buildingDefs}, get materialVersion(){return MATERIAL_ECONOMY_VERSION}, get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  set raidTimer(v){raidTimer=v},
  placeBuilding, canPlace, save, load, stepWorld, makeBuilding, footprintCells, walkable, fisherWaterCount,
  fisheryStats, fisheryRangeText, fisheryWaterTiles, fisheryRawWaterTiles, siteFacts, maxJobs, gameApiObserve, gameApiExplain,
  demolishBuildingCore,
  fisherRangePreview(x,z,rot=0){mode='fisher';rotation=rot;return showWorkRange(x,z)},
  listBuildingModels, getBuildingModel,
  fast(sec, dt){ dt=dt||0.05; for(let i=0,n=Math.round(sec/dt);i<n;i++) stepWorld(dt); return gameTime; },
};`;

function boot() {
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    createElement() { return makeStub(); },
    addEventListener() {},
    body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { reload() {} },
    navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r4-market.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra ?? ''); }
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---- 1. 定义、模型与 UI 目录 ----
{
  const s = boot();
  // Independent fixed price expectations: current entity-material (D) and
  // the authorized historical material fixture are different native worlds.
  const legacy=bootGame(11,{legacyMaterialFixture:true,tutorial:false});
  const currentQuote=s.gameApiExplain({building:'fisher'}).building.cost.wood;
  const legacyQuote=legacy.api.explain({building:'fisher'}).building.cost.wood;
  check('F1.1 渔夫小屋定义存在且成本/占地/岗位符合契约',
    s.materialVersion===2 && s.buildingDefs.fisher && s.buildingDefs.fisher.cost.wood === 3 && currentQuote===3 &&
    legacy.sim.materialVersion===1 && legacy.sim.buildingDefs.fisher.cost.wood===12 && legacyQuote===12 &&
    s.buildingDefs.fisher.w === 2 && s.buildingDefs.fisher.d === 2 && s.buildingDefs.fisher.jobs === 2 && s.buildingDefs.fisher.recipe.outputs.food === 1,
    {currentVersion:s.materialVersion,currentQuote,legacyVersion:legacy.sim.materialVersion,legacyQuote,definition:s.buildingDefs.fisher});
  check('F1.2 渔夫小屋模型已注册且 makeBuilding 可生成',
    s.listBuildingModels().includes('fisher') && typeof s.getBuildingModel('fisher') === 'function' && !!s.makeBuilding('fisher', 3, 4, 0, 1));
  check('F1.3 建造页与生产页包含渔夫小屋',
    s.p2.pages.newBuild.some(r => r[0] === 'fisher') && s.p2.pages.productionTypes.includes('fisher') && !!s.p2.pages.productionDesc.fisher);
  check('F1.4 渔获写蛋白品类，不写肉类/皮革之外的额外品类',
    s.p2.food.kindFor({ job: { type: 'fisher' } }) === 'protein');
}

// ---- 2. 选址与锚定水域计数：按半径内真实水域格计算，不替代离水陆地 ----
function expectedWaterCells(s, x, z) {
  return s.grid.filter(t => t && t.type === 'water' && Math.hypot(t.wx - x, t.wz - z) <= 4.5 + 1e-9).length;
}
function expectedYield(w) {
  return w >= 3 ? 1 : 0;
}
{
  const s = boot();
  let shore = null, inland = null;
  const legal = [];
  const own = c => `${c.x},${c.z}`;
  for (const t of s.grid) {
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    const cells = s.footprintCells('fisher', x, z, 0);
    if (!cells.length || cells.some(c => !c || c.type === 'water' || c.build)) continue;
    const n = s.fisherWaterCount(cells);
    const keys = new Set(cells.map(own));
    const hasAccess = cells.some(c => [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dz]) => {
      const gx = c.x + dx, gz = c.z + dz;
      return !keys.has(`${gx},${gz}`) && s.walkable(gx, gz);
    }));
    const fp = new Set(cells);
    const q = s.fisheryStats({ type: 'fisher', x, z, rot: 0 }, fp);
    if (!shore && q.ready && hasAccess && s.canPlace('fisher', x, z, 0)) shore = { x, z, water: n, q };
    if (!inland && n === 0 && s.canPlace('fisher', x, z, 0) === false) inland = { x, z, water: n };
    if (q.ready && hasAccess && s.canPlace('fisher', x, z, 0)) legal.push({ x, z, q });
  }
  const qInland = s.fisheryStats({ type: 'fisher', x: inland?.x ?? 0, z: inland?.z ?? 0, rot: 0 });
  check('F2.1 能找到一个紧邻水域、可到达且可建造的渔夫小屋位置', !!shore && shore.q.ready, shore);
  check('F2.2 离水陆地方向即使地形允许也不能建渔夫小屋', !!inland && qInland.ready === false && qInland.batchYield === 0, { inland, qInland });
  check('F2.3 canPlace 对渔夫小屋执行水域邻接与最小水域格规则',
    !!shore && !!inland && s.canPlace('fisher', shore.x, shore.z, 0) === true && s.canPlace('fisher', inland.x, inland.z, 0) === false,
    { shore, inland });
  check('F2.4 放置预览的 footprint 统计与完工建筑统计一致，且按真实水域格独立复核',
    !!shore && (() => {
      const cells = new Set(s.footprintCells('fisher', shore.x, shore.z, 0));
      const q = s.fisheryStats({ type: 'fisher', x: shore.x, z: shore.z, rot: 0 }, cells);
      const expect = expectedWaterCells(s, shore.x, shore.z);
      return q.waterCells === expect && q.waterCells === shore.q.waterCells &&
        q.waterCells >= 3 && q.adjacentWater > 0 && q.ready === true &&
        q.batchYield === expectedYield(q.waterCells) && q.batchYield > 0;
    })(), shore);
  const distinctCells = new Set(legal.map(v => v.q.waterCells));
  const distinctYields = new Set(legal.map(v => v.q.batchYield));
  check('F2.5 不同近水点位有不同季容量，每批仍为整1',
    legal.length > 0 && legal.every(v => v.q.waterCells === expectedWaterCells(s, v.x, v.z) && v.q.batchYield === expectedYield(v.q.waterCells)) &&
    distinctCells.size > 1 && distinctYields.size === 1 && legal.every(v=>v.q.seasonCapacity===v.q.waterCells&&v.q.seasonRemaining===v.q.waterCells),
    { legalSpots: legal.length, distinctCells: [...distinctCells], distinctYields: [...distinctYields] });
  check('F2.6 地形产出文案包含有效水域、邻水、每批与 2 岗满员读数',
    !!shore && /有效水域 \d+ 格/.test(s.fisheryRangeText(shore.q)) && /每批 [0-9.]+ 蛋白\/人/.test(s.fisheryRangeText(shore.q)) &&
    /2 岗满员/.test(s.fisheryRangeText(shore.q)) && /半径 4.5 格/.test(s.fisheryRangeText(shore.q)));
  const rangeText = shore ? s.fisherRangePreview(shore.x, shore.z, 0) : '';
  check('F2.7 放置预览复用同一锚定水域计数与半径（4.5 格）',
    !!shore && rangeText.includes(`有效水域 ${shore.q.waterCells} 格`) && rangeText.includes('半径 4.5 格') && rangeText.includes(`每批 ${shore.q.batchYield} 蛋白/人`),
    rangeText);
}

// ---- 3. 实际生产：完工渔民小屋产出蛋白，不产皮革，不依赖鹿群 ----
{
  const s = boot();
  s.raidTimer = 1e9;
  s.buildings.forEach(b => { if (b.type !== 'hall' && b.type !== 'house') b.active = false; });
  s.resources.tools = 20;
  let shore = null;
  for (const t of s.grid) {
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    const cells = s.footprintCells('fisher', x, z, 0);
    if (!cells.length || cells.some(c => !c || c.type === 'water' || c.build)) continue;
    const keys = new Set(cells.map(c => `${c.x},${c.z}`));
    const hasAccess = cells.some(c => [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dz]) => {
      const gx = c.x + dx, gz = c.z + dz;
      return !keys.has(`${gx},${gz}`) && s.walkable(gx, gz);
    }));
    const q = s.fisheryStats({ type: 'fisher', x, z, rot: 0 }, new Set(cells));
    if (q.ready && hasAccess && s.canPlace('fisher', x, z, 0)) { shore = { x, z, q }; break; }
  }
  check('F3.1 找到生产测试用近水点位', !!shore, shore);
  const placed = !!shore && s.placeBuilding('fisher', shore.x, shore.z, 0, true);
  const b = s.buildings.at(-1);
  if (b && b.type === 'fisher') { b.progress = 1; b.stage = 'complete'; if (b.site) b.site.visible = false; }
  check('F3.2 免费施工位放置并完工，类型为 fisher',
    placed && b && b.type === 'fisher' && b.progress >= 1 && s.maxJobs(b) === 2,
    { placed, type: b && b.type, maxJobs: b && s.maxJobs(b) });
  const q = s.fisheryStats(b);
  const p0 = s.resources.foodTypes.protein, l0 = s.resources.leather;
  let gained=null;const catches=new Map(),d0=s.deliveries.food||0;
  for(let i=0;i<4000;i++){
    s.stepWorld(.05);for(const l of s.groundLots)if(l.source==='fisher')catches.set(l.id,{kind:l.kind,foodKind:l.foodKind,amount:l.amount,leather:l.leather});
    const gain=(s.deliveries.food||0)-d0;if(gain>=1){gained={gain,seconds:+(i*.05).toFixed(2)};break;}
  }
  check('F3.3 real worker delivers deposited protein',!!gained&&q.ready&&q.waterCells>=3,gained);
  const ledger=s.resources.fisheryForage;
  check('F3.3b real integer lots debit one actual water cell each',catches.size>0&&[...catches.values()].every(l=>l.kind==='food'&&l.foodKind==='protein'&&l.amount===1&&!l.leather)&&ledger?.key===s.year*4+s.seasonIndex&&Object.keys(ledger.used).length===catches.size&&Object.entries(ledger.used).every(([k,n])=>n===1&&s.grid[k].type==='water'));
  check('F3.4 捕鱼不产出皮革，也不要求鹿群',
    s.resources.leather === l0 && q.ready && q.waterCells >= 3,
    { leather0: l0, leather1: s.resources.leather, q });
  const detail = s.siteFacts(b);
  const obs = s.gameApiObserve();
  const obsFisher = obs.buildings.find(x => x.id === b.id);
  const exp = s.gameApiExplain({ building: 'fisher', x: b.x, z: b.z, rot: b.rot });
  check('F3.5 检视面板、GameAPI observe/explain 与锚定水域统计同源',
    detail[3].includes('有效水域') && detail[3].includes('每批') &&
    obsFisher && obsFisher.fishery && obsFisher.fishery.waterCells === q.waterCells && obsFisher.fishery.batchYield === q.batchYield &&
    exp.ok && exp.building && exp.building.fishery && exp.building.fishery.waterCells === q.waterCells && exp.building.fishery.batchYield === q.batchYield,
    { detail: detail[3], obsFisher: obsFisher && obsFisher.fishery, explain: exp.building && exp.building.fishery });

  // 存读档保留 fisher 建筑
  s.save();
  const raw = s.savedRaw;
  const restored = boot();
  restored.savedRaw = raw;
  restored.load();
  check('F3.6 存读档后渔夫小屋仍在世界里', restored.buildings.some(x => x.type === 'fisher'));
  check('F3.7 cold save preserves actual seasonal spend',JSON.stringify(restored.resources.fisheryForage)===JSON.stringify(s.resources.fisheryForage)&&restored.fisheryStats(restored.buildings.find(b=>b.type==='fisher')).seasonRemaining===s.fisheryStats(b).seasonRemaining);
}

// ---- 4. 多小屋限制：同一水域格只计入先建小屋（先建优先、不重复计数、无持久账本） ----
{
  const s = boot();
  s.raidTimer = 1e9;
  s.buildings.forEach(b => { if (b.type !== 'hall' && b.type !== 'house') b.active = false; });
  const sites = [];
  for (const t of s.grid) {
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    const cells = s.footprintCells('fisher', x, z, 0);
    if (!cells.length || cells.some(c => !c || c.type === 'water' || c.build)) continue;
    const keys = new Set(cells.map(c => `${c.x},${c.z}`));
    const hasAccess = cells.some(c => [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dz]) => {
      const gx = c.x + dx, gz = c.z + dz;
      return !keys.has(`${gx},${gz}`) && s.walkable(gx, gz);
    }));
    if (!hasAccess) continue;
    const fp = new Set(cells);
    const raw = s.fisheryRawWaterTiles({ type: 'fisher', x, z, rot: 0 }, fp);
    if (raw.length < 3 || s.fisherWaterCount(cells) < 1) continue;
    sites.push({ x, z, cells: keys, raw: new Set(raw.map(w => `${w.x},${w.z}`)), rawCount: raw.length });
  }
  const freshLegal = sites.filter(v => s.canPlace('fisher', v.x, v.z, 0));
  // 找同片水域上两个不重叠占地的点位：先建 A 后建 B，B 仍有 ≥3 格未占用水域。
  let pair = null;
  for (const A of freshLegal) {
    for (const B of freshLegal) {
      if (A === B) continue;
      const overlap = [...B.raw].filter(k => A.raw.has(k)).length;
      if (overlap <= 0 || B.rawCount - overlap < 3) continue;
      if ([...B.cells].some(k => A.cells.has(k))) continue;
      if (!pair || overlap > pair.overlap) pair = { A, B, overlap, residualB: B.rawCount - overlap };
    }
  }
  check('F4.1 默认地图存在同一水域可先建 A 后建 B 的两座小屋（B 仍有 ≥3 格未占用水域）', !!pair, pair && {
    A: { x: pair.A.x, z: pair.A.z, raw: pair.A.rawCount },
    B: { x: pair.B.x, z: pair.B.z, raw: pair.B.rawCount },
    overlap: pair.overlap, residualB: pair.residualB,
  });
  if (pair) {
    const placedA = s.placeBuilding('fisher', pair.A.x, pair.A.z, 0, true);
    const A = s.buildings.at(-1);
    if (A && A.type === 'fisher') { A.progress = 1; A.stage = 'complete'; if (A.site) A.site.visible = false; }
    const qA0 = s.fisheryStats(A);
    const qB = s.fisheryStats({ type: 'fisher', x: pair.B.x, z: pair.B.z, rot: 0 }, new Set(s.footprintCells('fisher', pair.B.x, pair.B.z, 0)));
    const bLegal = s.canPlace('fisher', pair.B.x, pair.B.z, 0);
    check('F4.2 先建 A 后，B 只得到未占用剩余水域格；重叠格不重复计数且季容量按有效格下降',
      placedA && qA0.waterCells === pair.A.rawCount && qA0.sharedWaterCells === 0 &&
      qB.rawWaterCells === pair.B.rawCount && qB.sharedWaterCells === pair.overlap &&
      qB.waterCells === pair.B.rawCount - pair.overlap && qB.ready === true && bLegal === true &&
      qB.batchYield === expectedYield(qB.waterCells) && qB.seasonCapacity===qB.waterCells&&qB.seasonCapacity<pair.B.rawCount,
      { qA0, qB, bLegal });
    const placedB = s.placeBuilding('fisher', pair.B.x, pair.B.z, 0, true);
    const B = s.buildings.at(-1);
    if (B && B.type === 'fisher') { B.progress = 1; B.stage = 'complete'; if (B.site) B.site.visible = false; }
    const qA1 = s.fisheryStats(A), qB1 = s.fisheryStats(B);
    const union = new Set([...pair.A.raw, ...pair.B.raw]);
    check('F4.3 放置并完工 B 后：A 产量不被后来者削减，两座合计有效水域格数等于水域并集（无重复计数）',
      placedB && qA1.waterCells === qA0.waterCells && qA1.batchYield === qA0.batchYield &&
      qB1.waterCells === qB.waterCells && qB1.sharedWaterCells === pair.overlap &&
      qA1.waterCells + qB1.waterCells === union.size &&
      s.fisheryRangeText(qB1).includes(`重叠 ${pair.overlap} 格未重复计入`),
      { qA1, qB1, union: union.size });
    // 玩家/检视/GameAPI 仍暴露同一份排他计数结果。
    const obs = s.gameApiObserve();
    const obsB = obs.buildings.find(x => x.id === B.id);
    const expB = s.gameApiExplain({ building: 'fisher', x: pair.B.x, z: pair.B.z, rot: 0 });
    const detailB = s.siteFacts(B);
    check('F4.4 检视面板、GameAPI observe/explain 对第二座小屋显示相同的有效/重叠水域格',
      obsB && obsB.fishery && obsB.fishery.waterCells === qB1.waterCells && obsB.fishery.sharedWaterCells === pair.overlap &&
      expB.ok && expB.building.fishery.waterCells === qB1.waterCells && expB.building.fishery.sharedWaterCells === pair.overlap &&
      detailB[3].includes(`有效水域 ${qB1.waterCells} 格`) && detailB[3].includes(`重叠 ${pair.overlap} 格`),
      { obs: obsB && obsB.fishery, exp: expB.building && expB.building.fishery, detail: detailB[3] });

    // 同一水域上被 A 占满的点位：即使原始水域 ≥3 格也不能再建（不能靠多铺小屋重复吃同一片水面）。
    let blocked = null;
    for (const C of sites) {
      if (C === pair.A || C === pair.B) continue;
      if ([...C.cells].some(k => pair.A.cells.has(k) || pair.B.cells.has(k))) continue;
      const qC = s.fisheryStats({ type: 'fisher', x: C.x, z: C.z, rot: 0 }, new Set(s.footprintCells('fisher', C.x, C.z, 0)));
      if (qC.rawWaterCells >= 3 && qC.sharedWaterCells > 0 && qC.waterCells < 3 && qC.adjacentWater > 0 && s.canPlace('fisher', C.x, C.z, 0) === false) {
        blocked = { C, qC };
        break;
      }
    }
    check('F4.5 原始水域足够但剩余未占用水域不足 3 格的第三点位被拒绝，并给出占用原因',
      !!blocked && blocked.qC.ready === false && blocked.qC.batchYield === 0 && blocked.qC.reason.includes('占用'),
      blocked && { x: blocked.C.x, z: blocked.C.z, qC: blocked.qC });

    // 存读档后按稳定建筑 ID 重算同一占用水域格，不新增持久账本。
    s.save();
    const rawSave = s.savedRaw;
    const restored = boot();
    restored.savedRaw = rawSave;
    restored.load();
    const rA = restored.buildings.find(x => x.type === 'fisher' && x.id === A.id);
    const rB = restored.buildings.find(x => x.type === 'fisher' && x.id === B.id);
    const rqA = rA && restored.fisheryStats(rA), rqB = rB && restored.fisheryStats(rB);
    check('F4.6 存读档后两座小屋按稳定建筑 ID 恢复相同排他计数与产量',
      !!rqA && !!rqB && rqA.waterCells === qA1.waterCells && rqB.waterCells === qB1.waterCells &&
      rqB.sharedWaterCells === pair.overlap && rqB.batchYield === qB1.batchYield,
      { rqA, rqB });

    // 拆除先建 A 后，其水域占用释放，B 回到完整原始水域口径。
    const aKeys=s.fisheryWaterTiles(A).map(t=>s.grid.indexOf(t)),bRawKeys=s.fisheryRawWaterTiles(B).map(t=>s.grid.indexOf(t));
    const overlapKey=bRawKeys.find(k=>aKeys.includes(k));s.resources.fisheryForage={key:s.year*4+s.seasonIndex,used:{[overlapKey]:1}};
    const spent=JSON.stringify(s.resources.fisheryForage),beforeB=s.fisheryStats(B),rm=s.demolishBuildingCore(A),qBAfterRemove=s.fisheryStats(B);
    check('F4.7b 拆除后仅释放未消费重叠水格',rm.ok&&Number.isInteger(overlapKey)&&beforeB.seasonRemaining===beforeB.waterCells&&qBAfterRemove.seasonRemaining===qBAfterRemove.waterCells-1&&JSON.stringify(s.resources.fisheryForage)===spent);
    check('F4.7 拆除先建小屋后释放水域格，后来小屋重新计入原先重叠的水域',
      qBAfterRemove.sharedWaterCells === 0 && qBAfterRemove.waterCells === pair.B.rawCount &&
      qBAfterRemove.batchYield === expectedYield(pair.B.rawCount),
      { qBAfterRemove });
  }
}

// ---- 5. 先下单预留语义：施工工地/暂停施工/停产/取消蓝图/存读档/水磨共置 ----
{
  function findPair(s) {
    const sites = [];
    for (const t of s.grid) {
      if (t.type === 'water' || t.build) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      const cells = s.footprintCells('fisher', x, z, 0);
      if (!cells.length || cells.some(c => !c || c.type === 'water' || c.build)) continue;
      const fp = new Set(cells);
      const raw = s.fisheryRawWaterTiles({ type: 'fisher', x, z, rot: 0 }, fp);
      if (raw.length < 3 || s.fisherWaterCount(cells) < 1) continue;
      sites.push({ x, z, cells: new Set(cells.map(c => `${c.x},${c.z}`)), raw: new Set(raw.map(w => `${w.x},${w.z}`)), rawCount: raw.length });
    }
    let pair = null;
    for (const A of sites) for (const B of sites) {
      if (A === B) continue;
      const overlap = [...B.raw].filter(k => A.raw.has(k)).length;
      if (overlap <= 0 || B.rawCount - overlap < 3) continue;
      if ([...B.cells].some(k => A.cells.has(k))) continue;
      if (!pair || overlap > pair.overlap) pair = { A, B, overlap, residualB: B.rawCount - overlap };
    }
    return pair;
  }
  const s = boot();
  s.raidTimer = 1e9;
  s.buildings.forEach(b => { if (b.type !== 'hall' && b.type !== 'house') b.active = false; });
  const pair = findPair(s);
  const placedA = pair && s.placeBuilding('fisher', pair.A.x, pair.A.z, 0, true);
  const A = s.buildings.at(-1);
  const placedB = pair && s.placeBuilding('fisher', pair.B.x, pair.B.z, 0, true);
  const B = s.buildings.at(-1);
  const qASite = A && s.fisheryStats(A);
  const qBSite = B && s.fisheryStats(B);
  check('F5.1 先下单的施工工地（progress=0）也预留水域格，后来工地只计剩余有效水域',
    !!pair && placedA && placedB && A.progress === 0 && B.progress === 0 &&
    qASite.waterCells === pair.A.rawCount && qBSite.rawWaterCells === pair.B.rawCount &&
    qBSite.sharedWaterCells === pair.overlap && qBSite.waterCells === pair.residualB && qBSite.ready === true,
    { qASite, qBSite });
  // 暂停施工（active=false）不释放占用。
  A.active = false;
  const qBPaused = s.fisheryStats(B);
  A.active = true;
  check('F5.2 暂停施工仍保留水域预留，不因工地暂停释放给后来小屋',
    qBPaused.waterCells === qBSite.waterCells && qBPaused.sharedWaterCells === pair.overlap && qBPaused.batchYield === qBSite.batchYield,
    { qBPaused });
  // 暂停状态存读档保留，并按稳定 ID 维持同一占用。
  s.save();
  const rawSave = s.savedRaw;
  const restored = boot();
  restored.savedRaw = rawSave;
  restored.load();
  const rA = restored.buildings.find(x => x.type === 'fisher' && x.id === A.id);
  const rB = restored.buildings.find(x => x.type === 'fisher' && x.id === B.id);
  const rqA = rA && restored.fisheryStats(rA), rqB = rB && restored.fisheryStats(rB);
  check('F5.3 施工工地存读档后按稳定 ID 恢复同一预留与有效水域',
    !!rA && !!rB && rqA.waterCells === qASite.waterCells && rqB.waterCells === qBSite.waterCells &&
    rqB.sharedWaterCells === pair.overlap && rqB.batchYield === qBSite.batchYield,
    { rqA, rqB });
  // 完工后停产（active=false）仍保留占用。
  A.progress = 1; A.stage = 'complete'; if (A.site) A.site.visible = false; A.active = false;
  const qBStopped = s.fisheryStats(B);
  check('F5.4 已完工小屋停产（active=false）仍保留水域占用，后来小屋不重新计入',
    qBStopped.waterCells === qBSite.waterCells && qBStopped.sharedWaterCells === pair.overlap && qBStopped.batchYield === qBSite.batchYield,
    { qBStopped });
  // 拆除已完工先下单小屋释放水域。
  const rmA = s.demolishBuildingCore(A);
  const qBReleased = s.fisheryStats(B);
  check('F5.5 拆除已完工先下单小屋后释放水域格，后来小屋恢复完整原始水域',
    rmA.ok === true && qBReleased.sharedWaterCells === 0 && qBReleased.waterCells === pair.B.rawCount,
    { rmA, qBReleased });

  // 取消施工蓝图（拆除工地）同样释放预留。
  const s2 = boot();
  s2.raidTimer = 1e9;
  s2.buildings.forEach(b => { if (b.type !== 'hall' && b.type !== 'house') b.active = false; });
  const p2 = findPair(s2);
  s2.placeBuilding('fisher', p2.A.x, p2.A.z, 0, true); const C = s2.buildings.at(-1);
  s2.placeBuilding('fisher', p2.B.x, p2.B.z, 0, true); const D = s2.buildings.at(-1);
  const qDBeforeCancel = s2.fisheryStats(D);
  const rmC = s2.demolishBuildingCore(C);
  const qDAfterCancel = s2.fisheryStats(D);
  check('F5.6 取消先下单的施工蓝图（拆除工地）后释放预留，后来工地恢复完整原始水域',
    rmC.ok === true && qDBeforeCancel.sharedWaterCells === p2.overlap && qDAfterCancel.sharedWaterCells === 0 && qDAfterCancel.waterCells === p2.B.rawCount,
    { rmC, qDBeforeCancel, qDAfterCancel });

  // 水磨与渔夫小屋不互相扣除水域产能：在渔夫小屋同一水域旁放水磨，水域读数不变。
  const s3 = boot();
  s3.raidTimer = 1e9;
  s3.buildings.forEach(b => { if (b.type !== 'hall' && b.type !== 'house') b.active = false; });
  let F = null;
  for (const t of s3.grid) {
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (!s3.canPlace('fisher', x, z, 0)) continue;
    const cells = s3.footprintCells('fisher', x, z, 0);
    const raw = s3.fisheryRawWaterTiles({ type: 'fisher', x, z, rot: 0 }, new Set(cells));
    const st = s3.fisheryStats({ type: 'fisher', x, z, rot: 0 }, new Set(cells));
    if (raw.length >= 3 && st.ready) { F = { x, z, cells, raw }; break; }
  }
  let millSpot = null;
  if (F) {
    const fCells = new Set(F.cells.map(c => `${c.x},${c.z}`));
    const rawKeys = new Set(F.raw.map(w => `${w.x},${w.z}`));
    for (const t of s3.grid) {
      if (t.type === 'water' || t.build) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (!s3.canPlace('mill', x, z, 0)) continue;
      const mc = s3.footprintCells('mill', x, z, 0);
      if (!mc.length || mc.some(c => !c || c.type === 'water' || c.build || fCells.has(`${c.x},${c.z}`))) continue;
      const touches = mc.some(c => [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dz]) => rawKeys.has(`${c.x + dx},${c.z + dz}`)));
      if (touches) { millSpot = { x, z, cells: mc }; break; }
    }
  }
  const qFBeforeMill = F && s3.fisheryStats({ type: 'fisher', x: F.x, z: F.z, rot: 0 }, new Set(s3.footprintCells('fisher', F.x, F.z, 0)));
  const placedMill = millSpot && s3.placeBuilding('mill', millSpot.x, millSpot.z, 0, true);
  const mill = s3.buildings.at(-1);
  if (mill && mill.type === 'mill') { mill.progress = 1; mill.stage = 'complete'; if (mill.site) mill.site.visible = false; }
  const qFAfterMill = F && s3.fisheryStats({ type: 'fisher', x: F.x, z: F.z, rot: 0 }, new Set(s3.footprintCells('fisher', F.x, F.z, 0)));
  check('F5.7 水磨与渔夫小屋共置同一水域不互相扣除：渔夫小屋原始/有效水域与单批产量不变',
    !!F && !!millSpot && placedMill === true && s3.buildings.some(b => b.type === 'mill' && !b.removed) &&
    qFBeforeMill.rawWaterCells === qFAfterMill.rawWaterCells && qFBeforeMill.waterCells === qFAfterMill.waterCells &&
    qFBeforeMill.batchYield === qFAfterMill.batchYield && qFAfterMill.sharedWaterCells === 0,
    { F: F && { x: F.x, z: F.z, raw: F.raw.length }, millSpot: millSpot && { x: millSpot.x, z: millSpot.z }, qFBeforeMill, qFAfterMill, placedMill });
}

// Explicit fixture for last-batch, same-season reconstruction and rollover.
{
 const s=boot();let site=null;
 for(const t of s.grid){const x=Math.round(t.wx),z=Math.round(t.wz);if(!s.canPlace('fisher',x,z,0))continue;site={x,z};break;}
 check('F6.1 found legal fishery',!!site);
 if(site){
  const init=JSON.stringify(s.resources.fisheryForage),preview=s.fisheryStats({type:'fisher',...site,rot:0});check('F6.2 preview read-only',preview.ready&&JSON.stringify(s.resources.fisheryForage)===init);
  s.placeBuilding('fisher',site.x,site.z,0,true);const b=s.buildings.at(-1);b.progress=1;b.stage='complete';
  const keys=s.fisheryWaterTiles(b).map(t=>s.grid.indexOf(t)),key=s.year*4+s.seasonIndex;
  s.resources.fisheryForage={key,used:Object.fromEntries(keys.slice(0,-1).map(k=>[k,1]))};
  const state=JSON.stringify(s.resources.fisheryForage),v=s.villagers[0];v.job=b;const q=s.fisheryStats(b);
  check('F6.3 exact integer tail',q.ready&&q.seasonRemaining===1&&q.batchYield===1&&JSON.stringify(s.resources.fisheryForage)===state);
  const beforeIds=new Set(s.groundLots.map(l=>l.id));s.p2.nonToolYieldMult=()=>1.05;
  const ok=s.p2.jobs.fisher.work(v,b),newLots=s.groundLots.filter(l=>!beforeIds.has(l.id)),spent=JSON.stringify(s.resources.fisheryForage);
  check('F6.4 last water cell produces exactly 1 protein no leather',ok===true&&newLots.length===1&&newLots[0].kind==='food'&&newLots[0].foodKind==='protein'&&newLots[0].amount===1&&!newLots[0].leather&&s.resources.fisheryForage.used[keys.at(-1)]===1&&Object.keys(s.resources.fisheryForage.used).length===keys.length);
  const beforeCount=s.groundLots.length,v2=s.villagers[1];v2.job=b;const fail=s.p2.jobs.fisher.work(v2,b);
  check('F6.5 exhausted stops assignment, placement remains legal',fail===false&&!s.p2.jobs.fisher.canAssign(b)&&s.fisheryStats(b).ready&&s.fisheryStats(b).seasonRemaining===0&&s.groundLots.length===beforeCount&&JSON.stringify(s.resources.fisheryForage)===spent);
  const rm=s.demolishBuildingCore(b),placed=s.placeBuilding('fisher',site.x,site.z,0,true),b2=s.buildings.at(-1);
  check('F6.6 rebuilding does not reset spent cells',rm.ok&&placed&&s.fisheryStats(b2).seasonRemaining===0&&JSON.stringify(s.resources.fisheryForage)===spent);
  b2.progress=1;b2.stage='complete';s.setFishFixtureSeason(s.year,(s.seasonIndex+1)%4);const newKey=s.year*4+s.seasonIndex,newPreview=s.fisheryStats(b2);
  check('F6.7 next-season read-only preview',newPreview.seasonRemaining===keys.length&&JSON.stringify(s.resources.fisheryForage)===spent);
  const v3=s.villagers[2];v3.job=b2;check('F6.8 next-season first real work spends one cell',s.p2.jobs.fisher.work(v3,b2)&&s.resources.fisheryForage.key===newKey&&Object.keys(s.resources.fisheryForage.used).length===1);
  for(const k of keys)s.grid[k].type='grass';const blocked=JSON.stringify(s.resources.fisheryForage),len=s.groundLots.length,v4=s.villagers[3];v4.job=b2;check('F6.9 losing water stops production/debit',!s.p2.jobs.fisher.canAssign(b2)&&s.p2.jobs.fisher.work(v4,b2)===false&&s.groundLots.length===len&&JSON.stringify(s.resources.fisheryForage)===blocked);
 }
}
console.log(`FISHER CONTRACTS ${pass}/${pass + fail}`);
if (fail) process.exitCode = 1;
