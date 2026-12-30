#!/usr/bin/env node
// R10 P2 经济知识快照：从 node build.mjs 的真实运行时读取定义，不另写一份经济常量。
// 运行：node build.mjs && node experiments/r10-economic-snapshot.mjs
// 只读 src/ 与构建产物；只写 docs/r10-economic-snapshot.md。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
const outPath = path.join(root, 'docs', 'r10-economic-snapshot.md');

if (!fs.existsSync(htmlPath)) {
  console.error('未找到 frosthold-threejs.html，请先运行：node build.mjs');
  process.exit(2);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const moduleMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!moduleMatch) {
  console.error('构建产物中没有 module script。');
  process.exit(2);
}
const gameSrc = moduleMatch[1].replace(/^\s*import .*$/gm, '');

const insertedHtml = [];

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, prop) {
      if (prop === Symbol.toPrimitive) return () => 0;
      if (prop === Symbol.iterator) return function* () {};
      if (prop === 'then') return undefined;
      if (prop in t) return t[prop];
      const value = makeStub();
      t[prop] = value;
      return value;
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
    apply() {
      return makeStub();
    },
    construct() {
      return makeStub();
    },
    has() {
      return true;
    },
  });
}

let rotateEl;
function makeElement(id) {
  const target = {
    id,
    dataset: {},
    style: {},
    classList: {
      add() {}, remove() {}, toggle() {}, contains() { return false; },
    },
    children: [],
    innerHTML: '',
    textContent: '',
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    appendChild(child) { this.children.push(child); return child; },
    remove() {},
    querySelector() { return rotateEl; },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {},
    scrollIntoView() {},
    click() {},
  };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === Symbol.toPrimitive) return () => 0;
      if (prop === 'insertAdjacentHTML') {
        return (position, markup) => {
          insertedHtml.push({ parentId: t.id, position, html: String(markup) });
        };
      }
      if (prop in t) return t[prop];
      return makeStub();
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  });
}

rotateEl = makeElement('rotate');

const elements = new Map();
const store = new Map();
const sandbox = {
  console,
  Math,
  Date,
  JSON,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  isFinite,
  parseFloat,
  parseInt,
  performance,
  setInterval: () => 0,
  clearInterval: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  innerWidth: 1280,
  innerHeight: 800,
  devicePixelRatio: 1,
  location: { search: '', reload() {} },
  navigator: { userAgent: 'node' },
  localStorage: {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
    clear: () => store.clear(),
  },
  document: {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement(id));
      return elements.get(id);
    },
    querySelector() { return makeElement('document-query'); },
    querySelectorAll() { return []; },
    createElement(tag) { return makeElement(`created-${tag}`); },
    addEventListener() {},
    removeEventListener() {},
    body: makeElement('body'),
  },
  THREE: makeStub(),
  OrbitControls: class {
    constructor() { this.target = makeStub(); }
    update() {}
  },
};
sandbox.window = sandbox;
vm.createContext(sandbox);

const hook = `
globalThis.__r10 = {
  cropDefinitions,
  GRAIN_PROCESS,
  buildingDefs,
  p2,
  handmillDemand,
  farmMaturityOffsetSec,
  farmHarvestWindowSec,
  farmActionDuration,
  farmBaseWorkInterval,
  farmToolSpeed,
  farmCalendarSummary,
  buildCostText,
  buildCostShort,
  buildShortDesc,
  residentialHeatSpec,
  buildingHeatRate,
  housingHeatRate,
  insulationText,
  goalState,
  stepWorld,
  spawnVillager,
  setSeason(season, time) { seasonIndex = season; seasonTime = time; },
  get seasonIndex() { return seasonIndex; },
  get gameTime() { return gameTime; },
  get villagers() { return villagers; },
  get resources() { return resources; },
  get buildings() { return buildings; },
  get HOUSE_BEDS() { return HOUSE_BEDS; },
  get HALL_BEDS() { return HALL_BEDS; },
  get popCap() { return popCap(); },
  get houseBeds() { return houseBeds(); },
  familyEnabled: typeof familyEnabled === 'function' ? familyEnabled : null,
};
`;

new vm.Script(`${gameSrc}\n${hook}`, { filename: 'r10-economic-snapshot.js' }).runInContext(sandbox);
const s = sandbox.__r10;

let pass = 0;
let fail = 0;
const failures = [];
const warnings = [];

