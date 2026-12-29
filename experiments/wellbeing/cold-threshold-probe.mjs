#!/usr/bin/env node
// R3-D 独立实验：缺柴 / 无工具 / 破门 对健康、幸福、工作间隔与人口的真实轨迹。
//
// 目的（对应 _analysis/mech-r3-wellbeing.md Q1/Q2）：
//   用与 tests/core.mjs 相同的 vm 桩加载【构建产物】frosthold-threejs.html，
//   每个 seed 全新 boot，在内存里构造冬季缺柴场景并逐 tick 采样。
//   不修改任何生产默认数值、不写存档、不改 rnd() 序列；所有改动只发生在本次进程的 vm 内。
//
// 用法：
//   node build.mjs
//   node experiments/wellbeing/cold-threshold-probe.mjs                 # 12 seeds × 5 场景
//   node experiments/wellbeing/cold-threshold-probe.mjs --seeds=20 --seconds=90
//   node experiments/wellbeing/cold-threshold-probe.mjs path/to.html
//
// 说明：当前生产代码里缺柴只经「幸福目标温暖项 +10/-25」生效；健康公式无温度项，
//       幸福 <30 才把生产周期 6s 拉长到 9s，且目标值恰好 30 时严格小于判定不成立。
//       本脚本只复算【现状】，不实现 P0-1b 硬后果（那需要默认关闭的 feature flag 与多 seed 标定）。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const args = process.argv.slice(2);
const seedsArg = args.find(a => a.startsWith('--seeds='));
const secondsArg = args.find(a => a.startsWith('--seconds='));
const htmlArg = args.find(a => !a.startsWith('--'));
const SEEDS = Math.max(1, Number(seedsArg?.split('=')[1] ?? 12));
const SECONDS = Math.max(1, Number(secondsArg?.split('=')[1] ?? 60));
const htmlPath = htmlArg ? path.resolve(htmlArg) : path.join(root, 'frosthold-threejs.html');

if (!fs.existsSync(htmlPath)) {
  console.error(`找不到构建产物 ${htmlPath}；请先运行 node build.mjs（产物不入库）。`);
  process.exit(2);
}
const html = fs.readFileSync(htmlPath, 'utf8');
const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!scriptMatch) { console.error('module script not found in html'); process.exit(2); }
const gameSrc = scriptMatch[1].replace(/^\s*import .*$/gm, '');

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

// 与 tests/core.mjs 相同的最小调试出口（只暴露本脚本用到的状态/入口）。
const HOOK = `
globalThis.__sim = {
  get resources(){return resources}, set resources(v){resources=v},
  get buildings(){return buildings}, get villagers(){return villagers},
  get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  set seasonTime(v){seasonTime=v}, get year(){return year},
  get p2(){return p2}, stepWorld,
  fast(sec, dt){ dt=dt||0.05; const n=Math.round(sec/dt); for(let i=0;i<n;i++) stepWorld(dt); return gameTime; },
};`;

function boot(seed) {
  const math = Object.create(Math);
  let s = seed >>> 0;
  math.random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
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
    console, Math: math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { reload() {} }, navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document, THREE: makeStub(), OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
  if (!sandbox.__sim) throw new Error('module did not expose __sim');
  return sandbox.__sim;
}

const FOOD_FULL = { grain: 100, vegetable: 100, protein: 100, fruit: 100 };

// 每个场景：全新 boot，关掉会改变柴/粮的生产建筑，固定营养与初始标量，然后逐 tick 采样。
const SCENARIOS = [
  { id: 'warm_tools',        season: 3, firewood: 30, tools: 20, breach: false, food: 400, types: FOOD_FULL, seconds: SECONDS },
  { id: 'cold_tools',        season: 3, firewood: 0,  tools: 20, breach: false, food: 400, types: FOOD_FULL, seconds: SECONDS },
  { id: 'cold_no_tools',     season: 3, firewood: 0,  tools: 0,  breach: false, food: 400, types: FOOD_FULL, seconds: SECONDS },
  { id: 'cold_no_tools_raid',season: 3, firewood: 0,  tools: 0,  breach: true,  food: 400, types: FOOD_FULL, seconds: SECONDS },
  // 对照：断粮（夏季）。健康目标在营养 EMA 衰减后落到 0，≤25 持续 40s 应减员，验证实验链路本身有效。
  { id: 'famine_control',    season: 1, firewood: 30, tools: 20, breach: false, food: 0,   types: { grain: 0, vegetable: 0, protein: 0, fruit: 0 }, seconds: Math.max(SECONDS, 100) },
];

