// 只读盘点 tests/core.mjs 的测试标题与分层（初筛），用于后续迁移与删并决策。
// 用法：node tools/audit-core-catalog.mjs [--write]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const corePath=path.join(root,'tests/core.mjs');
const output=execFileSync(process.execPath,[corePath,'--list'],{cwd:root,encoding:'utf8'});
const titles=output.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&s!=='标题');
const src=fs.readFileSync(corePath,'utf8');

const rules=[
  ['L3-strategy',/^(T6\.1|T6\.2|T6\.4)\b|自给策略|策略实验|scripted 3-year/i],
  ['historical-compat',/旧存档|旧挑战存档|兼容|legacy|migrat|V1/i],
  ['L2-opening-capability',/零库存|正式开局|首冬|first winter|自给城镇/i],
  ['L1-economy-mechanic',/成本|价格|配方|产出|生产|建造|施工|民居|农田|耕地|水磨|磨粉|面包|劈柴|护林|采伐|补种|粮仓|仓库|仓储|道路|桥梁|拆除|升级|工具|岗位|劳力|工人|居民|食物|粮食|木材|岩石|矿石|铁匠|取暖|木柴|贸易|市集|种植|收获|迁移|住房/i],
  ['L0-invariant',/守恒|不变量|不变|存读档|存档|读档|save|load|reload|状态|空间|寻路|path|网格|grid|占地|占用|连通|拒绝|释放|保留|取消|一致|等价|确定|随机|边界|异常|崩溃|finite|零副作用/i],
];
function classify(title){
  for(const [name,re] of rules)if(re.test(title))return name;
  return 'L1-mechanism-other';
}
const counts={}; const tests=titles.map((title,index)=>{
  const category=classify(title);
  counts[category]=(counts[category]||0)+1;
  return {index,title,category};
});

// 源码里 boot( 调用点的粗略归属：按最近一个 check 标题归组，只作启动开销线索。
const bootCounts={};
let current=null;
for(const line of src.split(/\r?\n/)){
  const m=line.match(/check\(\s*['"`]([^'"`]+)/);
  if(m)current=classify(m[1]);
  const calls=(line.match(/\bboot\s*\(/g)||[]).length;
  if(calls&&current)bootCounts[current]=(bootCounts[current]||0)+calls;
}
const totalTitles=titles.length;
const report={generatedAt:new Date().toISOString(),core:'tests/core.mjs',staticTitleCount:totalTitles,
  note:'标题来自 node tests/core.mjs --list 的静态目录；循环内动态展开的断言使运行期总数更高。boot 调用点为源码粗计，不等同运行期 fresh sim 数。',
  optInStrategy:['T6.1','T6.2','T6.4'], counts, staticBootCallSites:bootCounts, tests};

if(process.argv.includes('--write')){
  fs.writeFileSync(path.join(root,'tests/core-catalog.json'),JSON.stringify(report,null,2)+'\n');
  const ordered=['L0-invariant','L1-economy-mechanic','L1-mechanism-other','L2-opening-capability','L3-strategy','historical-compat'];
  const lines=['# core 测试分层盘点（初筛）','',
    `- 来源：\`tests/core.mjs --list\`，静态标题 **${totalTitles}** 条；运行期循环展开断言更多。`,
    '- 分类规则为标题关键词初筛，下一步逐条人工确认；不是最终删并清单。',
    '- `T6.1 / T6.2 / T6.4` 已改为默认 core 跳过，只有传 `--include-strategy` 才运行，独立长期实验见 `experiments/challenge-strategy-eval.mjs`。','',
    '| 分类 | 静态标题数 | 源码 boot( 调用点粗计 |','|---|---:|---:|',
    ...ordered.map(k=>`| ${k} | ${counts[k]||0} | ${bootCounts[k]||0} |`),'',
    '## 各分类样例',''];
  for(const k of ordered){
    const sample=tests.filter(t=>t.category===k).slice(0,8);
    if(sample.length)lines.push(`### ${k}`,...sample.map(t=>`- ${t.title}`),'');
  }
  lines.push('## 已落地的边界','',
    '- 经济参数集中到 `tests/balance-contracts.mjs` 的 `BALANCE.buildingCosts/upgrades/recipes`；B10 校验 23 项建筑成本与 2 项升级，B1 校验配方，机制测试/UI 文案/经济 oracle 均从同一份契约派生。',
    '- 当前正式规则 fixture 使用 `materialVersion: 2`；V1 存档只保留明确拒绝/迁移用例。',
    '- L3 运行不参与默认通过率，失败作为经营策略实验证据记录。','',
    '## 重构前后对照','',
    '| 指标 | 重构前 core | 默认 core 现在 |','|---|---:|---:|',
    '| 运行期断言 | 527 | 523（4 项 L3 移出默认门禁） |',
    '| fresh sim 启动 | 425 | 421 |',
    '| 实测耗时 | 170.5~172.8 s | 87.6 s（其中 boot 8.8 s、其余 78.8 s） |','',
    '## 改动成本实测（隔离 worktree 单变量）','',
    '- 民居木材 7→6：只改 `src/10-defs-buildings.js` 与 `tests/balance-contracts.mjs` 两处；core 523/523、BALANCE-CONTRACTS 10/10、material-pricing 6/6 与 UI 文案断言通过。',
    '- 劈柴配方 1木→8柴 改为 1木→9柴：只改 `src/45-villager-ai.js` 与 `tests/balance-contracts.mjs` 两处；core 523/523、BALANCE-CONTRACTS、material-pricing、economy-conservation 70/70、industry-graph、production-readiness 10/10 通过。',
    '- 说明：这是默认 core 与直接契约测试链的成本；`tests/arena.mjs` 等历史实验仍保留旧文案快照，未计入默认门禁。','',
    '## 启动耗时实测','',
    '- 421 次 fresh sim 的完整 boot 合计 8.8 s，占总耗时约 10%；其余 78.8 s 主要在实际模拟推进与断言。',
    '- 结论：只共享只读初始化夹具最多只能省下约 9 s 量级，下一步应优先缩短/复用高耗时模拟窗口，而不是大规模改造成本更高的测试框架。','',
    '- 已删除活跃测试工具里的恒真 `entityMaterialsEnabled:()=>true` shim 与经济 oracle 的 V1 配方分支；V2 是唯一运行口径。','');
  fs.writeFileSync(path.join(root,'docs/test-taxonomy-audit.md'),lines.join('\n')+'\n');
  console.log('wrote tests/core-catalog.json and docs/test-taxonomy-audit.md');
}
console.log(JSON.stringify({staticTitleCount:totalTitles,counts,staticBootCallSites:bootCounts},null,2));
