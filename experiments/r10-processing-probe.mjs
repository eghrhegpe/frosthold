// R10 加工链路审查后的专项无头验证（手磨公共劳动 / 原粮积压 / 水磨连续加工 / 多人扩展）。
// 运行：node build.mjs && node experiments/r10-processing-probe.mjs
// 直接在 vm 里跑构建产物（与 tests/verify_*.mjs 同一套惰性 DOM/THREE 桩），
// 不修改任何 src、不写存档、不依赖网络。纯计算部分用合成输入精确断言，
// 世界推进部分用真实 stepWorld 验证派工与成品缓冲。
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

const HOOK = `
globalThis.__sim = {
  get villagers(){return villagers}, get buildings(){return buildings}, get resources(){return resources},
  get groundLots(){return groundLots}, get gameTime(){return gameTime}, get p2(){return p2},
  get GRAIN_PROCESS(){return GRAIN_PROCESS},
  handmillDemand, handmillTarget, millShouldStay, millUnclaimedOutput, jobLimit, fieldLots,
  get handmillPlan(){return handmillPlan},
  setGameTime(t){gameTime=t}, resetPlan(){handmillPlan.nextAt=-99;handmillPlan.target=0;handmillPlan.last=null},
  stepWorld, spawnVillager, seedBuild, canPlace, totalGrain,
  get drops(){return globalThis.__drops},
  fast(sec,dt){dt=dt||0.05;for(let i=0,n=Math.round(sec/dt);i<n;i++)stepWorld(dt);return gameTime},
  findSpot(type,requireWater){
    for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){
      if(!canPlace(type,x,z,0))continue;
      if(requireWater){
        const ok=footprintCells(type,x,z,0).some(c=>c&&[[1,0],[-1,0],[0,1],[0,-1]]
          .some(([dx,dz])=>grid[(c.z+dz)*SIZE+(c.x+dx)]?.type==='water'));
        if(!ok)continue;
      }
      return [x,z];
    }
    return null;
  },
  hall(){return buildings.find(b=>b.type==='hall'&&!b.removed)},
};
globalThis.__drops={hall:0,mill:0,food:0};
const __origDropGoods=dropGoods;
dropGoods=function(v,b,kind,amount,...rest){
  if(kind==='food'){
    globalThis.__drops.food+=amount;
    if(b?.type==='hall')globalThis.__drops.hall+=amount;
    if(b?.type==='mill')globalThis.__drops.mill+=amount;
  }
  return __origDropGoods(v,b,kind,amount,...rest);
};
`;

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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r10-processing-probe.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.error(`FAIL ${name}`, extra ?? ''); }
}
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- A. 生产源码清理：无实验开关/强制接口 ----------
const srcText = fs.readdirSync(path.join(root, 'src')).filter(f => f.endsWith('.js'))
  .map(f => fs.readFileSync(path.join(root, 'src', f), 'utf8')).join('\n');
check('生产源码无 R10_GRIND 开关', !srcText.includes('R10_GRIND'));
check('生产源码无 r10Grind 状态/接口', !srcText.includes('r10Grind'));
check('生产源码无 __R10_GRIND__ 注入', !srcText.includes('__R10_GRIND__'));
check('生产源码无 setWorkers/clearForce 实验控制', !srcText.includes('setWorkers') && !srcText.includes('clearForce'));
check('生产源码无旧 r10HallTarget/r10HallCrew 命名', !srcText.includes('r10HallTarget') && !srcText.includes('r10HallCrew'));

const s0 = boot();
check('运行时 p2.r10Grind 接口已移除', s0.p2.r10Grind === undefined);
check('加工事实登记在 p2.jobs.mill/hall',
  s0.p2.jobs.mill?.cycle === 5 && s0.p2.jobs.mill?.batch === 6 &&
  s0.p2.jobs.hall?.cycle === 12 && s0.p2.jobs.hall?.batch === 2);
check('水磨缓冲集中为 24', s0.GRAIN_PROCESS.waterInputBuffer === 24);

// ---------- B. 手磨人数：工作量/劳力/原粮/积压规则 ----------
const D = (pop, food, raw, idleReady, activeCrew = 0) =>
  s0.handmillDemand({ pop, food, raw, idleReady, activeCrew });

