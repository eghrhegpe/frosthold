// 狼群袭击独立研究（只研究，不修改正式规则）：
//  - 源码事实：src/50-world-step.js:141-142 spawnRaid/raid 行走；src/10-defs-buildings.js:2 WATCH_RANGE_CELLS=9, WATCH_DAMAGE_PER_SEC=3；
//    src/10-defs-buildings.js:163 raidTimer=150；src/13-p2-food-types.js:125 consume(amt) 只扣 min(amt, 现有食物)；
//    src/35-hud.js:231 raidAlert 显示「狼群自西侧逼近 · 距议事厅 N 格 · 已受创 %」。
//  - 两个阶段都不跑新模拟：model = 源码常数的解析预算；events = 回放上一轮 fixtures 里已记录的 raid_breach 事件，
//    在同一批事件上比较「现行固定 12」「有限人口缩放(示例 6..24)」「纯按人口比例(反例)」三种掠夺规则。
// 用法：node experiments/wolf-raid-study-2027-01-02.mjs [--out=experiments/fixtures/wolf-raid-study-2027-01-02.json]
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const git = (...args) => execFileSync('git', args, {cwd: new URL('../', import.meta.url), encoding: 'utf8'}).trim();
const r2 = x => Math.round(x * 100) / 100;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const SRC = {
  initialRaidTimer: 150, raidInterval: 190, wolfSpeed: 0.35, wolfHp: 16, breachDistance: 1.2,
  watchRange: 9, watchDps: 3, raidStealAsked: 12,
  mapHalfWidth: 11,
};
const RULES = {
  current_fixed12: {label: '现行：每次最多 12（consume 已按库存封顶）', loot: (pop, stock) => Math.min(stock, SRC.raidStealAsked)},
  limited_scaling: {label: '有限人口缩放（设计示例）：clamp(round(1.2×人口), 6, 24)，仍按库存封顶', loot: (pop, stock) => Math.min(stock, clamp(Math.round(1.2 * pop), 6, 24))},
  proportional_2_4: {label: '反例：每次 2.4×人口（与现行在 5 人时相同，但负担占比恒定）', loot: (pop, stock) => Math.min(stock, Math.round(2.4 * pop))},
};

function model() {
  const spawnX = SRC.mapHalfWidth - 1;
  const walkDist = spawnX - SRC.breachDistance;
  const approachSec = walkDist / SRC.wolfSpeed;
  const enterRangeAt = Math.max(0, (spawnX - SRC.watchRange) / SRC.wolfSpeed);
  const killSec = SRC.wolfHp / SRC.watchDps;
  const raidsPerYear = 360 / SRC.raidInterval;
  const perYear = {};
  for (const pop of [5, 8, 14, 20, 32, 50]) {
    const demand = pop * 8;
    const row = {pop, annualFoodDemand: demand};
    for (const [k, rule] of Object.entries(RULES)) {
      const per = rule.loot(pop, 1e9);
      const annual = per * raidsPerYear;
      row[k] = {perBreach: per, annualLoss: r2(annual), shareOfDemandPct: r2(annual / demand * 100)};
    }
    perYear[pop] = row;
  }
  return {
    source: SRC,
    timeline: {
      spawnAt: `t=${SRC.initialRaidTimer}s 首次生成，之后每 ${SRC.raidInterval}s 一次（spawn 重置计时）`,
      approachSeconds: r2(approachSec),
      breachAtFirst: r2(SRC.initialRaidTimer + approachSec),
      breachTimes: [0, 1, 2].map(k => r2(SRC.initialRaidTimer + k * SRC.raidInterval + approachSec)),
      watchEnterRangeAfterSpawn: r2(enterRangeAt),
      watchKillSeconds: r2(killSec),
      watchKillAtAfterSpawn: r2(enterRangeAt + killSec),
      note: `哨塔在狼行走路线的 9 格内：生成后约 ${r2(enterRangeAt)}s 进入射程、再 ${r2(killSec)}s 击杀（首杀 t≈${r2(SRC.initialRaidTimer + enterRangeAt + killSec)}s，早于 t≈${r2(SRC.initialRaidTimer + approachSec)}s 破门）；无哨塔则每 ${SRC.raidInterval}s 破门一次`,
      firstYearBreaches: 1, steadyBreachesPerYear: r2(raidsPerYear),
    },
    perYear,
  };
}

