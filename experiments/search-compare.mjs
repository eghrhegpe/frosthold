// Phase C 搜索方案对照：同一种子、同一推进间隔/深度下比较 Beam Search 与有限预算 MCTS 的终局评分与耗时。
// 运行：node experiments/search-compare.mjs [--seeds=11,23] [--depth 3] [--interval 60] [--mcts-iters=24]
import { runBeamSearch } from './beam-search.mjs';
import { runMctsSearch } from './mcts-search.mjs';
import { actionLabel } from './search-common.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const eq = args.find(a => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const seeds = String(arg('seeds', '11,23')).split(',').map(Number).filter(Number.isFinite);
const depth = Number(arg('depth', 3)), interval = Number(arg('interval', 60));
const iters = Number(arg('mcts-iters', 24));
const rows = [];
for (const seed of seeds) {
  const configs = [
    ['beam w1', () => runBeamSearch({ seed, width: 1, depth, interval, siteLimit: 1, quiet: true })],
    ['beam w2', () => runBeamSearch({ seed, width: 2, depth, interval, siteLimit: 1, quiet: true })],
    ['beam w2 sites2', () => runBeamSearch({ seed, width: 2, depth, interval, siteLimit: 2, quiet: true })],
    ['mcts it16', () => runMctsSearch({ seed, depth, interval, iterations: 16, siteLimit: 1, quiet: true })],
    [`mcts it${iters}`, () => runMctsSearch({ seed, depth, interval, iterations: iters, siteLimit: 1, quiet: true })],
  ];
  console.log(`\nseed=${seed} depth=${depth} interval=${interval}s`);
  console.log('config\tscore\telapsed_s\texpanded\trestores\treplay\tactions');
  for (const [name, fn] of configs) {
    const r = fn();
    rows.push({ seed, config: name, score: r.score, elapsedMs: r.elapsedMs, expanded: r.expanded,
      restores: r.restores, replaySame: r.replaySame, actions: r.bestActions || r.actions });
    console.log(`${name}\t${r.score.toFixed(2)}\t${(r.elapsedMs / 1000).toFixed(2)}\t${r.expanded}\t${r.restores}\t${r.replaySame}\t[${(r.bestActions || r.actions).map(actionLabel).join(', ')}]`);
  }
}
const bestBySeed = {};
for (const r of rows) if (!bestBySeed[r.seed] || r.score > bestBySeed[r.seed].score) bestBySeed[r.seed] = r;
console.log('\nbest per seed:');
for (const [seed, r] of Object.entries(bestBySeed)) console.log(`seed=${seed} ${r.config} score=${r.score.toFixed(2)} elapsed=${(r.elapsedMs / 1000).toFixed(2)}s actions=[${r.actions.map(actionLabel).join(', ')}]`);
