// 前 30 分钟经营体验校准：开局 A–E 对照 + 负反馈/恢复统计。
// 纯研究脚本：生产源码不改；所有玩家决策只走公开 GameAPI（observe/sites/clearingSites/explain/execute/advance）；
// 仅 D 臂用 __sim.seedBuild + sowBed 造「开局已有少量已播耕地」夹具（不扣资源、不写资源）。
//
// 用法：
//   node experiments/opening-calibration.mjs --phase=budget
//   node experiments/opening-calibration.mjs --phase=screen --out=/tmp/screen.json
//   node experiments/opening-calibration.mjs --phase=full --arms=B,C,D_beans,E3 --until=1800 --out=/tmp/full.json
//   node experiments/opening-calibration.mjs --phase=arm --arm=B --seed=88 --until=360
// 可选 --seeds=11,23,37,88,5
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';

const git = (...args) => execFileSync('git', args, {cwd: new URL('../', import.meta.url), encoding: 'utf8'}).trim();
const r2 = x => Math.round(x * 100) / 100;

// ---------- 臂定义 ----------
// stocks: 通过唯一源码锚点替换 src/10-defs-buildings.js 初始库存（C/E 臂）；
// presow: D 臂夹具（开局已有 count 块当季已播耕地）；
// policy: 'advice' = 复刻现行 33-build-advice 建议规则（只能点建议项）；'bottleneck' = 按瓶颈行动；
// delay: 开局前 N 秒完全不操作（模拟新玩家阅读界面的时间）。
const ARMS = {
  A: {policy: 'advice', stocks: {}, label: '现行零库存 + 照 HUD 发展建议点'},
  B: {policy: 'bottleneck', stocks: {}, label: '零库存 + 修正后瓶颈策略'},
  B_delay60: {policy: 'bottleneck', stocks: {}, delay: 60, label: '零库存 + 发呆 60s 后按瓶颈策略'},
  B_delay90: {policy: 'bottleneck', stocks: {}, delay: 90, label: '零库存 + 发呆 90s 后按瓶颈策略'},
  B_delay150: {policy: 'bottleneck', stocks: {}, delay: 150, label: '零库存 + 发呆 150s 后按瓶颈策略'},
  C: {policy: 'bottleneck', stocks: {wood: 4}, label: '+4 木 + 瓶颈策略'},
  D_barley: {policy: 'bottleneck', stocks: {}, presow: {count: 2, crop: 'barley'}, label: '+2 块已播原粮耕地 + 瓶颈策略'},
  D_beans: {policy: 'bottleneck', stocks: {}, presow: {count: 2, crop: 'beans'}, label: '+2 块已播豆类耕地 + 瓶颈策略'},
  E1: {policy: 'bottleneck', stocks: {wood: 4, food: 20}, label: '4木+20粮 + 瓶颈策略'},
  E2: {policy: 'bottleneck', stocks: {wood: 8, food: 20}, label: '8木+20粮 + 瓶颈策略'},
  E3: {policy: 'bottleneck', stocks: {wood: 8, food: 20, firewood: 6}, label: '8木+20粮+6柴 + 瓶颈策略'},
  E4: {policy: 'bottleneck', stocks: {wood: 10, food: 20, firewood: 6}, label: '10木+20粮+6柴 + 瓶颈策略'},
};
const DEFAULT_SEEDS = [11, 23, 37, 88, 5];

// ---------- C/E 臂：初始库存源码锚点替换 ----------
function stockPatch(stocks) {
  const food = stocks.food ?? 0, wood = stocks.wood ?? 0, firewood = stocks.firewood ?? 0;
  if (!stocks.food && !stocks.wood && !stocks.firewood) return undefined;
  return source => {
    const pairs = [
      // 食物唯一账本是 resources.foodTypes（resources.food 是派生 getter，13-p2-food-types.js）；
      // 启动物资的 20 粮按原粮（grain，可直接食用）发放。
      ['const FOOD_TYPES_INITIAL=strictFrontierEnabled()?{grain:0,vegetable:0,protein:0,fruit:0,bread:0}:', `const FOOD_TYPES_INITIAL=strictFrontierEnabled()?{grain:${food},vegetable:0,protein:0,fruit:0,bread:0}:`],
      ['wood:strictFrontierEnabled()?0:7,', `wood:${wood},`],
      ['firewood:strictFrontierEnabled()?0:12,', `firewood:${firewood},`],
    ];
    for (const [anchor, repl] of pairs) {
      const n = source.split(anchor).length - 1;
      assert.equal(n, 1, `初始库存锚点必须唯一：${anchor} 出现 ${n} 次`);
      source = source.replace(anchor, repl);
    }
    return source;
  };
}

