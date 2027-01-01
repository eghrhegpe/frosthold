# 渔夫小屋（fisher）— 正式 D 规则

> 当前口径：`origin/main` 的 formal D 食物/工时迁移（`5f989c7`）。旧版 `q(W)=0.5+0.12W` 与“无季节账本”的描述已废弃。

## 规则

- 建筑：`buildingDefs.fisher`，2×2，2 个岗位，12 木材，半径 4.5 格；要求至少 1 个正交相邻水格、未被占用的有效水域 ≥3 格。
- 排他：稳定建筑 ID 先下单者（含施工工地）优先占用半径内的水格；后来小屋只计算剩余水格。暂停施工、停产、存读档保留占用；取消蓝图或拆除已完工小屋释放占用。水磨不参与水域排他。
- 季节额度：`resources.fisheryForage` 以 `year*4+seasonIndex` 为世界季节键，按实际水格记录本季是否已消费。每个有效水格每季最多产出 1 批，因此单屋年上限 = 有效水域格数 × 4。
- 单批产量：固定 1 蛋白/人，不再按水域大小浮动，也不乘市集/学校等非工具产量倍率。`p2.jobs.fisher` 每批先扣 1 个未消费水格再交付 1 蛋白；`seasonRemaining` 为 0 时停止派工，下季自动恢复。工具只缩短工时（满工具 6 秒、裸手 10 秒）。
- 拆建语义：同季内拆除/重建不会重置已消费水格（防止刷额度）；只释放尚未消费的重叠水格。旧存档已超本季额度的消费记录保留，不截断、不退款。没有鱼群数量/繁殖状态，也没有按鱼群恢复的机制。
- 展示/接口：放置预览、检视、HUD、`observe()`、`explain()` 共用 `fisheryStats()`，返回 `waterCells/rawWaterCells/sharedWaterCells/seasonCapacity/seasonRemaining/batchYield/ready/reason` 等字段；总览显示本季剩余额度。

## 验证

```bash
node build.mjs
node tests/verify_fisher.mjs   # FISHER CONTRACTS 43/43
node tests/game-api.mjs        # 23 passed
node tests/economy-conservation.mjs --quick   # 70/70
```

F5 覆盖先下单/暂停/停产/存档/拆除/水磨共置；F6 覆盖整格消费、1 粮尾额、耗尽停产、同季重建不刷新、跨季恢复与失水停产。模型与主要实现位于 `src/14c-p2-fisher.js`，测试在 `tests/verify_fisher.mjs`。
