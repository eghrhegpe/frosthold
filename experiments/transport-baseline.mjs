// 村民载荷与运输效率 · 基线测量（只读观察，不改生产规则）
// 用法：node build.mjs && node experiments/transport-baseline.mjs [--seeds=11,23,37] [--years=5] [--json]
// 目的：在现行“整批搬运 + 施工木材 WOOD_LOAD=5”规则下，量出 5→11 人阶段：
// 村民有多少时间在搬运、每趟实际搬多少、批次多大、路上/等待多久，是否存在物流瓶颈。
import { bootGame } from './game-api.mjs';

const args = process.argv.slice(2);
const seeds = (args.find(a => a.startsWith('--seeds='))?.slice(8) || '11,23,37').split(',').map(Number);
const YEARS = Number(args.find(a => a.startsWith('--years='))?.slice(8) || 5);
const JSON_OUT = args.includes('--json');
const DT = 0.05;
const SAMPLE_EVERY = 20; // 每 1 秒采样一次

function pct(x) { return +(100 * x).toFixed(1); }
function avg(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0; }
function quantile(a, q) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]; }
function median(a) { return quantile(a, 0.5); }

function run(seed) {
  const { sim, api } = bootGame(seed);
  const build = (type) => {
    const spots = api.sites(type, 1);
    if (!spots.length) return false;
    const [x, z, rot] = spots[0];
    return api.execute({ type: 'build', building: type, x, z, rot }).ok;
  };
  const order = { gather: false, wood: false, house1: false, house2: false, granary: false };
  const tryAt = {};
  const plan = (t) => {
    const o = api.observe();
    const put = (key, type) => {
      if (!order[key] && t - (tryAt[key] ?? -1e9) >= 5) {
        tryAt[key] = t;
        order[key] = build(type);
      }
    };
    if (!order.gather) put('gather', 'gather');
    if (!order.wood) put('wood', 'woodcutter');
    if (t >= 90) put('house1', 'house');
    if (t >= 180) put('house2', 'house');
    if (t >= 360 && o.storage.utilization >= 0.8) put('granary', 'granary');
  };

  const stateCount = {};
  let villagerSeconds = 0;
  const lotMeta = new Map(); // id -> {kind, amount, since, claimedAt, deliveredAt, wasCarried}
  const seenLots = new Set();
  const completedLots = [];
  const carryTrips = []; // {kind, amount, roundTripSec, returnSec}
  const vState = new Map(); // villager -> {state, t, returnStart, legStart, claimAt}
  let totalTicks = Math.round(YEARS * 360 / DT);
  let sampleCount = 0;

  for (let tick = 0; tick < totalTicks; tick++) {
    const t = tick * DT;
    if (tick % 300 === 0) plan(t);
    sim.stepWorld(DT);

    // 记录所有出现过的批次（含被立即认领的批次）
    for (const l of sim.groundLots) {
      if (!seenLots.has(l.id)) {
        seenLots.add(l.id);
        lotMeta.set(l.id, { id: l.id, kind: l.kind, amount: l.amount, since: l.since ?? t, firstSeen: t, claimedAt: null, deliveredAt: null, carried: false });
      }
      const m = lotMeta.get(l.id);
      if (!m) continue;
      if (l.worker?.carry && !m.carried) {
        m.carried = true; m.claimedAt = t; m.pickedAt = t;
        m.pickupWait = t - (l.since ?? t);
      }
    }
    // 记录上次出现在 groundLots、现在消失的批次 = 已交付/结清
    for (const [id, m] of lotMeta) {
      if (m.deliveredAt == null && !sim.groundLots.some(l => l.id === id)) {
        m.deliveredAt = t; m.delivered = true;
      }
    }

    // 每秒采样一次村民状态与载重
    if (tick % SAMPLE_EVERY === 0) {
      sampleCount++;
      for (const v of sim.villagers) {
        const st = v.state || 'none';
        stateCount[st] = (stateCount[st] || 0) + 1;
        villagerSeconds += 1;
        const key = v.id ?? v;
        const prev = vState.get(key);
        // 状态切换检测：toPickup -> return 表示完成一次普通装货；toSupply -> toSite 表示完成一次施工装货
        if (prev && prev.state === 'toPickup' && st === 'return') {
          const m = v.lot ? lotMeta.get(v.lot.id) : null;
          carryTrips.push({
            kind: v.carry || m?.kind || 'unknown',
            amount: +(v.carryAmount || 0).toFixed(2),
            batchAmount: m ? +m.amount.toFixed(2) : null,
            pickupSec: +(t - (prev.legStart ?? t)).toFixed(1),
          });
        }
        if (prev && prev.state === 'toSupply' && st === 'toSite') {
          carryTrips.push({ kind: 'construction-wood', amount: +(v.carryAmount || 0).toFixed(2), batchAmount: null, pickupSec: +(t - (prev.legStart ?? t)).toFixed(1) });
        }
        let legStart = prev?.legStart ?? t;
        if (!prev || prev.state !== st) legStart = t;
        vState.set(key, { state: st, t, legStart });
      }
    }
  }

  // 只统计至少完整观察到交付的普通搬运批次
  const completedCarry = [];
  for (const m of lotMeta.values()) {
    if (m.carried && m.deliveredAt != null) completedCarry.push(m);
  }
  const carriedUnits = completedCarry.reduce((s, m) => s + (m.amount || 0), 0);
  const loads = carryTrips.filter(x => x.kind !== 'construction-wood').map(x => x.amount);
  const woodLoads = carryTrips.filter(x => x.kind === 'construction-wood').map(x => x.amount);
  const lotAmounts = completedCarry.map(m => m.amount);
  const pickupWaits = completedCarry.filter(m => m.pickupWait != null).map(m => m.pickupWait);
  const transitTimes = completedCarry.map(m => m.deliveredAt - (m.pickedAt ?? m.firstSeen));

  const byKind = {};
  for (const m of completedCarry) {
    const k = byKind[m.kind] ??= { lots: 0, units: 0, amounts: [] };
    k.lots++; k.units += m.amount; k.amounts.push(m.amount);
  }
  const kindSummary = Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, {
    lots: v.lots, units: +v.units.toFixed(1), avgAmount: +avg(v.amounts).toFixed(2), maxAmount: +Math.max(...v.amounts).toFixed(2),
  }]));
  const sumStates = Object.fromEntries(Object.entries(stateCount).map(([k, v]) => [k, +v.toFixed(0)]));
  const share = Object.fromEntries(Object.entries(stateCount).map(([k, v]) => [k, pct(v / Math.max(1, villagerSeconds))]));

  const final = api.observe();
  return {
    seed, years: YEARS,
    pop: final.population.count, food: final.resources.food, wood: final.resources.wood, firewood: final.firewood.housingStock,
    samples: sampleCount,
    stateSharePct: share,
    haulingSharePct: +(share.toPickup + share.return).toFixed(1),
    constructionSupplySharePct: +(share.toSupply + share.toSite).toFixed(1),
    lotsCompleted: completedCarry.length,
    lotsCreated: seenLots.size,
    carriedUnits: +carriedUnits.toFixed(1),
    lotAmounts: { avg: +avg(lotAmounts).toFixed(2), median: +median(lotAmounts).toFixed(2), p90: +quantile(lotAmounts, 0.9).toFixed(2), max: +Math.max(0, ...lotAmounts).toFixed(2) },
    pickupWaits: { avgSec: +avg(pickupWaits).toFixed(1), medianSec: +median(pickupWaits).toFixed(1), p90Sec: +quantile(pickupWaits, 0.9).toFixed(1) },
    transit: { avgSec: +avg(transitTimes).toFixed(1), medianSec: +median(transitTimes).toFixed(1), p90Sec: +quantile(transitTimes, 0.9).toFixed(1) },
    carryTrips: {
      ordinary: carryTrips.filter(x => x.kind !== 'construction-wood').length,
      ordinaryLoadsAvg: +avg(loads).toFixed(2), ordinaryLoadsMax: +Math.max(0, ...loads).toFixed(2),
      constructionTrips: carryTrips.filter(x => x.kind === 'construction-wood').length,
      constructionLoadsAvg: +avg(woodLoads).toFixed(2), constructionLoadsMax: +Math.max(0, ...woodLoads).toFixed(2),
    },
    byKind: kindSummary,
    stateCounts: sumStates,
  };
}