function check(name, condition, detail = '') {
  if (condition) {
    pass += 1;
  } else {
    fail += 1;
    failures.push({ name, detail });
  }
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function approx(actual, expected, tolerance = 1e-6) {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance;
}

function num(value, digits = 4) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)).toString() : '—';
}

function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, '').trim();
}

// ── 作物 ───────────────────────────────────────────────────────────────────
const crop = s.cropDefinitions.barley;
const seasonLength = s.p2.farmCalendar.seasonLength;
const maturityOffset = s.farmMaturityOffsetSec(crop, 2, seasonLength);
const harvestWindow = s.farmHarvestWindowSec(crop, 2, seasonLength);
const calendarOffset = s.p2.farmCalendar.maturityOffsetSec(crop, 2, seasonLength);
const calendarWindow = s.p2.farmCalendar.harvestWindowSec(crop, 2, seasonLength);

check('barley yield=6', crop.yield === 6, `yield=${crop.yield}`);
check('barley maturity=108', crop.maturity === 108, `maturity=${crop.maturity}`);
check('barley growth=[0,1,.40,0]', JSON.stringify(crop.growth) === JSON.stringify([0, 1, 0.4, 0]), JSON.stringify(crop.growth));
check('秋季成熟偏移由积温推导为45s', approx(maturityOffset, 45), `offset=${maturityOffset}`);
check('收获窗口由季长和成熟偏移推导为45s', approx(harvestWindow, 45), `window=${harvestWindow}`);
check('p2.farmCalendar 暴露的偏移/窗口同为45s', approx(calendarOffset, 45) && approx(calendarWindow, 45),
  `offset=${calendarOffset}, window=${calendarWindow}`);

// ── 工具速度与农事周期 ─────────────────────────────────────────────────────
const toolPosts = s.p2.tools.posts();
check('当前开局存在需工具岗位，可验证零工具覆盖率', toolPosts > 0, `posts=${toolPosts}`);

const originalTools = s.resources.tools;
s.resources.tools = 0;
const etaNoTool = s.p2.tools.mult();
s.resources.tools = toolPosts;
const etaFullTool = s.p2.tools.mult();
s.resources.tools = originalTools;

check('无工具 η=0.65', approx(etaNoTool, 0.65), `eta=${etaNoTool}`);
check('满工具 η=1', approx(etaFullTool, 1), `eta=${etaFullTool}`);

const baseInterval = s.farmBaseWorkInterval(null);
const actionFull = s.farmActionDuration(null, etaFullTool);
const actionNoTool = s.farmActionDuration(null, etaNoTool);
check('正常幸福/无宿舍修正时基础农事周期为6s', approx(baseInterval, 6), `base=${baseInterval}`);
check('满工具实际农事秒数=6', approx(actionFull, 6), `duration=${actionFull}`);
check('无工具实际农事秒数=6/0.65≈9.2308', approx(actionNoTool, 6 / 0.65, 1e-4), `duration=${actionNoTool}`);
check('p2.farmCalendar.actionSec/baseSec 注册为6',
  s.p2.farmCalendar.actionSec === 6 && s.p2.farmCalendar.baseSec === 6,
  `action=${s.p2.farmCalendar.actionSec}, base=${s.p2.farmCalendar.baseSec}`);

s.resources.happiness = 0;
const lowHappinessInterval = s.p2.workInterval(null);
s.resources.happiness = 85;
if (lowHappinessInterval !== s.p2.farmCalendar.baseSec) {
  warnings.push({
    title: 'p2.farmCalendar 静态节拍不跟随低幸福/宿舍修正',
    detail: `当前正常幸福下 p2.workInterval(null)=${baseInterval}，但幸福<30 时实际函数返回 ${lowHappinessInterval}；p2.farmCalendar.actionSec/baseSec 仍固定为 ${s.p2.farmCalendar.baseSec}。实际执行和岗位估算走 farmActionDuration/farmBaseWorkInterval，静态字段只适合作为“正常幸福、无宿舍修正”的元数据。`,
    source: 'src/16-fields.js:146-150,199-219,329-342；src/15-p2-wellbeing.js:97；src/22-family.js:668-673',
  });
}

