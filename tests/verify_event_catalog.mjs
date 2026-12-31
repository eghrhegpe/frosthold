// Round 4 独立验证：事件账本类型目录 + p2.onStep 注册顺序/异常隔离。
// 运行：node build.mjs && node tests/verify_event_catalog.mjs
//
// 本脚本不修改 tests/core.mjs，也不依赖浏览器：
// 1) 静态扫描 src 中所有账本写入入口（p2LedgerPush / *LedgerPush）的第一个 type 参数；
// 2) vm 执行真实构建产物，检查 p2.ledgerTypes 的 label/detail、成本/原因映射、未知类型兜底；
// 3) 检查 15→17→17b→19 的 step observer 相对顺序、单次 dispatcher 不重复执行、异常隔离。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { listSourceModules } from '../tools/src-modules.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const srcDir = path.join(root, 'src');
const htmlPath = path.join(root, 'frosthold-threejs.html');

if (!fs.existsSync(htmlPath)) {
  console.error('请先运行 node build.mjs（构建产物不入库）。');
  process.exit(2);
}

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.error(`FAIL ${name}`, extra === undefined ? '' : (typeof extra === 'string' ? extra : JSON.stringify(extra)));
  }
}

// ── 静态扫描 ─────────────────────────────────────────────────────────────────────────────
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');
}

function extractCalls(code, fnName) {
  const re = new RegExp(`\\b${fnName}\\s*\\(`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(code))) {
    const prefix = code.slice(Math.max(0, m.index - 12), m.index);
    if (/\bfunction\s*$/.test(prefix)) continue; // 跳过函数定义本身
    let i = m.index + m[0].length;
    let depth = 1;
    let quote = null;
    let escaped = false;
    for (; i < code.length; i++) {
      const ch = code[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
    }
    const arg = code.slice(m.index + m[0].length, i - 1);
    out.push({ arg, start: m.index });
  }
  return out;
}

function extractStringLiterals(text) {
  const re = /(['"`])(?:\\.|(?!\1)[\s\S])*\1/g;
  const values = [];
  let m;
  while ((m = re.exec(text))) values.push(m[0].slice(1, -1));
  return values;
}

// 与 build.mjs / core T0.1 共用模块顺序（含 src/buildings/ 子树）。
const sourceFiles = listSourceModules(srcDir);
const staticTypes = new Set();
const dynamicWrites = [];
for (const file of sourceFiles) {
  const raw = fs.readFileSync(path.join(srcDir, file), 'utf8');
  const code = stripComments(raw);
  for (const fnName of ['p2LedgerPush', 'almanacPushLedger']) {
    for (const call of extractCalls(code, fnName)) {
      const firstArg = call.arg.split(',')[0].trim();
      const literals = extractStringLiterals(firstArg);
      if (!literals.length) {
        // almanacPushLedger(type, cause, extra) 是薄转发层；具体字面量由各调用点扫描。
        if (firstArg === 'type') continue;
        dynamicWrites.push(`${file}: ${firstArg.slice(0, 80)}`);
        continue;
      }
      for (const type of literals) staticTypes.add(type);
    }
  }
  // 直接写 resources.eventLog.push/unshift 也必须走类型目录；当前实现应统一经 p2LedgerPush。
  if (/\beventLog\s*\.\s*(?:push|unshift)\s*\(/.test(code)) {
    fail++;
    console.error(`FAIL ${file} 存在直接 eventLog 写入，需确认类型目录覆盖`);
  }
}

const EXPECTED_TYPES = [
  'winter_start', 'food_short', 'food_empty', 'food_low',
  'firewood_empty_winter', 'health_critical', 'villager_grew', 'villager_left', 'raid_breach',
  'frost_warning', 'merchant_offer', 'merchant_trade', 'merchant_decline',
  // Phase 4.3 早霜实验（24-frost.js 经 p2.registerLedgerType 注册）
  'frost_damage', 'frost_cover',
];

check(`静态扫描到 ${EXPECTED_TYPES.length} 个已知账本写入类型`, staticTypes.size === EXPECTED_TYPES.length,
  { found: [...staticTypes], expected: EXPECTED_TYPES });
for (const type of EXPECTED_TYPES) {
  check(`静态写入类型 ${type} 被扫描到`, staticTypes.has(type));
}
check('没有无法静态判定首参的账本写入', dynamicWrites.length === 0, dynamicWrites);

// ── vm 启动真实构建产物 ───────────────────────────────────────────────────────────────────
const html = fs.readFileSync(htmlPath, 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, '');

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

const consoleErrors = [];
const elements = new Map();
const store = new Map();
const sandbox = {
  console: {
    log() {}, info() {}, warn() {},
    error(...args) { consoleErrors.push(args); },
  },
  Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt,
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
    removeItem: k => store.delete(k),
    clear: () => store.clear(),
  },
  document: {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeStub());
      return elements.get(id);
    },
    querySelectorAll() { return []; },
    createElement() { return makeStub(); },
    addEventListener() {},
    body: makeStub(),
  },
  THREE: makeStub(),
  OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
};
sandbox.window = sandbox;
vm.createContext(sandbox);

