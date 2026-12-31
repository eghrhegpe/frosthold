// Phase C 自主搜索试验：用分支快照做有限宽度 Beam Search，验证低成本探索候选经营路线。
// 运行：node build.mjs && node experiments/beam-search.mjs [--width 2] [--depth 3] [--interval 60] [--seed 11]
import { bootGame } from './game-api.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const width = Math.max(1, arg('width', 2));
const depth = Math.max(1, arg('depth', 3));
const interval = Math.max(5, arg('interval', 60));
const seed = arg('seed', 11);
const stable = v => Array.isArray(v) ? v.map(stable)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

function score(o) {
  const r = o.resources;
  return o.population.count * 20 + r.food * 0.6 + r.firewood * 1.2 + r.wood * 0.5 + r.stone * 0.4 +
    r.tools * 0.5 + r.ore * 0.3 + r.leather * 0.3 + r.clothes * 0.3 +
    (o.buildings || []).reduce((n, b) => n + (b.progress >= 1 ? 2 : 0.5), 0);
}
function candidates(api) {
  const out = [null]; // 跳过本次建造，只推进时间
  const acts = api.legalActions({ types: ['build'] }).actions || [];
  const seen = new Set();
  for (const a of acts) {
    if (!a.allowed || !a.sites?.length || seen.has(a.building)) continue;
    seen.add(a.building);
    const [x, z, rot] = a.sites[0];
    out.push({ type: 'build', building: a.building, x, z, rot: rot || 0 });
  }
  return out;
}

const t0 = performance.now();
const { api, snapshot } = bootGame(seed);
const rootSnap = snapshot.capture();
const rootObs = api.observe();
let beam = [{ snap: rootSnap, actions: [], score: score(rootObs), obs: rootObs }];
let expanded = 0, restores = 0, captured = 0, duplicates = 0;
for (let d = 0; d < depth; d++) {
  const next = [], seen = new Set();
  for (const node of beam) {
    let r0 = snapshot.restore(node.snap); restores++; // 候选动作必须按该节点的世界状态生成
    if (!r0.ok) throw new Error(r0.error);
    const nodeCandidates = candidates(api);
    for (const action of nodeCandidates) {
      const r = snapshot.restore(node.snap); restores++;
      if (!r.ok) throw new Error(r.error);
      if (action) {
        const ex = api.execute(action);
        if (!ex || ex.ok === false) continue; // 以 GameAPI 的统一合法性为准，失败候选直接淘汰
      }
      api.advance(interval);
      const snap = snapshot.capture(); captured++; expanded++;
      const digest = snapshot.digest(snap);
      if (seen.has(digest)) { duplicates++; continue; }
      seen.add(digest);
      const obs = api.observe();
      next.push({ snap, actions: action ? [...node.actions, action] : node.actions, score: score(obs), obs });
    }
  }
  next.sort((a, b) => b.score - a.score);
  beam = next.slice(0, width);
  if (!beam.length) break;
}
const best = beam[0];
const elapsed = performance.now() - t0;
// 用全新世界重放最优动作账本，核对快照搜索得到的终局与实际重放一致。
const replay = bootGame(seed);
let replayTime = 0;
for (const a of best.actions) { replay.api.execute(a); replay.api.advance(interval); replayTime += interval; }
if (replayTime < depth * interval) replay.api.advance(depth * interval - replayTime);
const replayObs = replay.api.observe();
const replaySame = same(replayObs, best.obs);
const label = a => a ? `build ${a.building}@(${a.x},${a.z})` : 'skip';
console.log('Frosthold Phase C beam search');
console.log(`seed=${seed} width=${width} depth=${depth} interval=${interval}s`);
console.log(`expanded=${expanded} restores=${restores} captures=${captured} duplicates=${duplicates} elapsed=${(elapsed / 1000).toFixed(2)}s`);
console.log(`best score=${best.score.toFixed(2)} actions=[${best.actions.map(label).join(', ') || 'skip'}]`);
console.log(`best final: time=${best.obs.time}s year=${best.obs.year} season=${best.obs.season} pop=${best.obs.population.count} food=${best.obs.resources.food} wood=${best.obs.resources.wood} firewood=${best.obs.resources.firewood} buildings=${best.obs.buildings.length}`);
console.log(`fresh replay matches snapshot final: ${replaySame}`);
console.log(`beam top scores: ${beam.map(n => n.score.toFixed(2)).join(', ')}`);
