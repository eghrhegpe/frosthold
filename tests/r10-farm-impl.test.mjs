// R10-B 农业日历 + 动态用工最小特征测试（Node VM 加载 src/16-fields.js，不跑浏览器）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'src/16-fields.js'), 'utf8');
const aiSrc = fs.readFileSync(path.join(root, 'src/45-villager-ai.js'), 'utf8');
const wellbeingSrc = fs.readFileSync(path.join(root, 'src/15-p2-wellbeing.js'), 'utf8');

function makeCtx(speed = 1) {
  const ctx = {
    console, Math, JSON, Date, isNaN, parseInt, parseFloat, Infinity, NaN,
    gameTime: 0, seasonIndex: 0, seasonTime: 0, year: 1,
    buildings: [], villagers: [], roleCaps: { farm: Infinity },
    resources: { autoFarm: false, tools: 20, happiness: 85 },
    clamp: (v, min, max) => Math.max(min, Math.min(max, v)),
    p2: {
      tools: { mult: () => speed, planMult: () => ctx.p2.tools.mult() },
      wellbeingStep: null,
      workInterval: (v) => (ctx.resources.happiness < 30 ? 9 : (v?.__interval ?? 6)),
      ensureResource: (key, value) => { if (ctx.resources[key] == null) ctx.resources[key] = value; },
      onStep: () => {},
      afterLoad: [],
    },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: '16-fields.js' });
  return ctx;
}

function makeFieldGroup(c, count) {
  const plots = Array.from({ length: count }, () => ({
    type: 'plot', x: 0, z: 0, sown: [null], sownYears: [], fallow: false, progress: 1, active: true,
  }));
  const head = plots[0];
  head.region = plots;
  plots.forEach((t, i) => { t.region = plots; t.x = i; });
  return { head, plots };
}

let n = 0;
const ok = (name, cond) => { assert.ok(cond, name); n++; console.log('PASS', name); };
const approx = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) <= eps, `${actual} ~= ${expected}`);

// 1) 作物日历：成熟偏移、秋收窗口均从 maturity/growth/季长推导。
{
  const c = makeCtx(1);
  const cal = c.p2.farmCalendar;
  const crop = c.cropDefinition('barley');
  ok('maturity=90', crop.maturity === 90);
  ok('growth=[0,1,.40,0]', JSON.stringify(crop.growth) === JSON.stringify([0, 1, .40, 0]));
  ok('季长=90 且春窗沿用季长', cal.seasonLength === 90 && cal.springWindow === 90);

  // 春季零积温；夏季 90s × 1，入秋前已积满 90 热量，入秋即成熟，整季都是抢收窗。
  const heatAfterSummer = 90 * crop.growth[1];
  const derivedAutumnSec = Math.max(0, crop.maturity - heatAfterSummer) / crop.growth[2];
  approx(cal.maturityOffsetSec(crop), 0);
  approx(cal.harvestWindowSec(crop), 90);
  approx(cal.harvestWindow, 90);
  c.seasonIndex = 2; c.seasonTime = 0;
  approx(c.farmWindowSec('autumn'), 90);
  ok('大麦入秋即成熟、整季90s抢收，春/秋用工窗口同宽', Math.abs(derivedAutumnSec) < 1e-9);

  // 改 maturity 后窗口必须跟随，不能残留固定 45s 事实。
  const originalMaturity = crop.maturity;
  crop.maturity = 120;
  approx(cal.maturityOffsetSec(crop), 75);
  approx(cal.harvestWindowSec(crop), 15);
  approx(cal.harvestWindow, 15);
  approx(c.farmWindowSec('autumn'), 15);
  crop.maturity = originalMaturity;

  // 改秋季速率也跟随；秋季前已成熟时窗口为整季；秋季仍不能成熟时没有抢收窗。
  const fasterAutumn = { ...crop, maturity: 108, growth: [0, 1, .5, 0] };
  approx(cal.maturityOffsetSec(fasterAutumn), 36);
  approx(cal.harvestWindowSec(fasterAutumn), 54);
  approx(cal.harvestWindowSec({ ...crop, maturity: 90 }), 90);
  assert.equal(cal.harvestWindowSec({ ...crop, maturity: 200 }), 0);

  // 季长可参数化（整合者未来抽公共常量时，推导函数不依赖写死 90）。
  // 120s 夏季积温为 120；maturity=138 时入秋还需 18/.4=45s，季末窗 75s。
  approx(cal.harvestWindowSec({ ...crop, maturity: 138 }, 2, 120), 75);
}

