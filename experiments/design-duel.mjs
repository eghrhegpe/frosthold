// 设计对拍实验（独立实验，不改 GameAPI 契约与生产规则）。
// 问题：一个设计杠杆（狼群/鹿群/家庭等 SCENARIO 开关）到底有没有改变五年挑战的结果？
// 做法：同一套公开 GameAPI 试玩策略（experiments/ai-play-review.mjs）+ 同一批种子，
// 对每个变体只改 SCENARIO 已有开关，比较结果差异是否大于种子间波动。
// 用法：
//   node build.mjs
//   node experiments/design-duel.mjs --seeds=11,23,37 --variants=baseline,no-raids,no-wildlife,no-family
//   node experiments/design-duel.mjs --variant=no-raids --seed=11     # 单个 worker（供驱动脚本调用）
//   node experiments/design-duel.mjs --list                           # 列出变体
// 输出：各变体逐种子结果、均值表与（可选）--out=result.json。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 变体只允许改 SCENARIO 已有配置项；patch 在 vm 上下文里、世界初始化之前对 SCENARIO 生效。
export const VARIANTS = {
  baseline: { label: '统一世界基线', patch: null },
  'no-raids': { label: '关闭狼群突袭', patch: (S) => { S.environment.events.raids = false; } },
  'no-wildlife': { label: '关闭鹿群/野生动物', patch: (S) => { S.features.wildlife = false; } },
  'no-family': { label: '关闭家庭生育', patch: (S) => { S.features.family = false; } },
};

export function applyVariant(name, scenario) {
  const v = VARIANTS[name];
  if (!v) throw new Error(`未知变体: ${name}（可用: ${Object.keys(VARIANTS).join(', ')}）`);
  if (typeof v.patch === 'function') v.patch(scenario);
  return scenario;
}

const args = process.argv.slice(2);
const arg = (name, def) => {
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);
export const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

const round = (v, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)) : v);

export function summarize(rows) {
  const byVariant = {};
  for (const r of rows) {
    const c = byVariant[r.variant] || (byVariant[r.variant] = { variant: r.variant, label: VARIANTS[r.variant]?.label || r.variant, n: 0,
      wins: 0, challengeWins: 0, stable: 0, water16: 0, tools6: 0,
      pop: 0, food: 0, wood: 0, firewood: 0, tools: 0, bestWater: 0, raw: 0, actions: 0, ticks: 0, rejects: 0 });
    const cr = r.challenge?.result || r.challenge || {};
    const bonus = r.challenge?.bonus || {};
    const sm = r.challenge?.summary || {};
    c.n++;
    if (cr.won) c.wins++;
    if (cr.challenge) c.challengeWins++;
    if (r.challenge?.stable) c.stable++;
    if (bonus.water16?.met) c.water16++;
    if (bonus.tools6?.met) c.tools6++;
    c.pop += r.final.pop; c.food += r.final.food; c.wood += r.final.wood; c.firewood += r.final.firewood; c.tools += r.final.tools;
    c.bestWater += Number.isFinite(sm.bestWater) ? sm.bestWater : 0;
    c.raw += Number.isFinite(sm.raw) ? sm.raw : 0;
    c.actions += r.metrics.actions; c.ticks += r.metrics.ticks; c.rejects += r.metrics.rejects;
  }
  const out = Object.values(byVariant).map((c) => ({
    variant: c.variant, label: c.label, n: c.n, wins: c.wins, challengeWins: c.challengeWins, stable: c.stable,
    water16: c.water16, tools6: c.tools6,
    meanPop: round(c.pop / c.n), meanFood: round(c.food / c.n), meanWood: round(c.wood / c.n),
    meanFirewood: round(c.firewood / c.n), meanTools: round(c.tools / c.n),
    meanBestWater: round(c.bestWater / c.n), meanRaw: round(c.raw / c.n),
    meanActions: round(c.actions / c.n), meanTicks: round(c.ticks / c.n), meanRejects: round(c.rejects / c.n),
  }));
  const base = out.find((o) => o.variant === 'baseline');
  if (base) for (const o of out) {
    o.deltaVsBaseline = { food: round(o.meanFood - base.meanFood), pop: round(o.meanPop - base.meanPop), tools: round(o.meanTools - base.meanTools),
      bestWater: round(o.meanBestWater - base.meanBestWater), raw: round(o.meanRaw - base.meanRaw), actions: round(o.meanActions - base.meanActions) };
  }
  return out;
}

function runWorker(variant, seed) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--variant=${variant}`, `--seed=${seed}`], { cwd: path.dirname(path.dirname(fileURLToPath(import.meta.url))) });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      const line = out.split('\n').find((l) => l.startsWith('__DUEL_RESULT__'));
      if (code !== 0 || !line) return reject(new Error(`worker ${variant} seed=${seed} 失败(code=${code}): ${err.slice(-500)}`));
      resolve(JSON.parse(line.slice('__DUEL_RESULT__'.length)));
    });
  });
}

async function main() {
  if (flag('list')) { for (const [k, v] of Object.entries(VARIANTS)) console.log(`${k}\t${v.label}`); return; }
  const variant = arg('variant', null);
  const seedArg = arg('seed', null);
  if (variant && seedArg) {
    const { playChallenge } = await import('./ai-play-review.mjs');
    const v = VARIANTS[variant];
    if (!v) throw new Error(`未知变体: ${variant}`);
    const r = playChallenge({ seed: Number(seedArg), variantPatch: v.patch, dt: Number(arg('dt', 10)) });
    console.log('__DUEL_RESULT__' + JSON.stringify({ variant, seed: Number(seedArg), final: r.final, challenge: r.challenge, metrics: r.metrics, buildings: r.buildings }));
    return;
  }
  const seeds = String(arg('seeds', '11,23,37')).split(',').map(Number).filter(Number.isFinite);
  const names = String(arg('variants', Object.keys(VARIANTS).join(','))).split(',').map((s) => s.trim()).filter(Boolean);
  for (const n of names) if (!VARIANTS[n]) throw new Error(`未知变体: ${n}`);
  const parallel = Math.max(1, Number(arg('parallel', 4)));
  const jobs = [];
  for (const n of names) for (const s of seeds) jobs.push({ variant: n, seed: s });
  const rows = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < jobs.length) {
      const j = jobs[cursor++];
      const r = await runWorker(j.variant, j.seed);
      rows.push(r);
      console.log(`done ${j.variant} seed=${j.seed}: pop=${r.final?.pop} tools=${r.final?.tools} food=${r.final?.food} challenge=${JSON.stringify(r.challenge?.result ?? r.challenge)}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, worker));
  rows.sort((a, b) => (names.indexOf(a.variant) - names.indexOf(b.variant)) || (a.seed - b.seed));
  const summary = summarize(rows);
  console.log('\nvariant\tlabel\tn\twins\tchallenge\tstable\twater16\tmeanPop\tmeanFood\tmeanTools\tmeanBestWater\tmeanActions\tΔfood\tΔpop\tΔbestWater');
  for (const o of summary) {
    const d = o.deltaVsBaseline || { food: '', pop: '', tools: '' };
    console.log([o.variant, o.label, o.n, o.wins, o.challengeWins, o.stable, o.water16, o.meanPop, o.meanFood, o.meanTools, o.meanBestWater, o.meanActions, d.food, d.pop, d.bestWater].join('\t'));
  }
  const out = arg('out', null);
  if (out) fs.writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), seeds, variants: names, rows, summary }, null, 2));
  console.log(`\nSUMMARY: ${summary.length} variants x ${seeds.length} seeds`);
}

if (isMain) main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
