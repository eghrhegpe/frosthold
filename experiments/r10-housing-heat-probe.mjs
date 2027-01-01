// R10-E 最小实现验证：按已入住住宅供暖 + 建筑自身热负荷/变体保温 + 变体持久化。
// 复用 experiments/balance/sim.mjs 的 VM（真实 stepWorld / placeBuilding），不跑长矩阵。
// 存档往返/拆建场景用本文件内的真实 localStorage VM（与 tests/verify_housing_r3.mjs 同法）。
// 运行：node experiments/r10-housing-heat-probe.mjs（需先 node build.mjs）
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { boot, setup } from './balance/sim.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
if (!fs.existsSync(htmlPath)) {
  console.error('请先运行 node build.mjs');
  process.exit(2);
}
const gameSrc = fs.readFileSync(htmlPath, 'utf8')
  .match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, '');

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures++;
}
const approx = (a, b, tol = 0.03) => Math.abs(a - b) <= b * tol + 1e-9;

function fresh(n = 3) {
  const s = boot({});
  setup(s, { scene: 'fixed', n });
  s.raid = Infinity;
  s.pop = Infinity;
  s.resources.food = 1e6;
  s.resources.firewood = 1e6;
  // 清空所有预建住宅的入住账，由用例精确布置。
  for (const b of s.buildings) if (['house', 'hall', 'dorm'].includes(b.type)) b.occupants = 0;
  return s;
}
function setPop(s, n) { s.villagers.length = n; }
// 持久化用例不关心初始议事厅入住账：清空所有住宅 occupants 与人口，避免兜底/议事厅热耗干扰断言。
function clearResidents(s) {
  zeroHousing(s);
  s.villagers.length = 0;
}
// 读档后人口为 0 会被 load() 的 `population||5` 回退补 5 人并重新分配议事厅；
// 供暖断言前显式清掉非目标住宅的占用账，只保留用例布置。
function zeroHousing(s) {
  for (const b of s.buildings) if (['house', 'hall', 'dorm'].includes(b.type)) b.occupants = 0;
}
function firstHouse(s) { return s.buildings.find(b => b.type === 'house' && b.progress === 1); }

async function advanceToWinter(s) {
  let guard = 0;
  while (s.season !== 3 && guard++ < 20000) s.stepWorld(0.05);
  if (s.season !== 3) throw new Error('未能进入冬季');
}
async function runWinter(s, seconds = 90) {
  const before = s.resources.firewood;
  let t = 0;
  while (s.season === 3 && t < seconds + 2) { s.stepWorld(0.05); t += 0.05; }
  return { used: before - s.resources.firewood, t };
}

console.log('# R10-E 住宅供暖最小验证\n');