// ---------- D 臂：开局已播耕地夹具 ----------
function presowFixture(api, sim, {count, crop}) {
  const sites = api.sites('plot', 12);
  const ids = [];
  for (const [x, z, rot] of sites) {
    if (ids.length >= count) break;
    if (!sim.canPlace('plot', x, z, rot || 0)) continue;
    sim.seedBuild('plot', x, z);
    const b = sim.buildings[sim.buildings.length - 1];
    assert.equal(b.type, 'plot');
    b.crop = crop;
    sim.sowBed(b, 0);
    ids.push(b.id);
  }
  assert.equal(ids.length, count, 'D 臂夹具必须放满已播耕地');
  sim.rebuildPlots();
  return ids;
}

// ---------- 策略 P0：复刻 src/33-build-advice.js 的现行 HUD 发展建议 ----------
// buildSeqDone(type)===0 的候选按固定顺序取第一个「可负担（cost>0 且不短缺）」的，否则第一个；
// 原函数 buildSeqAffordable 要求 (wood+stone)>0，所以免费的 gather 永远不算 affordable。
const BUILD_ADVICE_ORDER = ['house', 'gather', 'plot', 'woodcutter', 'lumber', 'granary', 'mill', 'bakery', 'mine', 'blacksmith', 'watch', 'hunter', 'tailor', 'stonePit', 'market', 'barn', 'tradingPost', 'school', 'dorm'];
const exCache = new Map();
function cachedExplain(api, o, ty) {
  const key = `${ty}|${o.resources.wood}|${o.resources.stone}|${o.buildings.filter(b => b.complete || b.type === 'hall').length}|${o.frontierCampAvailable}`;
  if (!exCache.has(key)) exCache.set(key, api.explain({building: ty}));
  return exCache.get(key);
}
function policyAdvice(ctx) {
  const {api, o} = ctx;
  const doneOf = ty => o.buildings.filter(b => b.type === ty && b.complete).length;
  const options = BUILD_ADVICE_ORDER.filter(ty => doneOf(ty) === 0);
  let pick = null;
  for (const ty of options) {
    const ex = cachedExplain(api, o, ty);
    if (!ex?.ok) continue;
    const c = ex.building.cost || {};
    if (((c.wood || 0) + (c.stone || 0)) > 0 && ex.building.funded) { pick = {ty, ex}; break; }
  }
  if (!pick) pick = {ty: options[0], ex: cachedExplain(api, o, options[0])};
  const {ty, ex} = pick;
  if (!ex.building.funded) return {wait: `HUD建议=建${ty}（缺料：${ex.building.shortage || '材料不足'}，按钮禁用）`, blocked: true};
  const sites = ex.building.sites || [];
  if (!sites.length) return {wait: `HUD建议=建${ty}（无合法选址）`, blocked: true};
  return {actions: [{type: 'build', building: ty, x: sites[0][0], z: sites[0][1], rot: sites[0][2] ?? 0}], why: `照 HUD 建议建 ${ty}`};
}

// ---------- 策略 P1：按经济瓶颈行动（只读 observe / sites / clearingSites） ----------
// 瓶颈 → 行动 规则（与报告的「发展建议」表一一对应）：
//  1. 没有食物生产建筑                  → 建首座免费采集营地（优先级 3）
//  2. 春播窗口 + 耕地不足               → 建耕地（默认改种早熟豆类，春季 72s 成熟）
//  3. 没有木柴来源                      → 劈柴场（4 木）
//  4. 没有可持续木材                    → 护林小屋（4 木）
//  5. 人口顶到床位数、口粮/健康达标     → 民居（7 木）
//  6. 食物仓容利用率 ≥75%               → 粮仓（5 木）
//  7. 被狼群持续打劫（每 190s 抢 12）    → 哨塔（9 木 + 5 石）
//  8. 有矿石/木材余量后                 → 矿场（5 木 + 5 石）→ 铁匠铺（7 木 + 5 石）
//  9. 木材不足时伐木（避开采集营地 5 格内、避开护林小屋作业半径）；石料不足时采石。
// 耕地目标按真实缺口推导：ceil((人口×8 + 年狼袭损失 − 采集营地年供应) / 8)，限 0–6 块。
const CAMP_ANNUAL_EST = 64 * 0.85;   // 单座营地季配额 16×4=64，按 85% 实际利用率保守估
const RAID_LOSS_PER_YEAR = 24;        // 190s 一次破门 × 12 粮 ≈ 22.8/年

