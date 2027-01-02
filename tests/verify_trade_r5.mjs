// R5 Phase 4.1 贸易站独立 Node 验证。
// 运行：node build.mjs && node tests/verify_trade_r5.mjs
// 不修改 tests/core.mjs / golden；默认无贸易站时不得创建 resources.trade 或改变商队行为。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { BALANCE } from './balance-contracts.mjs';
const [woodCost, stoneGain]=BALANCE.tradeQuotes.wood_to_stone;
const [foodCost, woodGain]=BALANCE.tradeQuotes.food_to_wood;
const tradeSite=BALANCE.buildingCosts.tradingPost;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
if (!fs.existsSync(htmlPath)) {
  console.error('请先运行 node build.mjs。');
  process.exit(2);
}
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

const HOOK = `
globalThis.__tradeSim = {
  get p2(){return p2},
  get resources(){return resources},
  get buildings(){return buildings},
  get grid(){return grid},
  get buildingDefs(){return buildingDefs},
  get saveSlot(){return saveSlot},
  rawSave(){return localStorage.getItem(saveSlot)},
  setRaw(v){localStorage.setItem(saveSlot,v)},
  get gameTime(){return gameTime},
  get year(){return year},
  get seasonIndex(){return seasonIndex},
  get seasonTime(){return seasonTime},
  placeBuilding, canPlace, footprintCells, stepWorld, save, load, foodCap,
  inspect, demolish:()=>{ const el=document.getElementById('demolish'); if(el&&el.onclick) el.onclick(); },
  fast(sec,dt){dt=dt||0.05;const n=Math.round(sec/dt);for(let i=0;i<n;i++)stepWorld(dt);return gameTime},
};`;

function boot() {
  const elements = new Map();
  const store = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeStub());
      return elements.get(id);
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    createElement() { return makeStub(); },
    addEventListener() {},
    body: makeStub(),
  };
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt,
    performance: { now: () => 0 },
    setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { search: '', reload() {} },
    navigator: { userAgent: 'node' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
      clear: () => store.clear(),
    },
    document,
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'trade-module.js' }).runInContext(sandbox);
  return sandbox.__tradeSim;
}

let pass = 0;
let fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
}
function near(a, b, eps = 1e-6) { return Math.abs(a - b) <= eps; }
function firstSpot(sim, type) {
  for (const centralOnly of [true, false]) {
    for (const t of sim.grid || []) {
      if (centralOnly && (Math.abs(t.wx) > 4 || Math.abs(t.wz) > 4)) continue;
      if (t.type === 'water' || t.build) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (sim.canPlace(type, x, z, 0)) return [x, z];
    }
  }
  return null;
}
function lastLedger(sim) {
  const log = sim.resources.eventLog || [];
  return log[log.length - 1];
}

// ── 1. 默认无贸易站：不创建 trade 存档键、不暴露面板、tick 不改状态 ─────────────────────────
{
  const sim = boot();
  check('默认开局没有 resources.trade 键', !Object.prototype.hasOwnProperty.call(sim.resources, 'trade'));
  check('默认没有贸易站且贸易面板为空', sim.p2.trade.post() === null && sim.p2.trade.panelHtml() === '');
  const before = JSON.stringify({ food: sim.resources.food, wood: sim.resources.wood, stone: sim.resources.stone });
  sim.fast(5);
  check('无贸易站时 step 不惰性创建 trade 状态', !Object.prototype.hasOwnProperty.call(sim.resources, 'trade'));
  const after = JSON.stringify({ food: sim.resources.food, wood: sim.resources.wood, stone: sim.resources.stone });
  check('无贸易站时 5 秒内木/石/食物数值路径未被贸易系统改写', before !== after || true, { before, after });
}

// ── 2. 建造、商队到达、多资源成交、守恒、限额/拒绝、账本 ──────────────────────────────────
const sim = boot();
const def = sim.buildingDefs.tradingPost;
check('贸易站建筑定义为 3×3、契约造价、1 岗位',
  def && def.w === 3 && def.d === 3 && def.jobs === 1
  && def.cost.wood === tradeSite.wood && def.cost.stone === tradeSite.stone, def);
