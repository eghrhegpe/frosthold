# 05 Golden 与随机测试只读取证：EC3.3 狩猎未执行根因（2027-01-01，基线 b08e669）

## 结论

- **EC3.3 的 `hunter` 失败不是狩猎规则、鹿群状态或人口/岗位数量问题，而是五年夹具的选址几何问题。**
- 默认五年夹具中 `hunter` 被放在世界坐标 `(-7,-10)`（网格左上角、紧邻水域和地图边界）。等后续建筑放置完成后，它四周被水域、地图边界和其他建筑包围，施工场地没有任何可步行的邻接格；`siteApproach` 始终返回 `null`。
- 因此狩猎小屋永远停在施工阶段 `progress=0`、`materialsDelivered=0`，从未成为完工生产建筑：`productionQueue` 会跳过 `progress<1` 的建筑，`p2.jobs.hunter.work` 从未被调用，`byType` 自然没有 `hunter`。这是**夹具放置顺序与地形耦合导致的确定性失败**，不是随机经营轨迹碰巧没发生。
- 在独立临时探针中，仅把 `hunter` 改到其他 9 栋建筑之后、选一个完工后有可步行邻接格的 `(0,-10)` 放置，五年长模拟立刻变为：完工 10/10、`hunter` 实际工作 25 次、EC3.3 通过、长层 7/7、守恒残差全部在浮点误差内、`recipeBad=0`。这排除了“人口 8 人少于 9 个生产岗位”作为根因。
- 初轮为只读取证：未修改生产代码或测试，临时探针脚本运行后已删除；后续已按最小方案修复夹具（见文末）。

## 实测证据

### 1. 默认夹具（`node tests/economy-conservation.mjs --long-only`）

- 结果：`ECONOMY-CONSERVATION-LONG: 6/7 passed`；唯一失败 EC3.3。
- 长层统计：`byType` 只有 `gather/tailor/lumber/mine/mill/blacksmith/woodcutter/bakery`，无 `hunter`；`recipeBad=0`、`badTicks=0`。
- 狩猎小屋最终状态（整段五年探针采样一致）：

| 字段 | 值 |
| --- | --- |
| 坐标 | `x=-7, z=-10` |
| `progress` | `0` |
| `materialsRequired / Delivered / InTransit` | `15 / 0 / 0` |
| `obstacles` 剩余 | `0` |
| `getSiteWorkState.phase` | `materials` |
| `canClear / canDeliver / canConstruct` | `false / true / false` |
| `siteApproach(hunter, villager)` | `null` |

- 小屋占地网格为 `(3,0)/(3,1)/(4,0)/(4,1)`：左侧是水，北侧是地图边缘，右侧和南侧被其他建筑与不可通行格封住；没有可站立的施工/卸料入口。
- 补充探针还验证了：即使 `hunter` 在放置当时拥有一个可步行邻格，只要它先于其他建筑放下，后来者仍可能把它的外圈封死。因此“放置时点位本身合法”不足以证明该工地可施工。

### 2. 隔离探针：只改夹具放置顺序与可达性

只在临时副本中把 `hunter` 调整到其他 9 栋建筑之后，并跳过 `siteApproach` 为 `null` 的点位，最终选在 `(0,-10)`；不修改生产代码与断言。

- `ECONOMY-CONSERVATION-LONG: 7/7 passed`，EC3.3 通过。
- 完工 `10/10`；`byType.hunter = 25`；`workCalls = 251`；`recipeBad=0`；`badTicks=0`。
- 最终人口仍为 8。因此“8 人无法同时填满 9 个岗位”不是原因：在可达且完工的前提下，长周期调度足以让 `hunter` 获得实际执行机会。

### 3. 与既有契约测试的关系

本轮复跑：

- `node tests/economy-conservation.mjs --quick` → `70/70 passed`
- `node tests/challenge-contracts.test.mjs` → `6/6 passed`
- `node tests/free-reference.test.mjs` → `6/6 passed`

这些结果与 EC3.3 的几何失败互不矛盾：历史快照/当前契约测试检查的是完整性、不变量与当前结果，不负责证明五年夹具中每个岗位都可达。

## Golden 与随机测试现状盘点

