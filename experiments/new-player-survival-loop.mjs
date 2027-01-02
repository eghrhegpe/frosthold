// New Player Survival Loop — 开局生存闭环专项审计（研究证词，不是平衡门禁）。
//
// 目的：检验「普通玩家按照游戏自己的建议玩」能否在第一年完成播种、首收、过冬、
// 建第一座住宅并获得第一批新居民；对照「最佳合法开局」与「狼群 2×2 对照」。
//
// 用法：
//   node build.mjs
//   node experiments/new-player-survival-loop.mjs                 # 全套（Stage A/B/C，3 seeds）
//   node experiments/new-player-survival-loop.mjs --quick         # 只跑 seed 11，不写 fixture
//   node experiments/new-player-survival-loop.mjs --stage=a       # 只跑 Stage A（a,b,c 可逗号组合）
//   node experiments/new-player-survival-loop.mjs --seeds=11,37,19 --out=path.json
//   node experiments/new-player-survival-loop.mjs --check-evidence  # 校验已保存的证据 schema
//
// 约束：
// - 只通过公开 GameAPI 行动（build / clearCells / advance），不写库存、不切地形、不改时间。
// - 狼群对照只在本进程内对已构建源码做 fail-closed 的显式锚点替换（sourcePatch），
//   不修改 src/、不落盘到 HTML、不改变 Statge A/C 的规则。
// - 所有里程碑都是本局第一次观察到的上界（1 秒决策轮询），不冒充精确子步。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { bootGame } from './game-api.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE_PATH = path.join(ROOT, 'experiments/fixtures/new-player-survival-loop.json');
const FORMAT = 'frosthold-new-player-survival-loop-v1';
const SEEDS = [11, 37, 19];
const STAGE_A_HORIZON = 600;
const STAGE_B_HORIZON = 720;
const SPRING_END = 90;
const DT = 1; // 决策与采样轮询间隔（秒）；1 秒是“反应极快、从不走神”的玩家上界

const argv = process.argv.slice(2);
const hasFlag = name => argv.includes('--' + name);
const flagValue = name => {
  const hit = argv.find(a => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : null;
};
const quick = hasFlag('quick');
const seeds = quick ? [11] : (flagValue('seeds') ? flagValue('seeds').split(',').map(Number) : SEEDS);
const stages = new Set((flagValue('stage') || 'a,b,c').toLowerCase().split(',').filter(Boolean));
const outPath = flagValue('out') || (!quick && !hasFlag('no-write') ? EVIDENCE_PATH : null);

const round = (v, digits = 2) => (v == null || !Number.isFinite(Number(v)) ? null : Number(Number(v).toFixed(digits)));

// ── 源码身份与新鲜度（fail-closed） ────────────────────────────────────────────
function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}
function sourceIdentity() {
  execFileSync(process.execPath, ['build.mjs', '--check'], { cwd: ROOT, stdio: 'pipe' });
  const html = fs.readFileSync(path.join(ROOT, 'frosthold-threejs.html'));
  return {
    head: git('rev-parse', 'HEAD'),
    srcTree: git('rev-parse', 'HEAD:src'),
    srcDirty: git('status', '--porcelain', '--', 'src').length > 0,
    htmlSHA256: createHash('sha256').update(html).digest('hex'),
  };
}

// ── 狼群对照：显式源码锚点替换（只在内存中） ─────────────────────────────────
const RAID_ANCHOR_TIMER = 'raidTimer=150,raid=null';
const RAID_ANCHOR_BREACH =
  "if(d<RAID_BREACH_RADIUS){p2.food.consume(12,'raid');resources.lastBreachAt=gameTime;clearRaid();message('狼群冲破防线，抢走了 12 食物！')}";
const RAID_ARMS = [
  { id: 'A-current', firstRaidTimer: 150, lossCap: null, label: '当前规则：首袭 150s，固定抢 12' },
  { id: 'B-delay-first', firstRaidTimer: 300, lossCap: null, label: '延迟首袭：首袭 150→300s（其余 190s 不变），固定抢 12' },
  { id: 'C-cap6', firstRaidTimer: 150, lossCap: 6, label: '当前首袭，单次最多抢 6（min(6, 存粮)）' },
  { id: 'D-delay-cap6', firstRaidTimer: 300, lossCap: 6, label: '延迟首袭 300s + 单次最多抢 6' },
];
function patchExact(source, anchor, replacement, label) {
  const count = source.split(anchor).length - 1;
  if (count !== 1) throw new Error(`狼群对照源码锚点不唯一/缺失（${label}）：命中 ${count} 次`);
  return source.replace(anchor, replacement);
}
function raidSourcePatch(arm) {
  if (arm.firstRaidTimer === 150 && arm.lossCap == null) return undefined; // 基线走原生源码
  return source => {
    let out = source;
    if (arm.firstRaidTimer !== 150) out = patchExact(out, RAID_ANCHOR_TIMER, `raidTimer=${arm.firstRaidTimer},raid=null`, 'initial raid timer');
    if (arm.lossCap != null) {
      const cap = Number(arm.lossCap);
      const replacement =
        `if(d<RAID_BREACH_RADIUS){const __raidLoss=Math.min(${cap},Math.max(0,Number(resources.food)||0));` +
        `p2.food.consume(__raidLoss,'raid');resources.lastBreachAt=gameTime;clearRaid();` +
        `message('狼群冲破防线，抢走了 '+__raidLoss+' 食物！')}`;
      out = patchExact(out, RAID_ANCHOR_BREACH, replacement, 'raid breach loss');
    }
    return out;
  };
}

