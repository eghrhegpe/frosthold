// R10 收敛价值实验：工具 / 水磨 / 住宅升级的短时无头验证。
// 基线：e3d6ee0（R10 标准可玩版）。只读 src 与构建产物，不修改生产代码、不写存档。
// 运行：node build.mjs && node experiments/r10-converge-value.mjs
//
// 数字分两类：
//   [定义直算] 直接调用真实运行时函数/读取定义常量得到（p2.farmCalendar、p2.tools、
//               stoneSeconds、buildingDefs、GRAIN_PROCESS 等），不依赖随机路程。
//   [真实 sim] 用真实 stepWorld 推进短场景，统计事件、库存与村民状态秒；含真实移动/派工，
//               单次种子的路程会有波动，报告中按“量级”使用。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { boot as simBoot, setup as simSetup } from './balance/sim.mjs';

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
  get villagers(){return villagers}, get buildings(){return buildings},
  get resources(){return resources}, get groundLots(){return groundLots},
  get deliveries(){return deliveries}, get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, get seasonTime(){return seasonTime},
  get p2(){return p2}, get GRAIN_PROCESS(){return GRAIN_PROCESS},
  get buildingDefs(){return buildingDefs}, get TRADE_QUOTES(){return TRADE_QUOTES},
  get handmillPlan(){return handmillPlan},
  handmillDemand, farmMaturityOffsetSec, farmHarvestWindowSec,
  stepWorld, spawnVillager, seedBuild, canPlace, footprintCells, totalGrain,
  stoneSeconds, residentialHeatSpec, housingHeatRate,
  setSeason(i,t=0){seasonIndex=i;seasonTime=t;},
  setYear(y){year=y;},
  fast(sec,dt=0.05){for(let i=0,n=Math.round(sec/dt);i<n;i++)stepWorld(dt);return gameTime},
  findSpot(type,requireWater=false){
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
  mill(){return buildings.find(b=>b.type==='mill'&&!b.removed)},
  // 统计：播种/收获/口粮落地/水磨送料。
  obs:{sow:0, sowAt:[], rawDrops:[], foodDrops:[], feedLots:0, feedAmount:0, feedTrips:0},
};
const __sowBed=sowBed;
sowBed=function(b,bed){globalThis.__sim.obs.sow++;globalThis.__sim.obs.sowAt.push(gameTime);return __sowBed(b,bed)};
const __dropGoods=dropGoods;
dropGoods=function(v,b,kind,amount,...rest){
  if(kind==='rawGrain')globalThis.__sim.obs.rawDrops.push({t:gameTime,amount:+amount,type:b?.type});
  if(kind==='food')globalThis.__sim.obs.foodDrops.push({t:gameTime,amount:+amount,type:b?.type});
  return __dropGoods(v,b,kind,amount,...rest);
};
const __finishLot=finishLot;
finishLot=function(v){
  const l=v.lot;
  if(l&&l.mill&&l.kind==='rawGrain'){
    globalThis.__sim.obs.feedTrips++;
    globalThis.__sim.obs.feedAmount+=l.amount;
  }
  return __finishLot.apply(this,arguments);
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
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite,
    parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { search: '', reload() {} }, navigator: { userAgent: 'node' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k), clear: () => store.clear(),
    },
    document, THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r10-converge-value.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

const f1 = x => (Math.round(x * 100) / 100).toFixed(2);
const f2 = x => (Math.round(x * 1000) / 1000).toFixed(3);
const f3 = x => (Math.round(x * 10000) / 10000).toFixed(4);
function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
  const line = (r) => '| ' + r.map((c, i) => String(c).padEnd(widths[i])).join(' | ') + ' |';
  console.log(line(headers));
  console.log('| ' + widths.map(w => '-'.repeat(w)).join(' | ') + ' |');
  for (const r of rows) console.log(line(r));
}

console.log('# R10 收敛价值实验（e3d6ee0）\n');

