// 离线数值探针：口粮消耗顺序 / 营养覆盖饱和 / 可撑时间。
// 不读取、不修改游戏存档，不接入 src；公式镜像 13-p2-food-types.js（deductFoodTypes）、
// 15-p2-wellbeing.js（p2NutritionCoverage，0.5/人）、50-world-step.js（0.018 夏 / 0.035 冬）。
// 用途：Round3 方向 E 的 Q2 决策证据——为什么本轮不改消耗顺序/营养常量。
// 注意：这是「瞬时库存口径」的线性近似，不含 20s EMA、健康漂移、新居民 10/狼袭 12、采集与磨坊产出；
// 真实轨迹以 tests/core.mjs T9.4/T9.6 与 s21/s23 为准（它们锁定了当前实现）。
//
// 运行：node experiments/food/rationing_probe.mjs

const KINDS = ['grain', 'vegetable', 'protein', 'fruit'];
const NEED_PER_CAPITA = 0.5;
const RATE_SUMMER = 0.018; // 每人每秒（50-world-step.js:27）
const RATE_WINTER = 0.035;
const SEASON_SECONDS = 90;

// 与 13.deductFoodTypes 同序：每次扣当前存量最多者；并列 grain→vegetable→protein→fruit。
function consumeLargest(t, amount) {
  let need = amount;
  while (need > 1e-9) {
    let bi = 0;
    for (let i = 1; i < KINDS.length; i++) if (t[KINDS[i]] > t[KINDS[bi]]) bi = i;
    if (t[KINDS[bi]] <= 0) break;
    const take = Math.min(t[KINDS[bi]], need);
    t[KINDS[bi]] -= take;
    need -= take;
  }
  return t;
}

// 反事实：每次扣存量最少的正库存品类（仅用于对比，游戏未实现，也不建议默认开启）。
function consumeSmallestPositive(t, amount) {
  let need = amount;
  while (need > 1e-9) {
    let bi = -1;
    for (let i = 0; i < KINDS.length; i++) if (t[KINDS[i]] > 1e-9 && (bi < 0 || t[KINDS[i]] < t[KINDS[bi]])) bi = i;
    if (bi < 0) break;
    const take = Math.min(t[KINDS[bi]], need);
    t[KINDS[bi]] -= take;
    need -= take;
  }
  return t;
}

function coverage(t, pop) {
  const need = Math.max(1, pop) * NEED_PER_CAPITA;
  const c = {};
  for (const k of KINDS) c[k] = Math.max(0, Math.min(1, (t[k] || 0) / need));
  return c;
}
function meanCov(c) { return KINDS.reduce((s, k) => s + c[k], 0) / KINDS.length; }

function simulate(initial, pop, winter, policy, seconds) {
  const t = { ...initial };
  const rate = pop * (winter ? RATE_WINTER : RATE_SUMMER);
  const threshold = Math.max(1, pop) * NEED_PER_CAPITA;
  const belowThresholdAt = {}; // 各品类首次跌破 0.5/人的时刻
  const samples = [];
  const dt = 1;
  for (let s = 0; s <= seconds; s += dt) {
    const c = coverage(t, pop);
    if (samples.length === 0 || s % 100 === 0) samples.push({ t: s, mean: +meanCov(c).toFixed(3), ...Object.fromEntries(KINDS.map(k => [k, +c[k].toFixed(2)])) });
    for (const k of KINDS) if (belowThresholdAt[k] == null && t[k] < threshold - 1e-9) belowThresholdAt[k] = s;
    const before = KINDS.reduce((a, k) => a + t[k], 0);
    policy(t, rate * dt);
    const after = KINDS.reduce((a, k) => a + t[k], 0);
    if (before - after < 1e-9) break; // 已无粮
  }
  const total = KINDS.reduce((a, k) => a + initial[k], 0);
  return { rate, runway: total / rate, belowThresholdAt, samples };
}

function show(title, initial, pop, winter) {
  console.log(`\n== ${title}（pop=${pop}, ${winter ? '冬' : '夏'}季, 初始 ${JSON.stringify(initial)}）==`);
  for (const [name, policy] of [['存量最多优先（当前）', consumeLargest], ['存量最少优先（反事实）', consumeSmallestPositive]]) {
    const r = simulate(initial, pop, winter, policy, 4000);
    console.log(`  [${name}] 总可撑 ${r.runway.toFixed(0)}s（${(r.runway / SEASON_SECONDS).toFixed(1)} 季）`);
    console.log('    各品类首次低于 0.5/人(s):', JSON.stringify(r.belowThresholdAt));
    for (const row of r.samples.filter(x => [0, 300, 600, 900].includes(x.t))) {
      console.log(`    t=${String(row.t).padStart(4)} 平均覆盖=${row.mean} 谷${row.grain} 蔬${row.vegetable} 蛋${row.protein} 果${row.fruit}`);
    }
  }
}

// 开局（13.FOOD_TYPES_INITIAL，pop=5）。
show('开局四品类（水果为 0）', { grain: 36, vegetable: 30, protein: 20, fruit: 0 }, 5, false);
// 单一种类的极端库存（验证「总量高但多样性封顶」）。
show('只有谷物 100（其余 0）', { grain: 100, vegetable: 0, protein: 0, fruit: 0 }, 5, false);
// 冬季速率更快。
show('开局冬季', { grain: 36, vegetable: 30, protein: 20, fruit: 0 }, 5, true);

console.log('\n结论（见 _analysis/mech-r3-food-chain.md Q2）：');
console.log('1) 总可撑时间只由 总量/消耗速率 决定，与消耗顺序无关；顺序只改变各品类跌破阈值的先后。');
console.log('2) 存量最多优先会尽量保留稀缺品类（水果本就为 0、无粮可扣），不会「吃掉」缺口品类；');
console.log('   真正的缺口是多样性/产出结构，且被 0.5/人 的饱和阈值与 20s EMA 平滑掩盖，玩家只看到聚合%。');
console.log('3) 因此本轮不改消耗顺序与营养常量（T9.4/T9.6/s21/s23 锁定），只补只读诊断；');
console.log('   「按品类配给/多样性惩罚」若要做，需独立 feature flag + 新测试与 golden 评估。');