// ── 1. 公式直算（p2.housingHeat.rate / building / factor / spec）────
{
  const s = fresh(3);
  const h = firstHouse(s);
  setPop(s, 0);
  check('空屋+无人：热耗 0', s.p2.housingHeat.rate() === 0);

  setPop(s, 1); h.occupants = 1;
  check('单人住整栋木屋：按整栋热负荷 0.036/s（3.24/冬，合住可分摊）', approx(s.p2.housingHeat.rate(), 0.036), `rate=${s.p2.housingHeat.rate()}`);

  h.occupants = 3;
  check('满住木屋：0.036/s（3.24/冬）', approx(s.p2.housingHeat.rate(), 0.036), `rate=${s.p2.housingHeat.rate()}`);
  check('木屋基础热负荷来自 buildingDefs.heatBase', s.p2.housingHeat.spec(h)?.heatBase === 0.036);
  check('木屋保温系数=1', s.p2.housingHeat.factor(h) === 1);

  h.variant = 'stone';
  h.occupants = 5;
  check('满住石屋：与木屋同为 0.036/s（3.24/冬）', approx(s.p2.housingHeat.rate(), 0.036), `rate=${s.p2.housingHeat.rate()}`);
  check('石屋系数=1（由 stoneHouse 定义提供）', s.p2.housingHeat.factor(h) === 1);
  check('石屋 spec.heatBase 与木屋同体量 0.036', s.p2.housingHeat.spec(h)?.heatBase === 0.036);

  h.variant = undefined;
  h.occupants = 3;
  const hall = s.buildings.find(b => b.type === 'hall');
  hall.occupants = 5; h.occupants = 0; setPop(s, 5);
  check('议事厅 5 人：0.06/s（定义热负荷）', approx(s.p2.housingHeat.rate(), 0.06), `rate=${s.p2.housingHeat.rate()}`);

  hall.occupants = 0; setPop(s, 5); // 无住宅占用账（旧档/超容）→ 人均兜底
  check('无占用账村民：人均兜底 0.06/s', approx(s.p2.housingHeat.rate(), 0.06), `rate=${s.p2.housingHeat.rate()}`);

  // 宿舍定义由 family 模块注册；50-world-step 启动时补齐 heatBase。
  const dorm = { type: 'dorm', progress: 1, occupants: 4 };
  check('宿舍 4 人：0.048/s（整栋定义热负荷，不按床位乘算）',
    approx(s.p2.housingHeat.building(dorm), 0.048), `rate=${s.p2.housingHeat.building(dorm)}`);
  check('未完工/无人入住的宿舍不耗柴',
    s.p2.housingHeat.building({ type: 'dorm', progress: 0, occupants: 4 }) === 0 &&
    s.p2.housingHeat.building({ type: 'dorm', progress: 1, occupants: 0 }) === 0);

  // 旧内存态 b.stone 仍被识别（迁移前的运行中对象）。
  const legacyStone = { type: 'house', stone: true };
  check('旧字段 b.stone=true 保持与石基变体相同的热负荷',
    JSON.stringify(s.p2.housingHeat.spec(legacyStone)) === JSON.stringify(s.p2.housingHeat.spec({ type: 'house', variant: 'stone' })));
  check('无变体标记的旧木屋系数=1', s.p2.housingHeat.factor({ type: 'house' }) === 1);
}

// ── 2. 真实冬季 stepWorld 积分 ───────────────────────────────────
{
  const s = fresh(3);
  const h = firstHouse(s);
  h.occupants = 3; setPop(s, 3);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：满住木屋耗柴≈3.24', approx(r.used, 3.24, 0.02), `used=${r.used.toFixed(3)} t=${r.t.toFixed(1)}`);
}
{
  const s = fresh(5);
  const h = firstHouse(s);
  h.occupants = 5; h.variant = 'stone'; setPop(s, 5);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：满住石屋耗柴≈3.24', approx(r.used, 3.24, 0.03), `used=${r.used.toFixed(3)}`);
}
{
  const s = fresh(1);
  const h = firstHouse(s);
  h.occupants = 1; setPop(s, 1);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：单人住木屋耗柴≈3.24（整栋热负荷，合住分摊）', approx(r.used, 3.24, 0.03), `used=${r.used.toFixed(3)}`);
}
{
  const s = fresh(0); setPop(s, 0);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：无人口/空屋不耗柴', r.used <= 1e-6, `used=${r.used}`);
}

// ── 3. 断柴不免疫：幸福目标下降（健康仅经既有断粮链，见报告）──────
{
  const s = fresh(3);
  const h = firstHouse(s); h.occupants = 3;
  await advanceToWinter(s);
  s.resources.firewood = 0;
  const before = s.resources.happiness;
  for (let i = 0; i < 400; i++) s.stepWorld(0.05); // 20s
  const after = s.resources.happiness;
  const target = s.p2.wellbeing.targets();
  check('断柴后幸福下降', after < before - 5, `before=${before.toFixed(1)} after=${after.toFixed(1)} warm=${target.warm}`);
  check('断柴时 warm=false', target.warm === false);
  check('柴不会被扣成负数', s.resources.firewood === 0);
}

