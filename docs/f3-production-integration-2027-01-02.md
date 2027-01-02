# F3 自然森林生成正式接入（2027-01-02）

## 问题

F2/F3 实验脚本里的自然森林生成器一直只存在于 `experiments/wilderness-variants.mjs` 的源码补丁中，正式入口仍固定生成旧 F 地形。直接把 36×36 的默认生成器换成 F3 会带来两个风险：

1. 已有 36×36 旧 F 存档没有保存完整地形格，只保存了树木/岩石增减与建筑；读档时会按新生成器重建底图，导致地表石清除身份、树木格和可达性不一致。
2. 同一种子在不同入口（正式入口 vs 实验补丁）必须生成完全一致的地图，否则既有 F3 首年与四臂实验无法继续作为验收依据。

## 实现

- `src/00-scenario.js`：新增 `TERRAIN_VERSION_LEGACY=1`、`TERRAIN_VERSION_F3=2`；新世界按尺寸选择生成器（`max(w,h)>=36` 使用 F3，22×22 等小图保留旧 F）。旧存档缺少 `world.terrainVersion` 时按 version 1 处理；存档、世界列表记录、当前世界元数据、启动参数和快照校验都携带 `terrainVersion`。
- `src/00-scene.js`：把校准后的 F3 径向森林生成算法与随机流搬入正式生成函数 `generateF3Terrain`，旧 F 生成器保持原逻辑；`generateWorldTerrain` 按版本路由。F3 沿用实验校准时的自然径向布局，不调用旧 F 的前沿搬迁 `prepareFrontierLayout`。
- `src/30-bootstrap-input.js`、`src/60-persistence-loop.js`、`src/61-game-api.js`、`src/62-game-snapshot.js`：新建/重置/切换世界记录版本，存档读写校验版本，GameAPI `observe()` 暴露 `terrainVersion`，状态修订号包含地形版本，快照拒绝跨地形版本读取。
- `experiments/fixtures/wilderness/f3-mid719-32.json`：补写 `world.terrainVersion=2`，使生产入口可直接读回该合法 F3 存档（不再需要 `makeF3SourcePatch`）。
- `tests/core.mjs` T63.12：验证 36×36 正式入口为 `terrainVersion=2`、同种子两次启动网格/树木完全一致、存档写入版本并读回原图，22×22 仍为 version 1 且保留前沿布局。
- `experiments/f3-production-parity.mjs`：额外验证正式入口与 `makeF3SourcePatch(36)` 的 F3 网格/树木逐项一致；用旧 F 生成一份 36×36 存档并删除新增版本字段，模拟升级前旧档，确认可按旧地形/树木读回且与 F3 不同；检查 22×22 仍走旧 F。
- `experiments/f3-production-first-year.mjs`：通过正式入口 `?new=1&seed=...&size=36`、仅使用公开 GameAPI 建造/推进，重跑种子 1/2/719 的 360 秒开局探针。

## 实测结果

- `node experiments/f3-production-parity.mjs`：通过。同种子 36×36 生产网格/树木哈希与校准 F3 补丁一致、两次启动一致；旧 36×36 无版本存档读回原网格/树木（F 与 F3 网格哈希不同）；22×22 默认仍为旧 F。
- `node experiments/f3-production-first-year.mjs --seeds=1,2,719 --size=36`：3/3 个种子均存活、采集小屋与护林小屋完工；数值与上一轮 F3 首年探针同量级（食物不足阶段健康下降符合旧 F3 探针，未出现人口损失）。输出保存在 `survey/f4-f3-production-first-year.json`。
- `node tests/core.mjs --only=T63.12`：T63 全组 66 项通过；完整 core 回归见最终报告。

## 边界与后续

- 正式入口目前仍限制世界边长 18–36；64×64 生成器选择已按 `>=36` 指向 F3，但在世界尺寸上限/性能专项（P1–P6）开放前，64 地图仍只能通过研究入口或后续正式开放使用。
- F3 不运行旧 F 的前沿资源搬迁布局，因此 36×36 新世界的 `frontierLayoutPlan` 为空；开局依赖自然近郊容量（校准结果 30.17 高于旧 F 27.50）。首年探针按真实可放置采集点选择近郊最优站点，不依赖旧前沿布局。
- 未继续调整森林噪声参数；森林查询空间索引保留，查询专项停止。
