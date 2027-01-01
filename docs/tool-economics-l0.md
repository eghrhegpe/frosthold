# τ=9 工具经济知识沉淀：基线修复、合法三模式对照与分料架复评

本报告回答四个问题：主线测试基线是否恢复可信；无工具/议事厅手工/专业矿冶在**同一合法零库存开局、同种子、同策略**下各自能做到什么；各产业实际作业/搬运/行走/等待人秒和岗位利用率如何；铁匠铺分料架升级到底值不值得点。结论：**冻结 τ=9、耐久 40 与统一效率曲线；工具本身有强正劳动回报，分料架是弱升级；工具产业当前是低岗位负荷的“小维护产业”，不是可支撑大规模就业的支柱产业。**

## 1. 问题与背景

- 前一阶段已将正式规则统一为 `η(c)=0.6+0.4c`、`dW/dt=c/9`、耐久 40；理论每件工具毛节省 `240` 人秒（每磨损点 6 秒）。
- 但当时主线 `quick` 有 6 组失败测试，无法判断后续实验是否建立在可信基线；同时缺少三种生产方式在同一合法策略下的对照，以及分料架升级在真实经营尺度下的价值证据。
- 本轮不再增加工具品质、配方、建筑价格或新的磨损特例；不改生产规则，只补证据并把知识暴露给 GameAPI。

## 2. 改了什么

1. **修复主线 6 组失败测试（提交 `f70c68d`，已复跑 `quick` exit 0 / failed 0）**
   - `tests/demolition-rule.mjs`：完整建造 hall、写入实体 `materialsDelivered`、真实 plot fixture；`experiments/game-api.mjs` 的拆除提示改读 `removeHint`。
   - `tests/economy-conservation.mjs`：显式夹具木料/石坑；`lumber` fixture 初始 inactive；plot 材料真实到位；工具磨损按 `min(tools,2)*actualDuration/9 ±0.01` 校验。
   - `tests/economy-ledger-snapshot.mjs`：夹具注入粮食，使真实消耗可观测。
   - `tests/labor-ledger.mjs`：双方各给 wood 20 才能铺路。
   - `tests/legal-free-contract.mjs`：wood 10 夹具；同 tick 缓存不二次扫描，改为 `checks===1`。
   - `tests/verify_fisher.mjs`：fisher 成本期望 12→3。
   - `tests/wildlife-herd-contract.mjs`：FC10/FC12 加 wood 60 后真实建猎人营地。
   - `experiments/first-30.mjs`：tutorial 初始 wood 期望 28→0；legacy challenge 不再删除 `world`；quarry 目标改为真实交付>0 且库存=交付；循环 3600→7200 步。
   - `tests/industry-graph.mjs`：`boot()` 明确建立 2 lumber + 1 gather 共 3 个工具岗位的夹具；woodcutter 产出边 qty 4→8。
   - 以上均是零库存/实体材料/连续磨损迁移后的旧夹具失配，不是工具机制回归。

2. **新增 L2 合法经营阶梯实验 `experiments/tool-production-ladder.mjs`**
   - 严格零资源、仅未完工 hall、5 居民、无预先铺路；前 360 秒走合法零库存 bootstrap（清障、采石、首冬木柴/食物），之后复用 `adaptive-village-policy`（sustainable, targetPop=8），每 5 秒决策、1 秒推进，全部经营动作经 GameAPI。
   - `none`：禁止建 mine/blacksmith 的包装 API；`manual`：仅通过 sandbox `experimentPatch` 给 hall 增加“木 1→工具 1、T45 循环”并使用既有输入缓冲/woodPolicy 补料，`startAt=360`（先让位给首冬燃料）；`pro`：保留原策略并建造矿场+铁匠铺。
   - 产物：`experiments/fixtures/tool-production-ladder/results.json`（3 种子×3 模式×3 年）与 `results-5y.json`（同口径 5 年）。

3. **分料架规模复评：`experiments/tool-chain-cost.mjs` 增加 `--targetTools=`**
   - 6 件目标基线沿用 `experiments/fixtures/tool-chain-cost/results.json`；新增 18 件目标 `experiments/fixtures/tool-chain-scale/results.json`（3 种子）。不修改价格、配方或τ。

4. **L0/L1 纯数学与汇总脚本 `experiments/tool-economics-l0.mjs`**
   - 不跑世界：从 `src/12-p2-tools.js` 读取运行时 `D=40/τ=9/η0=0.6` 派生 240 秒/件，读取既有夹具汇总四类生产方式净收益、分料架回收期、5 年角色人秒；产物 `experiments/fixtures/tool-economics-l0/results.json`。

