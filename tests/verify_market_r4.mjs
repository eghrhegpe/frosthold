// R4 Phase 3.4 仓储与市集：独立 node 验证（不改动 tests/core.mjs 的 132 项计数）。
// 运行：node tests/verify_market_r4.mjs
// 复用 core/housing 的 vm 惰性 DOM/THREE 桩，直接执行构建产物里的真实模块。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { BALANCE } from './balance-contracts.mjs';

const STORAGE = BALANCE.storage;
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
  get grid(){return grid}, get p2(){return p2},
  get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  foodCap, storageCapacity, barnCapacity,
  barns, markets, staffedMarkets, marketCoverage, isMarketCovered,
  placeBuilding, canPlace, inspect, save, load, stepWorld, spawnVillager,
  demolish(){ const el=document.getElementById('demolish'); if(el&&el.onclick) el.onclick(); },
  fast(sec, dt){ dt=dt||0.05; for(let i=0,n=Math.round(sec/dt);i<n;i++) stepWorld(dt); return gameTime; },
  complete(b){ b.progress=1; b.stage='complete'; if(b.site){b.site.visible=false} return b; },
  freeSpot(type){
    for(const t of grid){ if(t.water||t.build) continue; const x=Math.round(t.wx),z=Math.round(t.wz);
      if(canPlace(type,x,z,0)) return [x,z]; }
    return null;
  },
  overviewLine(){
    const lines=p2.pages.overviewLines.map(fn=>String(fn()).replace(/<[^>]+>/g,''));
    return lines.find(s=>typeof s==='string'&&s.startsWith('仓储与市集'))||null;
  },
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

// ---- 1. 默认开局：无 barn/market，foodCap=270，覆盖 0，总览行存在且为 0 ----
{
  const s = boot();
  check('R4.1a 默认无仓库/市集，foodCap 等于聚落堆场契约容量', s.foodCap() === STORAGE.depot, { cap: s.foodCap() });
  check('R4.1b barns/markets/staffed 均为空，覆盖 0/5',
    s.barns().length === 0 && s.markets().length === 0 && s.staffedMarkets().length === 0 &&
    s.marketCoverage().covered === 0 && s.marketCoverage().total === 5, s.marketCoverage());
  const line = s.overviewLine();
  check('R4.1c 总览追加行格式正确（仓库 0 · 市集 0 · 覆盖 0/5）',
    line === '仓储与市集 · 仓库 0 · 市集 0 · 覆盖居民 0/5', { line });
  // 跑 30 秒模拟：默认无建筑，容量与库存守恒方向不变（不新增 rnd，core 已锁随机序列）。
  const food0 = s.resources.food;
  s.fast(30);
  check('R4.1d 30s 后 foodCap 仍为聚落堆场契约容量，食物只减不增（无产出建筑）',
    s.foodCap() === STORAGE.depot && s.resources.food <= food0 + 1e-6,
    { food0, food1: s.resources.food });
  check('R4.1e storageCapacity 仅按仓型定义返回契约容量，未知或缺失类型为 0',
    s.storageCapacity({ type: 'granary' }) === STORAGE.granary &&
    s.storageCapacity({ type: 'barn' }) === STORAGE.barn &&
    s.storageCapacity({ type: 'house' }) === 0 && s.storageCapacity(null) === 0);
}

// ---- 2. 仓库：施工中不加容量；完工 +30，可实际入库并按仓型记账 ----
{
  const s = boot();
  const spot = s.freeSpot('barn');
  check('R4.2a 能找到 3×3 仓库位', !!spot, { spot });
  s.placeBuilding('barn', spot[0], spot[1], 0, true);
  const barn = s.buildings.at(-1);
  check('R4.2b 仓库施工中 foodCap 仍等于聚落堆场契约容量', barn.progress < 1 && s.foodCap() === STORAGE.depot, { p: barn.progress, cap: s.foodCap() });
  s.complete(barn);
  check('R4.2c 完工仓库按契约增加仓容，barns=1',
    s.foodCap() === STORAGE.depot + STORAGE.barn && s.barns().length === 1 && s.storageCapacity(barn) === STORAGE.barn,
    { cap: s.foodCap(), barns: s.barns().length });
  // 把食物补到契约总仓容：中央堆场装满后，溢出进入仓库 foodStock。
  const initialFood = s.resources.food;
  const totalCap = STORAGE.depot + STORAGE.barn;
  const gain = s.p2.food.add('grain', totalCap);
  check('R4.2d 入库受总仓容上限约束，且仓库承接溢出（barn.foodStock≈契约仓容）',
    approx(s.resources.food, totalCap) && approx(gain, totalCap - initialFood) && approx(barn.foodStock || 0, STORAGE.barn, 0.5),
    { food: s.resources.food, gain, barnStock: barn.foodStock });
  // 消耗时仓库存量被优先/同步扣减（p2.food.consume 遍历 granaries，barn 已并入）。
  const before = barn.foodStock || 0;
  s.p2.food.consume(10);
  check('R4.2e 消耗后总食物下降，仓库存量不异常增加',
    s.resources.food <= totalCap - 10 + 1e-6 && (barn.foodStock || 0) <= before + 1e-6,
    { food: s.resources.food, barnStock: barn.foodStock });
}

