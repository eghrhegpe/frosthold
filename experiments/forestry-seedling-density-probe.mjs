// 育苗护林小屋 6→8 人工树位研究探针（实验脚本，不修改生产规则/不修改构建产物）
// 运行：node build.mjs && node experiments/forestry-seedling-density-probe.mjs [--years=5] [--out=...]
//
// 复用 forestry-live-probe 的 12 格合成林场方法（seed37），只保留护林小屋，隔离食物/采集干扰。
// 对照臂：
//   密度配置：base6（初始每格6棵，上限6） / grow8（初始每格6棵，上限8；靠补种长到7、8） /
//             prefill8（初始每格8棵，上限8；长期成熟态上界）
//   护林员：2 人 / 3 人
//   采伐令牌政策：
//     current     现行规则：reserve=6, burst=2, 令牌周期=regrow / 当前成熟树数
//     fixed6      令牌周期固定为 D6 满林(72棵成熟)的 rate，不随成熟树数提高（检验排除“令牌随树数放水”）
//     no_token    burst=1e9（只保留保留木与自然生长，检验令牌瓶颈完全移除后的上限）
// 输出：年木材产量、采伐/补种次数、劳动占比与空闲原因、成熟/幼苗/树桩/每格占用统计。
import fs from 'node:fs';
import path from 'node:path';
import { bootGame } from './game-api.mjs';

const args = {}; for (const a of process.argv.slice(2)) { if (a.startsWith('--')) { const i = a.indexOf('='); args[a.slice(2, i < 0 ? undefined : i)] = i < 0 ? true : a.slice(i + 1); } }
const SEED = 37, YEAR = 360, DT = 1;
const YEARS = Number(args.years || 5);
const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
const r3 = v => Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
const CAP = 6;

function makeSourcePatch(cfg) {
  return source => {
    const landAnchor = "return t&&!t.road&&!t.roadSite&&!t.build&&!t.clearing&&(t.type==='grass'||t.type==='forest')&&\n  (t.x!==Math.floor(depotCenter.x+HALF_W)||t.z!==Math.floor(depotCenter.z+HALF_H));";
    if (!source.includes(landAnchor)) throw new Error('forestLand anchor missing');
    source = source.replace(landAnchor, "return t&&!t.road&&!t.roadSite&&!t.build&&!t.clearing&&(t.type==='grass'||t.type==='forest')&&\n  (t.x!==Math.floor(depotCenter.x+HALF_W)||t.z!==Math.floor(depotCenter.z+HALF_H))&&globalThis.__forestMask.has(t.z*GRID_W+t.x);");
    const capLine = 'const MANAGED_FOREST_SLOT_CAP=6;';
    if (!source.includes(capLine)) throw new Error('slot cap anchor missing');
    source = source.replace(capLine, 'const MANAGED_FOREST_SLOT_CAP=(globalThis.__forestSlotCap||6);');
    const forestAnchor = 'p2.forestry={reserve:6,burst:2,regrow:FOREST_REGROW_SECONDS};';
    if (!source.includes(forestAnchor)) throw new Error('p2.forestry anchor missing');
    source = source.replace(forestAnchor, 'p2.forestry={reserve:(globalThis.__forestCfg?.reserve??6),burst:(globalThis.__forestCfg?.burst??2),regrow:FOREST_REGROW_SECONDS};');
    // fixed6：令牌周期按 12 格×6 棵=72 成熟固定，不随 8 树位/当前成熟数提高
    const tokPlan = "forestCutBudget(b,(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,mature))";
    if (!source.includes(tokPlan)) throw new Error('token plan anchor missing');
    source = source.replace(tokPlan, "forestCutBudget(b,(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,globalThis.__forestTokenMature||mature))");
    const tokPreview = "const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,forestMatureIn(b));";
    if (!source.includes(tokPreview)) throw new Error('token preview anchor missing');
    source = source.replace(tokPreview, "const period=(p2.forestry.regrow||FOREST_REGROW_SECONDS)/Math.max(1,globalThis.__forestTokenMature||forestMatureIn(b));");
    const workAnchor = 'function lumberWork(v,b){';
    if (!source.includes(workAnchor)) throw new Error('lumberWork anchor missing');
    source = source.replace(workAnchor, 'globalThis.__forestProbe={cuts:0,plants:0,wood:0,cutSpecies:{},plantSpecies:{}};\n' + workAnchor);
    const plantDone = 'drawRegrowth(id,dur);\n  releaseVillager(v);return;';
    if (!source.includes(plantDone)) throw new Error('plant anchor missing');
    source = source.replace(plantDone, 'drawRegrowth(id,dur);\n  if(globalThis.__forestProbe){const q=globalThis.__forestProbe;q.plants++}\n  releaseVillager(v);return;');
    const cutDone = "dropGoods(v,b,'wood',entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2));return true;";
    if (!source.includes(cutDone)) throw new Error('cut anchor missing');
    source = source.replace(cutDone, "const __wy=entityMaterialsEnabled()?1:+(treeLumberYield(rec)*mult).toFixed(2);dropGoods(v,b,'wood',__wy);\n if(globalThis.__forestProbe){const q=globalThis.__forestProbe;q.cuts++;q.wood+=__wy;const sk=(rec?.species)||'oak';q.cutSpecies[sk]=(q.cutSpecies[sk]||0)+1}\n return true;");
    return source;
  };
}

