// AI 试玩与评估实验：真实打一遍 Frosthold 五年挑战，并记录 AI 的观测带宽、动作目录、拒绝与等待。
// 只通过公开 GameAPI（observe / explain / legalActions / sites / clearingSites / execute / advance / challenge）
// 行动：不注入资源、不改生产规则、不绕过建造成本。决策输入使用 experiments/ai-view.mjs 的压缩视图。
// 运行：
//   node build.mjs
//   node experiments/ai-play-review.mjs --seeds=11,23,37
//   node experiments/ai-play-review.mjs --seed=11 --verify --out=/tmp/run.json
// 输出：每个种子一条结果（人口、粮食、挑战结果、指标与年度轨迹）；--verify 用全新世界按动作时点重放并核对终局。
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';
import { compactViewWithRaw } from './ai-view.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const a = args.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def; };
const flag = name => args.includes(`--${name}`);
const seeds = String(arg('seeds', arg('seed', '11,23,37'))).split(',').map(Number).filter(Number.isFinite);
const opening = arg('opening', 'house');
const dt = Math.max(1, Number(arg('dt', 10)));
const outPath = arg('out', null);
const jsonOut = flag('json');
const verify = flag('verify');
const verbose = flag('verbose');
const YEARS = 5, END = YEARS * 360;
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