// ============================================================
// 0. 运行时常量快照（[定义直算]）
// ============================================================
{
  const s = boot();
  console.log('## 0. 运行时定义快照');
  console.log(`- 工具 η = 0.65 + 0.35×min(1, tools/posts)；默认 tools=${s.resources.tools}，toolWear=${s.resources.toolWear}`);
  console.log(`- 工具磨损：每 ${40} 个磨损点扣 1 工具；采石批 +4、清障岩 +20、农田收获 +1（播种不计）`);
  console.log(`- 铁匠铺：${2} 矿 + ${1} 木 / 周期；矿场产出 1×η 矿/周期（周期均走 workInterval）`);
  console.log(`- 农田：base=${s.p2.farmCalendar.actionSec}s，春窗=${s.p2.farmCalendar.springWindow}s，` +
    `秋收窗=${s.p2.farmCalendar.harvestWindow}s（成熟偏移 ${s.p2.farmCalendar.maturityOffsetSec()}s），` +
    `travelFactor=${s.p2.farmCalendar.travelFactor}，每畦基准产出 6 原粮（cropDefinitions.barley.yield）`);
  console.log(`- 加工：手磨 batch=${s.GRAIN_PROCESS.handBatch} cycle=${s.GRAIN_PROCESS.handCycle}s；` +
    `水磨 batch=${s.GRAIN_PROCESS.waterBatch} cycle=${s.GRAIN_PROCESS.waterCycle}s；` +
    `inputBuffer=${s.GRAIN_PROCESS.waterInputBuffer} outputWait=${s.GRAIN_PROCESS.waterOutputWait}`);
  console.log(`- 住宅：木屋 cost=${JSON.stringify(s.buildingDefs.house.cost)} heatBase=${s.buildingDefs.house.heatBase} insulation=${s.buildingDefs.house.insulation}；` +
    `石基 cost=${JSON.stringify(s.buildingDefs.stoneHouse.cost)} insulation=${s.buildingDefs.stoneHouse.insulation}`);
  console.log(`- 劈柴：2 木→4 柴/周期（×η）；伐木：4 木/周期（×η）；采石：1 石/周期，stoneSeconds 随覆盖变化`);
  console.log(`- 贸易（若有贸易站）：${s.TRADE_QUOTES.filter(q => /stone|tools|ore/.test(q.id)).map(q => q.label).join('；')}`);
  console.log('');
}

// ============================================================
// 1. 工具：动作耗时、岗位数、净劳动公式、制造成本/磨损
// ============================================================
console.log('## 1. 工具（同畦数，无工具 η=.65 vs 满工具 η=1）');

{
  const s = boot();
  const cal = s.p2.farmCalendar;
  const base = cal.actionSec;
  const eta0 = 0.65;
  const dFull = base / 1;
  const dNone = base / eta0;
  console.log(`[定义直算] 单动作周期：满工具 ${f2(dFull)}s，无工具 ${f2(dNone)}s（差 ${f2(dNone - dFull)}s/动作）`);
  console.log(`[定义直算] 春窗 ${cal.springWindow}s、秋收窗 ${cal.harvestWindow}s、travelFactor ${cal.travelFactor}`);

  const rows = [];
  const autumnWin = cal.harvestWindow;
  for (const beds of [9, 27]) {
    for (const [phase, win] of [['春播', cal.springWindow], ['秋收', autumnWin]]) {
      const p1 = cal.farmLaborNeed(beds, win, 1, base);
      const p0 = cal.farmLaborNeed(beds, win, eta0, base);
      rows.push([beds, phase, win, f2(dFull), p1, f2(dNone), p0]);
    }
  }
  table(['畦数', '阶段', '窗口s', '满工具动作s', '所需岗位', '无工具动作s', '所需岗位'], rows);

  // 年动作量（每畦春播 1 + 秋收 1）与节省人秒
  console.log('\n[定义直算] 每畦每年 2 个农事动作（播种+收获）；W=无工具动作秒，节省=W×(1−η0/η1)=W×0.35：');
  for (const N of [9, 27]) {
    const actions = 2 * N;
    const W = actions * dNone;
    const saved = W * (1 - eta0); // 等价 W(1-1/s), s=1/η0
    console.log(`  ${N}畦：W=${f1(W)}s，年节省≈${f1(saved)} 人秒（${f2(saved / 60)} 人分钟）`);
  }

  // 工具制造/磨损（定义值；矿石产出随 η）
  console.log('\n[定义直算] 单件工具的直接工位劳动（不含搬运/赶路）：');
  for (const [label, eta] of [['满覆盖 η=1', 1], ['无工具 η=.65', eta0]]) {
    const orePerCycle = 1 * eta;
    const oreCycles = Math.ceil(2 / orePerCycle - 1e-9);
    const mineSec = oreCycles * base;
    const smithSec = base; // blacksmith 无独立 cycle，走 workInterval=6
    console.log(`  ${label}：每矿周期产 ${f2(orePerCycle)} 矿，2 矿需 ${oreCycles} 个采矿周期≈${f1(mineSec)}s；` +
      `铁匠 1 周期 ${base}s；合计≈${f1(mineSec + smithSec)}s/工具（另耗 1 木、2 矿）`);
  }
  console.log('[定义直算] 磨损：农田收获每畦 +1 磨损点，40 点扣 1 工具；播种不产生磨损（45-villager-ai 播种分支 continue）。');
  for (const N of [9, 27]) {
    const toolsPerYear = N / 40; // 仅秋收磨损；未计伐木/采石/采矿/铁匠等其他周期
    const low = toolsPerYear * 18, high = toolsPerYear * 30;
    console.log(`  ${N}畦仅秋收：年磨损≈${f2(toolsPerYear)} 件工具，补制工位≈${f1(low)}–${f1(high)}s/年`);
  }

  // 净收益 L = W(1-1/s) - C（C=制造+磨损工位秒）
  console.log('\n[定义直算] 净劳动收益 L≈节省−补制磨损（仅农田动作，未计搬运/木材/矿石机会成本）：');
  for (const N of [9, 27]) {
    const W = 2 * N * dNone;
    const saved = W * (1 - eta0);
    const wearTools = N / 40;
    const cLow = wearTools * 18, cHigh = wearTools * 30;
    console.log(`  ${N}畦：节省 ${f1(saved)}s − 磨损补制 ${f1(cLow)}~${f1(cHigh)}s = L≈${f1(saved - cHigh)}~${f1(saved - cLow)}s/年`);
  }

  // 覆盖条件：默认 20 工具与岗位数
  const s2 = boot();
  const posts = s2.p2.tools.posts();
  console.log(`\n[真实运行时] 新档初始 p2ToolPosts=${posts}，tools=${s2.resources.tools}，` +
    `η=${f2(s2.p2.tools.mult())}（岗位≤20 时默认满覆盖；岗位超过工具数后按比例下降）`);
}