5. **知识沉淀进 GameAPI：`GameAPI.industry.economics(group='tools')`**
   - 只读，不碰资源/岗位/价格；返回 `model`（公式与 240/6 恒等式）、`methods`（普通/分料架/手工 T45/T60 的受控链成本与净收益）、`sortingRack`（6/18 件差异、升级耗时/石料、P10/P30/P50 年节省与纯劳力回收期）、`ladder5y`（三模式首件工具/交付/人口与角色人秒观察及 caveats）、`live`（与 `observe().tools` 同源实时 stock/posts/coverage/actualCoverage/actualMult/toolWear）。
   - 新增回归 `tests/industry-economics.mjs`（3 项）：公式由运行时常量派生、live 与 observe 一致且查询不改 revision/存档、工具数量变化反映到 live。

## 3. 实际结果

### 3.1 理论恒等式（L0）
`D=40, τ=9, η(c)=0.6+0.4c`：满覆盖作业 360 秒/件、毛节省 240 秒/件、每磨损点节省 6 秒；成本口径统一后：

| 生产方式 | 净活跃成本 人秒/件 | 理论净节省 人秒/件 | 劳动回报比 |
| --- | ---: | ---: | ---: |
| 普通铁匠铺 | 55.30 | 184.70 | 4.34 |
| 分料架铁匠铺 | 53.11 | 186.89 | 4.52 |
| 议事厅手工 T45 | 63.96 | 176.04 | 3.75 |
| 议事厅手工 T60 | 85.54 | 154.46 | 2.81 |

工具本身在劳动经济上是强正收益；收益比差异主要来自生产链而非工具价值本身。

### 3.2 L2 合法经营三模式对照（3 种子：11/37/7；零资源开局）

3 年结果（`results.json`）：

| 模式 | 首件工具（秒） | 3 年交付工具 | 终人口 | 累计食物短缺秒 | 累计供木柴短缺秒 |
| --- | --- | ---: | ---: | ---: | ---: |
| none | 不出 | 0/0/0 | 5/5/5 | 18.9/15.8/17.7 | 0/0/0 |
| manual（`startAt=360`） | 438/443/446 | 11/11/11 | 5/5/5 | 18.9/15.8/17.7（与 none 相同） | 0/0/0 |
| pro | 3 年内未出 | 0/0/0 | 5/5/5 | 23.65/15.8/17.7 | 0/0/0 |

5 年结果（`results-5y.json`）：

| 模式 | 首件工具（秒） | 5 年交付工具 | 终人口 | 平均食物短缺秒 |
| --- | --- | --- | ---: | ---: |
| none | 不出 | 0/0/0 | 5 | 17.47 |
| manual | 438/443/446 | 17/17/15 | 5 | 17.47 |
| pro | 1608/1339/1519 | 11/14/15 | 8 | 19.05 |

要点：
- **手工制作延后到首冬后再开工**时，食物短缺与不出工具基线完全相同；说明先保燃料/食物的约束生效。若开局立即手工（未延迟的控制输出：首件约 123–132 秒、3 年 12 件），种子 37/7 出现供木柴短缺 12.25/0.25 秒，验证了“手工不能抢首冬木料”。
- **专业矿冶**在第 3.7–4.5 年才出首件工具，但 5 年内能稳定补货并把人口带到 8；代价是种子 11 食物短缺比基线多 4.75 秒（工业分流木/劳力的真实成本），且不是所有种子都在 3 年内完成闭环。
- 三模式首冬均无供暖短缺；食物短缺是无工具/零库存开局的固有首年基线，不应归因于工具。

### 3.3 岗位利用率：角色人秒（5 年、3 种子均值，`ladder5y`）

| 角色 | none | manual | pro |
| --- | ---: | ---: | ---: |
| 议事厅作业 work | 0 | 814.8 | 0 |
| 议事厅补料搬运 haul | 6.3 | 42.4 | 11.8 |
| 铁匠铺作业 work | 0 | 0 | 89.5 |
| 铁匠铺行走 walk | 0 | 0 | 25.9 |
| 铁匠铺输入搬运 haul | 0 | 0 | 85.9 |
| 铁匠铺成品运输 haul | 0 | 0 | 40.8 |
| 采集 work | 3026.7 | 2425.9 | 2855.7 |
| 农业 work | 758.3 | 354.3 | 648.5 |
| 伐木 work | 1532.6 | 1430.7 | 1002.6 |
| 矿场 work | 0 | 0 | 247.8 |
| 矿场行走/运输 | 0 | 0 | 50+79.9 |

- 专业模式 5 年每世界黑匠铺直接作业+行走约 115.4 人秒，加上输入/成品搬运约 242 人秒；摊到 5 年平均约 48 人秒/年，只占一个全年岗位容量（360 秒/年）约 **13%**，且该岗位是在第 3.5 年后才建成——建成后的实际负荷仍明显低于满岗。这就是“人口+400% 但工具需求只+111%”的直接岗位侧解释：**工具产业是小而间歇的维护部门，不是能吸收大量人口的主产业**。
- 手工模式则把约 815 人秒议事厅作业+42 补料投入 5 年，换来 15–17 件工具；其劳动回报强，但同样只占很小岗位容量。

### 3.4 分料架升级复评（L1 受控链 + 规模对照）