const results = seeds.map(run);
if (JSON_OUT) console.log(JSON.stringify(results, null, 2));
else {
  console.log('=== 村民载荷与运输效率 · 现行规则基线（只读） ===');
  for (const r of results) {
    console.log(`\n种子 ${r.seed} · ${r.years}年 · 终局人口 ${r.pop} · 粮 ${r.food.toFixed(1)} · 木 ${r.wood.toFixed(1)} · 柴 ${r.firewood.toFixed(1)}`);
    console.log(`  村民时间占比：搬运去程(toPickup) ${r.stateSharePct.toPickup ?? 0}% / 回程(return) ${r.stateSharePct.return ?? 0}% = 合计 ${r.haulingSharePct}%；施工供木 ${r.constructionSupplySharePct}%；空闲 ${r.stateSharePct.idle ?? 0}%；工作 ${(r.stateSharePct.working ?? 0)}%`);
    console.log(`  完成地面批次 ${r.lotsCompleted}/${r.lotsCreated} · 批次数量 avg ${r.lotAmounts.avg} / med ${r.lotAmounts.median} / p90 ${r.lotAmounts.p90} / max ${r.lotAmounts.max}`);
    console.log(`  普通搬运趟数 ${r.carryTrips.ordinary} · 单趟实载 avg ${r.carryTrips.ordinaryLoadsAvg} / max ${r.carryTrips.ordinaryLoadsMax} · 施工木 ${r.carryTrips.constructionTrips} 趟 avg ${r.carryTrips.constructionLoadsAvg} / max ${r.carryTrips.constructionLoadsMax}`);
    console.log(`  批次等待认领 avg ${r.pickupWaits.avgSec}s / med ${r.pickupWaits.medianSec}s / p90 ${r.pickupWaits.p90Sec}s · 装货到交付 avg ${r.transit.avgSec}s / p90 ${r.transit.p90Sec}s`);
    console.log(`  按物资：${Object.entries(r.byKind).map(([k, v]) => `${k} ${v.lots}批/${v.units}单位(avg ${v.avgAmount}/max ${v.maxAmount})`).join(' · ')}`);
    console.log(`  状态秒数：${JSON.stringify(r.stateCounts)}`);
  }
}
