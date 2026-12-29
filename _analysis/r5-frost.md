# R5 · Phase 4.3 早霜冻害实验原型（复用年鉴预警）

- 日期：2026-12-29
- 基线：`origin/main` @ `0f072f8`（R2/R3/R4 已整合）
- Worktree：`_worktrees/r5-frost`，分支 `exp/r5-frost`
- 范围：默认关闭的可运行实验；复用 `19-almanac.js` 的 `frost_warning` 预警、`p2.onStep`/`p2.ledgerTypes`、既有收获与存档链路；不另起灾害/事件/账本框架。

## 1. 结论

秋末预警后，开启 `resources.frostExperiment` 的局会在固定时刻对仍在地里、未覆盖的作物按比例减产；玩家可在预警窗口内花木材覆盖保温。关闭开关时模拟、随机流、存档结构与 golden 全部不变（`core.mjs` 132/132，含 T6.2 golden）。

实测：

```text
node build.mjs
→ 36 modules, 375552 bytes

node tests/core.mjs
CORE SUMMARY: 132/132 passed; booted 53 fresh sims; 36900 ms total

node tests/verify_event_catalog.mjs
Event catalog verification: 133 passed, 0 failed

node tests/verify_frost_r5.mjs
Frost R5 verification: 28 passed, 0 failed

python3 tests/audit.py frosthold-threejs.html s32
SUMMARY: 8/8 passed; 0 failed

python3 tests/audit.py frosthold-threejs.html s25 s24
SUMMARY: 18/18 passed; 0 failed   （s25 10/10，s24 8/8）
```

## 2. 与现有 frost_warning 的复用关系

不新增预警系统。`19-almanac.js` 仍按原条件（`seasonIndex===2`、`seasonTime>=80`、有在田作物、本季未记）在 `almanacTick()` 里写 `frost_warning` 账本与实时横幅。R5 只做两件事：

1. **降霜结算**：`50-world-step.js` 的季节分段循环在 `seasonTime` 推进后、换季前调用门控钩子 `p2.frostCheck()`；`24-frost.js` 在 `seasonTime>=86`（默认）且本游戏年未结算时，给在田作物打减产标记并写 `frost_damage`。
2. **横幅扩展**：`19-almanac.js` 的 `almanacLineHtml()` 在原预警文案处调用两个可选钩子：
   - `p2.frostWarningText(w)`：关闭时返回 `null`，原文案逐字保留；降霜后换成「已降临 · N 畦减产 50%」。
   - `p2.frostBannerActions(w)`：预警窗口内输出「覆盖保温」按钮（`data-frost-action="cover"`），降霜后不输出。

账本类型经 R4 已有的 `p2.registerLedgerType()` 注册（`frost_damage`、`frost_cover`），没有改 `17-causal-ledger.js` 的静态 `P2_LEDGER_TYPES`。`verify_event_catalog.mjs` 的 `EXPECTED_TYPES` 同步补到 15 项（断言未放松，反而新增了类型目录/明细/写入覆盖）。

## 3. 时序、公式与常量

全部为固定确定性时序，不调用 `Math.random`/`rnd()`（`verify_frost_r5.mjs` F6.1 剥注释后静态校验）。

| 常量（`24-frost.js` 的 `FROST_CONFIG`，可经 `p2.frost.config` 改） | 默认值 | 说明 |
|---|---|---|
| `hitAt` | 86 s | 秋末第 86 秒降霜；预警仍由 19 的 `ALMANAC_FROST_WARN_AT=80` 触发，即提前 6 秒 |
| `loss` | 0.5 | 未覆盖作物收获产量系数为 `1-loss=0.5`（基准 `cropDefinitions.barley.yield=6`，霜后约 3 原粮/畦） |
| `coverWoodPerBed` | 1 | 覆盖每畦耗 1 木材；一次性按当前全部可覆盖畦数扣减，木材不足整体不执行 |

时序（秋，季节长 90 s）：

