// R3 P1-1 住房入住语义：独立守恒/迁移/三态验证（不改动 tests/core.mjs 的 132 项计数）。
// 运行：node tests/verify_housing_r3.mjs
// 复用 core.mjs 的 vm 惰性 DOM/THREE 桩，直接执行构建产物里的真实模块。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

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
  popCap, spawnVillager, removeLastVillager, save, load, placeBuilding, canPlace, inspect, stepWorld,
  demolish(){ const el=document.getElementById('demolish'); if(el&&el.onclick) el.onclick(); },
  growthBlockReason, houseOccupants, hallOccupants, totalOccupied, totalBeds, houseBeds,
  migrateHousingOccupancy, assignHome, releaseHome, reassignDisplacedHomes, houseKey,
  HALL_BEDS, HOUSE_BEDS,
  fast(sec, dt){ dt=dt||0.05; for(let i=0,n=Math.round(sec/dt);i<n;i++) stepWorld(dt); return gameTime; },
  // 直接把一栋民居置为完工（绕开施工动画/工时，仅用于床位单元验证）
  completeHouse(b){ b.progress=1; return b; },
  freeHouseSpot(){
    for(const t of grid){ if(t.water||t.build) continue; const x=Math.round(t.wx),z=Math.round(t.wz);
      if(canPlace('house',x,z,0)) return [x,z]; }
    return null;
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r3-housing.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra ?? ''); }
}
const hallOf = s => s.buildings.find(b => b.type === 'hall');
const housesOf = s => s.buildings.filter(b => b.type === 'house' && b.progress === 1);
function invariant(s, label) {
  const hall = hallOf(s);
  const houses = housesOf(s);
  const keyOf = b => `${b.x},${b.z}`;
  const valid = new Set([keyOf(hall), ...houses.map(keyOf)]);
  let sum = 0;
  for (const b of [hall, ...houses]) {
    const cap = b.type === 'hall' ? s.HALL_BEDS : s.HOUSE_BEDS;
    if ((b.occupants || 0) < 0 || (b.occupants || 0) > cap) {
      check(`${label}: ${b.type} 计数在 [0,${cap}]`, false, { occupants: b.occupants });
      return false;
    }
    sum += b.occupants || 0;
  }
  let keyed = 0;
  for (const v of s.villagers) {
    if (v.homeHouseKey == null) continue;
    keyed++;
    if (!valid.has(v.homeHouseKey)) {
      check(`${label}: 村民 key 可解析`, false, { key: v.homeHouseKey });
      return false;
    }
  }
  if (sum !== keyed) { check(`${label}: 建筑计数和(${sum})===有效 key 数(${keyed})`, false); return false; }
  check(`${label}: 床位守恒 sum(occupants)=${sum}=keyed=${keyed}, pop=${s.villagers.length}`, true);
  return true;
}

// ---- 1. 初始局面：议事厅 5 床，无民居 ----
{
  const s = boot();
  check('R3.1 初始 pop=5/cap=5', s.villagers.length === 5 && s.popCap() === 5, { pop: s.villagers.length, cap: s.popCap() });
  check('R3.1 议事厅 occupants=5，民居 0，已入住 5', hallOf(s).occupants === 5 && s.houseOccupants() === 0 && s.totalOccupied() === 5);
  check('R3.1 初始 5 人 key 全部指向议事厅', s.villagers.every(v => v.homeHouseKey === `${hallOf(s).x},${hallOf(s).z}`));
  invariant(s, 'R3.1 初始');
}

// ---- 2. 民居完工后分配：最少负载优先，每栋 ≤3 ----
{
  const s = boot();
  const spot = s.freeHouseSpot();
  s.placeBuilding('house', spot[0], spot[1], 0, true);
  const house = s.buildings.at(-1);
  s.completeHouse(house);
  check('R3.2 完工民居使 cap=8', s.popCap() === 8);
  s.resources.food = 100; s.resources.health = 85;
  for (let i = 0; i < 3; i++) s.spawnVillager();
  check('R3.2 新居民全部进入空民居（议事厅已满 5）', house.occupants === 3 && hallOf(s).occupants === 5, { house: house.occupants, hall: hallOf(s).occupants });
  check('R3.2 已入住 8/8', s.totalOccupied() === 8 && s.totalBeds() === 8);
  invariant(s, 'R3.2 分配');
}