6 件目标（3 种子均值）：
- 普通铁匠铺 55.30 秒/净工具；分料架 53.11 秒/净工具，省 2.19 秒/件；但分料架首件工具慢 3.67 秒，升级额外耗时 29.3 秒。

18 件目标（3 种子均值）：
- 普通 70.08 秒/净工具；分料架 69.86 秒/净工具，仅省约 0.22 秒/件（种子 11/37/7 分别 74.79 vs 74.78、64.96 vs 64.91、70.48 vs 69.89，个别种子差距近乎 0）。批量越大，分料架空料架/路径收益越被矿冶与搬运瓶颈淹没。

按 6 件口径的乐观年节省（纯劳力、不扣 2 石料机会成本与首件延迟）：P10 3 件/年→6.57 秒/年、回收 4.46 年；P30 5 件→10.95 秒/年、回收 2.68 年；P50 6.33 件→13.87 秒/年、回收 2.11 年。**结论：分料架不是值得算作独立劳动投资的升级；只有同时带来缓存/运输连续性收益时才可能成立，而目前无该证据。**

## 4. 需要重点审查的位置

- `src/34-industry.js` 末尾的 `industryToolEconomics()`：实验知识写死为带 evidence 标签的只读常量（55.30/53.11/63.96/85.54、2.19/0.22、29.3 等）；若后续重跑夹具改变这些值，需要同步本表与测试。`model` 部分从运行时 `P2_TOOL_WEAR_LIMIT/P2_TOOL_WEAR_SECONDS_PER_POINT/P2_NO_TOOL_MULT` 动态派生，不会与正式规则漂移。
- `GameAPI.industry.economics('tools')` 是新增只读接口；当前对非 tools 返回 `{ok:false}`，不改动既有 `industry.graph()/infer()/groups()` 契约，也不改变任何 world 状态；`tests/industry-economics.mjs` 用 revision/存档比对约束只读性。
- `experiments/tool-production-ladder.mjs` 的 `manual` 模式用 sandbox `experimentPatch` 给议事厅加“木 1→工具 1、T45 循环”，是实验夹具口径，**尚未进入正式配方/生产规则**；其“手工 T45”结论不能当作正式可建玩法直接引用。
- 专业模式 3 年多数失败/5 年才出首件，是当前 adaptive 策略+合法零库存开局的时序瓶颈；本轮没有改 AI 策略或建筑造价来催快它，因此“专业矿冶回本慢”包含策略建造时机因素，不能全部归因于工具经济本身。

## 5. 复现方式

```bash
cd /home/user/frontier-tool-model
node build.mjs
node tests/industry-graph.mjs && node tests/industry-economics.mjs
node experiments/tool-production-ladder.mjs --seeds=11,37,7 --years=3 --out=experiments/fixtures/tool-production-ladder/results.json
node experiments/tool-production-ladder.mjs --seeds=11,37,7 --years=5 --out=experiments/fixtures/tool-production-ladder/results-5y.json
node experiments/tool-chain-cost.mjs --seeds=11,37,7 --targetTools=6 --out=experiments/fixtures/tool-chain-cost/results.json
node experiments/tool-chain-cost.mjs --seeds=11,37,7 --targetTools=18 --out=experiments/fixtures/tool-chain-scale/results.json
node experiments/tool-economics-l0.mjs
node tools/test-plan.mjs quick
```

说明：实验脚本不依赖安全垫；`tool-production-ladder` 默认自动跑 3 种子×3 模式，`tool-chain-cost` 默认 targetTools=6。所有 fixture 标为实验证据，不是 golden。

## 6. 测试与风险记录

- `node tests/industry-graph.mjs`：9 passed。
- `node tests/industry-economics.mjs`：3 passed（公式、只读、live 一致）。
- `node tools/test-plan.mjs quick`：exit 0，`failed: 0`（含经济/劳动/工具/产业图等 21 组，合并 `origin/main` 后复跑）。
- 合并 `origin/main` 时发现新 `stone-road` 组的两个实验命令只输出 JSON/对照表、没有 `PASS/passed` 字样，被 `resultOK` 默认规则误判失败；已在 `tools/test-plan.mjs` 为这两个结构化探针加入明确字段校验（JSON schema/kind/关键探针字段；d-log 对照表 l0 行），避免重复测试并让 `quick` 全绿。
- 未纳入 quick 的 `tests/game-api.mjs` 在本分支仍是旧严格边疆开局契约（如期望首日 food=86，而当前严格零库存分支为 0），运行有 14 项既有失败，与本轮新增 `industry.economics` 无关；若要把 game-api 纳入全绿门禁，应另立任务按严格边疆夹具更新测试，不在本轮伪装通过。
- 未解决风险：`industryToolEconomics()` 的 `methods/sortingRack/ladder5y` 是带 evidence 标签的实验常量，重跑实验后需人工同步；`manual T45` 仍是 sandbox 实验补丁非正式规则；专业模式首件工具慢包含 adaptive 策略建造时机因素；分料架是否保留应结合后续 50 人真实种子的缓存/运输收益再定，当前证据只支持“弱独立劳动升级”。
