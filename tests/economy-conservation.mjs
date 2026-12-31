// 食物 / 面粉 / 木柴 / 工具 / 衣物统一守恒测试（只读测试，不修改生产代码）。
// 运行：node build.mjs && node tests/economy-conservation.mjs
//
// 总量口径（与 tests/material-conservation.mjs 的木材/矿石/皮革互补）：
//   即食食物 F = resources.food（含粮仓 foodStock 的派生总量）
//               + 磨坊机内/在途原粮 millGrain
//               + 尚未绑定磨坊的即食批次（foodKind 存在且非 flour，且 !l.mill）
//   面粉   Q = p2.flour.total()（全村库存 + 建筑缓存 + 送建筑在途）
//               + 未绑定目的地的地面/在途面粉批次
//   木柴   H = resources.firewood + buildingInputTotal('firewood') + 地面/在途 firewood 批次
//   工具   T = resources.tools + 地面/在途 tool 批次
//   衣物   C = resources.clothes + 地面/在途 clothes 批次
//
// 允许的源汇事件（不是搬运泄漏）：
//   - p2.jobs[*].work 的生产/消耗/转换（含磨坊磨粉、面包房烘焙、裁缝、铁匠、劈柴、采集、狩猎）
//   - 农田收割（不经过 p2.jobs[*].work，测试侧通过 dropGoods 只读包装识别 isField 批次）
//   - p2.food.consume 的实际扣减（日常口粮、新居民、狼群等）
//   - 冬季取暖实际烧掉的木柴（按住宅热负荷、衣物系数与可用本地/全村柴独立估算）
//   - p2.afterCycle 的工具磨损（按 toolWear + 周期磨损阈值独立计算）
//   - 施工清障掉木、施工完工耗木（沿用 material-conservation 的事件白名单）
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
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      if (p in t) return t[p];
      const v = makeStub(); t[p] = v; return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); },
    construct() { return makeStub(); },
    has() { return true; },
  });
}

const HOOK = `
let __fieldDropRecorder = null;
globalThis.__sim = {
  get villagers(){return villagers}, get buildings(){return buildings}, get resources(){return resources},
  get grid(){return grid}, get p2(){return p2}, get gameTime(){return gameTime}, get buildingDefs(){return buildingDefs},
  get groundLots(){return groundLots}, get seasonIndex(){return seasonIndex},
  get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  save, load, placeBuilding, canPlace, seedBuild, stepWorld, inspect, demolishSelected,
  finishLot, offerBuildingInputLot, buildingInputTotal, buildingAcceptsInput,
  installFieldDropRecorder(rec){ __fieldDropRecorder = rec; },
  installDropGoodsHook(){
    if (dropGoods.__mcFieldHook) return;
    const orig = dropGoods;
    const wrapped = function(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){
      const r = orig(v,b,kind,amount,leather,clearing,keepWorker,foodKind);
      if (__fieldDropRecorder && typeof isField==='function' && isField(b)) __fieldDropRecorder({kind,amount,leather,foodKind});
      return r;
    };
    wrapped.__mcFieldHook = true;
    dropGoods = wrapped;
  },
};`;