| 类型 | 位置/代表 | 实际断言 | 评价与边界 |
| --- | --- | --- | --- |
| 历史 equipped golden | `tests/golden.json`、`golden.meta.json`、`free-reference.mjs` | 固定 seed 719、21,600 tick、初始 tools=20/stone=28；当前默认验证投影完整、不变量、可选生存；逐字段历史一致仅在 strict replay 中作为硬门 | 历史快照是复现锚点，不是规则真值；规则/平衡变化时出现数值 drift 属合理现象，不应重录 golden 来“修绿” |
| 历史 challenge golden | `tests/challenge_golden.json`、`challenge_golden.meta.json`、`challenge-contracts.mjs` | 3 个 seed（11/3/19）、每个 36,000 tick；校验原始字节 SHA-256、来源 commit、完整 seed 与规则；当前硬门是真实自给/无断粮断柴/工具与结果，历史逐字段差异作为 drift 另报 | `CC2/CC3/CC4` 已明确区分“当前规则是否通过”和“历史数值是否相同”；这是正确的 golden 用法 |
| 固定种子随机 bot | `tests/core.mjs` T5 | `xorshift(0xC0FFEE)`，60,000 tick，每 5 秒一次随机动作；断言无异常、逐 tick 不变量、世界存活 | 种子固定，实质是确定性的伪随机压力脚本，能抓崩溃/不变量破坏，不能证明某个具体岗位或机制被覆盖；且部分动作直接改 `resources`、`grid`、`excavations`，不是纯合法 API fuzz |
| 固定脚本长跑 | `tests/core.mjs` T6 `scriptedRun` | 固定 seed 719，三年，按脚本尝试建 `house/watch/plot/house/lumber` 并强制一次 raid；默认检查当前不变量、完整证据；历史 golden 用双向比较器做负控 | `tryPlace` 同样使用“首个 `canPlace` 通过的点”，没有显式检查施工可达性；若后续扩展点表，可能复现 EC3.3 同类夹具脆弱性 |
| 五年守恒+覆盖混合夹具 | `tests/economy-conservation.mjs` EC3 | 逐 tick 守恒、存读档守恒、以及 EC3.3 的“九类岗位均实际工作过”覆盖断言共用一个长跑夹具 | 守恒断言验证机制/状态机；覆盖断言依赖夹具选址与建设轨迹，加入施工可达性前提后才能声称验证的是机制 |

## 对“验证机制”与“等待经营轨迹碰巧发生”的判定

1. **EC3.3 当前不是机制测试。** 它把“所有生产岗位都执行过”放进一个五年自动模拟，却没有先确保每个目标建筑已完工、可到达、具备开工前置条件。失败原因是夹具放出了一个永远不可达的工地，而不是模拟机制失效。
2. **随机 bot 的定位应是健壮性 fuzz，不是覆盖证明。** 固定 seed 的 xorshift 保证可复现，但单个 seed 和随机动作集合不能替代岗位级前置条件与结果断言；它也不需要为了“更像随机”而新增多 seed 框架。
3. **Golden 的定位应是历史参考/当前契约分层。** 现有 `free-reference` 与 `challenge-contracts` 已经将“当前不变量/结果硬门”和“历史逐字段 drift”分开，方向正确，应保持；不要通过重录 golden 或把历史数值重新设为当前硬门来掩盖规则变化。
4. **EC3.3 的混合写法掩盖了问题性质。** 守恒层通过、配方 oracle 通过，说明经济和狩猎配方没有坏；但覆盖断言因夹具几何失败，容易被误读为“鹿群/派工/人口规则退化”。

## 建议（本轮不实施）

1. **修复五年夹具的可达性，而不是改生产规则或删除覆盖断言。** 最小方案是在其他 9 栋建筑之后放置 `hunter`，并要求至少一个可步行邻接格（或更直接地在放置后校验 `siteApproach` 非空）；保留 EC3.3 原有九岗位覆盖要求。这样改动范围仅在测试夹具，不引入新测试框架。
2. **把“岗位可执行”改成显式前置条件。** 若长跑仍要保留岗位覆盖检查，至少在运行过程中记录/断言目标工地已完工且可达；否则应把“狩猎配方实际执行”交给独立、控制鹿群与完工小屋的确定性机制测试，避免再用五年经营轨迹猜测覆盖。
3. **Golden/随机测试不扩围。** 保持现有固定 seed、历史字节校验与 `strict replay` 分层；不重录 golden，不新增多 seed 随机框架，不新增通用规则引擎。后续若要防同类夹具问题，优先给放置辅助函数加“完工时有可达入口”的负控用例，而不是新增全局治理层。

## 未解决风险

- 默认主线上 EC3.3 仍为红；在测试夹具修复前，`economy-conservation` 全量结果不能当作全绿。
- 本轮只定位了 EC3.3；其他使用 `firstSpot`/`tryPlace` 或“首个 `canPlace` 点”的夹具尚未逐个审查是否同样存在可达性/放置顺序耦合。
- 本轮未修改 `tests/economy-conservation.mjs` 或任何 `src/` 文件；探针只证明“可达放置能修复 EC3.3”，不代表已授权落地测试改动。

## 后续最小修复（已实施）

按建议仅调整 `tests/economy-conservation.mjs` 五年夹具，不修改生产代码、不改断言要求：

- 测试沙箱 `HOOK` 增加只读暴露 `walkable`，用于放置前检查工地邻接格。
- 新增 `firstAccessibleSpot(sim, type, rot)`：在 `canPlace` 之外要求占地至少有一个非自身、可步行的正交邻格。
- 五年夹具把 `hunter` 移到其他 9 栋建筑之后，并使用 `firstAccessibleSpot` 选址，避免先放置后被后续建筑封死入口；其余 9 栋仍使用原 `firstSpot`。

验证：

- `node build.mjs && node tests/economy-conservation.mjs`：`77/77 passed`（短层 70 + 长层 7）。
- 长层统计：`completions=10`（此前 9）；`byType.hunter=25`；`workCalls=269`；`recipeBad=0`；`badTicks=0`；EC3.1/EC3.2/EC3.3/EC3.7 全部通过。
- 结论：EC3.3 从既有确定性失败恢复为通过，且没有放宽守恒或覆盖断言。

剩余边界：`firstAccessibleSpot` 只保证放置时存在可步行邻格且 `hunter` 最后放置，因此后续不会被其他建筑封住；其他仍使用 `firstSpot` 的夹具若存在类似围死风险，尚未逐项审查。
