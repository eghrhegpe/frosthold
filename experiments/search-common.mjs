// Phase C 搜索实验共用：观察评分、候选动作生成与动作展示。
// 只使用真实 GameAPI 的 legalActions/execute/advance，不实现玩法规则。
export const stable = v => Array.isArray(v) ? v.map(stable)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
export const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

// 统一评分函数：人口权重最高，其次是过冬柴与口粮；仅用于搜索排序，不代表真实胜率。
export function scoreObservation(o) {
  const r = o.resources;
  return o.population.count * 20 + r.food * 0.6 + r.firewood * 1.2 + r.wood * 0.5 + r.stone * 0.4 +
    r.tools * 0.5 + r.ore * 0.3 + r.leather * 0.3 + r.clothes * 0.3 +
    (o.buildings || []).reduce((n, b) => n + (b.progress >= 1 ? 2 : 0.5), 0);
}

// 候选动作：跳过（null）或合法建造。siteLimit 控制每种建筑取前几个合法选址。
// 默认 1 与旧 Beam Search 基线一致；提高后能探索不同落点，但候选数随 siteLimit 放大。
export function candidateActions(api, { siteLimit = 1 } = {}) {
  const out = [null];
  const acts = api.legalActions({ types: ['build'], siteLimit }).actions || [];
  const seen = new Set();
  for (const a of acts) {
    if (!a.allowed || !a.sites?.length) continue;
    for (const site of a.sites.slice(0, siteLimit)) {
      const [x, z, rot = 0] = site;
      const key = `${a.building}@${x},${z},${rot}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ type: 'build', building: a.building, x, z, rot });
    }
  }
  return out;
}

export function actionLabel(a) {
  return a ? `build ${a.building}@(${a.x},${a.z})` : 'skip';
}
