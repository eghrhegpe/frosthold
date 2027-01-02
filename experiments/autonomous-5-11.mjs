// 5→11 人自主经营实验：AI 只能通过核心 GameAPI 观察、查询合法动作、执行真实玩家动作和推进时间；
// 不预设建造序列、不直接改资源、不绕过建造成本与建造阶段解锁。
// 用法：node build.mjs && node experiments/autonomous-5-11.mjs [--seeds=11,23,37] [--years=5] [--json]
import { bootGame } from './game-api.mjs';
import { makeAgent } from './adaptive-village-policy.mjs';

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

function runOne(seed, strategy, policy = {}) {
  const { api } = bootGame(seed);
  const agent = strategy === 'manual' ? makeManual(api) : makeAgent(api, policy, YEARS*360);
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

console.error('LEGACY 5→11 POLICY (historical thresholds; not current zero-stock growth): npm run experiment:growth for staged economic diagnosis.');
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
