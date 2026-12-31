// Phase C 自主搜索试验：用分支快照做有限预算 UCT MCTS，与 Beam Search 在相同推进间隔/深度下比较。
// 运行：node experiments/mcts-search.mjs [--depth 3] [--interval 60] [--iterations 24] [--seed 11] [--sites 1]
import { bootGame } from './game-api.mjs';
import { candidateActions, scoreObservation, actionLabel, same } from './search-common.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };

export function runMctsSearch({
  seed = 11, depth = 3, interval = 60, iterations = 24, siteLimit = 1,
  explore = 1.4, rolloutSeed = 1, quiet = false,
} = {}) {
  depth = Math.max(1, depth); interval = Math.max(5, interval); iterations = Math.max(1, iterations);
  const t0 = performance.now();
  const { api, snapshot } = bootGame(seed);
  const rootSnap = snapshot.capture();
  const root = {
    snap: rootSnap, actions: [], depth: 0, visits: 0, total: 0,
    children: [], untried: null, obs: null, immediate: null,
  };
  let expanded = 0, restores = 0, captured = 0, rolloutSteps = 0;
  let rng = rolloutSeed >>> 0;
  const rand = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };

  function ensureCandidates(node) {
    if (node.untried) return;
    restores++;
    const r = snapshot.restore(node.snap); if (!r.ok) throw new Error(r.error);
    node.untried = candidateActions(api, { siteLimit });
  }
  function advanceFrom(node, action) {
    restores++;
    const r = snapshot.restore(node.snap); if (!r.ok) throw new Error(r.error);
    if (action) {
      const ex = api.execute(action);
      if (!ex || !ex.ok) throw new Error('candidate rejected after expansion: ' + (ex && ex.error));
    }
    const adv = api.advance(interval);
    if (!adv || !adv.ok) throw new Error('advance failed: ' + (adv && adv.error));
    const snap = snapshot.capture(); captured++; expanded++;
    const obs = api.observe();
    return { snap, obs, score: scoreObservation(obs) };
  }
  // 用确定性伪随机策略从新节点滚动到固定深度；不写入搜索树，只提供叶节点估值。
  function rollout(node) {
    restores++;
    const r = snapshot.restore(node.snap); if (!r.ok) throw new Error(r.error);
    let obs = node.obs, cur = node.depth;
    while (cur < depth) {
      const opts = candidateActions(api, { siteLimit });
      const pick = opts.length > 1 && rand() < 0.8 ? opts[1 + Math.floor(rand() * (opts.length - 1))] : null;
      if (pick) { const ex = api.execute(pick); if (!ex || !ex.ok) { /* 极端情况下退化为跳过 */ } }
      const adv = api.advance(interval); if (!adv || !adv.ok) throw new Error('rollout advance failed');
      obs = api.observe(); cur++; rolloutSteps++;
    }
    return { score: scoreObservation(obs), obs };
  }

  for (let it = 0; it < iterations; it++) {
    const path = [root];
    let node = root;
    while (node.depth < depth) {
      ensureCandidates(node);
      if (node.untried.length) {
        const action = node.untried.shift();
        const res = advanceFrom(node, action);
        const child = {
          snap: res.snap, actions: [...node.actions, action],
          depth: node.depth + 1, visits: 0, total: 0, children: [], untried: null,
          obs: res.obs, immediate: res.score,
        };
        node.children.push({ action, node: child });
        path.push(child); node = child;
        break;
      }
      if (!node.children.length) break;
      let pick = null, bestUcb = -Infinity;
      for (const c of node.children) {
        const mean = c.node.total / Math.max(1, c.node.visits);
        const ucb = mean + explore * Math.sqrt(Math.log(node.visits + 1) / Math.max(1, c.node.visits));
        if (ucb > bestUcb) { bestUcb = ucb; pick = c; }
      }
      node = pick.node; path.push(node);
    }
    let value;
    if (node.depth >= depth) value = scoreObservation(node.obs);
    else { const roll = rollout(node); value = roll.score; }
    for (const n of path) { n.visits++; n.total += value; }
  }

  // 选主变化：优先访问次数，其次平均估值。以固定深度计划（空槽=skip）重建并重放核对。
  let cursor = root;
  while (cursor.children.length && cursor.depth < depth) {
    let pick = null;
    for (const c of cursor.children) {
      if (!pick || c.node.visits > pick.node.visits ||
        (c.node.visits === pick.node.visits && c.node.total / Math.max(1, c.node.visits) > pick.node.total / Math.max(1, pick.node.visits))) pick = c;
    }
    cursor = pick.node;
  }
  const bestActions = [...cursor.actions];
  while (bestActions.length < depth) bestActions.push(null);
  const rootReport = root.children.map(c => ({
    action: c.action, label: actionLabel(c.action), visits: c.node.visits,
    mean: c.node.total / Math.max(1, c.node.visits), immediate: c.node.immediate,
  })).sort((a, b) => b.visits - a.visits || b.mean - a.mean);
  const bestChild = rootReport[0] || null;

  const replay = bootGame(seed);
  for (const a of bestActions) {
    if (a) { const ex = replay.api.execute(a); if (!ex || !ex.ok) throw new Error('best action replay failed: ' + (ex && ex.error)); }
    replay.api.advance(interval);
  }
  const replayObs = replay.api.observe();
  // 快照路径终局的观察值：恢复所选路径节点快照，空槽继续跳过到同一深度后观察。
  const rr = snapshot.restore(cursor.snap); if (!rr.ok) throw new Error(rr.error);
  for (let d = cursor.depth; d < depth; d++) api.advance(interval);
  const snapObs = api.observe();
  const replaySame = same(replayObs, snapObs);
  const elapsed = performance.now() - t0;
  const result = {
    seed, depth, interval, iterations, siteLimit, expanded, restores, captured, rolloutSteps,
    elapsedMs: elapsed, bestActions, rootReport, bestVisits: bestChild?.visits ?? 0,
    score: scoreObservation(replayObs), replayObs, replaySame,
  };
  if (!quiet) {
    console.log('Frosthold Phase C MCTS search');
    console.log(`seed=${seed} depth=${depth} interval=${interval}s iterations=${iterations} sites=${siteLimit}`);
    console.log(`expanded=${expanded} restores=${restores} captures=${captured} rolloutSteps=${rolloutSteps} elapsed=${(elapsed / 1000).toFixed(2)}s`);
    console.log(`best visits=${bestChild?.visits ?? 0} mean=${(bestChild?.mean ?? 0).toFixed(2)} actions=[${bestActions.map(actionLabel).join(', ') || 'skip'}]`);
    console.log(`best final: time=${replayObs.time}s year=${replayObs.year} season=${replayObs.season} pop=${replayObs.population.count} food=${replayObs.resources.food} wood=${replayObs.resources.wood} firewood=${replayObs.resources.firewood} buildings=${replayObs.buildings.length}`);
    console.log(`fresh replay matches snapshot final: ${replaySame}`);
    console.log(`root visits: ${rootReport.slice(0, 5).map(r => `${r.label}=${r.visits}(${r.mean.toFixed(1)})`).join(', ')}`);
  }
  return result;
}

const isMain = process.argv[1] && process.argv[1].endsWith('mcts-search.mjs');
if (isMain) {
  runMctsSearch({
    seed: arg('seed', 11), depth: arg('depth', 3), interval: arg('interval', 60),
    iterations: arg('iterations', 24), siteLimit: arg('sites', 1),
  });
}
