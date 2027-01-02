// Phase 4.3 正式早霜冻害 —— 独立 Node 验证（不依赖浏览器，不改 tests/core.mjs）。
// 运行：node build.mjs && node tests/verify_frost_r5.mjs
//
// 覆盖：
//   1) 正式默认：无实验旗标、真实降霜一次、入冬未收仍清空；
//   2) 正常时序：秋末预警 frost_warning 先于 frost_damage，同季不重复；
//   3) 减产：霜后收获原粮 = 6*(1-loss)=3；已收/无作物无影响；
//   4) 缓解：预警期覆盖扣木、covered 作物跳过霜害且不减产；木材不足/降霜后不可覆盖；
//   5) 存档：frost.rulesVersion/frost.fired/b.frostLoss/crop.covered 读回，读档后减产仍生效；
//   6) 旧档：仅保护已开始旧秋，下一年正式；true 历史与已结算记录保留；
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
  get resources(){return resources}, set resources(v){resources=v}, get api(){return GameAPI},
  get buildings(){return buildings}, get villagers(){return villagers},
  get groundLots(){return groundLots}, get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  get seasonTime(){return seasonTime}, set seasonTime(v){seasonTime=v},
  get year(){return year}, set year(v){year=v},
  get p2(){return p2}, get cropStage(){return cropStage}, get isField(){return isField},
  get savedRaw(){return localStorage.getItem(saveSlot)}, set savedRaw(v){localStorage.setItem(saveSlot,v)},
  stepWorld, fast(sec,dt){dt=dt||0.05;const n=Math.round(sec/dt);for(let i=0;i<n;i++)stepWorld(dt);return gameTime},
  save, load, seedBuild, rebuildPlots,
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
  if (!sim.buildings.some(x=>x.type==='plot')) {
    const [x,z]=sim.api.sites('plot',1)[0];
    sim.seedBuild('plot',x,z);
    sim.rebuildPlots();
  }
  const b = sim.buildings.filter(x => x.type === 'plot')[idx];
  b.sown = [{ id: 'barley', start: sim.gameTime - 200, duration: 145, heat: 145 }];
  b.sownYears = [sim.year];
  b.active = true;
  return b;
}
function harvestOne(sim, b) {
  const v = sim.villagers[0];
  v.job = b; v.bed = 0; v.state = 'working'; v.wait = 0; delete v.workCycleBasis; sim.seasonIndex=2; sim.seasonTime=0;
  v.x = b.x; v.z = b.z; v.path = [];
  for(let i=0;i<450&&b.sown[0];i++)sim.stepWorld(.05);
  return sim.groundLots.find(l => l.kind === 'rawGrain' && Math.abs(l.fx - b.x) < 0.01 && Math.abs(l.fz - b.z) < 0.01);
}
function types(sim) { return sim.resources.eventLog.map(e => e.type); }
function lastEvent(sim, type) {
  const evs = sim.resources.eventLog.filter(e => e.type === type);
  return evs[evs.length - 1];
}

// ── 1) 正式默认、事件与冬季清空 ─────────────────────────────────────────────
{
  const sim=boot();
  check('F0.1 新档正式规则版本，无实验开关',
    sim.resources.frost.rulesVersion===1 && !Object.hasOwn(sim.resources,'frostExperiment'));
  check('F0.2 首春无覆盖任务，无旧实验启停接口',
    sim.p2.frost.enable===undefined && sim.p2.frostEnable===undefined &&
    sim.api.execute({type:'coverFrost'}).ok===false &&
    sim.api.legalActions({sites:false}).actions.find(a=>a.type==='coverFrost')?.allowed===false);
  const b=ripePlot(sim);sim.villagers.forEach(v=>v.readyAt=1e9);
  sim.seasonIndex=2;sim.seasonTime=82;sim.resources.firewood=30;
  sim.fast(4.1);
  check('F0.3 无控制台开关，新档真实降霜减产',
    near(b.frostLoss?.[0],.5) && types(sim).filter(t=>t==='frost_damage').length===1);
  check('F0.4 霜后不可覆盖且旧开关不参与收获',
    !sim.api.execute({type:'coverFrost'}).ok && sim.p2.frost.warningText()?.includes('入冬未收仍全损'));
  sim.fast(4);
  check('F0.5 入冬未收作物仍全损，早霜不重复',
    sim.seasonIndex===3 && b.sown[0]==null && types(sim).filter(t=>t==='frost_damage').length===1);
}