function events() {
  const base = new URL('./fixtures/opening-calibration-2027-01-02/', import.meta.url);
  const full = JSON.parse(fs.readFileSync(new URL('full-1800s.json', base), 'utf8'));
  const screen = JSON.parse(fs.readFileSync(new URL('screen-360s.json', base), 'utf8'));
  const summarize = (file, runs) => {
    const byArm = {};
    for (const r of runs) {
      const raids = (r.eventLog || []).filter(e => e.type === 'raid_breach').map(e => ({
        t: e.t, pop: e.pop, amount: e.amount, foodAfter: e.food, foodBefore: r2((e.food ?? 0) + (e.amount ?? 0)),
      }));
      const arm = byArm[r.arm] ??= {runs: 0, raids: [], perRule: {}, drainedToZero: 0, breaches: 0};
      arm.runs++;
      for (const ev of raids) {
        arm.raids.push({seed: r.seed, ...ev});
        arm.breaches++;
        if ((ev.foodAfter ?? 1) <= 0.05) arm.drainedToZero++;
      }
      for (const [k, rule] of Object.entries(RULES)) {
        const p = arm.perRule[k] ??= {totalLost: 0, drainedToZero: 0, eventsLosingLessThan12: 0, shareSum: 0};
        for (const ev of raids) {
          const lost = rule.loot(ev.pop, ev.foodBefore);
          p.totalLost += lost;
          if (ev.foodBefore - lost <= 0.05) p.drainedToZero++;
          if (lost < 11.99) p.eventsLosingLessThan12++;
          p.shareSum += lost / Math.max(1, ev.pop * 8);
        }
      }
    }
    for (const arm of Object.values(byArm)) {
      for (const p of Object.values(arm.perRule)) { p.totalLost = r2(p.totalLost); p.avgSharePerRaidPct = arm.breaches ? r2(p.shareSum / arm.breaches * 100) : 0; delete p.shareSum; }
    }
    return {file, arms: Object.fromEntries(Object.entries(byArm).map(([k, v]) => [k, {...v, raids: v.raids.slice(0, 40)}]))};
  };
  return {
    note: 'eventLog.food 是破门扣粮后的剩余口粮；foodBefore = foodAfter + amount（四舍五入到 0.1 的重建值）。回放不重跑模拟，只比较同一批事件在三种掠夺规则下的扣粮量。',
    full: summarize('full-1800s.json', full.runs),
    screen: summarize('screen-360s.json', screen.runs),
  };
}

const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([^=]+)=(.*)$/.exec(a); return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true]; }));
const out = {
  kind: 'wolf-raid-study-not-golden', base: git('rev-parse', 'HEAD'),
  builtHtmlSha256: createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html', import.meta.url))).digest('hex'),
  generatedAt: new Date().toISOString(),
  model: model(), events: events(),
};
if (args.out) fs.writeFileSync(String(args.out), JSON.stringify(out, null, 1));
console.log(JSON.stringify({timeline: out.model.timeline, perYear: out.model.perYear}, null, 1));
for (const [g, grp] of Object.entries(out.events).filter(([k]) => k !== 'note')) {
  console.log('\n==', g);
  for (const [arm, a] of Object.entries(grp.arms)) if (a.breaches) console.log(arm.padEnd(12), `runs=${a.runs} breaches=${a.breaches} drained=${a.drainedToZero}`, Object.entries(a.perRule).map(([k, p]) => `${k}: lost=${p.totalLost} drained=${p.drainedToZero} <12=${p.eventsLosingLessThan12} share/raid=${p.avgSharePerRaidPct}%`).join(' | '));
}
