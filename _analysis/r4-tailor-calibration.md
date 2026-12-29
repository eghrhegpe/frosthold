# R4 裁缝铺标定：浏览器验收 + 确定性数值探针

- 工作区：`/home/user/frosthold/_worktrees/r4-tailor-scenario`
- 分支：`exp/r4-tailor-scenario`（基于 `main` = `c6fd003`，Round 2/3 已整合）
- 范围：把 `src/18-tailor.js` 的裁缝铺原型补成可验收状态；**不改默认数值、不改 `golden.json`/`core.mjs` 既有断言、不改 `REPORT.md`**。
- 结论：S28 浏览器场景 8/8、S24 回归 8/8、core 132/132、探针 10 条不变量全过。`k=0.30` 仍只能作为**未标定占位值**：本轮只证明公式与接线正确，不证明经济平衡（见 Q4）。

## 1. 改动文件

| 文件 | 性质 | 说明 |
| --- | --- | --- |
| `tests/scenarios/s28_tailor.py` | 新增 | S28.1–S28.6 浏览器场景（8 个 check），`from audit import check, open_game, launch`，内部标签统一 `S28.` |
| `experiments/tailor/clothes-impact-probe.mjs` | 新增 | 纯 Node 确定性探针；正则从 `src/18-tailor.js`、`src/50-world-step.js` 提取常量，不跑浏览器、不改生产代码 |
| `_analysis/r4-tailor-calibration.md` | 新增 | 本文件 |
| `src/18-tailor.js` | **未改** | 未发现必须在本轮修的真实数值/逻辑 bug；候选问题均为既有设计或视觉/经济待办，见 Q5 |

`frosthold-threejs.html` 由 `node build.mjs` 重新生成，但构建产物不入库（`.gitignore`）。

## 2. 已核对的规则与文案（来自源码，非测试臆造）

- 建造条：`p2.addBuildButton('tailor','🧥 裁缝铺 · 25木')`（`src/18-tailor.js:69`）。
- 建造页行：`['tailor','裁缝铺','25 木材','每 6 秒消耗 2 皮革缝制 1 成衣；成衣覆盖率降低冬季柴耗（原型数值未标定）']`（`:70`）；生产说明 `:72`。
- 放置规则：裁缝铺**没有**自定义 `p2.placeRules`，走 `canPlace` 基础规则（领地/水域/坡度/占地占用）。森林可作为占地内障碍被清障，不像狩猎小屋要求“森林旁 ≥3 格”。
- 生产：`p2.jobs.tailor.work` 每周期先校验 `leather>=2`，立即扣 2 皮革、`leatherUsed+=2`，再 `dropGoods(v,b,'clothes',1)`（`:57-66`）。`clothes` 不是 food/hunter/tool/rawGrain，`finishLot` 走通用分支 `resources.clothes += gain`、`deliveries.clothes += gain`（`src/42-harvest.js:63-76`）。
- 覆盖率：`p2ClothesCoverage()=clothes/max(1,pop)` 并 clamp 到 `[0,1]`（`:28-31`）；乘数 `1-k*coverage`，`k=P2_CLOTHES_FUEL_K=0.30`（`:16,33-35`）。
- 冬季接线：仅 `seasonIndex===3` 且 `resources.clothes>0` 时走乘数分支，否则原始 `pop*dt*.012`（`src/50-world-step.js:40-46`）。clothes=0 时两者数值相同（乘数为 1），默认轨迹不变。
- 总览：追加两行 `pageSection`（不新增 `.statCard`）：
  - `衣物与裁缝 · 成衣 N 件（全员覆盖 P%）`（`:75-79`）；
  - `工具/皮革台账 · …；皮革累计入库 D（库存 L，裁缝消耗 U）`（`:83-95`）。
  - 既有 `矿冶与工具`（`src/12-p2-tools.js`）、`狩猎与皮革`（`src/14-p2-hunter.js`）行保持原样。
- 存档：新开局 `resources.clothes/deliveries.clothes/resources.leatherUsed` 缺省为 0（`:19-21`）；`p2.afterLoad` 对非有限/负数做 clamp 回填（`:98-105`）。`leather` 本身由 `src/14-p2-hunter.js` 的 `p2.ensureResource/ensureDelivery` 回填。

## 3. 实测输出

### 3.1 浏览器场景 `s28`（8/8 通过）