// ── 2) 开启：预警→降霜时序、幂等 ─────────────────────────────────────────────
{
  const sim = boot();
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
  // 霜后收获：8 * (1-0.5) = 4
  const sim = boot();
  sim.resources.tools=20; // isolate frost loss from tool-coverage yield
  const b = ripePlot(sim);
  sim.seasonIndex = 2; sim.seasonTime = 86;
  sim.p2.frost.applyDamage();
  check('F2.1 降霜标记存在', near(b.frostLoss[0], 0.5));
  const lot = harvestOne(sim, b);
  check('F2.2 霜后收获原粮为 4（基准 8 × 0.5）',
    lot && near(lot.amount, 4, 0.01), lot && lot.amount);
  check('F2.3 收获后减产标记被消费，作物畦清空',
    b.frostLoss?.[0] === undefined && b.sown[0] == null);

  // 未降霜收获仍为 8
  const sim2 = boot();
  sim2.resources.tools=20;
  const b2 = ripePlot(sim2);
  const lot2 = harvestOne(sim2, b2);
  check('F2.4 未经历早霜的正常收获量保持 8', lot2 && near(lot2.amount, 8, 0.01), lot2 && lot2.amount);

  // 已收获（无作物）时降霜：不产生灾损
  const sim3 = boot();
  const b3 = ripePlot(sim3);
  b3.sown[0] = null;
  sim3.seasonIndex=2;sim3.seasonTime=86;
  const r3 = sim3.p2.frost.applyDamage();
  check('F2.5 已收获/无在田作物不造成灾损事件',
    r3.damaged === 0 && !types(sim3).includes('frost_damage'), r3);

  // 可配置损失比例
  const sim4 = boot();
  sim4.resources.tools=20;
  sim4.p2.frost.config.loss = 0.25;
  const b4 = ripePlot(sim4);
  sim4.seasonIndex=2;sim4.seasonTime=86;
  sim4.p2.frost.applyDamage();
  const lot4 = harvestOne(sim4, b4);
  check('F2.6 配置 loss=0.25 时收获为 6', lot4 && near(lot4.amount, 6, 0.01), lot4 && lot4.amount);
}

