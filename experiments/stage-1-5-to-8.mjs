// 阶段一（5→8 人）最小建筑组实验：只通过核心 GameAPI 观察、执行合法玩家动作、推进时间。
// 不预设全游戏通关路线、不改资源/人口/规则、不写固定时刻脚本；建筑组 = 免费采集营地 → 2 耕地 → 劈柴场 → 1 民居，
// 组完成后停止追加建筑，只观察人口能否自然增长到 8，并记录每栋建筑完工后的人口/口粮/木柴/劳动/增长阻塞。
// 用法：node build.mjs && node experiments/stage-1-5-to-8.mjs [--seeds=11,23,37,88,5] [--years=3] [--crop=beans] [--json]
import { bootGame } from './game-api.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1] ?? def;
const seeds = arg('seeds', '11,23,37,88,5').split(',').map(Number);
const YEARS = Number(arg('years', '3'));
const CROP = arg('crop', 'beans');
const JSON_OUT = args.includes('--json');

const groupArg = arg('group', '');
const GROUP = { gather: 1, plot: 2, woodcutter: 1, house: 1, ...Object.fromEntries(groupArg ? groupArg.split(',').map(kv => { const [k, v] = kv.split(':'); return [k, Number(v)]; }) : []) };
const DT_ARG = Number(arg('dt', '1'));
const LABELS = { gather: '采集营地', plot: '耕地', woodcutter: '劈柴场', house: '民居' };
const round = (v, d = 1) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

function runOne(seed) {
  const { api, sim } = bootGame(seed);
  const log = [];
  const events = [];
  const seenBuildings = new Map();
  const completed = { gather: 0, plot: 0, woodcutter: 0, house: 0 };
  const built = { gather: 0, plot: 0, woodcutter: 0, house: 0 };
  const yearly = [];
  const blockers = {}; const blockTexts = {}; const popHistory = []; const seasonDeliveries = []; let lastDel = null; let lastPop = 0; const yearInflow = {};
  const clearing = { fell: 0, quarry: 0, cells: 0 };
  let nextClearAt = 0;
  let clearedCount = 0;
  let tPop8 = null;
  const cropChosen = new Set();

  const act = (action, why) => {
    const r = api.execute(action);
    log.push({ t: round(api.observe().time), action, ok: r.ok, error: r.error || '', why });
    return r.ok;
  };
  const legalOf = type => api.legalActions({ sites: false }).actions.find(a => a.type === 'build' && a.building === type);
  const sitesOf = type => api.sites(type, 6);
  const tryBuild = (type, why) => {
    const row = legalOf(type);
    if (!row || !row.allowed) return false;
    const spots = sitesOf(type);
    if (!spots.length) return false;
    const [x, z, rot] = spots[0];
    const ok = act({ type: 'build', building: type, x, z, rot }, why);
    if (ok) events.push({ t: round(api.observe().time), kind: 'placed', building: type, x, z, cost: row.cost, why });
    return ok;
  };
  const clear = (tool, n, why) => {
    const o = api.observe();
    if (o.time < nextClearAt || o.labor.idle <= 0) return false;
    const cand = api.clearingSites(tool, 64).slice(0, n).map(({ x, z }) => ({ x, z }));
    if (!cand.length) return false;
    if (!act({ type: 'clearCells', tool, cells: cand }, why)) return false;
    clearing[tool]++; clearing.cells += cand.length; clearedCount += cand.length;
    nextClearAt = o.time + 30;
    return true;
  };
  const blockerOf = o => o.population.growthBlock || { code: 'unknown', text: '' };
  const snapshot = (o, tag, del) => ({
    tag, t: round(o.time), year: o.year, season: o.season,
    pop: o.population.count, cap: o.population.cap, health: round(o.population.health),
    food: round(o.resources.food), grain: round(o.resources.grain), wood: round(o.resources.wood),
    firewood: round(o.firewood.housingStock), fireTarget: round(o.firewood.winterTarget),
    tools: o.tools.stock, idle: o.labor.idle, working: o.labor.working,
    outlookSafe: o.needs.foodOutlook.safe, outlookMin: round(o.needs.foodOutlook.minStock),
    block: blockerOf(o).code, blockText: blockerOf(o).text,
    buildings: Object.fromEntries(Object.entries(completed)),
    deliveries: del ? Object.fromEntries(Object.entries(del).map(([k, v]) => [k, round(v, 2)])) : null,
  });

  const total = YEARS * 360;
  let lastSampleT = -100, lastQuarter = -1;
  while (true) {
    let o = api.observe();
    if (o.time >= total - 1e-6) break;

    // 1) 新完工建筑
    for (const b of o.buildings) {
      if (b.complete && !seenBuildings.has(b.id)) {
        seenBuildings.set(b.id, { type: b.type, completeAt: round(o.time) });
        const placed = events.find(e => e.kind === 'placed' && e.building === b.type && !e.completedAt);
        if (placed) placed.completedAt = round(o.time);
        events.push({ t: round(o.time), kind: 'completed', building: b.type });
        if (b.type in completed) completed[b.type]++;
      }
    }
    const pending = o.buildings.filter(b => !b.complete).map(b => b.type);
    const pendingOf = t => pending.filter(x => x === t).length;
    const groupBuilt = Object.keys(GROUP).every(t => built[t] + pendingOf(t) >= GROUP[t]);
    let did = false;
    // 2) 阶段建筑组（组满即停）
    if (!groupBuilt) {
      for (const type of ['gather', 'plot', 'woodcutter', 'house']) {
        if (built[type] + pendingOf(type) >= GROUP[type]) continue;
        if (type !== 'gather' && completed.gather < 1) continue;
        if (type === 'house' && (completed.woodcutter < 1 || completed.plot < 1)) continue;
        const row = legalOf(type);
        if (row && row.allowed) {
          if (tryBuild(type, `阶段建筑组：${LABELS[type]}（${built[type]}/${GROUP[type]}）`)) { built[type]++; did = true; break; }
        } else if (row && row.reasons && row.reasons.includes('shortage') && type !== 'gather') {
          if (clear('fell', 1, `阶段建筑组缺木：为${LABELS[type]}清一格成熟树`)) { did = true; break; }
        }
      }
    }
    // 3) 已完工耕地选早熟豆类（每块只设一次）
    if (!did) {
      for (const b of o.buildings) {
        if (b.type === 'plot' && b.complete && !cropChosen.has(b.id)) {
          const r = api.execute({ type: 'setFieldCrop', buildingId: b.id, crop: CROP });
          if (r.ok) log.push({ t: round(o.time), action: { type: 'setFieldCrop', buildingId: b.id, crop: CROP }, ok: true, why: '阶段组耕地改早熟豆类' });
          cropChosen.add(b.id);
        }
      }
    }
    const groupDone = Object.keys(GROUP).every(t => completed[t] >= GROUP[t]) && !pending.length;
    api.advance(groupDone ? 5 : 2);
    o = api.observe();
    if (tPop8 === null && o.population.count >= 8) { tPop8 = round(o.time); events.push({ t: tPop8, kind: 'reached-pop-8' }); }
    if (o.population.count !== lastPop) {
      popHistory.push({ t: round(o.time), pop: o.population.count, food: round(o.resources.food), safe: o.needs.foodOutlook.safe });
      lastPop = o.population.count;
    }
    const del = sim.deliveries ? { ...sim.deliveries } : null;
    if (o.time - lastSampleT >= 10) {
      lastSampleT = o.time;
      const b = blockerOf(o);
      const key = b.code === 'food' ? String(b.text || '').slice(0, 12) : b.code;
      blockTexts[key] = (blockTexts[key] || 0) + 1;
    }
    const qIdx = Math.floor((o.time + 1e-6) / 90);
    if (qIdx > lastQuarter) {
      lastQuarter = qIdx;
      const snap = snapshot(o, `y${o.year} q${o.season + 1}`, del);
      if (lastDel) {
        const y = `y${o.year}`;
        yearInflow[y] = yearInflow[y] || {};
        for (const k of ['food', 'wood', 'firewood', 'tools']) yearInflow[y][k] = round((yearInflow[y][k] || 0) + (del[k] - lastDel[k]), 2);
      }
      lastDel = del;
      yearly.push(snap);
    }
  }
  const end = api.observe();
  const finalSnap = snapshot(end, 'end');
  blockers[blockerOf(end).code] = (blockers[blockerOf(end).code] || 0) + 1;
  const houseEvents = events.filter(e => e.building === 'house' || e.kind === 'reached-pop-8');
  return {
    seed, years: YEARS, crop: CROP,
    reachedPop8: tPop8 !== null, tPop8,
    end: { ...finalSnap, groupComplete: Object.keys(GROUP).every(t => completed[t] >= GROUP[t]), built: { ...built }, completed: { ...completed }, clearing },
    events, quarterly: yearly, finalBlockers: blockers, blockTexts, popHistory, yearInflow, actions: log.length,
    housePhase: houseEvents,
    failedActions: log.filter(l => !l.ok).slice(0, 5),
  };
}

