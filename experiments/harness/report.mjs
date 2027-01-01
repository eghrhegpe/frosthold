// 实验报告生成器：从结构化 JSON 自动生成 Markdown 表格/摘要并注入文档。
// 用法：
//   node experiments/harness/report.mjs           # 重新生成并更新 docs
//   node experiments/harness/report.mjs --check   # 只检查文档是否与 JSON 同步（不一致退出 1）
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {listScenarioMeta, scenarioPath} from './scenarios.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const FIX = path.join(ROOT, 'experiments/fixtures/upgrade-research-2027-01-02');
const HARNESS_FIX = path.join(ROOT, 'experiments/fixtures/harness');
const HARNESS_DOC = path.join(ROOT, 'docs/economy-experiment-harness.md');
const MAIN_DOC = path.join(ROOT, 'docs/building-upgrade-research-2027-01-02.md');
const GENERATED_DATA = path.join(ROOT, 'docs/generated/upgrade-research-data.md');

const num = (v, d = 2) => Number.isFinite(v) ? String(Number(v.toFixed(d))) : '—';

function markerBlock(text, id, body) {
  const start = `<!-- AUTO:${id}:START -->`;
  const end = `<!-- AUTO:${id}:END -->`;
  const a = text.indexOf(start), b = text.indexOf(end);
  if (a < 0 || b < 0 || b < a) throw new Error(`文档缺少自动生成标记 ${id}`);
  return text.slice(0, a + start.length) + '\n' + body.replace(/\s+$/, '') + '\n' + text.slice(b);
}

function smithyTable(dataset) {
  const rows = [];
  for (const seed of [11, 23, 37]) for (const arm of ['base', 'logistics', 'upgrade']) {
    const j = JSON.parse(fs.readFileSync(path.join(FIX, dataset, `${arm}-seed${seed}.json`), 'utf8'));
    const s = j.summary, p = s.smithyProbe, last = s.years.at(-1);
    const batches = (x) => Object.entries(x.amountCounts || {}).map(([k, v]) => `${k}×${v}`).join(', ') || '—';
    const pending = p.pendingAtEnd?.length ? `（${p.pendingAtEnd.length} 在途）` : '';
    rows.push(`| ${seed} | ${arm} | ${p.trips.ore.delivered}（${batches(p.trips.ore)}）${pending} | ${p.trips.wood.delivered}（${batches(p.trips.wood)}）${pending} | ${num(p.supplyLoadedSec)} | ${last?.dTools ?? '—'} | ${last?.tools ?? '—'} | ${p.upgrades?.[0]?.t != null ? num(p.upgrades[0].t, 0) : '—'} |`);
  }
  return ['| seed | 臂 | 铁矿趟数（批次构成） | 木材趟数（批次构成） | 补料装载工时(s) | 累计工具 dTools | 期末工具库存 | 升级完成 t(s) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |', ...rows].join('\n');
}

function forestryTable() {
  const j = JSON.parse(fs.readFileSync(path.join(FIX, 'forestry-seedling-density-5y.json'), 'utf8'));
  const get = (label, foresters, token) => j.runs.find(r => r.config.label === label && r.config.foresters === foresters && r.config.token === token);
  const rows = [];
  for (const foresters of [2, 3]) for (const label of ['base6', 'grow8', 'prefill8']) {
    const c = get(label, foresters, 'current'), f = get(label, foresters, 'fixed6'), n = get(label, foresters, 'no_token');
    const base = get('base6', foresters, 'current');
    const pct = (x) => `${x > 0 ? '+' : ''}${num((x / base.summary.wood - 1) * 100, 1)}%`;
    rows.push(`| ${foresters} | ${label} | ${c.summary.wood}（${pct(c.summary.wood)}） | ${f.summary.wood}（${pct(f.summary.wood)}） | ${n.summary.wood}（${pct(n.summary.wood)}） | ${c.summary.labor.idleReason.token} |`);
  }
  return ['| 护林员 | 密度臂 | current 5年木（相对 base6） | fixed6 木（相对 base6） | no_token 木（相对 base6） | current 令牌空等(人秒) |',
    '| --- | --- | --- | --- | --- | --- |', ...rows].join('\n');
}

