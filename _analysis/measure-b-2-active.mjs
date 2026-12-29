// 实验 b：“积极玩家”开局。
//  b1 建成稳态矩阵（seedBuild 瞬间完工，跳过施工/材料配送）：
//     a 平衡布局 + 固定农职（autoFarm=false，默认模式）
//     b 同布局 + 自动农职（autoFarm=true）
//     c 过密农田 120 格 + 3 磨坊 + 固定农职（检验加工瓶颈与劳动力分配）
//  b2 真实施工：初始资源下 placeBuilding 下真实工地（清障+运料+建造），记录完工时间。
// 命令：node _analysis/measure-b-2-active.mjs
import { boot, resetResources, runYears, sample, fmtTable, YEAR_SEC } from './measure-b-lib.mjs';

function placeN(sim, type, n, opts = {}) {
  let placed = 0; const sites = [];
  // seedBuild 不清障：要求 footprint 全部为草地，避免压在树/石上导致工人无法抵达。
  const siteOpts = { grass: true, ...opts };
  for (let i = 0; i < n; i++) {
    const site = sim.findSite(type, siteOpts);
    if (!site) break;
    sim.seed(type, site.x, site.z);
    sites.push({ ...site }); placed++;
  }
  return { type, target: n, placed, sites };
}

function staffingSnapshot(sim) {
  const byType = {};
  for (const b of sim.buildings) {
    if (b.progress < 1) continue;
    const workers = sim.groupWorkers(b).length;
    const key = b.type + (b.region && b.region[0] !== b ? '(part)' : '');
    byType[key] = byType[key] || { posts: 0, workers: 0, buildings: 0, active: 0 };
    byType[key].buildings++;
    byType[key].posts += Math.min(sim.maxJobs(b), b.staffLimit ?? sim.maxJobs(b));
    byType[key].workers += workers;
    if (b.active !== false) byType[key].active++;
  }
  return byType;
}

function layoutRun({ label, houses = 10, plots = 45, mills = 2, autoFarm = false, years = 5 }) {
  const sim = boot(719);
  resetResources(sim);

  const layout = [];
  layout.push(placeN(sim, 'house', houses));
  layout.push(placeN(sim, 'lumber', 2, { forest: true, forestRadius: 2.8, forestMin: 1 }));
  layout.push(placeN(sim, 'woodcutter', 2));
  layout.push(placeN(sim, 'gather', 2, { forest: true, forestRadius: 4.5, forestMin: 3 }));
  layout.push(placeN(sim, 'hunter', 1, { forest: true, forestRadius: 4.5, forestMin: 3 }));
  layout.push(placeN(sim, 'mine', 1, { rock: true }));
  layout.push(placeN(sim, 'blacksmith', 1));
  layout.push(placeN(sim, 'mill', mills, { water: true }));
  layout.push(placeN(sim, 'granary', 2));
  layout.push(placeN(sim, 'watch', 2));
  const plotSites = sim.pack('plot', { grassOnly: true, max: plots });
  sim.rebuildPlots();
  sim.resources.autoFarm = autoFarm;
  if (autoFarm) {
    for (const b of sim.buildings.filter(b => b.type === 'plot' && b.region && b.region[0] === b)) {
      sim.setFieldAuto(b);
    }
  }
  sim.rebuildPlots();

  const before = {
    tileStats: sim.tileStats(),
    buildingCount: sim.buildings.length,
    types: sim.buildings.reduce((m, b) => (m[b.type] = (m[b.type] || 0) + 1, m), {}),
    plotRegions: sim.buildings.filter(b => b.type === 'plot' && b.region && b.region[0] === b)
      .map(h => ({ tiles: h.region.length, posts: sim.maxJobs(h), staff: h.staffLimit })),
    cap: sim.popCap(), foodCap: sim.foodCap(),
  };

  const result = runYears(sim, years, { sampleEvery: 10 });
  const maxFood = Math.max(...result.samples.map(s => s.food));
  const maxGrain = Math.max(...result.samples.map(s => s.grain));
  return {
    kind: 'b1-' + label, autoFarm, houses, plotsTarget: plots,
    layout, before, annual: result.annual, avgStates: result.avgStates,
    end: result.end, breaches: result.breaches, maxFood: +maxFood.toFixed(1), maxGrain: +maxGrain.toFixed(1),
    staffEnd: staffingSnapshot(sim),
    samples: result.samples.filter((_, i) => i % 18 === 0),
  };
}