// ── 加工 ────────────────────────────────────────────────────────────────────
const g = s.GRAIN_PROCESS;
const millJob = s.p2.jobs.mill;
const hallJob = s.p2.jobs.hall;
check('手磨 batch=2/cycle=12', g.handBatch === 2 && g.handCycle === 12, `batch=${g.handBatch}, cycle=${g.handCycle}`);
check('水磨 batch=6/cycle=5', g.waterBatch === 6 && g.waterCycle === 5, `batch=${g.waterBatch}, cycle=${g.waterCycle}`);
check('水磨输入缓冲=24', g.waterInputBuffer === 24, `buffer=${g.waterInputBuffer}`);
check('水磨成品待搬运上限=2', g.waterOutputWait === 2, `outputWait=${g.waterOutputWait}`);
check('原粮积压线=24', g.backlogRaw === 24, `backlog=${g.backlogRaw}`);
check('年人均食物需求常量=8.01', g.annualFoodPerPop === 8.01, `annual=${g.annualFoodPerPop}`);
check('p2.jobs.mill 登记 cycle=5/batch=6/buffer=24/outputWait=2',
  millJob?.cycle === 5 && millJob?.batch === 6 && millJob?.buffer === 24 && millJob?.outputWait === 2,
  JSON.stringify(millJob));
check('p2.jobs.hall 登记 cycle=12/batch=2',
  hallJob?.cycle === 12 && hallJob?.batch === 2,
  JSON.stringify(hallJob));

const demandGap = s.handmillDemand({ pop: 5, food: 10, raw: 240, idleReady: 5, activeCrew: 0 });
const demandBacklog = s.handmillDemand({ pop: 5, food: 100, raw: 240, idleReady: 5, activeCrew: 0 });
check('手磨紧急示例：5人/粮10/原粮240 → 覆盖不足两季、16批、5人',
  demandGap.foodGap > 20 && demandGap.gapBatches === 16 && demandGap.rawBatches === 120 && demandGap.desired === 5 && demandGap.urgent === true && demandGap.reason === 'food-gap',
  JSON.stringify(demandGap));
check('手磨常规积压示例：覆盖充足/原粮240 → 108积压批但仅稳态1人',
  demandBacklog.gapBatches === 0 && demandBacklog.backlogBatches === 108 && demandBacklog.steadyCrew === 1 && demandBacklog.desired === 1 && demandBacklog.reason === 'backlog-capped',
  JSON.stringify(demandBacklog));

// ── 真实 stepWorld 测量食物/柴速率 ─────────────────────────────────────────
s.spawnVillager();
for (const b of s.buildings) {
  if (['house', 'hall', 'dorm'].includes(b.type)) b.occupants = 0;
}

function measureConsumption(season, dt = 0.05) {
  const originalConsume = s.p2.food.consume;
  const calls = [];
  s.p2.food.consume = function wrappedConsume(amount) {
    calls.push(Number(amount));
    return originalConsume.apply(this, arguments);
  };
  s.setSeason(season, 0);
  s.resources.food = 1_000_000;
  s.resources.firewood = 1_000_000;
  const foodBefore = s.resources.food;
  const woodBefore = s.resources.firewood;
  s.stepWorld(dt);
  s.p2.food.consume = originalConsume;
  const requestedFood = calls.reduce((sum, value) => sum + value, 0);
  const pop = Math.max(1, s.villagers.length);
  return {
    requestedFood,
    foodPerSec: requestedFood / (dt * pop),
    foodDelta: foodBefore - s.resources.food,
    woodPerSec: (woodBefore - s.resources.firewood) / dt,
    woodDelta: woodBefore - s.resources.firewood,
  };
}

const nonWinter = measureConsumption(0);
const winter = measureConsumption(3);
const annualFood = 3 * seasonLength * nonWinter.foodPerSec + seasonLength * winter.foodPerSec;
const winterWoodPerPerson = seasonLength * s.p2.housingHeat.perOccupant;

check('非冬食物消耗实测≈0.018/人秒', approx(nonWinter.foodPerSec, 0.018, 1e-5), `rate=${nonWinter.foodPerSec}`);
check('冬季食物消耗实测≈0.035/人秒', approx(winter.foodPerSec, 0.035, 1e-5), `rate=${winter.foodPerSec}`);
check('一年食物需求推导=8.01', approx(annualFood, 8.01, 1e-5), `annual=${annualFood}`);
check('无家可归兜底木柴=0.012/人秒', approx(s.p2.housingHeat.perOccupant, 0.012), `rate=${s.p2.housingHeat.perOccupant}`);
check('每人每冬兜底木柴=1.08', approx(winterWoodPerPerson, 1.08, 1e-5), `winter=${winterWoodPerPerson}`);

