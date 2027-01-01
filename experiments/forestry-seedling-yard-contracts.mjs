// 育苗护林小屋（6→8 人工树位）结构契约探针（研究脚本，不改生产规则/不修改构建产物）
// 运行：node build.mjs && node experiments/forestry-seedling-yard-contracts.mjs
// 通过内存 sourcePatch 把 MANAGED_FOREST_SLOT_CAP 从 6 改成 8（仅模拟），检查：
//   1) 新增第 7/8 树位的种植规则与落点；
//   2) 两座护林小屋覆盖重叠时，每格树位上限的语义与受影响范围；
//   3) 拆除建筑时已有树木/树苗/树桩不消失；
//   4) 8 树位存档的保存/读取，以及降回 6 上限读取时的兼容行为。
import assert from 'node:assert/strict';
import { bootGame } from './game-api.mjs';

const seed = 37;
const EXPOSE = `p2.__exp={managedForestSlotCap,plantedTreeSlot,forestLand,forestRange,forestTask,forestryCandidates,forestryPlan,treeCapacity,serializeTreeRecords,treeStateOf,removeTreeInstance,clearForestCells};`;
function capPatch(slotCap) {
  return src => {
    const line = 'const MANAGED_FOREST_SLOT_CAP=6;';
    if (!src.includes(line)) throw new Error('slot cap anchor missing');
    return src.replace(line, `const MANAGED_FOREST_SLOT_CAP=${slotCap};`);
  };
}
function bootWithCap(slotCap, extra = {}) {
  return bootGame(seed, { ...extra, sourcePatch: extra.sourcePatch ? src => capPatch(slotCap)(extra.sourcePatch(src)) : capPatch(slotCap), experimentPatch: EXPOSE });
}
function coverage(sim, b) {
  const cells = [];
  for (const t of sim.grid) {
    const cell = t.z * 22 + t.x;
    if (!sim.p2.__exp.forestLand(t)) continue;
    if (Math.hypot(t.wx - b.x, t.wz - b.z) < 4.8) cells.push(cell);
  }
  return new Set(cells);
}
function bestSite(sim, api, predicates) {
  for (const [x, z] of api.sites('lumber', 800)) {
    const fp = sim.footprintCells('lumber', x, z, 0);
    if (fp.some(t => !t || t.build || t.road || t.type === 'water' || t.type === 'rock')) continue;
    if (predicates && !predicates(x, z, fp)) continue;
    return [x, z];
  }
  return null;
}

