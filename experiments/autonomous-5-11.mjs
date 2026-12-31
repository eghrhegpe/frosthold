// 5→11 人自主经营实验：AI 只能通过核心 GameAPI 观察、查询合法动作、执行真实玩家动作和推进时间；
// 不预设建造序列、不直接改资源、不绕过建造成本与建造阶段解锁。
// 用法：node build.mjs && node experiments/autonomous-5-11.mjs [--seeds=11,23,37] [--years=5] [--json]
import { bootGame } from './game-api.mjs';

const args = process.argv.slice(2);
const seeds = (args.find(a => a.startsWith('--seeds='))?.slice(8) || '11,23,37').split(',').map(Number);
const YEARS = Number(args.find(a => a.startsWith('--years='))?.slice(8) || 5);
const JSON_OUT = args.includes('--json');
const DT = 15;
const SEASONS = ['春', '夏', '秋', '冬'];

function annualDemand(pop) { return pop * 90 * (3 * 0.018 + 0.035); }
function round(v, d = 1) { return Number.isFinite(v) ? Number(v.toFixed(d)) : v; }
function summary(o) {
  return {
    time: o.time, year: o.year, season: o.season,
    pop: o.population.count, cap: o.population.cap, health: o.population.health, happiness: o.population.happiness,
    food: o.resources.food, wood: o.resources.wood, firewood: o.firewood.housingStock,
    tools: o.tools.stock, storageUtil: o.storage.utilization,
    plots: o.buildings.filter(b => b.type === 'plot').length,
    houses: o.buildings.filter(b => b.type === 'house').length,
    granaries: o.buildings.filter(b => b.type === 'granary' || b.type === 'barn').length,
    events: o.events.length,
  };
}
function buildingsOf(o, type) { return o.buildings.filter(b => b.type === type); }
function completeOf(o, type) { return o.buildings.filter(b => b.type === type && b.complete && b.active !== false).length; }
function pendingOf(o, type) { return o.buildings.filter(b => b.type === type && !b.complete).length; }

