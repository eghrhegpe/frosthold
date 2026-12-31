// 存档健壮性回归：保存失败不得静默；读档阶段 2/3 异常必须回滚到读档前状态。
// 运行：node build.mjs && node tests/persistence-robustness.mjs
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
  get grid(){return grid}, get p2(){return p2}, get groundLots(){return groundLots}, get gameTime(){return gameTime}, set gameTime(v){gameTime=v},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  get year(){return year}, set year(v){year=v},
  get seasonTime(){return seasonTime}, set seasonTime(v){seasonTime=v},
  get savedRaw(){return localStorage.getItem(saveSlot)}, set savedRaw(v){localStorage.setItem(saveSlot,String(v))},
  collectSaveData, save, load, placeBuilding, canPlace, seedBuild, stepWorld, inspect, demolishSelected,
  exportRaw(){return JSON.stringify(collectSaveData())},
  armMakeBuildingFailureAfter(n){
    const orig=makeBuilding;
    let calls=0;
    makeBuilding=function(...args){
      calls++;
      if(n!=null&&calls>n){makeBuilding=orig;throw new Error('注入读档阶段2异常');}
      return orig.apply(this,args);
    };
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
  let failSetItem = false;
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem(k, v) { if (failSetItem) throw new Error('注入存档写入失败'); store.set(k, String(v)); },
    removeItem: k => store.delete(k),
    clear: () => store.clear(),
  };
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { search: '', reload() {} },
    navigator: { userAgent: 'node' },
    localStorage,
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'persistence-robustness.js' }).runInContext(sandbox);
  return { sim: sandbox.__sim, storage: { failNextSetItem() { failSetItem = true; }, allowSetItem() { failSetItem = false; } } };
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
function place(sim, type) {
  const sp = firstSpot(sim, type);
  return sp && sim.placeBuilding(type, sp[0], sp[1], 0, true);
}
const stable = v => {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = stable(v[k]);
    return o;
  }
  return v;
};
const proj = obj => { const c = JSON.parse(JSON.stringify(obj)); delete c.savedAt; return JSON.stringify(stable(c)); };
const captureWarn = fn => {
  const old = console.warn; const lines = [];
  console.warn = (...a) => { lines.push(a.map(String).join(' ')); };
  try { return { result: fn(), warns: lines }; }
  finally { console.warn = old; }
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
}

// ============ 1) 保存写入失败：不静默，返回 false，旧存档保持不变 ============
{
  const { sim, storage } = boot();
  sim.resources.wood = 123;
  const ok1 = sim.save();
  const oldRaw = sim.savedRaw;
  check('PB1.0 正常保存返回 true 并落盘', ok1 === true && JSON.parse(oldRaw).resources.wood === 123, { ok1 });
  sim.resources.wood = 456;
  storage.failNextSetItem();
  const { result: ok2, warns } = captureWarn(() => sim.save());
  check('PB1.1 保存写入异常被记录：返回 false、console.warn 含“存档保存失败”',
    ok2 === false && warns.some(w => w.includes('存档保存失败')), { ok2, warns });
  check('PB1.2 保存写入失败不会污染已有存档槽',
    sim.savedRaw === oldRaw && JSON.parse(sim.savedRaw).resources.wood === 123);
  storage.allowSetItem();
  const ok3 = sim.save();
  check('PB1.3 存储恢复后再次保存成功并写入新状态',
    ok3 === true && JSON.parse(sim.savedRaw).resources.wood === 456, { ok3 });
}

