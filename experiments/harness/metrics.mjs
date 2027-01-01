// 统一经济指标提取：只读 GameAPI.observe() 与必要的模拟账本，不修改世界。
export function extractMetrics(api, sim, extra = {}) {
  const o = api.observe();
  const byType = {};
  let complete = 0;
  for (const b of o.buildings || []) {
    byType[b.type] = (byType[b.type] || 0) + 1;
    if (b.complete || b.progress >= 1) complete++;
  }
  const delivered = {};
  if (sim?.deliveries) for (const [k, v] of Object.entries(sim.deliveries)) {
    if (typeof v === 'number') delivered[k] = Math.round(v * 1000) / 1000;
  }
  const targets = {};
  for (const [k, v] of Object.entries(o.production?.targets || {})) {
    targets[k] = {
      stock: v.stock ?? null,
      target: v.target ?? null,
      pending: v.pending ?? null,
    };
  }
  return {
    time: o.time,
    year: o.year,
    seasonIndex: o.seasonIndex,
    pop: o.population?.count ?? null,
    popCap: o.population?.cap ?? null,
    health: o.population?.health ?? null,
    happiness: o.population?.happiness ?? null,
    resources: {...o.resources},
    tools: {
      stock: o.tools?.stock ?? null,
      posts: o.tools?.posts ?? null,
      coverage: o.tools?.coverage ?? null,
      mult: o.tools?.mult ?? null,
      actualCoverage: o.tools?.actualCoverage ?? null,
      wearPerTool: o.tools?.wearPerTool ?? null,
      wearRemainingToLoss: o.tools?.wearRemainingToLoss ?? null,
    },
    labor: {...(o.labor || {})},
    buildings: {total: (o.buildings || []).length, complete, byType},
    production: {targets},
    delivered,
    ...extra,
  };
}
