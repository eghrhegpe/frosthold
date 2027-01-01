// R5 Phase 3.4 补完：仓库 lot 容量统一 / barn 拆除存量守卫 / 市集多品类营养分发 / 读档。
// 运行：node tests/verify_market_r5.mjs
// 复用 r4 的 vm 惰性 DOM/THREE 桩，直接执行构建产物里的真实模块。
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
  target.querySelector = (selector) => {
    const key = `__query:${selector}`;
    return target[key] || (target[key] = makeStub());
  };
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
  foodCap, storageCapacity, barnCapacity, granaryCapacity,
  get groundLots(){return groundLots},
  probeStorage(lot, anyStore, reference=false){
    const origGlobal=storageGlobalUsed, origCheck=storageLotEligibility;
    let reads=0;
    storageGlobalUsed=function(...args){reads++;return origGlobal(...args)};
    if(reference)storageLotEligibility=l=>store=>storageRoom(store,l)>=lotDeliveryNeed(l)-1e-6;
    try{
      const accepts=storageCanStoreLot(lot), eligibleReads=reads;
      reads=0;
      const v=villagers[0], ap=stockpileApproach({x:v.x,z:v.z,lot},anyStore);
      const route=ap?{x:ap.x,z:ap.z,path:ap.path,pathCost:ap.pathCost,store:ap.store?.id??null}:null;
      return {accepts,route,eligibleReads,routeReads:reads};
    }finally{storageGlobalUsed=origGlobal;storageLotEligibility=origCheck}
  },
  barns, granaries, markets, staffedMarkets, marketCoverage, isMarketCovered, marketNutritionExtra,
  placeBuilding, canPlace, inspect, refreshHUD, save, load, stepWorld,
  demolish(){ const el=document.getElementById('demolish'); if(el&&el.onclick) el.onclick(); },
  fast(sec, dt){ dt=dt||0.05; for(let i=0,n=Math.round(sec/dt);i<n;i++) stepWorld(dt); return gameTime; },
  complete(b){ b.progress=1; b.stage='complete'; if(b.site){b.site.visible=false} return b; },
  freeSpot(type){
    for(const t of grid){ if(t.water||t.build) continue; const x=Math.round(t.wx),z=Math.round(t.wz);
      if(canPlace(type,x,z,0)) return [x,z]; }
    return null;
  },
  overviewLine(){
    // R5 UI 降噪给台账行包了 <span class="overview-ledger">；测试比较纯文本。
    const lines=p2.pages.overviewLines.map(fn=>String(fn()).replace(/<[^>]+>/g,''));
    return lines.find(s=>s.startsWith('仓储与市集'))||null;
  },
  inspectText(){ return document.getElementById('inspectText').textContent; },
  openSiteData(){ document.getElementById('siteData').onclick(); },
  siteData(){
    const el=document.getElementById('siteData');
    return { value: el.querySelector('small').textContent, title: el.title, detail: document.getElementById('inspectText').textContent };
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r5-market.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra ?? ''); }
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const placeComplete = (s, type) => {
  const spot = s.freeSpot(type);
  if (!spot) throw new Error(`no spot for ${type}`);
  s.placeBuilding(type, spot[0], spot[1], 0, true);
  return s.complete(s.buildings.at(-1));
};
// 把居民全部移到远离某点的位置，便于构造覆盖/未覆盖。
const scatter = (s, x, z, dist = 40) => {
  s.villagers.forEach((v, i) => { v.x = x + dist + i; v.z = z; });
};