function plotsTarget(o) {
  const pop = o.population.count;
  const camps = o.buildings.filter(b => b.type === 'gather').length;
  const watch = o.buildings.some(b => b.type === 'watch' && b.complete);
  const demand = pop * 8 + (watch ? 0 : RAID_LOSS_PER_YEAR);
  const supply = camps * CAMP_ANNUAL_EST;
  return Math.max(0, Math.min(6, Math.ceil((demand - supply) / 8 - 1e-9)));
}

function fellSite(api, o) {
  const camp = o.buildings.find(b => b.type === 'gather');
  const lumber = o.buildings.find(b => b.type === 'lumber');
  if (!camp) return null;
  const cx = camp.x + 0.5, cz = camp.z + 0.5;
  const sites = api.clearingSites('fell', 64).filter(s => s.wood > 0)
    .filter(s => Math.hypot(s.x + 0.5 - cx, s.z + 0.5 - cz) > 5.0);
  if (!sites.length) return null;
  const score = s => Math.hypot(s.x + 0.5 - cx, s.z + 0.5 - cz) / s.wood +
    (lumber && Math.hypot(s.x + 0.5 - (lumber.x + 0.5), s.z + 0.5 - (lumber.z + 0.5)) < 5.5 ? 30 : 0);
  sites.sort((a, b) => score(a) - score(b));
  return sites[0];
}
function quarrySite(api, o) {
  const hall = o.buildings.find(b => b.type === 'hall');
  const rocks = api.clearingSites('quarry', 64).filter(s => s.stone > 0);
  if (!rocks.length) return null;
  const hx = (hall?.x ?? 0) + 1.5, hz = (hall?.z ?? 0) + 1.5;
  rocks.sort((a, b) => Math.hypot(a.x + 0.5 - hx, a.z + 0.5 - hz) / a.stone - Math.hypot(b.x + 0.5 - hx, b.z + 0.5 - hz) / b.stone);
  return rocks[0];
}