function choosePlan() {
  const { sim, api } = bootGame(SEED, { tutorial: false });
  let best = null;
  for (const [x, z] of api.sites('lumber', 400)) {
    const fp = sim.footprintCells('lumber', x, z, 0);
    if (fp.some(t => !t || t.build || t.road || t.type === 'water' || t.type === 'rock')) continue;
    const fpSet = new Set(fp);
    const cells = sim.grid.filter(t => !t.build && !t.road && t.type !== 'water' && t.type !== 'rock' && !fpSet.has(t) &&
      Math.hypot(t.wx - x, t.wz - z) <= 4.4)
      .sort((a, b) => Math.hypot(a.wx - x, a.wz - z) - Math.hypot(b.wx - x, b.wz - z) || a.z - b.z || a.x - b.x);
    if (!best || cells.length > best.cells.length) best = { site: [x, z], cells };
  }
  if (!best || best.cells.length < 12) throw new Error('seed37 找不到 12 格林场');
  return {
    site: best.site,
    cells: best.cells.slice(0, 12).map(t => ({ x: t.x, z: t.z, cell: t.z * 22 + t.x, wx: t.wx, wz: t.wz })),
  };
}

function makeTrees(plan, density) {
  const recs = []; let n = 0;
  for (let ci = 0; ci < plan.cells.length; ci++) {
    const c = plan.cells[ci], sp = ci % 2 === 0 ? 'oak' : 'pine';
    const cycle = sp === 'pine' ? 4 : 6;
    for (let k = 0; k < density; k++) {
      const phase = n % cycle; n++;
      const ang = phase * 2.399963 + k * 0.7 + ci * 0.31, rad = 0.12 + 0.026 * Math.min(k, density - 1);
      recs.push({ species: sp, cell: c.cell, x: c.wx + Math.cos(ang) * rad, z: c.wz + Math.sin(ang) * rad,
        s: sp === 'pine' ? 1.08 : 0.92, ageSeasons: 1, health: 1,
        state: phase === 0 ? 'mature' : 'sapling', growLeft: phase === 0 ? 0 : phase, planted: false });
    }
  }
  return recs.map((r, i) => ({ ...r, id: i }));
}

