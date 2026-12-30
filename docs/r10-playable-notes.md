# R10 标准难度可玩版（exp/r10-playable）

## 问题与目标

此前 R10 拆成农业日历、手磨并行、水磨物流、住宅供暖四条研究线，各自有实验报告，但玩家还拿不到一套可亲自试玩的完整体验：
- 农业仍按旧季历成熟，无法在春季整季播种、秋季抢收；
- 手磨固定 1 人，水磨在途粮只有 12 造成大量等料时间；
- 冬季柴耗只按总人数计，单住一栋木屋没有额外供暖负担，也没有木屋→石基住宅的升级选择；
- 每个研究线单独验证时都通过，合在一起后旧回归会暴露行为冲突。

本版把这些已验证改动收敛成**一套标准难度**，不再新增研究分支和大型参数矩阵。

## 解决方法（玩法—劳动时间反推）

| 模块 | 标准难度行为 | 实现位置 |
|---|---|---|
| 农业 | 春季 `growth=0` 整季可播种；夏秋两季积温成熟；春季窗口 90s、秋收窗口 45s；岗位数按 `ceil(N×6/(窗口×工具速度×0.75))` 动态编制，手动编制不被覆盖 | `src/16-fields.js`、`src/45-villager-ai.js` |
| 手磨/水磨 | 默认启用多人手磨（最多 5 人，动态补位），水磨负责连续大批量加工、手磨补峰值缺口；水磨在途缓冲 12→24 | `src/49-economy.js` |
| 住宅供暖 | 已入住的整栋住宅按床位热负荷计费：木屋 3 床、石基住宅 3 床×0.6、宿舍 4 床、议事厅 5 床。空屋不耗燃料；单人住木屋按整栋负担，合住分摊；石基住宅省 40% 但不免疫断柴 | `src/50-world-step.js`、`src/10-defs-buildings.js` |
| 石基住宅入口 | 桌面工具栏、阶段目录（craft）、移动端村落地页均可建；25 木+20 石、2×2、3 床 | `src/11-p2-hooks.js`、`src/33-build-sequence.js`、`src/69-mobile-tools.js` |
| 工具净劳动收益 | 农田工作间隔用工具速度 η，产量仍走既有 `yieldMult`（保留工具与产量/教育的既有接口，不新造科技树） | `src/45-villager-ai.js`、`src/12-p2-tools.js` |

### 回归兼容开关

旧 `tests/core.mjs` 的断言写死了旧日历、1.5s/农事间隔、静态 `ceil(N/5)` 岗位和按人耗柴。
源码保留 `globalThis.__R10_LEGACY__=true` 时回退旧行为；旧回归通过 `node tests/core.mjs --legacy` 运行。新标准行为由 `tests/r10-farm-impl.test.mjs`、`experiments/r10-housing-heat-probe.mjs`、`experiments/r10-playable-smoke.mjs` 覆盖。

## 实际结果

构建：`node build.mjs` 成功，43 模块，499,241 字节（`budget.mjs` 硬门禁 3/3；体积软提示超过 490k）。

回归：
- `node tests/core.mjs --legacy`：**252/252 passed**（105 个 sim）
- `node tests/r10-farm-impl.test.mjs`：**22/22**
- `node experiments/r10-housing-heat-probe.mjs`：**全部通过**（含单住木屋 3.24/冬、石屋 1.944/冬、断柴幸福下降、旧档恢复）
- `node tests/verify_housing_r3.mjs`：28/28
- `node tests/verify_family_r4.mjs`：44/44
- `node tests/verify_people_r5.mjs`：41/41
- `node tests/verify_frost_r5.mjs`：28/28（收获等待改为 20s 以匹配 6s 农事节奏）
- `node tests/verify_market_r5.mjs`：23/23
- `node tests/verify_r8_jobs.mjs`：28/28
- `node experiments/r10-playable-smoke.mjs`：**3/3**
  - 5 人开局 720s：四季口粮 `[20, 36, 0, 20]`、末口粮 19.6、柴 221.2、人口 6（无管理造房扩到 8 人后出现一次断粮，说明食物压力真实存在）
  - 25 人聚落 360s：12 住宅、45 畦田、1 水磨、末口粮 40.7、原粮 78、人口 22（约 1.5s 跑完）
  - 水磨+手磨 180s：水磨 1 人、手磨 1 人并行；水磨机内粮 24；口粮 20→79.8、原粮 240→128（含在途/机内）

## 需要重点审查

1. `src/50-world-step.js` 的 `buildingHeatRate/residentialHeatBeds`：整栋热负荷是玩法大改，单人住木屋现在按 3 床计费；请确认这是你想要的“早建大量单人房有供暖负担”。
2. `src/16-fields.js` `R10_FARM_LEGACY` 分支与 `src/49-economy.js` `R10_LEGACY` 开关：仅服务旧回归，正式玩法默认新行为；如果后续确定不再兼容旧存档/回归，可删除开关并同步旧测试。
3. `src/49-economy.js` `MILL_GRAIN_BUFFER=24` 是 R10-G2 短实验候选值，尚未经过整年多水磨、多仓/道路组合验证；目前供料仍按“中央堆场→粮仓数组顺序”，不是全局最近仓。
4. 手磨默认最多 5 人、cooldown 5s、`targetFoodPerPop=8.01` 是标准难度候选参数；石基住宅系数 0.6 同理。
5. 工具同时保留产量倍率 `yieldMult` 与速度 η，未做净劳动收益 `L=W(1-1/s)-C` 的进一步标定。

## 复现方式

```bash
cd /home/user/frosthold/_worktrees/r10-playable
node build.mjs
node experiments/r10-playable-smoke.mjs
node experiments/r10-housing-heat-probe.mjs
node tests/r10-farm-impl.test.mjs
node tests/core.mjs --legacy
node tests/budget.mjs
```

直接游玩：构建产物 `frosthold-threejs.html` 用浏览器打开；本版不修改主工作区、不 push。

人工试玩建议按三场景：
1. 5 人无工具开局：先别急着造房扩人口，观察春夏播种/秋收、柴与口粮曲线；
2. 造 1 座水磨并建石基住宅：观察手磨补位、水磨 24 缓冲、冬季柴耗差；
3. 25 人聚落：观察 12 户住宅 + 45 畦田 + 单水磨的运输与季节性瓶颈。

## 未解决风险

- 5 人短跑在 540s 出现一次口粮归零（无管理扩到 8 人），需要人工试玩判断是设计压力还是开局过紧。
- G2 的“就近粮仓供料/独立成品搬运”未实现；只改了缓冲深度。
- 尚未做真机浏览器抽帧/视觉审查（本轮仅无头与构建验证）。
- `frosthold-threejs.html` 约 499k，超过 490k 软阈值但硬门禁通过。