export function playChallenge({ seed = 11, opening = 'house', dt = 10, verbose = false, variantPatch = null } = {}) {
  const { api } = bootGame(seed, variantPatch ? { challenge: true, variantPatch } : { challenge: true });
  const DT = dt, log = [], years = [], seenYears = new Set();
  // 历史报告 legalActionsMax 统计全目录；本版本只查询建造，使用明确的新名称，不伪造全目录值。
  const metrics = { ticks: 0, rawObserveBytesMax: 0, rawObserveBytesSum: 0, viewBytesMax: 0, viewBytesSum: 0,
    legalActionsScope: 'build', legalBuildActionsMax: 0, legalCalls: 0, legalMs: 0, advanceMs: 0, actions: 0, rejects: 0, blockedNotes: 0 };
  const noteAt = {};
  let lastLegal = null, lastLegalTime = -1;
  let quarryQueued = 0, lastStone = 0;
  let firstDecisionDone = false;

  const legalBuildRows = () => {
    const time = api.observe().time;
    if (lastLegalTime !== time) {
      const t0 = performance.now();
      lastLegal = api.legalActions({ sites: false, types: ['build'] }).actions;
      metrics.legalMs += performance.now() - t0; metrics.legalCalls++;
      metrics.legalBuildActionsMax = Math.max(metrics.legalBuildActionsMax, lastLegal.length);
      lastLegalTime = time;
    }
    return lastLegal;
  };
  const act = (action, reason) => {
    lastLegalTime = -1; lastLegal = null; // 状态版本只能由调用方自己作废：observe().time 在同一 tick 内不变
    const r = api.execute(action);
    const o = api.observe();
    const e = { t: round(o.time), action, ok: !!r.ok, error: r.error || r.code || '', reason,
      pop: o.population.count, food: round(o.resources.food), wood: round(o.resources.wood), firewood: round(o.resources.firewood), stone: round(o.resources.stone), tools: round(o.resources.tools) };
    log.push(e);
    if (verbose) console.log(`${e.ok ? '✓' : '✗'} ${e.t}s ${reason} :: ${JSON.stringify(action)}${e.error ? ' → ' + e.error : ''}`);
    return r;
  };
  const note = (key, reason) => {
    const time = api.observe().time;
    if (time - (noteAt[key] ?? -1e9) < 90) return;
    noteAt[key] = time; metrics.blockedNotes++;
    log.push({ t: round(time), note: reason });
    if (verbose) console.log(`· ${round(time)}s ${reason}`);
  };
  const tryBuild = (v, type, reason) => {
    const row = legalBuildRows().find(a => a.building === type);
    if (!row) return false;
    if (!row.allowed) { note(type + ':blocked', `${type} 不可建：${(row.reasons || []).join(',')}${row.shortage ? ' ' + row.shortage : ''}`); return false; }
    const spot = api.sites(type, 1)[0];
    if (!spot) return false;
    return act({ type: 'build', building: type, x: spot[0], z: spot[1], rot: spot[2] ?? 0 }, reason).ok;
  };
  const buildPlots = (n, reason) => {
    const spots = api.sites('plot', n);
    if (!spots.length) return false;
    const cells = spots.map(([x, z]) => ({ x, z }));
    return act({ type: 'buildArea', building: 'plot', cells, rot: 0 }, `${reason}（请求 +${cells.length} 格）`).ok;
  };
  const requestQuarry = (stoneNeed, reason) => {
    const o = api.observe();
    const want = Math.max(0, Math.ceil((stoneNeed - o.resources.stone) / 5) - quarryQueued);
    if (want <= 0) return false;
    const sites = api.clearingSites('quarry', Math.min(want, 4));
    if (!sites.length) { note('quarry:empty', 'clearingSites(quarry) 为空：没有可开采岩石或已排完'); return false; }
    const r = act({ type: 'clearCells', tool: 'quarry', cells: sites.map(({ x, z }) => ({ x, z })) }, `${reason}（排队采 ${sites.length} 块岩石≈+${sites.length * 5} 石）`);
    if (r.ok) quarryQueued += sites.length;
    return r.ok;
  };

  const plotTargets = [[0, 15], [360, 20], [720, 25], [1000, 30]];
  while (true) {
    const { raw, view } = compactViewWithRaw(api);
    if (view.t >= END - 1e-6) break;
    const t = view.t;
    if (!seenYears.has(view.year)) {
      seenYears.add(view.year);
      years.push({ year: view.year, t: round(t), season: view.season, pop: view.population.count, cap: view.population.cap,
        food: round(view.resources.food), wood: round(view.resources.wood), firewood: round(view.resources.firewood),
        stone: round(view.resources.stone), tools: round(view.resources.tools), plots: view.counts.plot?.complete || 0,
        houses: view.counts.house?.complete || 0, storage: round(view.storage.utilization, 3) });
    }
    const rawBytes = JSON.stringify(raw).length, viewBytes = JSON.stringify(view).length;
    metrics.ticks++; metrics.rawObserveBytesSum += rawBytes; metrics.rawObserveBytesMax = Math.max(metrics.rawObserveBytesMax, rawBytes);
    metrics.viewBytesSum += viewBytes; metrics.viewBytesMax = Math.max(metrics.viewBytesMax, viewBytes);

    const count = (type, state) => view.counts[type]?.[state] || 0;
    const done = type => count(type, 'complete'), pending = type => count(type, 'pending');
    const plots = count('plot', 'complete') + count('plot', 'pending');
    const housesDone = done('house'), housesPending = pending('house');
    const gatherDone = done('gather'), gatherPending = pending('gather');
    const woodDone = done('woodcutter'), woodPending = pending('woodcutter');
    const lumberDone = done('lumber'), lumberPending = pending('lumber');
    const granaryDone = done('granary') + done('barn'), granaryPending = pending('granary') + pending('barn');
    const millDone = done('mill'), millPending = pending('mill');
    const bakeryDone = done('bakery'), bakeryPending = pending('bakery');
    const mineDone = done('mine'), minePending = pending('mine');
    const smithDone = done('blacksmith'), smithPending = pending('blacksmith');
    const o = view;
    const wood = o.resources.wood;
    const foodSafe = o.needs.foodOutlook.safe && o.resources.food >= 40;
    const fireOk = o.firewood.shortfall <= 0.01 || o.firewood.coverage >= 1;

    if (quarryQueued > 0 && o.resources.stone > lastStone) {
      const doneRocks = Math.min(quarryQueued, Math.floor((o.resources.stone - lastStone) / 5 + 1e-9));
      quarryQueued -= doneRocks;
    }
    lastStone = o.resources.stone;

    if (!firstDecisionDone) {
      firstDecisionDone = true;
      if (opening === 'house') tryBuild(o, 'house', `开局：先建民居（25木）让 5 人满床即可接纳新人；余木 ${round(wood - 25)}`);
    }
    if (opening === 'house') {
      if (housesDone + housesPending === 0 && wood < 25) {
        if (gatherDone + gatherPending === 0 && wood >= 10 && tryBuild(o, 'gather', '口粮来源：建采集小屋（10木）')) continue;
        if (woodDone + woodPending === 0 && wood >= 15 && tryBuild(o, 'woodcutter', '木柴来源：建劈柴场（15木）')) continue;
      } else if (housesDone + housesPending > 0) {
        if (gatherDone + gatherPending === 0 && wood >= 10 && tryBuild(o, 'gather', `口粮来源：建采集小屋（10木；现粮 ${round(o.resources.food)}）`)) continue;
        if (woodDone + woodPending === 0 && wood >= 15 && tryBuild(o, 'woodcutter', `木柴来源：建劈柴场（15木；目标 ${round(o.firewood.winterTarget)}）`)) continue;
      }
    } else {
      if (gatherDone + gatherPending === 0 && wood >= 10 && tryBuild(o, 'gather', `口粮来源：建采集小屋（10木；现粮 ${round(o.resources.food)}）`)) continue;
      if (woodDone + woodPending === 0 && wood >= 15 && tryBuild(o, 'woodcutter', `木柴来源：建劈柴场（15木；目标 ${round(o.firewood.winterTarget)}）`)) continue;
    }
    const targetHouses = o.year >= 4 ? 5 : o.year >= 2 ? Math.min(5, 1 + o.year) : 2;
    if (housesDone + housesPending < targetHouses && housesPending === 0 && o.population.count >= o.population.cap - 1 && wood >= 25) {
      if (!foodSafe) note('house_food', `暂缓扩房：口粮展望不安全/库存 ${round(o.resources.food)}`);
      else if (!fireOk) note('house_fire', `暂缓扩房：木柴 ${round(o.firewood.housingStock)} < 目标 ${round(o.firewood.winterTarget)}`);
      else if (tryBuild(o, 'house', `扩床：人口 ${o.population.count}/${o.population.cap}，口粮展望安全，木柴 ${round(o.firewood.coverage)}x；第 ${housesDone + housesPending + 1} 栋民居`)) continue;
    }
    const stoneWant = (millDone + millPending === 0 ? 8 : 0) + (mineDone + minePending === 0 ? 10 : 0) + (smithDone + smithPending === 0 ? 10 : 0) + (bakeryDone + bakeryPending === 0 ? 12 : 0);
    if (stoneWant > 0 && o.resources.stone + quarryQueued * 5 < Math.min(stoneWant, 40) && requestQuarry(Math.min(stoneWant, 40), `备石料（目标 ${Math.min(stoneWant, 40)}，现 ${round(o.resources.stone)}，在采 ${quarryQueued} 块）`)) continue;
    let plotTarget = 9;
    for (const [from, n] of plotTargets) if (t >= from) plotTarget = Math.max(plotTarget, n);
    if (plots < plotTarget && o.labor.idle >= 2 && (o.seasonIndex === 0 || o.seasonIndex === 1 || o.seasonIndex === 3 || t < 120)) {
      const add = Math.min(plotTarget - plots, Math.max(1, o.labor.idle - 1));
      if (buildPlots(add, `空闲 ${o.labor.idle} 人，扩田 ${plots}/${plotTarget}`)) continue;
    }
    if (granaryDone + granaryPending === 0 && o.storage.utilization >= 0.75 && wood >= 20 && tryBuild(o, 'granary', `仓容 ${Math.round(o.storage.utilization * 100)}% 偏紧，建粮仓 +120`)) continue;
    if (millDone + millPending === 0 && wood >= 20 && o.resources.stone >= 8 && tryBuild(o, 'mill', `建近岸水磨（20木8石）：米面加工 + 挑战水磨奖励；石头 ${round(o.resources.stone)}`)) continue;
    if (millDone >= 1 && bakeryDone + bakeryPending === 0 && wood >= 30 && o.resources.stone >= 12 && tryBuild(o, 'bakery', '建面包房（30木12石）：2面粉→3面包，+50% 净口粮')) continue;
    if (mineDone + minePending === 0 && wood >= 20 && o.resources.stone >= 10 && o.year >= 2 && tryBuild(o, 'mine', '建矿场（20木10石）：铁矿石来源')) continue;
    if (smithDone + smithPending === 0 && wood >= 25 && o.resources.stone >= 10 && mineDone >= 1 && tryBuild(o, 'blacksmith', '建铁匠铺（25木10石）：2矿1木→1工具')) continue;
    if (lumberDone + lumberPending < 2 && wood >= 15 && ((wood < 30 && o.labor.idle >= 1) || t >= 300) && wood < 90 && tryBuild(o, 'lumber', `木材 ${round(wood)}，护林小屋 ${lumberDone} 座：补第二座（15木）`)) continue;

    const a0 = performance.now();
    const r = api.advance(DT);
    metrics.advanceMs += performance.now() - a0;
    if (!r.ok) throw new Error('advance failed: ' + r.error);
  }
  const o = api.observe();
  metrics.actions = log.filter(l => l.action).length;
  metrics.rejects = log.filter(l => l.action && !l.ok).length;
  metrics.rawObserveBytesAvg = Math.round(metrics.rawObserveBytesSum / metrics.ticks);
  metrics.viewBytesAvg = Math.round(metrics.viewBytesSum / metrics.ticks);
  const final = { t: o.time, year: o.year, season: o.season, pop: o.population.count, cap: o.population.cap,
    health: o.population.health, happiness: o.population.happiness, food: round(o.resources.food), grain: round(o.resources.grain),
    flour: round(o.resources.flour), bread: round(o.resources.bread), wood: round(o.resources.wood), firewood: round(o.resources.firewood),
    stone: round(o.resources.stone), tools: round(o.resources.tools), ore: round(o.resources.ore), storage: round(o.storage.utilization, 3) };
  const buildings = o.buildings.reduce((m, b) => { if (b.complete) m[b.type] = (m[b.type] || 0) + 1; return m; }, {});
  return { seed, opening, dt: DT, final, challenge: api.challenge.current(), buildings, years, metrics, log };
}