function makeAgent(api, policy) {
  const log = [];
  const notes = [];
  const noteAt = {};
  const note = (key, reason) => {
    const t = api.observe().time;
    if (t - (noteAt[key] ?? -1e9) < 120) return;
    noteAt[key] = t;
    notes.push({ t: round(t), reason });
  };
  const act = (action, reason) => {
    const r = api.execute(action);
    const o = api.observe();
    log.push({ t: round(o.time), action, ok: r.ok, error: r.error || '', reason, pop: o.population.count, food: o.resources.food, wood: o.resources.wood });
    return r.ok;
  };
  let legalCacheTime = null, legalCache = null;
  function legalActionsCached() {
    const t = api.observe().time;
    if (!legalCache || legalCacheTime !== t) {
      legalCacheTime = t;
      legalCache = api.legalActions({ sites: false }).actions;
    }
    return legalCache;
  }
  function legalBuild(type) {
    return legalActionsCached().find(a => a.type === 'build' && a.building === type) || null;
  }
  function tryBuild(type, reasonPrefix) {
    const b = legalBuild(type);
    if (!b || !b.allowed) return false;
    const spots = api.sites(type, 1);
    if (!spots.length) return false;
    const [x, z, rot] = spots[0];
    return act({ type: 'build', building: type, x, z, rot }, `${reasonPrefix}（${b.label} ${b.cost.wood || 0}木${b.cost.stone ? ' ' + b.cost.stone + '石' : ''}；选址 ${x},${z}）`);
  }
  function step() {
    const o = api.observe();
    const t = o.time;
    if (t >= YEARS * 360 - 1e-6) return false;
    const ex = api.explain();
    const fireRisk = o.firewood.shortfall > 1e-6;
    const foodSafe = o.needs.foodOutlook.safe && o.resources.food >= policy.houseMinFood;
    const foodCover = o.needs.foodCoverageSeconds ?? 0;
    const plots = buildingsOf(o, 'plot').length;
    const gatherDone = completeOf(o, 'gather');
    const woodDone = completeOf(o, 'woodcutter');
    const housesDone = completeOf(o, 'house');
    const housesPending = pendingOf(o, 'house');

    // 1) 先把非季节口粮和冬季木柴来源立起来：按当前缺口决定，不写死顺序。
    if (gatherDone === 0 && pendingOf(o, 'gather') === 0 && (woodDone > 0 || o.resources.wood >= 10)) {
      if (tryBuild('gather', `口粮年需求 ${round(o.needs.annualFoodDemand)}、现库存 ${round(o.resources.food)}，且无已完工采集小屋：先补非季节口粮来源`)) return true;
    }
    if (woodDone === 0 && pendingOf(o, 'woodcutter') === 0 && (gatherDone > 0 || o.resources.wood >= 15)) {
      if (tryBuild('woodcutter', `冬季木柴目标 ${round(o.firewood.winterTarget)}、现库存 ${round(o.firewood.housingStock)}，且无已完工劈柴场：先补木柴来源`)) return true;
    }

    // 2) 扩房：只有口粮展望安全、木柴不紧缺、没有在途民居时才扩张。
    const maxHouses = policy.maxHouses ?? 2;
    if (housesDone + housesPending < maxHouses && housesPending === 0) {
      const nearlyFull = o.population.count >= o.population.cap - 1 || housesDone >= 1;
      const needHouse = o.population.count < 11 && (o.population.count >= o.population.cap - 1 || (housesDone === 1 && o.population.count >= (policy.house2Pop ?? 7)));
      if (gatherDone > 0 && woodDone > 0 && nearlyFull && needHouse) {
        if (!foodSafe) note('house_food', `暂缓扩建：口粮展望${o.needs.foodOutlook.safe ? '安全' : '不安全'}（预测最低 ${round(o.needs.foodOutlook.minStock)}）、库存 ${round(o.resources.food)}，低于扩房门槛 ${policy.houseMinFood}`);
        else if (fireRisk) note('house_fire', `暂缓扩建：木柴 ${round(o.firewood.housingStock)} 低于冬季目标 ${round(o.firewood.winterTarget)}`);
        else if (tryBuild('house', `人口 ${o.population.count}/${o.population.cap}、口粮展望安全（${round(o.needs.foodOutlook.minStock)} 最低）、木柴覆盖 ${round(o.firewood.coverage)} 倍：可扩房`)) return true;
      }
    }

    // 3) 仓容：粮食余量接近上限且粮仓已解锁时才扩仓。
    const hasGranaryPending = pendingOf(o, 'granary') + pendingOf(o, 'barn') > 0;
    if (o.storage.utilization >= policy.granaryUtil) {
      const g = legalBuild('granary');
      if (g?.allowed && hasGranaryPending === 0) {
        if (tryBuild('granary', `食物仓容利用 ${Math.round(o.storage.utilization * 100)}%，接近满仓：提前扩仓`)) return true;
      } else if (!g?.allowed) note('granary_wait', `仓容利用 ${Math.round(o.storage.utilization * 100)}% 但暂不能扩仓：${g?.blockReason || g?.shortage || '条件不足'}`);
    }

    // 4) 口粮余量变薄或进入 8 人后，用空闲劳动力扩田（0 木成本，受阶段解锁约束）。
    const maxPlots = policy.maxPlots ?? 15;
    const wantMorePlots = gatherDone > 0 && woodDone > 0 && plots < maxPlots && o.labor.idle >= 2 && (foodCover < policy.fieldCoverageTrigger || o.population.count >= 8);
    if (wantMorePlots && pendingOf(o, 'plot') < (policy.maxPendingPlots ?? 2)) {
      if (tryBuild('plot', `口粮覆盖 ${round(foodCover)} 秒、人口 ${o.population.count}、空闲 ${o.labor.idle} 人：用空闲劳动力扩田（当前 ${plots}/${maxPlots} 格）`)) return true;
    }

    // 5) 工具：工具库存低于需工具岗位且已解锁矿场/铁匠铺时补工具链。
    if (o.tools.posts > 0 && o.tools.stock < o.tools.posts && legalBuild('mine')?.allowed) {
      if (tryBuild('mine', `工具 ${o.tools.stock} 低于需工具岗位 ${o.tools.posts}：补铁矿来源`)) return true;
    }
    if (o.tools.posts > 0 && o.tools.stock < o.tools.posts && legalBuild('blacksmith')?.allowed) {
      if (tryBuild('blacksmith', `工具 ${o.tools.stock} 低于需工具岗位 ${o.tools.posts}：补铁匠铺`)) return true;
    }
    return false;
  }
  return { step, log, notes };
}