// ---- 3. 市集：完工但无工人不覆盖；安排工人后按半径统计；边界与远离判定 ----
{
  const s = boot();
  const spot = s.freeSpot('market');
  s.placeBuilding('market', spot[0], spot[1], 0, true);
  const m = s.complete(s.buildings.at(-1));
  check('R4.3a 市集完工但无小贩：staffed=0、覆盖 0',
    s.markets().length === 1 && s.staffedMarkets().length === 0 && s.marketCoverage().covered === 0,
    s.marketCoverage());

  const vs = s.villagers;
  // 1 人放在市集中心，其余移到 20 格外。
  vs[0].x = m.x; vs[0].z = m.z;
  for (let i = 1; i < vs.length; i++) { vs[i].x = m.x + 20; vs[i].z = m.z; }
  check('R4.3b 未上岗时即使站在半径内也不计覆盖', s.marketCoverage().covered === 0);

  // 安排小贩（workers 名册 + 岗位状态），覆盖应变为 1。
  vs[0].job = m; m.workers = [vs[0]]; vs[0].state = 'working';
  let cov = s.marketCoverage();
  check('R4.3c 在岗后中心居民被覆盖，covered=1/total=5，staffed=1',
    cov.staffed === 1 && cov.covered === 1 && cov.total === 5, cov);

  // 半径边界：正好 8 格仍算覆盖；9 格不算。
  vs[0].x = m.x + 8; vs[0].z = m.z;
  check('R4.3d 距离=8 计入（<=半径）', s.isMarketCovered(vs[0]) === true);
  vs[0].x = m.x + 8.01;
  check('R4.3e 距离>8 不计入', s.isMarketCovered(vs[0]) === false);
  vs[0].x = m.x;

  // 停用（active=false）等同于撤岗：staffed 归零、覆盖归零。
  m.active = false;
  check('R4.3f 停用市集后无在岗、无覆盖',
    s.staffedMarkets().length === 0 && s.marketCoverage().covered === 0);
  m.active = true;
}

// ---- 4. 覆盖居民的产出加成：同岗位 covered 比 uncovered 恰为 1.05；无市集时为 1 ----
{
  const s = boot();
  const spot = s.freeSpot('market');
  s.placeBuilding('market', spot[0], spot[1], 0, true);
  const m = s.complete(s.buildings.at(-1));
  const v0 = s.villagers[0];
  v0.x = m.x; v0.z = m.z; v0.job = m; m.workers = [v0];
  const vFar = { x: m.x + 50, z: m.z, job: { type: 'gather' } };
  const vNear = { x: m.x, z: m.z, job: { type: 'gather' } };
  const yNear = s.p2.yieldMult(vNear, { type: 'gather' });
  const yFar = s.p2.yieldMult(vFar, { type: 'gather' });
  check('R4.4a 覆盖居民 yieldMult 为未覆盖的 1.05 倍',
    yFar > 0 && approx(yNear / yFar, 1.05, 1e-9), { yNear, yFar, ratio: yNear / yFar });
  // 无在岗市集（撤掉工人）时加成消失。
  m.workers = [];
  const yNear2 = s.p2.yieldMult(vNear, { type: 'gather' });
  check('R4.4b 市集无人后加成消失（与远处一致）', approx(yNear2, yFar, 1e-9), { yNear2, yFar });
  // 市集不计入工具岗位数（适配 12 的 p2ToolPosts）：与无市集的同初始局面相比，岗位数不增加。
  const base = boot();
  const postsNoMarket = base.p2.tools.posts();
  const postsWithMarket = s.p2.tools.posts();
  check('R4.4c 市集不抬高工具岗位需求（有/无市集 posts 相等）',
    postsWithMarket === postsNoMarket, { postsNoMarket, postsWithMarket });
}

