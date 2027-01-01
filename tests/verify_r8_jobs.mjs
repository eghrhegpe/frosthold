// R8 生产岗位架构收敛：停产库存键元数据与迁移后 work() 的返回契约。
// 运行：node tests/verify_r8_jobs.mjs
// 行为层面的产出/磨损/砍光退岗由 tests/core.mjs T8/T9/T10 与 60k tick fuzz 覆盖，
// 本文件只锁定“单一事实来源”的元数据与木材不足时的不产出/不磨损分支。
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
const gameSrc = fs.readFileSync(htmlPath, 'utf8')
  .match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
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

const HOOK = `globalThis.__sim = {
  get resources(){return resources}, get p2(){return p2}, get buildingDefs(){return buildingDefs},
  stockReached, siteStockKey,
};`;

function boot() {
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    querySelector() { return makeStub(); },
    createElement() { return makeStub(); },
    addEventListener() {}, body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { search: '', reload() {} }, navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document, THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r8-jobs.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra ?? ''); }
}

const s = boot();

// 1) 停产库存键只登记在 p2.jobs，且与水磨停产看独立面粉库存 flour 精确集合一致；议事厅手磨已移除。
const expected = {
  lumber: 'wood', woodcutter: 'firewood', hunter: 'food', gather: 'food',
  mill: 'flour', mine: 'ore', blacksmith: 'tools',
};
check('hall handmill removed from p2.jobs', s.p2.jobs.hall === undefined && s.buildingDefs.hall.jobs === 0);
for (const [type, key] of Object.entries(expected)) {
  check(`stockKey ${type}=${key}`, s.p2.jobs[type]?.stockKey === key, s.p2.jobs[type]?.stockKey);
}
// 无停产线的岗位不登记（含服务岗与农田）。
for (const type of ['stonePit', 'farm', 'plot', 'tailor', 'tradingPost', 'school', 'market']) {
  check(`无停产键 ${type}`, s.siteStockKey(type) == null);
}
check('siteStockKey 未知类型返回 null', s.siteStockKey('does-not-exist') == null);

// 2) stockReached 按岗位键读取库存；blacksmith 的库存键是 tools（地面 lot 标识是 tool）。
function reached(type, stopAt, stock) {
  s.resources[s.siteStockKey(type)] = stock;
  return s.stockReached({ type, stopAt });
}
check('blacksmith 停产线 tools=5：4 未达', reached('blacksmith', 5, 4) === false);
check('blacksmith 停产线 tools=5：5 已达', reached('blacksmith', 5, 5) === true);
check('mine 停产线 ore=3', reached('mine', 3, 3) === true && reached('mine', 3, 2) === false);
check('lumber 停产线 wood=10', reached('lumber', 10, 9) === false && reached('lumber', 10, 10) === true);
s.resources.firewood = 0;
check('woodcutter stopAt=null 使用自动覆盖目标：库存不足时生产', s.stockReached({ type: 'woodcutter', stopAt: null }) === false);
s.resources.firewood = s.p2.fuelCover.target() + 1;
check('woodcutter stopAt=null 使用自动覆盖目标：达到目标后停产', s.stockReached({ type: 'woodcutter', stopAt: null }) === true);
s.resources.firewood = 0;
check('woodcutter 手动 stopAt=0 仍停产', s.stockReached({ type: 'woodcutter', stopAt: 0 }) === true);
check('无键岗位即使有 stopAt 也不判定停产', s.stockReached({ type: 'stonePit', stopAt: 1 }) === false);

// 3) 迁移后的三个岗位都带 work；木材不足时 work 为假值且不扣木材/不产木柴（外层因此不计磨损）。
for (const type of ['woodcutter', 'gather', 'lumber']) {
  check(`${type}.work 已注册`, typeof s.p2.jobs[type].work === 'function');
}
s.resources.wood = 0;
const firewoodBefore = s.resources.firewood || 0;
const r = s.p2.jobs.woodcutter.work({}, { type: 'woodcutter' });
check('木材不足时 woodcutter work 返回假值（等待重试，不产出）', !r);
check('木材不足不扣木材', s.resources.wood === 0);
check('木材不足不产木柴', (s.resources.firewood || 0) === firewoodBefore);

console.log(`\nR8 jobs verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