const HOOK = `
globalThis.__verify = {
  get p2(){ return p2; },
  get resources(){ return resources; },
  p2LedgerText, p2LedgerPush,
};`;
new vm.Script(gameSrc + '\n' + HOOK, { filename: 'frosthold-module.js' }).runInContext(sandbox);
const sim = sandbox.__verify;
if (!sim || !sim.p2) {
  console.error('FAIL 构建产物未暴露 p2，无法执行目录/订阅运行时验证');
  process.exit(1);
}
const { p2, resources, p2LedgerText, p2LedgerPush } = sim;

const SAMPLE = {
  year: 1, season: 0, pop: 5, food: 80, firewood: 30, health: 80, happiness: 80,
  amount: 2, requested: 3, cost: 2, costKey: 'leather', secondsLeft: 8,
};

check('p2.ledgerTypes 是可枚举对象',
  p2.ledgerTypes && typeof p2.ledgerTypes === 'object' && !Array.isArray(p2.ledgerTypes));
check('p2.ledgerTypeLabel / p2.ledgerDetail 已暴露',
  typeof p2.ledgerTypeLabel === 'function' && typeof p2.ledgerDetail === 'function');
check('p2.registerLedgerType 已暴露', typeof p2.registerLedgerType === 'function');

for (const type of EXPECTED_TYPES) {
  const spec = p2.ledgerTypes[type];
  check(`目录包含 ${type}`, !!spec);
  check(`${type} 有非空 label`, typeof spec?.label === 'string' && spec.label.trim().length > 0, spec);
  const detail = p2.ledgerDetail({ ...SAMPLE, type });
  check(`${type} 有非空 detail`, typeof detail === 'string' && detail.trim().length > 0, detail);
  const text = p2LedgerText({ ...SAMPLE, type, cause: 'daily' });
  check(`${type} 账本文本可渲染且无 undefined/NaN`,
    text.includes(spec?.label || type) && !/undefined|NaN/.test(text), text);
  check(`${type} 兼容旧 p2.ledgerLabels 映射`, p2.ledgerLabels?.[type] === spec?.label);
}

for (const [type, spec] of Object.entries(p2.ledgerTypes)) {
  if (!EXPECTED_TYPES.includes(type)) {
    check(`扩展类型 ${type} 有 label`, typeof spec.label === 'string' && spec.label.trim().length > 0, spec);
    const detail = p2.ledgerDetail({ ...SAMPLE, type });
    check(`扩展类型 ${type} 有 detail/fallback`, typeof detail === 'string' && detail.length >= 0, detail);
  }
}

check('成本键映射包含 leather/tools',
  p2.ledgerCostNames?.leather === '皮革' && p2.ledgerCostNames?.tools === '工具', p2.ledgerCostNames);
check('原因映射包含现有 cause',
  p2.ledgerCauses?.daily === '日常消耗' && p2.ledgerCauses?.season_change === '季节切换', p2.ledgerCauses);

// 实际走一次 p2LedgerPush，确认事件字段到文本的完整路径。
const beforeCount = resources.eventLog.length;
for (const type of EXPECTED_TYPES) {
  const ev = p2LedgerPush(type, 'daily', SAMPLE);
  const text = p2LedgerText(ev);
  check(`p2LedgerPush(${type}) 后文本非空`, text.length > 0 && !/undefined|NaN/.test(text), text);
}
check(`${EXPECTED_TYPES.length} 个类型均写入 eventLog`, resources.eventLog.length === beforeCount + EXPECTED_TYPES.length,
  { beforeCount, after: resources.eventLog.length });