// ============ 2) 读档阶段 2 中途异常：回滚到读档前状态，不保留半恢复数据 ============
{
  const target = boot();
  target.sim.resources.wood = 999; target.sim.year = 8; target.sim.seasonIndex = 1;
  place(target.sim, 'house'); place(target.sim, 'gather'); place(target.sim, 'woodcutter');
  target.sim.save();
  const rockIdx = target.sim.grid.findIndex(t => t.type === 'rock');
  const targetRawObj = JSON.parse(target.sim.savedRaw);
  targetRawObj.clearedRock = [rockIdx];
  const targetRaw = JSON.stringify(targetRawObj);
  target.sim.savedRaw = targetRaw;
  const targetCount = target.sim.buildings.length;

  const live = boot();
  live.sim.resources.wood = 321; live.sim.resources.stone = 77; live.sim.year = 5; live.sim.seasonIndex = 2; live.sim.seasonTime = 12; live.sim.gameTime = 1234;
  place(live.sim, 'house');
  live.sim.save(); live.sim.load(); // 先走一次正常读档归一化默认字段，作为回滚期望的规范状态
  const expected = proj(live.sim.collectSaveData());
  const beforeCount = live.sim.buildings.length;
  live.sim.savedRaw = targetRaw;
  live.sim.armMakeBuildingFailureAfter(1);
  const { result, warns } = captureWarn(() => live.sim.load());
  const afterData = live.sim.collectSaveData();
  const after = proj(afterData);
  check('PB2.1 读档阶段2中途异常返回 false 并告警，且执行回滚',
    result === false && warns.some(w => w.includes('存档读取失败')) && warns.some(w => w.includes('已回滚')), { result, warns });
  check('PB2.2 阶段2回滚后持久状态与读档前一致（非目标存档，也非半恢复状态）',
    after === expected && afterData.resources.wood === 321 && afterData.resources.stone === 77 && live.sim.year === 5 && live.sim.seasonIndex === 2,
    { before: JSON.parse(expected).resources, after: afterData.resources, year: live.sim.year, season: live.sim.seasonIndex });
  check('PB2.3 阶段2回滚后建筑数量恢复为读档前数量（目标存档新增建筑未残留）',
    live.sim.buildings.length === beforeCount && targetCount === beforeCount + 2, { beforeCount, afterCount: live.sim.buildings.length, targetCount });
  check('PB2.4 读档失败不清空原存档槽，仍指向失败的目标存档', live.sim.savedRaw === targetRaw);
  check('PB2.5 阶段2目标清除的巨石地块随回滚恢复为岩石，未留下不可逆地图改动',
    rockIdx >= 0 && live.sim.grid[rockIdx].type === 'rock', { rockIdx, tileType: rockIdx >= 0 ? live.sim.grid[rockIdx].type : null });
  const ok = live.sim.load();
  check('PB2.6 移除故障后正常读档成功并切换到目标存档（目标巨石清除生效）',
    ok === true && live.sim.resources.wood === 999 && live.sim.year === 8 && live.sim.seasonIndex === 1 && live.sim.buildings.length === targetCount && live.sim.grid[rockIdx].type !== 'rock',
    { ok, wood: live.sim.resources.wood, year: live.sim.year, season: live.sim.seasonIndex, buildings: live.sim.buildings.length, rockAfter: rockIdx >= 0 ? live.sim.grid[rockIdx].type : null });
}

// ============ 3) 读档阶段 3（afterLoad 收尾）中途异常：同样回滚 ============
{
  const target = boot();
  target.sim.resources.wood = 888; target.sim.year = 9;
  place(target.sim, 'house'); place(target.sim, 'gather');
  target.sim.save();
  const targetRaw = target.sim.savedRaw;
  const targetCount = target.sim.buildings.length;

  const live = boot();
  live.sim.resources.wood = 234; live.sim.year = 4; live.sim.seasonIndex = 0; live.sim.seasonTime = 7; live.sim.gameTime = 4321;
  place(live.sim, 'house');
  live.sim.save(); live.sim.load(); // 规范状态基线
  const expected = proj(live.sim.collectSaveData());
  live.sim.savedRaw = targetRaw;
  let fired = false;
  live.sim.p2.afterLoad.push(function onceThrow() {
    if (!fired) { fired = true; throw new Error('注入读档阶段3异常'); }
  });
  const { result, warns } = captureWarn(() => live.sim.load());
  const afterData = live.sim.collectSaveData();
  const after = proj(afterData);
  check('PB3.1 读档阶段3收尾异常返回 false 并告警，且回滚成功',
    result === false && warns.some(w => w.includes('存档读取失败')) && warns.some(w => w.includes('已回滚')), { result, warns });
  check('PB3.2 阶段3回滚后持久状态与读档前一致，目标状态未残留',
    after === expected && afterData.resources.wood === 234 && live.sim.year === 4 && live.sim.seasonIndex === 0,
    { before: JSON.parse(expected).resources, after: afterData.resources, year: live.sim.year, season: live.sim.seasonIndex });
  const ok = live.sim.load();
  check('PB3.3 故障钩子只触发一次后再次读档成功切换到目标存档',
    ok === true && live.sim.resources.wood === 888 && live.sim.year === 9 && live.sim.buildings.length === targetCount,
    { ok, wood: live.sim.resources.wood, year: live.sim.year, buildings: live.sim.buildings.length });
}

// ============ 4) 正常空槽/有效存档返回值 ============
{
  const { sim } = boot();
  sim.resources.wood = 555;
  const okSave = sim.save();
  sim.resources.wood = 1;
  const okLoad = sim.load();
  check('PB4.1 正常保存/读档返回 true，有效存档恢复', okSave === true && okLoad === true && sim.resources.wood === 555, { okSave, okLoad, wood: sim.resources.wood });
}

console.log(`PERSISTENCE-ROBUSTNESS: ${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