命令：`FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s28`

- **S28.1** 建造条精确文本 `🧥 裁缝铺 · 25木`；建造页卡片含「裁缝铺 / 25 木材 / 2 皮革」；点「放置」后 `F.mode==='tailor'` 且面板关闭。
- **S28.1b** 默认放置：找到空地 `(-9,2)` 可放；水域 `(-10,-10)` 与已占用的议事厅 `(0,0)` 均被 `canPlace=false` 拒绝；森林格作为清障障碍可接受（本轮记录为 `forest={x:-9,z:-3}`，未把“必须能放森林”写成强断言，因为清障是施工阶段行为）。
- **S28.2** 免费建造（`placeBuilding(...,true)`，另补 300 木/石）后约 108.8 游戏秒完工；关停其余岗位、结算在途搬运后把皮革置 10，连续产出 5 件：
  - `resources.clothes 0→5`，`deliveries.clothes 0→5`，差值均为 5；
  - `resources.leatherUsed 0→10`，`resources.leather 10→0`（`Δleather=-10=-2×5`）；
  - 采样到村民 `carry==='clothes'`（搬运中），完工后岗位状态回到可再分配。
- **S28.3** 置 clothes=2、pop=5 渲染总览：
  - 衣物行精确为 `衣物与裁缝 · 成衣 2 件（全员覆盖 40%）`；
  - 台账行含 `皮革累计入库 0（库存 0，裁缝消耗 7）`（工具段为既有输出）；
  - `.statCard` 仍为 **6** 张；`矿冶与工具`、`狩猎与皮革` 行仍在。
- **S28.4** 同人口（5）、同窗口（60 s 冬季、`firewood=1e5` 避免钳零、关停生产并结算在途）：
  - clothes=0：实际耗柴 **3.600**（期望 `5*60*.012=3.6`）；
  - clothes=5（满覆盖）：实际耗柴 **2.520**（期望 `3.6*0.70=2.52`）；
  - 比值 **0.700**，与 `1-k` 一致；`seasonTime` 未跨季（窗口 60<90）。
  - 说明：`p2` 是 ES module 顶层绑定，`page.evaluate` 无法直接调 `p2.clothesCoverage()`；覆盖率函数的行为由总览百分比与 Node 探针双侧覆盖。
- **S28.5** 存档重载：`clothes=7 / leatherUsed=12 / deliveries.clothes=3 / leather=5 / deliveries.leather=9` 原样保留。
- **S28.5b** 旧档删除 `resources.clothes`、`resources.leatherUsed`、`deliveries.clothes` 后重载，三者回填 **0**。
- **S28.6** 三个浏览器上下文均无 `pageerror`。

> 测试过程修复（非生产代码）：S28.5b 最初在同一共享 context 里删字段后立刻开新页，旧标签页的 5 s 自动保存/可见性保存会把字段写回，表现为回填失败（这是**测试时序问题，不是存档 bug**）。最终改为把旧档 JSON 经 `add_init_script` 播种到**独立 browser context**，彻底隔离其他标签页的写入。

### 3.2 回归 `s24`（8/8 通过）

`python3 tests/audit.py frosthold-threejs.html s24`：S24.1–S24.7 全过；总览仍为 6 张 statCard、4 个目标芯片与「最近事件」行；柴火/原粮/住房 blocker、事件账本、存档均不回归。

### 3.3 核心测试

`node tests/core.mjs` → **132/132 passed; booted 53 fresh sims**（本轮未改 `src/`，与基点一致）。

### 3.4 数值探针

`node experiments/tailor/clothes-impact-probe.mjs`（常量由源码正则提取，输出可复算）。关键表：

pop=5、完整冬季 90 s：

| clothes | 覆盖率 | fuelMult | 冬季耗柴 | 省柴 |
| --- | --- | --- | --- | --- |
| 0 | 0% | 1.000 | 5.400 | 0.000 |
| 5 | 100% | 0.700 | 3.780 | 1.620 |
| 10/20 | 100%（封顶） | 0.700 | 3.780 | 1.620 |

覆盖率网格（pop=8）：0/25%/50%/100% 对应耗柴 8.640/7.992/7.344/6.048，省 0/0.648/1.296/2.592。

