// Phase 4.3 早霜冻害实验原型 —— 独立 Node 验证（不依赖浏览器，不改 tests/core.mjs）。
// 运行：node build.mjs && node tests/verify_frost_r5.mjs
//
// 覆盖：
//   1) 默认关闭：开关/frost 状态回填、无灾损账本、霜害标记不存在、收获产量仍为 6；
//   2) 开启后时序：秋末预警 frost_warning 先于 frost_damage，同季不重复；
//   3) 减产：霜后收获原粮 = 6*(1-loss)=3；已收/无作物无影响；
//   4) 缓解：预警期覆盖扣木、covered 作物跳过霜害且不减产；木材不足/降霜后不可覆盖；
//   5) 存档：frostExperiment/frost.fired/b.frostLoss/crop.covered 读回，读档后减产仍生效；
//   6) 旧档：缺 frostExperiment/frost 的存档回填安全；非严格布尔收敛为 false；
//   7) 确定性：24-frost.js 不调用 Math.random/rnd()。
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
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, '');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra === undefined ? '' : (typeof extra === 'string' ? extra : JSON.stringify(extra))); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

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

const HOOK = `
globalThis.__f = {
  get resources(){return resources}, set resources(v){resources=v},
  get buildings(){return buildings}, get villagers(){return villagers},
  get groundLots(){return groundLots}, get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  get seasonTime(){return seasonTime}, set seasonTime(v){seasonTime=v},
  get year(){return year}, set year(v){year=v},
  get p2(){return p2}, get cropStage(){return cropStage}, get isField(){return isField},
  get savedRaw(){return localStorage.getItem(saveSlot)}, set savedRaw(v){localStorage.setItem(saveSlot,v)},
  stepWorld, fast(sec,dt){dt=dt||0.05;const n=Math.round(sec/dt);for(let i=0;i<n;i++)stepWorld(dt);return gameTime},
  save, load,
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
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt,
    performance: { now: () => 0 },
    setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { reload() {} },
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
  return sandbox.__f;
}

function ripePlot(sim, idx = 0) {
  const b = sim.buildings.filter(x => x.type === 'plot')[idx];
  b.sown = [{ id: 'barley', start: sim.gameTime - 200, duration: 145, heat: 145 }];
  b.sownYears = [sim.year];
  b.active = true;
  return b;
}
function harvestOne(sim, b) {
  const v = sim.villagers[0];
  v.job = b; v.bed = 0; v.state = 'working'; v.wait = 20;
  v.x = b.x; v.z = b.z; v.path = [];
  sim.stepWorld(0.05);
  return sim.groundLots.find(l => l.kind === 'rawGrain' && Math.abs(l.fx - b.x) < 0.01 && Math.abs(l.fz - b.z) < 0.01);
}
function types(sim) { return sim.resources.eventLog.map(e => e.type); }
function lastEvent(sim, type) {
  const evs = sim.resources.eventLog.filter(e => e.type === type);
  return evs[evs.length - 1];
}

// ── 1) 默认关闭 ──────────────────────────────────────────────────────────────
{
  const sim = boot();
  check('F0.1 新档 frostExperiment=false 且 frost 状态回填',
    sim.resources.frostExperiment === false &&
    sim.resources.frost && typeof sim.resources.frost.fired === 'object',
    { exp: sim.resources.frostExperiment, frost: sim.resources.frost });
  check('F0.2 p2.frost.enable() 关闭，顶层旧别名不存在',
    sim.p2.frost.enable() === false && sim.p2.frostEnable === undefined && sim.p2.frostCheck === undefined);
  const b = ripePlot(sim);
  sim.seasonIndex = 2; sim.seasonTime = 82; sim.resources.firewood = 30;
  sim.fast(10); // 82 -> 90 入冬，既有 frostFields 清空
  check('F0.3 关闭时不产生 frost_damage/frost_cover 账本',
    !types(sim).includes('frost_damage') && !types(sim).includes('frost_cover'), types(sim));
  check('F0.4 关闭时建筑无 frostLoss 标记，入冬按既有逻辑清空作物',
    b.frostLoss === undefined && (b.sown?.[0] == null));
  check('F0.5 关闭时横幅钩子返回空（原文案由 19 保留）',
    sim.p2.frost.warningText() === null && sim.p2.frost.bannerActions() === '');
}

// ── 2) 开启：预警→降霜时序、幂等 ─────────────────────────────────────────────
{
  const sim = boot();
  sim.resources.frostExperiment = true;
  const b = ripePlot(sim);
  sim.seasonIndex = 2; sim.seasonTime = 82; sim.resources.firewood = 30;
  sim.fast(6); // 到 88，跨过 86
  const log = sim.resources.eventLog;
  const iWarn = log.findIndex(e => e.type === 'frost_warning');
  const iDamage = log.findIndex(e => e.type === 'frost_damage');
  check('F1.1 秋末先有 frost_warning 再结算 frost_damage',
    iWarn >= 0 && iDamage > iWarn, { iWarn, iDamage });
  const dmg = lastEvent(sim, 'frost_damage');
  check('F1.2 灾损事件字段：1 畦、loss=0.5、cause=early_frost',
    dmg && dmg.amount === 1 && near(dmg.loss, 0.5) && dmg.cause === 'early_frost', dmg);
  check('F1.3 作物与建筑均记录 0.5 减产标记',
    near(b.sown[0].frostLoss, 0.5) && near(b.frostLoss[0], 0.5),
    { crop: b.sown[0].frostLoss, bed: b.frostLoss?.[0] });
  const firedBefore = JSON.stringify(sim.resources.frost.fired);
  sim.fast(20); // 入冬并继续，同季/跨年不应在同一年重复结算
  check('F1.4 同一游戏年降霜只结算一次',
    JSON.stringify(sim.resources.frost.fired) === firedBefore &&
    sim.resources.eventLog.filter(e => e.type === 'frost_damage').length === 1);
}

// ── 3) 减产实际作用于收获量；已收/无作物无影响 ───────────────────────────────
{
  // 霜后收获：6 * (1-0.5) = 3
  const sim = boot();
  sim.resources.tools=20; // isolate frost loss from tool-coverage yield
  sim.resources.frostExperiment = true;
  const b = ripePlot(sim);
  sim.seasonIndex = 2; sim.seasonTime = 84;
  sim.p2.frost.applyDamage();
  check('F2.1 降霜标记存在', near(b.frostLoss[0], 0.5));
  const lot = harvestOne(sim, b);
  check('F2.2 霜后收获原粮为 3（基准 6 × 0.5）',
    lot && near(lot.amount, 3, 0.01), lot && lot.amount);
  check('F2.3 收获后减产标记被消费，作物畦清空',
    b.frostLoss?.[0] === undefined && b.sown[0] == null);

  // 未降霜（关闭）收获仍为 6
  const sim2 = boot();
  sim2.resources.tools=20;
  const b2 = ripePlot(sim2);
  const lot2 = harvestOne(sim2, b2);
  check('F2.4 默认收获量保持 6', lot2 && near(lot2.amount, 6, 0.01), lot2 && lot2.amount);

  // 已收获（无作物）时降霜：不产生灾损
  const sim3 = boot();
  sim3.resources.frostExperiment = true;
  const b3 = ripePlot(sim3);
  b3.sown[0] = null;
  const r3 = sim3.p2.frost.applyDamage();
  check('F2.5 已收获/无在田作物不造成灾损事件',
    r3.damaged === 0 && !types(sim3).includes('frost_damage'), r3);

  // 可配置损失比例
  const sim4 = boot();
  sim4.resources.tools=20;
  sim4.resources.frostExperiment = true;
  sim4.p2.frost.config.loss = 0.25;
  const b4 = ripePlot(sim4);
  sim4.p2.frost.applyDamage();
  const lot4 = harvestOne(sim4, b4);
  check('F2.6 配置 loss=0.25 时收获为 4.5', lot4 && near(lot4.amount, 4.5, 0.01), lot4 && lot4.amount);
}

// ── 4) 覆盖缓解 ──────────────────────────────────────────────────────────────
{
  const sim = boot();
  sim.resources.frostExperiment = true;
  const b = ripePlot(sim);
  sim.resources.tools=20; // isolate cover from tool-coverage yield
  sim.seasonIndex = 2; sim.seasonTime = 82;
  sim.resources.wood = 5;
  const before = sim.resources.wood;
  sim.p2.frost.cover();
  check('F3.1 覆盖扣 1 木材、作物 covered、记 frost_cover',
    sim.resources.wood === before - 1 && b.sown[0].covered === true &&
    lastEvent(sim, 'frost_cover')?.amount === 1,
    { wood: sim.resources.wood, covered: b.sown[0].covered });
  const r = sim.p2.frost.applyDamage();
  check('F3.2 覆盖畦降霜时跳过：damaged=0、无 frost_damage',
    r.damaged === 0 && !types(sim).includes('frost_damage'), r);
  const lot = harvestOne(sim, b);
  check('F3.3 覆盖作物收获不减产（6）', lot && near(lot.amount, 6, 0.01), lot && lot.amount);

  // 木材不足：整体不执行
  const sim2 = boot();
  sim2.resources.frostExperiment = true;
  const b2 = ripePlot(sim2);
  sim2.seasonIndex = 2; sim2.seasonTime = 82;
  sim2.resources.wood = 0;
  sim2.p2.frost.cover();
  check('F3.4 木材不足时不覆盖、不记账',
    b2.sown[0].covered !== true && !types(sim2).includes('frost_cover'));

  // 降霜后不能再覆盖
  const sim3 = boot();
  sim3.resources.frostExperiment = true;
  const b3 = ripePlot(sim3);
  sim3.seasonIndex = 2; sim3.seasonTime = 87; sim3.resources.wood = 9;
  sim3.p2.frost.cover();
  check('F3.5 降霜时刻后覆盖窗口关闭', b3.sown[0].covered !== true);

  // 关闭实验时覆盖无效果
  const sim4 = boot();
  const b4 = ripePlot(sim4);
  sim4.seasonIndex = 2; sim4.seasonTime = 82; sim4.resources.wood = 9;
  sim4.p2.frost.cover();
  check('F3.6 默认关闭时覆盖不扣木、不记账',
    sim4.resources.wood === 9 && !types(sim4).includes('frost_cover'));
}

// ── 5) 存档读回：开关/状态/建筑标记/作物标记，读档后减产仍生效 ─────────────────
{
  const sim = boot();
  sim.resources.frostExperiment = true;
  const b = ripePlot(sim);
  sim.seasonIndex = 2; sim.seasonTime = 84;
  sim.p2.frost.applyDamage();
  sim.resources.tools=20; // explicitly save full-coverage yield fixture
  sim.save();

  const next = boot();
  next.savedRaw = sim.savedRaw;
  next.load();
  const bLoaded = next.buildings.find(x => x.type === 'plot' && Math.abs(x.x - b.x) < 0.01);
  check('F4.1 读回 frostExperiment=true 与 fired 状态',
    next.resources.frostExperiment === true &&
    next.resources.frost?.fired?.[next.year] !== undefined,
    { exp: next.resources.frostExperiment, frost: next.resources.frost });
  check('F4.2 读回 b.frostLoss 与 crop.frostLoss',
    near(bLoaded?.frostLoss?.[0], 0.5) && near(bLoaded.sown[0].frostLoss, 0.5),
    { bed: bLoaded?.frostLoss, crop: bLoaded.sown?.[0]?.frostLoss });
  const lot = harvestOne(next, bLoaded);
  check('F4.3 读档后收获仍按减产结算（3）', lot && near(lot.amount, 3, 0.01), lot && lot.amount);

  // covered 随 sown 保存
  const sim2 = boot();
  sim2.resources.frostExperiment = true;
  const b2 = ripePlot(sim2);
  sim2.seasonIndex = 2; sim2.seasonTime = 82; sim2.resources.wood = 3;
  sim2.p2.frost.cover();
  sim2.save();
  const next2 = boot();
  next2.savedRaw = sim2.savedRaw;
  next2.load();
  const b2l = next2.buildings.find(x => x.type === 'plot' && Math.abs(x.x - b2.x) < 0.01);
  check('F4.4 covered 标记随作物入档并读回', b2l?.sown?.[0]?.covered === true);
}

// ── 6) 旧档回填 ──────────────────────────────────────────────────────────────
{
  const sim = boot();
  sim.save();
  const data = JSON.parse(sim.savedRaw);
  delete data.resources.frostExperiment;
  delete data.resources.frost;
  data.seasonIndex = 1; data.seasonTime = 0; // 避免读档即处于秋末窗口
  sim.savedRaw = JSON.stringify(data);
  sim.load();
  check('F5.1 缺 frostExperiment/frost 的旧档回填为 false 与 {fired:{}}',
    sim.resources.frostExperiment === false &&
    sim.resources.frost && typeof sim.resources.frost.fired === 'object');

  // 非严格布尔旧值收敛
  const sim2 = boot();
  sim2.save();
  const d2 = JSON.parse(sim2.savedRaw);
  d2.resources.frostExperiment = 1;
  d2.resources.frost = { fired: { '1': 12.3 } };
  sim2.savedRaw = JSON.stringify(d2);
  sim2.load();
  check('F5.2 非 true 的实验开关收敛为 false，fired 保留',
    sim2.resources.frostExperiment === false &&
    sim2.resources.frost.fired['1'] === 12.3);
}

// ── 7) 确定性：不新增默认随机调用 ───────────────────────────────────────────
{
  const raw = fs.readFileSync(path.join(root, 'src', '24-frost.js'), 'utf8');
  // 剥掉注释，避免文档里的「不使用 Math.random」字样误报。
  const src = raw
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');
  check('F6.1 24-frost.js 不使用 Math.random/rnd()',
    !/Math\.random/.test(src) && !/\brnd\s*\(/.test(src));
}

console.log(`\nFrost R5 verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