// 真实 stepWorld：单畦播种/收获节拍与产出
function farmActionMicro(season, mature, tools) {
  const s = boot();
  for (const b of s.buildings) b.active = false;
  const spot = s.findSpot('plot');
  if (!spot) throw new Error('no plot spot');
  s.seedBuild('plot', spot[0], spot[1]);
  const b = s.buildings.find(x => x.type === 'plot' && x.x === spot[0] && x.z === spot[1]);
  b.region = [b]; b.staffLimit = 1; b.sown = [null]; b.sownYears = [];
  s.resources.tools = tools; s.resources.toolWear = 0;
  s.setSeason(season, 0); s.setYear(1);
  if (mature) {
    b.sown[0] = { id: 'barley', start: s.gameTime, heat: 108 };
    b.sownYears = [1];
  }
  const v = s.villagers[0];
  v.readyAt = 0; v.state = 'working'; v.job = b; v.bed = 0; v.wait = 0;
  v.x = b.x; v.z = b.z; v.lot = null;
  const before = s.obs.rawDrops.length;
  for (let i = 0; i < 600; i++) { // 30s
    s.stepWorld(0.05);
    if (season === 0 && s.obs.sowAt.length) break;
    if (season === 2 && s.obs.rawDrops.length > before) break;
  }
  const drop = s.obs.rawDrops[before];
  return {
    seconds: s.gameTime,
    eta: s.p2.tools.mult(),
    posts: s.p2.tools.posts(),
    duration: s.p2.farmCalendar.actionDuration(v),
    rawAmount: drop ? drop.amount : null,
  };
}
{
  console.log('\n[真实 sim] 单畦工位节拍（村民直接置于畦上，不含走路/搬运）：');
  for (const [phase, mature, tools, label] of [
    ['春播', false, 20, '满工具'], ['春播', false, 0, '无工具'],
    ['秋收', true, 20, '满工具'], ['秋收', true, 0, '无工具'],
  ]) {
    const r = farmActionMicro(phase === '春播' ? 0 : 2, mature, tools);
    console.log(`  ${phase}·${label}：实测 ${f2(r.seconds)}s（函数 duration=${f2(r.duration)}，η=${f2(r.eta)}，posts=${r.posts}）` +
      (r.rawAmount != null ? `；该畦原粮落地 ${f2(r.rawAmount)}（基准 6×η）` : ''));
  }
}

