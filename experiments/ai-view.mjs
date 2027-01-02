// AI 决策视图（独立实验，不改 GameAPI 契约）：把原始 GameAPI 观察压成 LLM/脚本可读的小对象。
// 全部字段只从公开的 GameAPI.observeAndExplain()（旧 API 回退 observe/explain）/ legalActions() 派生，不读内部状态、不写世界。
// 用法：
//   import { compactView, compactLegalActions, viewStats } from './ai-view.mjs';
//   node experiments/ai-view.mjs --stats   # 打印 t=0 原始/压缩体积对比
//   node experiments/ai-view.mjs --check   # 断言压缩视图不丢决策关键字段

import {compactTerritory} from './play-session.mjs';

export function compactViewWithRaw(api) {
  // One trusted observation and its synchronous explanation; retain old adapters and
  // the historical best-effort explanation behavior if the paired query is unavailable.
  let paired;
  try { if (typeof api.observeAndExplain === 'function') paired = api.observeAndExplain(); } catch {}
  const o = paired?.observation ?? api.observe();
  const counts = {};
  const buildings = [];
  for (const b of o.buildings) {
    const c = counts[b.type] || (counts[b.type] = { complete: 0, pending: 0, paused: 0 });
    if (!b.complete) c.pending++;
    else if (b.active === false) c.paused++;
    else c.complete++;
    if (b.type === 'plot') continue; // 单格耕地按计数汇总；原始 observe 顶层 fields 已去重
    const x = { id: b.id, type: b.type, x: b.x, z: b.z, complete: !!b.complete, active: b.active !== false };
    if (!b.complete) {
      x.progress = b.progress;
      if (b.work) { x.phase = b.work.phase; x.paused = !!b.work.paused; }
      if (b.materials) x.materials = { required: b.materials.required, delivered: b.materials.delivered, remaining: b.materials.remaining };
    } else {
      if (b.crew !== undefined) x.crew = b.crew;
      if (b.jobLimit !== undefined) x.jobLimit = b.jobLimit;
      if (b.staffLimit !== undefined) x.staffLimit = b.staffLimit;
      if (b.crop) x.crop = b.crop;
      if (b.fallow) x.fallow = true;
      if (b.stopAt != null) x.stopAt = b.stopAt;
      if (b.forestCut === false || b.forestPlant === false) x.forest = { cut: b.forestCut !== false, plant: b.forestPlant !== false };
    }
    buildings.push(x);
  }
  let issues = [];
  try {
    const ex = paired?.explanation ?? api.explain();
    issues = (ex.issues || []).map(i => ({ code: i.code, severity: i.severity, text: i.text }));
  } catch {}
  const ch = api.challenge ? api.challenge.current() : null;
  const view = {
    t: o.time, year: o.year, season: o.season, seasonIndex: o.seasonIndex,
    ...compactTerritory(o),
    population: o.population,
    resources: o.resources,
    needs: o.needs,
    firewood: o.firewood,
    tools: { stock: o.tools.stock, posts: o.tools.posts, coverage: o.tools.coverage, mult: o.tools.mult, actualCoverage: o.tools.actualCoverage, actualMult: o.tools.actualMult },
    storage: o.storage,
    labor: { total: o.labor.total, ready: o.labor.ready, working: o.labor.working, traveling: o.labor.traveling, idle: o.labor.idle, assigned: o.labor.assigned, planned: o.labor.planned },
    counts,
    buildings,
    issues,
    challenge: ch ? { active: !!api.challenge.active, ...ch } : null,
    events: (o.events || []).slice(-4).map(e => ({ t: e.t, year: e.year, season: e.season, type: e.type, cause: e.cause })),
  };
  return { raw: o, view };
}

export function compactView(api) { return compactViewWithRaw(api).view; }