const results = seeds.map(runOne);
if (JSON_OUT) {
  console.log(JSON.stringify(results, null, 1));
} else {
  for (const r of results) {
    const e = r.end;
    console.log(`\n== seed ${r.seed} == reached8=${r.reachedPop8} t8=${r.tPop8 ?? '-'} pop=${e.pop}/${e.cap} food=${e.food} grain=${e.grain} wood=${e.wood} fire=${e.firewood}/${e.fireTarget} health=${e.health} safe=${e.outlookSafe} block=${e.block} groupComplete=${e.groupComplete}`);
    console.log('  events:', r.events.map(ev => `${ev.t}:${ev.kind}${ev.building ? ':' + ev.building : ''}`).join(' '));
    console.log('  blocks:', JSON.stringify(r.finalBlockers), 'blockTexts:', JSON.stringify(r.blockTexts), 'yearInflow:', JSON.stringify(r.yearInflow), 'popHistory:', JSON.stringify(r.popHistory));
    console.log('  clear:', JSON.stringify(e.clearing), 'actions:', r.actions);
    for (const q of r.quarterly) console.log(`  ${q.tag} t=${q.t} pop=${q.pop}/${q.cap} food=${q.food} grain=${q.grain} wood=${q.wood} fire=${q.firewood}/${q.fireTarget} health=${q.health} safe=${q.outlookSafe} idle=${q.idle} work=${q.working} block=${q.block}`);
    if (r.failedActions.length) console.log('  failedActions:', r.failedActions);
  }
}
