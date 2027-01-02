// 采集小屋生态容量三时点诊断（G3 迁建到 (-6,-3)）：
//   A 放置前（不扣占地） / B 扣除占地格后的静态预测（api.explain） / C 竣工后实际容量
// 同时逐秒记录施工期间树木移除（区分施工清障障碍树与期间护林/其他采伐），
// 用于判断历史 G3 报告里“规划 63 成熟树/16 容量 → 竣工 45 成熟树/14.5 容量”的差异来源。
// 用法：node experiments/food-growth-50/diagnose-gather-capacity.mjs [--out=...]
// 说明：历史 G3 结论需在 0a63acc（src=de28fd4）上复现；最新主干因调度/来源选择变化会得到不同期间采伐序列。
import fs from 'node:fs';
import path from 'node:path';
import {bootGame} from '../game-api.mjs';

const REPO = process.env.FROSTHOLD_HEAD || path.resolve(import.meta.dirname, '../..');
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const hit = argv.find(a => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return def;
  return hit === '--' + name ? true : hit.slice(name.length + 3);
};
const SAVE = path.resolve(String(arg('save', path.join(REPO, 'experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json'))));
const OUT = path.resolve(String(arg('out', path.join(REPO, 'experiments/fixtures/food-growth-50/gather-capacity-diagnose.json'))));
const TARGET = {x: -6, z: -3, rot: 0};
const GATHER_RADIUS = 4.5;

const patch = `
globalThis.__gatherDiag = {removals: [], clearCalls: []}; globalThis.__experimentProbe = globalThis.__gatherDiag;
const __diagOrigRemoveTreeInstance = removeTreeInstance;
removeTreeInstance = function(id, ...args) {
  const rec = treePositions[id];
  let frames = [];
  try { frames = String(new Error().stack || '').split('\\n').slice(1, 7).map(s => s.trim()); } catch (e) {}
  globalThis.__gatherDiag.removals.push({t: gameTime, id, x: rec?.x ?? null, z: rec?.z ?? null, cell: rec?.cell ?? null, species: rec?.species ?? null, stateBefore: rec?.state ?? null, frames});
  return __diagOrigRemoveTreeInstance.apply(this, [id, ...args]);
};
const __diagOrigClearForestCells = clearForestCells;
clearForestCells = function(cells) {
  globalThis.__gatherDiag.clearCalls.push({t: gameTime, cells: (cells || []).filter(Boolean).map(c => c.z * GRID_W + c.x)});
  return __diagOrigClearForestCells.apply(this, arguments);
};
`;
const h = bootGame(2027, {challenge: true, tutorial: false, nativeRaw: fs.readFileSync(SAVE, 'utf8'), experimentPatch: patch});
const {api, sim} = h;
const t0 = sim.gameTime;
const GRID_W = sim.GRID_W;
const probe = sim.experimentProbe;

function liveTreeState(target) {
  const removed = sim.removedTrees, grid = sim.grid, trees = sim.treeRecords;
  const live = new Set();
  const inRange = [];
  for (let i = 0; i < trees.length; i++) {
    const p = trees[i];
    if (!p || removed.has(i) || grid[p.cell]?.build) continue;
    live.add(i);
    if (Math.hypot(p.x - target.x, p.z - target.z) <= GATHER_RADIUS + 1e-9) inRange.push(i);
  }
  return {live, inRange};
}
function describeTreeIds(ids) {
  const trees = sim.treeRecords, removed = sim.removedTrees, grid = sim.grid;
  return [...ids].map(i => {
    const p = trees[i];
    return p ? {id: i, x: p.x, z: p.z, cell: p.cell, species: p.species ?? null, state: p.state ?? null, live: !removed.has(i) && !grid[p.cell]?.build} : {id: i, missing: true};
  });
}