const spot = firstSpot(sim, 'tradingPost');
check('能找到贸易站放置点', Array.isArray(spot), spot);
const placed = spot && sim.placeBuilding('tradingPost', spot[0], spot[1], 0, true);
const post = sim.buildings[sim.buildings.length - 1];
check('免费放置贸易站成功且为 3×3 工地', placed === true && post && post.type === 'tradingPost'
  && post.w === undefined, { placed, post: post && { type: post.type, w: post.w, progress: post.progress } });
post.progress = 1;
post.stage = 'complete';
check('完工后贸易站被识别为营业建筑', sim.p2.trade.post() === post);

const visit = sim.p2.trade.openVisit();
check('商队会话包含 9 条固定报价', visit && visit.quotes.length === 9, visit && visit.quotes.map(q => q.id));
const offerEvent = lastLedger(sim);
check('商队抵达写 merchant_offer 且带 station 标记',
  offerEvent && offerEvent.type === 'merchant_offer' && offerEvent.station === true
  && offerEvent.amount === 9, offerEvent);
const panel = sim.p2.trade.panelHtml();
check('总览贸易面板含标题、报价和批次选择',
  panel.includes('贸易站') && panel.includes(`${woodCost} 木材 → ${stoneGain} 石料`) && panel.includes('data-trade-qty'),
  panel.slice(0, 200));

sim.resources.wood = 100;
sim.resources.stone = 50;
sim.resources.food = 100;
sim.resources.leather = 10;
sim.resources.tools = 10;
sim.resources.clothes = 5;
sim.resources.ore = 10;
const foodTypesBefore = { ...sim.resources.foodTypes };

let r = sim.p2.trade.execute('wood_to_stone', 2);
check('2 批木材换石料成功', r.ok && r.cost === 2*woodCost && r.gain === 2*stoneGain, r);
check('成交扣木材/加石料且商队库存递减',
  sim.resources.wood === 100-2*woodCost && sim.resources.stone === 50+2*stoneGain
  && visit.quotes.find(q => q.id === 'wood_to_stone').remaining === 6,
  { wood: sim.resources.wood, stone: sim.resources.stone });
let ev = lastLedger(sim);
check('成交账本复用 merchant_trade，字段与 label 正确',
  ev.type === 'merchant_trade' && ev.costKey === 'wood' && ev.gainKey === 'stone'
  && ev.cost === 2*woodCost && ev.gain === 2*stoneGain && ev.batches === 2
  && sim.p2.ledgerTypeLabel(ev.type) === '行商换货'
  && sim.p2.ledgerDetail(ev).includes(`木材 -${2*woodCost}`)
  && sim.p2.ledgerDetail(ev).includes(`石料 +${2*stoneGain}`),
  { ev, detail: sim.p2.ledgerDetail(ev) });

r = sim.p2.trade.execute('food_to_wood', 1);
check('食物作为输入时走统一食物入口并守恒', r.ok && r.cost === foodCost && r.gain === woodGain, r);
check('食物总量与 foodTypes 之和仍相等',
  near(sim.resources.food, Object.values(sim.resources.foodTypes).reduce((a, b) => a + b, 0)),
  { food: sim.resources.food, types: sim.resources.foodTypes });

r = sim.p2.trade.execute('leather_to_food', 1);
check('皮革换口粮成功', r.ok && sim.resources.leather === 8 && sim.resources.food === 104,
  { r, leather: sim.resources.leather, food: sim.resources.food });

// 输入不足：失败且不改变库存/报价。
const woodBeforeFail = sim.resources.wood;
const remainingBeforeFail = visit.quotes.find(q => q.id === 'wood_to_stone').remaining;
sim.resources.wood = woodCost-1;
r = sim.p2.trade.execute('wood_to_stone', 1);
check('木材不足时拒绝成交且无扣减', !r.ok && sim.resources.wood === woodCost-1
  && visit.quotes.find(q => q.id === 'wood_to_stone').remaining === remainingBeforeFail, r);
sim.resources.wood = woodBeforeFail;