// ---- 1. lot 容量统一：按独立仓容契约做容量-1/等于/加一/超量边界；读档迁移按仓型 ----
{
  const baseFood = 200; // 局部场景输入：低于堆场容量，全局余量不是单仓瓶颈
  const checkBoundary = (type, label) => {
    const cap = STORAGE[type];
    const amountFor = delta => delta === cap + 10 ? cap + 10 : cap + delta;
    for (const [delta, name] of [[-1, '容量-1'], [0, '等于容量'], [1, '容量+1'], [cap + 10, '超量批次']]) {
      const amount = amountFor(delta);
      const expected = Math.min(cap, amount);
      const s = boot();
      const store = placeComplete(s, type);
      s.resources.food = baseFood;
      const gain = s.p2.food.add('grain', amount, store, {});
      check(`R5.1 ${label} lot 边界${name}：最多入库 ${expected}，单仓不超契约容量`,
        approx(gain, expected, 1e-6) && approx(store.foodStock || 0, expected, 1e-6) &&
        approx(s.resources.food, baseFood + expected, 1e-6),
        { amount, expected, gain, stock: store.foodStock, food: s.resources.food });
    }
  };
  checkBoundary('barn', 'R5.1a barn');
  checkBoundary('granary', 'R5.1b granary');

  // 单账本语义：缺失的仓库存量默认 0，读档保留遗留超存总量不丢失、不偷偷按仓型重分摊。
  const m = boot();
  const b2 = placeComplete(m, 'barn');
  const legacyFood = STORAGE.depot + STORAGE.barn;
  m.resources.food = legacyFood;
  delete b2.foodStock;
  m.save();
  const next = boot();
  next.savedRaw = m.savedRaw;
  next.load();
  const loadedBarn = next.barns()[0];
  check('R5.1c 读档保留遗留超存食物总量，缺失的 barn 存量保持 0（单账本不按仓型重分摊）',
    approx(loadedBarn.foodStock || 0, 0, 1e-6) && approx(next.resources.food, legacyFood, 1e-6),
    { stock: loadedBarn.foodStock, food: next.resources.food });
}

// ---- 2. barn 拆除存量守卫：有食物/原粮不可拆；清空后可拆；granary 既有行为不回退 ----
{
  const s = boot();
  const barn = placeComplete(s, 'barn');
  barn.foodStock = 10;
  const foodBefore = s.resources.food;
  s.inspect(barn); s.demolish();
  check('R5.2a barn 有食物存量时禁止拆除，建筑与存量保留',
    s.buildings.includes(barn) && approx(barn.foodStock, 10) && approx(s.resources.food, foodBefore),
    { exists: s.buildings.includes(barn), stock: barn.foodStock });

  barn.foodStock = 0; barn.flourStock = 5;
  s.inspect(barn); s.demolish();
  check('R5.2b barn 有面粉存量时同样禁止拆除', s.buildings.includes(barn) && approx(barn.flourStock, 5));

  barn.flourStock = 0;
  s.inspect(barn); s.demolish();
  check('R5.2c 清空后 barn 可拆除，foodCap 回落到聚落堆场契约容量', !s.buildings.includes(barn) && s.foodCap() === STORAGE.depot);

  const g = boot();
  const granary = placeComplete(g, 'granary');
  granary.foodStock = 10;
  g.inspect(granary); g.demolish();
  check('R5.2d 粮仓存量守卫保持：有粮不可拆', g.buildings.includes(granary) && approx(granary.foodStock, 10));
  granary.foodStock = 0;
  g.inspect(granary); g.demolish();
  check('R5.2e 粮仓清空后可拆', !g.buildings.includes(granary));
}