// ---- A/B：放置前静态诊断（同一模拟时刻） ----
const beforeNoFootprint = sim.forageRangeStats(TARGET);
const explainBefore = api.explain({building: 'gather', ...TARGET});
const previewWithFootprint = explainBefore.building.forage;
const footprintCells = sim.footprintCells('gather', TARGET.x, TARGET.z, TARGET.rot).filter(Boolean);
const footprintCellIds = footprintCells.map(t => t.z * GRID_W + t.x);
const footprintSet = new Set(footprintCellIds);
const stateBefore = liveTreeState(TARGET);
const liveIdsBefore = new Set(stateBefore.inRange);
const liveInFootprintBefore = [...stateBefore.inRange].filter(i => footprintSet.has(sim.treeRecords[i].cell));
const allRecordsInFootprint = sim.treeRecords.map((p, i) => ({p, i})).filter(({p}) => footprintSet.has(p.cell));
const beforeTreeConsistent = stateBefore.inRange.length === beforeNoFootprint.matureTrees;

// ---- 执行与归档 G3 相同的合法动作：拆除 #34，再在 (-6,-3) 建采集小屋 ----
const demo = api.execute({type: 'demolish', buildingId: 34});
const build = api.execute({type: 'build', building: 'gather', x: TARGET.x, z: TARGET.z, rot: TARGET.rot});
const actions = [
  {type: 'demolish', buildingId: 34, result: demo},
  {type: 'build', building: 'gather', ...TARGET, result: build},
];
let completion = null;
let buildingId = null, siteStatsAtPlacement = null, siteObstacles = [];
let initialObstacleIds = [];
const timeline = [];
let stateAtPlacement = null;
let prevIds = new Set();
let prevProgress = 0;
let prevObstacleIndex = null;
const removalLogStart = probe.removals.length;

if (build.ok && build.result?.buildingId != null) {
  buildingId = build.result.buildingId;
  const site = sim.buildings.find(b => b.id === buildingId);
  siteObstacles = (site.obstacles || []).map(o => ({kind: o.kind, id: o.id, progress: o.progress ?? 0}));
  initialObstacleIds = siteObstacles.filter(o => o.kind === 'tree').map(o => o.id);
  siteStatsAtPlacement = sim.forageRangeStats(site);
  stateAtPlacement = liveTreeState(TARGET);
  prevIds = new Set(stateAtPlacement.inRange); // 放置后占地格已被 grid.build 排除，与 B 口径一致
  prevObstacleIndex = site.obstacleIndex ?? 0;
  for (let sec = 0; sec < 180; sec++) {
    api.advance(1);
    const b = sim.buildings.find(q => q.id === buildingId);
    const stats = sim.forageRangeStats(b);
    const st = liveTreeState(TARGET);
    const removedNow = [...prevIds].filter(i => !st.inRange.includes(i));
    const addedNow = st.inRange.filter(i => !prevIds.has(i));
    if (removedNow.length || addedNow.length || b.progress >= 1 || b.progress !== prevProgress) {
      timeline.push({
        t: round(sim.gameTime), elapsed: round(sim.gameTime - t0),
        progress: round(b.progress, 3), stage: b.stage ?? null, obstacleIndex: b.obstacleIndex ?? 0,
        stats, removedFromLiveRange: removedNow.map(i => describeTreeIds([i])[0]),
        addedToLiveRange: addedNow.length ? describeTreeIds(addedNow) : undefined,
      });
    }
    prevIds = new Set(st.inRange);
    prevProgress = b.progress;
    if (b.progress >= 1) {
      completion = {
        t: round(sim.gameTime), elapsed: round(sim.gameTime - t0),
        stats, state: st.inRange.length,
        liveInRangeIds: st.inRange,
        obstacleIndex: b.obstacleIndex ?? 0, obstacleCount: b.obstacles?.length ?? 0,
        clearedWood: b.clearedWood ?? 0, materialsDelivered: b.materialsDelivered ?? null,
        clearedStone: b.clearedStone ?? 0,
      };
      break;
    }
  }
}