// ============================================================
// 2. 水磨：手磨 1/3/5 人 vs 水磨 vs 水磨+手磨
// ============================================================
console.log('\n## 2. 水磨（同批原粮投入，120s 短场景）');

function grindRun({ pop, mill, hand, raw = 240, seconds = 120 }) {
  const s = boot();
  s.resources.wood = 3000; s.resources.stone = 3000; s.resources.firewood = 300;
  s.resources.autoFarm = false;
  for (const b of s.buildings) {
    if (['lumber', 'plot', 'farm', 'woodcutter', 'gather', 'mine', 'blacksmith',
      'stonePit', 'hunter', 'tailor', 'market', 'tradingPost', 'school'].includes(b.type)) {
      b.active = false;
    }
  }
  // 粮仓
  for (let i = 0; i < 4; i++) {
    const p = s.findSpot('granary');
    if (p) s.seedBuild('granary', p[0], p[1]);
  }
  let m = null;
  if (mill) {
    const p = s.findSpot('mill', true);
    if (!p) throw new Error('no water mill spot');
    s.seedBuild('mill', p[0], p[1]);
    m = s.mill();
  }
  if (!hand) {
    // 纯水磨局关闭议事厅，避免公共手磨自动并行；水磨+手磨组合保留。
    const hall = s.hall();
    if (hall) hall.active = false;
  }
  while (s.villagers.length < pop) s.spawnVillager();
  s.villagers.length = pop; // 初始档 5 人：1/3 人配置需显式缩减
  for (const v of s.villagers) {
    v.readyAt = 0; v.state = 'idle'; v.job = null; v.post = null; v.farmPost = null;
    v.lot = null; v.wait = 0; v.path = [];
  }
  s.resources.food = 0;
  s.resources.rawGrain = raw;
  const startDelivered = s.deliveries.food || 0;
  const startRaw = s.totalGrain();
  const states = { grind: 0, rawFeed: 0, foodHaul: 0, otherHaul: 0, otherWork: 0, idle: 0, other: 0 };
  let maxBuffer = 0, maxWait = 0, feedTrips = 0;
  const dt = 0.05;
  for (let i = 0, n = Math.round(seconds / dt); i < n; i++) {
    s.stepWorld(dt);
    // 锁定人口：家族/旧人口计时可能在短跑内新增居民，使 1/3 人配置失真。
    if (s.villagers.length > pop) s.villagers.length = pop;
    for (const v of s.villagers) {
      const st = v.state;
      if (st === 'working' && (v.job?.type === 'hall' || v.job?.type === 'mill')) states.grind += dt;
      else if (st === 'working') states.otherWork += dt;
      else if (v.lot?.mill || v.carry === 'rawGrain') states.rawFeed += dt;
      else if (v.lot?.kind === 'food' || v.carry === 'food') states.foodHaul += dt;
      else if (v.lot || v.carry || /^to|return/.test(st)) states.otherHaul += dt;
      else if (st === 'idle') states.idle += dt;
      else states.other += dt;
    }
    if (m) {
      const incoming = s.groundLots.filter(l => l.kind === 'rawGrain' && l.mill === m).reduce((a, l) => a + l.amount, 0);
      maxBuffer = Math.max(maxBuffer, (m.millGrain || 0) + incoming);
      maxWait = Math.max(maxWait, s.groundLots.filter(l => l.kind === 'food' && l.fx === m.x && l.fz === m.z && !l.worker).length);
    }
  }
  const delivered = (s.deliveries.food || 0) - startDelivered;
  const foodDroppedHall = s.obs.foodDrops.filter(d => d.type === 'hall').reduce((a, d) => a + d.amount, 0);
  const foodDroppedMill = s.obs.foodDrops.filter(d => d.type === 'mill').reduce((a, d) => a + d.amount, 0);
  const endRawStore = s.totalGrain();
  const groundRaw = s.groundLots.filter(l => l.kind === 'rawGrain').reduce((a, l) => a + l.amount, 0);
  const millBuffer = m ? (m.millGrain || 0) +
    s.groundLots.filter(l => l.kind === 'rawGrain' && l.mill === m).reduce((a, l) => a + l.amount, 0) : 0;
  const labor = states.grind + states.rawFeed + states.foodHaul + states.otherHaul + states.otherWork;
  const bucketTotal = Object.values(states).reduce((a, b) => a + b, 0);
  return {
    pop, mill: !!mill, hand,
    delivered: +delivered.toFixed(1),
    droppedHall: +foodDroppedHall.toFixed(1),
    droppedMill: +foodDroppedMill.toFixed(1),
    feedToMill: +s.obs.feedAmount.toFixed(1),
    feedTrips: s.obs.feedTrips,
    endRawStore: +endRawStore.toFixed(1), groundRaw: +groundRaw.toFixed(1), millBuffer: +millBuffer.toFixed(1),
    maxBuffer: +maxBuffer.toFixed(1), maxWait,
    grindSec: +states.grind.toFixed(0), rawFeedSec: +states.rawFeed.toFixed(0),
    foodHaulSec: +states.foodHaul.toFixed(0), otherHaulSec: +states.otherHaul.toFixed(0),
    otherWorkSec: +states.otherWork.toFixed(0), idleSec: +states.idle.toFixed(0),
    laborSec: +labor.toFixed(0),
    bucketTotal: +bucketTotal.toFixed(0), endPop: s.villagers.length,
    secPerFood: delivered > 0 ? +(labor / delivered).toFixed(2) : null,
    grindSecPerFood: delivered > 0 ? +(states.grind / delivered).toFixed(2) : null,
    // groundRaw 已含送往水磨的在途批，机内粮只加 millGrain，避免重复计数。
    rawConserved: +(endRawStore + groundRaw + (m ? (m.millGrain || 0) : 0)
      + foodDroppedHall + foodDroppedMill).toFixed(1),
    startRaw,
  };
}