function runOne(seed, cfg) {
  const sim = boot(seed);
  for (const b of sim.buildings) {
    if (['plot', 'lumber', 'woodcutter', 'gather'].includes(b.type)) b.active = false;
  }
  sim.seasonIndex = cfg.season;
  sim.seasonTime = 0;
  sim.resources.firewood = cfg.firewood;
  sim.resources.tools = cfg.tools;
  sim.resources.food = cfg.food;
  sim.resources.foodTypes = { ...cfg.types };
  sim.resources.nutritionRate = sim.p2.wellbeing.nutritionCoverage();
  sim.resources.health = 100;
  sim.resources.happiness = 85;
  sim.resources.lastBreachAt = cfg.breach ? sim.gameTime : -1e9;

  const h0 = sim.resources.health, hp0 = sim.resources.happiness, pop0 = sim.villagers.length;
  const target0 = sim.p2.wellbeing.targets();

  let hpMin = hp0, tCross30 = null, tCross25 = null;
  const dt = 0.05, steps = Math.round(cfg.seconds / dt);
  for (let i = 0; i < steps; i++) {
    sim.stepWorld(dt);
    const hp = sim.resources.happiness;
    if (hp < hpMin) hpMin = hp;
    if (tCross30 === null && hp < 30) tCross30 = +(sim.gameTime).toFixed(1);
    if (tCross25 === null && sim.resources.health <= 25) tCross25 = +(sim.gameTime).toFixed(1);
  }
  const targetEnd = sim.p2.wellbeing.targets();
  const events = (sim.resources.eventLog || []).map(e => e.type);
  return {
    seed, id: cfg.id,
    h0: +h0.toFixed(1), hEnd: +sim.resources.health.toFixed(1),
    hp0: +hp0.toFixed(1), hpEnd: +sim.resources.happiness.toFixed(1), hpMin: +hpMin.toFixed(1),
    tCross30, tCross25,
    interval: sim.p2.workInterval(),
    pop0, pop1: sim.villagers.length,
    targetH0: Math.round(target0.health), targetHp0: Math.round(target0.happiness),
    targetHEnd: Math.round(targetEnd.health), targetHpEnd: Math.round(targetEnd.happiness),
    coldEvent: events.includes('firewood_empty_winter'),
    leftEvent: events.includes('villager_left'),
    events: events.slice(-4).join(','),
  };
}

const rows = [];
for (let seed = 1; seed <= SEEDS; seed++) {
  for (const cfg of SCENARIOS) rows.push(runOne(seed, cfg));
}

// ---- 汇总（按场景） ----
const byId = new Map();
for (const r of rows) {
  if (!byId.has(r.id)) byId.set(r.id, []);
  byId.get(r.id).push(r);
}
const num = (arr, k) => arr.map(r => r[k]);
const range = (arr, k) => {
  const v = num(arr, k);
  return `${Math.min(...v).toFixed(1)}..${Math.max(...v).toFixed(1)}`;
};

