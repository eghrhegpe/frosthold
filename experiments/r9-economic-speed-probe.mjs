// R9 经济语义研究的最小公式探针。
// 只读：不读取/修改 src、tests、存档或浏览器状态，只按文档中已核实的常量做算术。
// 所有数字都是“原料/自然容量/运输不缺货、工人连续完成周期”的理论上限，不代表真实对局产出。
// 运行：node experiments/r9-economic-speed-probe.mjs

const HOUR = 3600;
const BASE_CYCLE = 6;
const HYPOTHETICAL_E = 1.5;

function fmt(x, digits = 2) {
  if (!Number.isFinite(x)) return '—';
  return Number(x.toFixed(digits)).toString();
}

function rateRow({
  job,
  recipe,
  mode,
  baseOutput,
  outputFactor = 1,
  speed = 1,
  inputs = {},
  wearPerCycle = 1,
}) {
  const duration = BASE_CYCLE / speed;
  const cyclesPerHour = HOUR / duration;
  const outputPerCycle = baseOutput * outputFactor;
  const outputPerHour = cyclesPerHour * outputPerCycle;
  const inputPerHour = Object.fromEntries(
    Object.entries(inputs).map(([key, amount]) => [key, cyclesPerHour * amount]),
  );
  const outputPerInput = Object.fromEntries(
    Object.entries(inputs).map(([key, amount]) => [key, outputPerCycle / amount]),
  );
  return {
    job,
    recipe,
    mode,
    duration,
    cyclesPerHour,
    outputPerCycle,
    outputPerHour,
    inputPerHour,
    outputPerInput,
    wearPerHour: cyclesPerHour * wearPerCycle,
  };
}

function printTable(rows) {
  const headers = [
    '工种/配方', '模式', '周期(s)', '批数/h', '单批产出', '产出/h',
    '投入/h', '单位投入产出', '磨损单位/h',
  ];
  console.log('| ' + headers.join(' | ') + ' |');
  console.log('| ' + headers.map(() => '---').join(' | ') + ' |');
  for (const r of rows) {
    const inputs = Object.entries(r.inputPerHour)
      .map(([k, v]) => `${k} ${fmt(v, 0)}`).join('，') || '无';
    const perInput = Object.entries(r.outputPerInput)
      .map(([k, v]) => `${fmt(v)} ${r.job.includes('铁匠') ? '工具' : '产出'}/${k}`).join('，') || '—';
    console.log([
      `${r.job}<br>${r.recipe}`,
      r.mode,
      fmt(r.duration, 2),
      fmt(r.cyclesPerHour, 0),
      fmt(r.outputPerCycle, 2),
      fmt(r.outputPerHour, 1),
      inputs,
      perInput,
      fmt(r.wearPerHour, 0),
    ].map(x => String(x).replaceAll('|', '/')).join(' | ') + ' |');
  }
}

console.log('# R9 最小速度/产量模式探针');
console.log('');
console.log(`假设：基准周期 ${BASE_CYCLE}s；反事实效率 e=${HYPOTHETICAL_E}。`);
console.log('当前生产代码的工具倍率区间是 0.65..1，且没有 >1 的“工具效率”；e=1.5 仅用于比较两种语义。');
console.log('');

