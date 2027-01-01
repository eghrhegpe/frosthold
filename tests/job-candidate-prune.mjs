// R4：首次派工候选共享事实/工位空间索引的新旧实现对拍。
// 默认启用 p2.jobPrune；setDisabled(true) 后 assignProduction 回到原始
// productionQueue -> buildingApproach/siteApproach/workSpots 路径。
// 比较最终分配、路径、workers、床位/岗位、tried、retryAt 与 lastBlockReason。
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS', name); }
  catch (e) { console.error('FAIL', name, e?.stack || e); process.exitCode = 1; }
}

function fresh(seed = 4401, options = {}) {
  const h = bootGame(seed, {challenge: false, tutorial: false, historicalFrontierFixture: true, ...options});
  return {sim: h.sim, api: h.api};
}
function releaseAll(sim) {
  for (const w of sim.villagers) sim.releaseVillager(w);
}
function firstWalkableCell(sim, b, purpose = 'worker') {
  return sim.buildingAccessCells(b, purpose)
    .find(c => sim.walkBlockReason(c.gx, c.gz) === '');
}
function placeVillagerAt(sim, v, c) {
  const p = c || {x: (sim.buildings?.at?.(-1)?.x ?? 0) + 0.5, z: (sim.buildings?.at?.(-1)?.z ?? 0) + 0.5};
  v.x = p.x; v.z = p.z; v.tx = p.x; v.tz = p.z;
  v.path = []; v.state = 'idle'; v.job = null; v.bed = null;
  v.post = null; v.farmPost = null; v.retryAt = 0;
}
function seedMill(sim, api) {
  const bakerySpot = api.sites('bakery', 1)[0];
  assert.ok(bakerySpot, '需要 bakery 合法选址');
  sim.seedBuild('bakery', bakerySpot[0], bakerySpot[1]);
  const bakery = sim.buildings.filter(x => x.type === 'bakery').at(-1);
  bakery.progress = 1; bakery.active = true; bakery.staffLimit = 0;
  sim.resources.flour = 0;
  const keptLots = sim.groundLots.filter(l => l.kind !== 'flour' && l.foodKind !== 'flour');
  sim.groundLots.length = 0;
  sim.groundLots.push(...keptLots);

  const spot = api.sites('mill', 1)[0];
  assert.ok(spot, '需要 mill 合法选址');
  sim.seedBuild('mill', spot[0], spot[1]);
  const b = sim.buildings.filter(x => x.type === 'mill').at(-1);
  b.progress = 1; b.active = true; b.staffLimit = 10; b.millGrain = 100;
  return b;
}
function snapshot(sim, v, b, tried, result) {
  const path = (v.path || []).map(p => ({x: +p.x.toFixed(6), z: +p.z.toFixed(6)}));
  return {
    result,
    gameTime: +sim.gameTime.toFixed(6),
    v: {
      x: +v.x.toFixed(6), z: +v.z.toFixed(6), tx: +(v.tx ?? 0).toFixed(6), tz: +(v.tz ?? 0).toFixed(6),
      state: v.state, path, jobId: v.job?.id ?? null, bed: v.bed ?? null,
      postId: v.post?.id ?? null, farmPostId: v.farmPost?.id ?? null,
      retryAt: +(v.retryAt || 0).toFixed(6), lastBlockReason: v.lastBlockReason ?? null,
      treeId: v.treeId ?? null, planting: v.planting ?? null,
      interrupt: v.lastInterrupt ? {reason: v.lastInterrupt.reason, time: +v.lastInterrupt.time.toFixed(6)} : null
    },
    workers: (b.workers || []).map(w => (w && typeof w === 'object' ? w.id : w)),
    tried: [...(tried || [])].map(j => j.id).sort((a, z) => a - z),
    building: {
      id: b.id, progress: b.progress, active: b.active, staffLimit: b.staffLimit,
      millGrain: b.millGrain, workersLength: (b.workers || []).length,
      inputs: b.inputs ? JSON.parse(JSON.stringify(b.inputs)) : null
    }
  };
}
function runPair(name, setup, options = {}) {
  const oldWorld = fresh(4401);
  const newWorld = fresh(4401);
  const oldCtx = setup(oldWorld.sim, oldWorld.api);
  const newCtx = setup(newWorld.sim, newWorld.api);
  assert.equal(oldCtx.v.id, newCtx.v.id, `${name}: 两个世界的居民 id 必须一致`);
  assert.equal(oldCtx.b.id, newCtx.b.id, `${name}: 两个世界的建筑 id 必须一致`);

  oldWorld.sim.p2.jobPrune.setDisabled(true);
  newWorld.sim.p2.jobPrune.setDisabled(false);
  oldWorld.sim.p2.reachability.setPruneDisabled(false);
  newWorld.sim.p2.reachability.setPruneDisabled(false);
  oldWorld.sim.p2.jobPrune.resetStats();
  newWorld.sim.p2.jobPrune.resetStats();

  const oldTried = oldCtx.tried || new Set();
  const newTried = newCtx.tried || new Set();
  const oldResult = oldWorld.sim.assignProduction(
    oldCtx.v, oldCtx.region ?? [oldCtx.b], !!oldCtx.recall, oldTried);
  const newResult = newWorld.sim.assignProduction(
    newCtx.v, newCtx.region ?? [newCtx.b], !!newCtx.recall, newTried);

  const oldSnap = snapshot(oldWorld.sim, oldCtx.v, oldCtx.b, oldTried, oldResult);
  const newSnap = snapshot(newWorld.sim, newCtx.v, newCtx.b, newTried, newResult);
  const newJson = JSON.stringify(newSnap);
  const oldJson = JSON.stringify(oldSnap);
  if (newJson !== oldJson) {
    console.error('SNAPDIFF', name, '\nNEW', newJson, '\nOLD', oldJson);
  }
  assert.equal(newJson, oldJson, `${name}: 新旧派工最终状态不一致`);
  if (options.expectPruned) {
    const stats = newWorld.sim.p2.jobPrune.stats();
    assert.ok(stats.calls > 0, `${name}: 应经过 R4 共享入口剪枝路径`);
  }
  if (options.expectStationSkip) {
    const stats = newWorld.sim.p2.jobPrune.stats();
    assert.ok(stats.stationBlocked > 0, `${name}: 应统计到工位占用跳过`);
  }
  return {oldSnap, newSnap, stats: newWorld.sim.p2.jobPrune.stats()};
}