// ---- 5. 拆除：市集/仓库移除后容量与覆盖即时回落 ----
{
  const s = boot();
  const spotB = s.freeSpot('barn');
  s.placeBuilding('barn', spotB[0], spotB[1], 0, true);
  const barn = s.complete(s.buildings.at(-1));
  const spotM = s.freeSpot('market');
  s.placeBuilding('market', spotM[0], spotM[1], 0, true);
  const market = s.complete(s.buildings.at(-1));
  const v0 = s.villagers[0]; v0.x = market.x; v0.z = market.z; v0.job = market; market.workers = [v0];
  check('R4.5a 拆前 cap=堆场+仓库契约容量、覆盖 1', s.foodCap() === STORAGE.depot + STORAGE.barn && s.marketCoverage().covered === 1);

  s.inspect(market); s.demolish();
  check('R4.5b 拆除市集后建筑移除、覆盖归零',
    !s.buildings.includes(market) && s.markets().length === 0 && s.marketCoverage().covered === 0);

  s.inspect(barn); s.demolish();
  check('R4.5c 拆除仓库后 foodCap 回到聚落堆场契约容量',
    !s.buildings.includes(barn) && s.foodCap() === STORAGE.depot, { cap: s.foodCap() });
}

// ---- 6. 存档/读档回执：建筑与仓容持久化；工人不持久化（读档后需重新上岗） ----
{
  const s = boot();
  const spotB = s.freeSpot('barn');
  s.placeBuilding('barn', spotB[0], spotB[1], 0, true);
  const barn = s.complete(s.buildings.at(-1));
  const totalCap = STORAGE.depot + STORAGE.barn;
  s.p2.food.add('grain', totalCap); // 填满中央堆场并把溢出计入 barn
  const barnStock = barn.foodStock || 0;
  const spotM = s.freeSpot('market');
  s.placeBuilding('market', spotM[0], spotM[1], 0, true);
  const market = s.complete(s.buildings.at(-1));
  const v0 = s.villagers[0]; v0.x = market.x; v0.z = market.z; v0.job = market; market.workers = [v0];
  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('R4.6a 存档含 barn/market 且 barn 食物存量被保存',
    raw.buildings.some(b => b.type === 'barn' && b.progress === 1) &&
    raw.buildings.some(b => b.type === 'market' && b.progress === 1) &&
    approx(raw.buildings.find(b => b.type === 'barn').foodStock || 0, barnStock, 1e-6),
    { barnStock, savedBarn: raw.buildings.find(b => b.type === 'barn')?.foodStock });

  const next = boot();
  next.savedRaw = s.savedRaw;
  next.load();
  check('R4.6b 读档后仓库/市集仍在，foodCap=契约总仓容，barn 存量一致',
    next.barns().length === 1 && next.markets().length === 1 && next.foodCap() === totalCap &&
    approx(next.barns()[0].foodStock || 0, barnStock, 1e-6),
    { cap: next.foodCap(), stock: next.barns()[0]?.foodStock });
  // load 后 workers 统一清空（与所有生产建筑一致），覆盖为 0；重新安排后恢复。
  check('R4.6c 读档后市集工人清空、覆盖 0（AI 会重新分配）',
    next.staffedMarkets().length === 0 && next.marketCoverage().covered === 0);
  const m2 = next.markets()[0];
  const w = next.villagers[0];
  w.x = m2.x; w.z = m2.z; w.job = m2; m2.workers = [w];
  check('R4.6d 重新安排小贩后覆盖恢复', next.marketCoverage().covered === 1);
}

// ---- 7. 生产/人员页白名单与非生产建筑区分 ----
{
  const s = boot();
  check('R4.7a market 是 productive/job 类型，barn 不是',
    s.p2.isProductive('market') === true && s.p2.isJobType('market') === true &&
    s.p2.isProductive('barn') === false && s.p2.isJobType('barn') === false);
  check('R4.7b 建造页新增两行、生产白名单含 market',
    s.p2.pages.newBuild.some(r => r[0] === 'barn') &&
    s.p2.pages.newBuild.some(r => r[0] === 'market') &&
    s.p2.pages.productionTypes.includes('market'));
}

console.log(`\nR4 MARKET VERIFY SUMMARY: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