export function verifyReplay(result) {
  const { api } = bootGame(result.seed, { challenge: true });
  let cur = 0, ran = 0;
  for (const e of result.log.filter(l => l.action && l.ok)) {
    if (e.t > cur + 1e-9) { api.advance(e.t - cur); cur = e.t; }
    const r = api.execute(e.action);
    if (!r.ok) return { ok: false, error: `t=${e.t} ${r.error}` };
    ran++;
  }
  if (cur < END) api.advance(END - cur);
  const o = api.observe();
  const f = result.final, c = api.challenge.current();
  const same = o.population.count === f.pop && Math.abs(o.resources.food - f.food) < 0.01 && Math.abs(o.resources.wood - f.wood) < 0.01 &&
    Math.abs(o.resources.firewood - f.firewood) < 0.01 && Math.abs(o.resources.tools - f.tools) < 0.01 &&
    Math.abs(o.resources.stone - f.stone) < 0.01 && JSON.stringify(c) === JSON.stringify(result.challenge);
  return { ok: same, ran, pop: o.population.count, food: round(o.resources.food), challenge: c };
}

import { fileURLToPath } from 'node:url';
import path from 'node:path';
const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const results = [];
  for (const seed of seeds) {
    const r = playChallenge({ seed, opening, dt, verbose });
    if (verify) r.verify = verifyReplay(r);
    results.push(r);
    if (!jsonOut) {
      const m = r.metrics, f = r.final;
      console.log(`seed=${seed} opening=${opening} pop=${f.pop}/${f.cap} food=${f.food} wood=${f.wood} firewood=${f.firewood} stone=${f.stone} tools=${f.tools} storage=${Math.round(f.storage * 100)}% challenge=${JSON.stringify(r.challenge.result)} stable=${r.challenge.stable}`);
      console.log(`  metrics ticks=${m.ticks} actions=${m.actions} rejects=${m.rejects} blockedNotes=${m.blockedNotes} rawObserve avg=${(m.rawObserveBytesAvg / 1024).toFixed(1)}KB max=${(m.rawObserveBytesMax / 1024).toFixed(1)}KB total=${(m.rawObserveBytesSum / 1048576).toFixed(2)}MB viewAvg=${(m.viewBytesAvg / 1024).toFixed(1)}KB max=${(m.viewBytesMax / 1024).toFixed(1)}KB legalBuildMax=${m.legalBuildActionsMax} legalCalls=${m.legalCalls} legalMs=${m.legalMs.toFixed(0)} advanceMs=${m.advanceMs.toFixed(0)}${r.verify ? ' verify=' + JSON.stringify(r.verify) : ''}`);
      console.log('  ' + r.years.map(y => `Y${y.year}:${y.pop}/${y.cap} pop food ${y.food} wood ${y.wood} fw ${y.firewood} plots ${y.plots} houses ${y.houses}`).join(' | '));
    }
  }
  if (outPath) fs.writeFileSync(outPath, JSON.stringify(jsonOut ? results : results[0], null, 2));
  if (jsonOut) console.log(JSON.stringify(results, null, 2));
  if (verify && results.some(r => !r.verify?.ok)) process.exitCode = 1;
}
