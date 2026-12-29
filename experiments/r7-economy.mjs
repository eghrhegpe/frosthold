// R7 资料实验：长期人口规模（20/50/100）与教育/食物生产方式对“生存负担”的影响。
// 复用 experiments/balance/sim.mjs 的只读 VM harness；不修改生产代码与 golden。
// 运行：node build.mjs && node experiments/r7-economy.mjs --years 2 <场景名>
// 场景：gather-20 / gather-50 / gather-100 / plots-20 / plots-50 / plots-50-educated /
//       plots-100（地图容量探针，纯耕地无法达到 100 人）/ growth-noschool / growth-school。
// 100 人采集场景每游戏年约 7 分钟；20-50 人场景约 1-2 分钟。
import {boot} from './balance/sim.mjs';

const YEAR = 360, DT = 0.05, STEPS_PER_YEAR = Math.round(YEAR / DT);
const FOOD_JOBS = new Set(['plot', 'mill', 'gather', 'hunter', 'hall']);
const BUSY = new Set(['toWork', 'working', 'toPickup', 'return', 'toSupply']);
const args = process.argv.slice(2);
const yearsArg = args.indexOf('--years');
const YEARS = yearsArg >= 0 ? Number(args[yearsArg + 1]) : 4;

function validGrass(s, t, x, z) {
  if (!s.canPlace(t, x, z, 0) || !s.footprintCells(t, x, z, 0).every(f => f.type === 'grass')) return false;
  // seedBuild bypasses the UI placement rule: gather huts need a live tree within 4.5.
  if (t === 'gather') return s.gatherForestOk({ x, z });
  return true;
}
function seedValid(s, type, sites, count) {
  let n = 0;
  for (const [x, z] of sites) {
    if (n >= count) break;
    if (!validGrass(s, type, x, z)) continue;
    s.seedBuild(type, x, z);
    n++;
  }
  return n;
}
function sortedSites(s, cx = 1.8, cz = 1.8) {
  return s.grid.map(t => [t.wx + .5, t.wz + .5])
    .sort(([x, z], [a, b]) => Math.hypot(x - cx, z - cz) - Math.hypot(a - cx, b - cz));
}
function setupFixed(n, layout, opts = {}) {
  const s = boot({});
  s.raid = Infinity;
  s.builders = 0;
  s.haul = opts.haul ?? 1;
  const lumber = s.buildings.find(b => b.type === 'lumber');
  if (lumber) lumber.active = false;
  // Paused starter plots only exist in gather-only scenarios.
  if (layout === 'gather') for (const b of s.buildings) if (b.type === 'plot') b.active = false;

  // 32 houses max; avoid a reserved strip used by existing plots.
  let houses = 0;
  for (const [x, z] of sortedSites(s, 0, 0)) {
    if (s.popCap() >= n) break;
    if (Math.hypot(x, z) <= 6 || (x >= 9 && Math.abs(z - 3) <= 1)) continue;
    if (!validGrass(s, 'house', x, z)) continue;
    s.seedBuild('house', x, z);
    houses++;
  }
  if (s.popCap() < n) throw new Error(`容量不足 n=${n} cap=${s.popCap()}`);

  if (layout === 'gather') {
    // Gather-only setup: don't let idle villagers claim the paused starter plots.
    s.resources.autoFarm = false;
    const stores = opts.stores ?? 0;
    // For large gather villages, place granaries before the huts: a 2x2 store
    // added beside an already packed starter cluster can seal its approach tiles.
    if (stores && opts.storesFirst) seedValid(s, 'granary', sortedSites(s), stores);
    const huts = opts.huts;
    const placed = seedValid(s, 'gather', sortedSites(s), huts);
    if (placed < huts) throw new Error(`采集小屋位置不足 ${placed}/${huts}`);
    if (stores && !opts.storesFirst) seedValid(s, 'granary', sortedSites(s), stores);
  } else {
    // Reserve waterfront mill sites before farmland spreads over the shoreline.
    if (opts.mill !== false) {
      const wanted = opts.mills ?? Math.max(1, Math.ceil(n / 20));
      const placed = seedValid(s, 'mill', sortedSites(s), wanted);
      if (placed < wanted) throw new Error(`水磨位置不足 ${placed}/${wanted} n=${n}`);
    }
    const targetPlots = opts.plots ?? Math.round(1.8 * n);
    // Start from the starter plot cluster (connected by 4-neighbour).
    let plots = 0;
    for (let iter = 0; iter < 1000 && plots < targetPlots; iter++) {
      const site = sortedSites(s, -3, 2).find(([x, z]) =>
        validGrass(s, 'plot', x, z) &&
        s.buildings.some(b => b.type === 'plot' && Math.abs(b.x - x) + Math.abs(b.z - z) === 1));
      if (!site) break;
      s.seedBuild('plot', ...site);
      plots++;
    }
    s.rebuildPlots();
  }

  if (layout !== 'gather' && opts.stores) seedValid(s, 'granary', sortedSites(s), opts.stores);

  while (s.villagers.length < n) s.spawnVillager();
  s.resources.tools = 10000; // 假设铁匠链已维持工具满覆盖，隔离农业/采集本身的效率差
  s.resources.toolWear = 0;
  s.resources.firewood = 10000;
  s.resources.health = 100;
  s.resources.happiness = 100;
  const initial = Math.min((opts.foodPerCap ?? 7) * n, s.foodCap());
  const delta = initial - (s.resources.food || 0);
  if (delta > 0) s.p2.food.add('grain', delta);
  if (delta < 0) s.p2.food.consume(-delta, 'test');

  if (opts.educated) {
    s.p2.peopleEnable();
    for (const v of s.villagers) { v.educated = true; }
  }
  return s;
}