// 未知类型：label 回退原始 type，无 detail 时不抛错；显式 ev.detail 可作为可选兜底。
const unknown = { type: '__verify_unknown_type__', year: 3, season: 1 };
check('未知类型 label 回退为原始 type', p2.ledgerTypeLabel(unknown.type) === unknown.type);
check('未知类型默认 detail 为空字符串', p2.ledgerDetail(unknown) === '');
const unknownText = p2LedgerText(unknown);
check('未知类型账本文本可读',
  unknownText.startsWith('__verify_unknown_type__ · 第3年夏') && unknownText.endsWith(' · '), unknownText);
const unknownWithDetail = { ...unknown, detail: '自定义兜底明细' };
check('未知类型支持 ev.detail 兜底', p2.ledgerDetail(unknownWithDetail) === '自定义兜底明细'
  && p2LedgerText(unknownWithDetail).includes('自定义兜底明细'));

// 注册 API：新类型可被目录枚举、渲染，并可补充成本/原因映射。
p2.registerLedgerType('__verify_dynamic__', {
  label: '动态验证事件',
  detail: ev => `数值 ${ev.n ?? 0}`,
  costNames: { grain: '口粮' },
  causeLabels: { verify: '验证原因' },
});
check('registerLedgerType 可注册新类型', p2.ledgerTypes.__verify_dynamic__?.label === '动态验证事件');
check('注册的 detail 可渲染', p2.ledgerDetail({ type: '__verify_dynamic__', n: 7 }) === '数值 7');
check('注册的成本/原因映射可合并',
  p2.ledgerCostNames.grain === '口粮' && p2.ledgerCauses.verify === '验证原因');
let registerThrew = false;
try { p2.registerLedgerType('', { label: 'x' }); } catch { registerThrew = true; }
check('空 type 注册抛 TypeError', registerThrew);

// ── onStep 顺序、单次执行、异常隔离 ──────────────────────────────────────────────────────
const hooks = p2.stepHooks;
check('p2.stepHooks 是数组且至少含 15/17/17b/19', Array.isArray(hooks) && hooks.length >= 4, hooks?.length);

const fnSource = fn => {
  try { return Function.prototype.toString.call(fn); } catch { return ''; }
};
const findHook = predicate => hooks.findIndex(fn => predicate(fn, fnSource(fn)));
const idx15 = findHook((fn, src) => fn.name === 'p2WellbeingStep' || src.includes('p2WellbeingTargets'));
const idx17 = findHook((fn, src) => src.includes('p2LedgerStepSeen'));
const idx17b = findHook((fn, src) => src.includes('ybFbLastYear'));
const idx19 = findHook((fn, src) => fn.name === 'almanacTick' || src.includes('almanacEnsureState'));
check('注册顺序为 15 → 17 → 17b → 19',
  idx15 >= 0 && idx17 > idx15 && idx17b > idx17 && idx19 > idx17b,
  { idx15, idx17, idx17b, idx19 });

const originals = hooks.slice();
const counts = new Array(hooks.length).fill(0);
hooks.forEach((fn, i) => {
  hooks[i] = function wrappedStep(dt) {
    counts[i]++;
    return fn(dt);
  };
});
p2.wellbeingStep(0.01);
check('一次 wellbeingStep 调用中每个 observer 恰好执行一次', counts.every(n => n === 1), counts);
hooks.splice(0, hooks.length, ...originals);

const errorsBeforeIsolation = consoleErrors.length;
let afterThrowingHook = false;
p2.onStep(() => { throw new Error('verify isolated observer failure'); });
p2.onStep(() => { afterThrowingHook = true; });
p2.wellbeingStep(0.01);
check('单个 observer 抛错不中断后续 observer', afterThrowingHook);
check('异常被 dispatcher 记录到 console.error', consoleErrors.length > errorsBeforeIsolation);

// 源码级迁移约束：17/17b/19 不再重新赋值 wellbeingStep；17/17b/19 均显式注册 onStep。
for (const file of ['17-causal-ledger.js', '17b-feedback-yearbook.js', '19-almanac.js']) {
  const code = stripComments(fs.readFileSync(path.join(srcDir, file), 'utf8'));
  check(`${file} 不再链式赋值 p2.wellbeingStep`, !/\bp2\.wellbeingStep\s*=/.test(code));
  check(`${file} 使用 p2.onStep 注册`, /\bp2\.onStep\s*\(/.test(code));
}
const almanacSrc = stripComments(fs.readFileSync(path.join(srcDir, '19-almanac.js'), 'utf8'));
check('19 不再通过 Object.assign 补 P2_LEDGER_LABELS', !/Object\.assign\(\s*P2_LEDGER_LABELS/.test(almanacSrc));

console.log(`\nEvent catalog verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