// ---- 3. 市集多品类营养分发：公式可复算、默认/无人/无品类/未覆盖均为 0 ----
{
  const s = boot();
  check('R5.3a 默认无市集：extra=0，nutrition 原始均值=.75，health=85，pct=75',
    s.marketNutritionExtra() === 0 && s.p2.wellbeing.targets().marketNutritionExtra === 0 &&
    approx(s.p2.wellbeing.targets().nutrition, 0.75) &&
    approx(s.p2.wellbeing.targets().health, 85, 1e-6) &&
    s.p2.wellbeing.targets().nutritionPct === 75,
    s.p2.wellbeing.targets());
  check('R5.3b 默认总览行无营养后缀（与 R4 逐字一致）',
    s.overviewLine() === '仓储与市集 · 仓库 0 · 市集 0 · 覆盖居民 0/5', { line: s.overviewLine() });

  const m = placeComplete(s, 'market');
  const v0 = s.villagers[0];
  // 全员覆盖 + 四品类齐全；营养率统一 .4（避免 clamp 掩盖增量）。
  s.villagers.forEach(v => { v.x = m.x; v.z = m.z; });
  v0.job = m; m.workers = [v0];
  s.resources.foodTypes = { grain: 10, vegetable: 10, protein: 10, fruit: 10 };
  s.resources.food = 40;
  s.resources.nutritionRate = { grain: 0.4, vegetable: 0.4, protein: 0.4, fruit: 0.4 };
  const tFull = s.p2.wellbeing.targets();
  // extra = 0.05 × (5/5) × (4/4) = 0.05；有效营养 .45；健康 40+60×.45=67。
  check('R5.3c 全员覆盖且四品类齐全：extra=.05，health=67，pct=45，原始 nutrition 仍=.4',
    approx(s.marketNutritionExtra(), 0.05, 1e-9) && approx(tFull.marketNutritionExtra, 0.05, 1e-9) &&
    approx(tFull.nutrition, 0.4, 1e-9) && approx(tFull.health, 67, 1e-6) && tFull.nutritionPct === 45,
    tFull);
  const lineFull = s.overviewLine();
  check('R5.3d 总览行在有加成时追加「营养分发 +5.0%」后缀，前缀不变',
    /^仓储与市集 · 仓库 0 · 市集 1 · 覆盖居民 5\/5 · 营养分发 \+5\.0%$/.test(lineFull), { line: lineFull });

  // 部分覆盖 + 三品类（初始局面：fruit=0）：.05×(1/5)×(3/4)=.0075。
  scatter(s, m.x, m.z, 40);
  v0.x = m.x; v0.z = m.z;
  s.resources.foodTypes = { grain: 36, vegetable: 30, protein: 20, fruit: 0 };
  s.resources.food = 86;
  s.resources.nutritionRate = { grain: 0.4, vegetable: 0.4, protein: 0.4, fruit: 0.4 };
  const tPart = s.p2.wellbeing.targets();
  check('R5.3e 1/5 覆盖×3/4 品类：extra=.0075，health=64.45，pct=41（有效 .4075 四舍五入）',
    approx(s.marketNutritionExtra(), 0.0075, 1e-9) && approx(tPart.health, 64.45, 1e-6) &&
    tPart.nutritionPct === 41 && approx(tPart.nutrition, 0.4), tPart);

  // 撤岗：即使站在半径内也归零，健康回到基础值。
  m.workers = [];
  const tNoStaff = s.p2.wellbeing.targets();
  check('R5.3f 市集无工人时 extra=0、health=64',
    s.marketNutritionExtra() === 0 && tNoStaff.marketNutritionExtra === 0 && approx(tNoStaff.health, 64, 1e-6),
    tNoStaff);

  // 在岗但无人被覆盖：归零。
  m.workers = [v0];
  scatter(s, m.x, m.z, 40);
  check('R5.3g 在岗但覆盖为 0 时 extra=0', s.marketNutritionExtra() === 0);

  // 在岗、覆盖，但没有任何品类库存（多样性 0）：不产生分发加成。
  s.villagers.forEach(v => { v.x = m.x; v.z = m.z; });
  s.resources.foodTypes = { grain: 0, vegetable: 0, protein: 0, fruit: 0 };
  s.resources.food = 0;
  check('R5.3h 无品类库存时 extra=0（断粮惩罚仍由既有公式给出）',
    s.marketNutritionExtra() === 0, s.p2.wellbeing.targets());
}

// ---- 4. 读档：市集工人不持久化，读档瞬间加成 0，重新上岗后恢复；不新增持久化字段 ----
{
  const s = boot();
  const m = placeComplete(s, 'market');
  const v0 = s.villagers[0];
  s.villagers.forEach(v => { v.x = m.x; v.z = m.z; });
  v0.job = m; m.workers = [v0];
  s.resources.foodTypes = { grain: 10, vegetable: 10, protein: 10, fruit: 10 };
  s.resources.food = 40;
  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('R5.4a 不持久化 marketNutritionExtra（派生量）',
    !('marketNutritionExtra' in (raw.resources || {})), { keys: Object.keys(raw.resources || {}) });

  const next = boot();
  next.savedRaw = s.savedRaw;
  next.load();
  const m2 = next.markets()[0];
  check('R5.4b 读档后工人清空、extra=0（与 R4 一致）',
    next.staffedMarkets().length === 0 && next.marketNutritionExtra() === 0);
  const w = next.villagers[0];
  w.x = m2.x; w.z = m2.z; w.job = m2; m2.workers = [w];
  next.villagers.forEach(v => { if (v !== w) { v.x = m2.x + 40; v.z = m2.z; } });
  check('R5.4c 重新上岗且覆盖后加成恢复（1/5×4/4=.01）',
    approx(next.marketNutritionExtra(), 0.01, 1e-9), next.marketCoverage());
}