function runFixed(n, name, layout, opts = {}) {
  const s = setupFixed(n, layout, opts);
  // Structural food posts = active completed buildings' job slots, counting
  // each contiguous plot group once (ceil(cells/5)); paused/absent buildings contribute 0.
  let structuralPosts = 0;
  const plotGroups = new Map();
  for (const b of s.buildings) {
    if (b.progress !== 1 || b.active === false || !FOOD_JOBS.has(b.type)) continue;
    if (b.type === 'hall') continue; // hand-mill fallback, not a dedicated food post
    if (b.type === 'plot') {
      const g = b.region || b;
      plotGroups.set(g, (plotGroups.get(g) || 0) + 1);
    } else {
      structuralPosts += b.staffLimit ?? 1;
    }
  }
  for (const cells of plotGroups.values()) structuralPosts += Math.ceil(cells / 5);

  const rows = [];
  for (let y = 1; y <= YEARS; y++) {
    const startFood = s.resources.food, startGrain = totalGrainOf(s), startDeliv = s.deliveries.food || 0;
    let foodWorkers = 0, busyFood = 0, nonIdle = 0, samples = 0, minFood = s.resources.food, starve = 0;
    const jobCounts = {};
    for (let i = 0; i < STEPS_PER_YEAR; i++) {
      s.stepWorld(DT);
      if (i % 100 === 0) { // 每 5 秒采样一次劳动力
        samples++;
        let fw = 0, bf = 0, ni = 0;
        for (const v of s.villagers) {
          const jt = v.job?.type;
          if (jt && FOOD_JOBS.has(jt)) { fw++; if (BUSY.has(v.state)) bf++; }
          if (v.state !== 'idle') ni++;
          if (jt) jobCounts[jt] = (jobCounts[jt] || 0) + 1;
        }
        foodWorkers += fw / s.villagers.length;
        busyFood += bf / s.villagers.length;
        nonIdle += ni / s.villagers.length;
      }
      minFood = Math.min(minFood, s.resources.food);
      if (s.resources.food <= 1e-8) starve += DT;
    }
    rows.push({
      year: y, pop: s.villagers.length, food: +s.resources.food.toFixed(1),
      rawGrain: +totalGrainOf(s).toFixed(1),
      foodNet: +(s.resources.food - startFood).toFixed(1),
      delivered: +((s.deliveries.food || 0) - startDeliv).toFixed(1),
      minFood: +minFood.toFixed(1), starve: +starve.toFixed(1),
      foodJobsShare: +(foodWorkers / samples).toFixed(3),
      foodBusyShare: +(busyFood / samples).toFixed(3),
      nonIdleShare: +(nonIdle / samples).toFixed(3),
      jobs: Object.fromEntries(Object.entries(jobCounts).map(([k, v]) => [k, +(v / samples).toFixed(2)])),
    });
  }
  const last = rows.at(-1);
  return {
    name, n, layout, structuralPosts,
    structuralBurden: +(structuralPosts / n).toFixed(3),
    final: last, rows,
    plots: s.buildings.filter(b => b.type === 'plot' && b.progress === 1).length,
    gather: s.buildings.filter(b => b.type === 'gather' && b.progress === 1).length,
    house: s.buildings.filter(b => b.type === 'house' && b.progress === 1).length,
    stores: s.buildings.filter(b => b.type === 'granary' && b.progress === 1).length,
    foodCap: s.foodCap(),
  };
}
function totalGrainOf(s) { return s.totalGrain(); }