// ── 4. 石基住宅建造：扣石料、记木需求、type=house+variant=stone、+5 床 ──
{
  const s = boot({});
  setup(s, { scene: 'fixed', n: 3 });
  const capBefore = s.popCap();
  const wood0 = s.resources.wood, stone0 = s.resources.stone;
  s.resources.wood = 200; s.resources.stone = 200;
  let site = null;
  for (const t of s.grid) {
    if (t.type === 'grass' && s.canPlace('stoneHouse', t.wx + 0.5, t.wz + 0.5, 0)) { site = [t.wx + 0.5, t.wz + 0.5]; break; }
  }
  check('找到可建石基住宅的地块', !!site);
  if (site) {
    const ok = s.placeBuilding('stoneHouse', site[0], site[1], 0);
    check('placeBuilding 成功', ok === true);
    const b = s.buildings.find(x => x.x === site[0] && x.z === site[1] && x.progress === 0);
    check('实际建筑 type=house（复用床位/家庭逻辑）', !!b && b.type === 'house', b?.type);
    check('变体写在建筑自身 b.variant="stone"', !!b && b.variant === 'stone', JSON.stringify(b?.variant));
    check('不再写 resources.stoneHouseKeys 坐标数组',
      !Array.isArray(s.resources.stoneHouseKeys), JSON.stringify(s.resources.stoneHouseKeys));
    check('建造需 25 木（配送阶段扣木）', b && b.materialsRequired === 25, `req=${b?.materialsRequired}`);
    check('石料在下单时立即扣 20', s.resources.stone === 180, `stone=${s.resources.stone}`);
    check('木材尚未在下单时扣除（走配送预留，与既有建筑一致）', s.resources.wood === 200);
    b.progress = 1; // 模拟完工
    check('完工后 popCap +5', s.popCap() === capBefore + 5, `${capBefore} -> ${s.popCap()}`);
  }
}

// ── 5. 存档往返：variant 直接持久化；旧 stoneHouseKeys 一次性迁移 ──
// 用真实 localStorage 的 VM（sim 桩把 setItem 做成 noop，无法测存档）。
const PERSIST_HOOK = `
globalThis.__persist = {
  get buildings(){return buildings}, get villagers(){return villagers}, get resources(){return resources},
  get grid(){return grid}, get p2(){return p2},
  get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  popCap, placeBuilding, canPlace, save, load, inspect, demolishSelected, stepWorld,
  insulationText, houseVariant,
  completeHouse(b){b.progress=1;return b},
  freeSpot(type){
    for(const t of grid){
      if(t.water||t.build) continue;
      const x=Math.round(t.wx),z=Math.round(t.wz);
      if(canPlace(type,x,z,0)) return [x,z];
    }
    return null;
  },
  houseAt(x,z){return buildings.find(b=>b.type==='house'&&b.x===x&&b.z===z)},
};`;

