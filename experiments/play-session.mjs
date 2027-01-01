// Shared public state projection and accepted-action replay for play-cli/Arena.
export function compactStatus(api, pair = api.observeAndExplain()) {
  const o = pair.observation;
  const ex = pair.explanation;
  return {
    time: o.time, year: o.year, season: o.season, seasonTime: o.seasonTime,
    population: o.population, resources: o.resources, wood: o.wood, needs: o.needs,
    firewood: o.firewood, tools: o.tools, storage: o.storage, labor: o.labor,
    production: o.production,
    buildings: o.buildings.map(b => ({ id: b.id, type: b.type, label: b.label, x: b.x, z: b.z, progress: b.progress, active: b.active, priority: b.priority, staffLimit: b.staffLimit, maxJobs: b.maxJobs, jobLimit: b.jobLimit, crew: b.crew, status: b.status, stopAt: b.stopAt, crop: b.crop, fallow: b.fallow })),
    issues: ex.issues || [], recentEvents: o.events.slice(-4),
  };
}
export function replay(api, state) {
  for (let i = 0; i < (state.actions || []).length; i++) {
    const a = state.actions[i];
    if (a.type === 'step' || a.type === 'advance') {
      const r = api.advance(Number(a.seconds));
      if (!r.ok) throw new Error(`回放失败 @${i} ${a.type}: ${r.error}`);
    } else {
      const r = api.execute(a);
      if (!r.ok) throw new Error(`回放失败 @${i} ${a.type}: ${r.error}`);
    }
  }
}