// ---- 3. 减员释放床位 ----
{
  const s = boot();
  const spot = s.freeHouseSpot();
  s.placeBuilding('house', spot[0], spot[1], 0, true);
  const house = s.completeHouse(s.buildings.at(-1));
  for (let i = 0; i < 3; i++) s.spawnVillager();
  const removed = s.removeLastVillager();
  check('R3.3 removeLastVillager 释放民居床位（3→2）且 key 清空', house.occupants === 2 && removed.homeHouseKey === null && s.totalOccupied() === 7,
    { occ: house.occupants, key: removed.homeHouseKey });
  invariant(s, 'R3.3 减员');
}

// ---- 4. 拆房：容量不足时沿用硬守卫；容量足够时改派 ----
{
  const s = boot();
  const spotA = s.freeHouseSpot();
  s.placeBuilding('house', spotA[0], spotA[1], 0, true);
  const A = s.completeHouse(s.buildings.at(-1));
  for (let i = 0; i < 3; i++) s.spawnVillager();
  // 此时 cap=8/pop=8？不：初始 5 + 3 = 8。减员一名后更宽松；先测满员守卫：
  check('R3.4a 满员时拆房被守卫拦截（pop=cap=8）', (() => {
    s.inspect(A); s.demolish();
    return s.buildings.includes(A) && s.popCap() === 8;
  })());
  // 减员到 7：守卫条件 popCap-3=5 < 7 仍成立，依旧拦截（与既有 T4.5 一致）。
  s.removeLastVillager();
  s.inspect(A); s.demolish();
  check('R3.4b 仅 1 个空余床位时拆房仍被拦截（拆后 5 床 < 7 人）', s.buildings.includes(A) && A.occupants === 2, { occ: A.occupants, cap: s.popCap() });
  // 再建第二栋民居 B：cap=11，pop=7，拆 A 后 cap=8 足够。
  const spotB = s.freeHouseSpot();
  s.placeBuilding('house', spotB[0], spotB[1], 0, true);
  const B = s.completeHouse(s.buildings.at(-1));
  s.inspect(A); s.demolish();
  check('R3.4c 容量足够时 A 被拆除，居民改派到 B（B=2，无悬空 key）',
    !s.buildings.includes(A) && B.occupants === 2 && s.villagers.length === 7 &&
    s.villagers.every(v => v.homeHouseKey), { B: B.occupants, pop: s.villagers.length });
  invariant(s, 'R3.4 拆房改派');
}

// ---- 5. 存档往返：homeHouses + occupants，连续两次不漂移 ----
{
  const s = boot();
  const spot = s.freeHouseSpot();
  s.placeBuilding('house', spot[0], spot[1], 0, true);
  const house = s.completeHouse(s.buildings.at(-1));
  for (let i = 0; i < 3; i++) s.spawnVillager();
  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('R3.5a 存档含 homeHouses（长度=人口）与建筑 occupants',
    Array.isArray(raw.homeHouses) && raw.homeHouses.length === 8 &&
    raw.buildings.some(b => b.type === 'house' && b.occupants === 3), { n: raw.homeHouses?.length });
  const next = boot();
  next.savedRaw = s.savedRaw;
  next.load();
  check('R3.5b 读档后人口/容量/计数一致', next.villagers.length === 8 && next.popCap() === 8 &&
    next.hallOccupants() === 5 && next.houseOccupants() === 3 && next.totalOccupied() === 8);
  invariant(next, 'R3.5 读档');
  next.save();
  const raw2 = JSON.parse(next.savedRaw);
  check('R3.5c 二次存档 homeHouses 不漂移、occupants 仍为 3',
    raw2.homeHouses.length === 8 && raw2.buildings.find(b => b.type === 'house').occupants === 3);
  const next2 = boot();
  next2.savedRaw = next.savedRaw;
  next2.load();
  invariant(next2, 'R3.5 二次读档');
}