const grindRows = [];
for (const pop of [1, 3, 5]) {
  const r = grindRun({ pop, mill: false, hand: true });
  grindRows.push(r);
  console.log(`手磨 ${pop}人：入库口粮 ${r.delivered}（落地 hall ${r.droppedHall}），` +
    `磨工秒 ${r.grindSec}，搬运秒 ${r.rawFeedSec + r.foodHaulSec + r.otherHaulSec}，` +
    `合计劳动 ${r.laborSec}s，${r.secPerFood}s/口粮；期末原粮仓 ${r.endRawStore} 地面 ${r.groundRaw}`);
}
{
  const r = grindRun({ pop: 3, mill: true, hand: false });
  grindRows.push(r);
  console.log(`水磨 3人：入库 ${r.delivered}（落地 mill ${r.droppedMill}），送料 ${r.feedToMill}/${r.feedTrips}批，` +
    `磨工秒 ${r.grindSec}，送料搬运 ${r.rawFeedSec}，成品搬运 ${r.foodHaulSec}，` +
    `合计 ${r.laborSec}s，${r.secPerFood}s/口粮；机内+在途峰值 ${r.maxBuffer}（上限24），成品待运峰值 ${r.maxWait}`);
}
{
  const r = grindRun({ pop: 5, mill: true, hand: true });
  grindRows.push(r);
  console.log(`水磨+手磨 5人：入库 ${r.delivered}（mill ${r.droppedMill}/hall ${r.droppedHall}），` +
    `磨工秒 ${r.grindSec}，搬运 ${r.rawFeedSec + r.foodHaulSec + r.otherHaulSec}，合计 ${r.laborSec}s，` +
    `${r.secPerFood}s/口粮；送料 ${r.feedToMill}/${r.feedTrips}批`);
}

console.log('\n[定义直算] 理论工位节拍：手磨 12s/2粮=6s/口粮·人；水磨 5s/6粮=0.833s/口粮·机（不含送料/成品搬运）。');
console.log('[定义直算] 水磨输入缓冲 waterInputBuffer=24（机内+在途原粮），成品未认领批上限=2；' +
  '手磨不做实体送料：grindGrain 直接从粮仓扣原粮（changeGrainStock），成品仍需从议事厅运入库。');

// ============================================================
// 3. 住宅升级：冬季柴耗 + 石料劳动回本
// ============================================================
console.log('\n## 3. 住宅升级（木屋 vs 石基，单人/满3人）');