function realBuildRun() {
  const sim = boot(719);
  resetResources(sim);
  const queue = [
    { type: 'woodcutter', opts: {} },
    { type: 'gather', opts: { forest: true, forestRadius: 4.5, forestMin: 3 } },
    { type: 'house', opts: { grass: true } },
  ];
  const started = [];
  for (const q of queue) {
    const site = sim.findSite(q.type, q.opts);
    if (!site) { started.push({ type: q.type, ok: false, reason: 'no-site' }); continue; }
    const ok = sim.placeBuilding(q.type, site.x, site.z, 0, false, false);
    started.push({ type: q.type, x: site.x, z: site.z, ok, woodAfter: sim.resources.wood });
  }
  let secondHouse = false;
  const completionLog = [];
  const completedIds = new Set();
  const steps = Math.round(5 * YEAR_SEC / 0.05);
  for (let i = 0; i < steps; i++) {
    sim.stepWorld(0.05);
    if (!secondHouse && sim.resources.wood >= 25) {
      const site = sim.findSite('house', { grass: true });
      if (site && sim.placeBuilding('house', site.x, site.z, 0, false, false)) {
        secondHouse = true;
        started.push({ type: 'house', x: site.x, z: site.z, ok: true, woodAfter: sim.resources.wood, later: true });
      }
    }
    for (const b of sim.buildings) {
      if (b.progress >= 1 && !completedIds.has(b.id)) {
        completedIds.add(b.id);
        if (b.type !== 'hall' && b.type !== 'plot' && b.type !== 'lumber')
          completionLog.push({ type: b.type, x: b.x, z: b.z, at: +sim.gameTime.toFixed(1) });
      }
    }
  }
  const end = sample(sim);
  return {
    kind: 'b2-real-construction', started, completionLog,
    end, deliveries: { ...sim.deliveries },
    constructing: sim.buildings.filter(b => b.progress < 1)
      .map(b => ({ type: b.type, progress: +b.progress.toFixed(2), stage: b.stage, delivered: b.materialsDelivered, need: b.materialsRequired })),
  };
}

const out = {
  meta: { script: 'measure-b-2-active.mjs', yearSec: YEAR_SEC, note: 'b1=seedBuild 瞬间完工；b2=真实建造' },
  b1a: layoutRun({ label: 'balanced-fixed', houses: 10, plots: 45, mills: 2, autoFarm: false }),
  b1b: layoutRun({ label: 'balanced-autofarm', houses: 10, plots: 45, mills: 2, autoFarm: true }),
  b1c: layoutRun({ label: 'dense-fields-fixed', houses: 12, plots: 120, mills: 3, autoFarm: false }),
  b2: realBuildRun(),
};

for (const key of ['b1a', 'b1b', 'b1c']) {
  const r = out[key];
  console.log(`\n===== ${r.kind} =====`);
  console.log('布局:', JSON.stringify(r.layout.map(l => `${l.type}×${l.placed}`)));
  console.log('初始:', JSON.stringify(r.before));
  console.log('峰值粮/原粮:', r.maxFood, r.maxGrain, ' 狼袭:', r.breaches);
  console.log(fmtTable(r.annual, [
    { h: '年', k: 'year', w: 3 },
    { h: '人口', f: y => `${y.popStart}→${y.popEnd}`, w: 8 },
    { h: '出生', k: 'births', w: 4 },
    { h: '最低粮', k: 'minFood', w: 7 },
    { h: '断粮s', k: 'foodlessSec', w: 7 },
    { h: '消耗', k: 'consumed', w: 7 },
    { h: '口粮入', f: y => y.deliv.food, w: 7 },
    { h: '原粮入', f: y => y.deliv.rawGrain, w: 7 },
    { h: '柴入', f: y => y.deliv.firewood, w: 6 },
    { h: '矿入', f: y => y.deliv.ore, w: 6 },
    { h: '工具入', f: y => y.deliv.tools, w: 6 },
    { h: '年末粮', k: 'endFood', w: 7 },
    { h: '年末粮堆', k: 'grainEnd', w: 8 },
    { h: '年末柴', k: 'firewoodEnd', w: 7 },
    { h: '健康', k: 'health', w: 5 },
    { h: '幸福', k: 'happy', w: 5 },
  ]));
  console.log('状态%:', JSON.stringify(r.avgStates));
  console.log('在岗/岗位:', JSON.stringify(r.staffEnd));
  console.log('最终:', JSON.stringify(r.end));
}

console.log('\n===== b2 真实施工 =====');
console.log('下单:', JSON.stringify(out.b2.started));
console.log('完工:', JSON.stringify(out.b2.completionLog));
console.log('未完工:', JSON.stringify(out.b2.constructing));
console.log('最终:', JSON.stringify(out.b2.end));
console.log('交付:', JSON.stringify(out.b2.deliveries));

console.log('\n===JSON===');
console.log(JSON.stringify(out, null, 1));