// ── 住宅 ───────────────────────────────────────────────────────────────────
const houseDef = s.buildingDefs.house;
const stoneDef = s.buildingDefs.stoneHouse;
const hallDef = s.buildingDefs.hall;
const houseSpec = s.residentialHeatSpec({ type: 'house', variant: undefined });
const stoneSpec = s.residentialHeatSpec({ type: 'house', variant: 'stone' });
const houseRate = houseSpec.heatBase * houseSpec.insulation;
const stoneRate = stoneSpec.heatBase * stoneSpec.insulation;
const houseWinter = houseRate * seasonLength;
const stoneWinter = stoneRate * seasonLength;
const stoneSaving = (1 - stoneSpec.insulation) * 100;
const stoneAbsoluteSaving = houseWinter - stoneWinter;

check('木屋 heatBase=0.036、insulation=1', houseDef.heatBase === 0.036 && houseDef.insulation === 1,
  JSON.stringify(houseDef));
check('石基菜单定义 insulation=0.6，heatBase 与木屋相同',
  stoneDef.insulation === 0.6 && stoneDef.heatBase === 0.036, JSON.stringify(stoneDef));
check('木屋整栋速率0.036/s、冬季3.24', approx(houseRate, 0.036) && approx(houseWinter, 3.24),
  `rate=${houseRate}, winter=${houseWinter}`);
check('石基整栋速率0.0216/s、冬季1.944', approx(stoneRate, 0.0216) && approx(stoneWinter, 1.944),
  `rate=${stoneRate}, winter=${stoneWinter}`);
check('石基相对木屋节省40%、每栋每冬省1.296',
  approx(stoneSaving, 40) && approx(stoneAbsoluteSaving, 1.296),
  `saving=${stoneSaving}%, absolute=${stoneAbsoluteSaving}`);
check('住宅床位常量=3', s.HOUSE_BEDS === 3, `beds=${s.HOUSE_BEDS}`);
check('议事厅 heatBase=0.06、床位5', hallDef.heatBase === 0.06 && s.HALL_BEDS === 5,
  `heat=${hallDef.heatBase}, beds=${s.HALL_BEDS}`);

const occupiedHouseRate = s.buildingHeatRate({ type: 'house', progress: 1, occupants: 3 });
const emptyHouseRate = s.buildingHeatRate({ type: 'house', progress: 1, occupants: 0 });
check('有人入住才按整栋计费，空屋为0', approx(occupiedHouseRate, 0.036) && emptyHouseRate === 0,
  `occupied=${occupiedHouseRate}, empty=${emptyHouseRate}`);

// 目标页仍按人口×90×0.012 估算；与当前整栋入住口径的差异作为风险记录。
s.setSeason(2, 0);
const goal = s.goalState();
if (goal?.winterNeed != null) {
  const populationBasedWinter = s.villagers.length * seasonLength * 0.012;
  if (!approx(goal.winterNeed, populationBasedWinter, 1e-6)) {
    warnings.push({
      title: '目标页冬柴估算与人口公式不一致',
      detail: `goalState().winterNeed=${goal.winterNeed}，而当前人口公式=${populationBasedWinter}。`,
      source: 'src/70-pages.js:26-39',
    });
  }
}
warnings.push({
  title: '人口口径冬柴估算与“按入住整栋”实际热负荷不是同一模型',
  detail: `目标页/课程文案中的每人每冬1.08柴来自0.012/s×90s；当前住宅实际按整栋计费：满住木屋3.24/冬（3人时才折合1.08/人），满住石基1.944/冬（折合0.648/人）。单人入住一栋时实际3.24/冬，而人口公式只计1.08/人；空屋不耗柴，也不会被人口公式排除。`,
  source: 'src/50-world-step.js:27-57,83-90；src/70-pages.js:26-39；src/68-lesson-ui.js:60；src/52-lesson-diagnostics.js:51',
});

// ── 造价与 UI 派生 ───────────────────────────────────────────────────────────
const requestedTypes = ['house', 'stoneHouse', 'mill', 'hall', 'granary', 'plot', 'woodcutter', 'lumber'];
for (const type of requestedTypes) {
  const def = s.buildingDefs[type];
  check(`建筑定义存在：${type}`, !!def, type);
  if (def) {
    check(`${type} 造价文本由 cost 派生`, s.buildCostText(type) === costTextFromDef(def),
      `${s.buildCostText(type)} vs ${costTextFromDef(def)}`);
  }
}

