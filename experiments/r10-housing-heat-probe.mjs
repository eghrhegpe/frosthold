// R10-E 最小实现验证：按已入住住宅供暖 + 石基保温 + 建造扣费/床位。
// 复用 experiments/balance/sim.mjs 的 VM（真实 stepWorld / placeBuilding），不跑长矩阵。
// 运行：node experiments/r10-housing-heat-probe.mjs（需先 node build.mjs）
import { boot, setup } from './balance/sim.mjs';

let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures++;
}
const approx = (a, b, tol = 0.03) => Math.abs(a - b) <= b * tol + 1e-9;

function fresh(n = 3) {
  const s = boot({});
  setup(s, { scene: 'fixed', n });
  s.raid = Infinity;
  s.pop = Infinity;
  s.resources.food = 1e6;
  s.resources.firewood = 1e6;
  // 清空所有预建住宅的入住账，由用例精确布置。
  for (const b of s.buildings) if (['house', 'hall', 'dorm'].includes(b.type)) b.occupants = 0;
  return s;
}
function setPop(s, n) { s.villagers.length = n; }
function firstHouse(s) { return s.buildings.find(b => b.type === 'house' && b.progress === 1); }

async function advanceToWinter(s) {
  let guard = 0;
  while (s.season !== 3 && guard++ < 20000) s.stepWorld(0.05);
  if (s.season !== 3) throw new Error('未能进入冬季');
}
async function runWinter(s, seconds = 90) {
  const before = s.resources.firewood;
  let t = 0;
  while (s.season === 3 && t < seconds + 2) { s.stepWorld(0.05); t += 0.05; }
  return { used: before - s.resources.firewood, t };
}

console.log('# R10-E 住宅供暖最小验证\n');

// ── 1. 公式直算（p2.housingHeat.rate）─────────────────────────────
{
  const s = fresh(3);
  const h = firstHouse(s);
  setPop(s, 0);
  check('空屋+无人：热耗 0', s.p2.housingHeat.rate() === 0);

  setPop(s, 1); h.occupants = 1;
  check('单人住整栋木屋：按整栋热负荷 0.036/s（3.24/冬，合住可分摊）', approx(s.p2.housingHeat.rate(), 0.036), `rate=${s.p2.housingHeat.rate()}`);

  h.occupants = 3;
  check('满住木屋：0.036/s（3.24/冬）', approx(s.p2.housingHeat.rate(), 0.036), `rate=${s.p2.housingHeat.rate()}`);

  h.stone = true;
  check('满住石屋：0.0216/s（约省40%，1.944/冬）', approx(s.p2.housingHeat.rate(), 0.0216), `rate=${s.p2.housingHeat.rate()}`);
  check('石屋系数=0.6', s.p2.housingHeat.factor(h) === 0.6);

  h.stone = false;
  const hall = s.buildings.find(b => b.type === 'hall');
  hall.occupants = 5; h.occupants = 0; setPop(s, 5);
  check('议事厅 5 人：0.06/s（按人头折算）', approx(s.p2.housingHeat.rate(), 0.06), `rate=${s.p2.housingHeat.rate()}`);

  hall.occupants = 0; setPop(s, 5); // 无住宅占用账（旧档/超容）→ 人均兜底
  check('无占用账村民：人均兜底 0.06/s', approx(s.p2.housingHeat.rate(), 0.06), `rate=${s.p2.housingHeat.rate()}`);
}

// ── 2. 真实冬季 stepWorld 积分 ───────────────────────────────────
{
  const s = fresh(3);
  const h = firstHouse(s);
  h.occupants = 3; setPop(s,3);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：满住木屋耗柴≈3.24', approx(r.used, 3.24, 0.02), `used=${r.used.toFixed(3)} t=${r.t.toFixed(1)}`);
}
{
  const s = fresh(3);
  const h = firstHouse(s);
  h.occupants = 3; h.stone = true; setPop(s,3);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：满住石屋耗柴≈1.944（省40%）', approx(r.used, 1.944, 0.03), `used=${r.used.toFixed(3)}`);
}
{
  const s = fresh(1);
  const h = firstHouse(s);
  h.occupants = 1; setPop(s,1);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：单人住木屋耗柴≈3.24（整栋热负荷，合住分摊）', approx(r.used, 3.24, 0.03), `used=${r.used.toFixed(3)}`);
}
{
  const s = fresh(0); setPop(s,0);
  await advanceToWinter(s);
  const r = await runWinter(s);
  check('真实冬季：无人口/空屋不耗柴', r.used <= 1e-6, `used=${r.used}`);
}