function runOne(seed, strategy, policy = {}) {
  const { api } = bootGame(seed);
  const agent = strategy === 'manual' ? makeManual(api) : makeAgent(api, policy);
  if (strategy === 'recover') {
    const spots = api.sites('house', 1);
    if (spots.length) {
      const [x, z, rot] = spots[0];
      api.execute({ type: 'build', building: 'house', x, z, rot });
      agent.log.push({ t: 0, action: { type: 'build', building: 'house', x, z, rot }, ok: true, error: '', reason: '失误注入：0 秒先建民居（故意跳过口粮与木柴来源）', pop: 5, food: 86, wood: 28 });
    }
  }
  const yearRows = [];
  const seenEvents = new Set();
  const eventCounts = {};
  let minFood = Infinity, minHealth = Infinity, maxStorage = 0, maxPop = 0;
  let decisionCount = 0;
  const t0 = Date.now();
  // 手动策略在固定时刻下单；自主策略每 15 秒观察-决策一次。
  let nextTime = 0;
  while (nextTime < YEARS * 360 - 1e-6) {
    const o0 = api.observe();
    let did = false;
    if (strategy === 'manual') {
      did = agent.tick(o0);
    } else {
      did = agent.step();
      decisionCount++;
    }
    const o = api.observe();
    minFood = Math.min(minFood, o.resources.food);
    minHealth = Math.min(minHealth, o.population.health);
    maxStorage = Math.max(maxStorage, o.storage.utilization);
    maxPop = Math.max(maxPop, o.population.count);
    for (const ev of o.events) {
      const key = ev.t + ':' + ev.type + ':' + ev.season + ':' + ev.year;
      if (!seenEvents.has(key)) {
        seenEvents.add(key);
        eventCounts[ev.type] = (eventCounts[ev.type] || 0) + 1;
      }
    }
    const nextYearTs = 360 * (yearRows.length + 1);
    if (o.time >= nextYearTs - 1e-6 || o.time >= YEARS * 360 - 1e-6) {
      if (!yearRows.length || yearRows[yearRows.length - 1].year !== o.year) yearRows.push(summary(o));
    }
    if (o.time >= YEARS * 360 - 1e-6) break;
    const r = api.advance(DT);
    if (!r.ok) throw new Error('advance failed: ' + r.error);
    nextTime += DT;
  }
  const final = api.observe();
  return {
    seed, strategy, policy, timeSeconds: round((Date.now() - t0) / 1000, 1),
    ok: final.population.count === 11 && !eventCounts.food_empty && !eventCounts.firewood_empty_winter && !eventCounts.villager_left,
    final: summary(final),
    years: yearRows, minFood: round(minFood), minHealth: round(minHealth), maxStorage: round(maxStorage, 3), maxPop,
    eventCounts, log: agent.log, notes: agent.notes || [], decisions: decisionCount,
  };
}

