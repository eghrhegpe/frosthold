// R10-B 农业日历 + 动态用工最小特征测试（Node VM 加载 src/16-fields.js，不跑浏览器）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'src/16-fields.js'), 'utf8');

function makeCtx(speed = 1) {
  const ctx = {
    console, Math, JSON, Date, isNaN, parseInt, parseFloat, Infinity, NaN,
    gameTime: 0, seasonIndex: 0, seasonTime: 0, year: 1,
    buildings: [], villagers: [], roleCaps: { farm: Infinity },
    resources: { autoFarm: false, tools: 20 },
    p2: { tools: { mult: () => speed }, wellbeingStep: null },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: '16-fields.js' });
  return ctx;
}

let n = 0;
const ok = (name, cond) => { assert.ok(cond, name); n++; console.log('PASS', name); };

// 1) 日历候选 B
{
  const c = makeCtx(1);
  const crop = c.cropDefinition('barley');
  ok('maturity=108', crop.maturity === 108);
  ok('growth=[0,1,.40,0]', JSON.stringify(crop.growth) === JSON.stringify([0, 1, .40, 0]));
  // 春季零积温；夏季 90；入秋 45s * .40 = 18 => 108
  let heat = 0;
  heat += 90 * crop.growth[1];
  const autumnSec = (crop.maturity - heat) / crop.growth[2];
  ok('入秋约45s成熟', Math.abs(autumnSec - 45) < 1e-9);
  ok('成熟后抢收窗约45s', 90 - autumnSec === 45);
}

// 2) 动态需工：春/秋 × 9/27 畦 × 满/无工具
{
  const c = makeCtx(1);
  const need = c.p2.farmCalendar.farmLaborNeed;
  // 春窗 90，speed1/.65；秋窗 45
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

// 3) maxJobs 随季节/工具变化；farm 2 畦
{
  const c = makeCtx(1);
  const mkPlot = () => ({ type: 'plot', x: 0, z: 0, sown: [null], sownYears: [], fallow: false, progress: 1, active: true });
  const nine = Array.from({ length: 9 }, mkPlot);
  const head = { type: 'plot', region: nine, progress: 1, active: true, staffLimit: 1, manual: false };
  nine.forEach((t, i) => { t.region = nine; t.x = i; });

  c.seasonIndex = 0; c.seasonTime = 0; c.year = 1;
  ok('春播9畦满工具 cap=1', c.maxJobs(head) === 1);
  c.p2.tools.mult = () => .65;
  ok('春播9畦无工具 cap=2', c.maxJobs(head) === 2);

  c.seasonIndex = 2; c.seasonTime = 45;
  nine.forEach(t => { t.sown = [{}]; t.sownYears = [1]; }); // 已播种待收
  c.p2.tools.mult = () => 1;
  ok('秋收9畦满工具 cap=2', c.maxJobs(head) === 2);
  c.p2.tools.mult = () => .65;
  ok('秋收9畦无工具 cap=3', c.maxJobs(head) === 3);

  // 收完：待办为0，保留最低软岗
  nine.forEach(t => { t.sown = [null]; });
  ok('秋收结束 cap 回落为1', c.maxJobs(head) === 1);

  // 夏季农闲：最低软岗
  c.seasonIndex = 1; c.seasonTime = 0;
  ok('夏季 cap=1', c.maxJobs(head) === 1);

  // 3x3 farm：2 畦，按畦数计（春播满速 2 畦 -> 1）
  const farm = { type: 'farm', x: 1, z: 1, sown: [null, null], sownYears: [], fallow: false, progress: 1, active: true };
  c.seasonIndex = 0; c.seasonTime = 0; c.p2.tools.mult = () => 1;
  ok('farm 2畦春播 cap=1（按畦数而非固定2岗）', c.maxJobs(farm) === 1);
}

// 4) 自动编制刷新不抛错（空工人），且只改非手动 head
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

console.log(`\nR10-farm-impl: ${n} passed`);