// ---- 5. barn 不扩展木柴/石料：当前无木/石上限模型，barn 只影响食物仓容 ----
{
  const s = boot();
  const cap0 = s.foodCap();
  s.resources.wood = 9999;
  s.resources.stone = 9999;
  check('R5.5a 木柴/石料无上限：极大值不触发截断，barn 不改变其存量',
    s.resources.wood === 9999 && s.resources.stone === 9999 && s.foodCap() === cap0);
  const barn = placeComplete(s, 'barn');
  check('R5.5b 完工 barn 仅按契约增加食物上限，木/石仍为极大值',
    s.foodCap() === cap0 + STORAGE.barn && s.resources.wood === 9999 && s.resources.stone === 9999,
    { cap: s.foodCap(), barn: !!barn });
}

// ---- 6. 检视面板：barn 显示真实仓容 30，granary 仍 120 ----
{
  const s = boot();
  const barn = placeComplete(s, 'barn');
  barn.foodStock = 10;
  s.inspect(barn); s.refreshHUD();
  s.openSiteData();
  const dataB = s.siteData();
  check('R5.6a barn 检视显示 10/契约仓容、库存标题与三层食物明细',
    dataB.value === `10/${STORAGE.barn}` && dataB.title === '本仓库存' &&
    /口粮 10\.0/.test(dataB.detail) && /面粉 0\.0（非即食）/.test(dataB.detail) &&
    /在途预留 0\.0/.test(dataB.detail), dataB);

  const g = boot();
  const granary = placeComplete(g, 'granary');
  granary.foodStock = 10;
  g.inspect(granary); g.refreshHUD();
  g.openSiteData();
  const dataG = g.siteData();
  check('R5.6b granary 检视显示 10/契约仓容、库存标题与三层食物明细',
    dataG.value === `10/${STORAGE.granary}` && dataG.title === '本仓库存' &&
    /口粮 10\.0/.test(dataG.detail) && /面粉 0\.0（非即食）/.test(dataG.detail) &&
    /在途预留 0\.0/.test(dataG.detail), dataG);
}

// ---- 7. 一次候选查询只读取一次全局仓容；保留每仓预留与寻路选择 ----
{
  const s=boot(), a=placeComplete(s,'granary'), b=placeComplete(s,'granary'), barn=placeComplete(s,'barn');
  a.foodStock=STORAGE.granary; b.foodStock=STORAGE.granary-3; barn.flourStock=STORAGE.barn-1;
  s.resources.food=STORAGE.depot+a.foodStock+b.foodStock;
  s.resources.flour=barn.flourStock;
  const reserved={id:8001,kind:'food',foodKind:'grain',store:b,worker:s.villagers[1],reserved:1,amount:1};
  s.groundLots.push(reserved);
  const signature=r=>JSON.stringify([r.accepts,r.route]);
  let equal=true, bounded=true;
  for(const paused of [false,true]){
    b.active=!paused;
    for(const kind of ['food','rawGrain','flour','hunter'])for(const store of [undefined,null,a,b,barn])for(const anyStore of [false,true]){
      const lot={id:8002,kind,foodKind:kind==='flour'?'flour':kind==='hunter'?'protein':'grain',store,amount:3};
      const optimized=s.probeStorage(lot,anyStore), original=s.probeStorage(lot,anyStore,true);
      equal&&=signature(optimized)===signature(original);
      bounded&&=optimized.eligibleReads<=1&&optimized.routeReads<=1;
    }
  }
  check('R5.7a 多仓共享全局余量不改部分交付、锁仓或寻路选择',equal&&bounded);
  b.active=true;
  const lot={id:8002,kind:'food',foodKind:'grain',amount:3};
  const fresh=s.probeStorage(lot,true), ref=s.probeStorage(lot,true,true);
  reserved.reserved=3;
  const after=s.probeStorage(lot,true);
  check('R5.7b 多仓只读一次全局余量，新的查询重新计算在途预留',
    fresh.accepts&&!after.accepts&&fresh.eligibleReads===1&&fresh.routeReads===1&&ref.eligibleReads===3&&ref.routeReads===3,
    {fresh,reference:ref,after});
}
console.log(`\nR5 MARKET COMPLETE VERIFY SUMMARY: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