// ---------- A) 7/8 新树位种植规则与落点 ----------
{
  const { sim, api } = bootWithCap(8);
  const [x, z] = bestSite(sim, api, (x, z) => sim.grid.some(t => !t.build && !t.road && t.type !== 'water' && t.type !== 'rock' && Math.hypot(t.wx - x, t.wz - z) < 4.0));
  assert.ok([x, z].length === 2, 'need legal lumber site');
  sim.seedBuild('lumber', x, z);
  const lumber = sim.buildings.at(-1);
  const exp = sim.p2.__exp;
  assert.equal(exp.managedForestSlotCap(), 8);
  assert.equal(exp.treeCapacity, Math.max(sim.treeRecords.length + sim.grid.length, sim.grid.length * 8) || exp.treeCapacity);
  // 找一块当前无树、可达、非建筑/道路的草地格（在护林半径内）
  const cell = sim.grid.find(t => {
    if (t.type !== 'grass' || t.build || t.road || t.roadSite) return false;
    const cellId = t.z * 22 + t.x;
    if (exp.forestLand(t) !== true) return false;
    if (Math.hypot(t.wx - lumber.x, t.wz - lumber.z) >= 4.8) return false;
    const fp = sim.footprintCells('lumber', x, z, 0).map(c => c.z * 22 + c.x);
    if (fp.includes(cellId)) return false;
    return !sim.treeRecords.some(p => p.cell === cellId);
  });
  assert.ok(cell, 'empty forest cell in range');
  const cellId = cell.z * 22 + cell.x;
  const ids = [], positions = [];
  for (let i = 0; i < 8; i++) {
    const id = exp.plantedTreeSlot(cellId, 'oak');
    assert.ok(Number.isInteger(id), `第 ${i + 1} 个树位应可种`);
    ids.push(id);
    const rec = sim.treeRecords[id];
    assert.equal(rec.cell, cellId);
    assert.equal(rec.state, 'sapling');
    assert.equal(rec.planted, true);
    assert.equal(rec.growLeft, 6);
    positions.push([rec.x, rec.z]);
  }
  assert.equal(new Set(ids).size, 8, '8 个树位各自独立记录');
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
    assert.ok(Math.hypot(positions[i][0] - positions[j][0], positions[i][1] - positions[j][1]) > 1e-6, `第 ${i + 1} 与 ${j + 1} 树位不重合`);
  }
  assert.equal(exp.plantedTreeSlot(cellId, 'oak'), null, '第 9 个树位被上限拦截');
  // 树苗占用计数：8 个 sapling 都算 occupied，forestTask 拒绝再排空地补种
  const occ = sim.treeRecords.filter(p => p.cell === cellId && exp.treeStateOf(p) !== 'removed').length;
  assert.equal(occ, 8);
  assert.equal(exp.forestTask(lumber, ~cellId), '');
  // 建筑格/道路格/堆场中心不可种
  const fpCell = sim.footprintCells('lumber', x, z, 0)[0];
  assert.equal(exp.plantedTreeSlot(fpCell.z * 22 + fpCell.x, 'oak'), null);
  assert.equal(sim.treeRecords.filter(p => p.cell === cellId && exp.treeStateOf(p) !== 'removed').length, 8);
  // removed 记录复用：找一棵可采伐的天然成熟树，移除后在同一格补种应复用原 id/位置而不是新增记录
  const natural = sim.treeRecords.find(p => exp.treeStateOf(p) === 'mature' && exp.forestLand(sim.grid[p.cell]));
  assert.ok(natural, '有天然成熟树可测试 removed 复用');
  const before = natural, oldX = before.x, oldZ = before.z, oldCell = before.cell;
  assert.equal(sim.removeTreeInstance(before.id), true);
  assert.equal(before.state, 'removed');
  const totalBefore = sim.treeRecords.length;
  const reused = exp.plantedTreeSlot(oldCell, 'oak');
  assert.equal(reused, before.id, 'removed 记录优先复用，不新增槽位');
  assert.equal(sim.treeRecords[reused].x, oldX);
  assert.equal(sim.treeRecords[reused].z, oldZ);
  assert.equal(sim.treeRecords.length, totalBefore);

  // 对照：cap6 时第 7 个树位被拦截
  const cap6 = bootWithCap(6);
  const [x6, z6] = bestSite(cap6.sim, cap6.api);
  cap6.sim.seedBuild('lumber', x6, z6);
  const cell6 = cap6.sim.grid.find(t => t.type === 'grass' && !t.build && !t.road && !t.roadSite && Math.hypot(t.wx - x6, t.wz - z6) < 4.0 && !cap6.sim.treeRecords.some(p => p.cell === t.z * 22 + t.x));
  assert.ok(cell6);
  for (let i = 0; i < 6; i++) assert.ok(Number.isInteger(cap6.sim.p2.__exp.plantedTreeSlot(cell6.z * 22 + cell6.x, 'oak')));
  assert.equal(cap6.sim.p2.__exp.plantedTreeSlot(cell6.z * 22 + cell6.x, 'oak'), null);
  console.log('A planting rules: ok', { ids, positions: positions.map(p => p.map(v => Math.round((v - Math.floor(v) - .5) * 100) / 100)) });
}

// ---------- B) 两座护林小屋覆盖重叠：共享林格占比与规则含义 ----------
{
  const { sim, api } = bootWithCap(8);
  const siteA = bestSite(sim, api, (x, z) => {
    let n = 0; for (const t of sim.grid) if (!t.build && !t.road && t.type !== 'water' && t.type !== 'rock' && Math.hypot(t.wx - x, t.wz - z) < 4.4) n++;
    return n >= 12;
  });
  assert.ok(siteA);
  sim.seedBuild('lumber', siteA[0], siteA[1]);
  const A = sim.buildings.at(-1);
  const covA = coverage(sim, A);
  // 找与 A 有最大共享林格的第二座合法护林小屋
  let best = null, bestSet = null;
  for (const [x, z] of api.sites('lumber', 1200)) {
    if (Math.hypot(x - A.x, z - A.z) > 8.5 || Math.hypot(x - A.x, z - A.z) < 1) continue;
    const fp = sim.footprintCells('lumber', x, z, 0);
    if (fp.some(t => !t || t.build || t.road || t.type === 'water' || t.type === 'rock')) continue;
    const fake = { x, z };
    const covB = coverage(sim, fake);
    let shared = 0; for (const c of covB) if (covA.has(c)) shared++;
    if (!best || shared > best.shared) best = { x, z, shared, covB, dist: Math.hypot(x - A.x, z - A.z) };
  }
  assert.ok(best);
  sim.seedBuild('lumber', best.x, best.z);
  const B = sim.buildings.at(-1);
  const covB = coverage(sim, B);
  let shared = 0; for (const c of covB) if (covA.has(c)) shared++;
  const union = new Set([...covA, ...covB]).size;
  assert.ok(shared > 0, '两座护林小屋存在重叠林格');
  console.log('B overlap coverage: ok', { cellsA: covA.size, cellsB: covB.size, hutDistance: Math.round(best.dist * 10) / 10, shared, union, sharedPctOfA: Math.round(1000 * shared / covA.size) / 10, sharedPctOfB: Math.round(1000 * shared / covB.size) / 10,
    note: '当前每格占用量是全村格级计数；若升级改为每楼上限，共享格需明确用 max(覆盖楼上限) 还是仅升级楼独占' });
}