{
  const d = D(5, 10, 240, 5);
  check('覆盖不足两季：5人/粮10/原粮240 → 紧急、需求16批、人数5',
    d.foodGap > 20 && d.gapBatches === 16 && d.rawBatches === 120 && d.desired === 5 && d.reason === 'food-gap' && d.urgent === true, d);
}
{
  // 覆盖≥两季：积压仍独立产出需求，但只保留按消耗速率推导的稳态人数，不再占满空闲劳力。
  const d = D(5, 100, 240, 5);
  check('覆盖充足+原粮积压：backlogBatches=108、steady=1、desired=1、reason=backlog-capped',
    d.foodGap === 0 && d.backlogBatches === 108 && d.steadyCrew === 1 && d.demandBatches === 1 && d.desired === 1 && d.reason === 'backlog-capped', d);
}
{
  const at24 = D(5, 100, 24, 5);
  const at25 = D(5, 100, 25, 5);
  const at26 = D(5, 100, 26, 5);
  check('积压阈值边界：24/25 不触发，26（超24至少2）触发1批',
    at24.backlogBatches === 0 && at25.backlogBatches === 0 && at26.backlogBatches === 1 &&
    at24.desired === 0 && at26.desired === 1, { at24, at25, at26 });
}
{
  const d = D(20, 0, 3, 20);
  check('原粮批次是硬上限：原粮3仅1批', d.rawBatches === 1 && d.desired === 1, d);
}
{
  const d = D(20, 0, 1000, 1);
  check('可用劳力是硬上限：仅1名空闲 → 1人', d.labor === 1 && d.desired === 1, d);
}
{
  // 20+ 人、大缺口：不得再被固定 5 人卡住。
  const d = D(25, 0, 600, 25);
  check('25人扩展：需求与劳力均>5，目标25', d.desired === 25 && d.desired > 5 && d.reason === 'food-gap', d);
}
{
  // 已在岗工人计入劳力且作为滞回下限。
  const d = D(5, 1000, 0, 0, 3);
  check('在岗3人计入劳力，无需求时 desired=0 但目标由状态层保底', d.labor === 3 && d.desired === 0, d);
}

// 状态层：cooldown 内保持目标，且 active 作为下限。
{
  const s = boot();
  const hall = s.hall();
  s.setGameTime(1000);
  s.resetPlan();
  // 造一名在岗磨工。
  const v = s.villagers[0];
  v.readyAt = 0; v.state = 'working'; v.job = hall; v.wait = 0;
  hall.workers = [v];
  s.resources.food = 1000; s.resources.rawGrain = 0;
  const t1 = s.handmillTarget(hall);
  check('无原粮/无缺口时在岗磨工仍被目标下限保留为1', t1 >= 1, { t1 });
  // 冷却中即便外部需求变化也不重算（返回缓存目标）。
  s.resources.rawGrain = 9999; s.resources.food = 0;
  const t2 = s.handmillTarget(hall);
  check('5s 滞回内不立即扩张（返回当前目标）', t2 === t1, { t1, t2, nextAt: s.handmillPlan.nextAt });
}

// ---------- C. 水磨连续加工：只看本机原料/成品缓冲，不看他人瞬时 idle ----------
{
  const s = boot();
  const mill = { type: 'mill', x: 6, z: 4, progress: 1, active: true, staffLimit: 1, workers: [], millGrain: 12 };
  const waitLot = (worker) => ({ fx: 6, fz: 4, source: 'mill', kind: 'food', amount: 6, worker: worker ? {} : null });
  // 机内还有粮、地面无未认领成品：即使没有任何其他居民，也应继续。
  check('有原料+成品位且无其他idle：stay=true', s.millShouldStay(mill, 6) === true);
  // 成品达到 2 批未认领：不再连续，释放去搬运。
  s.groundLots.push(waitLot(null), waitLot(null));
  check('成品缓冲满(2批)：stay=false', s.millShouldStay(mill, 6) === false);
  // 已被搬运工认领的批次不计入等待。
  s.groundLots.length = 0;
  s.groundLots.push(waitLot({}), waitLot(null));
  check('1批在搬+1批待取，再生产一批到上限：stay=false', s.millShouldStay(mill, 6) === false);
  // 机内粮耗尽：停止。
  s.groundLots.length = 0;
  mill.millGrain = 0;
  check('机内无粮：stay=false', s.millShouldStay(mill, 6) === false);
}