function buildRaw(plan, density) {
  const { sim } = bootGame(SEED, { tutorial: false });
  sim.seedBuild('lumber', plan.site[0], plan.site[1]);
  sim.save();
  const raw = JSON.parse(sim.savedRaw);
  raw.buildings = raw.buildings.filter(b => b.type === 'hall' || b.type === 'lumber');
  raw.groundLots = []; raw.deliveries = {}; raw.roadJobs = []; raw.roads = []; raw.roadPaidWood = []; raw.bridges = []; raw.excavations = [];
  raw.trees = makeTrees(plan, density); raw.treeIdSeq = raw.trees.length; raw.plantedTrees = [];
  raw.resources = { ...raw.resources, food: 100000, flour: 0, wood: 0, woodReserve: 0, stone: 0, firewood: 100000, ore: 0, tools: 0, toolWear: 0, health: 100, happiness: 100, famineGrace: 0 };
  if (raw.resources.foodTypes) for (const k of Object.keys(raw.resources.foodTypes)) raw.resources.foodTypes[k] = k === 'grain' ? 100000 : 0;
  if (raw.resources.nutritionRate) for (const k of Object.keys(raw.resources.nutritionRate)) raw.resources.nutritionRate[k] = 0;
  raw.year = 0; raw.seasonIndex = 0; raw.seasonTime = 0; raw.gameTime = 0; raw.rngState = 7;
  raw.buildings = raw.buildings.map(b => b.type === 'lumber' ? { ...b, forestCut: true, forestPlant: true, forestCutTokens: -1, forestCutClock: null, stopAt: null } : b);
  return raw;
}

function treeStats(sim) {
  let mature = 0, sapling = 0, stump = 0, removed = 0;
  const perCell = new Map();
  for (const p of sim.treeRecords) {
    const st = sim.stumps.has(p.id) ? 'stump' : sim.saplingIds.has(p.id) ? 'sapling' : sim.removedTrees.has(p.id) ? 'removed' : 'mature';
    if (st === 'stump') stump++; else if (st === 'sapling') sapling++; else if (st === 'removed') removed++; else mature++;
    if (st !== 'removed') perCell.set(p.cell, (perCell.get(p.cell) || 0) + 1);
  }
  const occ = [...perCell.values()];
  return { mature, sapling, stump, removed, occupiedPerCell: { min: Math.min(...occ), max: Math.max(...occ), cells: perCell.size } };
}