function tailorTables() {
  const j = JSON.parse(fs.readFileSync(path.join(FIX, 'tailor-clothes-winter-role.json'), 'utf8'));
  const rows = [['bare', '裸穿'], ['half', '半覆盖'], ['full', '满覆盖']].map(([k, label]) => {
    const a = j.arms[k];
    const ratio = k === 'bare' ? 1 : a.firewoodUsed / j.arms.bare.firewoodUsed;
    return `| ${label} | ${a.clothes} | ${num(a.firewoodUsed, 3)} | ${num(ratio, 3)} | ${a.health[0]}→${num(a.health[1], 3)} | ${a.happiness[0]}→${num(a.happiness[1], 3)} | ${a.warm} |`;
  });
  const zero = `| 零柴裸穿 | 0 | 0 | — | ${j.arms.bareNoFuel.health[0]}→${num(j.arms.bareNoFuel.health[1], 3)} | ${j.arms.bareNoFuel.happiness[0]}→${num(j.arms.bareNoFuel.happiness[1], 3)} | ${j.arms.bareNoFuel.warm} |\n| 零柴满覆盖 | ${j.arms.fullNoFuel.clothes} | 0 | — | ${j.arms.fullNoFuel.health[0]}→${num(j.arms.fullNoFuel.health[1], 3)} | ${j.arms.fullNoFuel.happiness[0]}→${num(j.arms.fullNoFuel.happiness[1], 3)} | ${j.arms.fullNoFuel.warm} |`;
  const armTable = ['| 方案 | clothes | 冬季柴耗（供暖总池） | 与裸穿比 | 健康变化 | 幸福变化 | warm |',
    '| --- | --- | --- | --- | --- | --- | --- |', ...rows, zero].join('\n');
  const payRows = j.perWinterTable.map(r =>
    `| ${r.pop} | ${num(r.fullSaved, 3)} | ${num(r.woodEquiv, 3)} | ${num(r.tailorPaybackYears, 1)} 年 |`);
  const payTable = ['| 人口 | 每冬省柴 | 折木 | 25 木造价单靠节柴回本年数（未计人工） |',
    '| --- | --- | --- | --- |', ...payRows].join('\n');
  return {armTable, payTable, k: j.constants.k, tailorWoodCost: j.constants.tailorWoodCost};
}

function harnessMetricsBlock() {
  const meta = listScenarioMeta();
  const b = JSON.parse(fs.readFileSync(path.join(HARNESS_FIX, 'benchmark.json'), 'utf8'));
  const demo = JSON.parse(fs.readFileSync(path.join(HARNESS_FIX, 'smithy-demo.json'), 'utf8'));
  const m = b.microMs, p = b.coldVsSnapshotProjection;
  const snapRows = meta.map(s => {
    if (!s.available) return `| \`${s.id}\` | ${s.label} | — | — | — | — | ${s.note || ''} |`;
    const file = scenarioPath(s.id, s.seed);
    const kb = Math.round(fs.statSync(file).size / 1024);
    return `| \`${s.id}\` | ${s.label} | ${s.time}s | ${s.pop} | ${s.digest} | ${kb} KB | ${s.note || ''} |`;
  });
  const snapTable = ['| 场景 | 说明 | 实际时刻 | 实际人口 | 快照 digest | 文件大小 | 备注 |',
    '| --- | --- | --- | --- | --- | --- | --- |', ...snapRows].join('\n');
  const benchTable = [
    '| 项目 | 实测 |', '| --- | --- |',
    `| 新建世界/启动构建产物 | ${num(m.bootFreshMs, 1)} ms |`,
    `| 恢复 P30 快照 | ${num(m.snapshotRestoreP30Ms, 1)} ms |`,
    `| 捕获 P30 快照（5 次平均） | ${num(m.snapshotCaptureP30Ms, 1)} ms |`,
    `| \`api.observe()\` P30 单次 | ${num(m.observeP30Ms, 1)} ms |`,
    `| P30 纯步进 120s | ${num(m.raw120sP30Ms, 1)} ms（约 ${num(m.raw120sP30Ms / 120, 1)}ms/模拟秒） |`,
    `| P30 纯步进 120s + 1Hz 历史日程策略 | ${num(m.policy120sP30Ms, 1)} ms（策略额外开销 +${num(m.policyOverheadPct120s, 1)}%） |`,
    `| P30 纯步进 1 年（360s） | ${num(m.raw1yP30Ms, 1)} ms（约 ${num(m.raw1yP30Ms / 360, 1)}ms/模拟秒） |`,
    `| P30 + 历史日程策略 1 年 | ${num(m.policy1yP30Ms, 1)} ms（策略额外开销 +${num(m.policyOverheadPct1y, 1)}%） |`,
    `| 从零冷重放到 P10（${b.coldReplay.reachedAt}s，带历史策略） | ${num(b.coldReplay.toP10Ms, 1)} ms |`,
    `| P10 快照分叉后跑 1 年（带历史策略） | ${num(p.forkPerJobMs, 1)} ms |`,
    `| 同一快照两次分叉跑 30s 摘要 | ${b.forkDeterminism.equal ? '完全一致' : '不一致'}（digest \`${b.forkDeterminism.digestA}\`） |`,
  ].join('\n');
  const projection = [
    `- 每个变体都冷重放：${p.variants} × (${num(b.coldReplay.toP10Ms / 1000, 1)}s + ${num(b.coldReplay.continue1yMs / 1000, 1)}s) ≈ ${num(p.coldTotalMs / 1000, 1)}s。`,
    `- 共享一次 P10 快照（含建快照一次）：${num(b.coldReplay.toP10Ms / 1000, 1)}s + ${p.variants} × ${num(p.forkPerJobMs / 1000, 1)}s ≈ ${num(p.forkWithOneTimeBuildMs / 1000, 1)}s → **节省约 ${num(p.savingPctWithOneTimeBuild, 1)}%**。`,
    `- 快照已缓存：${p.variants} × ${num(p.forkPerJobMs / 1000, 1)}s ≈ ${num(p.forkTotalMs / 1000, 1)}s → **节省约 ${num(p.savingPctFromZero, 1)}%**。`,
  ].join('\n');
  const demoRows = demo.results.map(r => {
    const bs = r.result.blacksmith?.[0];
    return `| ${r.variant} | ${num(r.restoreMs, 1)} | ${num(r.runMs, 1)} | ${bs?.variant ?? '普通'} | ${r.result.tools?.stock ?? '—'} | ${r.result.resources?.stone ?? '—'} |`;
  });
  const demoTable = ['| 变体 | restoreMs | runMs | 铁匠铺 variant | 工具库存 | 石料 |', '| --- | --- | --- | --- | --- | --- |', ...demoRows].join('\n');
  const demoWall = `并行 \`--jobs=${demo.jobs}\` 整次墙钟 **${num(demo.wallMs / 1000, 2)}s**；同批串行单任务耗时约 ${demo.results.map(r => num(r.runMs / 1000, 2) + 's').join(' / ')}，串行合计约 ${num(demo.results.reduce((a, r) => a + r.runMs, 0) / 1000, 2)}s。`;
  return [
    '### 3.1 标准快照（自动生成）', '', snapTable, '',
    '### 3.2 墙钟实测（自动生成）', '',
    '环境：Linux / Node ' + b.machine.node + '，seed37，P30 快照，单进程实测（非理论外推）：', '', benchTable, '',
    '### 3.3 快照分叉 vs 冷重放（8 个变体各观察 1 年，按上述实测外推）', '', projection, '',
    '### 3.4 并行示例（自动生成）', '', demoTable, '', demoWall,
  ].join('\n');
}