function boot() {
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    querySelector() { return makeStub(); },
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
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'economy-conservation.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

function firstSpot(sim, type, rot = 0) {
  for (const centralOnly of [true, false]) for (const t of sim.grid) {
    if (type !== 'mill' && centralOnly && (Math.abs(t.wx) > 4 || Math.abs(t.wz) > 4)) continue;
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (sim.canPlace(type, x, z, rot)) return [x, z];
  }
  return null;
}
const ZERO = () => ({ food: 0, flour: 0, firewood: 0, tools: 0, clothes: 0, wood: 0, ore: 0, leather: 0 });
const KEYS = Object.keys(ZERO());
const snap = sim => {
  const r = sim.resources, lots = sim.groundLots, bs = sim.buildings;
  const millGrain = bs.reduce((n, b) => n + (b.type === 'mill' ? (Number(b.millGrain) || 0) : 0), 0)
    + lots.reduce((n, l) => n + (l.mill ? (Number(l.amount) || 0) : 0), 0);
  const readyLots = lots.reduce((n, l) => n + (l.foodKind && l.foodKind !== 'flour' && l.kind !== 'flour' && !l.mill ? (Number(l.amount) || 0) : 0), 0);
  const food = (Number(r.food) || 0) + millGrain + readyLots;
  const flour = (sim.p2.flour?.total ? sim.p2.flour.total() : (Number(r.flour) || 0))
    + lots.reduce((n, l) => n + (((l.kind === 'flour' || l.foodKind === 'flour') && !l.dest) ? (Number(l.amount) || 0) : 0), 0);
  const firewood = (Number(r.firewood) || 0) + sim.buildingInputTotal('firewood')
    + lots.reduce((n, l) => n + (l.kind === 'firewood' ? (Number(l.amount) || 0) : 0), 0);
  const tools = (Number(r.tools) || 0) + lots.reduce((n, l) => n + (l.kind === 'tool' ? (Number(l.amount) || 0) : 0), 0);
  const clothes = (Number(r.clothes) || 0) + lots.reduce((n, l) => n + (l.kind === 'clothes' ? (Number(l.amount) || 0) : 0), 0);
  const wood = (Number(r.wood) || 0) + sim.buildingInputTotal('wood')
    + lots.reduce((n, l) => n + (l.kind === 'wood' ? (Number(l.amount) || 0) : 0), 0)
    + bs.reduce((n, b) => n + (b && !b.removed && b.progress < 1 ? (Number(b.materialsInTransit) || 0) + (Number(b.materialsDelivered) || 0) : 0), 0);
  const ore = (Number(r.ore) || 0) + sim.buildingInputTotal('ore')
    + lots.reduce((n, l) => n + (l.kind === 'ore' ? (Number(l.amount) || 0) : 0), 0);
  const leather = (Number(r.leather) || 0) + sim.buildingInputTotal('leather')
    + lots.reduce((n, l) => n + (l.kind === 'leather' ? (Number(l.amount) || 0) : 0) + (Number(l.leather) || 0), 0);
  const out = { food, flour, firewood, tools, clothes, wood, ore, leather };
  for (const k of KEYS) out[k] = +(Number(out[k]) || 0).toFixed(6);
  return out;
};
const sameSnap = (a, b, eps = 1e-4) => KEYS.every(k => Math.abs((a[k] || 0) - (b[k] || 0)) <= eps);
const addEvent = (ev, delta, sign = 1) => { for (const k of KEYS) ev[k] += sign * (delta[k] || 0); };
const diffSnap = (a, b) => Object.fromEntries(KEYS.map(k => [k, +((b[k] || 0) - (a[k] || 0)).toFixed(6)]));
const resetActors = sim => {
  for (const b of sim.buildings) b.active = false;
  for (const v of sim.villagers) {
    v.job = null; v.state = 'idle'; v.path = []; v.wait = 0;
    v.carry = null; v.carryAmount = 0; v.carryLeather = 0; v.lot = null; v.post = null;
  }
};
function addBuilding(sim, type) {
  const sp = firstSpot(sim, type); if (!sp) return null;
  sim.seedBuild(type, sp[0], sp[1]); const b = sim.buildings.at(-1);
  b.inputs = b.inputs || {}; return b;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
}

// ============ 1) 已知生产/转换配方 ============
{
  const sim = boot();
  sim.groundLots.length = 0;
  sim.resources.leather = 5; sim.resources.leatherUsed = 0; sim.resources.clothes = 0;
  resetActors(sim);
  const tl = addBuilding(sim, 'tailor');
  check('EC1.0 裁缝夹具可放置', !!tl);
  if (tl) {
    tl.active = true; tl.inputs.leather = 2;
    const v = sim.villagers[0];
    const a = snap(sim);
    const ok = sim.p2.jobs.tailor.work(v, tl);
    const z = snap(sim);
    check('EC1.1 裁缝 2 皮革 → 1 成衣批次：皮革 -2、成衣 +1，消耗账本 +2',
      ok && Math.abs((z.leather - a.leather) + 2) < 1e-6 && Math.abs((z.clothes - a.clothes) - 1) < 1e-6 && sim.resources.leatherUsed === 2,
      { ok, before: a, after: z, used: sim.resources.leatherUsed });
  }
  // 工具磨损阈值（40）：直接验证 afterCycle 的扣减事件
  const s = boot();
  s.resources.tools = 5; s.resources.toolWear = 39;
  s.p2.afterCycle(null, null, 1);
  const w1 = { tools: s.resources.tools, wear: s.resources.toolWear };
  s.resources.tools = 0; s.resources.toolWear = 39;
  s.p2.afterCycle(null, null, 1);
  const w2 = { tools: s.resources.tools, wear: s.resources.toolWear };
  check('EC1.2 工具磨损：39+1 消耗 1 件并归零；无工具时不累计磨损',
    w1.tools === 4 && w1.wear === 0 && w2.tools === 0 && w2.wear === 39, { w1, w2 });
}

// ============ 2) 住宅木柴缓存与面包房燃料拆除退款 ============
{
  const sim = boot();
  sim.groundLots.length = 0;
  sim.resources.firewood = 50; sim.resources.wood = 100;
  resetActors(sim);
  const house = addBuilding(sim, 'house');
  check('EC2.0 民居夹具可放置', !!house);
  if (house) {
    house.occupants = 1; house.active = true;
    const v = sim.villagers[0];
    const a = snap(sim);
    const lot = sim.offerBuildingInputLot(v, house, 'firewood');
    const mid = snap(sim);
    let inserted = 0;
    if (lot) { v.lot = lot; v.state = 'return'; v.job = null; sim.finishLot(v); inserted = house.inputs.firewood || 0; }
    const z = snap(sim);
    check('EC2.1 住宅木柴补料：批次在途与交付前后木柴总量不变，入柴垛不超容量',
      !!lot && lot.amount === 2 && inserted === 2 && sameSnap(a, mid) && sameSnap(a, z) && inserted <= (sim.p2.housingHeat?.capacity(house) ?? inserted),
      { offered: lot?.amount, inserted, cap: sim.p2.housingHeat?.capacity(house), before: a, mid, after: z });
  }
  const bakery = addBuilding(sim, 'bakery');
  if (bakery) {
    bakery.active = true; bakery.inputs = { flour: 3, firewood: 4 };
    const a = snap(sim);
    sim.inspect(bakery); sim.demolishSelected();
    const z = snap(sim);
    const salvage = Math.floor((sim.buildingDefs.bakery.cost.wood || 0) * .35);
    check('EC2.2 拆除面包房：面粉 3、木柴 4 缓存全部退回，木材仅增加 35% 回收',
      Math.abs(z.flour - a.flour) < 1e-6 && Math.abs(z.firewood - a.firewood) < 1e-6 && Math.abs((z.wood - a.wood) - salvage) < 1e-6,
      { before: a, after: z, salvage });
  } else check('EC2.2 面包房夹具可放置', false);
}

// ============ 3) 五年自动模拟：五类资源逐 tick 守恒 + 年度存读档 ============
const stats = (() => {
  const sim = boot();
  sim.resources.wood = 800; sim.resources.stone = 800;
  sim.resources.firewood = 12; sim.resources.tools = 20; sim.resources.ore = 0;
  sim.resources.leather = 5; sim.resources.clothes = 0;
  // 蔬菜/蛋白足够维持人口，谷物故意偏低以触发磨坊→面粉→面包房链路。
  sim.resources.foodTypes = { grain: 10, vegetable: 120, protein: 80, fruit: 0, bread: 0 };
  const placed = [], placeResult = {};
  for (const type of ['woodcutter', 'house', 'mine', 'blacksmith', 'tailor', 'hunter', 'mill', 'bakery', 'gather', 'granary']) {
    const sp = firstSpot(sim, type);
    if (!sp) { placeResult[type] = 'no-spot'; continue; }
    const ok = sim.placeBuilding(type, sp[0], sp[1], 0, true);
    placeResult[type] = !!ok; if (ok) placed.push(type);
  }
  check('EC3.1 五年模拟夹具建成 10 类建筑（含粮仓/水磨/面包房）', placed.length === 10, { placed, placeResult });

  const ev = ZERO();
  const byType = {};
  const fieldEvents = [];
  const fieldEventByKind = {};
  let workCalls = 0, wearEvents = 0, wearMismatch = 0, consumedCalls = 0, fieldCount = 0;
  sim.installDropGoodsHook();
  sim.installFieldDropRecorder(info => {
    const d = ZERO();
    if (info.kind === 'rawGrain' || info.kind === 'food' || info.kind === 'hunter') d.food = Number(info.amount) || 0;
    else if (info.kind === 'flour') d.flour = Number(info.amount) || 0;
    else if (info.kind === 'firewood') d.firewood = Number(info.amount) || 0;
    else if (info.kind === 'clothes') d.clothes = Number(info.amount) || 0;
    else if (info.kind === 'tool') d.tools = Number(info.amount) || 0;
    if (info.leather) d.leather = Number(info.leather) || 0;
    addEvent(ev, d);
    fieldCount++;
    const key = `${info.kind}/${info.foodKind || ''}`;
    fieldEventByKind[key] = (fieldEventByKind[key] || 0) + 1;
    if (fieldEvents.length < 5) fieldEvents.push({ kind: info.kind, amount: info.amount });
  });
  const installJobWrappers = () => {
    for (const [type, rule] of Object.entries(sim.p2.jobs)) {
      if (!rule || typeof rule.work !== 'function' || rule.work.__ecWrapped) continue;
      const orig = rule.work;
      const wrapped = function (v, b) {
        const before = snap(sim);
        const ok = orig.apply(this, arguments);
        const after = snap(sim);
        const d = diffSnap(before, after);
        for (const k of KEYS) if (Math.abs(d[k]) > 1e-9) ev[k] += d[k];
        if (ok) { workCalls++; byType[type] = (byType[type] || 0) + 1; }
        return ok;
      };
      wrapped.__ecWrapped = true;
      rule.work = wrapped;
    }
  };
  const installConsumeWrapper = () => {
    if (sim.p2.food.consume.__ecWrapped) return;
    const orig = sim.p2.food.consume;
    const wrapped = function (amt, reason) {
      const took = orig.call(this, amt, reason);
      ev.food -= Number(took) || 0;
      if (took > 0) consumedCalls++;
      return took;
    };
    wrapped.__ecWrapped = true;
    sim.p2.food.consume = wrapped;
  };
  const installWearWrapper = () => {
    if (sim.p2.afterCycle.__ecWrapped) return;
    const orig = sim.p2.afterCycle;
    const wrapped = function (v, b, wear = 1) {
      const excluded = !!(b && ['school', 'market', 'tradingPost'].includes(b.type));
      let expected = 0;
      if (!excluded && (Number(sim.resources.tools) || 0) > 0 && (Number(sim.resources.toolWear) || 0) + (Number(wear) || 1) >= 40) expected = -1;
      const toolsBefore = (Number(sim.resources.tools) || 0) + sim.groundLots.reduce((n, l) => n + (l.kind === 'tool' ? (Number(l.amount) || 0) : 0), 0);
      const r = orig.apply(this, arguments);
      const toolsAfter = (Number(sim.resources.tools) || 0) + sim.groundLots.reduce((n, l) => n + (l.kind === 'tool' ? (Number(l.amount) || 0) : 0), 0);
      if (Math.abs((toolsAfter - toolsBefore) - expected) > 1e-7) wearMismatch++;
      ev.tools += expected;
      if (expected) wearEvents++;
      return r;
    };
    wrapped.__ecWrapped = true;
    sim.p2.afterCycle = wrapped;
  };
  const installWrappers = () => { installJobWrappers(); installConsumeWrapper(); installWearWrapper(); };
  installWrappers();

  const expectedHeatBurn = dt => {
    if (sim.seasonIndex !== 3) return 0;
    const hh = sim.p2.housingHeat;
    if (!hh) return 0;
    const heatMult = (Number(sim.resources.clothes) || 0) > 0 && sim.p2.clothesFuelMult ? sim.p2.clothesFuelMult() : 1;
    let global = Number(sim.resources.firewood) || 0;
    let housed = 0, burn = 0;
    for (const b of sim.buildings) {
      if (!hh.spec(b)) continue;
      housed += b.occupants || 0;
      const rate = hh.building(b) * heatMult;
      if (!(rate > 0)) continue;
      const need = rate * dt;
      if (b.inputs) {
        const local = Math.max(0, Number(b.inputs.firewood) || 0);
        const take = Math.min(local, need);
        burn += take;
        const short = need - take;
        if (short > 1e-12) { burn += Math.min(global, short); global = Math.max(0, global - short); }
      } else {
        burn += Math.min(global, need); global = Math.max(0, global - need);
      }
    }
    const homeless = Math.max(0, sim.villagers.length - housed);
    if (homeless > 0) {
      const need = homeless * hh.perOccupant * heatMult * dt;
      burn += Math.min(global, need);
    }
    return burn;
  };

  let prevProgress = new Map(sim.buildings.map(b => [b, b.progress]));
  let badTicks = 0, completions = 0, completedWood = 0, clearedEvents = 0, heatTotal = 0;
  let loadBad = 0, refBad = 0, carryBad = 0, orphanCarry = 0, partitionBad = 0, foodSumBad = 0;
  const maxResidual = ZERO();
  const samples = [];
  const dt = 0.05, ticksPerYear = Math.round(360 / dt), years = 5;
  for (let i = 0; i < ticksPerYear * years; i++) {
    const before = snap(sim);
    const evBefore = { ...ev };
    const clearBefore = sim.buildings.reduce((n, b) => n + (Number(b.clearedWood) || 0), 0);
    const heat = expectedHeatBurn(dt);
    sim.stepWorld(dt);
    let compWood = 0;
    for (const b of sim.buildings) {
      const was = prevProgress.get(b);
      if (was !== undefined && was < 1 && b.progress >= 1) {
        compWood += Number(b.materialsDelivered) || 0;
        completions++;
      }
      prevProgress.set(b, b.progress);
    }
    const clearDelta = sim.buildings.reduce((n, b) => n + (Number(b.clearedWood) || 0), 0) - clearBefore;
    if (clearDelta > 1e-9) clearedEvents++;
    completedWood += compWood;
    heatTotal += heat;
    ev.firewood -= heat;
    ev.wood += clearDelta;
    ev.wood -= compWood;

    const after = snap(sim);
    const residual = {};
    for (const k of KEYS) {
      residual[k] = (after[k] - before[k]) - (ev[k] - evBefore[k]);
      maxResidual[k] = Math.max(maxResidual[k], Math.abs(residual[k]));
    }
    if (KEYS.some(k => Math.abs(residual[k]) > 1e-4)) {
      badTicks++;
      if (samples.length < 8) samples.push({ t: +sim.gameTime.toFixed(2), residual, before, after, dEv: diffSnap(evBefore, ev), heat, clearDelta, compWood });
    }
    if (i % 20 === 0) {
      for (const l of sim.groundLots) {
        if (l.dest && (!sim.buildings.includes(l.dest) || l.dest.removed)) refBad++;
        if (l.worker && l.worker.lot !== l) refBad++;
        if (!Number.isFinite(l.amount) || l.amount < -1e-9) partitionBad++;
      }
      for (const b of sim.buildings) {
        if (!b || b.removed || b.progress >= 1) continue;
        const carried = sim.villagers.reduce((n, v) => n + (v.job === b && v.carry === 'wood' ? (Number(v.carryAmount) || 0) : 0), 0);
        if (Math.abs(carried - (Number(b.materialsInTransit) || 0)) > 1e-5) carryBad++;
      }
      for (const v of sim.villagers) {
        if (v.carry === 'wood' && !v.lot && !(v.job && v.job.progress < 1)) orphanCarry++;
      }
      // 仓储分区与可食账本投影一致性（粮仓 foodStock/flourStock 是 resources 总量的物理分区，不能再相加一次）
      const ft = sim.resources.foodTypes || {};
      const ftSum = Object.values(ft).reduce((n, x) => n + (Number(x) || 0), 0);
      if (Math.abs(ftSum - sim.resources.food) > 1e-3) foodSumBad++;
      let gf = 0, gq = 0;
      for (const b of sim.buildings) {
        if (b.type !== 'granary' && b.type !== 'barn') continue;
        const foodStock = Number(b.foodStock) || 0, flourStock = Number(b.flourStock) || 0;
        if (foodStock < -1e-9 || flourStock < -1e-9 || !Number.isFinite(foodStock) || !Number.isFinite(flourStock)) partitionBad++;
        gf += foodStock; gq += flourStock;
      }
      if (gf > (Number(sim.resources.food) || 0) + 1e-4 || gq > (Number(sim.resources.flour) || 0) + 1e-4) partitionBad++;
    }
    if ((i + 1) % ticksPerYear === 0) {
      const pre = snap(sim);
      sim.save(); sim.load();
      prevProgress = new Map(sim.buildings.map(b => [b, b.progress]));
      installWrappers();
      const post = snap(sim);
      if (!sameSnap(pre, post)) loadBad++;
    }
  }
  const requiredJobs = ['mill', 'bakery', 'tailor', 'hunter', 'mine', 'blacksmith', 'woodcutter'];
  check('EC3.2 五年逐 tick 八类物资守恒：残差只来自白名单事件',
    badTicks === 0 && KEYS.every(k => maxResidual[k] <= 1e-4),
    { badTicks, maxResidual, samples });
  check('EC3.3 覆盖磨坊/面包房/裁缝/狩猎/采矿/铁匠/劈柴与农田收割、清障、完工、取暖、工具磨损',
    requiredJobs.every(k => (byType[k] || 0) > 0) && fieldCount > 0 &&
    clearedEvents > 0 && completions > 0 && heatTotal > 0 && wearEvents > 0 && consumedCalls > 0,
    { byType, workCalls, fieldCount, fieldEvents, fieldEventByKind, clearedEvents, completions, completedWood, heatTotal: +heatTotal.toFixed(3), wearEvents, consumedCalls });
  check('EC3.4 工具磨损事件严格符合 40 周期阈值（无多扣/漏扣）', wearMismatch === 0, { wearMismatch, wearEvents });
  check('EC3.5 每年末存读档前后八类物资总量不变', loadBad === 0, { loadBad });
  check('EC3.6 批次引用、施工在途/携带、仓储分区与 foodTypes 投影全程一致',
    refBad === 0 && carryBad === 0 && orphanCarry === 0 && partitionBad === 0 && foodSumBad === 0,
    { refBad, carryBad, orphanCarry, partitionBad, foodSumBad });
  return {
    placed, workCalls, byType, fieldCount, fieldEventByKind,
    clearedEvents, completions, completedWood, heatTotal: +heatTotal.toFixed(3),
    wearEvents, consumedCalls, badTicks, loadBad, refBad, carryBad, orphanCarry, partitionBad, foodSumBad,
    maxResidual, final: snap(sim),
    resources: { food: +sim.resources.food.toFixed(3), flour: +sim.resources.flour.toFixed(3), firewood: +sim.resources.firewood.toFixed(3), tools: sim.resources.tools, toolWear: sim.resources.toolWear, clothes: sim.resources.clothes },
    breadBaked: sim.resources.breadBaked || 0, flourUsed: sim.resources.flourUsed || 0, pop: sim.villagers.length, buildings: sim.buildings.length, lots: sim.groundLots.length,
  };
})();

console.log('ECONOMY-CONSERVATION-SUMMARY', JSON.stringify(stats));
console.log(`ECONOMY-CONSERVATION: ${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