const endState = liveTreeState(TARGET);
const placementRange = stateAtPlacement ? stateAtPlacement.inRange : stateBefore.inRange;
const removedDuring = placementRange.filter(i => !endState.inRange.includes(i)); // 相对 B：不含已在 B 扣除的占地障碍树
const addedDuring = endState.inRange.filter(i => !placementRange.includes(i));
const removalLogs = probe.removals.slice(removalLogStart);
const removalLogById = new Map(removalLogs.map(r => [r.id, r]));
const classify = id => {
  const rec = sim.treeRecords[id];
  const p = rec ? {x: rec.x, z: rec.z, cell: rec.cell} : null;
  const inFoot = p ? footprintSet.has(p.cell) : false;
  const log = removalLogById.get(id);
  const frameText = log?.frames?.join(' ') || '';
  let cause = 'other';
  if (inFoot && initialObstacleIds.includes(id)) cause = 'siteClearingObstacle';
  else if (/lumberWork|forest/i.test(frameText)) cause = 'lumberWorkDuringConstruction';
  else if (/clearTree|clearingSite/.test(frameText)) cause = 'otherClearTree';
  else if (/plantedTree|sapling/i.test(frameText)) cause = 'regrowthReplace';
  return {id, ...(p || {}), inFootprint: inFoot, isSiteObstacle: initialObstacleIds.includes(id), cause, removedAt: log ? round(log.t) : null, removedElapsed: log ? round(log.t - t0) : null, frames: log?.frames || null};
};
const removedDetails = removedDuring.map(classify);
const byCause = {};
for (const r of removedDetails) byCause[r.cause] = (byCause[r.cause] || 0) + 1;
// 占地障碍树在放置时已从 B 的静态口径扣除，但物理上在施工清障阶段被移除；单独记录以证明清障真实发生。
const obstacleRemovedDetails = initialObstacleIds.map(id => classify(id)).filter(r => r.removedAt != null);

// 竣工后继续推进到 G3 观察期末（t0+1080），验证归档报告“竣工后 45 树/17 格/14.5”究竟对应哪个时点。
const postCompletionSamples = [];
let postEnd = null;
if (completion && buildingId != null) {
  const building = sim.buildings.find(q => q.id === buildingId);
  const targets = [t0 + 360, t0 + 720, t0 + 1080];
  let nextIdx = 0;
  let guard = 0;
  while (sim.gameTime < t0 + 1080 - 1e-6 && guard++ < 1300) {
    api.advance(1);
    while (nextIdx < targets.length && sim.gameTime >= targets[nextIdx] - 1e-6) {
      postCompletionSamples.push({t: round(sim.gameTime), elapsed: round(sim.gameTime - t0), yearIndex: nextIdx + 1, stats: sim.forageRangeStats(building), liveInRange: liveTreeState(TARGET).inRange.length, pop: sim.villagers.length});
      nextIdx++;
    }
  }
  postEnd = {t: round(sim.gameTime), elapsed: round(sim.gameTime - t0), stats: sim.forageRangeStats(building), liveInRange: liveTreeState(TARGET).inRange.length, pop: sim.villagers.length};
}