// ── 4) 覆盖缓解 ──────────────────────────────────────────────────────────────
{
  const sim = boot();
  const b = ripePlot(sim);
  sim.resources.tools=20; // isolate cover from tool-coverage yield
  sim.seasonIndex = 2; sim.seasonTime = 82;
  sim.resources.wood = 5;
  const before = sim.resources.wood;
  const quote=sim.api.legalActions({sites:false}).actions.find(x=>x.type==='coverFrost');
  const covered=sim.api.execute({type:'coverFrost'});
  check('F3.1 覆盖扣 1 木材、作物 covered、记 frost_cover',
    quote.allowed && quote.beds===1 && quote.cost.wood===1 && covered.ok && covered.result.woodSpent===1 &&
    sim.resources.wood === before - 1 && b.sown[0].covered === true &&
    lastEvent(sim, 'frost_cover')?.amount === 1,
    { wood: sim.resources.wood, covered: b.sown[0].covered });
  sim.seasonTime=86;
  const r = sim.p2.frost.applyDamage();
  check('F3.2 覆盖畦降霜时跳过：damaged=0、无 frost_damage',
    r.damaged === 0 && !types(sim).includes('frost_damage'), r);
  const lot = harvestOne(sim, b);
  check('F3.3 覆盖作物收获不减产（8）', lot && near(lot.amount, 8, 0.01), lot && lot.amount);

  // 木材不足：整体不执行
  const sim2 = boot();
  const b2 = ripePlot(sim2);
  sim2.seasonIndex = 2; sim2.seasonTime = 82;
  sim2.resources.wood = 0;
  const failed=sim2.api.execute({type:'coverFrost'});
  check('F3.4 木材不足时不覆盖、不记账',
    !failed.ok && failed.code==='shortage' && b2.sown[0].covered !== true && !types(sim2).includes('frost_cover'));

  // 降霜后不能再覆盖
  const sim3 = boot();
  const b3 = ripePlot(sim3);
  sim3.seasonIndex = 2; sim3.seasonTime = 87; sim3.resources.wood = 9;
  const late=sim3.api.execute({type:'coverFrost'});
  check('F3.5 降霜时刻后覆盖窗口关闭', !late.ok && sim3.resources.wood===9 && b3.sown[0].covered !== true);

  // 重复请求不得重复扣木、覆盖或账本事件；预留木材不应被绕过。
  const sim4=boot();const b4=ripePlot(sim4);sim4.seasonIndex=2;sim4.seasonTime=82;sim4.resources.wood=9;
  const first=sim4.api.execute({type:'coverFrost'}),second=sim4.api.execute({type:'coverFrost'});
  check('F3.6 重复覆盖请求只支付一次并留唯一事件',
    first.ok && !second.ok && second.code==='noBeds' && sim4.resources.wood===8 &&
    b4.sown[0].covered===true && types(sim4).filter(t=>t==='frost_cover').length===1);
  const sim5=boot();const b5=ripePlot(sim5);sim5.seasonIndex=2;sim5.seasonTime=82;
  sim5.resources.wood=2;sim5.resources.woodReserve=2;
  const denied=sim5.api.execute({type:'coverFrost'});
  check('F3.7 保留木材不作为覆盖可用库存',!denied.ok && denied.code==='shortage' && sim5.resources.wood===2 && !b5.sown[0].covered);

}

// ── 5) 存档读回：规则版本/状态/建筑标记/作物标记，读档后减产仍生效 ─────────────────
{
  const sim = boot();
  const b = ripePlot(sim);
  sim.seasonIndex = 2; sim.seasonTime = 86;
  sim.p2.frost.applyDamage();
  sim.resources.tools=20; // explicitly save full-coverage yield fixture
  sim.save();

  const next = boot();
  next.savedRaw = sim.savedRaw;
  next.load();
  const bLoaded = next.buildings.find(x => x.type === 'plot' && Math.abs(x.x - b.x) < 0.01);
  check('F4.1 读回正式规则版本与 fired 状态',
    next.resources.frost.rulesVersion===1 && !Object.hasOwn(next.resources,'frostExperiment') &&
    next.resources.frost?.fired?.[next.year] !== undefined,
    { exp: next.resources.frostExperiment, frost: next.resources.frost });
  check('F4.2 读回 b.frostLoss 与 crop.frostLoss',
    near(bLoaded?.frostLoss?.[0], 0.5) && near(bLoaded.sown[0].frostLoss, 0.5),
    { bed: bLoaded?.frostLoss, crop: bLoaded.sown?.[0]?.frostLoss });
  const lot = harvestOne(next, bLoaded);
  check('F4.3 读档后收获仍按减产结算（4）', lot && near(lot.amount, 4, 0.01), lot && lot.amount);

  // covered 随 sown 保存
  const sim2 = boot();
  const b2 = ripePlot(sim2);
  sim2.seasonIndex = 2; sim2.seasonTime = 82; sim2.resources.wood = 3;
  sim2.api.execute({type:'coverFrost'});
  sim2.save();
  const next2 = boot();
  next2.savedRaw = sim2.savedRaw;
  next2.load();
  const b2l = next2.buildings.find(x => x.type === 'plot' && Math.abs(x.x - b2.x) < 0.01);
  check('F4.4 covered 标记随作物入档并读回', b2l?.sown?.[0]?.covered === true);
}