function policyBottleneck(ctx) {
  const {api, o} = ctx;
  if (ctx.arm.delay && o.time < ctx.arm.delay - 1e-9) return {wait: `开局发呆 ${ctx.arm.delay}s`};
  const res = o.resources, pop = o.population.count, cap = o.population.cap;
  const bs = o.buildings;
  const count = ty => bs.filter(b => b.type === ty).length;
  const pending = bs.filter(b => !b.complete && b.type !== 'hall');
  const clearing = o.clearing || [];
  const pendWood = clearing.filter(j => j.kind === 'fell').reduce((n, j) => n + j.wood, 0);
  const pendStone = clearing.filter(j => j.kind === 'quarry').reduce((n, j) => n + j.stone, 0);
  const wood = o.wood.available;
  const spring = o.seasonIndex === 0;
  const springT = o.seasonTime;

  // 0. 食物生产为空 → 首座免费采集营地
  if (count('gather') === 0) {
    const sites = api.sites('gather', 3);
    if (sites.length) return {actions: [{type: 'build', building: 'gather', x: sites[0][0], z: sites[0][1], rot: sites[0][2] ?? 0}], why: '没有食物生产 → 免费采集营地'};
    return {wait: '没有采集营地合法选址'};
  }
  // 1. 春播窗口：未播且已完工的耕地改种豆类（早熟）
  if (spring) {
    const doneIds = new Set(bs.filter(b => b.complete).map(b => b.id));
    for (const f of o.fields || []) {
      if (!doneIds.has(f.id)) continue;
      for (const c of f.cells || []) {
        if (!(c.sown > 0) && f.crop !== 'beans') {
          return {actions: [{type: 'setFieldCrop', buildingId: f.id, crop: 'beans'}], why: '春播窗口：耕地改种早熟豆类'};
        }
      }
    }
  }
  if (pending.length) return {wait: `等待在建 ${pending.map(b => b.type).join(',')}`};

  const plots = bs.filter(b => b.type === 'plot');
  if (spring) {
    // 耕地目标：需求缺口公式，或「口粮预测不安全 → 下一年春播再加 1 块」（上限 6）
    const target = Math.max(plotsTarget(o), !o.needs.foodOutlook.safe ? Math.min(6, plots.length + 1) : 0);
    const sown = plots.filter(p => (p.sown || 0) > 0).length;
    const windowOk = plots.length === 0 ? springT <= 66 : (sown >= plots.length && springT <= 60);
    if (plots.length < target && windowOk && wood >= 1) {
      const sites = api.sites('plot', 3);
      if (sites.length) return {actions: [{type: 'build', building: 'plot', x: sites[0][0], z: sites[0][1], rot: sites[0][2] ?? 0}], why: `春播窗内补耕地（已有 ${plots.length}/目标 ${target}）`};
    }
  }

  // 2. 下一步想建的建筑（瓶颈顺序）
  const hasLumber = count('lumber') > 0, hasWoodcutter = count('woodcutter') > 0;
  // 石料需求：哨塔只要木材产业就位就开始攒石；矿场/铁匠铺等人口 ≥6（要占 2 个常驻工人）再启动
  const stoneWant = (count('watch') === 0 && hasLumber ? 5 : 0) + (count('mine') === 0 && pop >= 6 ? 5 : 0) + (count('blacksmith') === 0 && count('mine') > 0 ? 5 : 0);
  let want = null;
  if (!hasWoodcutter) want = {ty: 'woodcutter', wood: 4, stone: 0, why: '没有木柴来源 → 劈柴场'};
  else if (!hasLumber) want = {ty: 'lumber', wood: 4, stone: 0, why: '没有可持续木材 → 护林小屋'};
  else if (pop >= cap && res.food >= 36 && o.population.health >= 50 && o.needs.foodOutlook.safe) want = {ty: 'house', wood: 7, stone: 0, why: '顶到住房上限且口粮/健康够安家 → 民居'};
  else if (count('granary') === 0 && (o.storage?.utilization ?? 0) >= 0.75) want = {ty: 'granary', wood: 5, stone: 0, why: '食物仓容利用率高 → 粮仓'};
  else if (count('watch') === 0) want = {ty: 'watch', wood: 9, stone: 5, why: '狼群每 190s 抢 12 粮（约 24/年）→ 哨塔'};
  else if (count('mine') === 0 && pop >= 6) want = {ty: 'mine', wood: 5, stone: 5, why: '准备铁器产业 → 矿场'};
  else if (count('blacksmith') === 0 && count('mine') > 0) want = {ty: 'blacksmith', wood: 7, stone: 5, why: '有矿场后 → 铁匠铺'};
  else if (count('gather') < 2 && pop >= 9) want = {ty: 'gather', wood: 3, stone: 0, why: '人口 ≥9，单营地供粮不足 → 第二座采集营地'};

  if (want && wood >= want.wood && res.stone >= want.stone) {
    const sites = api.sites(want.ty, 3);
    if (sites.length) return {actions: [{type: 'build', building: want.ty, x: sites[0][0], z: sites[0][1], rot: sites[0][2] ?? 0}], why: want.why};
    return {wait: `${want.ty} 无合法选址`};
  }
  // 3. 缺木 → 伐木（一次一棵，等清障完成再下一棵）
  if (want && wood < want.wood) {
    if (pendWood <= 0) {
      const c = fellSite(api, o);
      if (c) return {actions: [{type: 'clearCells', tool: 'fell', cells: [{x: c.x, z: c.z}]}], why: `缺木（有 ${r2(wood)}/需 ${want.wood}）→ 伐木`};
      return {wait: '缺木但采集半径外没有可伐树'};
    }
    return {wait: `等待伐木到货（在途 ${pendWood} 木）`};
  }
  // 4. 缺石 → 采石
  if (stoneWant > 0 && res.stone + pendStone < stoneWant) {
    if (pendStone <= 0) {
      const c = quarrySite(api, o);
      if (c) return {actions: [{type: 'clearCells', tool: 'quarry', cells: [{x: c.x, z: c.z}]}], why: `缺石料（有 ${res.stone}${pendStone ? '+' + pendStone : ''}/需 ${stoneWant}）→ 采石`};
      return {wait: '缺石但没有可采岩石'};
    }
    return {wait: `等待采石到货（在途 ${pendStone} 石）`};
  }
  return {wait: '当前没有瓶颈行动'};
}

const POLICIES = {advice: policyAdvice, bottleneck: policyBottleneck};

