> 后续说明（2027-01-02）：并行提交 `bcc93ea` 已把工业堆场 V1 正式化到 `src/26-industrial-warehouse.js`（3×3/容量60/8木5石/wood,stone,ore 三开关/持久化/拆除/UI，测试 `tests/industrial-warehouse.mjs` 7/7）。本页保留原型阶段的修复与 T0/T3/T4 对照记录；生产实现上的区域消费复跑见 `docs/wilderness-f4-regional-consumption-2027-01-02.md`。

# 工业仓库原型修复后：T0 / T3 / 仓库探针（非合法 T4，2027-01-02）

> 本文替代 `docs/tool-warehouse-proto-32.md` 中旧原型产出的结果。旧结果受 `stockpileApproach` 在“环形站位全被返程搬运工占据”时缺少中央堆场兜底、以及 `reserveLot`/`finishLot` 缺少 `markDispatchDirty` 的缺陷影响；旧表中“仓库使直接工具劳动 +186.5 人秒”的结论作废。

## 问题与修复

- **现象**：F3 32 人夹具推进 120 秒，无补丁交付木材 11、地面余木 5、中央木材 667；旧仓库补丁即使不放仓库也有交付 0、余木 17，搬运工在 `return` 反复重试，24 名空闲居民无法接货。
- **根因**：`experiments/warehouse-prototype-runtime.js` 重写的 `stockpileApproach` 丢掉了原版“环形站位全被返程搬运工占据时退回堆场全部交付格”的兜底；同时 `reserveLot` / `finishLot` 缺少调度脏标记。
- **修复**：兜底条件改为 `if (!ap)` 并退回全部交付格；补齐 `markDispatchDirty('reserveLot' / 'reserveLot.worker' / 'finishLot')`。`tests/warehouse-prototype.mjs` test 8 覆盖占满环形站位时的堆场兜底；test 6 增加无仓库完整存档摘要对拍和负控。

## 固定实验条件

- 世界夹具：`experiments/fixtures/warehouse-fixture-seed77-12y.json`（seed 77、12 年、32 人、工具库存 20）；先合法停用矿场/铁匠铺推进 900 秒得到低工具库存分叉（工具 20→9，t=5220）。
- 期限：720 秒；脚本 `experiments/tool-warehouse-proto-32.mjs --arms=T0,T3,T4 --seconds=720`。
- T0：原单矿链，不迁建（mine (3,7)）。
- T3：合法拆除旧矿并在 `(-5,-5)` 新矿点重建（已计拆除/新建成本与工期）。
- T4 探针：T3 + 在矿场/铁匠铺旁**免费 seedBuild** 仓库（容量 60，只接受木/矿，9 格占地）；不计 8 木 5 石与工期，不支持石材，因此只是机制探针，不是合法 T4 结论。

## 修复后结果（720 秒）

| 指标 | T0 原单矿链 | T3 合法迁建 | T4 探针（免费仓库） | T4 − T3 |
| --- | ---: | ---: | ---: | ---: |
| 工具库存 期初→期末 | 9→20 | 9→19 | 9→19 | 0 |
| 工具入库 / 矿石入库 | 19 / 38 | 19 / 37 | 19 / 40 | 0 / +3 |
| 直接工具劳动人秒（矿+铁匠+矿运+铁匠补料） | 3738.3 | 2108.2 | 1981.8 | **−126.4** |
| 矿石搬运岗位人秒 | 2708.8 | 1271.2 | 1073.9 | **−197.3** |
| 工具回运人秒 | 329.1 | 256.5 | 279.9 | +23.4 |
| 矿→堆场/仓库平均交付秒 | 59.27 | 18.64 | 12.43 | **−6.21** |
| 食物 / 木材 / 矿石入库 | 117.0 / 118 / 38 | 126.5 / 110 / 37 | 117.5 / 115 / 40 | −9.0 / +5 / +3 |
| 仓库期末库存 | — | — | 木 60 / 矿 0（满载） | — |
| 仓库统计 | — | — | 入库木 77/矿 33；领料木 17/矿 33；施工取用 0 | — |

仓库统计来自 `warehouseStats`：`deposited.wood=77, deposited.ore=33`，`inputFromWarehouse.wood=17, inputFromWarehouse.ore=33`，`constructionFromWarehouse.wood=0`。木把容量占满 60，而矿石基本随进随出；这再次说明“只增加容量/接受种类”会让无本地消耗的木材占满仓库，消费端是否愿意从仓库领料、以及是否应接受本地无需求的物资，仍是正式化必须解决的问题。

## 结论与边界

1. 旧原型缺陷修复后，T4 探针在 T3 单矿链上**不再表现为直接工具劳动增加**：直接工具劳动 2108.2→1981.8（−126.4），矿石搬运 1271.2→1073.9（−197.3），矿→仓平均交付 18.64→12.43 秒；工具产出仍持平（19）。旧结论“仓库没有独立增量/工具劳动反而 +186.5”受缺陷影响，不能再用。
2. T0→T3 的合法迁建收益仍远大于仓库探针：直接工具劳动 3738.3→2108.2（−1630.1），矿→堆场交付 59.27→18.64 秒。空间布局（把矿放到铁匠铺附近）仍是主收益来源。
3. T4 仓库是免费 seedBuild、只支持木/矿、容量满载；不能据此给正式造价/容量定论，也没有证明带正式 8 木 5 石造价与工期后仍净收益。需在下一个合法仓库场景（外围木材/井口矿石消费端）验证。
4. 仓库不增加食物仓容；`docs/industrial-warehouse-design-2027-01-02.md` 中的 V1 契约仍需在正式实现时覆盖石材、持久化、拆除回退与消费端领料。

## 复现

```bash
cd /home/user/frosthold/_worktrees/f4-convergence
node build.mjs
node tests/warehouse-prototype.mjs
node experiments/tool-warehouse-proto-32.mjs --arms=T0,T3,T4 --seconds=720 \
  --out=/home/user/Doubao/chats/38463150685793026/frosthold-play/survey/f4-tool-t0-t3-t4-fixed.json
```