const rows = [
  rateRow({
    job: '铁匠（反事实）',
    recipe: '2 矿 + 1 木 → 1 工具',
    mode: '产量倍率：周期不变，单批 ×1.5',
    baseOutput: 1,
    outputFactor: HYPOTHETICAL_E,
    inputs: { ore: 2, wood: 1 },
  }),
  rateRow({
    job: '铁匠（反事实）',
    recipe: '2 矿 + 1 木 → 1 工具',
    mode: '工作速度：周期 /1.5，单批不变',
    baseOutput: 1,
    speed: HYPOTHETICAL_E,
    inputs: { ore: 2, wood: 1 },
  }),
  rateRow({
    job: '劈柴工',
    recipe: '2 木 → 4 柴',
    mode: '产量倍率：周期不变，单批 ×1.5',
    baseOutput: 4,
    outputFactor: HYPOTHETICAL_E,
    inputs: { wood: 2 },
  }),
  rateRow({
    job: '劈柴工',
    recipe: '2 木 → 4 柴',
    mode: '工作速度：周期 /1.5，单批不变',
    baseOutput: 4,
    speed: HYPOTHETICAL_E,
    inputs: { wood: 2 },
  }),
  rateRow({
    job: '采集（无自然容量约束）',
    recipe: '3 粮/批',
    mode: '产量倍率：周期不变，单批 ×1.5',
    baseOutput: 3,
    outputFactor: HYPOTHETICAL_E,
  }),
  rateRow({
    job: '采集（无自然容量约束）',
    recipe: '3 粮/批',
    mode: '工作速度：周期 /1.5，单批不变',
    baseOutput: 3,
    speed: HYPOTHETICAL_E,
  }),
];
printTable(rows);

console.log('');
console.log('## 当前代码真实工具倍率（非 1.5 假设）');
console.log('');
const current = [
  { coverage: 1, eta: 1 },
  { coverage: 0.5, eta: 0.65 + 0.35 * 0.5 },
  { coverage: 0, eta: 0.65 },
];
console.log('| 工具/岗位覆盖 | η | 劈柴单批产出（2 木） | 每木柴产出 | 6s 周期产出/h |');
console.log('| --- | --- | --- | --- | --- |');
for (const c of current) {
  const output = 4 * c.eta;
  console.log(`| ${fmt(c.coverage, 2)} | ${fmt(c.eta, 3)} | ${fmt(output, 2)} | ${fmt(output / 2, 2)} | ${fmt(output * HOUR / BASE_CYCLE, 1)} |`);
}

console.log('');
console.log('## 自然容量与周期口径（不参与速度换算）');
console.log('');
console.log('- 采集：每棵活树每季最多 1.5 粮；`regularForageTake` 按剩余容量分配，提高 want 不会让单树季产量超过 1.5。');
console.log('- 伐木：每完成一个正常采伐周期移除 1 棵树，基准掉落 4 木；树桩补种后按季节恢复，不是每周期无限资源。');
console.log('- 农田：每畦基准 6 原粮；成熟需 145 积温，季节生长系数为 [0.4,1,0.55,0]；1.5s 只是播种/收获动作检查间隔，不是作物成熟时间。');
console.log('- 霜害：开启后未覆盖畦收获乘 1-loss，默认 loss=0.5；它是作物收获/自然损失因子，不是工作速度。');
console.log('- 采石场：每格 15 石、2×2 共 60；工具覆盖 c 时 `stoneSeconds()=24/(1+c)`，满覆盖 12s、无工具 24s，单批固定 1 石且不吃 yieldMult。');
console.log('- 铁矿：放置要求附近原岩/已清岩格，但清障后仍可采矿；当前没有每批扣减矿石储量的字段。');
console.log('');
console.log('## 工具磨损口径');
console.log('');
const wear = [
  { name: '普通生产周期，6s/批', duration: 6, wearPerCycle: 1 },
  { name: '速度 ×1.5 后，4s/批', duration: 4, wearPerCycle: 1 },
  { name: '采石场满工具，12s/批，磨损 4/批', duration: 12, wearPerCycle: 4 },
  { name: '采石场无工具，24s/批，磨损 4/批', duration: 24, wearPerCycle: 4 },
];
console.log('| 情形 | 批数/h | 磨损单位/h | 折合工具/h（40 单位/件，且 tools>0 时才累计） |');
console.log('| --- | --- | --- | --- |');
for (const w of wear) {
  const cycles = HOUR / w.duration;
  const wearPerHour = cycles * w.wearPerCycle;
  console.log(`| ${w.name} | ${fmt(cycles, 0)} | ${fmt(wearPerHour, 0)} | ${fmt(wearPerHour / 40, 2)} |`);
}
console.log('');
console.log('注：当前 `afterCycle` 按完成周期累加；工具数为 0 时不再累计 wear。若改成时间制磨损，需要同时定义跨周期/工具耗尽当 tick 的行为。');