console.log(`# R3-D 缺柴/幸福/健康 多 seed 探针（${SEEDS} seeds × ${SCENARIOS.length} 场景，构建 ${path.basename(htmlPath)}）`);
console.log('');
console.log('## 1) 初始目标值（配置瞬间，营养满/断粮按场景）');
console.log('| 场景 | 季节 | 柴 | 工具 | 破门 | 健康目标 | 幸福目标 |');
console.log('|---|---|---:|---:|---:|---:|---:|');
for (const cfg of SCENARIOS) {
  const r = rows.find(x => x.id === cfg.id && x.seed === 1);
  console.log(`| ${cfg.id} | ${cfg.season === 3 ? '冬' : '夏'} | ${cfg.firewood} | ${cfg.tools} | ${cfg.breach ? '是' : '否'} | ${r.targetH0} | ${r.targetHp0} |`);
}
console.log('');
console.log(`## 2) ${SECONDS}s（断粮对照 ${Math.max(SECONDS, 100)}s）后跨 seed 汇总`);
console.log('| 场景 | 健康末值区间 | 幸福末值区间 | 幸福最低 | 首次<30s | 工作间隔 | 人口变化 | 断柴账本 | 减员账本 |');
console.log('|---|---:|---:|---:|---:|---:|---:|:--:|:--:|');
for (const [id, arr] of byId) {
  const cross = arr.map(r => r.tCross30).filter(x => x !== null);
  const popDelta = arr.map(r => r.pop1 - r.pop0);
  console.log(
    `| ${id} | ${range(arr, 'hEnd')} | ${range(arr, 'hpEnd')} | ${range(arr, 'hpMin')} | `
    + `${cross.length ? `${Math.min(...cross)}..${Math.max(...cross)}（${cross.length}/${arr.length}）` : '未触发'} | `
    + `${arr[0].interval}s | ${Math.min(...popDelta)}..${Math.max(...popDelta)} | `
    + `${arr.some(r => r.coldEvent) ? '有' : '无'} | ${arr.some(r => r.leftEvent) ? '有' : '无'} |`
  );
}
console.log('');
console.log('## 3) 逐 seed 明细（可复算）');
console.log('| seed | 场景 | 健康初→末 | 幸福初→末(最低) | <30s | ≤25s | 间隔 | 人口 | 末段事件 |');
console.log('|---:|---|---:|---:|---:|---:|---:|---:|---|');
for (const r of rows) {
  console.log(`| ${r.seed} | ${r.id} | ${r.h0}→${r.hEnd} | ${r.hp0}→${r.hpEnd}(${r.hpMin}) | ${r.tCross30 ?? '—'} | ${r.tCross25 ?? '—'} | ${r.interval} | ${r.pop0}→${r.pop1} | ${r.events || '—'} |`);
}

// ---- 现状断言（失败仅提示，不影响退出码以外的用途；脚本是探针不是测试套件） ----
const assert = (name, ok, detail) => console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
const warmTools = byId.get('warm_tools');
const coldTools = byId.get('cold_tools');
const coldNoTools = byId.get('cold_no_tools');
const coldRaid = byId.get('cold_no_tools_raid');
const famine = byId.get('famine_control');
const failures = [];
const check = (name, ok, detail) => { assert(name, ok, detail); if (!ok) failures.push(name); };
console.log('');
console.log('## 4) Q1 数值断言（现状代码）');
check('有柴+工具（冬季）：幸福目标 85 且保持', warmTools.every(r => Math.abs(r.hpEnd - 85) < 0.2 && r.targetHp0 === 85),
  `末值 ${range(warmTools, 'hpEnd')}，初始目标 ${warmTools[0].targetHp0}`);
check('无柴+工具：目标 50，从 85 漂移到 50', coldTools.every(r => r.targetHp0 === 50 && Math.abs(r.hpEnd - 50) < 0.2),
  `末值 ${range(coldTools, 'hpEnd')}`);
check('无柴+工具：目标 50，不触发 <30 摸鱼', coldTools.every(r => r.tCross30 === null && r.hpEnd > 49.5),
  `cross30=${coldTools[0].tCross30} hpEnd=${coldTools[0].hpEnd}`);
check('无柴+无工具：目标恰好 30，严格 <30 不成立，不摸鱼', coldNoTools.every(r => r.tCross30 === null && r.hpEnd >= 29.95),
  `hpEnd=${range(coldNoTools, 'hpEnd')}（move 不越过目标，且判定为严格小于）`);
check('无柴+无工具+破门：目标 10，约 13.8s 后跌破 30 并进入 9s 间隔', coldRaid.every(r => r.tCross30 !== null && r.interval === 9 && r.hpEnd <= 10.2),
  `cross30=${coldRaid[0].tCross30} interval=${coldRaid[0].interval} hpEnd=${range(coldRaid, 'hpEnd')}`);
check('断粮对照：健康跌到 ≤25 并触发减员账本/人口 -1', famine.some(r => r.leftEvent && r.pop1 < r.pop0),
  `pop ${famine[0].pop0}→${famine[0].pop1}, health=${famine[0].hEnd}, events=${famine[0].events}`);
check('缺柴本身不产生健康下降或减员（营养满时健康保持 100）',
  [...coldTools, ...coldNoTools, ...coldRaid].every(r => r.hEnd >= 99.9 && r.pop1 === r.pop0),
  `health=${range(coldNoTools, 'hEnd')}, popΔ=${[...coldTools, ...coldNoTools, ...coldRaid].map(r => r.pop1 - r.pop0).join(',')}`);

if (failures.length) {
  console.log(`\n探针断言失败 ${failures.length} 项：${failures.join('；')}`);
  process.exit(1);
}
console.log('\n全部 Q1 数值断言通过（仅描述现状，不代表平衡认可）。');
