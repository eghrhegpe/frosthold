# 29 人村庄合法食物扩产实验（G0–G3）

本目录归档 2027-01-02 的合法经营实验：从同一份 25 人合法存档（`experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json`，seed 2027，t=3240 春初）出发，**只通过公开 GameAPI** 执行真实建造/拆除操作，不注入资源、不改生产规则、不修改派工权重，然后只调用 `api.advance(1)` 推进 3 个游戏年（1080 秒）。

## 四臂

| 臂 | 玩家操作（t=3240 一次执行） | 说明 |
|---|---|---|
| G0 | 不操作 | 直接复用 `experiments/fixtures/winter-fuel-gate/food-collapse-pop25-3y.json.gz`，不重跑 |
| G1 | 合法新增 8 块单格耕地 | 每次读 `api.sites('plot', 5)`（紧邻现有田块优先、距堆场次之），按合法性排序执行 `build` 直到成功 8 块 |
| G2 | 合法新增 12 块单格耕地 | 同上，目标 12 块 |
| G3 | 迁建失效的 34 号采集小屋 | 先读 #34 森林历史与全部合法 `api.sites('gather', 2000)` 候选；`demolish #34` 后 `build gather` 到生态容量最高的合法位置 (-6,-3) |

- G1/G2 的新田会真实占用清障、材料运输、施工、播种、收割与运输工时；单格耕地建造成本 `wood=1`，由工地材料配送扣除，不是免费生成。
- G3 的 34 号小屋位于 (6,10)，半径 4.5 格内 11 棵历史树记录全部 removed、0 成熟树、0 树苗，当前 `forageRangeStats` 容量 0；半径 8 格内 56 棵中 52 棵 removed。拆除返还 1 wood，迁建到 (-6,-3) 需 3 wood + 清 1 棵树，竣工后实测生态容量 14.5/季（规划时 16，清障后 17 格生境/45 棵成熟树）。

## 统计口径

- 即食食物收支沿用 `experiments/winter-fuel-gate/food-collapse-diagnose.mjs` 的 `p2.food.add/consume/consumeKind` 包装口径：`F = resources.food`（原粮+面包+蔬菜+蛋白+水果）；面粉、机内原粮、地面待入库粮进 `pipeline`，不混入 `F`。
- 年度 `flows` / `conservation` 与 G0 同口径；新增 `startPhysical/endPhysical/physicalDelta`（`F + 地面待入库 + 机内原粮`）用于识别 G2 第三年“已收割但期末仍在地面待入库”的 39.1 份粮。
- 农田指标来自 `experiments/labor-ledger.mjs` 的 `sow`、`drop(crop)`、`frost` 事件：
  - `sowCompletionRate = 春季播下地块数 / 春季末可播完工地块数`；
  - `harvestCompletionRate = 当年收获地块数 / 春季播下地块数`；
  - `actualYieldPerHarvestedPlot = 当年 drop 原粮总量 / 收获地块数`；
  - 新增地块单独统计 `newPlotsSown`、`newPlotsHarvested`、`newPlotsHarvestAmount` 与每块地的完工/清障/播种/收获时间。
- 劳动人秒来自劳动账本 `byRole`，`farm` 为耕地岗位总在册时长（work/walk/haul/wait/idle/other），`constructionClearing` 汇总 `construction:*`、`construction-supply:*`、`clear:*`、`transport:clearing`。
- 其他产业产出取账本 `commodityProduction` 与期末资源；G0 归档数据没有劳动账本，故劳动对比仅覆盖 G1–G3。

## 运行

在已检出本提交的仓库根目录执行：

```bash
node build.mjs
node experiments/food-expansion/food-expansion-experiment.mjs \
  --arms=G1,G2,G3 \
  --out=/tmp/food-expansion-3y.json
```

- 全量约 2.5 分钟（G1 ≈57s、G2 ≈48s、G3 ≈41s）。
- 默认参数：`--save=experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json`、`--g0=experiments/fixtures/winter-fuel-gate/food-collapse-pop25-3y.json.gz`、`--seed=2027`、`--years=3`。
- 脚本每次启动都从原始存档重新加载游戏；G0 不推进，直接从归档压缩 JSON 读取。
- 归档原始数据为 `experiments/fixtures/food-expansion/food-expansion-3y.json.gz`（含 `g0Baseline`、三个手臂的 `actions`、`newBuildings`、`history`、`snaps`、`events`、`yearRows`、`seasonRows`、`laborYears`、`fieldYears` 等）；解压即为本次报告使用的完整 JSON。

## 输出要点

- `arms.G1/G2/G3.actions`：每条合法操作的完整请求、tick 时刻、成败、结果、woodDelta/stoneDelta。
- `arms.*.history`（G3）：#34 半径 4.5/8 格森林历史、拆除前后合法采集候选 Top20、选定位置与理由。
- `arms.*.newBuildings`：新增田/采集小屋的坐标、清障对象数、材料需求、阶段时间线（clearing→materials→complete）、竣工相对时间、材料交付数。
- `arms.*.yearRows/seasonRows`：逐年/逐季收支、守恒残差、物理库存、地面待入库、零库存秒数、早霜损失。
- `arms.*.laborYears/fieldYears/commodityProductionYears`：农业播收指标、劳动人秒、其他产业产出。

## 边界

- 只读推进，无玩家中途扩田/交易/覆盖动作；三臂所有操作都在 t=3240 春初完成。
- 32 人存档未在本实验中使用；G0 对照来自已归档 25 人诊断。
- G2 12 块新田使物理食物在第三年末逼近 270 的食物仓容上限，39.1 份已收获粮留在地面待入库；这是仓储上限，不是生产不足。
- `docs/food-expansion-2027-01-02.md` 为结论报告。