1. `seasonTime>=80` 且有在田作物：既有 `frost_warning` 账本 + 横幅（19 负责，去重键 `frost:<year>:<season>`）。
2. 80–86 s：玩家可点「覆盖保温」；`frost_cover` 记账，作物置 `covered=true`。
3. `seasonTime>=86`：`frostCheck()` 对未覆盖、仍在田（`crop.heat!=null`）的畦写 `b.frostLoss[bed]=loss` 与 `crop.frostLoss=loss`，写 `frost_damage`（字段 `amount/loss/covered/secondsLeft`），同一年只结算一次（`resources.frost.fired[year]`）。
4. 收获时 `45-villager-ai.js` 原有的 `fieldCrop.yield*p2.yieldMult(v,b)` 不变，由 `24-frost.js` 包装的 `p2.yieldMult` 读取该畦 `frostLoss` 并乘 `(1-loss)`，随后消费标记。
5. 入冬换季仍走 `16-fields.js` 既有 `frostFields()`：未收作物清空、冬季提示与既有行为不变。霜后若在入冬前收获，按减产产量入库；拖到入冬仍未收则全损（与原设计一致）。

已收获（`sown[bed]=null`）、无作物、已覆盖、降霜后才操作的畦均不受影响。次春播种时 `sowBed()` 清掉旧的 `b.frostLoss[bed]`，避免跨季误减。

## 4. 缓解措施

采用「覆盖保温」而非新增抢收系统：

- 复用总览年鉴横幅与既有点击委托模式（`data-frost-action` 独立 document 监听，不拦截 19 的 `data-almanac-action`）。
- 覆盖只在预警窗口、降霜前可用；扣木材、写账本、`save()`+`renderPage()`。
- 已覆盖作物在降霜时跳过，收获不减产（节点 F3.2/F3.3、浏览器 S32.3b 验证）。

抢收路径未改：`49-economy.js` 已有「入秋最后 30 秒成熟作物优先」的调度（`FIELD_WINTER_PREP_TIME=60`），本切片不重复造加速机制。

## 5. 存档与旧档

- `resources.frostExperiment`（布尔，默认 `false`）与 `resources.frost={fired:{},lastHit:null}` 随 `resources` 整体入档；`p2.ensureResource` 负责缺失回填，`p2.onLoad` 再把非严格 `true` 的值收敛为 `false`、补 `fired/lastHit`。
- 作物级 `covered`、`frostLoss` 写在 `sown` 作物对象上，随 `60-persistence-loop.js` 的 `buildings` 序列化自动保存。
- 建筑级 `b.frostLoss` 是新增字段，已加入 `60-persistence-loop.js` 的 save 解构与输出白名单；读档时经 `...b` 还原。
- 旧档（无 `frostExperiment`/`frost`，或 `frostExperiment=1` 这类非布尔）读回安全：`false` + `{fired:{},lastHit:null}`（F5.1/F5.2）。
- 读档后已有的 `frostLoss` 标记在收获时仍正确生效（F4.3）。

## 6. 默认不变证据

- 开关默认 `false`：`50-world-step.js` 的调用是 `if(p2.frostEnable&&p2.frostEnable())p2.frostCheck();`，关闭时不进入霜检；`p2.yieldMult` 包装内首行也判开关，关闭时直接透传原倍率。
- 不新增默认路径随机数；`24-frost.js` 无 `Math.random`/`rnd()`。
- `node tests/core.mjs` 132/132，T6.2 固定种子 golden 脚本轨迹未变红，说明默认数值、随机调用顺序、账本时序与存档结构均未变。
- 浏览器 s25（年鉴预警/行商/存档）10/10、s24（总览 6 卡/账本/旧档）8/8 无回归；默认关闭的 s32.1 断言无 `frost_damage`/`frost_cover`、无覆盖按钮、6 张 `.statCard`。
- 未改 `tests/core.mjs`、`tests/golden.json`、`REPORT.md`、`frosthold-threejs.html`（构建产物不入库）、其他场景。