function runGrowth(school) {
  const s = boot({});
  s.raid = Infinity;
  s.builders = 0;
  const lumber = s.buildings.find(b => b.type === 'lumber');
  if (lumber) lumber.active = false;
  s.p2.peopleEnable();
  // 12 houses + 4 gather huts + 2 granaries + optional school, enough land near center.
  let houses = 0;
  for (const [x, z] of sortedSites(s, 0, 0)) {
    if (houses >= 12) break;
    if (Math.hypot(x, z) <= 6 || (x >= 9 && Math.abs(z - 3) <= 1)) continue;
    if (!validGrass(s, 'house', x, z)) continue;
    s.seedBuild('house', x, z); houses++;
  }
  const huts = seedValid(s, 'gather', sortedSites(s), 4);
  seedValid(s, 'granary', sortedSites(s), 4);
  if (school) {
    const sp = sortedSites(s).find(([x, z]) => validGrass(s, 'school', x, z));
    if (!sp) throw new Error('school site not found');
    s.seedBuild('school', sp[0], sp[1]);
  }
  s.resources.tools = 10000;
  s.resources.firewood = 10000;
  s.resources.health = 100;
  s.resources.happiness = 100;
  const target = Math.min(1200, s.foodCap());
  s.p2.food.add('grain', target - s.resources.food);

  const samples = [];
  for (let sec = 1; sec <= 300; sec++) {
    for (let i = 0; i < Math.round(1 / DT); i++) s.stepWorld(DT);
    if ([20, 60, 120, 180, 300].includes(sec)) {
      const kids = s.villagers.filter(v => v.age < 5760);
      const workingKids = s.villagers.filter(v => v.age < 5760 && v.job);
      const educated = s.villagers.filter(v => v.educated);
      samples.push({ t: sec, pop: s.villagers.length, families: s.p2.family.families().length,
        kids: kids.length, workingKids: workingKids.length, educated: educated.length,
        food: +s.resources.food.toFixed(1), foodDelivered: +(s.deliveries.food || 0).toFixed(1),
        gatherJobs: s.villagers.filter(v => v.job?.type === 'gather').length,
        plotJobs: s.villagers.filter(v => v.job?.type === 'plot').length,
        schoolJobs: s.villagers.filter(v => v.job?.type === 'school').length,
        reason: s.p2.family.growthReason().code });
    }
  }
  return { name: school ? 'growth-school' : 'growth-noschool', huts, samples };
}

function probePlots100() {
  // Land probe: 22x22 map has only 7 waterfront mill sites. With 4 mills only
  // 31 houses fit (popCap 98), and farmland connected to the starter cluster
  // tops out at ~90 cells. Pure plots cannot reach 100 people on this map.
  const out = {name: 'plots-100', feasible: false, reason: '22x22 地图：水磨岸线位仅 7 个；4 座水磨时住房上限 98 人，连片耕地约 90 格，无法同时满足 100 人住房、磨坊与耕地上限。'};
  for (const mills of [1, 3, 4, 7]) {
    const s = boot({}); s.raid = Infinity; s.builders = 0;
    let placed = 0;
    for (const [x, z] of sortedSites(s)) {
      if (placed >= mills) break;
      if (!validGrass(s, 'mill', x, z)) continue;
      s.seedBuild('mill', x, z); placed++;
    }
    let houses = 0;
    for (const [x, z] of sortedSites(s, 0, 0)) {
      if (Math.hypot(x, z) <= 6 || (x >= 9 && Math.abs(z - 3) <= 1)) continue;
      if (!validGrass(s, 'house', x, z)) continue;
      s.seedBuild('house', x, z); houses++;
    }
    let plots = 0;
    for (let iter = 0; iter < 1000; iter++) {
      const site = sortedSites(s, -3, 2).find(([x, z]) => validGrass(s, 'plot', x, z) &&
        s.buildings.some(b => b.type === 'plot' && Math.abs(b.x - x) + Math.abs(b.z - z) === 1));
      if (!site) break;
      s.seedBuild('plot', ...site); plots++;
    }
    (out.mills ??= {})[mills] = {houses, popCap: s.popCap(), plots: s.buildings.filter(b => b.type === 'plot').length};
  }
  return out;
}

const scenarios = {
  'gather-20': () => runFixed(20, 'gather-20', 'gather', {huts: 2, stores: 0}),
  'gather-50': () => runFixed(50, 'gather-50', 'gather', {huts: 5, stores: 2}),
  'gather-100': () => runFixed(100, 'gather-100', 'gather', {huts: 12, stores: 2, storesFirst: true}),
  'plots-20': () => runFixed(20, 'plots-20', 'plots', {plots: 36, stores: 0, mills: 1}),
  'plots-50': () => runFixed(50, 'plots-50', 'plots', {plots: 90, stores: 2, mills: 4}),
  'plots-50-educated': () => runFixed(50, 'plots-50-educated', 'plots', {plots: 90, stores: 2, mills: 4, educated: true}),
  'plots-100': () => probePlots100(),
  'growth-noschool': () => runGrowth(false),
  'growth-school': () => runGrowth(true),
};
const only = args.filter(a => !a.startsWith('--') && !/^\d/.test(a));
const selected = only.length ? only : Object.keys(scenarios);
const results = selected.map(name => {
  if (!scenarios[name]) throw new Error('unknown scenario ' + name);
  return scenarios[name]();
});
console.log(JSON.stringify(results, null, 2));
