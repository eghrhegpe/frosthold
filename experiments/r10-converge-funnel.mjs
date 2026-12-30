// R10 收敛漏斗：25 人 scaled/mill 场景的真实粮食漏斗 + 减员链路插桩。
// 只读仿真：不修改 src/、不修改既有测试、不写任何文件；所有统计来自事件回调与逐 tick 采样。
//
// 运行（先构建，sim.mjs 读取根目录 frosthold-threejs.html）：
//   node build.mjs
//   node experiments/r10-converge-funnel.mjs
// 可选：
//   node experiments/r10-converge-funnel.mjs --seeds 719,101,202 --duration 360
//   node experiments/r10-converge-funnel.mjs --arms          # 额外夹具对照（劈柴场/第二水磨/无狼袭）
//   node experiments/r10-converge-funnel.mjs --year2         # 默认种子延长到 720s（明确标注为第二年观测）
//
// 口径说明：
// - 播种/收获/加工产量按 dropGoods/sowBed 真实事件统计；“入库”按 finishLot 的 deliveries 增量。
// - 原粮地面滞留含被居民认领/在途的 lot（lot.worker 存在），磨内另计 millGrain，送往水磨的地面 lot 带 l.mill。
// - 口粮消耗以 p2.food.consume 实际扣减（took）为准；reason 由 50-world-step 调用点传入。
// - 减员只可能来自 p2.wellbeing.declineStep -> removeLastVillager（2026-12 代码核实：无饥饿死亡/主动离开分支）。
import {boot, setup} from './balance/sim.mjs';

const DT = 0.5;
const SEASON_NAMES = ['春', '夏', '秋', '冬'];
const LABOR_CATS = [
  ['sowWork', '播种作业'],
  ['harvestWork', '收割作业'],
  ['fieldOther', '其他农事'],
  ['haulRaw', '搬运原粮'],
  ['haulFood', '搬运口粮'],
  ['haulOther', '搬运其他物资'],
  ['waterWork', '水磨作业'],
  ['handWork', '手磨作业'],
  ['walk', '赴岗/空程行走'],
  ['idle', '空闲'],
  ['settling', '安置/未成年'],
  ['other', '其他状态'],
];

function f1(n) { return Number.isFinite(n) ? n.toFixed(1) : 'n/a'; }
function f2(n) { return Number.isFinite(n) ? n.toFixed(2) : 'n/a'; }
function f3(n) { return Number.isFinite(n) ? n.toFixed(3) : 'n/a'; }
function sum(arr, fn) { return arr.reduce((a, x) => a + fn(x), 0); }

function classifyVillager(v, s) {
  if (!s.readyWorker(v)) return 'settling';
  const kind = v.carry || v.lot?.kind;
  if (kind) {
    if (kind === 'rawGrain') return 'haulRaw';
    if (kind === 'food' || kind === 'hunter') return 'haulFood';
    return 'haulOther';
  }
  if (v.state === 'working') {
    const t = v.job?.type;
    if (t === 'plot' || t === 'farm') {
      if (s.season === 0) return 'sowWork';
      if (s.season === 2) return 'harvestWork';
      return 'fieldOther';
    }
    if (t === 'mill') return 'waterWork';
    if (t === 'hall') return 'handWork';
    return 'other';
  }
  if (['toPickup', 'toWork', 'toBuild', 'toSupply', 'toSite', 'toRock', 'return'].includes(v.state)) return 'walk';
  if (v.state === 'idle') return 'idle';
  return 'other';
}

function buildingCounts(s) {
  const c = {};
  for (const b of s.buildings) c[b.type] = (c[b.type] || 0) + 1;
  return c;
}

function housingSnapshot(s) {
  const houses = s.buildings.filter(b => b.type === 'house' && b.progress >= 1);
  const halls = s.buildings.filter(b => b.type === 'hall' && b.progress >= 1);
  const beds = houses.length * 3 + halls.length * 5;
  const occupied = houses.reduce((n, b) => n + (b.occupants || 0), 0)
    + halls.reduce((n, b) => n + (b.occupants || 0), 0);
  return { houses: houses.length, halls: halls.length, beds, occupied };
}

