# 29→50 人合法自然增长实验（含 G2/G3 只读诊断）

本目录归档 2027-01-02 的合法经营实验与两个只读诊断。主报告见 `docs/food-growth-50-2027-01-02.md`。

## 做什么

1. `diagnose-gather-capacity.mjs`：在旧 G2 存档上复现历史 G3 迁建采集小屋动作，测量 A 放置前不扣占地、B `api.explain` 扣占地、C 竣工当秒三个时点的 `forageRangeStats`，并区分施工清障障碍树与施工窗口内 `lumberWork` 采伐。输出 `experiments/fixtures/food-growth-50/gather-capacity-legacy-g3.json`。
2. `diagnose-g2-storage.mjs`：复现 G2 第三年期末 t=4320 的仓储构成，核对 `foodCap=270` 全部为中央堆场容量，列出仓内即食 229.992、面粉 10、建筑面粉缓存 2、原粮批次可用余量 16.008（磨坊预留 12）、地面原粮 39.107（8 批）及 120s 推进运输结果。输出 `experiments/fixtures/food-growth-50/g2-storage-diagnose.json`。
3. `food-growth-50-experiment.mjs`：从 G2 合法 29 人存档出发，只用公开 `GameAPI` 动作做 29→50 自然增长经营，达到 50 后继续稳定 3 年，归档合法存档与年度指标。

## 起点

- 旧 G2 精确复现命令（需在旧代码工作树 `0a63acc`，如 `/home/user/frosthold/_worktrees/food-expansion`）：
  ```bash
  node experiments/food-growth-50/make-g2-save.mjs --out=/tmp/pop29-g2-legal-save-4320.json
  ```
  本次用于诊断和增长实验的起点是 `experiments/fixtures/food-growth-50/pop29-g2-legacy-save-4320.json`（在 `0a63acc` 上重放旧 G2 策略导出，t=4320、pop29、food 229.992、groundRaw 39.107、foodCap 270）。最新主干从 25 人存档重放同样动作会因 `bcc93ea` 调度/来源选择变化得到略不同的年度末值（见 `pop29-g2-legal-save-4320.replay.json` 与报告第二节）。
- 该存档在最新主干（`4fd5c2a`，及合并 `origin/main=3a8fe46` 后）可原生载入，即时仓储分解与旧 G2 一致；后续所有扩建均由公开 GameAPI 执行，动作记录在 `food-growth-50-raw.json.gz` 的 `actions`/`expansions`。

## 运行

```bash
node build.mjs
node experiments/food-growth-50/food-growth-50-experiment.mjs --max-years=15 \
  --out=experiments/fixtures/food-growth-50/food-growth-50-raw.json.gz
```

- 默认保存目录：`experiments/fixtures/food-growth-50/saves/`（达到 50 存档 `pop50-reached-save-t5280.json`、稳定期末存档 `pop50-stable-3y-save-t6480.json`）。
- `--out` 以 `.gz` 结尾时自动 gzip（level 9）；摘要始终写明文 `-summary.json` 便于读取。解压查看：`python3 -c "import gzip; print(gzip.open('experiments/fixtures/food-growth-50/food-growth-50-raw.json.gz','rt').read())"`。
- 单次约 2.5–3 分钟；在 `origin/main=3a8fe46` 上重跑与基线运行（除计时/存档文件元信息外）实验指标逐字段一致。
- 两个诊断脚本需在旧代码 `0a63acc` 下运行以复现历史 G2/G3 数值（在最新主干运行只能得到近似/不同轨迹）：
  ```bash
  FROSTHOLD_HEAD=/home/user/frosthold/_worktrees/food-expansion \
  node experiments/food-growth-50/diagnose-gather-capacity.mjs \
    --save=.../pop29-g2-legacy-save-4320.json --out=.../gather-capacity-legacy-g3.json
  FROSTHOLD_HEAD=/home/user/frosthold/_worktrees/food-expansion \
  node experiments/food-growth-50/diagnose-g2-storage.mjs \
    --save=.../pop29-g2-legacy-save-4320.json --out=.../g2-storage-diagnose.json
  ```

## 经营规则摘要

- 食物目标 50×8×1.2=480/年：合法采集最高容量候选先补 1 座（规划容量按 0.9 年化），再按 8/块补耕地；达到 50 后仍按同一目标补缺口。
- 住房：`pop<50` 且空床 0 时每次最多 2 座民居（7 木/座，3 床）。
- 食物仓储：预计仓容（含在建粮仓×120）< max(人口,50)×8+80=480 或利用率≥85% 时补粮仓（5 木/座，上限 3）。
- 燃料：夏/秋/冬覆盖<1.2 或有缺口时补劈柴场（4 木/座，上限 3）。
- 工具：备货覆盖<0.65 或库存<岗位×0.5 且石料≥5 时，优先铁匠铺（7 木 5 石，上限 2），否则矿场（5 木 5 石）。
- 不建工业堆场（warehouse）：无局部材料仓储/运输瓶颈，且 5 石会挤占第二座铁匠铺所需的有限石料。
- 不修改任何生产配方、农业单产、采集产量、派出权重或经济参数；未注入人口/资源/免费建筑。

## 输出文件

- `experiments/fixtures/food-growth-50/food-growth-50-raw.json.gz`：完整原始结果（initial/startAfterActions/actions/expansions/rejectedBuildActions/managerDecisions/toolPolicyLog/reached50/stability/stop/final/yearRows/stableFullYears/yearBoundarySnapshots/seasonSnapshots/cpu/ledgerSummary）。
- `experiments/fixtures/food-growth-50/food-growth-50-raw-summary.json`：精简摘要（含 37 条扩建与 6 年年度指标）。
- `experiments/fixtures/food-growth-50/saves/`：两个原生存档（最新主干的 `sim.save()` 产物，非实验钩子格式）。
- `experiments/fixtures/food-growth-50/gather-capacity-legacy-g3.json`、`g2-storage-diagnose.json`：两个诊断原始数据。
- `experiments/fixtures/food-growth-50/pop29-g2-{legacy,legal}-save-4320.json` 与 `.replay.json`：旧/新主干 G2 存档与重放记录。

## 口径与限制

- `FOOD_PATCH`/`normalizeFlow` 沿用 `experiments/food-expansion` 的 `p2.food.add/consume/consumeKind` 口径；`primary` 为农场粮+菜+采集+狩猎+渔业，`processingNet` 为面包产出−磨粉耗粮。
- 播收率来自 `labor-ledger` 事件：sow 地块数/年末完工耕地数，收获原粮地块数/播种地块数；霜害为 `frost` 事件地块数。
- 施工工时为逐秒末状态采样（`work` = clearingSite/building/working 且 `job.id` 指向工地；`haul` = 工地配送/往返相关状态；`toBuild` = 前往施工），精度 1 游戏秒，不等于精确人秒账本；`costActual.wood` 以完工 `b.materialsDelivered` 核对（每座等于定义木材成本），石料按放置时实际扣除。
- CPU 墙钟包含高频采样/季度 `api.observe()`/经营决策，非独立基准；仅作纵向参考。
- 森林采集容量按小屋 `forageRangeStats` 求和，多座小屋可能共享同一森林季节账本；本实验只有 #2/#56 有容量且很小。
- 燃料存在持续的小型冬季供热缺口（稳定期 34–90s/年，物理木柴未归零、健康最低 69.5），根因需逐屋诊断；不把本 22×22 的 53 人结果外推到 100 人，百人建议在 36/64 地图另做合法增长实验。
