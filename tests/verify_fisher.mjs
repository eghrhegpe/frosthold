// 渔夫小屋（fisher）：独立 node 验证（不接入 tests/core.mjs 的计数）。
// 运行：node tests/verify_fisher.mjs
// 复用 core/housing 的 vm 惰性 DOM/THREE 桩，直接执行构建产物里的真实模块。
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
  get deliveries(){return deliveries}, get grid(){return grid}, get p2(){return p2},
  get buildingDefs(){return buildingDefs}, get savedRaw(){return localStorage.getItem('frosthold-three-save')},
  set savedRaw(v){localStorage.setItem('frosthold-three-save',v)},
  set raidTimer(v){raidTimer=v},
  placeBuilding, canPlace, save, load, stepWorld, makeBuilding, footprintCells, walkable, fisherWaterCount,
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
  check('F1.1 渔夫小屋定义存在且成本/占地/岗位符合契约',
    s.buildingDefs.fisher && s.buildingDefs.fisher.cost.wood === 12 && s.buildingDefs.fisher.w === 2 && s.buildingDefs.fisher.d === 2 && s.buildingDefs.fisher.jobs === 1,
    s.buildingDefs.fisher);
  check('F1.2 渔夫小屋模型已注册且 makeBuilding 可生成',
    s.listBuildingModels().includes('fisher') && typeof s.getBuildingModel('fisher') === 'function' && !!s.makeBuilding('fisher', 3, 4, 0, 1));
  check('F1.3 建造页与生产页包含渔夫小屋',
    s.p2.pages.newBuild.some(r => r[0] === 'fisher') && s.p2.pages.productionTypes.includes('fisher') && !!s.p2.pages.productionDesc.fisher);
  check('F1.4 渔获写蛋白品类，不写肉类/皮革之外的额外品类',
    s.p2.food.kindFor({ job: { type: 'fisher' } }) === 'protein');
}

// ---- 2. 选址：必须紧邻水域，且不能替代离水陆地 ----
{
  const s = boot();
  let shore = null, inland = null;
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
    if (!shore && n > 0 && hasAccess && s.canPlace('fisher', x, z, 0)) shore = { x, z, water: n };
    if (!inland && n === 0 && s.canPlace('fisher', x, z, 0) === false) inland = { x, z, water: n };
    if (shore && inland) break;
  }
  check('F2.1 能找到一个紧邻水域、可到达且可建造的渔夫小屋位置', !!shore, shore);
  check('F2.2 离水陆地方向即使地形允许也不能建渔夫小屋', !!inland, inland);
  check('F2.3 canPlace 对渔夫小屋执行水域邻接规则',
    !!shore && !!inland && s.canPlace('fisher', shore.x, shore.z, 0) === true && s.canPlace('fisher', inland.x, inland.z, 0) === false,
    { shore, inland });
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
    if (s.fisherWaterCount(cells) > 0 && hasAccess && s.canPlace('fisher', x, z, 0)) { shore = { x, z }; break; }
  }
  check('F3.1 找到生产测试用近水点位', !!shore, shore);
  const placed = !!shore && s.placeBuilding('fisher', shore.x, shore.z, 0, true);
  const b = s.buildings.at(-1);
  if (b && b.type === 'fisher') { b.progress = 1; b.stage = 'complete'; if (b.site) b.site.visible = false; }
  check('F3.2 免费施工位放置并完工，类型为 fisher', placed && b && b.type === 'fisher' && b.progress >= 1, { placed, type: b && b.type });
  const p0 = s.resources.foodTypes.protein, l0 = s.resources.leather;
  let gained = null;
  for (let i = 0; i < 4000; i++) {
    s.stepWorld(0.05);
    const gain = s.resources.foodTypes.protein - p0;
    if (gain > 0.5) { gained = { gain, seconds: +(i * 0.05).toFixed(2) }; break; }
  }
  check('F3.3 渔民完工后确实把蛋白送入食物账本',
    !!gained && approx(gained.gain, 2, 0.51), gained || { p0, p1: s.resources.foodTypes.protein });
  check('F3.4 捕鱼不产出皮革，也不要求鹿群',
    s.resources.leather === l0 && s.fisherWaterCount(s.footprintCells('fisher', b.x, b.z, b.rot)) > 0,
    { leather0: l0, leather1: s.resources.leather });

  // 存读档保留 fisher 建筑
  s.save();
  const raw = s.savedRaw;
  const restored = boot();
  restored.savedRaw = raw;
  restored.load();
  check('F3.5 存读档后渔夫小屋仍在世界里', restored.buildings.some(x => x.type === 'fisher'));
}

console.log(`FISHER CONTRACTS ${pass}/${pass + fail}`);
if (fail) process.exitCode = 1;
