// 实验测试：建筑稳定 ID 作为运输目标身份（新存档 destId/millId，旧档坐标兜底）。
// 运行：node build.mjs && node tests/persistence-building-id.mjs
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
globalThis.__sim = {
  get villagers(){return villagers}, get buildings(){return buildings}, get resources(){return resources},
  get grid(){return grid}, get p2(){return p2}, get groundLots(){return groundLots},
  get savedRaw(){return localStorage.getItem(saveSlot)}, set savedRaw(v){localStorage.setItem(saveSlot,String(v))},
  save, load, seedBuild, placeBuilding, canPlace, offerBuildingInputLot, finishLot, inspect, demolishSelected,
  buildingInputTotal, buildingAcceptsInput,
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'persistence-building-id.js' }).runInContext(sandbox);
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
const near = (a, b, e = 1e-6) => Math.abs((Number(a) || 0) - (Number(b) || 0)) <= e;
const flourPhysical = sim => (Number(sim.resources.flour) || 0) + sim.buildingInputTotal('flour')
  + sim.groundLots.reduce((n, l) => n + ((l.kind === 'flour' || l.foodKind === 'flour') ? (Number(l.amount) || 0) : 0), 0);
const prep = sim => {
  sim.groundLots.length = 0;
  for (const v of sim.villagers) { v.job = null; v.state = 'idle'; v.path = []; v.lot = null; v.carry = null; v.carryAmount = 0; }
  for (const b of sim.buildings) b.active = b.type === 'hall';
};
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
};

// ============ 1) 新存档保存稳定 destId，正常读档按 ID 重绑并交付 ============
{
  const sim = boot(); prep(sim);
  const sp = firstSpot(sim, 'bakery');
  check('BID1.0 面包房夹具可放置', !!sp);
  sim.seedBuild('bakery', sp[0], sp[1]);
  const bakery = sim.buildings.at(-1);
  sim.resources.flour = 2;
  const v = sim.villagers[0];
  const lot = sim.offerBuildingInputLot(v, bakery, 'flour');
  const beforeTotal = flourPhysical(sim);
  sim.save();
  const raw = JSON.parse(sim.savedRaw);
  const savedLot = raw.groundLots.find(l => l.id === lot?.id);
  check('BID1.1 新存档运输批次保存 destId/destType，且不再写 destSite',
    !!lot && savedLot?.destId === bakery.id && savedLot?.destType === 'bakery' && !('destSite' in savedLot),
    { lotId: lot?.id, destId: savedLot?.destId, bakeryId: bakery.id, keys: savedLot && Object.keys(savedLot) });

  const next = boot(); next.savedRaw = JSON.stringify(raw); const okLoad = next.load();
  const live = next.groundLots.find(l => l.id === lot?.id);
  const bakery2 = next.buildings.find(b => b.id === bakery.id);
  check('BID1.2 读档按建筑 ID 重绑同一目标，批次与目标身份正确',
    okLoad === true && !!live && !!bakery2 && live.dest === bakery2 && live.destKey === 'flour' && !('destId' in live),
    { okLoad, liveDest: live?.dest?.id, bakeryId: bakery2?.id, keys: live && Object.keys(live) });
  if (live) {
    const v2 = next.villagers[0];
    v2.lot = live; live.worker = v2; v2.state = 'return';
    next.finishLot(v2);
  }
  check('BID1.3 ID 重绑后完成交付：面粉进入目标 inputs，物理总量守恒',
    near(bakery2?.inputs?.flour, 2) && near(flourPhysical(next), beforeTotal) && next.groundLots.every(l => l.id !== lot?.id),
    { inputs: bakery2?.inputs, beforeTotal, afterTotal: flourPhysical(next) });
}