// ---- 6. 旧档迁移：无 homeHouses/occupants → 议事厅 5 + 民居按序 ≤3，标注推断 ----
{
  const s = boot();
  const spot = s.freeHouseSpot();
  s.placeBuilding('house', spot[0], spot[1], 0, true);
  s.completeHouse(s.buildings.at(-1));
  for (let i = 0; i < 3; i++) s.spawnVillager();
  s.save();
  const raw = JSON.parse(s.savedRaw);
  delete raw.homeHouses;
  for (const b of raw.buildings) delete b.occupants;
  s.savedRaw = JSON.stringify(raw);
  const old = boot();
  old.savedRaw = s.savedRaw;
  old.load();
  check('R3.6a 旧档推断：议事厅 5、民居 3、人口与容量不变',
    old.villagers.length === 8 && old.popCap() === 8 &&
    old.hallOccupants() === 5 && old.houseOccupants() === 3 && old.totalOccupied() === 8,
    { hall: old.hallOccupants(), house: old.houseOccupants() });
  check('R3.6b 旧档推断后每人有 key，且标注 homeHousesInferred',
    old.villagers.every(v => v.homeHouseKey) && old.resources.homeHousesInferred === true);
  invariant(old, 'R3.6 旧档推断');

  // 长度不符（损坏/部分写入）也走推断，不抛异常。
  const rawBad = JSON.parse(s.savedRaw);
  rawBad.homeHouses = [null];
  old.savedRaw = JSON.stringify(rawBad);
  let threw = false;
  try { old.load(); } catch (e) { threw = true; }
  check('R3.6c homeHouses 长度不符时回退推断且不抛异常', !threw && old.totalOccupied() === 8 && old.resources.homeHousesInferred === true);

  // 无民居的纯旧档（5 人）：全部归议事厅。
  const raw5 = JSON.parse(s.savedRaw);
  raw5.population = 5;
  raw5.buildings = raw5.buildings.filter(b => b.type !== 'house');
  delete raw5.homeHouses;
  const old5 = boot();
  old5.savedRaw = JSON.stringify(raw5);
  old5.load();
  check('R3.6d 无民居旧档 5 人全部推断到议事厅', old5.hallOccupants() === 5 && old5.houseOccupants() === 0 && old5.villagers.length === 5);
}

// ---- 7. 增长阻断三态 ----
{
  const s = boot(); // 5/5，食物/健康达标
  check('R3.7a 满员 → housing', s.growthBlockReason().code === 'housing', s.growthBlockReason());

  s.removeLastVillager(); // 4 人，有床
  s.resources.food = 19; s.resources.health = 85;
  check('R3.7b 缺粮 → food（优先于健康）', s.growthBlockReason().code === 'food');

  s.resources.food = 100; s.resources.health = 49;
  check('R3.7c 健康不足 → health', s.growthBlockReason().code === 'health');

  s.resources.health = 85;
  check('R3.7d 条件齐备 → ready', s.growthBlockReason().code === 'ready');
}