function syncText(file, blocks) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [id, body] of blocks) text = markerBlock(text, id, body);
  return text;
}

export function generate({check = false} = {}) {
  const changes = [];
  const wantHarness = syncText(HARNESS_DOC, [['harness-metrics', harnessMetricsBlock()]]);
  const tailor = tailorTables();
  const wantMain = syncText(MAIN_DOC, [
    ['smithy-8y-table', smithyTable('smithy-control-8y')],
    ['smithy-5y-table', smithyTable('smithy-control')],
    ['forestry-table', forestryTable()],
    ['tailor-arms-table', tailor.armTable],
    ['tailor-payback-table', tailor.payTable],
  ]);
  const generated = [
    '# 建筑升级研究数据（自动生成）', '',
    '> 由 `node experiments/harness/report.mjs` 从 `experiments/fixtures/upgrade-research-2027-01-02/*.json` 生成，请勿手改。', '',
    '## 铁匠铺 8 年', '', smithyTable('smithy-control-8y'), '',
    '## 铁匠铺 5 年', '', smithyTable('smithy-control'), '',
    '## 护林密度 5 年', '', forestryTable(), '',
    '## 裁缝冬季探针', '', tailor.armTable, '', tailor.payTable, '',
  ].join('\n');
  for (const [file, next] of [[HARNESS_DOC, wantHarness], [MAIN_DOC, wantMain]]) {
    const cur = fs.readFileSync(file, 'utf8');
    if (cur !== next) {
      changes.push(path.relative(ROOT, file));
      if (!check) fs.writeFileSync(file, next);
    }
  }
  if (!fs.existsSync(GENERATED_DATA) || fs.readFileSync(GENERATED_DATA, 'utf8') !== generated) {
    changes.push(path.relative(ROOT, GENERATED_DATA));
    if (!check) {
      fs.mkdirSync(path.dirname(GENERATED_DATA), {recursive: true});
      fs.writeFileSync(GENERATED_DATA, generated);
    }
  }
  return {ok: true, changed: changes, upToDate: changes.length === 0};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const r = generate({check});
  console.log(JSON.stringify(r, null, 2));
  if (check && !r.upToDate) process.exit(1);
}