// ── 玩家代理 ─────────────────────────────────────────────────────────────────
const ROUTES = {
  'card-1s': '每 1 秒读取当前游戏建议并执行：有 build 动作就按最近合法点下单；处于“筹备/前置行动：清障伐木”且没有在途清障时，按最近可伐格下一次 clearCells(fell)。',
  'note-wait-meal': '与 card-1s 相同，但遵守开局卡片原文“居民必须先施工、采集并运回第一份食物；不要先砍掉营地周围的森林”：第一份食物实际入库前不砍树。',
  'optimal-opening': 't=0 同时下免费采集营地与一次伐木（不等建议），木材≥1 立刻建耕地；此后与 card-1s 相同。',
};

function readAdvice(api) {
  return normalizeAdvice(api.observe().diagnostics?.advice || null);
}
function compactAdviceEntry(x) {
  const keepNote = /减少入住|暂停下一次入住|少接人|春播|断粮|下顿饭|先建营地/.test(x.note || '') || x.id === 'free-camp';
  return {
    t: x.t, id: x.id, level: x.level, phase: x.phase, title: x.title,
    building: x.building, action: x.action ? x.action.type : null,
    shortage: x.shortage, prereq: x.prerequisite ? String(x.prerequisite).split('（')[0] : '',
    ...(keepNote ? { note: x.note } : {}),
  };
}
function normalizeAdvice(a) {
  if (!a) return null;
  return {
    id: a.id ?? null,
    level: a.level ?? null,
    phase: a.phase ?? null,
    title: a.title ?? null,
    note: a.note ?? null,
    building: a.building ?? null,
    action: a.action ? { kind: a.action.kind, type: a.action.type } : null,
    shortage: a.shortage ?? '',
    prerequisite: a.prerequisite ?? '',
    hint: a.hint ?? '',
    targetCost: a.targetCost || null,
    woodGap: a.woodGap ?? null,
    stoneGap: a.stoneGap ?? null,
  };
}