// ============ 2) 同坐标拆除重建：旧在途批次不得把新建筑当目标 ============
{
  const sim = boot(); prep(sim);
  const sp = firstSpot(sim, 'bakery');
  sim.seedBuild('bakery', sp[0], sp[1]);
  const oldBakery = sim.buildings.at(-1);
  const oldId = oldBakery.id;
  sim.resources.flour = 2;
  const v = sim.villagers[0];
  const lot = sim.offerBuildingInputLot(v, oldBakery, 'flour');
  const beforeTotal = flourPhysical(sim);
  sim.inspect(oldBakery); sim.demolishSelected();
  check('BID2.0 旧面包房已拆除但旧在途批次仍在', !sim.buildings.includes(oldBakery) && sim.groundLots.includes(lot), { removed: oldBakery.removed });
  sim.seedBuild('bakery', sp[0], sp[1]);
  const newBakery = sim.buildings.at(-1);
  const newId = newBakery.id;
  check('BID2.1 同坐标重建产生了不同建筑 ID', newId !== oldId && newBakery.x === sp[0] && newBakery.z === sp[1], { oldId, newId });
  sim.save();
  const raw = JSON.parse(sim.savedRaw);
  const savedLot = raw.groundLots.find(l => l.id === lot?.id);
  check('BID2.2 存档记录的是旧建筑稳定 ID（不是新建筑/坐标）',
    savedLot?.destId === oldId && savedLot?.destType === 'bakery' && raw.buildings.some(b => b.id === newId),
    { savedDestId: savedLot?.destId, oldId, newId });

  const next = boot(); next.savedRaw = JSON.stringify(raw); const okLoad = next.load();
  const live = next.groundLots.find(l => l.id === lot?.id);
  const newBakery2 = next.buildings.find(b => b.id === newId);
  check('BID2.3 读档后旧批次不再绑定同坐标新面包房（退化为普通地面批次，不锁进新 inputs）',
    okLoad === true && !!live && !!newBakery2 && live.dest === undefined && live.destKey === undefined && !Number(newBakery2.inputs?.flour),
    { okLoad, liveDest: live?.dest?.id, liveKey: live?.destKey, newInputs: newBakery2?.inputs });
  if (live) {
    const v2 = next.villagers[0];
    v2.lot = live; live.worker = v2; v2.state = 'return';
    next.finishLot(v2);
  }
  check('BID2.4 未绑定批次按普通面粉退回，物理总量守恒且新面包房未被误填',
    near(flourPhysical(next), beforeTotal) && !Number(newBakery2?.inputs?.flour),
    { beforeTotal, afterTotal: flourPhysical(next), newInputs: newBakery2?.inputs, resourcesFlour: next.resources.flour });
}

// ============ 3) 旧档兼容：没有 destId 时仍按 destSite+destType 兜底 ============
{
  const sim = boot(); prep(sim);
  const sp = firstSpot(sim, 'bakery');
  sim.seedBuild('bakery', sp[0], sp[1]);
  const bakery = sim.buildings.at(-1);
  sim.resources.flour = 2;
  const lot = sim.offerBuildingInputLot(sim.villagers[0], bakery, 'flour');
  sim.save();
  const raw = JSON.parse(sim.savedRaw);
  const savedLot = raw.groundLots.find(l => l.id === lot?.id);
  delete savedLot.destId;
  savedLot.destSite = [bakery.x, bakery.z];
  const next = boot(); next.savedRaw = JSON.stringify(raw); const okLoad = next.load();
  const live = next.groundLots.find(l => l.id === lot?.id);
  const bakery2 = next.buildings.find(b => b.id === bakery.id);
  check('BID3.1 旧档缺 destId 时按 destSite+destType 坐标兜底仍能绑定并交付',
    okLoad === true && !!live && live.dest === bakery2 && live.destKey === 'flour' && !('destId' in live),
    { okLoad, dest: live?.dest?.id, bakeryId: bakery2?.id });
  if (live) {
    const v2 = next.villagers[0];
    v2.lot = live; live.worker = v2; v2.state = 'return';
    next.finishLot(v2);
  }
  check('BID3.2 旧档坐标兜底交付成功且总量守恒', near(bakery2.inputs?.flour, 2) && near(flourPhysical(next), 2),
    { inputs: bakery2.inputs, total: flourPhysical(next) });
}