function costTextFromDef(def) {
  const c = def.cost || {};
  const parts = [];
  if (c.wood) parts.push(`${c.wood} 木材`);
  if (c.stone) parts.push(`${c.stone} 石料`);
  if (c.food) parts.push(`${c.food} 口粮`);
  return parts.length ? parts.join(' + ') : '免费';
}

const newBuildRows = s.p2.pages.newBuild;
let newBuildCostChecked = 0;
for (const row of newBuildRows) {
  const [type, label, costText] = row;
  const def = s.buildingDefs[type];
  if (!def) {
    warnings.push({
      title: `p2.pages.newBuild 含无 buildingDefs 的类型：${type}`,
      detail: `行内容：${JSON.stringify(row)}`,
      source: '运行时 p2.pages.newBuild',
    });
    continue;
  }
  newBuildCostChecked += 1;
  check(`newBuild[${type}] 名称与定义一致`, label === def.label, `${label} vs ${def.label}`);
  check(`newBuild[${type}] 造价与 buildCostText 一致`, costText === s.buildCostText(type),
    `${costText} vs ${s.buildCostText(type)}`);
}

const buildbarMatch = html.match(/id="buildbar"[^>]*>([\s\S]*?)<\/div>/);
const staticButtons = [];
if (buildbarMatch) {
  for (const match of buildbarMatch[1].matchAll(/<button\b[^>]*data-build="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)) {
    staticButtons.push({ type: match[1], text: normalizeText(match[2]) });
  }
}
for (const type of requestedTypes) {
  const def = s.buildingDefs[type];
  // hall 是初始中心，不在底部建造栏；stoneHouse 由 p2.addBuildButton 动态插入。
  if (!def || type === 'hall' || type === 'stoneHouse') continue;
  const btn = staticButtons.find(item => item.type === type);
  const expected = normalizeText(`${def.label}·${s.buildCostShort(type)}`);
  check(`模板建造栏按钮一致：${type}`, !!btn && btn.text === expected,
    `actual=${btn?.text ?? '<missing>'}, expected=${expected}`);
}

const dynamicButtons = [];
for (const item of insertedHtml) {
  const match = item.html.match(/<button\b[^>]*data-build="([^"]+)"[^>]*>([\s\S]*?)<\/button>/);
  if (!match) continue;
  const type = match[1];
  if (dynamicButtons.some(b => b.type === type)) continue;
  dynamicButtons.push({ type, text: normalizeText(match[2]), raw: item.html });
}
for (const btn of dynamicButtons) {
  const def = s.buildingDefs[btn.type];
  if (!def) continue;
  const expectedLabel = normalizeText(def.label);
  const expectedCost = normalizeText(s.buildCostShort(btn.type));
  check(`动态建造按钮含定义名称/造价：${btn.type}`,
    btn.text.includes(expectedLabel) && btn.text.includes(expectedCost),
    `${btn.text}；期望包含 ${expectedLabel}/${expectedCost}`);
}

warnings.push({
  title: '部分按钮/CTA 文案仍硬编码造价，未统一走 buildCostText/buildCostShort',
  detail: 'p2.pages.newBuild 与 stoneHouse 动态按钮已由定义派生；但底部模板按钮、除 stoneHouse 外的动态 addBuildButton、经济页、目标阻断和移动工具 CTA 仍有“20 木 8 石”“25 木”等字面量。当前快照核对一致，后续改价时需要同步这些展示点。',
  source: 'src/template.html:83；src/12-p2-tools.js:140-141；src/12b-stone.js:42；src/14-p2-hunter.js:41；src/18-tailor.js:69；src/21-storage-market.js:98-99；src/23-trade.js:325；src/49-economy.js:288；src/70-pages.js:39-51；src/69-mobile-tools.js:178',
});
warnings.push({
  title: '原粮预警阈值 12 与积压加工线 24 是两个语义不同的数字',
  detail: '目标阻断在 grain>=12 且无水磨时提示；GRAIN_PROCESS.backlogRaw=24 是无口粮缺口时允许按积压加工的储备线。二者当前不相等，但代码注释没有明确说明为何不同。',
  source: 'src/70-pages.js:41-43；src/49-economy.js:14,35',
});
warnings.push({
  title: '手磨常规稳态人数是毛加工吞吐，不含搬运与等待',
  detail: 'steadyCrew=ceil(rate/(handBatch/handCycle)) 只按磨工周期推导；成品搬运、往返路程、F≈0 极端搬运退化都会降低净吞吐。需要真实开局/世界运行对照，不能把它当作已保证的入库速率。',
  source: 'src/49-economy.js handmillDemand；docs/r10-converge-handmill-report.md 第 9 节',
});
warnings.push({
  title: '季节长度仍有多处字面量 90',
  detail: '16-fields.js 已抽出 FARM_SEASON_SECONDS=90，但 50-world-step.js 的季节推进/课程截断和 70 页面冬柴估算仍直接使用 90。',
  source: 'src/16-fields.js:147-150；src/50-world-step.js:61-77；src/70-pages.js:26',
});