// ---------- 一次实验 ----------
function runTrial(seed, armName, {until = 360, sampleEvery = 30, challenge = false} = {}) {
  const arm = ARMS[armName];
  assert.ok(arm, `未知臂 ${armName}`);
  const patch = stockPatch(arm.stocks);
  const h = bootGame(seed, {tutorial: false, ...(challenge ? {challenge: true} : {}), ...(patch ? {sourcePatch: patch} : {})});
  const {api, sim} = h;
  const fixtures = {};
  if (arm.presow) fixtures.presowIds = presowFixture(api, sim, arm.presow);

  let obs = api.observe();
  assert.equal(obs.population.count, 5);
  assert.equal(obs.resources.food, arm.stocks.food ?? 0);
  assert.equal(obs.resources.wood, arm.stocks.wood ?? 0);
  assert.equal(obs.resources.firewood, arm.stocks.firewood ?? 0);
  assert.equal(obs.resources.stone, 0);
  assert.equal(obs.resources.tools, 0);
  if (arm.presow) {
    const f = obs.fields || [];
    assert.equal(f.length, arm.presow.count, 'D 臂观察里应有 count 块田');
    assert.ok(f.every(x => (x.cells || []).some(c => c.sown > 0)), 'D 臂耕地应为已播状态');
    assert.equal(f[0].crop, arm.presow.crop);
    assert.equal(obs.resources.food, 0);
  }

  const ctx = {api, o: obs, arm};
  const policy = POLICIES[arm.policy];
  const actions = [], rejects = [], actionCounts = {};
  let nowT = 0;
  const act = a => {
    const res = api.execute(a);
    actions.push({t: r2(nowT), a, ok: !!res.ok, ...(res.ok ? {} : {error: res.error, code: res.code})});
    actionCounts[a.type] = (actionCounts[a.type] || 0) + 1;
    if (!res.ok) rejects.push({t: r2(nowT), a, error: res.error, code: res.code});
    return res;
  };
  const priorityMap = {gather: 3, plot: 3, woodcutter: 2, lumber: 2};
  const dtTick = 0.5;
  const m = {
    first: {}, complete: {}, events: {}, eventLog: [],
    minHealth: 100, minHealthAt: null, maxHealth: 0, minHappiness: 100, minHappinessAt: null, maxHappiness: 0,
    minFood: Infinity, foodZeroSeconds: 0, healthBelow50Seconds: 0, healthBelow25Seconds: 0,
    healthFirstBelow50At: null, healthFirstBelow25At: null,
    happinessBelow30Seconds: 0, popMin: 5, popMax: 5, popLosses: [], popGains: [], firstPopRecoveredAt: null,
    sownBeds: 0, harvestedBeds: 0, frostClearedBeds: 0, sowLog: [], harvestLog: [],
  };
  const seenEvents = new Set();
  const sownState = new Map(); // fieldId:cellId -> bool
  let prevPop = 5;
  const timeline = [];
  let nextSample = 0;

  const markComplete = o => {
    for (const b of o.buildings) {
      if (b.complete && !m.complete[b.type]) m.complete[b.type] = {t: r2(o.time), id: b.id};
    }
  };
  const sample = o => {
    for (const e of o.events || []) {
      const key = `${e.t}|${e.type}|${e.cause ?? ''}|${e.amount ?? ''}`;
      if (seenEvents.has(key)) continue;
      seenEvents.add(key);
      m.events[e.type] = (m.events[e.type] || 0) + 1;
      if (m.eventLog.length < 400) m.eventLog.push({t: e.t, type: e.type, cause: e.cause ?? null, amount: e.amount ?? null, pop: e.pop ?? null, food: e.food ?? null, health: e.health ?? null, happiness: e.happiness ?? null});
    }
    const f = o.resources.food, hh = o.population.health, hp = o.population.happiness;
    if (hh < m.minHealth) { m.minHealth = hh; m.minHealthAt = r2(o.time); }
    if (hh > m.maxHealth) m.maxHealth = hh;
    if (hp < m.minHappiness) { m.minHappiness = hp; m.minHappinessAt = r2(o.time); }
    if (hp > m.maxHappiness) m.maxHappiness = hp;
    if (f < m.minFood) m.minFood = f;
    if (f <= 1e-9) m.foodZeroSeconds += dtTick;
    if (hh < 50) { m.healthBelow50Seconds += dtTick; if (m.healthFirstBelow50At == null) m.healthFirstBelow50At = r2(o.time); }
    if (hh <= 25) { m.healthBelow25Seconds += dtTick; if (m.healthFirstBelow25At == null) m.healthFirstBelow25At = r2(o.time); }
    if (hp < 30) m.happinessBelow30Seconds += dtTick;
    if (m.first.food == null && f > 0) m.first.food = r2(o.time);
    if (m.first.wood == null && o.resources.wood > 0) m.first.wood = r2(o.time);
    if (m.first.stone == null && o.resources.stone > 0) m.first.stone = r2(o.time);
    if (m.first.firewood == null && Math.max(o.resources.firewood || 0, o.firewood?.housingStock || 0) > 0) m.first.firewood = r2(o.time);
    if (m.first.tools == null && (o.tools?.stock ?? 0) > 0) m.first.tools = r2(o.time);
    for (const fld of o.fields || []) for (const c of fld.cells || []) {
      const key = `${fld.id}:${c.id ?? 0}`;
      const now = (c.sown || 0) > 0;
      const prev = sownState.get(key);
      if (now && !prev) { m.sownBeds += 1; m.sowLog.push({t: r2(o.time), fieldId: fld.id, crop: fld.crop}); }
      else if (!now && prev) {
        if (o.seasonIndex <= 2) { m.harvestedBeds += 1; m.harvestLog.push({t: r2(o.time), fieldId: fld.id, crop: fld.crop, season: o.season}); }
        else m.frostClearedBeds += 1;
      }
      sownState.set(key, now);
    }
    const pop = o.population.count;
    if (pop < prevPop) m.popLosses.push({t: r2(o.time), from: prevPop, to: pop});
    if (pop > prevPop) { m.popGains.push({t: r2(o.time), from: prevPop, to: pop}); if (m.firstPopRecoveredAt == null && m.popLosses.length) m.firstPopRecoveredAt = r2(o.time); }
    prevPop = pop;
    m.popMin = Math.min(m.popMin, pop); m.popMax = Math.max(m.popMax, pop);
  };

  sample(obs);
  markComplete(obs);

  let nextDecide = arm.delay ? arm.delay : 0;
  let lastWait = '';
  let guard = 0;
  while (obs.time < until - 1e-9) {
    if (guard++ > 300000) throw new Error('guard');
    nowT = obs.time;
    if (nowT + 1e-9 >= nextDecide) {
      ctx.o = obs;
      let plan;
      try { plan = policy(ctx); } catch (e) { rejects.push({t: r2(nowT), a: {type: 'policy'}, error: String(e && e.message || e)}); plan = {wait: 'policy error'}; }
      lastWait = plan.wait || plan.why || '';
      if (plan.actions) {
        let built = null;
        for (const a of plan.actions) {
          const res = act(a);
          if (a.type === 'build' && res.ok) built = res.result;
        }
        if (built && priorityMap[built.building]) act({type: 'setPriority', buildingId: built.buildingId, priority: priorityMap[built.building]});
        obs = api.observe();
        markComplete(obs); sample(obs);
        nextDecide = obs.time + 0.5;
      } else {
        nextDecide = nowT + (nowT < 100 ? 1 : 2);
      }
    }
    const adv = Math.min(dtTick, until - obs.time);
    const res = api.advance(adv);
    assert.ok(res.ok, 'advance failed: ' + JSON.stringify(res));
    obs = api.observe();
    markComplete(obs);
    sample(obs);
    if (obs.time + 1e-9 >= nextSample || until - obs.time < 1e-6) {
      timeline.push({t: r2(obs.time), pop: obs.population.count, cap: obs.population.cap, food: obs.resources.food, wood: obs.resources.wood, firewood: obs.resources.firewood, firewoodStock: obs.firewood.housingStock, stone: obs.resources.stone, tools: obs.tools?.stock ?? 0, health: obs.population.health, happiness: obs.population.happiness, plots: obs.buildings.filter(b => b.type === 'plot').length, growthBlock: obs.population.growthBlock?.code ?? null, built: obs.buildings.filter(b => b.type !== 'hall' && b.complete).map(b => b.type).join('+')});
      nextSample += sampleEvery;
    }
  }

  const end = obs;
  return {
    seed, arm: armName, label: arm.label, policy: arm.policy, stocks: arm.stocks, presow: arm.presow ?? null, delay: arm.delay ?? 0, until, challenge,
    fixtures,
    first: m.first, complete: m.complete,
    minHealth: r2(m.minHealth), minHealthAt: m.minHealthAt, maxHealth: r2(m.maxHealth),
    minHappiness: r2(m.minHappiness), minHappinessAt: m.minHappinessAt, maxHappiness: r2(m.maxHappiness),
    minFood: r2(m.minFood), foodZeroSeconds: r2(m.foodZeroSeconds),
    healthBelow50Seconds: r2(m.healthBelow50Seconds), healthBelow25Seconds: r2(m.healthBelow25Seconds),
    healthFirstBelow50At: m.healthFirstBelow50At, healthFirstBelow25At: m.healthFirstBelow25At,
    happinessBelow30Seconds: r2(m.happinessBelow30Seconds),
    popMin: m.popMin, popMax: m.popMax, popLosses: m.popLosses, popGains: m.popGains, firstPopRecoveredAt: m.firstPopRecoveredAt,
    sownBeds: m.sownBeds, harvestedBeds: m.harvestedBeds, frostClearedBeds: m.frostClearedBeds, sowLog: m.sowLog, harvestLog: m.harvestLog,
    events: m.events, eventLog: m.eventLog,
    end: {
      time: r2(end.time), year: end.year, season: end.season, pop: end.population.count, cap: end.population.cap,
      health: end.population.health, happiness: end.population.happiness, growthBlock: end.population.growthBlock,
      food: end.resources.food, grain: end.resources.grain, wood: end.resources.wood, woodAvailable: end.wood.available, firewood: end.resources.firewood,
      firewoodStock: end.firewood.housingStock, firewoodTarget: end.firewood.winterTarget, stone: end.resources.stone, tools: end.tools.stock,
      storage: end.storage, needs: {annualFoodDemand: end.needs.annualFoodDemand, outlookSafe: end.needs.foodOutlook.safe},
      buildings: end.buildings.map(b => ({id: b.id, type: b.type, complete: b.complete, progress: r2(b.progress), x: b.x, z: b.z})),
      plots: (end.fields || []).map(f => ({id: f.id, crop: f.crop, sown: (f.cells || []).map(c => c.sown)})),
      challenge: end.challenge ? {startYear: end.challenge.startYear, year: end.challenge.year, years: end.challenge.years, stable: end.challenge.stable, result: end.challenge.result, goals: end.challenge.goals, bonus: end.challenge.bonus, history: (end.challenge.history || []).map(h => ({year: h.year, minPop: h.minPop, dry: h.dry, cold: h.cold, lost: h.lost, tools: h.tools}))} : null,
    },
    actionCount: actions.length, actionCounts, rejects: rejects.slice(0, 30), rejectCount: rejects.length,
    actions: actions.slice(0, 220), lastWait, timeline,
  };
}