## 7. 测试清单

- `tests/verify_frost_r5.mjs`（新增，28 项）：默认关闭与产量 6；预警先于灾损、同年幂等；霜后收获 3、配置 loss=0.25 时 4.5；已收/无作物无事件；覆盖扣木/跳过/不减产、木不足与霜后窗口关闭、关闭时无效；存档读回（含 `frostLoss` 收获仍生效、`covered` 持久化）；旧档回填与非布尔收敛；无随机调用。
- `tests/scenarios/s32_frost.py`（新增，内部标签 `S32.`，8 项）：默认关闭无按钮/无灾损且 6 卡；开启后预警+覆盖按钮、点击扣木记账；第二畦未覆盖在降霜时减产、横幅文案、6 卡；存档/读档保留开关、fired 与 `frostLoss`；无 pageerror。
- `tests/verify_event_catalog.mjs`：`EXPECTED_TYPES` 增加 `frost_damage`、`frost_cover`，目录/明细/写入/静态扫描断言全部覆盖（133 通过）。

## 8. 未做项与风险

1. **概率/种子化早霜未做**：任务允许「固定时序或可配置概率+确定性种子」二选一，本切片选固定时序（86s）。若后续要做「每秋按概率发生、种子可复现」，应只在开关开启后引入确定性 LCG，且不得在默认路径调用。
2. **成熟延迟未做**：当前只做收获产量比例损失；未成熟作物在降霜后的生长/枯死差异、以及「成熟延迟」模型未实现。
3. **覆盖成本与平衡未标定**：1 木/畦、损失 50% 是实验常量，没有经过完整经济曲线校准；`p2.frost.config` 可直接调，后续平衡由主代理统一改。
4. **覆盖是全局一键操作**：按钮覆盖当前所有可覆盖畦，不支持按田块选择；与现有「连片农田/区域调度」的粒度一致，但若未来做温室/棚架建筑，需要另建建筑级状态与建造流程，不应复用这个一次性按钮。
5. **大跳步的语义**：若一次 `stepWorld` 直接跨过 90s 入冬，霜检在 `advanceSeason()` 前执行，灾损账本仍会写，但这些畦随即被既有 `frostFields()` 清空、玩家没有抢收窗口；真实帧率下 dt=0.05 不会出现该情况，仅极端快进/测试直接改 `seasonTime` 时可见。
6. **浏览器场景会清场**：`s32_frost.py` 开头显式清空所有田块的 `sown`，因为浏览器真实时间里开局农工可能已自然播种，否则「覆盖 N 畦」的 N 不确定；这是测试确定性处理，不影响生产逻辑。
7. **整合注意**：
   - `24-frost.js` 依赖 12 的 `p2.yieldMult`、19 的 `ALMANAC_FROST_WARN_AT`/横幅钩子与 11b 的 `p2.ensureResource`/`p2.onLoad`；文件编号 24 位于 22 与 25 之间，加载顺序正确（在 12/19 之后、30/45/50/60/70 之前）。
   - 若后续 R5 其他切片（如 `r5-people-unify`）也改 `50-world-step.js` 季节循环或 `60-persistence-loop.js` 建筑序列化，合并时需保留这两处门控钩子与 `frostLoss` 白名单。
   - 新账本类型已在 `verify_event_catalog.mjs` 静态列表；若整合时再增类型，需同步该列表，否则目录脚本会红（这是预期的防漏断言，不应放松）。

## 9. 复现方式

```bash
cd /home/user/frosthold/_worktrees/r5-frost
node build.mjs
node tests/core.mjs
node tests/verify_event_catalog.mjs
node tests/verify_frost_r5.mjs
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s32
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s25 s24
```

浏览器内手动体验：控制台执行 `window.__frost.resources.frostExperiment = true`，把秋季时间拨到 80s 附近并在田里留成熟作物，总览页出现预警与「覆盖保温」按钮；86s 后未覆盖畦减产。