// ============ 4) destId 权威性：ID 不存在时即使坐标/类型吻合也不得回退绑定 ============
{
  const sim = boot(); prep(sim);
  const sp = firstSpot(sim, 'bakery');
  sim.seedBuild('bakery', sp[0], sp[1]);
  const bakery = sim.buildings.at(-1);
  sim.resources.flour = 2;
  const lot = sim.offerBuildingInputLot(sim.villagers[0], bakery, 'flour');
  sim.save();
  const raw = JSON.parse(sim.savedRaw);
  const savedLot = raw.groundLots.find(l => l.id === lot?.id);
  savedLot.destId = 999999;
  savedLot.destSite = [bakery.x, bakery.z]; // 故意同时留坐标，验证 destId 优先且不回落
  const next = boot(); next.savedRaw = JSON.stringify(raw); next.load();
  const live = next.groundLots.find(l => l.id === lot?.id);
  const bakery2 = next.buildings.find(b => b.id === bakery.id);
  check('BID4.1 destId 不存在时不回退坐标绑定；旧批次退化为普通地面批次',
    !!live && live.dest === undefined && live.destKey === undefined && !Number(bakery2?.inputs?.flour),
    { dest: live?.dest?.id, key: live?.destKey, inputs: bakery2?.inputs });
  if (live) {
    const v2 = next.villagers[0];
    v2.lot = live; live.worker = v2; v2.state = 'return';
    next.finishLot(v2);
  }
  check('BID4.2 destId 失效批次退回库存，总量守恒', near(flourPhysical(next), 2) && !Number(bakery2?.inputs?.flour),
    { total: flourPhysical(next), inputs: bakery2?.inputs });
}

// ============ 5) 水磨原粮批次同样使用稳定 millId，同坐标重建不误绑 ============
{
  const sim = boot(); prep(sim);
  const sp = firstSpot(sim, 'mill');
  check('BID5.0 水磨夹具可放置', !!sp);
  sim.seedBuild('mill', sp[0], sp[1]);
  const oldMill = sim.buildings.at(-1);
  const oldId = oldMill.id;
  const lot = { id: 99001, x: 0, z: 0, kind: 'rawGrain', foodKind: 'grain', amount: 6, since: 0, mill: oldMill };
  sim.groundLots.push(lot);
  sim.save();
  let raw = JSON.parse(sim.savedRaw);
  let savedLot = raw.groundLots.find(l => l.id === lot.id);
  check('BID5.1 水磨在途批次保存 millId 且不再写 millSite',
    savedLot?.millId === oldId && !('millSite' in savedLot), { millId: savedLot?.millId, keys: savedLot && Object.keys(savedLot) });

  // 正常同 ID 重绑
  let next = boot(); next.savedRaw = JSON.stringify(raw); next.load();
  let live = next.groundLots.find(l => l.id === lot.id);
  let mill2 = next.buildings.find(b => b.id === oldId);
  check('BID5.2 水磨批次按 millId 重绑同一水磨', !!live && live.mill === mill2 && !('millId' in live), { mill: live?.mill?.id, millId: mill2?.id });

  // 拆除旧水磨，同坐标重建新水磨，再存读档：旧批次不绑定新磨
  sim.inspect(oldMill); sim.demolishSelected();
  sim.seedBuild('mill', sp[0], sp[1]);
  const newMill = sim.buildings.at(-1);
  const newId = newMill.id;
  sim.save();
  raw = JSON.parse(sim.savedRaw);
  savedLot = raw.groundLots.find(l => l.id === lot.id);
  next = boot(); next.savedRaw = JSON.stringify(raw); next.load();
  live = next.groundLots.find(l => l.id === lot.id);
  const newMill2 = next.buildings.find(b => b.id === newId);
  check('BID5.3 水磨同坐标重建后旧 millId 不绑定新水磨，新磨机内原粮为 0',
    newId !== oldId && savedLot?.millId === oldId && !!live && live.mill === undefined && !Number(newMill2?.millGrain),
    { oldId, newId, liveMill: live?.mill?.id, newMillGrain: newMill2?.millGrain });

  // 旧档 millSite 兜底仍按坐标绑定
  raw = JSON.parse(sim.savedRaw);
  savedLot = raw.groundLots.find(l => l.id === lot.id);
  delete savedLot.millId;
  savedLot.millSite = [sp[0], sp[1]];
  next = boot(); next.savedRaw = JSON.stringify(raw); next.load();
  live = next.groundLots.find(l => l.id === lot.id);
  const newMill3 = next.buildings.find(b => b.id === newId);
  check('BID5.4 旧档缺 millId 时按 millSite 坐标兜底仍能绑定水磨',
    !!live && live.mill === newMill3, { liveMill: live?.mill?.id, newId });
}

console.log(`PERSISTENCE-BUILDING-ID: ${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