// 2) 动态需工：春/秋 × 9/27 畦 × 满/无工具，基础节拍为当前标准 6s。
{
  const c = makeCtx(1);
  const need = c.p2.farmCalendar.farmLaborNeed;
  // 春/秋窗同为 90（入秋即成熟）；travelFactor=.75。同时保留短窗口通用公式用例。
  const cases = [
    [9, 90, 1, 1], [27, 90, 1, 3],
    [9, 90, .65, 2], [27, 90, .65, 4],
    [9, 45, 1, 2], [27, 45, 1, 5],
    [9, 45, .65, 3], [27, 45, .65, 8],
  ];
  for (const [beds, win, sp, want] of cases) {
    assert.equal(need(beds, win, sp), want, `need(${beds},${win},${sp})`);
    n++; console.log(`PASS need ${beds}畦/${win}s/s${sp} = ${want}`);
  }
  ok('需求不超过畦数且至少1', need(1, 45, 1) === 1 && need(0, 90, 1) === 0);
}

// 3) 标准工具锚点与共享 duration：满工具 6s，无工具 η=.65 时约 9.23s。
{
  const c = makeCtx(1);
  const cal = c.p2.farmCalendar;
  assert.equal(cal.actionSec, 6);
  assert.equal(cal.baseSec, 6);
  assert.equal(cal.toolSpeed(), 1);
  approx(cal.actionDuration({}), 6);
  approx(cal.actionDuration(null, 1, 6), 6);

  c.p2.tools.mult = () => .65;
  assert.equal(cal.toolSpeed(), .65);
  approx(cal.actionDuration({}), 6 / .65);
  approx(cal.actionDuration(null, .65), 9.2307692308, 1e-6);

  // 教育当前只影响 yieldMult；不得在农田周期里额外乘教育系数。
  c.p2.yieldMult = () => 1.2;
  approx(cal.actionDuration({}), 6 / .65);
}

// 4) 低幸福/workInterval=9：估算、maxJobs 与实际 duration 同源变化。
{
  const c = makeCtx(1);
  vm.runInContext(wellbeingSrc, c, { filename: '15-p2-wellbeing.js' });
  const cal = c.p2.farmCalendar;
  c.resources.happiness = 20;
  assert.equal(c.p2.workInterval(), 9);
  approx(cal.actionDuration({}), 9);

  const { head, plots } = makeFieldGroup(c, 9);
  c.seasonIndex = 0; c.seasonTime = 0;
  assert.equal(c.maxJobs(head), 2, '低幸福春播9畦应从1岗增至2岗');

  c.seasonIndex = 2; c.seasonTime = 0;
  plots.forEach(t => { t.sown = [{}]; t.sownYears = [1]; });
  assert.equal(c.maxJobs(head), 2, '低幸福秋收9畦应与春播同为2岗');

  // 直接锁定 27 畦的保守需求，避免只测 9 畦的取整边界。
  assert.equal(cal.farmLaborNeed(27, 90, 1, 9), 4);
  assert.equal(cal.farmLaborNeed(27, 45, 1, 9), 8);
  assert.equal(cal.farmLaborNeed(27, 45, .65, 9), 12);
  assert.equal(cal.farmLaborNeed(27, 90, .65, 9), 6);
}

// 5) 宿舍等逐人修正：已有在岗村民时取最慢者；未分配时用全局节拍。
{
  const c = makeCtx(1);
  const cal = c.p2.farmCalendar;
  const { head } = makeFieldGroup(c, 9);
  assert.equal(cal.estimateBaseSec(head), 6);

  // 尚未分配时，也按当前可上岗候选人中的最慢节拍做保守容量估算。
  c.villagers = [{ __interval: 10 }];
  assert.equal(cal.estimateBaseSec(head), 10);

  c.villagers[0].farmPost = head;
  assert.equal(cal.estimateBaseSec(head), 10);
  approx(cal.actionDuration(c.villagers[0]), 10);
  assert.equal(cal.farmLaborNeed(9, 90, 1, cal.estimateBaseSec(head)), 2);
  assert.equal(cal.farmLaborNeed(9, 45, 1, cal.estimateBaseSec(head)), 3);
}