// ── 3. 断柴不免疫：幸福目标下降（健康仅经既有断粮链，见报告）──────
{
  const s = fresh(3);
  const h = firstHouse(s); h.occupants = 3;
  await advanceToWinter(s);
  s.resources.firewood = 0;
  const before = s.resources.happiness;
  for (let i = 0; i < 400; i++) s.stepWorld(0.05); // 20s
  const after = s.resources.happiness;
  const target = s.p2.wellbeing.targets();
  check('断柴后幸福下降', after < before - 5, `before=${before.toFixed(1)} after=${after.toFixed(1)} warm=${target.warm}`);
  check('断柴时 warm=false', target.warm === false);
  check('柴不会被扣成负数', s.resources.firewood === 0);
}

// ── 4. 石基住宅建造：扣石料、记木需求、type=house+stone、+3 床 ──
{
  const s = boot({});
  setup(s, { scene: 'fixed', n: 3 });
  const wood0 = s.resources.wood, stone0 = s.resources.stone;
  s.resources.wood = 200; s.resources.stone = 200;
  const capBefore = s.popCap();
  let site = null;
  for (const t of s.grid) {
    if (t.type === 'grass' && s.canPlace('stoneHouse', t.wx + 0.5, t.wz + 0.5, 0)) { site = [t.wx + 0.5, t.wz + 0.5]; break; }
  }
  check('找到可建石基住宅的地块', !!site);
  if (site) {
    const ok = s.placeBuilding('stoneHouse', site[0], site[1], 0);
    check('placeBuilding 成功', ok === true);
    const b = s.buildings.find(x => x.x === site[0] && x.z === site[1] && x.progress === 0);
    check('实际建筑 type=house（复用床位/家庭逻辑）', !!b && b.type === 'house', b?.type);
    check('b.stone=true', !!b && b.stone === true);
    check('建造需 25 木（配送阶段扣木）', b && b.materialsRequired === 25, `req=${b?.materialsRequired}`);
    check('石料在下单时立即扣 20', s.resources.stone === 180, `stone=${s.resources.stone}`);
    check('木材尚未在下单时扣除（走配送预留，与既有建筑一致）', s.resources.wood === 200);
    b.progress = 1; // 模拟完工
    check('完工后 popCap +3（仍为 3 床）', s.popCap() === capBefore + 3, `${capBefore} -> ${s.popCap()}`);
    check('石基坐标写入 resources.stoneHouseKeys（存档恢复用）',
      Array.isArray(s.resources.stoneHouseKeys) && s.resources.stoneHouseKeys.length === 1,
      JSON.stringify(s.resources.stoneHouseKeys));
  }
}

// ── 5. 存档兼容：stone 不在建筑白名单，靠 resources.stoneHouseKeys 恢复 ─
{
  const s = fresh(3);
  const h = firstHouse(s);
  h.occupants = 3; h.stone = true;
  s.resources.stoneHouseKeys = [`${h.x},${h.z}`]; // 模拟下单时写入的坐标
  const blob = JSON.stringify(s.resources);
  check('stoneHouseKeys 随 resources 序列化', blob.includes('stoneHouseKeys'));
  delete h.stone; // 模拟读档：白名单重建的建筑无 stone 字段
  s.p2.afterLoad.forEach(fn => fn()); // 含入住迁移；迁移只重建 occupants，不动 stone
  check('afterLoad 按坐标恢复 b.stone', h.stone === true);
  // 迁移后按最终入住账重新布置，验证恢复的 stone 确实进入计费
  for (const b of s.buildings) if (['house', 'hall', 'dorm'].includes(b.type)) b.occupants = 0;
  h.occupants = 3; s.villagers.length = 3;
  check('恢复后满住石屋按 0.6 计费（0.0216/s）', approx(s.p2.housingHeat.rate(), 0.0216), `rate=${s.p2.housingHeat.rate()}`);
  const legacy = { type: 'house', progress: 1, occupants: 3 };
  check('无 stone 标记的旧木屋按 1.0（旧档行为不变）', s.p2.housingHeat.factor(legacy) === 1);
}

console.log(`\n${failures === 0 ? '全部通过' : `${failures} 项失败`}。`);
process.exit(failures ? 1 : 0);
