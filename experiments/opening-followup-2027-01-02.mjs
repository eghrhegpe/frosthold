// 前 30 分钟校准 · 第二阶段（研究脚本，不改正式规则）：
//  1) audit   : 从上一轮 fixtures 复核报告中的口径（首座民居跨年、人口均值、断粮口径、正式初始资源）。
//  2) stalls  : 统计 E4/B/C 在 1800s 末段"为什么停在 8 人"——P1 策略条件 vs 游戏限制。
//  3) sim     : 用「按 growthBlock 行动」的跟进策略（P1-follow）检验：放宽 P1 自设的
//               住房口粮门槛 / 耕地上限 / 第二营地人口门槛 后，同一份生产代码能否自然超过 8 人。
//               只调用公开 GameAPI（observe/sites/clearingSites/explain/execute/advance）。
// 用法：
//   node experiments/opening-followup-2027-01-02.mjs --phase=audit
//   node experiments/opening-followup-2027-01-02.mjs --phase=stalls
//   node experiments/opening-followup-2027-01-02.mjs --phase=sim --arms=E4_follow,B_follow,H7_p1 --until=1800 --out=experiments/fixtures/opening-followup-2027-01-02/sim.json
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';

const git = (...args) => execFileSync('git', args, {cwd: new URL('../', import.meta.url), encoding: 'utf8'}).trim();
const r2 = x => Math.round(x * 100) / 100;
const dir = new URL('./fixtures/opening-calibration-2027-01-02/', import.meta.url);
const load = name => JSON.parse(fs.readFileSync(new URL(name, dir), 'utf8'));
const DEFAULT_SEEDS = [11, 23, 37, 88, 5];
const BASE = {kind: 'opening-followup-not-golden', base: git('rev-parse', 'HEAD'), builtHtmlSha256: createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url))).digest('hex'), generatedAt: new Date().toISOString()};