function runScenario(cfg) {
  const plan = choosePlan();
  const raw = buildRaw(plan, cfg.density);
  const { sim, api } = bootGame(SEED, {
    tutorial: false, nativeRaw: JSON.stringify(raw),
    sourcePatch: (src, sb) => { sb.__forestMask = new Set(plan.cells.map(c => c.cell)); sb.__forestCfg = cfg; sb.__forestSlotCap = cfg.slotCap; sb.__forestTokenMature = cfg.fixedMature || 0; return makeSourcePatch(cfg)(src, sb); },
  });
  const lumber = sim.buildings.find(b => b.type === 'lumber');
  const hall = sim.buildings.find(b => b.type === 'hall');
  if (hall) { hall.active = false; hall.staffLimit = 0; }
  lumber.active = true; lumber.staffLimit = cfg.foresters; lumber.forestCut = true; lumber.forestPlant = true; lumber.forestCutTokens = -1; lumber.forestCutClock = null; lumber.stopAt = null; lumber.plantSpecies = 'oak';
  for (const v of sim.villagers) { try { sim.releaseVillager(v) } catch {} v.state = 'idle'; v.job = null; v.path = []; v.wait = 0; v.treeId = undefined; v.planting = false; }
  const T = cfg.years * YEAR;
  const acc = { cutSec: 0, plantSec: 0, walkSec: 0, otherAssignedSec: 0, assignedSec: 0, vacantSec: 0, idleToken: 0, idleReserve: 0, idleGrowth: 0, idleOther: 0 };
  let minMature = Infinity, maxMature = 0, ticks = 0;
  const yearly = [];
  while (sim.gameTime < T - 1e-6) {
    const r = api.advance(DT); if (!r.ok) throw new Error('advance failed ' + JSON.stringify(r));
    ticks++;
    const ts = treeStats(sim); minMature = Math.min(minMature, ts.mature); maxMature = Math.max(maxMature, ts.mature);
    let assignedNow = 0;
    for (const v of sim.villagers) {
      if (v.job && v.job.type === 'lumber') {
        assignedNow++; acc.assignedSec += DT;
        if (v.state === 'working' && v.planting) acc.plantSec += DT;
        else if (v.state === 'working') acc.cutSec += DT;
        else if (v.state === 'toWork') acc.walkSec += DT;
        else acc.otherAssignedSec += DT;
      }
    }
    const vacancy = Math.max(0, cfg.foresters - assignedNow);
    if (vacancy > 0) {
      acc.vacantSec += vacancy * DT;
      const planNow = sim.forestryPlan(lumber);
      let stumps = 0, plantClaims = 0;
      for (const p of sim.treeRecords) if (sim.stumps.has(p.id) && Math.hypot(p.x - lumber.x, p.z - lumber.z) < 4.8) stumps++;
      for (const v of sim.villagers) if (v.job?.type === 'lumber' && v.planting) plantClaims++;
      if (Math.max(0, stumps - plantClaims) > 0) acc.idleOther += vacancy * DT;
      else if (planNow.tokens < 1) acc.idleToken += vacancy * DT;
      else if (planNow.mature <= planNow.reserve) acc.idleReserve += vacancy * DT;
      else acc.idleGrowth += vacancy * DT;
    }
    if (ticks * DT % YEAR === 0 || sim.gameTime >= T - 1e-6) {
      const q = sim.forestProbe;
      yearly.push({ year: Math.round(sim.gameTime / YEAR), wood: r2(q.wood), cuts: q.cuts, plants: q.plants, ...treeStats(sim) });
    }
  }
  const q = sim.forestProbe, cap = cfg.foresters * T;
  const labor = {
    capacityPersonSec: cap,
    assignedShare: r3(acc.assignedSec / cap), cutShare: r3(acc.cutSec / cap), plantShare: r3(acc.plantSec / cap),
    walkShare: r3(acc.walkSec / cap), otherAssignedShare: r3(acc.otherAssignedSec / cap), vacantShare: r3(acc.vacantSec / cap),
    idleReason: { token: r2(acc.idleToken), reserve: r2(acc.idleReserve), growth: r2(acc.idleGrowth), other: r2(acc.idleOther) },
  };
  return {
    config: { ...cfg },
    summary: { wood: r2(q.wood), cuts: q.cuts, plants: q.plants, woodPerForesterYear: r2(q.wood / (cfg.foresters * cfg.years)), ...treeStats(sim), matureRange: [minMature, maxMature], labor, cutSpecies: q.cutSpecies },
    yearly,
  };
}

const scenarios = [];
for (const [label, density, slotCap] of [['base6', 6, 6], ['grow8', 6, 8], ['prefill8', 8, 8]]) {
  for (const foresters of [2, 3]) {
    for (const token of ['current', 'fixed6', 'no_token']) {
      scenarios.push({ label, density, slotCap, foresters, token, years: YEARS,
        reserve: 6, burst: token === 'no_token' ? 1e9 : 2, fixedMature: token === 'fixed6' ? 72 : 0 });
    }
  }
}
const runs = [];
for (const sc of scenarios) {
  const r = runScenario(sc);
  runs.push(r);
  const s = r.summary, c = r.config;
  console.log(`RUN ${c.label} f=${c.foresters} tok=${c.token} y=${c.years} | wood=${s.wood} cuts=${s.cuts} plants=${s.plants} trees=m${s.mature}/s${s.sapling}/st${s.stump} occ=${JSON.stringify(s.occupiedPerCell)} work=${s.labor.cutShare}/${s.labor.plantShare} idleTok=${s.labor.idleReason.token} idleGrow=${s.labor.idleReason.growth} idleRes=${s.labor.idleReason.reserve}`);
}
if (args.out) {
  const abs = path.resolve(args.out); fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, JSON.stringify({ seed: SEED, meta: { yearSeconds: YEAR, dt: DT, cells: 12, years: YEARS, note: 'experimental seedling-yard density probe; 6→8 slots; token modes current/fixed6/no_token; not production rules' }, runs }, null, 2));
  console.log('WROTE', abs);
}