test('mill 可达且工位空闲：成功派工与路径逐点一致', () => {
  runPair('success', (sim, api) => {
    releaseAll(sim);
    const b = seedMill(sim, api);
    const v = sim.villagers[0];
    const c = firstWalkableCell(sim, b);
    assert.ok(c);
    placeVillagerAt(sim, v, c);
    return {v, b};
  }, {expectPruned: true});
});

test('全部入口被其他居民占用：失败、tried、retryAt 与 lastBlockReason 一致', () => {
  const {stats} = runPair('occupied', (sim, api) => {
    releaseAll(sim);
    const b = seedMill(sim, api);
    const v = sim.villagers[0];
    const cells = sim.buildingAccessCells(b, 'worker').filter(c => sim.walkBlockReason(c.gx, c.gz) === '');
    assert.ok(cells.length);
    for (const c of cells) {
      const w = sim.spawnVillager();
      w.state = 'working'; w.job = b; w.x = c.x; w.z = c.z; w.path = [];
    }
    const start = cells[0];
    placeVillagerAt(sim, v, start);
    return {v, b};
  }, {expectPruned: true, expectStationSkip: true});
  assert.ok(stats.earlyNull > 0 || stats.stationRejected > 0);
});

test('岗位满员：productionQueue 不产生 job，因此不设置 retryAt', () => {
  runPair('full', (sim, api) => {
    releaseAll(sim);
    const b = seedMill(sim, api);
    b.staffLimit = 3;
    b.workers = [1, 2, 3].map(id => ({id, job: b, state: 'working', x: b.x, z: b.z}));
    const v = sim.villagers[0];
    placeVillagerAt(sim, v, firstWalkableCell(sim, b));
    return {v, b};
  });
});