// ── Markdown 报告 ───────────────────────────────────────────────────────────
function table(headers, rows) {
  const escape = value => String(value ?? '')
    .replace(/\|/g, '/')
    .replace(/\n/g, '<br>');
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map(row => `| ${row.map(escape).join(' | ')} |`),
  ].join('\n');
}

const costRows = Object.entries(s.buildingDefs).map(([type, def]) => [
  type,
  def.label,
  s.buildCostText(type),
  s.buildCostShort(type),
  def.jobs ?? 0,
  def.heatBase != null ? `${def.heatBase}（保温 ${def.insulation ?? 1}）` : '—',
]);

const newBuildRowsForDoc = newBuildRows.map(row => {
  const [type, label, cost, desc] = row;
  const def = s.buildingDefs[type];
  const costOk = def ? cost === s.buildCostText(type) : '无定义';
  return [type, label, cost, costOk, String(desc ?? '').slice(0, 100)];
});

const staticUiRows = requestedTypes
  .filter(type => type !== 'hall' && type !== 'stoneHouse')
  .map(type => {
    const btn = staticButtons.find(item => item.type === type);
    return [type, '模板静态按钮', btn?.text ?? '缺失', 'src/template.html:83'];
  });
const dynamicUiRows = dynamicButtons.map(btn => [
  btn.type,
  'p2.addBuildButton 运行时插入',
  btn.text,
  btn.type === 'stoneHouse'
    ? 'src/11-p2-hooks.js:109（名称/造价由定义派生）'
    : '各 P2 切片的 p2.addBuildButton 调用（文案当前硬编码）',
]);

const facts = [
  ['作物产量', 'cropDefinitions.barley.yield', `${crop.yield} ${crop.goods} / 畦·次（再乘当前 yieldMult）`],
  ['成熟积温', 'cropDefinitions.barley.maturity', `${crop.maturity} heat`],
  ['四季生长系数', 'cropDefinitions.barley.growth', `春 ${crop.growth[0]} / 夏 ${crop.growth[1]} / 秋 ${crop.growth[2]} / 冬 ${crop.growth[3]}`],
  ['入秋成熟偏移', 'farmMaturityOffsetSec()', `${num(maturityOffset)}s（夏末已积 ${seasonLength}×1=${seasonLength}，剩余 ${crop.maturity - seasonLength} / 0.40）`],
  ['秋收抢收窗口', 'farmHarvestWindowSec() / p2.farmCalendar.harvestWindow', `${num(harvestWindow)}s`],
  ['基础农事节拍', 'p2.workInterval(null)；FARM_ACTION_SEC', `${num(baseInterval)}s（默认幸福85、无宿舍修正）`],
  ['工具速度', 'p2.tools.mult()；η=0.65+0.35×min(1,tools/posts)', `无工具 ${num(etaNoTool)} → ${num(actionNoTool)}s；满工具 ${num(etaFullTool)} → ${num(actionFull)}s`],
  ['手磨', 'GRAIN_PROCESS + p2.jobs.hall', `每批 ${g.handBatch}，周期 ${g.handCycle}s；覆盖不足两季时紧急并行，否则积压只保留消耗稳态人数`],
  ['水磨', 'GRAIN_PROCESS + p2.jobs.mill', `每批 ${g.waterBatch}，周期 ${g.waterCycle}s；机内+在途缓冲 ${g.waterInputBuffer}，成品未认领上限 ${g.waterOutputWait}`],
  ['食物年需求', '50-world-step.js 日常耗粮；GRAIN_PROCESS.annualFoodPerPop', `非冬 ${num(nonWinter.foodPerSec)}/人秒，冬 ${num(winter.foodPerSec)}/人秒；3×90×0.018+90×0.035=${num(annualFood)}，与 ${g.annualFoodPerPop} 一致`],
  ['人均冬柴旧口径', 'HOMELESS_HEAT_PER_PERSON_SEC；70 页冬柴预估', `${num(s.p2.housingHeat.perOccupant)}/人秒 ×90=${num(winterWoodPerPerson)}/人冬`],
  ['木屋供暖', 'buildingDefs.house.heatBase/insulation；p2.housingHeat', `${num(houseRate)}/s，${num(houseWinter)}/冬；有人入住才计费`],
  ['石基住宅供暖', 'buildingDefs.stoneHouse；houseVariant=stone；p2.housingHeat.spec', `${num(stoneRate)}/s，${num(stoneWinter)}/冬；省 ${num(stoneSaving)}%，每栋每冬省 ${num(stoneAbsoluteSaving)}`],
  ['床位', 'HOUSE_BEDS；buildingDefs.house.desc；popCap()', `民居/石基变体均 ${s.HOUSE_BEDS} 床；议事厅 ${s.HALL_BEDS} 床；当前运行时 popCap=${s.popCap}`],
  ['季节长度', 'FARM_SEASON_SECONDS；50-world-step.js 的 90s 推进', `${seasonLength}s/季，全年 ${seasonLength * 4}s`],
];