// ── 6) 旧档迁移：历史当前秋季保护，真实后续秋季不再走另一套开关 ─────
function oldSave(season,t,flag,history=null){
 const sim=boot();ripePlot(sim);sim.save();const data=JSON.parse(sim.savedRaw);
 data.seasonIndex=season;data.seasonTime=t;data.year=3;
 if(flag===undefined)delete data.resources.frostExperiment;else data.resources.frostExperiment=flag;
 if(history)data.resources.frost=history;else delete data.resources.frost;
 sim.savedRaw=JSON.stringify(data);if(!sim.load())throw Error('旧档读取失败');
 sim.villagers.forEach(v=>v.readyAt=1e9);return sim;
}
{
 for(const [season,name] of [[0,'春季'],[1,'夏季'],[3,'冬季']]){
  const sim=oldSave(season,0,undefined);
  const noSkip=sim.resources.frost.skipYear===undefined;
  if(season===3)sim.year++;
  sim.seasonIndex=2;sim.seasonTime=85.95;ripePlot(sim);sim.stepWorld(.05);
  check('F5.1 '+name+'旧档下一秋直接正式',sim.resources.frost.rulesVersion===1 &&
    !Object.hasOwn(sim.resources,'frostExperiment') && noSkip && types(sim).includes('frost_damage'));
 }
 for(const [time,flag] of [[20,false],[82,false],[87,false],[87,undefined],[87,1],[87,true]]){
  const sim=oldSave(2,time,flag);
  const b=sim.buildings.find(x=>x.type==='plot'&&x.sown?.[0]);
  const sameYear=sim.year,before=types(sim).filter(t=>t==='frost_damage').length;
  check('F5.2 旧秋 '+time+' flag='+flag+' 不追溯且保存迁移保护',
    sim.resources.frost.skipYear===sameYear && !Object.hasOwn(sim.resources,'frostExperiment') &&
    sim.p2.frost.applyDamage()===null && !sim.api.execute({type:'coverFrost'}).ok &&
    !b.frostLoss && types(sim).filter(t=>t==='frost_damage').length===before);
  sim.save();sim.load();sim.seasonTime=86;sim.stepWorld(.05);
  check('F5.3 旧秋 '+time+' flag='+flag+' 重载保持本秋保护',sim.resources.frost.skipYear===sameYear && types(sim).filter(t=>t==='frost_damage').length===before);
  sim.year=sameYear+1;sim.seasonIndex=2;sim.seasonTime=85.95;
  ripePlot(sim);sim.villagers.forEach(v=>v.readyAt=1e9);sim.stepWorld(.05);
  check('F5.4 旧秋 '+time+' flag='+flag+' 次年真实降霜',types(sim).filter(t=>t==='frost_damage').length===before+1);
 }
 const oldOn=oldSave(2,82,true);oldOn.resources.wood=1;
 check('F5.5 旧 true 在降霜前保留正常运行',oldOn.resources.frost.skipYear===undefined && oldOn.api.legalActions({sites:false}).actions.find(x=>x.type==='coverFrost').allowed);
 const fired=oldSave(2,87,true,{fired:{3:12.3},lastHit:{year:3,damaged:1,covered:0,loss:.5}});
 check('F5.6 已结算历史绝不改写或再触发',fired.resources.frost.fired['3']===12.3 &&
    fired.resources.frost.lastHit.damaged===1 && fired.p2.frost.applyDamage()===null);
 const actual=boot();actual.seasonIndex=2;actual.seasonTime=82;ripePlot(actual);actual.villagers.forEach(v=>v.readyAt=1e9);
 const raw=JSON.stringify(actual.resources.frost);actual.api.observe();actual.api.legalActions({sites:false});
 check('F5.7 API 报价和观察无状态改写',JSON.stringify(actual.resources.frost)===raw);
 actual.save();actual.load();actual.seasonTime=85.95;actual.stepWorld(.05);
 check('F5.8 新规则同一秋季读档不被误当旧档',actual.resources.frost?.skipYear===undefined && types(actual).includes('frost_damage'));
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