function newEventCollector(sim) {
  const seen = new Set();
  const all = [];
  function drain() {
    const log = Array.isArray(sim.resources?.eventLog) ? sim.resources.eventLog : [];
    for (const e of log) {
      const key = `${e.t}|${e.type}|${e.cause || ''}|${e.pop ?? ''}|${e.amount ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push({ t: round(e.t), type: e.type, cause: e.cause ?? null, pop: e.pop ?? null, food: round(e.food), firewood: round(e.firewood), health: round(e.health), happiness: round(e.happiness), amount: round(e.amount) });
    }
  }
  return { drain, all };
}

function growthSnapshot(api) {
  try {
    const g = api.explain({ topic: 'growth' }).growth || {};
    const st = g.status || {};
    return {
      mode: g.mode ?? null,
      statusCode: st.code ?? null,
      statusText: st.text ?? null,
      timerStock: g.timerStock ? { current: round(g.timerStock.current), minimum: round(g.timerStock.minimum), shortfall: round(g.timerStock.shortfall), passes: !!g.timerStock.passes } : null,
      health: g.health ? { current: round(g.health.current), minimum: round(g.health.minimum), passes: !!g.health.passes } : null,
      housing: g.housing ? { population: g.housing.population, capacity: g.housing.capacity, spare: g.housing.spare, passes: !!g.housing.passes } : null,
      admissionPossibleNow: !!g.admissionPossibleNow,
    };
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
}

// diagnostics：Stage C 用，只在 seed 11 的 card-1s 跑里采样
function collectDiagnostics(api, sim, t, state, o) {
  const d = state.diag;
  const buildings = sim.buildings || [];

  // C1 议事厅（非磨坊）在生产诊断里出现磨坊专属停因
  if (!d.hall && buildings.some(b => b.type === 'hall' && b.progress >= 1 && !b.removed) && o.time >= 95) {
    const hall = buildings.find(b => b.type === 'hall' && b.progress >= 1 && !b.removed);
    const ex = api.explain({ buildingId: hall.id });
    const millCount = buildings.filter(b => b.type === 'mill' && !b.removed).length;
    d.hall = {
      t: round(o.time), id: hall.id, millCount,
      status: ex.building?.status ?? null,
      blockers: (ex.blockers || []).map(b => ({ code: b.code, text: b.text })),
      detail: String(ex.detail || '').slice(0, 260),
      flags: {
        noFlourDemandOnHall: (ex.blockers || []).some(b => b.code === 'noFlourDemand') && millCount === 0,
      },
    };
  }

  // C2 已播种、正在生长的耕地被报成“本季暂无可作业农田”
  if (!d.field && buildings.some(b => b.type === 'plot' && b.progress >= 1 && (b.sown || []).some(Boolean) && o.seasonIndex === 0)) {
    const plot = buildings.find(b => b.type === 'plot' && b.progress >= 1 && (b.sown || []).some(Boolean));
    // 播种后的下一轮采样再解释，确保已进入生长阶段而非播种瞬间
    if (!d.fieldPending) d.fieldPending = o.time + 2;
    else if (o.time >= d.fieldPending) {
      const ex = api.explain({ buildingId: plot.id });
      d.field = {
        t: round(o.time), id: plot.id,
        sown: (plot.sown || []).filter(Boolean).map(s => ({ id: s.id, start: round(s.start) })),
        status: ex.building?.status ?? null,
        blockers: (ex.blockers || []).map(b => ({ code: b.code, text: b.text })),
        detail: String(ex.detail || '').slice(0, 220),
        flags: {
          growingReportedIdle: String(ex.building?.status || '').includes('本季暂无可作业农田') || (ex.blockers || []).some(b => b.code === 'seasonIdle'),
        },
      };
    }
  }

  // C3 木柴：资源栏（中央库存） / 住房物理木柴 / 有效供热保障 / 冬季目标
  if (!d.firewood && buildings.some(b => b.type === 'woodcutter' && b.progress >= 1 && !b.removed) && o.time >= 295) {
    const wc = buildings.find(b => b.type === 'woodcutter' && b.progress >= 1 && !b.removed);
    const ex = api.explain({ buildingId: wc.id });
    const stop = ex.building?.production?.stop || null;
    const central = round(sim.resources.firewood);
    const housingStock = round(o.firewood.housingStock);
    const supplyGuarantee = stop ? round(stop.stock) : null;
    const physical = stop ? round(stop.physical) : null;
    const numbers = [central, housingStock, supplyGuarantee, physical, round(o.firewood.winterTarget)].filter(v => v != null);
    d.firewood = {
      t: round(o.time),
      resourceBarFirewood: central,
      observeFirewood: o.firewood,
      woodcutterStatus: ex.building?.status ?? null,
      woodcutterBlockerText: (ex.blockers || []).map(b => b.text),
      stopText: stop ? `有效供热保障 ${supplyGuarantee} / ${round(stop.target)} · 中央 ${round(stop.stored)} · 物理木柴 ${physical}` : null,
      distinctNumbers: [...new Set(numbers)],
      flags: {
        threeDifferentMeasures: new Set(numbers).size >= 3,
      },
    };
  }

  // C4 “减少入住”等不可执行建议：记录出现次数并确认 legalActions 中没有对应动作
  if (!d.legalTypes) {
    const legal = api.legalActions({ sites: false });
    d.legalTypes = [...new Set((legal.actions || []).map(a => a.type))].sort();
  }
  const adv = o.diagnostics?.advice;
  if (adv) {
    const text = `${adv.title || ''} ${adv.note || ''}`;
    if (/减少入住|暂停下一次入住|少接人/.test(text)) d.reduceOccupancyAdviceTicks = (d.reduceOccupancyAdviceTicks || 0) + 1;
    if (adv.id === null || adv.id === undefined) d.unidentifiedAdviceTicks = (d.unidentifiedAdviceTicks || 0) + 1;
    if (adv.level === 'danger' && !adv.action) d.dangerNoActionTicks = (d.dangerNoActionTicks || 0) + 1;
    if (adv.title === '春播窗口' && adv.building && adv.building !== 'plot') d.springTitleNonPlotBuildingTicks = (d.springTitleNonPlotBuildingTicks || 0) + 1;
  }
}

function runPolicy({ seed, route, raidArm = RAID_ARMS[0], horizon, diagnostics = false }) {
  const patch = raidSourcePatch(raidArm);
  const opts = patch ? { sourcePatch: patch } : {};
  const { api, sim } = bootGame(seed, opts);
  const ev = newEventCollector(sim);
  const o0 = api.observe();

  const ms = {
    firstFoodT: null, firstWoodT: null, plotOrderT: null, plotDoneT: null,
    sowDetectedT: null, sownStartT: null, firstGrainInStockT: null,
    firstHouseOrderT: null, houseDoneT: null, firstGrowthT: null, firstWoodcutterDoneT: null,
  };
  let plotOrdered = false, foodSeen = o0.resources.food > 0;
  let minFood = o0.resources.food, minHealth = o0.population.health, minHappiness = o0.population.happiness;
  let minFoodAfterFirstMeal = null, minFoodAfterFirstMealYear1 = null, minHealthYear1 = o0.population.health;
  let zeroSecondsAfterFirstMeal = 0, zeroSecondsAfterFirstMealYear1 = 0;
  const at = {};
  const advice = { transitions: [], ticks: 0, lastKey: null, levelCounts: {}, actionTicks: {}, noActionTicks: 0 };
  const diag = diagnostics ? { legalTypes: null } : null;
  const state = { diag };

  for (let t = 0; t <= horizon; t += DT) {
    ev.drain();
    const o = api.observe();
    ms.firstFoodT ??= o.resources.food > 0 ? o.time : null;
    ms.firstWoodT ??= o.resources.wood > 0 ? o.time : null;
    ms.firstGrainInStockT ??= o.resources.grain > 0 ? o.time : null;
    ms.firstWoodcutterDoneT ??= o.buildings.some(b => b.type === 'woodcutter' && b.progress >= 1) ? o.time : null;
    const plot = (sim.buildings || []).find(b => b.type === 'plot' && !b.removed);
    if (plot && plot.progress >= 1) ms.plotDoneT ??= o.time;
    if (plot && (plot.sown || []).some(Boolean) && ms.sowDetectedT == null) {
      ms.sowDetectedT = o.time;
      const firstSown = (plot.sown || []).find(Boolean);
      ms.sownStartT = round(firstSown.start);
    }
    const house = (sim.buildings || []).find(b => b.type === 'house' && !b.removed);
    if (house && ms.firstHouseOrderT == null) ms.firstHouseOrderT = o.time;
    if (house && house.progress >= 1) ms.houseDoneT ??= o.time;
    if (o.population.count > 5) ms.firstGrowthT ??= o.time;
    minFood = Math.min(minFood, o.resources.food);
    minHealth = Math.min(minHealth, o.population.health);
    minHappiness = Math.min(minHappiness, o.population.happiness);
    if (t <= 360) minHealthYear1 = Math.min(minHealthYear1, o.population.health);
    if (ms.firstFoodT != null) {
      minFoodAfterFirstMeal = minFoodAfterFirstMeal == null ? o.resources.food : Math.min(minFoodAfterFirstMeal, o.resources.food);
      if (o.resources.food <= 0) zeroSecondsAfterFirstMeal++;
      if (t <= 360) {
        minFoodAfterFirstMealYear1 = minFoodAfterFirstMealYear1 == null ? o.resources.food : Math.min(minFoodAfterFirstMealYear1, o.resources.food);
        if (o.resources.food <= 0) zeroSecondsAfterFirstMealYear1++;
      }
    }

    if (t === 360 || t === horizon) {
      at[t] = {
        t: o.time, seasonIndex: o.seasonIndex, pop: o.population.count, health: o.population.health, happiness: o.population.happiness,
        food: o.resources.food, grain: o.resources.grain, wood: o.resources.wood, firewood: o.firewood,
        buildings: o.buildings.map(b => `${b.type}${b.progress >= 1 ? '' : '(site)'}`).sort(),
        growth: growthSnapshot(api),
      };
    }

    const adv = normalizeAdvice(o.diagnostics?.advice || null);
    if (adv) {
      advice.ticks++;
      advice.levelCounts[adv.level] = (advice.levelCounts[adv.level] || 0) + 1;
      const sig = `${adv.id}|${adv.phase}|${adv.level}|${adv.title}|${adv.building || ''}|${adv.action ? adv.action.type : ''}`;
      if (sig !== advice.lastKey) {
        advice.lastKey = sig;
        advice.transitions.push({ t: o.time, ...adv });
      }
      if (adv.action) advice.actionTicks[adv.action.type] = (advice.actionTicks[adv.action.type] || 0) + 1;
      else advice.noActionTicks++;
    }
    if (diagnostics) collectDiagnostics(api, sim, t, state, o);

    // ── 行动 ──
    const isOptimal = route === 'optimal-opening';
    if (t === 0 && isOptimal) {
      const g = api.sites('gather', 1)[0];
      if (g) api.execute({ type: 'build', building: 'gather', x: g[0], z: g[1], rot: g[2] || 0 });
      const f = api.clearingSites('fell', 1)[0];
      if (f) api.execute({ type: 'clearCells', tool: 'fell', cells: [{ x: f.x, z: f.z }] });
    } else if (adv) {
      if (route === 'optimal-opening' && !plotOrdered && o.resources.wood >= 1) {
        const s = api.sites('plot', 1)[0];
        if (s) {
          const r = api.execute({ type: 'build', building: 'plot', x: s[0], z: s[1], rot: s[2] || 0 });
          if (r.ok) { plotOrdered = true; ms.plotOrderT ??= o.time; }
        }
      }
      if (adv.action && adv.action.kind === 'build' && adv.action.type) {
        const type = adv.action.type;
        const s = api.sites(type, 1)[0];
        if (s) {
          const r = api.execute({ type: 'build', building: type, x: s[0], z: s[1], rot: s[2] || 0 });
          if (r.ok && type === 'plot') { plotOrdered = true; ms.plotOrderT ??= o.time; }
        }
      } else if (adv.phase === 'prepare' && /清障伐木/.test(adv.prerequisite || '')) {
        const mayFell = route !== 'note-wait-meal' || foodSeen;
        if (mayFell && !(o.clearing || []).length) {
          const f = api.clearingSites('fell', 1)[0];
          if (f) api.execute({ type: 'clearCells', tool: 'fell', cells: [{ x: f.x, z: f.z }] });
        }
      }
    }
    if (o.resources.food > 0) foodSeen = true;

    if (t < horizon) api.advance(DT);
  }

  ev.drain();
  const end = api.observe();
  const events = ev.all;
  const countType = type => events.filter(e => e.type === type).length;
  const raids = events.filter(e => e.type === 'raid_breach').map(e => ({ t: e.t, amount: e.amount, foodAfter: e.food }));

  // 建议稳定性与错配
  const tr = advice.transitions;
  const flickers = [];
  for (let i = 1; i < tr.length; i++) {
    const a = tr[i - 1], b = tr[i];
    if (a.title === b.title && a.level !== b.level && b.t - a.t <= 20) {
      flickers.push({ kind: 'level-flip', fromT: a.t, toT: b.t, title: a.title, fromLevel: a.level, toLevel: b.level });
    }
  }
  for (let i = 2; i < tr.length; i++) {
    const a = tr[i - 2], b = tr[i - 1], c = tr[i];
    if (a.title === c.title && a.title !== b.title && b.t - a.t <= 20 && c.t - b.t <= 20) {
      flickers.push({ kind: 'aba-title', fromT: a.t, toT: c.t, aTitle: a.title, bTitle: b.title, aLevel: a.level, bLevel: b.level, cLevel: c.level });
    }
  }
  const springTitleNonPlot = tr.filter(x => x.title === '春播窗口' && x.building && x.building !== 'plot');
  const dangerReduceOccupancy = tr.filter(x => x.level === 'danger' && /减少入住|暂停下一次入住|少接人/.test(`${x.title || ''} ${x.note || ''}`));
  const noActionDanger = tr.filter(x => x.level === 'danger' && !x.action);

  const result = {
    seed, route, horizon,
    raidArm: raidArm.id,
    initial: {
      resources: o0.resources,
      population: o0.population.count,
      buildings: o0.buildings.map(b => `${b.type}${b.progress >= 1 ? '' : '(site)'}`),
    },
    milestones: ms,
    raids,
    totalRaidLoss: round(raids.reduce((a, r) => a + (Number(r.amount) || 0), 0)),
    mins: { food: round(minFood), health: round(minHealth), happiness: round(minHappiness) },
    foodSecurity: {
      minFoodAfterFirstMeal: round(minFoodAfterFirstMeal),
      minFoodAfterFirstMealYear1: round(minFoodAfterFirstMealYear1),
      zeroSecondsAfterFirstMeal,
      zeroSecondsAfterFirstMealYear1,
      minHealthYear1: round(minHealthYear1),
    },
    checks: {
      sownInYear1Spring: ms.sowDetectedT != null && ms.sowDetectedT < SPRING_END,
      sowMarginSeconds: ms.sownStartT != null ? round(SPRING_END - ms.sownStartT) : null,
      firstGrowthWithinHorizon: ms.firstGrowthT != null,
    },
    snapshots: at,
    end: {
      t: end.time, pop: end.population.count, health: end.population.health, happiness: end.population.happiness,
      food: end.resources.food, wood: end.resources.wood, grain: end.resources.grain, firewood: end.firewood,
      buildings: end.buildings.map(b => `${b.type}${b.progress >= 1 ? '' : '(site)'}`).sort(),
    },
    eventCounts: {
      food_empty: countType('food_empty'), villager_left: countType('villager_left'), raid_breach: raids.length,
      winter_start: countType('winter_start'), firewood_empty_winter: countType('firewood_empty_winter'),
    },
    advice: {
      transitions: tr.map(compactAdviceEntry),
      transitionCount: tr.length,
      levelCounts: advice.levelCounts,
      actionTicks: advice.actionTicks,
      noActionTicks: advice.noActionTicks,
      flickers,
      severitySwings: flickers.filter(f => f.kind === 'aba-title' && (f.aLevel !== f.bLevel || f.bLevel !== f.cLevel)),
      springTitleNonPlot: springTitleNonPlot.map(compactAdviceEntry),
      dangerReduceOccupancy: dangerReduceOccupancy.map(compactAdviceEntry),
      dangerNoActionTicks: noActionDanger.length,
    },
  };
  if (diagnostics) result.diagnostics = state.diag;
  return { result, api, sim, o0 };
}

function initialAdviceOf(seed) {
  // 记录每个种子的 t=0 官方建议原文（Stage A 的引文来源）
  const { api } = bootGame(seed, {});
  return readAdvice(api);
}

// ── 证据校验 ─────────────────────────────────────────────────────────────────
function validateEvidence(o) {
  assert.equal(o.format, FORMAT);
  assert.ok(o.source && /^[a-f0-9]{40}$/.test(o.source.head), 'source.head');
  assert.ok(/^[a-f0-9]{40}$/.test(o.source.srcTree), 'source.srcTree');
  assert.match(o.source.htmlSHA256, /^[a-f0-9]{64}$/);
  assert.equal(o.source.srcDirty, false, 'witness must be recorded on a clean src tree');
  assert.ok(o.assumptions && Array.isArray(o.assumptions.seeds) && o.assumptions.seeds.length >= 1);
  for (const route of Object.keys(ROUTES)) {
    assert.ok(o.stageA.routes[route], `stageA route ${route}`);
    for (const seed of o.assumptions.seeds) {
      const r = o.stageA.routes[route][String(seed)];
      assert.ok(r, `stageA ${route} seed ${seed}`);
      assert.equal(typeof r.checks.sownInYear1Spring, 'boolean');
      assert.ok(r.milestones && r.end && r.advice);
    }
  }
  assert.equal(o.stageB.arms.length, RAID_ARMS.length);
  for (const arm of o.stageB.arms) {
    assert.ok(RAID_ARMS.some(x => x.id === arm.id));
    for (const seed of o.stageB.seeds) {
      const r = arm.seeds[String(seed)];
      assert.ok(r && r.milestones && Array.isArray(r.raids), `stageB ${arm.id} seed ${seed}`);
    }
  }
  assert.ok(o.stageC && o.assumptions.seeds.includes(o.stageC.seed), 'stageC seed');
  const c = o.stageC;
  assert.equal(c.checks.hallNoFlourDemandOnTownHall.observed, true);
  assert.equal(c.checks.growingFieldReportedIdle.observed, true);
  assert.equal(c.checks.firewoodThreeMeasures.observed, true);
  assert.ok(Array.isArray(c.checks.reduceOccupancyHasNoLegalAction.legalTypes));
  assert.equal(c.checks.reduceOccupancyHasNoLegalAction.matchingActions.length, 0);
  assert.ok(Array.isArray(c.adviceStability.flickers) && o.stageA.routes['card-1s'] && o.stageA.routes['card-1s'][String(o.stageC.seed)]);
  assert.ok(c.sourcePatchAnchors.every(a => a.count === 1), 'raid patch anchors unique');
}

if (hasFlag('check-evidence')) {
  validateEvidence(JSON.parse(fs.readFileSync(EVIDENCE_PATH, 'utf8')));
  console.log('new-player survival loop evidence schema OK');
  process.exit(0);
}

// ── 运行 ─────────────────────────────────────────────────────────────────────
const t0 = Date.now();
const identity = sourceIdentity();
const evidence = {
  format: FORMAT,
  source: identity,
  assumptions: {
    seeds,
    stageAHorizon: STAGE_A_HORIZON,
    stageBHorizon: STAGE_B_HORIZON,
    decisionPollSeconds: DT,
    springEndSeconds: SPRING_END,
    routes: ROUTES,
    raidArms: RAID_ARMS,
    notes: [
      '默认新局（bootGame(seed,{})）实测初始：0 粮/0 木/0 柴/0 石/0 工具，仅议事厅蓝图与 5 名居民。',
      '1 秒轮询代表反应极快的玩家上界；真实玩家的阅读与点击延迟只会更晚。',
      '首播时间取耕地 sown[].start 的实测值；sowDetectedT 为首次观察到已播种的采样上界。',
      '首份自产原粮入库取 resources.grain 首次 > 0 的时刻。',
      '狼群对照不改 src/ 与 HTML，仅在本进程内做唯一锚点替换；B/D 将初始 raidTimer 150→300（首破门约 345s 而非约 195s），后续 190s 重置不变；C/D 每破门扣 min(6, 当前口粮)。',
      'Stage B 使用 card-1s 玩家代理（最配合游戏建议的玩家），四臂除狼群参数外其余完全一致。',
    ],
  },
  stageA: { seeds, routes: {}, initialAdvice: {} },
  stageB: { seeds, arms: [] },
  stageC: null,
};

if (stages.has('a')) {
  for (const seed of seeds) evidence.stageA.initialAdvice[String(seed)] = initialAdviceOf(seed);
  for (const route of Object.keys(ROUTES)) {
    evidence.stageA.routes[route] = {};
    for (const seed of seeds) {
      const diagnostics = route === 'card-1s' && seed === seeds[0] && stages.has('c');
      const { result } = runPolicy({ seed, route, horizon: STAGE_A_HORIZON, diagnostics });
      evidence.stageA.routes[route][String(seed)] = result;
      const c = result.checks, m = result.milestones;
      console.log(`[A] seed=${seed} route=${route} sow=${m.sownStartT ?? '-'} Y1sow=${c.sownInYear1Spring} grain>0=${m.firstGrainInStockT ?? '-'} growth=${m.firstGrowthT ?? '-'} minFoodY1=${result.foodSecurity.minFoodAfterFirstMealYear1} zeroSecY1=${result.foodSecurity.zeroSecondsAfterFirstMealYear1} minHealthY1=${result.foodSecurity.minHealthYear1} pop@600=${result.end.pop} raids=${result.raids.length}/${result.totalRaidLoss}`);
    }
  }
}

if (stages.has('b')) {
  for (const arm of RAID_ARMS) {
    const armOut = { id: arm.id, label: arm.label, firstRaidTimer: arm.firstRaidTimer, lossCap: arm.lossCap, seeds: {}, summary: null };
    for (const seed of seeds) {
      const { result } = runPolicy({ seed, route: 'card-1s', raidArm: arm, horizon: STAGE_B_HORIZON });
      armOut.seeds[String(seed)] = result;
      const m = result.milestones;
      console.log(`[B] arm=${arm.id} seed=${seed} raids=${result.raids.length}/${result.totalRaidLoss} minFoodY1=${result.foodSecurity.minFoodAfterFirstMealYear1} zeroSecY1=${result.foodSecurity.zeroSecondsAfterFirstMealYear1} minHealthY1=${result.foodSecurity.minHealthYear1} growth=${m.firstGrowthT ?? '-'} pop@360=${result.snapshots?.[360]?.pop ?? '-'} pop@720=${result.end.pop}`);
    }
    const rows = Object.values(armOut.seeds);
    const avg = fn => round(rows.reduce((a, r) => a + (Number(fn(r)) || 0), 0) / rows.length, 2);
    armOut.summary = {
      seedCount: rows.length,
      sowInYear1Count: rows.filter(r => r.checks.sownInYear1Spring).length,
      growthWithinHorizonCount: rows.filter(r => r.checks.firstGrowthWithinHorizon).length,
      meanMinFood: avg(r => r.mins.food),
      meanMinFoodAfterFirstMealYear1: avg(r => r.foodSecurity.minFoodAfterFirstMealYear1),
      meanZeroSecondsAfterFirstMealYear1: avg(r => r.foodSecurity.zeroSecondsAfterFirstMealYear1),
      meanMinHealth: avg(r => r.mins.health),
      meanMinHealthYear1: avg(r => r.foodSecurity.minHealthYear1),
      meanRaidBreaches: avg(r => r.raids.length),
      meanTotalRaidLoss: avg(r => r.totalRaidLoss),
      meanPopAt360: avg(r => r.snapshots?.[360]?.pop),
      meanPopAt720: avg(r => r.end.pop),
      meanFoodAt360: avg(r => r.snapshots?.[360]?.food),
      meanFoodEmptyEvents: avg(r => r.eventCounts.food_empty),
      meanVillagerLeftEvents: avg(r => r.eventCounts.villager_left),
    };
    evidence.stageB.arms.push(armOut);
  }
}

if (stages.has('c')) {
  const seed = seeds[0];
  const diagRun = evidence.stageA.routes['card-1s']?.[String(seed)];
  let diagnostics = diagRun?.diagnostics;
  let adviceRun = diagRun;
  if (!diagnostics) {
    const { result } = runPolicy({ seed, route: 'card-1s', horizon: STAGE_A_HORIZON, diagnostics: true });
    diagnostics = result.diagnostics;
    adviceRun = result;
  }
  const art = [
    { anchor: RAID_ANCHOR_TIMER, count: fs.readFileSync(path.join(ROOT, 'frosthold-threejs.html'), 'utf8').split(RAID_ANCHOR_TIMER).length - 1 },
    { anchor: RAID_ANCHOR_BREACH, count: fs.readFileSync(path.join(ROOT, 'frosthold-threejs.html'), 'utf8').split(RAID_ANCHOR_BREACH).length - 1 },
  ];
  const nonExecutableWords = /减少入住|暂停下一次入住|少接人/;
  const legalTypes = diagnostics?.legalTypes || [];
  const matchingActions = legalTypes.filter(t => /evict|expel|reduce|occupan|admission|immigra|leave/i.test(t));
  const adv = adviceRun.advice;
  evidence.stageC = {
    seed,
    diagnostics: {
      hall: diagnostics?.hall || null,
      field: diagnostics?.field || null,
      firewood: diagnostics?.firewood || null,
      reduceOccupancyAdviceTicks: diagnostics?.reduceOccupancyAdviceTicks || 0,
      unidentifiedAdviceTicks: diagnostics?.unidentifiedAdviceTicks || 0,
      dangerNoActionTicks: diagnostics?.dangerNoActionTicks || 0,
      springTitleNonPlotBuildingTicks: diagnostics?.springTitleNonPlotBuildingTicks || 0,
    },
    adviceStability: {
      transitionCount: adv.transitionCount,
      flickers: adv.flickers,
      springTitleNonPlot: adv.springTitleNonPlot,
      dangerReduceOccupancy: adv.dangerReduceOccupancy,
      dangerNoActionTransitions: adv.transitions.filter(x => x.level === 'danger' && !x.action).length,
    },
    checks: {
      hallNoFlourDemandOnTownHall: {
        observed: !!diagnostics?.hall?.flags?.noFlourDemandOnHall,
        atT: diagnostics?.hall?.t ?? null,
        status: diagnostics?.hall?.status ?? null,
        blockerText: diagnostics?.hall?.blockers?.map(b => b.text)?.join(' | ') ?? null,
        millCount: diagnostics?.hall?.millCount ?? null,
      },
      growingFieldReportedIdle: {
        observed: !!diagnostics?.field?.flags?.growingReportedIdle,
        atT: diagnostics?.field?.t ?? null,
        sown: diagnostics?.field?.sown ?? null,
        status: diagnostics?.field?.status ?? null,
        blockerText: diagnostics?.field?.blockers?.map(b => b.text)?.join(' | ') ?? null,
      },
      firewoodThreeMeasures: {
        observed: !!diagnostics?.firewood?.flags?.threeDifferentMeasures,
        atT: diagnostics?.firewood?.t ?? null,
        resourceBarFirewood: diagnostics?.firewood?.resourceBarFirewood ?? null,
        housingStock: diagnostics?.firewood?.observeFirewood?.housingStock ?? null,
        winterTarget: diagnostics?.firewood?.observeFirewood?.winterTarget ?? null,
        physical: diagnostics?.firewood?.stopText ?? null,
        distinctNumbers: diagnostics?.firewood?.distinctNumbers ?? [],
        stopText: diagnostics?.firewood?.stopText ?? null,
      },
      reduceOccupancyHasNoLegalAction: {
        adviceTicksMentioningReduceOccupancy: diagnostics?.reduceOccupancyAdviceTicks || 0,
        legalTypes,
        matchingActions,
      },
    },
    sourcePatchAnchors: art,
  };
  console.log(`[C] hallNoFlourDemand=${evidence.stageC.checks.hallNoFlourDemandOnTownHall.observed} growingFieldIdle=${evidence.stageC.checks.growingFieldReportedIdle.observed} firewood3=${evidence.stageC.checks.firewoodThreeMeasures.observed} reduceOccTicks=${diagnostics?.reduceOccupancyAdviceTicks || 0} flickers=${adv.flickers.length}`);
}

if (outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 1) + '\n');
  console.log(`evidence written: ${path.relative(ROOT, outPath)} (${Math.round((Date.now() - t0) / 1000)}s)`);
} else {
  console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s (no file written)`);
}