// 6) maxJobs 随季节/工具变化；farm 2 畦；收完/夏季回落。
{
  const c = makeCtx(1);
  const { head, plots: nine } = makeFieldGroup(c, 9);

  c.seasonIndex = 0; c.seasonTime = 0; c.year = 1;
  ok('春播9畦满工具 cap=1', c.maxJobs(head) === 1);
  c.p2.tools.mult = () => .65;
  ok('春播9畦无工具 cap=2', c.maxJobs(head) === 2);
  c.p2.tools.planMult = () => 1;
  ok('计划与执行各自独立：计划cap=1而实际动作仍9.23s', c.maxJobs(head)===1&&Math.abs(c.farmActionDuration({})-6/.65)<1e-9);
  c.p2.tools.planMult = () => c.p2.tools.mult();

  c.seasonIndex = 2; c.seasonTime = 0;
  nine.forEach(t => { t.sown = [{}]; t.sownYears = [1]; });
  c.p2.tools.mult = () => 1;
  ok('秋收9畦满工具 cap=1（入秋起点与春播同窗）', c.maxJobs(head) === 1);
  c.p2.tools.mult = () => .65;
  ok('秋收9畦无工具 cap=2', c.maxJobs(head) === 2);
  // 若到秋中 9 畦仍未收，剩余窗口缩短，自动编制可临时升到 2 岗追收。
  c.seasonTime = 45; c.p2.tools.mult = () => 1;
  ok('秋中9畦未收时临时升2岗追收', c.maxJobs(head) === 2);
  c.seasonTime = 0;

  nine.forEach(t => { t.sown = [null]; });
  ok('秋收结束 cap 回落为1', c.maxJobs(head) === 1);

  c.seasonIndex = 1; c.seasonTime = 0;
  ok('夏季 cap=1', c.maxJobs(head) === 1);

  const farm = { type: 'farm', x: 1, z: 1, sown: [null, null], sownYears: [], fallow: false, progress: 1, active: true };
  c.seasonIndex = 0; c.seasonTime = 0; c.p2.tools.mult = () => 1;
  ok('farm 2畦春播 cap=1（按畦数而非固定2岗）', c.maxJobs(farm) === 1);
}

// 7) 自动编制刷新不抛错（空工人），且只改非手动 head；手动编制不被覆盖。
{
  const c = makeCtx(1);
  const plots = Array.from({ length: 9 }, () => ({ type: 'plot', sown: [null], sownYears: [], fallow: false, progress: 1, active: true }));
  const head = plots[0];
  head.staffLimit = 6; head.manual = false;
  plots.forEach(t => { t.region = plots; });
  c.buildings = [...plots];
  c.seasonIndex = 0; c.seasonTime = 0; c.gameTime = 100;
  c.updateFarmLaborCaps();
  ok('自动 head 编制被刷新为动态值', head.staffLimit === 1);

  const manualPlots = Array.from({ length: 3 }, () => ({ type: 'plot', sown: [null], sownYears: [], fallow: false, progress: 1, active: true }));
  const manual = manualPlots[0];
  manual.staffLimit = 5; manual.manual = true;
  manualPlots.forEach(t => { t.region = manualPlots; });
  c.buildings.push(...manualPlots);
  c.gameTime = 101;
  c.updateFarmLaborCaps();
  ok('手动编制不被覆盖', manual.staffLimit === 5);
}

// 8) 实际执行分支必须调用共享 duration，而不是另写一份工具除法。
{
  assert.match(aiSrc, /interval\s*=\s*farmActionDuration\(v\)/);
  assert.doesNotMatch(aiSrc, /interval\s*\/=\s*farmToolSpeed\(\)/);
  n++;
  console.log('PASS 45-villager-ai 实际周期使用 farmActionDuration');
}

console.log(`\nR10-farm-impl: ${n} passed`);