// ---------- D. 真实世界推进 ----------
function setupWorld({ pop = 5, raw = 240, food = 20, mill = false, granaries = 3, autoFarm = false }) {
  const s = boot();
  s.resources.wood = 3000; s.resources.stone = 3000; s.resources.firewood = 300;
  s.resources.autoFarm = autoFarm;
  s.resources.rawGrain = raw; s.resources.food = food;
  for (const b of s.buildings) {
    if (['lumber', 'plot', 'farm', 'woodcutter', 'gather', 'mine', 'blacksmith', 'stonePit', 'hunter', 'tailor', 'market', 'tradingPost', 'school'].includes(b.type)) b.active = false;
  }
  let m = null;
  if (mill) {
    const spot = s.findSpot('mill', true);
    if (spot) { s.seedBuild('mill', spot[0], spot[1]); m = s.buildings.find(b => b.type === 'mill'); }
  }
  for (let i = 0; i < granaries; i++) {
    const spot = s.findSpot('granary');
    if (spot) s.seedBuild('granary', spot[0], spot[1]);
  }
  while (s.villagers.length < pop) s.spawnVillager();
  for (const v of s.villagers) { v.readyAt = 0; v.state = 'idle'; v.job = null; v.lot = null; v.wait = 0; }
  return { s, hall: s.hall(), mill: m };
}
function run(s, seconds, dt = 0.05, onTick) {
  let maxHall = 0, maxMill = 0, maxWait = 0;
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    s.stepWorld(dt);
    const hall = s.hall();
    if (hall) maxHall = Math.max(maxHall, hall.workers?.length || 0);
    const mill = s.buildings.find(b => b.type === 'mill');
    if (mill) {
      maxMill = Math.max(maxMill, mill.workers?.length || 0);
      const wait = s.groundLots.filter(l => l.kind === 'food' && l.fx === mill.x && l.fz === mill.z && !l.worker).length;
      maxWait = Math.max(maxWait, wait);
    }
    onTick?.(i);
  }
  return { maxHall, maxMill, maxWait, food: s.resources.food, raw: s.totalGrain(), drops: { ...s.drops } };
}

// D1 原粮积压（口粮已够）：仍加工，但只保留稳态人数，不占满空闲劳力。
{
  const { s } = setupWorld({ pop: 5, food: 120, raw: 240, mill: false });
  const r = run(s, 120);
  check('积压场景手磨实际产出（hallDropped>0）', r.drops.hall > 0, r);
  check('积压场景原粮被消耗（raw<240）', r.raw < 240, r);
  check('积压场景只保留稳态1名磨工，释放其余劳力', r.maxHall === 1, r);
  console.log('  D1 积压 120s:', JSON.stringify(r));
}

// D2 水磨+手磨并行：两者在同一局都能有人在岗。
{
  const { s, mill } = setupWorld({ pop: 8, food: 20, raw: 320, mill: true });
  const r = run(s, 180);
  check('水磨有人加工', r.maxMill >= 1 && r.drops.mill > 0, r);
  check('手磨与水磨并行（maxHall>=1）', r.maxHall >= 1 && r.drops.hall > 0, r);
  check('水磨成品地面批次不超过2（无搬运工也不爆仓）', r.maxWait <= 2, r);
  check('口粮净增', r.food > 20, r);
  console.log('  D2 并行 180s:', JSON.stringify(r), 'millAt', mill ? [mill.x, mill.z] : null);
}

// D3 20+ 人扩展：实际在岗手磨可超过旧的固定 5。
{
  const { s } = setupWorld({ pop: 25, food: 0, raw: 800, mill: false, granaries: 6 });
  const r = run(s, 120);
  check('25人局手磨在岗峰值>5（不被旧上限卡住）', r.maxHall > 5, r);
  check('25人局有手磨产出', r.drops.hall > 0, r);
  console.log('  D3 25人扩展 120s:', JSON.stringify(r));
}

// D4 5/25 人简短冒烟（与 experiments/r10-playable-smoke.mjs 同源口径）。
for (const [pop, secs] of [[5, 180], [25, 120]]) {
  const { s } = setupWorld({ pop, food: 30, raw: 200, mill: true, granaries: 4 });
  const r = run(s, secs);
  check(`${pop}人${secs}s 世界可推进且口粮为有限非负`, Number.isFinite(r.food) && r.food >= 0, r);
  console.log(`  D4 ${pop}人 ${secs}s:`, JSON.stringify({ food: +r.food.toFixed(1), raw: +r.raw.toFixed(1), maxHall: r.maxHall, maxMill: r.maxMill }));
}

console.log(`\nR10 processing probe: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