皮革吞吐：20 皮 → 10 衣（`floor(20/2)`）；5 人满覆盖需 5 衣 = **10 皮革**；满覆盖下每件成衣每冬约省 0.324 柴（每皮革约 0.162 柴）。pop 缩放：1/5/10/20/40 人满覆盖分别省 0.324/1.620/3.240/6.480/12.960。

10 条不变量（覆盖率 clamp、pop=0 兜底、mult(0)=1、mult(满)=0.7、皮革取整、裸耗柴 5.4、满耗柴 3.78）全部 PASS。

## 4. k=0.30 是否合理

- **可确定的只有算术**：满覆盖最多把冬季柴耗降 30%；5 人一冬省 1.62 柴，代价是 10 皮革（约对应 1 名猎人 10 个 6 s 周期的产出，未计搬运/寻路/森林限制）。
- **不能据此判定平衡**：本轮没有多 seed 对照局，也没有接入真实冬季长度、劈柴场供给、猎人在岗率、人口增长与断粮/减员链路。`k=0.30` 是 `src/18-tailor.js` 自标注的未标定原型值，建议维持，待 R4 之后的平衡实验（同 seed、同人口/时长的 clothes=0 与满覆盖 A/B，含皮革机会成本）再调。探针只固化公式，不替代该实验。

## 5. 遗留风险 / 整合注意

1. **衣物无耐久、无上限、无第二出口**：`clothes` 只增不减；覆盖率在 `clothes>=pop` 后封顶，多余成衣零边际收益（探针 [1]）。后续若要持续皮革需求，需要磨损/换季消耗、上限或新用途（如旅商/贸易）。
2. **皮革是竞争资源**：基线已合入旅商 `src/19-almanac.js`（约 2 皮革换 12 口粮，玩家手动触发）。裁缝解决冬季柴耗缓冲、旅商解决即时口粮，二者共用皮革；本轮未做机会成本与平衡耦合，整合时不要把“裁缝省柴”误当成皮革的唯一出口。
3. **搬运视觉仍是石料样式**：`dropShape('clothes')` 落到默认 `stone` 分支（`src/42-harvest.js:4`），地面堆与村民携带图标显示为石料；入库数值正确。要修需为 clothes 增加独立形状/材质（可复用 `mats.fur`），属纯视觉增强，本轮按最小改动未动。
4. **皮革耗尽时岗位“空转”且无提示**：`tailor.work` 在 `leather<2` 时返回 false，村民留在岗位按 6 s 重试（钩子契约允许）；对比猎人森林采光会 `releaseVillager` 并 `message`。玩家需暂停建筑或补皮革才能释放劳动力。是否改成退岗+提示是 UX/行为变更，本轮按“不改默认行为”未改；若改需同步新增/调整浏览器断言。
5. **先扣皮革、后入库成衣**：皮革在 `work` 开始即扣并计入 `leatherUsed`，成衣要等搬运到堆场才进 `resources.clothes/deliveries.clothes`；若中途拆除/中断，可能出现“皮已扣、衣未入库”。这与铁匠铺等既有生产链一致，非本轮新引入。
6. **冬季门控与覆盖率函数的一致性**：`src/50-world-step.js:41` 用 `resources.clothes>0` 决定是否走乘数分支；`p2ClothesFuelMult()` 在 clothes=0 时本身返回 1，两条路径数值等价。若未来出现负衣物钳制、衣物消耗或第二个柴耗来源，注意保留“clothes=0 走原始表达式、默认轨迹逐位不变”的回归保护。
7. **旧档迁移范围**：本轮只补 `clothes/deliveries.clothes/leatherUsed`；`leather` 等由 `14-p2-hunter.js` 负责。极端损坏（`resources` 整体缺失）沿用 `load()` 的默认对象路径，行为与既有切片一致。
8. **编号与发现机制**：场景文件必须名为 `s28_tailor.py`（`audit.py` 按 `s<N>_` 自动发现）；s28 已分配给裁缝，勿与后续切片重号。`experiments/tailor/` 为新增目录，不影响 `tests/core.mjs`（Node 核心测试不扫 experiments）。

## 6. 复现

```bash
cd /home/user/frosthold/_worktrees/r4-tailor-scenario
node build.mjs
node tests/core.mjs
node experiments/tailor/clothes-impact-probe.mjs
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s28
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s24
```

浏览器测试经 `tests/harness.py` 全机锁串行；只跑 s28/s24，不跑全量 audit。