test('建筑暂停/停产：候选板为空且无重试副作用', () => {
  runPair('paused', (sim, api) => {
    releaseAll(sim);
    const b = seedMill(sim, api);
    b.active = false;
    const v = sim.villagers[0];
    placeVillagerAt(sim, v, firstWalkableCell(sim, b));
    return {v, b};
  });
});

test('缺料：woodcutter 输入不足时候选板为空', () => {
  runPair('missing-input', (sim, api) => {
    releaseAll(sim);
    const spot = api.sites('woodcutter', 1)[0];
    assert.ok(spot);
    sim.seedBuild('woodcutter', spot[0], spot[1]);
    const b = sim.buildings.filter(x => x.type === 'woodcutter').at(-1);
    b.progress = 1; b.active = true; b.staffLimit = 2;
    b.inputs = {wood: 0};
    sim.resources.wood = 0;
    const v = sim.villagers[0];
    placeVillagerAt(sim, v, firstWalkableCell(sim, b));
    return {v, b};
  });
});

test('跨水墙分量：候选在另一分量时新旧都返回 null 并保留 retry', () => {
  runPair('component-wall', (sim, api) => {
    releaseAll(sim);
    const b = seedMill(sim, api);
    const W = sim.GRID_W, H = sim.GRID_H;
    const dir = b.x > W / 2 ? -1 : 1;
    let wallX = -1;
    for (let x = 2; x < W - 2; x++) {
      if (dir > 0 && x >= b.x - 3) break;
      if (dir < 0 && x <= b.x + 3) continue;
      if ([...Array(H)].every((_, z) => !sim.grid[z * W + x]?.build)) { wallX = x; break; }
    }
    assert.ok(wallX >= 0);
    for (let z = 0; z < H; z++) {
      const t = sim.grid[z * W + wallX];
      t.type = 'water'; t.bridge = false; t.build = null;
    }
    sim.invalidateWalkConnectivity('test-r4-wall');
    const v = sim.villagers[0];
    const zc = Math.floor(H / 2);
    const leftX = wallX + dir * -1;
    const cell = sim.grid[zc * W + leftX];
    v.x = cell.wx; v.z = cell.wz; v.tx = cell.wx; v.tz = cell.wz;
    v.state = 'idle'; v.path = []; v.retryAt = 0;
    return {v, b};
  }, {expectPruned: true});
});

test('recall 时 v 自身工位被豁免：中断/释放/重新派工与旧实现一致', () => {
  runPair('self-exempt-recall', (sim, api) => {
    releaseAll(sim);
    const b = seedMill(sim, api);
    const v = sim.villagers[0];
    const c = firstWalkableCell(sim, b);
    assert.ok(c);
    v.x = c.x; v.z = c.z; v.tx = c.x; v.tz = c.z;
    v.state = 'working'; v.job = b; v.path = []; v.bed = null;
    b.workers = [v];
    return {v, b, recall: true};
  });
});

test('tried/skip 集合：已尝试岗位不进入队列，不补写 retry', () => {
  runPair('tried-skip', (sim, api) => {
    releaseAll(sim);
    const b = seedMill(sim, api);
    const v = sim.villagers[0];
    placeVillagerAt(sim, v, firstWalkableCell(sim, b));
    const tried = new Set([b]);
    return {v, b, tried};
  });
});

test('fixedPosts：非本岗 lumber 候选被固定岗位过滤，新旧状态一致', () => {
  runPair('fixed-posts', (sim, api) => {
    releaseAll(sim);
    sim.scenario.policies.labor.fixedPosts = true;
    assert.equal(api.execute({type: 'setWorkOption', key: 'posts', enabled: true}).ok, true);
    const spot = api.sites('lumber', 1)[0];
    assert.ok(spot);
    sim.seedBuild('lumber', spot[0], spot[1]);
    const b = sim.buildings.filter(x => x.type === 'lumber').at(-1);
    b.progress = 1; b.active = true; b.staffLimit = 3;
    const other = {id: 999001, type: 'lumber', x: b.x + 10, z: b.z, progress: 1};
    const v = sim.villagers[0];
    v.post = other; v.farmPost = null; v.state = 'idle'; v.path = [];
    return {v, b};
  });
});