function makeManual(api) {
  // 固定人工路线：只做“采集 + 劈柴 -> 第90秒/第180秒两栋民居”，作为自主策略的对照组。
  const log = [];
  const state = { gather: false, wood: false, house1: false, house2: false };
  const triedAt = {};
  function put(type, reason, key, now) {
    if (key && now - (triedAt[key] ?? -1e9) < 30) return false;
    if (key) triedAt[key] = now;
    const spots = api.sites(type, 1);
    if (!spots.length) return false;
    const [x, z, rot] = spots[0];
    const r = api.execute({ type: 'build', building: type, x, z, rot });
    if (r.ok) log.push({ t: round(api.observe().time), action: { type: 'build', building: type, x, z, rot }, ok: true, error: '', reason });
    return r.ok;
  }
  return {
    log,
    tick(o) {
      let did = false;
      if (!state.gather) { state.gather = put('gather', '人工路线：先建采集小屋', 'gather', o.time); did = did || state.gather; }
      if (!state.wood) { state.wood = put('woodcutter', '人工路线：先建劈柴场', 'woodcutter', o.time); did = did || state.wood; }
      if (!state.house1 && o.time >= 90) { state.house1 = put('house', '人工路线：第90秒后尽早建第一栋民居', 'house1', o.time); did = did || state.house1; }
      if (!state.house2 && o.time >= 180) { state.house2 = put('house', '人工路线：第180秒后尽早建第二栋民居', 'house2', o.time); did = did || state.house2; }
      return did;
    }
  };
}

const policies = [
  { name: '规则-少田9', houseMinFood: 55, granaryUtil: 0.85, maxPlots: 9, fieldCoverageTrigger: 1200 },
  { name: '规则-适田12', houseMinFood: 55, granaryUtil: 0.85, maxPlots: 12, fieldCoverageTrigger: 1200 },
  { name: '规则-多田15', houseMinFood: 55, granaryUtil: 0.85, maxPlots: 15, fieldCoverageTrigger: 1200 },
];

const results = [];
// 人工对照
for (const seed of seeds) results.push({ ...runOne(seed, 'manual'), label: '人工路线' });
// 规则策略与阈值扫描（每个世界种子都独立跑真实世界）
for (const p of policies) {
  for (const seed of seeds) results.push({ ...runOne(seed, 'rule', p), label: p.name });
}
// 失误恢复：0 秒先建民居（错误扩张），之后交给与规则-多田15相同的代理恢复
for (const seed of seeds) results.push({ ...runOne(seed, 'recover', policies[2]), label: '规则-先房后恢复' });

if (JSON_OUT) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.log('=== 5→11 人自主经营实验 ===');
  console.log('条件：真实 GameAPI + 真实建造成本/建造阶段解锁；每 15 秒观察决策；5 年；三个世界种子。\n');
  console.log('策略 | 种子 | 成功? | 年末人口 | 粮 | 木 | 柴 | 工具 | 仓容% | 最高仓% | 最低粮 | 最低健康 | 事件');
  for (const r of results) {
    const f = r.final;
    console.log(`${r.label} | ${r.seed} | ${r.ok ? '是' : '否'} | ${f.pop}/${f.cap} | ${f.food} | ${f.wood} | ${f.firewood} | ${f.tools} | ${Math.round(f.storageUtil * 100)}% | ${Math.round(r.maxStorage * 100)}% | ${r.minFood} | ${r.minHealth} | ${Object.entries(r.eventCounts).map(([k, v]) => k + ':' + v).join(' ') || '无'}`);
  }
  console.log('\n--- 各策略的年度轨迹（种子 11）---');
  for (const r of results.filter(x => x.seed === seeds[0])) {
    console.log(`\n[${r.label}] ${r.ok ? '成功' : '未达标'} 用时 ${r.timeSeconds}s 决策 ${r.decisions} 次`);
    for (const y of r.years) console.log(`  Y${y.year} ${y.season} 人口${y.pop}/${y.cap} 粮${y.food} 木${y.wood} 柴${y.firewood} 仓${Math.round(y.storageUtil * 100)}% 田${y.plots} 房${y.houses} 仓房${y.granaries} 健康${y.health}`);
    console.log('  动作：');
    for (const a of r.log) console.log(`   ${a.t}s ${a.ok ? '✓' : '✗'} ${a.action.building || a.action.type} ${a.action.x ?? ''}${a.action.z ?? ''} — ${a.reason}${a.error ? ' [失败:' + a.error + ']' : ''}`);
    for (const n of r.notes || []) console.log(`   ${n.t}s · 观察/等待 — ${n.reason}`);
  }
}