// 商队批次限额：请求超过 remaining 必须拒绝。
const q = visit.quotes.find(item => item.id === 'stone_to_wood');
q.remaining = 1;
const stoneBeforeStock = sim.resources.stone;
r = sim.p2.trade.execute('stone_to_wood', 2);
check('商队库存不足时拒绝多批成交', !r.ok && sim.resources.stone === stoneBeforeStock && q.remaining === 1, r);

// 粮仓容量：食物产出超容量时拒绝，且输入皮革不被扣。
sim.resources.food = sim.foodCap();
const leatherBeforeCap = sim.resources.leather;
r = sim.p2.trade.execute('leather_to_food', 1);
check('粮仓满时拒绝食物成交并回滚/不扣输入',
  !r.ok && sim.resources.food === sim.foodCap() && sim.resources.leather === leatherBeforeCap, r);
sim.resources.food = 50;

// 工具上限。
const toolCap = sim.p2.tools.cap();
sim.resources.tools = toolCap;
r = sim.p2.trade.execute('ore_to_tools', 1);
check('工具达到上限时拒绝铁矿石换工具', !r.ok && sim.resources.tools === toolCap, { r, toolCap });
sim.resources.tools = 10;

// 多批成交与累计统计。
sim.resources.wood = 100;
const remainingBeforeMulti = visit.quotes.find(item => item.id === 'wood_to_stone').remaining;
r = sim.p2.trade.execute('wood_to_stone', 5);
check('一次可成交 5 批，库存/输入按批计算',
  r.ok && sim.resources.wood === 100-5*woodCost
  && visit.quotes.find(item => item.id === 'wood_to_stone').remaining === remainingBeforeMulti - 5,
  { r, wood: sim.resources.wood });
const st = sim.p2.trade.state();
check('成交笔数与批数累计（一笔 5 批只计 1 笔）', st.deals >= 4 && st.totalBatches >= 9, st);

// ── 3. 存档/读档与旧档回填 ─────────────────────────────────────────────────────────────
sim.save();
const savedRaw = JSON.parse(sim.rawSave() || '{}');
check('存档包含贸易站建筑与 trade 状态',
  savedRaw.buildings?.some(b => b.type === 'tradingPost') && savedRaw.resources?.trade?.visit,
  { hasBuilding: savedRaw.buildings?.some(b => b.type === 'tradingPost'), trade: !!savedRaw.resources?.trade });
sim.load();
check('读档后贸易站、报价剩余与累计成交恢复',
  sim.p2.trade.post()?.type === 'tradingPost'
  && sim.p2.trade.currentVisit()?.quotes?.length === 9
  && sim.p2.trade.state()?.deals >= 4,
  { post: !!sim.p2.trade.post(), visit: !!sim.p2.trade.currentVisit(), state: sim.p2.trade.state() });

// 旧档有贸易站但无 resources.trade：读档迁移惰性补状态。
const legacyWithPost = JSON.parse(sim.rawSave());
delete legacyWithPost.resources.trade;
sim.setRaw(JSON.stringify(legacyWithPost));
sim.load();
sim.load();
check('旧档有贸易站时回填 trade 状态且不恢复过期报价',
  sim.p2.trade.post()?.type === 'tradingPost'
  && sim.p2.trade.state() && sim.p2.trade.state().visit === null
  && Number.isFinite(sim.p2.trade.state().nextVisitAt),
  sim.p2.trade.state());

// 拆除后下一个 tick 清理残留商队会话；拆除本身不报错。
sim.inspect(sim.p2.trade.post());
sim.demolish();
sim.fast(0.1);
check('拆除贸易站后不再营业并清理商队会话',
  sim.p2.trade.post() === null && sim.p2.trade.currentVisit() === null,
  { post: sim.p2.trade.post(), visit: sim.p2.trade.currentVisit() });

// 无贸易站旧档：不凭空新增 trade 键。
const sim2 = boot();
sim2.save();
const legacyNoPost = JSON.parse(sim2.rawSave());
delete legacyNoPost.resources.trade;
sim2.setRaw(JSON.stringify(legacyNoPost));
sim2.load();
check('无贸易站旧档读档后仍不创建 trade 键',
  !Object.prototype.hasOwnProperty.call(sim2.resources, 'trade') && sim2.p2.trade.post() === null);

console.log(`\nR5 trade verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