// ---------- 预算推导：5 人首年物资与劳动预算（源码常数） ----------
function budget() {
  const {api} = bootGame(11, {tutorial: false});
  const o = api.observe();
  const POP = 5, SEASON = 90, RATE_OTHER = 1.6 / SEASON, RATE_WINTER = 3.2 / SEASON;
  const food = {otherPerPopPerYear: RATE_OTHER * SEASON * 3, winterPerPop: RATE_WINTER * SEASON};
  food.pop5 = {other: POP * RATE_OTHER * SEASON * 3, winter: POP * RATE_WINTER * SEASON, year: POP * 8};
  const heat = {hallWinter: r2(0.06 * 90), houseWinter: r2(0.036 * 90), homelessPerPersonWinter: r2(0.012 * 90), woodPerFirewoodBatch: 1, firewoodPerWood: 8};
  const costs = {plot: {wood: 1}, house: {wood: 7}, gather: {wood: 3, firstFree: true}, woodcutter: {wood: 4}, lumber: {wood: 4}, granary: {wood: 5}, watch: {wood: 9, stone: 5}, mine: {wood: 5, stone: 5}, blacksmith: {wood: 7, stone: 5}};
  const camp = o.buildings.find(b => b.type === 'gather');
  void camp;
  return {
    base: git('rev-parse', 'HEAD'),
    pop: POP, seasonSec: SEASON, yearSec: 360,
    food,
    heat,
    costs,
    campQuota: {seasonCapacityObserved: 16, annualMax: 64, estAnnual: Math.round(CAMP_ANNUAL_EST), note: '单营地季配额 16×4=64，预算按 85% 利用估算 54.4'},
    buildProgressPerSec: {plot: 0.3, frontierCamp: 0.3, source: 'src/45-villager-ai.js:1087', note: '施工 3.33s，真实耗时在步行/运料'},
    crop: {beans: {maturity: 72, yield: 8, sowWindow: '春季 0–90s', firstHarvestEtaFromT0: 90 + 72}, barley: {maturity: 90, yield: 8, sowWindow: '春季 0–90s', firstHarvestEtaFromT0: 90 + 90}},
    raid: {firstTimer: 150, interval: 190, stealPerBreach: 12, approxPerYear: r2(360 / 190 * 12)},
    growth: {familyFoodMin: 20, familyHealthMin: 50, admissionSettleCost: 10, admissionKeepPerPop: r2(90 * RATE_OTHER), admissionHousehold: 2, houseBeds: 3, houseCostWood: 7, declineHealthMax: 25, declineEverySec: 40, healthDriftPerSec: 4, lowHappiness: 30, breachHappinessPenalty: 20, breachWindowSec: 120, noToolsHappinessPenalty: 15, toolsHappinessBonus: 5, coldHappinessPenalty: 25, warmHappinessBonus: 10},
    derive: {
      plotsTargetAtPop5OneCamp: plotsTarget({population: {count: 5}, buildings: [{type: 'gather'}]}),
      woodBaseYear1: `plots(${plotsTarget({population: {count: 5}, buildings: [{type: 'gather'}]})}) + woodcutter(4) + lumber(4) = ${plotsTarget({population: {count: 5}, buildings: [{type: 'gather'}]}) + 8}`,
      yearsOfFoodToHouseholdGate: `安家 2 人：先扣 ${10 * 2} 粮，余粮 ≥ max(12, (7)×2) = 14 且 foodOutlook.safe → 需要 ≥ 34 存粮且预测安全`,
    },
    observedAtT0: {annualFoodDemand: o.needs.annualFoodDemand, firewoodWinterTarget: o.firewood.winterTarget, foodOutlookSafe: o.needs.foodOutlook.safe, growthBlock: o.population.growthBlock},
    diagnosticsAtT0: o.diagnostics,
  };
}