// Compact build effects are sparse on the wire: exactly these numeric zero
// defaults can be omitted. Keep all nonzero and unknown effects from GameAPI.
const BUILD_EFFECT_DEFAULTS = { jobs: 0, beds: 0, annualFoodDemandDelta: 0 };
export function expandBuildEffects(effects) { return { ...BUILD_EFFECT_DEFAULTS, ...effects }; }
function compactBuildEffects(effects) {
  if (!effects) return effects;
  return Object.fromEntries(Object.entries(effects).filter(([k,v]) =>
    !Object.hasOwn(BUILD_EFFECT_DEFAULTS,k) || v !== BUILD_EFFECT_DEFAULTS[k]));
}

export function compactLegalActions(api, options = {}) {
  const raw = api.legalActions(options);
  const actions = raw.actions || [];
  const builds = actions.filter(a => a.type === 'build').map(a => ({
    building: a.building, label: a.label, allowed: a.allowed, reasons: a.reasons || [],
    cost: a.cost, funded: a.funded, hasLegalSite: a.hasLegalSite, shortage: a.shortage || '',
    siteCount: a.siteCount, effects: compactBuildEffects(a.effects), sites: options.sites === false ? undefined : a.sites,
  }));
  const management = {};
  const roles = [], workOptions = [];
  let advance = null;
  for (const a of actions) {
    if (a.type === 'build') continue;
    if (a.type === 'setRoleCap') { roles.push({ role: a.role, current: a.current, allowed: a.allowed }); continue; }
    if (a.type === 'setWorkOption') { workOptions.push({ key: a.key, current: a.current, allowed: a.allowed }); continue; }
    if (a.type === 'advance') { advance = { minSeconds: a.minSeconds, maxSeconds: a.maxSeconds, stepSeconds: a.stepSeconds }; continue; }
    const row = management[a.type] || (management[a.type] = { total: 0, allowed: 0 });
    row.total++;
    if (a.allowed) row.allowed++;
    if (a.type === 'unlockTerritory' && a.allowed) (row.targets ??= []).push({tx:a.tx,tz:a.tz});
  }
  return { time: raw.time, builds, management, roles, workOptions, advance };
}

export function viewStats(api) {
  const { raw, view } = compactViewWithRaw(api);
  const rawBytes = JSON.stringify(raw).length;
  const viewBytes = JSON.stringify(view).length;
  const rawLegal = api.legalActions({ sites: false });
  const compactLegal = compactLegalActions(api, { sites: false });
  return {
    rawObserveBytes: rawBytes, viewBytes, ratio: Number((rawBytes / Math.max(1, viewBytes)).toFixed(2)),
    rawBuildingsBytes: JSON.stringify(raw.buildings).length,
    rawLegalActions: rawLegal.actions.length, compactLegalBytes: JSON.stringify(compactLegal).length,
    rawLegalBytes: JSON.stringify(rawLegal).length, plots: (view.counts.plot?.complete || 0) + (view.counts.plot?.pending || 0),
  };
}

import { fileURLToPath } from 'node:url';
import path from 'node:path';
const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { bootGame } = await import('./game-api.mjs');
  const args = process.argv.slice(2);
  const seed = Number((args.find(a => a.startsWith('--seed=')) || '').slice(7) || 11);
  const { api } = bootGame(seed, { challenge: true });
  const s = viewStats(api);
  console.log(JSON.stringify(s));
  console.log('compactView sample:', JSON.stringify(compactView(api)).slice(0, 900));
  if (args.includes('--check')) {
    const assert = (cond, msg) => { if (!cond) { console.error('FAIL', msg); process.exit(1); } };
    const raw = api.observe(), v = compactView(api);
    assert(v.t === raw.time && v.population.count === raw.population.count, '基础时间/人口');
    assert(JSON.stringify(v.resources) === JSON.stringify(raw.resources), '资源一致');
    assert((v.counts.plot?.complete || 0) === raw.buildings.filter(b => b.type === 'plot').length, '耕地计数');
    assert(JSON.stringify(v).includes('fieldCells') === false, '压缩视图不含 fieldCells');
    assert(s.ratio >= 1.5, '压缩比至少 1.5x');
    console.log('AI-VIEW CHECK OK');
  }
}