test('autoFarm：farmPost 属于另一田区时岗位被过滤', () => {
  runPair('auto-farm-post', (sim, api) => {
    releaseAll(sim);
    sim.resources.autoFarm = true;
    const spot = api.sites('farm', 1)[0] || api.sites('plot', 1)[0];
    assert.ok(spot);
    sim.seedBuild('farm', spot[0], spot[1]);
    const b = sim.buildings.filter(x => x.type === 'farm').at(-1);
    b.progress = 1; b.active = true; b.staffLimit = 4; b.region = null;
    const otherFarm = {id: 999002, type: 'farm', region: null, x: b.x + 20, z: b.z};
    const v = sim.villagers[0];
    v.farmPost = otherFarm; v.state = 'idle'; v.path = [];
    return {v, b};
  });
});

test('拓扑序列：水墙→桥→拆桥→读档，每一步新旧派工对拍', () => {
  for (const phase of ['wall', 'bridge', 'removed', 'loaded']) {
    runPair(`topology-${phase}`, (sim, api) => {
      releaseAll(sim);
      const b = seedMill(sim, api);
      const W = sim.GRID_W, H = sim.GRID_H;
      const dir = b.x > W / 2 ? -1 : 1;
      let wallX = -1;
      for (let x = 2; x < W - 2; x++) {
        if (dir > 0 && x >= b.x - 3) break;
        if (dir < 0 && x <= b.x + 3) continue;
        if ([...Array(H)].every((_, z) => !sim.grid[z * W + x]?.build)) { wallX = x; break; }
      }
      assert.ok(wallX >= 0);
      const zc = Math.floor(H / 2);
      for (let z = 0; z < H; z++) {
        const t = sim.grid[z * W + wallX];
        t.type = 'water'; t.bridge = false; t.build = null;
      }
      sim.invalidateWalkConnectivity('test-r4-sequence-wall');
      const wall = sim.grid[zc * W + wallX];
      if (phase === 'bridge' || phase === 'removed' || phase === 'loaded') {
        sim.finishRoadTile(wall);
      }
      if (phase === 'removed' || phase === 'loaded') {
        sim.removeRoadTile(wall, {refund: false});
      }
      let loadedV = null;
      if (phase === 'loaded') {
        sim.save();
        assert.equal(sim.load(), true);
        const reloadedB = sim.buildings.find(x => x.id === b.id);
        const reloadedV = sim.villagers.find(w => w.id === sim.villagers[0].id);
        assert.ok(reloadedB && reloadedV);
        Object.assign(b, reloadedB);
        loadedV = reloadedV;
      }
      const v = loadedV || sim.villagers[0];
      const leftX = wallX - dir;
      const cell = sim.grid[zc * W + leftX];
      v.x = cell.wx; v.z = cell.wz; v.tx = cell.wx; v.tz = cell.wz;
      v.state = 'idle'; v.path = []; v.retryAt = 0;
      return {v, b};
    });
  }
});

test('R4 开关统计：默认新路径有调用，关闭后 legacy 计数增加', () => {
  const {sim, api} = fresh();
  releaseAll(sim);
  const b = seedMill(sim, api);
  const v = sim.villagers[0];
  placeVillagerAt(sim, v, firstWalkableCell(sim, b));
  sim.p2.jobPrune.setDisabled(false);
  sim.p2.jobPrune.resetStats();
  sim.assignProduction(v, [b], false, new Set());
  assert.ok(sim.p2.jobPrune.stats().calls > 0);

  const {sim: oldSim, api: oldApi} = fresh();
  releaseAll(oldSim);
  const oldB = seedMill(oldSim, oldApi);
  const oldV = oldSim.villagers[0];
  placeVillagerAt(oldSim, oldV, firstWalkableCell(oldSim, oldB));
  oldSim.p2.jobPrune.setDisabled(true);
  oldSim.p2.jobPrune.resetStats();
  oldSim.assignProduction(oldV, [oldB], false, new Set());
  assert.ok(oldSim.p2.jobPrune.stats().legacyCalls > 0);
});

console.log(`JOB CANDIDATE PRUNE ${passed} tests passed`);