// ---------- CLI ----------
const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([^=]+)=(.*)$/.exec(a); return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true]; }));
const phase = args.phase || 'screen';
const seeds = args.seeds ? String(args.seeds).split(',').map(Number) : DEFAULT_SEEDS;
const base = {kind: 'opening-experience-calibration-not-golden', base: git('rev-parse', 'HEAD'), builtHtmlSha256: createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url))).digest('hex'), generatedAt: new Date().toISOString()};

function line(run) {
  const e = run.end;
  const built = e.buildings.filter(b => b.type !== 'hall' && b.complete).map(b => b.type).join('+') || '-';
  return `${run.arm.padEnd(10)} seed=${String(run.seed).padStart(3)} pop=${e.pop}/${e.cap} minH=${run.minHealth} minF=${run.minFood} f0s=${run.foodZeroSeconds} end food=${e.food} wood=${e.wood} fire=${e.firewood} stone=${e.stone} tools=${e.tools} bld=${built} acts=${run.actionCount} rej=${run.rejectCount}`;
}

if (phase === 'budget') {
  console.log(JSON.stringify({...base, budget: budget()}, null, 2));
} else if (phase === 'screen' || phase === 'full') {
  const isFull = phase === 'full';
  const arms = args.arms ? String(args.arms).split(',') : isFull ? ['B', 'C', 'D_beans', 'E3'] : Object.keys(ARMS);
  const until = Number(args.until || (isFull ? 1800 : 360));
  const runs = [];
  const challenge = args.challenge === '1' || args.challenge === true;
  for (const seed of seeds) for (const armName of arms) {
    const t0 = Date.now();
    const run = runTrial(seed, armName, {until, challenge});
    run.ms = Date.now() - t0;
    runs.push(run);
    console.error(`${line(run)}${challenge ? ' WON=' + JSON.stringify(run.end.challenge?.result?.won ?? null) + ' stable=' + run.end.challenge?.stable : ''} (${run.ms}ms)`);
  }
  const out = {...base, phase, until, challenge, runs};
  if (args.out) fs.writeFileSync(String(args.out), JSON.stringify(out, null, 1));
  else console.log(JSON.stringify(out, null, 1));
} else if (phase === 'arm') {
  const armName = String(args.arm || 'B');
  const seed = Number(args.seed || 11);
  const until = Number(args.until || 360);
  const run = runTrial(seed, armName, {until, sampleEvery: Number(args.sampleEvery || 10)});
  console.log(JSON.stringify({...base, runs: [run]}, null, 1));
} else {
  throw new Error('未知 --phase=' + phase);
}