// ---- 8. R10 变体持久化：b.variant 随建筑白名单存档；旧 stoneHouseKeys 一次性迁移 ----
{
  const approx = (a, b, tol = 0.03) => Math.abs(a - b) <= b * tol + 1e-9;

  // 8a 新档直接持久化 variant，读档后石基供暖系数生效。
  {
    const s = boot();
    const [x, z] = s.freeHouseSpot();
    s.placeBuilding('stoneHouse', x, z, 0, true);
    const b = s.completeHouse(s.buildings.at(-1));
    check('R10.8a 石基住宅 type=house 且 b.variant=stone', b.type === 'house' && b.variant === 'stone');
    s.villagers.length = 0;
    s.save();
    const raw = JSON.parse(s.savedRaw);
    check('R10.8a 存档建筑含 variant=stone', raw.buildings.some(bb => bb.type === 'house' && bb.variant === 'stone'));
    check('R10.8a 新档不再写 resources.stoneHouseKeys', !('stoneHouseKeys' in raw.resources));

    const next = boot();
    next.savedRaw = s.savedRaw;
    next.load();
    const b2 = next.buildings.find(bb => bb.type === 'house' && bb.x === x && bb.z === z);
    check('R10.8a 读档恢复 variant=stone', b2?.variant === 'stone');
    for (const bb of next.buildings) if (['house', 'hall', 'dorm'].includes(bb.type)) bb.occupants = 0;
    b2.occupants = 3; next.villagers.length = 3;
    check('R10.8a 读档石屋按 0.6 计费（0.0216/s）', approx(next.p2.housingHeat.rate(), 0.0216),
      `rate=${next.p2.housingHeat.rate()}`);
  }

  // 8b 旧档：stoneHouseKeys 坐标数组一次性迁移为 variant，迁移后删除并行状态。
  {
    const s = boot();
    const [x, z] = s.freeHouseSpot();
    s.placeBuilding('stoneHouse', x, z, 0, true);
    s.completeHouse(s.buildings.at(-1));
    s.villagers.length = 0;
    s.save();
    const legacy = JSON.parse(s.savedRaw);
    for (const bb of legacy.buildings) if (bb.type === 'house') delete bb.variant;
    legacy.resources.stoneHouseKeys = [`${x},${z}`];

    const old = boot();
    old.savedRaw = JSON.stringify(legacy);
    old.load();
    const b = old.buildings.find(bb => bb.type === 'house' && bb.x === x && bb.z === z);
    check('R10.8b 旧坐标数组迁移为 variant=stone', b?.variant === 'stone', b?.variant);
    check('R10.8b 迁移后删除 stoneHouseKeys', !Array.isArray(old.resources.stoneHouseKeys));
    old.save();
    const raw2 = JSON.parse(old.savedRaw);
    check('R10.8b 二次存档无 stoneHouseKeys 且 variant 保留',
      !('stoneHouseKeys' in raw2.resources) &&
      raw2.buildings.some(bb => bb.type === 'house' && bb.variant === 'stone'));
  }

  // 8c 拆石屋→同坐标建木屋→存读档仍是木屋（旧坐标数组误标回归）。
  {
    const s = boot();
    const [x, z] = s.freeHouseSpot();
    s.placeBuilding('stoneHouse', x, z, 0, true);
    const stone = s.completeHouse(s.buildings.at(-1));
    s.villagers.length = 0;
    s.inspect(stone);
    s.demolish();
    check('R10.8c 石屋已拆除', !s.buildings.includes(stone));

    s.placeBuilding('house', x, z, 0, true);
    const wood = s.completeHouse(s.buildings.at(-1));
    check('R10.8c 同坐标新木屋无 variant', wood.variant == null);
    wood.occupants = 3;
    s.save();

    const next = boot();
    next.savedRaw = s.savedRaw;
    next.load();
    const b2 = next.buildings.find(bb => bb.type === 'house' && bb.x === x && bb.z === z);
    check('R10.8c 存读档后同坐标仍是木屋', b2?.variant == null && b2.type === 'house', b2?.variant);
    for (const bb of next.buildings) if (['house', 'hall', 'dorm'].includes(bb.type)) bb.occupants = 0;
    b2.occupants = 3; next.villagers.length = 3;
    check('R10.8c 木屋按整栋 0.036/s（非石基 0.0216）', approx(next.p2.housingHeat.rate(), 0.036),
      `rate=${next.p2.housingHeat.rate()}`);
  }
}

console.log(`\nR3 housing verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