const md = `<!-- R10 economic snapshot generated by experiments/r10-economic-snapshot.mjs; do not edit by hand. -->
# R10 经济知识快照

> 生成方式：先执行 \`node build.mjs\`，再由 \`experiments/r10-economic-snapshot.mjs\` 在 vm 中加载真实构建产物。数值来自运行时定义、函数计算和一次受控 \`stepWorld\` 测量；脚本不维护另一份经济常量。

## 1. 断言结果

- 通过：**${pass}**
- 失败：**${fail}**
- 风险/重复维护提示：**${warnings.length}**

${fail === 0 ? '所有关键等式与当前 UI 派生检查通过。' : `存在 ${fail} 项不一致，见脚本 stdout 与文末清单；本次未修改生产源码。`}

## 2. 经济事实 → 唯一来源 → 当前值

${table(['经济事实', '唯一来源/运行时入口', '当前值或推导'], facts)}

### 2.1 作物日历

\`\`\`text
春 growth=0：不积温，整季播种等价
夏 growth=1：90s 积 90 heat
秋 growth=0.40：剩余 108-90=18 heat，需 18/0.40=45s
秋末抢收窗口=90-45=45s
冬 growth=0；未收作物由季节切换/霜害逻辑处理
\`\`\`

当前 \`p2.farmCalendar.summary\`：\`${s.farmCalendarSummary()}\`。

### 2.2 手磨/水磨需求规则

\`\`\`text
annualNeed   = pop × ${g.annualFoodPerPop}
foodGap      = max(0, annualNeed - food)
rawBatches   = floor(raw / ${g.handBatch})
gapBatches   = ceil(foodGap / ${g.handBatch})
backlogBatches = max(0, floor((raw - ${g.backlogRaw}) / ${g.handBatch}))
rate          = pop × (冬季 ${g.rationRateWinter} : 其他 ${g.rationRateOther})
coverageSec   = food / rate
coverWindow   = 2 × 90s（两个季节；取现有季长，不另设魔法阈值）
urgent        = coverageSec < coverWindow
steadyCrew    = ceil(rate / (${g.handBatch}/${g.handCycle}))
coverageBatches = ceil(max(0, rate × coverWindow - food) / ${g.handBatch})
urgent 时：demandBatches = max(gapBatches, coverageBatches, backlogBatches)
常规时：demandBatches = min(backlogBatches, steadyCrew)
desired      = min(activeCrew + idleReady, rawBatches, demandBatches)
\`\`\`

示例：

- 5 人、食物 10、原粮 240、5 名空闲劳力：覆盖 \`${num(demandGap.coverageSec)}s\` 不足两季，\`urgent=${demandGap.urgent}\`、\`gapBatches=${demandGap.gapBatches}\`、目标人数 \`${demandGap.desired}\`。
- 5 人、食物 100、原粮 240：覆盖 \`${num(demandBacklog.coverageSec)}s\` 充足，积压批 \`${demandBacklog.backlogBatches}\`，但只保留稳态 \`${demandBacklog.steadyCrew}\` 人（目标人数 \`${demandBacklog.desired}\`）。

\`p2.jobs.mill\`：\`${JSON.stringify(millJob)}\`

\`p2.jobs.hall\`：\`${JSON.stringify(hallJob)}\`

## 3. 建筑造价与床位

${table(['type', '名称', '造价文本', '短造价', '默认岗位', '热负荷'], costRows)}

说明：

- \`hall\` 是初始议事厅，造价为空（\`免费\`），因此不进入 \`p2.pages.newBuild\` 的建造行；它仍有 \`${hallDef.heatBase}\` 热负荷和 \`${s.HALL_BEDS}\` 床位。
- 石基住宅在建造菜单中是 \`stoneHouse\`，实际放置后保存为 \`type:'house'\` + \`variant:'stone'\`（旧档兼容 \`b.stone===true\`）。因此床位、入住、拆除等按 \`house\` 分支处理，热负荷由 \`residentialHeatSpec()\` 读取变体。
- \`p2.pages.newBuild\` 的名称和造价由 \`buildingDefs\` + \`buildCostText()\` 派生；说明文案仍有独立摘要/后续切片覆盖，因此“造价一致”不等于“描述逐字等于 buildingDefs.desc”。

### 3.1 \`p2.pages.newBuild\` 运行时行

${table(['type', '名称', '造价', '造价检查', '说明摘要'], newBuildRowsForDoc)}

### 3.2 建造按钮运行时文本

底部静态模板来自 \`src/template.html:83\`；P2 新增按钮由 \`p2.addBuildButton()\` 插入。以下为本次 vm 实际捕获的按钮文本。

${table(['type', '来源', '按钮文本', '位置'], [...staticUiRows, ...dynamicUiRows])}

## 4. 食物、木柴与工具速度口径

- 非冬：\`${num(nonWinter.foodPerSec)}\`/人秒；冬季：\`${num(winter.foodPerSec)}\`/人秒。
- 每季 \`${seasonLength}\` 秒，全年食物：\`3×${seasonLength}×0.018 + ${seasonLength}×0.035 = ${num(annualFood)}\`。
- 无家可归兜底：\`${s.p2.housingHeat.perOccupant}\`/人秒，冬季 \`${num(winterWoodPerPerson)}\`/人。
- 实际住宅供暖：已完工且 \`occupants>0\` 才按整栋计费；木屋 \`${num(houseRate)}/s=${num(houseWinter)}/冬\`，石基 \`${num(stoneRate)}/s=${num(stoneWinter)}/冬\`。
- 工具覆盖：\`η=0.65+0.35×min(1, tools/posts)\`。当前开局岗位数 \`${toolPosts}\`，零工具 \`η=${num(etaNoTool)}\`，满工具 \`η=${num(etaFullTool)}\`。

## 5. 仍存在的重复、口径差异与风险

${table(['问题', '说明', '位置'], warnings.map(w => [w.title, w.detail, w.source]))}

## 6. 复现命令

\`\`\`bash
node build.mjs
node experiments/r10-economic-snapshot.mjs
\`\`\`

脚本只读取构建产物和源码中的真实运行时符号；失败时以非零码退出。它不会修改 \`src/\`、既有测试或生产存档。
`;

if (fs.existsSync(outPath)) {
  const old = fs.readFileSync(outPath, 'utf8');
  if (!old.includes('R10 economic snapshot generated by experiments/r10-economic-snapshot.mjs')) {
    console.error(`目标文件已存在且不是本脚本生成，拒绝覆盖：${outPath}`);
    process.exit(3);
  }
}
fs.writeFileSync(outPath, md);

console.log('\n# R10 经济知识快照摘要');
for (const [label, , value] of facts) console.log(`- ${label}: ${value}`);
console.log(`\n报告已写入：${path.relative(root, outPath)}`);
console.log(`断言：${pass} 通过，${fail} 失败；风险提示：${warnings.length}`);

if (fail > 0) {
  console.error('\n失败项：');
  for (const item of failures) console.error(`- ${item.name}: ${item.detail}`);
  process.exit(1);
}