// ---------- C) 拆除建筑：已有树木/树苗/树桩全部保留 ----------
{
  const { sim, api } = bootWithCap(8);
  const site = bestSite(sim, api, (x, z) => sim.grid.some(t => !t.build && !t.road && t.type !== 'water' && t.type !== 'rock' && Math.hypot(t.wx - x, t.wz - z) < 3.5));
  const [x, z] = site;
  sim.seedBuild('lumber', x, z);
  const lumber = sim.buildings.at(-1);
  const exp = sim.p2.__exp;
  const cell = sim.grid.find(t => t.type === 'grass' && !t.build && !t.road && !t.roadSite && Math.hypot(t.wx - x, t.wz - z) < 3.8 && !sim.treeRecords.some(p => p.cell === t.z * 22 + t.x));
  const cellId = cell.z * 22 + cell.x;
  // 在该格造出 6 棵（含 sapling + mature）：直接复用 plantedTreeSlot 后把其中一棵树苗推进为 mature，另一棵成为 stump
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(exp.plantedTreeSlot(cellId, 'oak'));
  ids.push(exp.plantedTreeSlot(cellId, 'oak'), exp.plantedTreeSlot(cellId, 'oak'));
  // 将一棵树苗推进为成熟，再用真实采伐入口移除并转树桩
  const matId = ids[0];
  sim.saplingIds.delete(matId); sim.removedTrees.delete(matId); sim.treeRecords[matId].state = 'mature';
  assert.equal(sim.removeTreeInstance(matId), true);
  sim.stumps.add(matId);
  const before = JSON.stringify(sim.p2.__exp.serializeTreeRecords());
  const countBefore = sim.treeRecords.length;
  const stateBefore = ids.map(id => exp.treeStateOf(sim.treeRecords[id]));
  assert.ok(stateBefore.includes('stump') && stateBefore.includes('sapling'));
  const r = api.execute({ type: 'demolish', buildingId: lumber.id });
  assert.ok(r.ok, 'dismantle lumber ok');
  assert.equal(sim.buildings.some(b => b.type === 'lumber'), false);
  assert.equal(JSON.stringify(sim.p2.__exp.serializeTreeRecords()), before, '拆除后树木记录不变');
  assert.equal(sim.treeRecords.length, countBefore);
  assert.equal(ids.map(id => exp.treeStateOf(sim.treeRecords[id])).join(','), stateBefore.join(','));
  // 拆除后的建筑格变回可种地（如果地形是 grass/forest 且非道路）
  const fpAfter = sim.footprintCells('lumber', x, z, 0);
  assert.ok(fpAfter.every(t => !t.build));
  // 重新造一座护林小屋不应清掉周边已有树；若建在有树格上，建前会清掉该格树（既有行为）
  console.log('C demolish keeps trees: ok', { treesBefore: countBefore, treesAfter: sim.treeRecords.length, states: stateBefore });
}

// ---------- D) 8 树位存档：保存/读取一致；降回 cap6 读取不丢记录但新空地受 cap6 限制 ----------
{
  const { sim, api } = bootWithCap(8);
  const [x, z] = bestSite(sim, api, (x, z) => sim.grid.some(t => t.type === 'grass' && !t.build && !t.road && Math.hypot(t.wx - x, t.wz - z) < 3.8));
  sim.seedBuild('lumber', x, z);
  const exp = sim.p2.__exp;
  const cell = sim.grid.find(t => t.type === 'grass' && !t.build && !t.road && !t.roadSite && Math.hypot(t.wx - x, t.wz - z) < 3.8 && !sim.treeRecords.some(p => p.cell === t.z * 22 + t.x));
  const cellId = cell.z * 22 + cell.x;
  for (let i = 0; i < 8; i++) exp.plantedTreeSlot(cellId, i % 2 ? 'pine' : 'oak');
  const recBefore = sim.p2.__exp.serializeTreeRecords();
  assert.ok(sim.save(), 'save ok');
  const raw = sim.savedRaw;
  const loaded8 = bootWithCap(8, { nativeRaw: raw });
  const recAfter = loaded8.sim.p2.__exp.serializeTreeRecords();
  assert.equal(recAfter.length, recBefore.length);
  assert.equal(recAfter.filter(p => p.cell === cellId).length, 8);
  assert.equal(recAfter.filter(p => p.cell === cellId).every(p => p.state === 'sapling'), true);
  // cap6 客户端读取同一份 8 树位存档
  const loaded6 = bootWithCap(6, { nativeRaw: raw });
  assert.equal(loaded6.sim.treeRecords.filter(p => p.cell === cellId).length, 8, '降级读取不删除已有 8 树位记录');
  assert.equal(loaded6.sim.p2.__exp.managedForestSlotCap(), 6);
  // 第 9 个仍被拦截（cap6 下 occupancy 8>=6）
  assert.equal(loaded6.sim.p2.__exp.plantedTreeSlot(cellId, 'oak'), null);
  console.log('D save/load 8 slots: ok', { trees: recAfter.length, cellSlots: recAfter.filter(p => p.cell === cellId).length, cap6LoadKeeps: 8 });
}

console.log('seedling yard contracts passed');