// ---------- 1) audit：复核上一轮报告数字 ----------
function audit() {
  const full = load('full-1800s.json'), screen = load('screen-360s.json'), challenge = load('challenge-5y.json');
  const byArm = (f, arm) => f.runs.filter(r => r.arm === arm).sort((a, b) => a.seed - b.seed);
  const range = xs => [Math.min(...xs), Math.max(...xs)];
  const arms = {};
  for (const arm of [...new Set(full.runs.map(r => r.arm))]) {
    const rs = byArm(full, arm);
    const house = rs.map(r => r.complete.house?.t ?? null);
    const tools = rs.map(r => r.end.tools);
    arms[arm] = {
      seeds: rs.map(r => r.seed),
      firstHouseT: house,
      firstHouseRange: range(house.filter(x => x != null)),
      firstHouseAfterY1: house.filter(t => t != null && t > 360),
      endPop: rs.map(r => r.end.pop), meanEndPop: r2(rs.reduce((s, r) => s + r.end.pop, 0) / rs.length),
      popGe8: rs.filter(r => r.end.pop >= 8).length,
      endCap: rs.map(r => r.end.cap),
      tools, toolsGe6: tools.filter(t => t >= 6).length,
      foodZeroSeconds: rs.map(r => r.foodZeroSeconds), maxFoodZeroSeconds: Math.max(...rs.map(r => r.foodZeroSeconds)),
      lastWait: [...new Set(rs.map(r => r.lastWait))],
      endOutlookSafe: rs.map(r => r.end.needs.outlookSafe),
      endGrowthBlock: rs.map(r => r.end.growthBlock?.code ?? null),
    };
  }
  const ch = {};
  for (const arm of [...new Set(challenge.runs.map(r => r.arm))]) {
    const rs = byArm(challenge, arm);
    ch[arm] = {
      wins: rs.filter(r => r.end.challenge?.result?.won).length,
      settle: rs.filter(r => r.end.challenge?.goals?.find(g => g.id === 'settle')?.met).length,
      stable: rs.filter(r => r.end.challenge?.goals?.find(g => g.id === 'stable')?.met).length,
      tools6: rs.filter(r => r.end.challenge?.bonus?.tools6?.met).length,
      pop20: rs.filter(r => r.end.challenge?.bonus?.pop20?.met).length,
      water16: rs.filter(r => r.end.challenge?.bonus?.water16?.met).length,
      endPop: rs.map(r => r.end.pop),
      history: rs.map(r => ({seed: r.seed, history: r.end.challenge?.history || []})),
    };
  }
  const e4 = byArm(challenge, 'E4');
  // 断粮口径：full 的 foodZeroSeconds 是整局逐 0.5s 累计；challenge history.dry 是年结时的该年 dry 累计（只对 seed11 等在 history 里）
  const dryHistory = e4.map(r => ({seed: r.seed, dryByYear: (r.end.challenge?.history || []).map(h => ({year: h.year, dry: h.dry}))}));
  return {base: BASE.base, arms, challenge: ch, challengeDry: dryHistory,
    corrections: {
      firstHouseE4_y2: `E4 首座民居 ${arms.E4.firstHouseRange.join('–')}s，其中 ${arms.E4.firstHouseAfterY1.length}/5 个种子 >360s（第 2 年）`,
      popGe8: `E4 期末人口 ${arms.E4.endPop.join(',')}（均值 ${arms.E4.meanEndPop}），≥8 仅 ${arms.E4.popGe8}/5，不是 5/5`,
      toolsGe6: `E4 tools≥6 为 ${arms.E4.toolsGe6}/5（这是 5/5 的那一项）`,
      cHouseRange: `C 首座民居 ${arms.C.firstHouseRange.join('–')}s`,
      foodZero_full_max: `E4 full 1800s 断粮累计（foodZeroSeconds）最长 ${arms.E4.maxFoodZeroSeconds}s`,
      foodZero_challenge: `挑战 5 年 history.dry 是年结分年统计（seed11 等），与 full 的整局累计不是同一口径：${dryHistory.map(x => `seed${x.seed}:[${x.dryByYear.map(y => 'y' + y.year + '=' + y.dry).join(',')}]`).join(' ')}`,
      initialResources: '正式入口（自由经营 ?new=1、挑战 first30=1）均为 strict 零库存；CHALLENGE_SPEC.initial 的 28 木/86 粮/12 柴无引用；7 木/86 粮/12 柴 + 11 栋建筑只出现在 tests 专用的 historicalFrontierFixture',
    }};
}

// ---------- 2) stalls：从时间线读 P1 在 8 人处的卡点 ----------
function stalls() {
  const full = load('full-1800s.json'), out = {};
  for (const arm of ['B', 'C', 'E3', 'E4']) {
    out[arm] = [];
    for (const r of full.runs.filter(x => x.arm === arm).sort((a, b) => a.seed - b.seed)) {
      const tl = r.timeline;
      const step = tl.length > 1 ? tl[1].t - tl[0].t : 30;
      let emptyBeds = 0, blockFood = 0, blockHousing = 0, blockOther = 0, outlookUnsafe = 0, popMaxAt = null, lastGrowth = r.popGains.at(-1)?.t ?? 0;
      for (const p of tl) {
        if (p.cap > p.pop) emptyBeds += step;
        if (p.growthBlock === 'food') blockFood += step;
        else if (p.growthBlock === 'housing') blockHousing += step;
        else if (p.growthBlock) blockOther += step;
        if (p.needs && p.needs.outlookSafe === false) outlookUnsafe += step;
        if (p.pop === r.popMax && popMaxAt == null) popMaxAt = p.t;
      }
      out[arm].push({
        seed: r.seed, endPop: r.end.pop, endCap: r.end.cap, popMax: r.popMax,
        growthBlockAtEnd: r.end.growthBlock?.code ?? null,
        growthBlockTextAtEnd: r.end.growthBlock?.text ?? null,
        seconds: {emptyBeds: r2(emptyBeds), blockFood: r2(blockFood), blockHousing: r2(blockHousing), blockOther: r2(blockOther), outlookUnsafe: r2(outlookUnsafe)},
        lastGrowthT: lastGrowth, secondsSinceLastGrowth: r2(r.end.time - lastGrowth),
        plotsAtEnd: r.end.buildings.filter(b => b.type === 'plot').length,
        completeHouseCount: r.end.buildings.filter(b => b.type === 'house' && b.complete).length,
        lastWait: r.lastWait,
        endFood: r.end.food, endNeeds: r.end.needs,
        growthBlockAdvances: (r.eventLog || []).filter(e => e.type === 'villager_grew').length,
      });
    }
  }
  return {base: BASE.base, stalls: out, note: 'timeline 采样间隔 30s；outlookUnsafe 仅在 timeline 有 needs 字段时统计（旧夹具 timeline 无 needs → 0）'};
}