function grainBreakdown(s) {
  let rawGround = 0, rawCarried = 0, rawToMill = 0, rawUnclaimed = 0;
  let foodGround = 0, foodCarried = 0, foodUnclaimed = 0, hunterGround = 0;
  for (const l of s.groundLots) {
    if (l.kind === 'rawGrain') {
      rawGround += l.amount;
      if (l.worker?.carry) rawCarried += l.amount;
      if (l.mill) rawToMill += l.amount;
      if (!l.worker) rawUnclaimed += l.amount;
    } else if (l.kind === 'food' || l.kind === 'hunter') {
      if (l.kind === 'hunter') hunterGround += l.amount;
      foodGround += l.amount;
      if (l.worker?.carry) foodCarried += l.amount;
      if (!l.worker) foodUnclaimed += l.amount;
    }
  }
  let millInner = 0;
  for (const b of s.buildings) if (b.type === 'mill') millInner += b.millGrain || 0;
  return { rawGround, rawCarried, rawToMill, rawUnclaimed, foodGround, foodCarried, foodUnclaimed, hunterGround, millInner };
}

function nutritionAvg(s) {
  const r = s.resources.nutritionRate || {};
  const vals = ['grain', 'vegetable', 'protein', 'fruit'].map(k => Number(r[k]) || 0);
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function runOne({ seed = 719, duration = 360, label = '', option = 'mill', extra = null, reserveFood = null }) {
  const s = boot({ factor: null });
  // 种子必须在 setup 之前设置：setup 放置/出生会推进游戏 LCG（00-scene.js 的 seed）。
  // 不能把 seed 再传给 setup——setup 末尾会把 seed 重置回传入值，丢掉 setup 期间的随机流。
  if (seed !== 719) s.seed = seed;
  setup(s, { scene: 'scaled', n: 25, option, reserveFood });
  if (extra) extra(s);

  const initial = {
    time: 0,
    pop: s.villagers.length,
    food: s.resources.food,
    foodTypes: { ...(s.resources.foodTypes || {}) },
    rawGrain: s.resources.rawGrain || 0,
    firewood: s.resources.firewood ?? 0,
    wood: s.resources.wood || 0,
    tools: s.resources.tools ?? 0,
    health: s.resources.health,
    happiness: s.resources.happiness,
    nutrition: nutritionAvg(s),
    buildings: buildingCounts(s),
    housing: housingSnapshot(s),
    popCap: s.popCap(),
    autoFarm: s.resources.autoFarm,
    peopleEnabled: s.p2.peopleEnabled?.(),
    familyEnabled: s.p2.family?.enabled?.(),
    toolPosts: s.p2.tools?.posts?.(),
    toolMult: s.p2.tools?.mult?.(),
    heatRate: s.p2.housingHeat?.rate?.(),
  };

  const ev = {
    sowTimes: [],
    rawDrops: [],          // 田间原粮产出事件
    foodDrops: [],         // 水磨/手磨成品事件
    frostLost: 0,
    frostAt: null,
    consume: { requested: 0, actual: 0, byReason: {} },
    deliveriesStart: { food: s.deliveries.food || 0, rawGrain: s.deliveries.rawGrain || 0 },
    deliveries: { food: 0, rawGrain: 0 },
    removals: [],
    foodZeroIntervals: [],
    foodZeroSec: 0,
    nutLowHalfSec: 0,
    nutLowQuarterSec: 0,
    healthLowSec: 0,
    happyLowSec: 0,
    events: [],
    labor: [0, 1, 2, 3].map(() => Object.fromEntries(LABOR_CATS.map(([k]) => [k, 0]))),
    timeline: [],
    farmSamples: [],
    peaks: {
      rawGround: 0, rawUnclaimed: 0, rawToMill: 0, millInner: 0,
      foodGround: 0, foodUnclaimed: 0, foodCarried: 0,
    },
  };

  // 消耗插桩：先抓住 17-causal-ledger 包装（支持 reason），observe 会再包一层但不透传
  // reason，因此最终外层直接调用 ledgerConsume，既统计原因又保留 raid 等事件日志。
  const ledgerConsume = s.p2.food.consume;
  // 事件插桩：播种 / 落地 / 霜害。
  s.observe({
    sow() { ev.sowTimes.push(+s.time.toFixed(2)); },
    drop(v, b, kind, amount) {
      const t = +s.time.toFixed(2);
      if (kind === 'rawGrain' && b && (b.type === 'plot' || b.type === 'farm')) {
        ev.rawDrops.push({ t, amount: +(amount || 0), x: b.x, z: b.z });
      }
      if (kind === 'food' && b && (b.type === 'mill' || b.type === 'hall')) {
        ev.foodDrops.push({ t, amount: +(amount || 0), where: b.type, x: b.x, z: b.z });
      }
    },
    frost(n) { ev.frostLost += n; ev.frostAt = +s.time.toFixed(2); },
    consume() { /* 实际扣减在下方外层包装按 reason 统计 */ },
  });

  // 消耗插桩（最终外层；reason 透传给 17 的事件账本）。
  s.p2.food.consume = (amt, reason) => {
    const took = ledgerConsume(amt, reason);
    ev.consume.requested += amt;
    ev.consume.actual += took;
    const k = reason || 'other';
    ev.consume.byReason[k] = (ev.consume.byReason[k] || 0) + took;
    return took;
  };

  // 减员插桩：health<=25 持续 40s 后 removeLastVillager（15-p2-wellbeing.js）。
  const declineStep = s.p2.wellbeing.declineStep;
  s.p2.wellbeing.declineStep = (dt) => {
    const before = s.villagers.length;
    const out = declineStep.call(s.p2.wellbeing, dt);
    const after = s.villagers.length;
    if (after < before) {
      const g = grainBreakdown(s);
      const h = housingSnapshot(s);
      const nut = nutritionAvg(s);
      const zero = ev.foodZeroIntervals.at(-1);
      ev.removals.push({
        t: +s.time.toFixed(1),
        season: s.season,
        seasonTime: +(s.time % 90).toFixed(1),
        popBefore: before, popAfter: after,
        food: +(s.resources.food || 0).toFixed(2),
        rawStored: +s.totalGrain().toFixed(2),
        rawGround: +g.rawGround.toFixed(2),
        foodGround: +g.foodGround.toFixed(2),
        firewood: +(s.resources.firewood ?? 0).toFixed(2),
        health: +(s.resources.health ?? 0).toFixed(1),
        happiness: +(s.resources.happiness ?? 0).toFixed(1),
        nutrition: +nut.toFixed(3),
        houses: h.houses, beds: h.beds, occupied: h.occupied,
        heatRate: +(s.p2.housingHeat?.rate?.() || 0).toFixed(3),
        lastBreach: s.resources.lastBreachAt ?? null,
        sinceFoodZero: zero && zero.end == null ? +(s.time - zero.start).toFixed(1) : null,
      });
    }
    return out;
  };

  // 事件日志镜像（eventLog 有长度上限，移位时重置游标）。
  let logLen = (s.resources.eventLog || []).length;
  function mirrorLog() {
    const log = s.resources.eventLog || [];
    if (log.length < logLen) logLen = 0;
    for (let i = logLen; i < log.length; i++) {
      const e = log[i];
      if (['food_empty', 'food_short', 'food_low', 'villager_left', 'villager_grew',
        'raid_breach', 'winter_start', 'firewood_empty_winter', 'health_critical'].includes(e.type)) {
        ev.events.push({ t: e.t, type: e.type, cause: e.cause, pop: e.pop, food: e.food, firewood: e.firewood, health: e.health });
      }
    }
    logLen = log.length;
  }

  let zeroStart = null;
  let lastTimelineT = 0;
  for (let t = 0; t < duration; t += DT) {
    s.stepWorld(DT);
    const now = s.time;
    const season = s.season;

    // 劳动力人秒（按当前季节）。
    for (const v of s.villagers) {
      const cat = classifyVillager(v, s);
      ev.labor[season][cat] += DT;
    }

    // 库存/地面/磨内峰值与零粮区间。
    const g = grainBreakdown(s);
    ev.peaks.rawGround = Math.max(ev.peaks.rawGround, g.rawGround);
    ev.peaks.rawUnclaimed = Math.max(ev.peaks.rawUnclaimed, g.rawUnclaimed);
    ev.peaks.rawToMill = Math.max(ev.peaks.rawToMill, g.rawToMill);
    ev.peaks.millInner = Math.max(ev.peaks.millInner, g.millInner);
    ev.peaks.foodGround = Math.max(ev.peaks.foodGround, g.foodGround);
    ev.peaks.foodUnclaimed = Math.max(ev.peaks.foodUnclaimed, g.foodUnclaimed);
    ev.peaks.foodCarried = Math.max(ev.peaks.foodCarried, g.foodCarried);

    const food = s.resources.food || 0;
    if (food <= 1e-9) {
      ev.foodZeroSec += DT;
      if (zeroStart == null) zeroStart = now;
    } else if (zeroStart != null) {
      ev.foodZeroIntervals.push({ start: +zeroStart.toFixed(1), end: +now.toFixed(1), dur: +(now - zeroStart).toFixed(1) });
      zeroStart = null;
    }
    const nut = nutritionAvg(s);
    if (nut < 0.5) ev.nutLowHalfSec += DT;
    if (nut < 0.25) ev.nutLowQuarterSec += DT;
    if ((s.resources.health ?? 85) <= 25) ev.healthLowSec += DT;
    if ((s.resources.happiness ?? 85) < 30) ev.happyLowSec += DT;

    // 交付增量。
    ev.deliveries.food = (s.deliveries.food || 0) - ev.deliveriesStart.food;
    ev.deliveries.rawGrain = (s.deliveries.rawGrain || 0) - ev.deliveriesStart.rawGrain;

    mirrorLog();

    // 春季每 10s 记录田区编制（按 group head，避免按成员重复求和）/在岗作业/已播。
    if (season === 0 && Math.abs(now - Math.round(now)) < 1e-9 && Math.round(now) % 10 === 0) {
      const plots = s.buildings.filter(b => b.type === 'plot' && b.progress >= 1);
      const heads = plots.filter(b => !b.region || b.region[0] === b);
      ev.farmSamples.push({
        t: Math.round(now),
        groups: heads.length,
        cap: heads.reduce((n, b) => n + (b.staffLimit ?? 0), 0),
        plotJobs: s.villagers.filter(v => v.job?.type === 'plot' || v.job?.type === 'farm').length,
        sown: plots.reduce((n, b) => n + (b.sown || []).filter(Boolean).length, 0),
      });
    }

    // 每 30s 一条时间线。
    if (now - lastTimelineT >= 30 - 1e-6) {
      lastTimelineT = Math.floor(now / 30) * 30;
      const h = housingSnapshot(s);
      ev.timeline.push({
        t: +now.toFixed(0), season: SEASON_NAMES[season], pop: s.villagers.length,
        food: +food.toFixed(1), rawStored: +s.totalGrain().toFixed(1),
        rawGround: +g.rawGround.toFixed(1), rawToMill: +g.rawToMill.toFixed(1), millInner: +g.millInner.toFixed(1),
        foodGround: +g.foodGround.toFixed(1), firewood: +(s.resources.firewood ?? 0).toFixed(1),
        health: +(s.resources.health ?? 0).toFixed(0), happy: +(s.resources.happiness ?? 0).toFixed(0),
        nut: +nut.toFixed(2), occupied: h.occupied,
      });
    }
  }
  if (zeroStart != null) {
    ev.foodZeroIntervals.push({ start: +zeroStart.toFixed(1), end: null, dur: +(duration - zeroStart).toFixed(1) });
  }

  // 季末播种/收割盘点。
  let sownBeds = 0, sownAtSpringEnd = 0;
  for (const b of s.buildings) {
    if (b.type !== 'plot' && b.type !== 'farm') continue;
    const beds = b.sown || [];
    sownBeds += beds.filter(c => c).length;
  }
  // 春播完成数：事件口径。春窗为每年 [360y, 360y+90)（季节长 90s、一年 360s）。
  const springCount = (y) => ev.sowTimes.filter(t => t >= 360 * y && t < 360 * y + 90 + 1e-6).length;
  const years = Math.max(1, Math.ceil(duration / 360));
  const sownBySpring = Array.from({ length: years }, (_, y) => springCount(y));
  const sownInSpring = sownBySpring[0];
  const lastSow = ev.sowTimes.filter(t => t < 90 + 1e-6).at(-1) ?? null;

  const waterDrops = ev.foodDrops.filter(d => d.where === 'mill');
  const handDrops = ev.foodDrops.filter(d => d.where === 'hall');
  const harvestedBeds = ev.rawDrops.length;
  const rawProduced = sum(ev.rawDrops, d => d.amount);
  const waterOutput = sum(waterDrops, d => d.amount);
  const handOutput = sum(handDrops, d => d.amount);

  const endG = grainBreakdown(s);
  const endH = housingSnapshot(s);
  const end = {
    t: +s.time.toFixed(1),
    pop: s.villagers.length,
    food: +(s.resources.food || 0).toFixed(2),
    foodTypes: Object.fromEntries(Object.entries(s.resources.foodTypes || {}).map(([k, v]) => [k, +v.toFixed(2)])),
    rawStored: +s.totalGrain().toFixed(2),
    depotRaw: +(s.resources.rawGrain || 0).toFixed(2),
    rawGround: +endG.rawGround.toFixed(2),
    rawCarried: +endG.rawCarried.toFixed(2),
    rawToMill: +endG.rawToMill.toFixed(2),
    rawUnclaimed: +endG.rawUnclaimed.toFixed(2),
    millInner: +endG.millInner.toFixed(2),
    foodGround: +endG.foodGround.toFixed(2),
    foodCarried: +endG.foodCarried.toFixed(2),
    foodUnclaimed: +endG.foodUnclaimed.toFixed(2),
    firewood: +(s.resources.firewood ?? 0).toFixed(2),
    health: +(s.resources.health ?? 0).toFixed(2),
    happiness: +(s.resources.happiness ?? 0).toFixed(2),
    nutrition: +nutritionAvg(s).toFixed(3),
    sownBedsAtEnd: sownBeds,
    housing: endH,
    toolMult: s.p2.tools?.mult?.(),
    toolPosts: s.p2.tools?.posts?.(),
  };

  return { label, seed, duration, option, initial, ev, end,
    sownInSpring, sownBySpring, lastSow, harvestedBeds, rawProduced, waterOutput, handOutput,
    waterDrops, handDrops, firstHarvest: ev.rawDrops[0]?.t ?? null,
    lastHarvest: ev.rawDrops.at(-1)?.t ?? null,
  };
}

function printRun(r) {
  const { initial: i, end: e, ev } = r;
  console.log('='.repeat(92));
  console.log(`RUN ${r.label || 'baseline'} seed=${r.seed} duration=${r.duration}s option=${r.option}`);
  console.log('-'.repeat(92));
  console.log('【初始】', JSON.stringify({
    pop: i.pop, food: i.food, foodTypes: i.foodTypes, rawGrain: i.rawGrain, firewood: i.firewood,
    wood: i.wood, tools: i.tools, health: i.health, happiness: i.happiness, nutrition: f2(i.nutrition),
    buildings: i.buildings, housing: i.housing, popCap: i.popCap, autoFarm: i.autoFarm,
    peopleEnabled: i.peopleEnabled, familyEnabled: i.familyEnabled, toolPosts: i.toolPosts,
    toolMult: f2(i.toolMult), heatRate: f3(i.heatRate),
  }));

  console.log('\n【粮食漏斗（事件/库存口径）】');
  console.log(`  理论春播能力        45 畦 × 6 = 270.0 原粮（满工具 η=1、无霜害时）`);
  console.log(`  实际播种事件        ${r.sownBySpring.map((n, y) => `第${y + 1}年${n}畦`).join('，')}（每年春窗 90s）；` +
    `首年最后一次播种 t=${r.lastSow == null ? '—' : f1(r.lastSow)}；` +
    `期末仍在田的作物 ${e.sownBedsAtEnd} 畦`);
  if (ev.farmSamples.length) {
    console.log('  春播编制采样        ' + ev.farmSamples.map(x =>
      `t${x.t}:${x.groups}区限${x.cap}/在岗${x.plotJobs}/播${x.sown}`).join('  '));
  }
  console.log(`  霜害损失            ${ev.frostLost} 畦${ev.frostAt != null ? `（t=${f1(ev.frostAt)} 换季清作物）` : ''}`);
  console.log(`  收割事件/畦数       ${r.harvestedBeds} 畦；田间产出原粮 ${f2(r.rawProduced)}（每批=一畦）`);
  console.log(`  首/末收割时刻       t=${r.firstHarvest == null ? '—' : f1(r.firstHarvest)} ~ ${r.lastHarvest == null ? '—' : f1(r.lastHarvest)}`);
  console.log(`  原粮入库(交付)      ${f2(ev.deliveries.rawGrain)}（deliveries.rawGrain，不含直接送磨的 lot）`);
  console.log(`  期末原粮分布        仓内 ${e.rawStored}（中央 ${e.depotRaw}）｜地面 ${e.rawGround}（其中在途/被认领 ${e.rawCarried}，` +
    `待搬运 ${e.rawUnclaimed}，送往水磨 ${e.rawToMill}）｜磨内 ${e.millInner}`);
  console.log(`  水磨产出口粮        ${f2(r.waterOutput)}（${r.waterDrops.length} 批，每批 6）`);
  console.log(`  手磨产出口粮        ${f2(r.handOutput)}（${r.handDrops.length} 批，每批 2；无手磨建筑时为 0）`);
  console.log(`  口粮入库(交付)      ${f2(ev.deliveries.food)}（deliveries.food）`);
  console.log(`  期末口粮地面滞留    ${e.foodGround}（待搬运 ${e.foodUnclaimed}，被认领/在途 ${e.foodCarried}）；口粮库存 ${e.food}`);
  console.log(`  实际消耗口粮        ${f2(ev.consume.actual)}（请求 ${f2(ev.consume.requested)}），按原因 ` +
    JSON.stringify(Object.fromEntries(Object.entries(ev.consume.byReason).map(([k, v]) => [k, +v.toFixed(1)]))));
  console.log(`  断粮时长(food≈0)    ${f1(ev.foodZeroSec)}s；区间 ${JSON.stringify(ev.foodZeroIntervals.map(x => `${x.start}~${x.end ?? '…'}`))}`);
  console.log(`  营养不足时长        均值<0.5: ${f1(ev.nutLowHalfSec)}s；<0.25: ${f1(ev.nutLowQuarterSec)}s`);
  console.log(`  健康≤25 时长        ${f1(ev.healthLowSec)}s；幸福<30 时长 ${f1(ev.happyLowSec)}s`);
  console.log(`  期末健康/幸福/营养  ${e.health} / ${e.happiness} / ${e.nutrition}；木柴 ${e.firewood}；工具 η=${e.toolMult}`);

  console.log('\n【人口离开】');
  if (!ev.removals.length) console.log('  无减员。');
  for (const rm of ev.removals) {
    console.log(`  t=${rm.t} (${SEASON_NAMES[rm.season]}季 ${rm.seasonTime}s) ${rm.popBefore}→${rm.popAfter}；` +
      `粮 ${rm.food}（原粮仓 ${rm.rawStored}/地面 ${rm.rawGround}/口粮地 ${rm.foodGround}），柴 ${rm.firewood}，` +
      `健康 ${rm.health} 幸福 ${rm.happiness} 营养 ${rm.nutrition}；住房 ${rm.occupied}/${rm.beds}（${rm.houses} 栋），` +
      `供暖速率 ${rm.heatRate}/s${rm.sinceFoodZero != null ? `；距断粮开始 ${rm.sinceFoodZero}s` : ''}`);
  }

  console.log('\n【关键事件日志（边沿）】');
  if (!ev.events.length) console.log('  无。');
  for (const x of ev.events) {
    console.log(`  t=${x.t} ${x.type}/${x.cause} pop=${x.pop} food=${x.food} firewood=${x.firewood} health=${x.health}`);
  }

  console.log('\n【劳动力人秒（按季，分母=该季秒数×人数）】');
  const totalLabor = [0, 0, 0, 0];
  for (let q = 0; q < 4; q++) {
    const row = ev.labor[q];
    for (const [k] of LABOR_CATS) totalLabor[q] += row[k];
    const parts = LABOR_CATS.map(([k, label]) => `${label} ${f1(row[k])}`).join('｜');
    console.log(`  ${SEASON_NAMES[q]}季(${q * 90}~${q * 90 + 90}s, 合计${f1(totalLabor[q])}人秒): ${parts}`);
  }

  console.log('\n【峰值积压】');
  console.log(`  原粮地面 ${f1(ev.peaks.rawGround)}（待搬运 ${f1(ev.peaks.rawUnclaimed)}，在途入磨 ${f1(ev.peaks.rawToMill)}，磨内 ${f1(ev.peaks.millInner)}）；` +
    `口粮地面 ${f1(ev.peaks.foodGround)}（待搬运 ${f1(ev.peaks.foodUnclaimed)}，在途 ${f1(ev.peaks.foodCarried)}）`);

  console.log('\n【每 30s 时间线】');
  console.log('  t  季 pop food 原粮仓 地面原粮 入磨在途 磨内 口粮地 木柴 健康 幸福 营养 入住');
  for (const x of ev.timeline) {
    console.log(`  ${String(x.t).padStart(3)} ${x.season} ${String(x.pop).padStart(3)} ${String(x.food).padStart(6)} ` +
      `${String(x.rawStored).padStart(7)} ${String(x.rawGround).padStart(7)} ${String(x.rawToMill).padStart(7)} ` +
      `${String(x.millInner).padStart(6)} ${String(x.foodGround).padStart(6)} ${String(x.firewood).padStart(5)} ` +
      `${String(x.health).padStart(4)} ${String(x.happy).padStart(4)} ${String(x.nut).padStart(5)} ${x.occupied}`);
  }

  // 守恒核对。口粮分两本账：库存账（foodTypes：期初+入库=期末库存+实际消耗），
  // 产出账（水磨+手磨产量=入库+期末地面未运抵）。地面 lot 未入库，不进库存账。
  const rawIn = r.rawProduced;
  const rawOut = e.rawStored + e.rawGround + e.millInner + r.waterOutput + r.handOutput;
  const foodStockIn = i.food + ev.deliveries.food;
  const foodStockOut = e.food + ev.consume.actual;
  const foodMade = r.waterOutput + r.handOutput;
  const foodMadeOut = ev.deliveries.food + e.foodGround;
  console.log('\n【守恒核对】');
  console.log(`  原粮: 田间产出 ${f2(rawIn)} vs 仓 ${f2(e.rawStored)}+地面 ${f2(e.rawGround)}+磨内 ${f2(e.millInner)}` +
    `+已磨 ${f2(r.waterOutput + r.handOutput)} = ${f2(rawOut)}（差 ${f2(rawIn - rawOut)}）`);
  console.log(`  口粮库存: 期初 ${f2(i.food)}+入库 ${f2(ev.deliveries.food)} = ${f2(foodStockIn)} vs 期末库存 ${f2(e.food)}` +
    `+消耗 ${f2(ev.consume.actual)} = ${f2(foodStockOut)}（差 ${f2(foodStockIn - foodStockOut)}）`);
  console.log(`  口粮产出: 磨制 ${f2(foodMade)} vs 入库 ${f2(ev.deliveries.food)}+期末地面 ${f2(e.foodGround)}` +
    ` = ${f2(foodMadeOut)}（差 ${f2(foodMade - foodMadeOut)}；地面含在途/被认领）`);
}

function addWoodcutter(s) {
  // 实验夹具：在中心附近找一块合法草地，直接放置已完工劈柴场（seedBuild 不扣材料，与冒烟脚本一致）。
  for (let r = 2; r < 14; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = dx + .5, z = dz + .5;
      if (!s.canPlace('woodcutter', x, z, 0)) continue;
      const cells = s.footprintCells('woodcutter', x, z, 0);
      if (!cells.every(f => f.type === 'grass')) continue;
      s.seedBuild('woodcutter', x, z);
      return { x, z };
    }
  }
  return null;
}

