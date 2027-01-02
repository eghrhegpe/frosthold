// 木材 / 矿石 / 皮革统一守恒测试（只读测试，不修改生产代码）。
// 运行：node build.mjs && node tests/material-conservation.mjs
//
// 统一总量口径：
//   木材 W = 全村库存 + 建筑 wood 输入缓存 + 地面/在途 wood 批次
//           + 未完工工地(materialsInTransit + materialsDelivered)
//   矿石 O = 全村库存 + 建筑 ore 输入缓存 + 地面/在途 ore 批次
//   皮革 L = 全村库存 + 建筑 leather 输入缓存 + 地面/在途 leather 批次
//           + 狩猎等批次上附着的 l.leather
//
// 允许的源汇事件（不是搬运泄漏）：
//   - p2.jobs[*].work 内的生产/消耗（伐木、采矿、狩猎、劈柴、铁匠、裁缝）
//   - 工地清障树木新增木材（b.clearedWood 增量，与掉落批次同额）
//   - 施工完工把工地 materialsDelivered 转为已建资产
//   - 完工建筑拆除的 35% 木材回收；未完工工地拆除属于纯搬运，不应改变总量
// 其余状态变化（拆除缓存退回、部分补料、读档重绑、取消运输、finishLot）都必须守恒。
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
  get grid(){return grid}, get p2(){return p2}, get gameTime(){return gameTime}, get SIZE(){return SIZE},
  get buildingDefs(){return buildingDefs}, get groundLots(){return groundLots},
  get treePositions(){return treePositions}, get GRID_W(){return GRID_W},
  get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  save, load, placeBuilding, canPlace, seedBuild, stepWorld, inspect, demolishSelected, footprintCells,
  finishLot, offerBuildingInputLot,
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'material-conservation.js' }).runInContext(sandbox);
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
// MC5.3 must actually exercise construction clearing: pick a legal site whose
// footprint overlaps at least one standing tree (central starter spots are cleared).
function firstClearingSpot(sim, type, rot = 0) {
  const treeCells = new Set(sim.treePositions.map(p => p.cell));
  const W = sim.GRID_W;
  for (const t of sim.grid) {
    if (t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (!sim.canPlace(type, x, z, rot)) continue;
    const cells = sim.footprintCells(type, x, z, rot);
    if (cells.some(c => treeCells.has(c.z * W + c.x))) return [x, z];
  }
  return null;
}

// Independent observation: read raw fields directly instead of production aggregates or
// Number(x)||0 coercion, and fail loudly on non-finite/negative physical quantities.
function rawQty(label, value) {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`material-conservation invalid raw quantity ${label}=${String(value)}`);
  }
  return value;
}
function rawInputTotal(sim, key) {
  return sim.buildings.reduce((n, b) => {
    if (!b || !b.inputs || b.inputs[key] === undefined) return n;
    return n + rawQty(`building:${b.type || b.id}:inputs.${key}`, b.inputs[key]);
  }, 0);
}
const totalWood = sim => rawQty('resources.wood', sim.resources.wood)
  + rawInputTotal(sim, 'wood')
  + sim.groundLots.reduce((n, l) => n + (l.kind === 'wood' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0)
  + sim.buildings.reduce((n, b) => n + (b && !b.removed && b.progress < 1
    ? rawQty(`building:${b.type || b.id}:materialsInTransit`, b.materialsInTransit)
      + rawQty(`building:${b.type || b.id}:materialsDelivered`, b.materialsDelivered) : 0), 0);
const totalOre = sim => rawQty('resources.ore', sim.resources.ore)
  + rawInputTotal(sim, 'ore')
  + sim.groundLots.reduce((n, l) => n + (l.kind === 'ore' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
const totalLeather = sim => rawQty('resources.leather', sim.resources.leather)
  + rawInputTotal(sim, 'leather')
  + sim.groundLots.reduce((n, l) => n
    + (l.kind === 'leather' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0)
    + rawQty(`lot:${l.id}:leather`, l.leather), 0);
const snap = sim => ({ w: +totalWood(sim).toFixed(6), o: +totalOre(sim).toFixed(6), l: +totalLeather(sim).toFixed(6) });
const sameSnap = (a, b, eps = 1e-5) => Math.abs(a.w - b.w) <= eps && Math.abs(a.o - b.o) <= eps && Math.abs(a.l - b.l) <= eps;
const clearedWood = sim => sim.buildings.reduce((n, b) => n + rawQty(`building:${b.type || b.id}:clearedWood`, b.clearedWood), 0);

function resetActors(sim) {
  for (const b of sim.buildings) b.active = false;
  for (const v of sim.villagers) {
    v.job = null; v.state = 'idle'; v.path = []; v.wait = 0;
    v.carry = null; v.carryAmount = 0; v.carryLeather = 0; v.lot = null; v.post = null;
  }
}
function addBuilding(sim, type) {
  const sp = firstSpot(sim, type);
  if (!sp) return null;
  sim.seedBuild(type, sp[0], sp[1]);
  const b = sim.buildings.at(-1);
  b.inputs = b.inputs || {};
  return b;
}
function fixture() {
  const sim = boot();
  sim.groundLots.length = 0;
  sim.resources.wood = 50; sim.resources.ore = 10; sim.resources.leather = 5;
  sim.resources.stone = 50; sim.resources.firewood = 50;
  sim.resources.foodTypes = { grain: 100, vegetable: 0, protein: 0, fruit: 0, bread: 0 };
  resetActors(sim);
  const wc = addBuilding(sim, 'woodcutter');
  const bs = addBuilding(sim, 'blacksmith');
  const tl = addBuilding(sim, 'tailor');
  const site = addBuilding(sim, 'house');
  if (!wc || !bs || !tl || !site) return { sim, wc, bs, tl, site };
  wc.active = bs.active = tl.active = true;
  wc.inputs.wood = 4; bs.inputs.ore = 4; bs.inputs.wood = 2; tl.inputs.leather = 4;
  site.progress = 0; site.materialsRequired = 25; site.materialsDelivered = 7; site.materialsInTransit = 5;
  site.obstacles = []; site.obstacleIndex = 0; site.stage = 'materials';
  sim.groundLots.push(
    { id: 99301, x: 0, z: 0, kind: 'wood', amount: 3, since: 0 },
    { id: 99302, x: 0, z: 0, kind: 'ore', amount: 2, since: 0 },
    { id: 99303, x: 0, z: 0, kind: 'leather', amount: 1, since: 0 },
    { id: 99304, x: 0, z: 0, kind: 'hunter', foodKind: 'protein', amount: 4, leather: 2, since: 0 },
  );
  return { sim, wc, bs, tl, site };
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
}

// ============ 1) 生产岗位的已知消耗配方 ============
{
  const { sim, wc, bs, tl, site } = fixture();
  check('MC1.0 夹具建筑可放置', !!(wc && bs && tl && site));
  if (wc && bs && tl && site) {
    const v = sim.villagers[0];
    let a = snap(sim);
    const okW = sim.p2.jobs.woodcutter.work(v, wc); let b = snap(sim);
    check('MC1.1 劈柴消耗本地木材 1，总量变化恰好 -1', okW && Math.abs((b.w - a.w) + 1) < 1e-6, { okW, delta: b.w - a.w });
    resetActors(sim); wc.active = bs.active = tl.active = true;
    a = snap(sim);
    const okB = sim.p2.jobs.blacksmith.work(v, bs); b = snap(sim);
    check('MC1.2 铁匠消耗铁矿石 2、木材 1，总量变化恰好 -2 / -1', okB && Math.abs((b.o - a.o) + 2) < 1e-6 && Math.abs((b.w - a.w) + 1) < 1e-6, { okB, dOre: b.o - a.o, dWood: b.w - a.w });
    resetActors(sim); wc.active = bs.active = tl.active = true;
    a = snap(sim);
    const okT = sim.p2.jobs.tailor.work(v, tl); b = snap(sim);
    check('MC1.3 裁缝消耗皮革 2，总量变化恰好 -2', okT && Math.abs((b.l - a.l) + 2) < 1e-6, { okT, delta: b.l - a.l });
  }
}

// ============ 2) 建筑缓存部分补料 / 满仓拒收 ============
{
  const sim = boot();
  sim.groundLots.length = 0;
  sim.resources.wood = 50; sim.resources.ore = 10; sim.resources.leather = 5;
  resetActors(sim);
  const wc = addBuilding(sim, 'woodcutter');
  const bs = addBuilding(sim, 'blacksmith');
  const tl = addBuilding(sim, 'tailor');
  check('MC2.0 补料夹具建筑可放置', !!(wc && bs && tl));
  if (wc && bs && tl) {
    wc.active = bs.active = tl.active = true;
    bs.inputs = {}; wc.inputs = {}; tl.inputs = {};wc.stopAt=100;sim.resources.firewood=0;
    const cases = [
      ['MC2.1 铁匠矿石 7/8 只补 1', bs, 'ore', 7, 1, 8],
      ['MC2.2 铁匠木燃料 1/2 只补 1', bs, 'wood', 1, 1, 2],
      ['MC2.3 裁缝皮革 3/4 只补 1', tl, 'leather', 3, 1, 4],
      ['MC2.4 劈柴场木材 4/6 只补一枚真实木', wc, 'wood', 4, 1, 6],
      ['MC2.5 铁匠矿石 8/8 满仓拒绝', bs, 'ore', 8, 0, 8],
    ];
    for (const [label, b, key, current, expect, cap] of cases) {
      b.inputs[key] = current;
      const v = sim.villagers.find(x => !x.job && !x.lot) || sim.villagers[0];
      const before = snap(sim);
      const lot = sim.offerBuildingInputLot(v, b, key);
      const mid = snap(sim);
      let inserted = 0;
      if (lot) {
        v.lot = lot; v.state = 'return'; v.job = null;
        sim.finishLot(v);
        inserted = (b.inputs[key] || 0) - current;
      }
      const after = snap(sim);
      check(label, (lot ? lot.amount : 0) === expect && inserted === expect && b.inputs[key] <= cap &&
        sameSnap(before, mid) && sameSnap(before, after),
        { offered: lot ? lot.amount : null, inserted, local: b.inputs[key], cap, before, mid, after });
    }
  }
}

// ============ 3) 存档读档往返（含施工在途、建筑缓存与狩猎皮革批次） ============
{
  const { sim, wc, bs, tl, site } = fixture();
  if (!(wc && bs && tl && site)) {
    check('MC3.0 存读档夹具可放置', false);
  } else {
    const carrier = sim.villagers[0];
    carrier.job = site; carrier.carry = 'wood'; carrier.carryAmount = 5; carrier.state = 'toSite';
    const before = snap(sim);
    sim.save();
    const next = boot(); next.savedRaw = sim.savedRaw; next.load();
    const after = snap(next);
    const site2 = next.buildings.find(b => b.type === 'house' && b.progress < 1);
    const hunter2 = next.groundLots.find(l => l.kind === 'hunter');
    const cachedWood = next.buildings.find(b => b.type === 'woodcutter')?.inputs?.wood;
    const cachedOre = next.buildings.find(b => b.type === 'blacksmith')?.inputs?.ore;
    const cachedLeather = next.buildings.find(b => b.type === 'tailor')?.inputs?.leather;
    check('MC3.1 存档读档前后三类总量不变', sameSnap(before, after), { before, after });
    check('MC3.2 读档把工地 materialsInTransit 退回全村木材且不重复计数',
      !!site2 && site2.materialsInTransit === 0 && Math.abs(next.resources.wood - 55) < 1e-6,
      { transit: site2?.materialsInTransit, wood: next.resources.wood });
    check('MC3.3 读档保留建筑本地缓存、狩猎皮革和地面批次',
      cachedWood === 4 && cachedOre === 4 && cachedLeather === 4 && hunter2?.leather === 2 &&
      next.groundLots.filter(l => !l.dest).length === 4,
      { cachedWood, cachedOre, cachedLeather, hunterLeather: hunter2?.leather, lots: next.groundLots.length });

    // 完工建筑拆除：缓存进入地面批次，木料另有 35% 回收（明确的回收事件）
    for (const type of ['woodcutter', 'blacksmith', 'tailor']) {
      const b = next.buildings.find(x => x.type === type);
      if (!b) { check(`MC3.4 拆除 ${type} 成功`, false); continue; }
      const a = snap(next); next.inspect(b); next.demolishSelected(); const z = snap(next);
      const salvage = 0; // seedBuild never paid wood
      check(`MC3.4 拆除完工 ${type}：退回缓存且木材只增加 35% 回收 ${salvage}`,
        Math.abs((z.w - a.w) - salvage) < 1e-6 && Math.abs(z.o - a.o) < 1e-6 && Math.abs(z.l - a.l) < 1e-6,
        { before: a, after: z, salvage });
    }
    const siteAfter = next.buildings.find(b => b.progress < 1 && b.materialsRequired === 25);
    if (siteAfter) {
      const a = snap(next); next.inspect(siteAfter); next.demolishSelected(); const z = snap(next);
      check('MC3.5 拆除未完工工地：materialsDelivered 退回且总量不变', sameSnap(a, z), { before: a, after: z });
    } else check('MC3.5 未完工工地在读档后仍存在', false);

    // 地面批次交付：普通物资与带皮革的狩猎批次都必须守恒
    for (const kind of ['wood', 'ore', 'leather', 'hunter']) {
      const lot = next.groundLots.find(l => l.kind === kind);
      if (!lot) { check(`MC3.6 finishLot(${kind})`, false, 'missing lot'); continue; }
      const a = snap(next);
      const leatherBefore = Number(lot.leather) || 0;
      const v = next.villagers.find(x => !x.job) || next.villagers[0];
      v.lot = lot; lot.worker = v; v.state = 'return'; v.job = null;
      next.finishLot(v);
      const z = snap(next);
      check(`MC3.6 finishLot(${kind}) 总量不变且批次结清`, sameSnap(a, z) && !next.groundLots.includes(lot) && (lot.leather || 0) === 0,
        { before: a, after: z, leatherBefore, leatherAfter: lot.leather || 0 });
    }
  }
}

// ============ 4) 未完工工地 + 载木村民拆除 ============
{
  const { sim, site } = fixture();
  if (!site) check('MC4.0 施工拆除夹具可放置', false);
  else {
    const v = sim.villagers[0];
    v.job = site; v.carry = 'wood'; v.carryAmount = 5; v.state = 'toSite';
    const before = snap(sim);
    sim.inspect(site); sim.demolishSelected();
    const after = snap(sim);
    check('MC4.1 拆除带在途木材的未完工工地：总量不变且村民释放',
      sameSnap(before, after) && !sim.buildings.includes(site) && v.job === null && v.carry === null && v.carryAmount === 0,
      { before, after, state: v.state, carry: v.carry });
  }
}

// ============ 5) 五年自动模拟：逐 tick 事件守恒 + 年度存读档 ============
const stats = process.argv.includes('--quick')?null:(() => {
  const sim = boot();
  sim.resources.wood = 500; sim.resources.stone = 500;
  sim.resources.foodTypes = { grain: 200, vegetable: 0, protein: 0, fruit: 0, bread: 0 };
  const placed = [];
  for (const type of ['woodcutter', 'house', 'mine', 'blacksmith', 'tailor', 'hunter']) {
    const sp = type === 'house'
      ? (firstClearingSpot(sim, type) || firstSpot(sim, type))
      : firstSpot(sim, type);
    if (sp && sim.placeBuilding(type, sp[0], sp[1], 0, true)) placed.push(type);
  }
  check('MC5.1 五年模拟夹具建成 6 类建筑', placed.length === 6, { placed });

  const ev = { w: 0, o: 0, l: 0 };
  const byType = {};
  let workCalls = 0;
  const installJobWrappers = () => {
    for (const [type, rule] of Object.entries(sim.p2.jobs)) {
      if (!rule || typeof rule.work !== 'function' || rule.work.__mcWrapped) continue;
      const orig = rule.work;
      const wrapped = function (v, b) {
        const before = snap(sim);
        const ok = orig.apply(this, arguments);
        const after = snap(sim);
        const d = { w: after.w - before.w, o: after.o - before.o, l: after.l - before.l };
        if (Math.abs(d.w) > 1e-9 || Math.abs(d.o) > 1e-9 || Math.abs(d.l) > 1e-9) {
          ev.w += d.w; ev.o += d.o; ev.l += d.l;
        }
        if (ok) { workCalls++; byType[type] = (byType[type] || 0) + 1; }
        return ok;
      };
      wrapped.__mcWrapped = true;
      rule.work = wrapped;
    }
  };
  installJobWrappers();

  let prevProgress = new Map(sim.buildings.map(b => [b, b.progress]));
  const maxResidual = { w: 0, o: 0, l: 0 };
  let badTicks = 0, completions = 0, completedWood = 0, clearedEvents = 0;
  let loadBad = 0, refBad = 0, carryBad = 0, orphanCarry = 0;
  const samples = [];
  const dt = 0.05, ticksPerYear = Math.round(360 / dt), years = 5;
  for (let i = 0; i < ticksPerYear * years; i++) {
    const before = snap(sim);
    const evBefore = { ...ev };
    const clearBefore = clearedWood(sim);
    sim.stepWorld(dt);
    let compWood = 0;
    for (const b of sim.buildings) {
      const was = prevProgress.get(b);
      if (was !== undefined && was < 1 && b.progress >= 1) {
        compWood += (Number(b.materialsDelivered) || 0);
        completions++;
      }
      prevProgress.set(b, b.progress);
    }
    completedWood += compWood;
    const clearDelta = clearedWood(sim) - clearBefore;
    if (clearDelta > 1e-9) clearedEvents++;
    const after = snap(sim);
    const rw = (after.w - before.w) - (ev.w - evBefore.w) - clearDelta + compWood;
    const ro = (after.o - before.o) - (ev.o - evBefore.o);
    const rl = (after.l - before.l) - (ev.l - evBefore.l);
    maxResidual.w = Math.max(maxResidual.w, Math.abs(rw));
    maxResidual.o = Math.max(maxResidual.o, Math.abs(ro));
    maxResidual.l = Math.max(maxResidual.l, Math.abs(rl));
    if (Math.abs(rw) > 1e-5 || Math.abs(ro) > 1e-5 || Math.abs(rl) > 1e-5) {
      badTicks++;
      if (samples.length < 5) samples.push({ t: +sim.gameTime.toFixed(2), rw: +rw.toFixed(6), ro: +ro.toFixed(6), rl: +rl.toFixed(6), before, after, clearDelta, compWood });
    }
    if (i % 20 === 0) {
      for (const l of sim.groundLots) {
        if (l.dest && (!sim.buildings.includes(l.dest) || l.dest.removed)) refBad++;
        if (l.worker && l.worker.lot !== l) refBad++;
      }
      for (const b of sim.buildings) {
        if (!b || b.removed || b.progress >= 1) continue;
        const carried = sim.villagers.reduce((n, v) => n + (v.job === b && v.carry === 'wood' ? (Number(v.carryAmount) || 0) : 0), 0);
        if (Math.abs(carried - (Number(b.materialsInTransit) || 0)) > 1e-5) carryBad++;
      }
      for (const v of sim.villagers) {
        if (v.carry === 'wood' && !v.lot && !(v.job && v.job.progress < 1)) orphanCarry++;
      }
    }
    if ((i + 1) % ticksPerYear === 0) {
      const pre = snap(sim);
      sim.save(); sim.load();
      prevProgress = new Map(sim.buildings.map(b => [b, b.progress]));
      installJobWrappers();
      const post = snap(sim);
      if (!sameSnap(pre, post)) loadBad++;
    }
  }
  check('MC5.2 五年逐 tick 守恒：除生产/消耗、清障、完工事件外，三类物资 residual 为 0',
    badTicks === 0 && maxResidual.w <= 1e-5 && maxResidual.o <= 1e-5 && maxResidual.l <= 1e-5,
    { badTicks, maxResidual, samples });
  check('MC5.3 五年内实际覆盖采矿/铁匠/裁缝/狩猎/劈柴与施工清障、完工事件',
    ['mine', 'blacksmith', 'tailor', 'hunter', 'woodcutter'].every(k => (byType[k] || 0) > 0) &&
    clearedEvents > 0 && completions > 0,
    { byType, workCalls, clearedEvents, completions, completedWood });
  check('MC5.4 每年末存读档前后三类总量不变', loadBad === 0, { loadBad });
  check('MC5.5 全程批次引用、施工在途/携带一致性、孤立携带均为 0',
    refBad === 0 && carryBad === 0 && orphanCarry === 0, { refBad, carryBad, orphanCarry });
  return { placed, workCalls, byType, clearedEvents, completions, completedWood, badTicks, maxResidual, loadBad, refBad, carryBad, orphanCarry, final: snap(sim) };
})();

console.log('MATERIAL-CONSERVATION-SUMMARY', JSON.stringify(stats));
console.log(`MATERIAL-CONSERVATION: ${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