// 与 experiments/r10-housing-heat-probe.mjs 同源：balance/sim 的 fixed 场景（已建民居、
// 村民在房屋分配后生成），避免议事厅床位/旧 homeHouseKey 干扰整栋热负荷。
function winterRun(variant, occupants) {
  const s = simBoot({});
  simSetup(s, { scene: 'fixed', n: 3 });
  s.raid = Infinity;
  s.pop = Infinity;
  s.resources.food = 1e6;
  s.resources.firewood = 1e6;
  for (const b of s.buildings) if (['house', 'hall', 'dorm'].includes(b.type)) b.occupants = 0;
  s.villagers.length = occupants;
  const h = s.buildings.find(b => b.type === 'house' && b.progress === 1);
  h.occupants = occupants;
  if (variant === 'stone') h.variant = 'stone';
  else delete h.variant;
  let guard = 0;
  while (s.season !== 3 && guard++ < 20000) s.stepWorld(0.05);
  const rate = s.p2.housingHeat.rate();
  const before = s.resources.firewood;
  let t = 0;
  while (s.season === 3 && t < 90.05) { s.stepWorld(0.05); t += 0.05; }
  return { rate, used: before - s.resources.firewood, t: +t.toFixed(1), spec: s.p2.housingHeat.spec(h) };
}

const houseRows = [];
for (const [variant, label] of [['wood', '木屋'], ['stone', '石基']]) {
  for (const occ of [1, 3]) {
    const r = winterRun(variant, occ);
    houseRows.push([label, occ, f3(r.rate), f2(r.used), f2(r.t), r.spec.insulation]);
    console.log(`[真实 sim] ${label} ${occ}人入住：rate=${f3(r.rate)}/s，冬耗≈${f2(r.used)}（实际推进 ${f2(r.t)}s，insulation=${r.spec.insulation}）`);
  }
}
table(['住宅', '入住', '速率/s', '冬耗(实测)', '推进s', '保温系数'], houseRows);

{
  const s = boot();
  const full = s.stoneSeconds(); // tools 满覆盖（新档20，岗位少时覆盖1）
  const none = (() => { s.resources.tools = 0; return s.stoneSeconds(); })();
  console.log(`\n[定义直算] 采石：stoneSeconds 满覆盖=${full}s/石（每周期1石、磨损4），无工具=${none}s/石；` +
    `工地清障岩石每块+5石、同样约 ${full}/${none}s/块且磨损20。`);
  const savedPerWinter = 3.24 - 1.944;
  const cutterSec = savedPerWinter / 4 * 6; // 4柴/6s
  const woodInput = savedPerWinter / 4 * 2;
  const logSec = woodInput / 4 * 6; // 4木/6s
  console.log(`[定义直算] 每冬省柴 ${f3(savedPerWinter)}；劈柴工位≈${f2(cutterSec)}s（耗木 ${f3(woodInput)}），` +
    `对应伐木≈${f2(logSec)}s，合计约 ${f2(cutterSec + logSec)}s/冬（满工具、不含搬运）。`);
  const stone20PitFull = 20 * full;
  const stone20PitNone = 20 * none;
  const stone20Surface = Math.ceil(20 / 5) * full;
  console.log(`[定义直算] 20 石的采集工位：采石场≈${f1(stone20PitFull)}s（满工具）/ ${f1(stone20PitNone)}s（无工具）；` +
    `若全部来自工地清障岩（每块5石）≈${f1(stone20Surface)}s（且每块磨损20点）。均不含石料搬运/运输。`);
  const totalFuelLabor = cutterSec + logSec;
  console.log(`[定义直算] 仅按“省柴对应的伐木+劈柴工位秒”回本：采石场来源≈${Math.round(stone20PitFull / totalFuelLabor)} 个冬季；` +
    `清障岩来源≈${Math.round(stone20Surface / totalFuelLabor)} 个冬季（粗糙口径，未计木柴本身的冬季硬约束、搬运与断柴后果）。`);
  console.log('[定义直算] 贸易替代：10木→3石（20石≈66.7木）或 6粮→2石（20石≈60粮），需贸易站与商队库存；见 TRADE_QUOTES。');
  console.log('[定义直算] 施工：木屋/石基同量25木；石基额外20石在下单时立即扣（非配送），建造进度率 .035/s≈28.6s 工位，' +
    '另加清障/运木；石基不增加施工时长。无柴时幸福/健康链路仍会恶化，石基不免疫断柴。');
}

// ============================================================
// 4. 汇总输出（供报告引用）
// ============================================================
console.log('\n## 4. 汇总（机器可读）');
console.log(JSON.stringify({
  grind: grindRows,
  house: houseRows,
}, null, 2));