function main() {
  const args = process.argv.slice(2);
  // 同时支持 `--seeds=719,101` 与 `--seeds 719,101`、`--duration 360` 两种写法。
  const opt = (name) => {
    const eq = args.find(a => a.startsWith(`--${name}=`));
    if (eq) return eq.split('=').slice(1).join('=');
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined;
  };
  const seedsArg = opt('seeds');
  const seeds = seedsArg ? seedsArg.split(',').map(Number) : [719, 101, 202];
  const duration = Number(opt('duration') || 360);
  const withArms = args.includes('--arms');
  const year2 = args.includes('--year2');

  const runs = [];
  for (const seed of seeds) runs.push(runOne({ seed, duration, label: `基线 ${seed}` }));

  if (withArms) {
    runs.push(runOne({
      seed: 719, duration, label: '夹具对照+劈柴场',
      extra: s => { const p = addWoodcutter(s); console.error(`[arm] woodcutter at`, p); },
    }));
    runs.push(runOne({ seed: 719, duration, label: '夹具对照+第二水磨', option: 'two' }));
    runs.push(runOne({ seed: 719, duration, label: '夹具对照+无狼袭', extra: s => { s.raid = Infinity; } }));
    runs.push(runOne({ seed: 719, duration, label: '夹具对照+初始口粮150', reserveFood: 150 }));
  }
  if (year2) {
    runs.push(runOne({ seed: 719, duration: 720, label: '第二年延伸 720s（仅观测，非主结论）' }));
  }

  for (const r of runs) printRun(r);

  // 紧凑汇总表，便于跨种子比较。
  console.log('='.repeat(92));
  console.log('【汇总】');
  console.log('label | seed | 播种 | 收割畦 | 田间原粮 | 水磨 | 手磨 | 口粮入库 | 实际消耗 | 断粮s | 减员 | 末人口 | 末粮 | 末原粮 | 末柴 | 健康/幸福');
  for (const r of runs) {
    const e = r.end;
    console.log([
      r.label, r.seed, r.sownInSpring, r.harvestedBeds, f1(r.rawProduced), f1(r.waterOutput), f1(r.handOutput),
      f1(r.ev.deliveries.food), f1(r.ev.consume.actual), f1(r.ev.foodZeroSec), r.ev.removals.length, e.pop,
      e.food, e.rawStored + e.rawGround + e.millInner, e.firewood, `${e.health}/${e.happiness}`,
    ].join(' | '));
  }
}

main();
