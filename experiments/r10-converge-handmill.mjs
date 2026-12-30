// R10 手磨「积压占满空闲劳力」语义审查的收敛实验（只读仿真）。
//
// 背景：src/49-economy.js 的 handmillDemand 用
//   需求批次 = max(口粮年缺口批次, 原粮积压批次)
//   desired  = min(可用劳力, 原粮批次, 需求批次)
// 原粮本身可长期储存，审查质疑「口粮充足时 backlogRaw=24 积压仍把全部空闲居民
// 持续派去手磨」。本脚本：
//   A. 纯需求函数表（人口×口粮×原粮），精确复算当前公式；
//   B. 真实 stepWorld 无头仿真，对比当前规则与两个最小候选（VM 内替换
//      handmillDemand，不改 src、不写存档、不新增任务系统）；
//   C. 专项边界：竞争岗位抢人、水磨并行、食物上限溢出、冬季消耗率。
//
// 运行：node build.mjs && node experiments/r10-converge-handmill.mjs
// 所有数字由本脚本实际运行产生；候选参数只存在于本文件与 VM 注入函数中。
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

// 注入到游戏同一模块作用域：暴露只读探针 + 可替换 handmillDemand 的实验接口。
// 注意：handmillTarget/ jobLimit 仍调用游戏内真实函数，只换需求计算。
const HOOK = `
globalThis.__sim = {
  get villagers(){return villagers},
  get buildings(){return buildings},
  get resources(){return resources},
  get groundLots(){return groundLots},
  get gameTime(){return gameTime},
  get p2(){return p2},
  get GRAIN_PROCESS(){return GRAIN_PROCESS},
  get handmillPlan(){return handmillPlan},
  get drops(){return globalThis.__drops},
  get lastDemand(){return handmillPlan.last},
  get origDemand(){return __origDemand},
  get handmillDemand(){return handmillDemand},
  get handmillTarget(){return handmillTarget},
  millShouldStay, jobLimit, laborBuckets,
  totalGrain, foodCap, stepWorld, spawnVillager, seedBuild, canPlace,
  setGameTime(t){gameTime=t},
  resetPlan(){handmillPlan.nextAt=-99;handmillPlan.target=0;handmillPlan.last=null},
  setSeason(winter){seasonIndex=winter?3:0;seasonTime=0},
  setRule(name,params){return globalThis.__setRule(name,params)},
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
  snapshot(){
    const hall=buildings.find(b=>b.type==='hall'&&!b.removed);
    const mills=buildings.filter(b=>b.type==='mill'&&!b.removed);
    const wc=buildings.filter(b=>b.type==='woodcutter'&&!b.removed);
    const workCount=(arr,state)=>arr.reduce((n,b)=>n+(b.workers||[]).filter(v=>v.state===state).length,0);
    const loose=(kind)=>groundLots.filter(l=>l.kind===kind&&!l.worker).reduce((a,l)=>a+(l.amount||0),0);
    return {
      t:+gameTime.toFixed(1),
      food:+(resources.food||0).toFixed(2),
      raw:+totalGrain().toFixed(2),
      foodCap:foodCap(),
      hallWorkers:hall?(hall.workers||[]).length:0,
      hallWorking:workCount([hall],'working'),
      millWorkers:mills.reduce((n,b)=>n+(b.workers||[]).length,0),
      millWorking:workCount(mills,'working'),
      woodWorkers:wc.reduce((n,b)=>n+(b.workers||[]).length,0),
      woodWorking:workCount(wc,'working'),
      buckets:laborBuckets(),
      foodLoose:+loose('food').toFixed(1),
      rawLoose:+loose('rawGrain').toFixed(1),
      rejected:globalThis.__foodStats.rejected,
      added:globalThis.__foodStats.added,
      delivered:+(deliveries.food||0).toFixed(2),
    };
  },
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
globalThis.__foodStats={added:0,rejected:0};
const __origFoodAdd=p2.food.add.bind(p2.food);
p2.food.add=function(kind,amount,...rest){
  const gain=__origFoodAdd(kind,amount,...rest);
  globalThis.__foodStats.added+=gain;
  globalThis.__foodStats.rejected+=Math.max(0,(amount||0)-gain);
  return gain;
};
// 历史对照：保留改动前“积压=需求、占满空闲劳力”的旧公式，供 A 表/current 臂复算。
const __origDemand=function(input){
 const {pop,food,raw,idleReady,activeCrew}=input;
 const annualNeed=pop*GRAIN_PROCESS.annualFoodPerPop;
 const foodGap=Math.max(0,annualNeed-food);
 const rawBatches=Math.floor(raw/GRAIN_PROCESS.handBatch);
 const gapBatches=Math.ceil(foodGap/GRAIN_PROCESS.handBatch);
 const backlogBatches=Math.max(0,Math.floor((raw-GRAIN_PROCESS.backlogRaw)/GRAIN_PROCESS.handBatch));
 const demandBatches=Math.max(gapBatches,backlogBatches);
 const labor=activeCrew+idleReady;
 let desired=0,reason='no-demand';
 if(rawBatches>0&&demandBatches>0){desired=Math.min(labor,rawBatches,demandBatches);reason=foodGap>0?'food-gap':backlogBatches>0?'raw-backlog':'no-demand';}
 return {annualNeed,foodGap,rawBatches,gapBatches,backlogBatches,demandBatches,labor,desired,reason};
};
// rule: 'current' | 'gate' | 'rate'；参数只影响注入函数。
globalThis.__setRule=function(name,params){
  const p=Object.assign({
    urgentT:120,      // gate：覆盖时间低于该秒数视为紧急
    targetT:180,     // gate/rate：目标覆盖秒数
    routineCrew:1,   // gate：覆盖充足时常规积压最多几人
    catchSeconds:60, // rate：把缺口补齐允许的加工窗口（秒）
    routine:'fixed', // gate：'fixed'=routineCrew 固定人数；'steady'=按消耗吞吐；rate：'zero'=达标后0人
    waterAware:false,// rate：是否扣除水磨吞吐（实验性，不接生产契约）
  },params||{});
  const HB=GRAIN_PROCESS.handBatch, HC=GRAIN_PROCESS.handCycle;
  const BR=GRAIN_PROCESS.backlogRaw, AN=GRAIN_PROCESS.annualFoodPerPop;
  const rateOf=(pop,winter)=>pop*(winter?0.035:0.018);
  function parts(input){
    const pop=input.pop, food=input.food||0, raw=input.raw||0;
    const idleReady=input.idleReady||0, activeCrew=input.activeCrew||0;
    const winter=input.winter===true||seasonIndex===3;
    const annualNeed=pop*AN;
    const foodGap=Math.max(0,annualNeed-food);
    const rawBatches=Math.floor(raw/HB);
    const gapBatches=Math.ceil(foodGap/HB);
    const backlogBatches=Math.max(0,Math.floor((raw-BR)/HB));
    const rate=rateOf(pop,winter);
    const T=food/Math.max(rate,1e-9);
    const labor=activeCrew+idleReady;
    return {pop,food,raw,winter,annualNeed,foodGap,rawBatches,gapBatches,backlogBatches,rate,T,labor};
  }
  function finish(d,demandBatches,urgent,reason){
    let desired=0;
    if(d.rawBatches>0&&demandBatches>0){
      desired=Math.min(d.labor,d.rawBatches,demandBatches);
    }else{
      reason='no-demand'; // 与源码一致：无原料/无需求批次时 reason 不落紧急标签
    }
    return Object.assign({},d,{demandBatches,desired,urgent,reason,rule:name});
  }
  if(name==='current'){
    handmillDemand=function(input){
      const d=parts(input);
      const demandBatches=Math.max(d.gapBatches,d.backlogBatches);
      const urgent=d.foodGap>0;
      const reason=d.foodGap>0?'food-gap':(d.backlogBatches>0?'raw-backlog':'no-demand');
      return finish(d,demandBatches,urgent,reason);
    };
  }else if(name==='gate'){
    // 覆盖门：T<urgentT 时按年缺口/覆盖缺口/积压全力并行；覆盖充足时积压只给
    // routineCrew 人（数字）或按消耗吞吐的稳态人数（'steady'），且仍受积压线批次约束。
    handmillDemand=function(input){
      const d=parts(input);
      const targetFood=d.rate*p.urgentT;
      const coverageBatches=Math.ceil(Math.max(0,targetFood-d.food)/HB);
      const urgent=d.T<p.urgentT;
      const steadyCrew=Math.ceil(d.rate/(HB/HC));
      const routineHead=p.routine==='steady'?steadyCrew:Math.max(1,p.routineCrew||1);
      let demandBatches,reason;
      if(urgent){
        demandBatches=Math.max(coverageBatches,d.gapBatches,d.backlogBatches);
        reason=d.foodGap>0?'food-gap':(d.backlogBatches>0?'coverage-backlog':'coverage-gap');
      }else{
        demandBatches=Math.min(d.backlogBatches,routineHead);
        reason=d.backlogBatches>0?'backlog-capped':'no-demand';
      }
      d.coverageBatches=coverageBatches;
      d.steadyCrew=steadyCrew;
      return finish(d,demandBatches,urgent,reason);
    };
  }else if(name==='rate'){
    // 吞吐速率：目标覆盖内的消耗+补缺口速率，换算成手磨人数；达标后只保留消耗吞吐。
    handmillDemand=function(input){
      const d=parts(input);
      const q=HB/HC;
      const targetFood=d.rate*p.targetT;
      let waterRate=0;
      if(p.waterAware){
        for(const m of workingMills()){
          waterRate+=(m.workers?m.workers.length:0)*(GRAIN_PROCESS.waterBatch/GRAIN_PROCESS.waterCycle);
        }
      }
      let workers,urgent,reason;
      if(d.food<targetFood){
        const deficit=targetFood-d.food;
        const needRate=Math.max(0,d.rate-waterRate)+deficit/p.catchSeconds;
        workers=Math.ceil(needRate/q);
        urgent=true;
        reason='catch-up-rate';
      }else{
        workers=p.routine==='zero'?0:Math.ceil(Math.max(0,d.rate-waterRate)/q);
        urgent=false;
        reason=workers>0?'steady-rate':'no-demand';
      }
      return finish(d,workers,urgent,reason);
    };
  }else{
    throw new Error('unknown rule '+name);
  }
  handmillPlan.nextAt=-99;handmillPlan.target=0;handmillPlan.last=null;
  return true;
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
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'r10-converge-handmill.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- A. 纯需求函数表 ----------
function sectionA() {
  const s = boot();
  const pops = [5, 25, 50];
  const foods = [0, 20, 50, 100, 200];
  const raws = [0, 24, 60, 240];
  const rows = [];
  for (const pop of pops) for (const food of foods) for (const raw of raws) {
    const input = { pop, food, raw, idleReady: pop, activeCrew: 0 };
    const cur = s.origDemand(input);
    s.setRule('gate', { urgentT: 120, targetT: 180, routineCrew: 1 });
    const gate = s.handmillDemand(input);
    s.setRule('rate', { targetT: 180, catchSeconds: 60, routine: 'steady' });
    const rate = s.handmillDemand(input);
    rows.push({ pop, food, raw, T: food / (pop * 0.018), annual: cur.annualNeed, foodGap: cur.foodGap, gap: cur.gapBatches, back: cur.backlogBatches, cur: cur.desired, gate: gate.desired, rate: rate.desired, curReason: cur.reason, gateReason: gate.reason, rateReason: rate.reason });
  }
  console.log('\n==== A. 纯需求表（非冬；idleReady=pop, activeCrew=0；单位：口粮/原粮/秒）====');
  console.log('pop F  R   T_food(s) annual gap back | cur gate rate | reason(cur/gate/rate)');
  for (const r of rows) {
    const mark = r.pop === 5 && r.food === 100 && r.raw === 240 ? '  <== 审查用例' : '';
    console.log(
      `${String(r.pop).padStart(2)} ${String(r.food).padStart(3)} ${String(r.raw).padStart(3)} ` +
      `${String(r.T.toFixed(0)).padStart(7)} ${String(r.annual.toFixed(1)).padStart(6)} ` +
      `${String(r.gap).padStart(3)} ${String(r.back).padStart(3)} | ` +
      `${String(r.cur).padStart(3)} ${String(r.gate).padStart(4)} ${String(r.rate).padStart(4)} | ` +
      `${r.curReason}/${r.gateReason}/${r.rateReason}${mark}`
    );
  }
  const key = rows.find(r => r.pop === 5 && r.food === 100 && r.raw === 240);
  console.log('\n关键断言 F=100,R=240,pop=5:');
  console.log('  T_food =', key.T.toFixed(1), 's（非冬 .018/人/s）；annualNeed=', key.annual.toFixed(2),
    'foodGap=', key.foodGap.toFixed(2), 'gapBatches=', key.gap, 'backlogBatches=', key.back);
  console.log('  当前 desired =', key.cur, '（审查称 5）；gate=', key.gate, '；rate=', key.rate);
  if (key.cur !== 5 || key.back !== 108) throw new Error('当前公式复算与审查描述不符');
  // 覆盖时间阈值边界（非冬）：5 人 .09/s。
  const t90 = 90 * 5 * 0.018, t120 = 120 * 5 * 0.018, t180 = 180 * 5 * 0.018;
  console.log('  5 人覆盖阈值对应口粮：90s=', t90.toFixed(1), '120s=', t120.toFixed(1), '180s=', t180.toFixed(1));
  const q = 2 / 12;
  console.log('  按消耗吞吐的稳态手磨人数 ceil(pop*r/(2/12))（非冬/冬）：');
  for (const pop of [5, 10, 25, 50]) {
    console.log(`    pop${pop}: 非冬 ${Math.ceil(pop * 0.018 / q)} 人，冬季 ${Math.ceil(pop * 0.035 / q)} 人`);
  }
  return rows;
}

// ---------- 真实仿真 ----------
function setupWorld({ pop = 5, food = 100, raw = 240, mill = false, woodcutters = 0, granaries = 4, winter = false }) {
  const s = boot();
  s.resources.wood = 3000; s.resources.stone = 3000; s.resources.firewood = 300;
  s.resources.autoFarm = false;
  s.resources.rawGrain = raw;
  s.resources.food = food;
  for (const b of s.buildings) {
    if (['lumber', 'plot', 'farm', 'woodcutter', 'gather', 'mine', 'blacksmith', 'stonePit', 'hunter', 'tailor', 'market', 'tradingPost', 'school'].includes(b.type)) b.active = false;
  }
  if (mill) {
    const spot = s.findSpot('mill', true);
    if (spot) s.seedBuild('mill', spot[0], spot[1]);
  }
  for (let i = 0; i < granaries; i++) {
    const spot = s.findSpot('granary');
    if (spot) s.seedBuild('granary', spot[0], spot[1]);
  }
  for (let i = 0; i < woodcutters; i++) {
    const spot = s.findSpot('woodcutter');
    if (spot) s.seedBuild('woodcutter', spot[0], spot[1]);
  }
  while (s.villagers.length < pop) s.spawnVillager();
  for (const v of s.villagers) { v.readyAt = 0; v.state = 'idle'; v.job = null; v.lot = null; v.wait = 0; }
  if (winter) s.setSeason(true);
  return s;
}

function runSim(cfg, rule, params = {}, seconds = 150) {
  const s = setupWorld(cfg);
  const injected = rule === 'gate1' ? 'gate' : rule;
  s.setRule(injected, params);
  const dt = 0.05;
  const n = Math.round(seconds / dt);
  const samples = [];
  const max = { hall: 0, mill: 0, wood: 0, idle: 0, working: 0 };
  let idleSum = 0, workSum = 0, count = 0;
  for (let i = 0; i < n; i++) {
    s.stepWorld(dt);
    if (i % 200 === 0) {
      const snap = s.snapshot();
      samples.push(snap);
      max.hall = Math.max(max.hall, snap.hallWorkers);
      max.mill = Math.max(max.mill, snap.millWorkers);
      max.wood = Math.max(max.wood, snap.woodWorkers);
      max.idle = Math.max(max.idle, snap.buckets.idle);
      max.working = Math.max(max.working, snap.buckets.working);
      idleSum += snap.buckets.idle; workSum += snap.buckets.working; count++;
    }
  }
  const end = s.snapshot();
  const drops = { ...s.drops };
  const last = s.lastDemand;
  return {
    cfg, rule, params, seconds,
    end,
    max,
    avgIdle: +(idleSum / count).toFixed(2),
    avgWorking: +(workSum / count).toFixed(2),
    drops,
    lastReason: last?.reason,
    lastDesired: last?.desired,
    lastT: last?.T != null ? +last.T.toFixed(0) : null,
    samples,
  };
}

function printRun(r) {
  const e = r.end;
  const tag = r.rule.startsWith('gate')
    ? ('gate:' + (r.params.routine === 'steady' ? 'steady' : 'fixed' + (r.params.routineCrew ?? 1)))
    : r.rule;
  console.log(
    `  [${tag}${r.params.waterAware ? '+water' : ''}] ` +
    `peakHall=${r.max.hall} avgHallWork=${r.samples.reduce((a, x) => a + x.hallWorking, 0) / Math.max(1, r.samples.length) | 0}` +
    ` peakMill=${r.max.mill} peakWood=${r.max.wood} avgIdle=${r.avgIdle} avgWork=${r.avgWorking} | ` +
    `food ${r.cfg.food}->${e.food} raw ${r.cfg.raw}->${e.raw} delivered=${e.delivered} ` +
    `hallDrop=${r.drops.hall} millDrop=${r.drops.mill} rejectFood=${e.rejected} ` +
    `foodLoose=${e.foodLoose} rawLoose=${e.rawLoose} | last=${r.lastReason}/${r.lastDesired}(T${r.lastT})`
  );
}

function sectionB() {
  console.log('\n==== B. 真实无头仿真（150s；granaries=4；无竞争岗位/水磨时为纯手磨对照）====');
  const scenarios = [
    { id: 'i 充足口粮+积压', pop: 5, food: 100, raw: 240 },
    { id: 'ii 低口粮+积压', pop: 5, food: 10, raw: 240 },
    { id: 'iii 10人粮40原粮120', pop: 10, food: 40, raw: 120 },
    { id: 'iv 25人粮200原粮500', pop: 25, food: 200, raw: 500 },
    { id: 'v 秋收峰值低粮大积压', pop: 25, food: 40, raw: 800 },
  ];
  const rules = [
    ['current', {}],
    ['gate1', { urgentT: 120, routineCrew: 1 }],
    ['gate', { urgentT: 120, routine: 'steady' }],
    ['rate', { targetT: 180, catchSeconds: 60, routine: 'steady' }],
  ];
  const all = [];
  for (const sc of scenarios) {
    console.log(`\n-- ${sc.id}（pop=${sc.pop}, F=${sc.food}, R=${sc.raw}）--`);
    for (const [rule, params] of rules) {
      const r = runSim(sc, rule, params, 150);
      all.push(r);
      printRun(r);
    }
  }
  return all;
}

function sectionC() {
  console.log('\n==== C. 专项边界 ====');

  // C1 竞争岗位：2 个劈柴场（各 1 岗）。当前规则可能把空闲劳力全吸到议事厅。
  console.log('\n-- C1 竞争岗位：5人/粮100/原粮240 + 2劈柴场（150s）--');
  for (const [rule, params] of [['current', {}], ['gate', { urgentT: 120, routine: 'steady' }], ['rate', { targetT: 180, catchSeconds: 60 }]]) {
    const r = runSim({ pop: 5, food: 100, raw: 240, woodcutters: 2 }, rule, params, 150);
    printRun(r);
  }

  // C2 水磨并行：低粮与积压两案，水磨在岗且手磨不被取消。
  console.log('\n-- C2 水磨并行（180s，mill=true）--');
  for (const sc of [
    { id: '低粮', pop: 5, food: 10, raw: 240 },
    { id: '积压25人', pop: 25, food: 200, raw: 500 },
  ]) {
    console.log(`  ${sc.id}:`);
    for (const [rule, params] of [['current', {}], ['gate', { urgentT: 120, routine: 'steady' }], ['rate', { targetT: 180, catchSeconds: 60, waterAware: true }]]) {
      const r = runSim({ ...sc, mill: true, granaries: 5 }, rule, params, 180);
      printRun(r);
    }
  }

  // C3 食物上限：1 粮仓（cap=270+120=390），开局贴近上限 + 大原粮。
  console.log('\n-- C3 食物仓储上限（1粮仓 cap=390；F=380,R=240,150s）--');
  for (const [rule, params] of [['current', {}], ['gate', { urgentT: 120, routine: 'steady' }]]) {
    const r = runSim({ pop: 5, food: 380, raw: 240, granaries: 1 }, rule, params, 150);
    printRun(r);
  }

  // C3b 极端零口粮：成品堆积在地面、搬运链饱和（与需求公式无关的既有物流边界）。
  console.log('\n-- C3b 零口粮退化边界（25人/F=0/R=800，120s）--');
  for (const [rule, params] of [['current', {}], ['gate', { urgentT: 120, routine: 'steady' }]]) {
    const r = runSim({ pop: 25, food: 0, raw: 800 }, rule, params, 120);
    printRun(r);
  }

  // C4 冬季消耗率实测：无原粮、不加工，60s 口粮下降应≈pop*0.035*60。
  console.log('\n-- C4 冬季消耗率实测（5人，F=100，R=0，60s，冻结在冬季）--');
  {
    const s = setupWorld({ pop: 5, food: 100, raw: 0, winter: true });
    s.setRule('gate', {});
    const before = s.resources.food;
    const dt = 0.05;
    for (let i = 0; i < Math.round(60 / dt); i++) s.stepWorld(dt);
    const after = s.resources.food;
    console.log(`  food ${before.toFixed(2)} -> ${after.toFixed(2)}，消耗 ${(before - after).toFixed(2)}；理论 ${(5 * 0.035 * 60).toFixed(2)}`);
    if (!approx(before - after, 5 * 0.035 * 60, 0.5)) throw new Error('冬季消耗率与 .035 不符');
  }
  // 非冬对照。
  {
    const s = setupWorld({ pop: 5, food: 100, raw: 0 });
    s.setRule('gate', {});
    const before = s.resources.food;
    const dt = 0.05;
    for (let i = 0; i < Math.round(60 / dt); i++) s.stepWorld(dt);
    const after = s.resources.food;
    console.log(`  非冬 food ${before.toFixed(2)} -> ${after.toFixed(2)}，消耗 ${(before - after).toFixed(2)}；理论 ${(5 * 0.018 * 60).toFixed(2)}`);
  }

  // C4b 中等人口缺粮：10人/F15/R200，覆盖时间约83s，gate 应在紧急窗内多人并行补粮。
  console.log('\n-- C4b 10人低粮紧急并行（F15,R200,120s）--');
  for (const [rule, params] of [['current', {}], ['gate', { urgentT: 120, routine: 'steady' }]]) {
    const r = runSim({ pop: 10, food: 15, raw: 200 }, rule, params, 120);
    printRun(r);
  }

  // C4c 冬季紧急：冻结在冬季（80s 不换季），25人/F80/R500，T≈91s。
  console.log('\n-- C4c 冬季缺粮（25人/F80/R500，80s，冬季率 .035）--');
  for (const [rule, params] of [['current', {}], ['gate', { urgentT: 120, routine: 'steady' }]]) {
    const r = runSim({ pop: 25, food: 80, raw: 500, winter: true }, rule, params, 80);
    printRun(r);
  }

  // C5 候选参数极小敏感性（纯函数，不跑世界）：gate routineCrew=2、urgentT=90/180。
  console.log('\n-- C5 gate 参数小敏感性（F=100,R=240,pop=5 与 pop25/F200/R500）--');
  const s = boot();
  for (const [pop, food, raw] of [[5, 100, 240], [25, 200, 500], [10, 40, 120]]) {
    for (const urgentT of [90, 120, 180]) {
      for (const routineCrew of [1, 2]) {
        s.setRule('gate', { urgentT, targetT: 180, routineCrew });
        const d = s.handmillDemand({ pop, food, raw, idleReady: pop, activeCrew: 0 });
        console.log(`  pop${pop} F${food} R${raw} urgentT=${urgentT} crew=${routineCrew} -> desired=${d.desired} T=${d.T.toFixed(0)} urgent=${d.urgent} reason=${d.reason}`);
      }
    }
  }
}

const rowsA = sectionA();
sectionB();
sectionC();
console.log('\nR10 converge handmill probe done.');