const report = {
  kind: 'frosthold-gather-capacity-diagnose',
  generatedAt: new Date().toISOString(),
  repo: REPO,
  source: {save: path.basename(SAVE), seed: 2027, t0: round(t0), target: TARGET, radius: GATHER_RADIUS},
  preview: {
    A_beforePlacement_noFootprint: beforeNoFootprint,
    B_afterFootprintDeduction_explain: previewWithFootprint,
    explainPlacementBlockReason: explainBefore.building.placementBlockReason || '',
    footprintCells: footprintCells.map(t => [t.x, t.z]),
    footprintCellCount: footprintCells.length,
    liveTreesInFootprintBeforePlacement: describeTreeIds(liveInFootprintBefore),
    allTreeRecordsInFootprintBeforePlacement: allRecordsInFootprint.map(({p, i}) => ({id: i, x: p.x, z: p.z, cell: p.cell, state: p.state ?? null, removed: sim.removedTrees.has(i)})),
    liveTreeCountCheck: {replicatedLiveInRange: stateBefore.inRange.length, forageRangeStatsMatureTrees: beforeNoFootprint.matureTrees, consistent: beforeTreeConsistent},
    A_to_B_delta: delta(beforeNoFootprint, previewWithFootprint),
  },
  placement: {
    actions,
    buildingId,
    siteObstaclesAtPlacement: siteObstacles,
    siteObstacleTreeIds: initialObstacleIds,
    siteStatsAtPlacement,
    B_to_placement_delta: siteStatsAtPlacement ? delta(previewWithFootprint, siteStatsAtPlacement) : null,
  },
  completion,
  C_to_B_delta: completion ? delta(previewWithFootprint, completion.stats) : null,
  postCompletion: {samplesAtYearEnds: postCompletionSamples, endAfter3Years: postEnd, endVsCompletion: postEnd && completion ? delta(completion.stats, postEnd.stats) : null},
  constructionPeriod: {
    removedTreesInRange: removedDuring.length,
    addedTreesInRange: addedDuring.length,
    removedByCause: byCause,
    removedDetails,
    initialSiteObstacleTreeIds: initialObstacleIds,
    initialObstacleRemoval: obstacleRemovedDetails,
    allRemoveInstanceCallsDuringWindow: removalLogs.length,
    clearForestCellsCallsDuringWindow: probe.clearCalls.slice(removalLogStart).length,
    addedTreeDetails: addedDuring.length ? describeTreeIds(addedDuring) : [],
  },
  timeline,
  notes: [
    'A = 放置前同一模拟时刻 forageRangeStats({x,z})，不扣任何占地；B = api.explain({building:"gather",...}).building.forage，静态扣除占地格；C = 竣工当秒实际 forageRangeStats(building)。',
    'B→C 差异来自施工窗口内真实森林变化；施工清障障碍树与期间其他采伐按 removeTreeInstance 调用栈/障碍列表区分。占地障碍树在放置时已从 B 扣除，因此不计入 B→C 的活树差，只单列其物理移除时间。',
    '季节容量受每格 cap 影响，成熟树减少数量与容量下降不是 1:1 线性关系。',
    '归档 G3 的 gatherBuildingsEnd 是 3 年观察期末状态，不是竣工当秒状态；postCompletion 给出竣工→3 年期末的恢复/继续采伐变化。'
  ],
};
function round(v, n = 3) { return Number.isFinite(v) ? Number(v.toFixed(n)) : v; }
function delta(a, b) {
  if (!a || !b) return null;
  return {forestCells: b.forestCells - a.forestCells, matureTrees: b.matureTrees - a.matureTrees, seasonCapacity: round(b.seasonCapacity - a.seasonCapacity), seasonUsed: round(b.seasonUsed - a.seasonUsed), seasonRemaining: round(b.seasonRemaining - a.seasonRemaining)};
}
fs.mkdirSync(path.dirname(OUT), {recursive: true});
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  out: OUT,
  A: beforeNoFootprint, B: previewWithFootprint, placement: siteStatsAtPlacement, C: completion?.stats, completion: completion && {t: completion.t, elapsed: completion.elapsed, obstacleIndex: completion.obstacleIndex, clearedWood: completion.clearedWood},
  deltas: {AtoB: report.preview.A_to_B_delta, BtoC: report.C_to_B_delta, CtoEnd: report.postCompletion.endVsCompletion},
  postCompletion: {samples: postCompletionSamples.map(s => ({yearIndex: s.yearIndex, stats: s.stats, liveInRange: s.liveInRange})), end: postEnd},
  removedDuring: removedDuring.length, byCause, obstacleIds: initialObstacleIds,
  initialObstacleRemoval: obstacleRemovedDetails.map(r => ({id: r.id, cause: r.cause, t: r.removedElapsed})),
  liveCheck: report.preview.liveTreeCountCheck,
}, null, 2));