// ---------- 3) sim：P1-follow 对照（按 growthBlock 行动，不设额外门槛） ----------
const STOCK_PATCH = {
  zero: {},
  E4: {wood: 10, food: 20, firewood: 6},
};
function stockPatch(stocks) {
  const food = stocks.food ?? 0, wood = stocks.wood ?? 0, firewood = stocks.firewood ?? 0;
  if (!food && !wood && !firewood) return undefined;
  return source => {
    const pairs = [
      ['const FOOD_TYPES_INITIAL=strictFrontierEnabled()?{grain:0,vegetable:0,protein:0,fruit:0,bread:0}:', `const FOOD_TYPES_INITIAL=strictFrontierEnabled()?{grain:${food},vegetable:0,protein:0,fruit:0,bread:0}:`],
      ['wood:strictFrontierEnabled()?0:7,', `wood:${wood},`],
      ['firewood:strictFrontierEnabled()?0:12,', `firewood:${firewood},`],
    ];
    for (const [a, b] of pairs) { assert.equal(source.split(a).length - 1, 1, '锚点必须唯一：' + a); source = source.replace(a, b); }
    return source;
  };
}
const CAMP_ANNUAL_EST = 64 * 0.85;
function fellSite(api, o) {
  const camp = o.buildings.find(b => b.type === 'gather'); if (!camp) return null;
  const lumber = o.buildings.find(b => b.type === 'lumber');
  const cx = camp.x + 0.5, cz = camp.z + 0.5;
  const sites = api.clearingSites('fell', 64).filter(s => s.wood > 0).filter(s => Math.hypot(s.x + 0.5 - cx, s.z + 0.5 - cz) > 5.0);
  if (!sites.length) return null;
  const score = s => Math.hypot(s.x + 0.5 - cx, s.z + 0.5 - cz) / s.wood + (lumber && Math.hypot(s.x + 0.5 - (lumber.x + 0.5), s.z + 0.5 - (lumber.z + 0.5)) < 5.5 ? 30 : 0);
  sites.sort((a, b) => score(a) - score(b)); return sites[0];
}
function quarrySite(api, o) {
  const hall = o.buildings.find(b => b.type === 'hall');
  const rocks = api.clearingSites('quarry', 64).filter(s => s.stone > 0);
  if (!rocks.length) return null;
  const hx = (hall?.x ?? 0) + 1.5, hz = (hall?.z ?? 0) + 1.5;
  rocks.sort((a, b) => Math.hypot(a.x + 0.5 - hx, a.z + 0.5 - hz) / a.stone - Math.hypot(b.x + 0.5 - hx, b.z + 0.5 - hz) / b.stone);
  return rocks[0];
}
function plotsTargetOf(o, plotsCap = 10) {
  const pop = o.population.count;
  const camps = o.buildings.filter(b => b.type === 'gather').length;
  const watch = o.buildings.some(b => b.type === 'watch' && b.complete);
  const demand = pop * 8 + (watch ? 0 : 24);
  const supply = camps * CAMP_ANNUAL_EST;
  return Math.max(0, Math.min(plotsCap, Math.ceil((demand - supply) / 8 - 1e-9)));
}
// P1-follow = experiments/opening-calibration.mjs 的 policyBottleneck 逐行复制，只改三处被怀疑自设上限：
//   (a) 耕地目标上限 6 → plotsCap(默认 10)（原策略把「缺粮→加田」限制在 6 块）
//   (b) 民居：原本要求 food≥36 && outlook safe；改为只要游戏 growthBlock=housing（床位已满）且健康≥50 就建
//   (c) 第二座采集营地：原本人口≥9 才建；改为人口≥9 或（growthBlock=food 且耕地已到上限）
// 早期开局规则（免费营地→春播→劈柴→护林→补田→攒石→看门狗→矿→铁匠）不变。
function makePolicy({plotsCap = 10, gather2Pop = 9, buildMill = false} = {}) {
  return ctx => {
    const {api, o} = ctx;
    const res = o.resources, pop = o.population.count, cap = o.population.cap, bs = o.buildings;
    const count = ty => bs.filter(b => b.type === ty).length;
    const pending = bs.filter(b => !b.complete && b.type !== 'hall');
    const clearing = o.clearing || [];
    const pendWood = clearing.filter(j => j.kind === 'fell').reduce((n, j) => n + j.wood, 0);
    const pendStone = clearing.filter(j => j.kind === 'quarry').reduce((n, j) => n + j.stone, 0);
    const wood = o.wood.available, spring = o.seasonIndex === 0, springT = o.seasonTime;
    const gb = o.population?.growthBlock?.code ?? null;
    if (count('gather') === 0) {
      const sites = api.sites('gather', 3);
      if (sites.length) return {actions: [{type: 'build', building: 'gather', x: sites[0][0], z: sites[0][1], rot: sites[0][2] ?? 0}], why: '没有食物生产 → 首座免费采集营地'};
      return {wait: '没有采集营地合法选址'};
    }
    if (spring) {
      const doneIds = new Set(bs.filter(b => b.complete).map(b => b.id));
      for (const f of o.fields || []) {
        if (!doneIds.has(f.id)) continue;
        for (const c of f.cells || []) if (!(c.sown > 0) && f.crop !== 'beans') return {actions: [{type: 'setFieldCrop', buildingId: f.id, crop: 'beans'}], why: '春播窗口：耕地改种早熟豆类'};
      }
    }
    if (pending.length) return {wait: `等待在建 ${pending.map(b => b.type).join(',')}`};
    const plots = bs.filter(b => b.type === 'plot');
    if (spring) {
      const target = Math.max(plotsTargetOf(o, plotsCap), !o.needs.foodOutlook.safe ? Math.min(plotsCap, plots.length + 1) : 0);
      const sown = plots.filter(p => (p.sown || 0) > 0).length;
      const windowOk = plots.length === 0 ? springT <= 66 : (sown >= plots.length && springT <= 60);
      if (plots.length < target && windowOk && wood >= 1) {
        const sites = api.sites('plot', 3);
        if (sites.length) return {actions: [{type: 'build', building: 'plot', x: sites[0][0], z: sites[0][1], rot: sites[0][2] ?? 0}], why: `春播窗内补耕地（已有 ${plots.length}/目标 ${target}）`};
      }
    }
    const hasLumber = count('lumber') > 0, hasWoodcutter = count('woodcutter') > 0;
    const stoneWant = (count('watch') === 0 && hasLumber ? 5 : 0) + (count('mine') === 0 && pop >= 6 ? 5 : 0) + (count('blacksmith') === 0 && count('mine') > 0 ? 5 : 0);
    let want = null;
    if (!hasWoodcutter) want = {ty: 'woodcutter', wood: 4, stone: 0, why: '没有木柴来源 → 劈柴场'};
    else if (!hasLumber) want = {ty: 'lumber', wood: 4, stone: 0, why: '没有可持续木材 → 护林小屋'};
    else if (pop >= cap && o.population.health >= 50 && (gb === 'housing' || (res.food >= 36 && o.needs.foodOutlook.safe)))
      want = {ty: 'house', wood: 7, stone: 0, why: gb === 'housing' ? 'growthBlock=housing（床位已满）→ 民居' : '顶到住房上限且口粮/健康够安家 → 民居'};
    else if (count('granary') === 0 && (o.storage?.utilization ?? 0) >= 0.75) want = {ty: 'granary', wood: 5, stone: 0, why: '食物仓容利用率高 → 粮仓'};
    else if (count('watch') === 0) want = {ty: 'watch', wood: 9, stone: 5, why: '狼群每 190s 最多抢 12 粮 → 哨塔'};
    else if (count('mine') === 0 && pop >= 6) want = {ty: 'mine', wood: 5, stone: 5, why: '准备铁器产业 → 矿场'};
    else if (count('blacksmith') === 0 && count('mine') > 0) want = {ty: 'blacksmith', wood: 7, stone: 5, why: '有矿场后 → 铁匠铺'};
    else if (buildMill && count('mill') === 0 && pop >= 8) want = {ty: 'mill', wood: 5, stone: 4, why: '人口≥8 → 水磨（试验粮食加工链）'};
    else if (buildMill && count('mill') > 0 && count('bakery') === 0 && pop >= 8) want = {ty: 'bakery', wood: 0, stone: 0, why: '有水磨 → 面包房'};
    else if (count('gather') < 2 && (pop >= gather2Pop || (gb === 'food' && plots.length >= plotsCap))) want = {ty: 'gather', wood: 3, stone: 0, why: `人口≥${gather2Pop} 或（仍缺粮且耕地达上限 ${plotsCap}）→ 第二座采集营地`};
    if (want && wood >= want.wood && res.stone >= want.stone) {
      const sites = api.sites(want.ty, 3);
      if (sites.length) return {actions: [{type: 'build', building: want.ty, x: sites[0][0], z: sites[0][1], rot: sites[0][2] ?? 0}], why: want.why};
      return {wait: `${want.ty} 无合法选址`};
    }
    if (want && wood < want.wood) {
      if (pendWood <= 0) {
        const c = fellSite(api, o);
        if (c) return {actions: [{type: 'clearCells', tool: 'fell', cells: [{x: c.x, z: c.z}]}], why: `缺木（有 ${r2(wood)}/需 ${want.wood}）→ 伐木`};
        return {wait: '缺木但采集半径外没有可伐树'};
      }
      return {wait: `等待伐木到货（在途 ${pendWood} 木）`};
    }
    if (stoneWant > 0 && res.stone + pendStone < stoneWant) {
      if (pendStone <= 0) {
        const c = quarrySite(api, o);
        if (c) return {actions: [{type: 'clearCells', tool: 'quarry', cells: [{x: c.x, z: c.z}]}], why: `缺石料（有 ${res.stone}${pendStone ? '+' + pendStone : ''}/需 ${stoneWant}）→ 采石`};
        return {wait: '缺石但没有可采岩石'};
      }
      return {wait: `等待采石到货（在途 ${pendStone} 石）`};
    }
    return {wait: `当前没有瓶颈行动（gb=${gb} pop=${pop}/${cap} plots=${plots.length} camps=${count('gather')}）`};
  };
}