function bootPersist() {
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
    location: { search: '', reload() {} },
    navigator: { userAgent: 'node' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k), clear: () => store.clear(),
    },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + PERSIST_HOOK, { filename: 'r10-persist.js' }).runInContext(sandbox);
  return sandbox.__persist;
}
function makeStub() {
  const target = function () {};
  return new Proxy(target, {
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
}
// 5a. 新档：variant 随建筑白名单保存，读档直接恢复（不依赖 resources 坐标数组）。
{
  const s = bootPersist();
  s.resources.wood = 200; s.resources.stone = 200;
  const [x, z] = s.freeSpot('stoneHouse');
  check('持久化用例：找到石基住宅地块', !!x);
  s.placeBuilding('stoneHouse', x, z, 0, true);
  const b = s.houseAt(x, z);
  s.completeHouse(b);
  clearResidents(s); // 拆除守卫只看在住人口；存档人口为 0
  s.save();
  const raw = JSON.parse(s.savedRaw);
  check('新存档建筑含 variant="stone"',
    raw.buildings.some(bb => bb.type === 'house' && bb.variant === 'stone'),
    JSON.stringify(raw.buildings.map(bb => [bb.type, bb.variant])));
  check('新存档不再写 stoneHouseKeys', !('stoneHouseKeys' in raw.resources));

  const next = bootPersist();
  next.savedRaw = s.savedRaw;
  next.load();
  const b2 = next.houseAt(x, z);
  check('读档后 variant 直接恢复', !!b2 && b2.variant === 'stone', b2?.variant);
  check('同等保温系数不产生节柴文案', next.insulationText(b2) === '', next.insulationText(b2));
  zeroHousing(next);
  b2.occupants = 3; next.villagers.length = 3;
  check('读档恢复的石屋按整栋 0.036/s 计费',
    approx(next.p2.housingHeat.rate(), 0.036), `rate=${next.p2.housingHeat.rate()}`);
  check('afterLoad 重跑不丢 variant', (() => {
    next.p2.afterLoad.forEach(fn => fn());
    return next.houseAt(x, z)?.variant === 'stone';
  })());
}

// 5b. 旧档：resources.stoneHouseKeys 一次性迁移为 variant，迁移后删除并行状态。
{
  const s = bootPersist();
  s.resources.wood = 200; s.resources.stone = 200;
  const [x, z] = s.freeSpot('stoneHouse');
  s.placeBuilding('stoneHouse', x, z, 0, true);
  s.completeHouse(s.houseAt(x, z));
  clearResidents(s);
  s.save();
  const legacy = JSON.parse(s.savedRaw);
  for (const bb of legacy.buildings) if (bb.type === 'house') delete bb.variant;
  legacy.resources.stoneHouseKeys = [`${x},${z}`]; // 旧版坐标数组
  const legacyRaw = JSON.stringify(legacy);

  const old = bootPersist();
  old.savedRaw = legacyRaw;
  old.load();
  const b = old.houseAt(x, z);
  check('旧 stoneHouseKeys 档迁移：同坐标民居补 variant=stone', b?.variant === 'stone', b?.variant);
  check('迁移后删除 resources.stoneHouseKeys（不保留并行状态）',
    !Array.isArray(old.resources.stoneHouseKeys), JSON.stringify(old.resources.stoneHouseKeys));
  zeroHousing(old);
  b.occupants = 3; old.villagers.length = 3;
  check('迁移后石屋进入供暖计费（0.036/s）', approx(old.p2.housingHeat.rate(), 0.036));

  old.save();
  const raw2 = JSON.parse(old.savedRaw);
  check('迁移后再次存档：无 stoneHouseKeys、variant 仍在',
    !('stoneHouseKeys' in raw2.resources) &&
    raw2.buildings.some(bb => bb.type === 'house' && bb.variant === 'stone'));
}

// 5c. 拆石屋 → 同坐标建木屋 → 保存/读档仍是木屋（旧坐标数组误判的回归用例）。
{
  const s = bootPersist();
  s.resources.wood = 300; s.resources.stone = 300;
  const [x, z] = s.freeSpot('stoneHouse');
  s.placeBuilding('stoneHouse', x, z, 0, true);
  const stone = s.completeHouse(s.houseAt(x, z));
  clearResidents(s);
  s.inspect(stone);
  s.demolishSelected();
  check('石屋已拆除，地块释放', !s.houseAt(x, z));

  const ok = s.placeBuilding('house', x, z, 0, true);
  check('同坐标可建木屋', ok === true);
  const wood = s.completeHouse(s.houseAt(x, z));
  check('新木屋无 variant（非石基）', wood.variant == null, JSON.stringify(wood.variant));
  wood.occupants = 3;
  s.save();

  const next = bootPersist();
  next.savedRaw = s.savedRaw;
  next.load();
  const b2 = next.houseAt(x, z);
  check('存读档后同坐标仍是木屋（variant 未被旧坐标污染）',
    !!b2 && b2.variant == null && b2.type === 'house', JSON.stringify(b2?.variant));
  zeroHousing(next);
  b2.occupants = 3; next.villagers.length = 3;
  check('木屋按整栋 0.036/s 计费',
    approx(next.p2.housingHeat.rate(), 0.036), `rate=${next.p2.housingHeat.rate()}`);
  check('存档中没有任何 stoneHouseKeys',
    !('stoneHouseKeys' in JSON.parse(next.savedRaw).resources));
}

console.log(`\n${failures === 0 ? '全部通过' : `${failures} 项失败`}。`);
process.exit(failures ? 1 : 0);