function runSim(seed, armName, {until = 1800, sampleEvery = 30} = {}) {
  const arm = SIM_ARMS[armName]; assert.ok(arm, '未知臂 ' + armName);
  const patch = arm.fixture === 'historical' ? null : stockPatch(STOCK_PATCH[arm.stocks]);
  const h = arm.fixture === 'historical'
    ? bootGame(seed, {tutorial: false, historicalFrontierFixture: true})
    : bootGame(seed, {tutorial: false, ...(patch ? {sourcePatch: patch} : {})});
  const {api, sim} = h;
  let obs = api.observe();
  const policy = makePolicy(arm.policy || {});
  const actions = [], rejects = [], actionCounts = {}, timeline = [], waits = {};
  let nextDecide = 0, nextSample = 30, nowT = 0, lastWait = '';
  const act = a => { const res = api.execute(a); actions.push({t: r2(nowT), type: a.type, building: a.building || null, ok: !!res.ok, ...(res.ok ? {} : {code: res.code})}); actionCounts[a.type] = (actionCounts[a.type] || 0) + 1; if (!res.ok) rejects.push({t: r2(nowT), a, code: res.code}); return res; };
  const first = {}, complete = {}, popGains = [], popLosses = [];
  let prevPop = obs.population.count, foodZeroSeconds = 0, minHealth = 100, minHealthAt = null, emptyBedsSeconds = 0, blockSeconds = {};
  const sample = o => {
    for (const b of o.buildings) if (b.complete && !complete[b.type]) complete[b.type] = {t: r2(o.time), id: b.id};
    if (first.food == null && o.resources.food > 0) first.food = r2(o.time);
    if (first.tools == null && (o.tools?.stock ?? 0) > 0) first.tools = r2(o.time);
    if (o.population.health < minHealth) { minHealth = o.population.health; minHealthAt = r2(o.time); }
  };
  sample(obs);
  let guard = 0;
  while (obs.time < until - 1e-9) {
    if (guard++ > 300000) throw new Error('guard');
    nowT = obs.time;
    if (nowT + 1e-9 >= nextDecide) {
      let plan; try { plan = policy({api, o: obs}); } catch (e) { rejects.push({t: r2(nowT), a: {type: 'policy'}, error: String(e && e.stack || e)}); plan = {wait: 'policy error'}; }
      lastWait = plan.wait || plan.why || ''; waits[lastWait.replace(/（.*/, '').replace(/\(.*/, '')] = (waits[lastWait.replace(/（.*/, '').replace(/\(.*/, '')] || 0) + 1;
      if (plan.actions) { let built = null; for (const a of plan.actions) { const res = act(a); if (a.type === 'build' && res.ok) built = res.result; } obs = api.observe(); sample(obs); nextDecide = obs.time + 0.5; }
      else nextDecide = nowT + (nowT < 100 ? 1 : 2);
    }
    const dt = Math.min(0.5, until - obs.time);
    const res = api.advance(dt); assert.ok(res.ok, 'advance failed');
    obs = api.observe(); sample(obs);
    if (obs.resources.food <= 1e-9) foodZeroSeconds += dt;
    if (obs.population.cap > obs.population.count) emptyBedsSeconds += dt;
    const gb = obs.population.growthBlock?.code; if (gb) blockSeconds[gb] = (blockSeconds[gb] || 0) + dt;
    const pop = obs.population.count;
    if (pop > prevPop) popGains.push({t: r2(obs.time), from: prevPop, to: pop, gbBefore: gb});
    if (pop < prevPop) popLosses.push({t: r2(obs.time), from: prevPop, to: pop});
    prevPop = pop;
    if (obs.time + 1e-9 >= nextSample || until - obs.time < 1e-6) {
      timeline.push({t: r2(obs.time), pop, cap: obs.population.cap, food: r2(obs.resources.food), wood: r2(obs.resources.wood), tools: obs.tools?.stock ?? 0, health: r2(obs.population.health), plots: obs.buildings.filter(b => b.type === 'plot').length, camps: obs.buildings.filter(b => b.type === 'gather').length, gb: gb ?? null, gbText: obs.population.growthBlock?.text || '', built: obs.buildings.filter(b => b.type !== 'hall' && b.complete).map(b => b.type).join('+'), foodOutlookSafe: obs.needs?.foodOutlook?.safe ?? null});
      nextSample += sampleEvery;
    }
  }
  const e = obs;
  return {
    seed, arm: armName, label: arm.label, until,
    complete, first, popGains, popLosses,
    foodZeroSeconds: r2(foodZeroSeconds), minHealth: r2(minHealth), minHealthAt,
    emptyBedsSeconds: r2(emptyBedsSeconds), blockSeconds: Object.fromEntries(Object.entries(blockSeconds).map(([k, v]) => [k, r2(v)])),
    lastWait, waits, actionCount: actions.length, actions, rejects: rejects.slice(0, 15), rejectCount: rejects.length,
    end: {
      time: r2(e.time), pop: e.population.count, cap: e.population.cap, health: e.population.health, happiness: e.population.happiness,
      growthBlock: e.population.growthBlock, food: r2(e.resources.food), wood: r2(e.resources.wood), stone: r2(e.resources.stone), tools: e.tools?.stock ?? 0,
      storage: e.storage, needs: {annualFoodDemand: e.needs.annualFoodDemand, outlookSafe: e.needs.foodOutlook.safe},
      buildings: e.buildings.map(b => ({type: b.type, complete: b.complete, variant: b.variant || null})),
      plots: (e.fields || []).map(f => ({id: f.id, crop: f.crop, sown: (f.cells || []).map(c => c.sown)})),
    },
    timeline,
  };
}

const SIM_ARMS = {
  E4_follow: {stocks: 'E4', label: 'E4(10木20粮6柴) + P1-follow（按 growthBlock 行动：缺粮每春 +1 田直到上限 10；第二营地人口≥9 或田地见顶）', policy: {plotsCap: 10, gather2Pop: 9}},
  B_follow: {stocks: 'zero', label: '零库存 + P1-follow（同上）', policy: {plotsCap: 10, gather2Pop: 9}},
  E4_follow_g2: {stocks: 'E4', label: 'E4 + P1-follow 且人口≥6 就允许第二座采集营地（解开「8 人才能建二营地」鸡生蛋）', policy: {plotsCap: 10, gather2Pop: 6}},
  E4_follow_mill: {stocks: 'E4', label: 'E4 + P1-follow + 水磨/面包房', policy: {plotsCap: 10, gather2Pop: 6, buildMill: true}},
  H7_p1: {fixture: 'historical', label: '历史夹具开局（7木/86粮/12柴 + 9 农田 + 护林小屋） + P1-follow', policy: {plotsCap: 10, gather2Pop: 9}},
};

const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([^=]+)=(.*)$/.exec(a); return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true]; }));
const phase = args.phase || 'audit';
const seeds = args.seeds ? String(args.seeds).split(',').map(Number) : DEFAULT_SEEDS;
if (phase === 'audit') {
  const out = audit(); if (args.out) fs.writeFileSync(String(args.out), JSON.stringify(out, null, 1)); console.log(JSON.stringify(out.corrections, null, 1)); console.log(JSON.stringify({E4: out.arms.E4, C: out.arms.C, challenge: out.challenge}, null, 1));
} else if (phase === 'stalls') {
  const out = stalls(); if (args.out) fs.writeFileSync(String(args.out), JSON.stringify(out, null, 1));
  for (const [arm, rows] of Object.entries(out.stalls)) { console.log('==', arm); for (const r of rows) console.log(` seed=${r.seed} pop=${r.endPop}/${r.endCap} gb=${r.growthBlockAtEnd} emptyBeds=${r.seconds.emptyBeds}s blockFood=${r.seconds.blockFood}s blockHousing=${r.seconds.blockHousing}s plots=${r.plotsAtEnd} houses=${r.completeHouseCount} sinceLastGrowth=${r.secondsSinceLastGrowth}s lastWait=${r.lastWait}`); }
} else if (phase === 'sim') {
  const arms = args.arms ? String(args.arms).split(',') : Object.keys(SIM_ARMS);
  const until = Number(args.until || 1800);
  const runs = [];
  for (const seed of seeds) for (const armName of arms) {
    const t0 = Date.now(); const run = runSim(seed, armName, {until}); run.ms = Date.now() - t0; runs.push(run); const e = run.end;
    console.error(`${armName.padEnd(15)} seed=${String(seed).padStart(3)} pop=${e.pop}/${e.cap} gb=${e.growthBlock?.code ?? '-'} tools=${e.tools} plots=${run.timeline.at(-1).plots} camps=${run.timeline.at(-1).camps} bld=${e.buildings.filter(b => b.type !== 'hall' && b.complete).map(b => b.type).join('+')} f0=${run.foodZeroSeconds}s minH=${run.minHealth} acts=${run.actionCount} lastWait=${run.lastWait} (${run.ms}ms)`);
  }
  const out = {...BASE, phase, until, runs};
  if (args.out) { fs.mkdirSync(new URL('./fixtures/opening-followup-2027-01-02/', import.meta.url), {recursive: true}); fs.writeFileSync(String(args.out), JSON.stringify(out, null, 1)); }
  else console.log(JSON.stringify(out, null, 1));
} else throw new Error('未知 --phase=' + phase);
