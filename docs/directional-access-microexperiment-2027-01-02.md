# 建筑交互面统一与短周期固定货量实验（2027-01-02）

## 问题

上一轮方向性交互探针只验证了“局部点旋转后吸附格”的可行性，但存在四个工程问题：

1. 工业仓库原型在 `__whStopApproach` / `stockpileApproach` 里另行手写四边坐标（`b.x±1.5 / b.z±.5`）。3×3 仓库中心有 `-0.5` 格偏移，这套公式实际只覆盖东/南两侧的部分边界格，既与 `accessPoints` 无关，也不完整。
2. `role` 只是标记，未按访问用途筛选；多入口按格坐标去重会丢掉同格的第二个角色。
3. C 模式在 `front.length===0` 时退回旧 `buildingApproach`，导致“交互点全部无效”反而变成任意边可走。
4. 缺少按路径成本选择交互面的 D 模式；同时 `freeStation` 工位占用是运行时状态，不能塞进几何或事实接口。

## 改法

生产 `src/` 与构建产物的游戏规则没有修改，改动都在实验宿主和实验补丁内：

- `experiments/access-point-patch.mjs`：抽出共享运行时 `globalThis.__buildingAccess`（仓库补丁和方向性探针共用同一份实现）。
  - **边界几何**：由建筑占地集合推导外部边邻接格 `∂F`；局部交互点经 `meshOffset` + 旋转、吸附后，必须落在 `∂F` 内才有效。3×3 仓库正面中心点只映射到外侧边界格，不会再把占地内格带入候选。
  - **角色保留**：同一格的多条 `accessPoints` 合并为 `roles` 数组，不再按格坐标丢角色；`matchPurpose` 支持 `worker` / `input` / `output` / `storage`，以及 `cargo` 兼容组（`cargo/input/output/storage`）。
  - **接口分层**：
    - `cellsFor(b, purpose)`：纯几何交互格。
    - `facts(b, purpose)`：几何 + 地形 `walkable` 事实；不含工位占用、不含路径成本、不依赖起点。
    - `choose(b, v, mode, purpose, spots)`：运行时选择，显式使用 `freeStation` 工位占用和以 `v` 为起点的 `reachableApproach` 路径成本。
    - `buildingApproach(b, v, purpose)`：实验包装入口，调用方传用途；未声明 `accessPoints` 的建筑仍走旧实现。
  - **模式修复/扩展**：A 保持旧行为；B 正面优先、可兜底；C 仅正面，几何为空返回 `null` 而不是旧逻辑；D 在几何合法候选中比较 `pathCost + penalty`（惩罚单位与 `travelCost` 一致，实验默认 3，可配置），`accessFallback=false` 时其他边直接不合法。
- `experiments/warehouse-prototype-runtime.js`：`buildingDefs.warehouse.accessPoints = [{x:0,z:1.5,role:'storage'}]`；`__whStopApproach`、`stockpileApproach` 的仓库候选统一改用共享边界几何；活动方向模式（目标仓库）下调用共享 `choose`，仍保留 `__whListSpots` 的 `return/toSupply` 工位避让与容量预留；仓库补料/送货调用传 `'input'` / `'storage'` 用途；保留 `__whPickSource` 已实现的 `worker → source → destination` 两段路径成本。
- `experiments/warehouse-prototype-patch.mjs`：注入 `accessRuntimeSource()`，让仓库机制测试也使用同一套边界几何。
- `experiments/d-logistics-batch-experiment.mjs`：`--access-mode` 接受 `D`。
- `experiments/access-point-selftest.mjs`：扩展到 7 组，覆盖 3×3 边界/旋转、C 空几何、同格多角色与用途筛选、D 代价比较及几何合法性优先。
- `experiments/access-short-experiment.mjs`：五组确定性短实验脚本（输出 JSON）。

## 实测结果

合并 `origin/main`（含 A* heap 性能提交）后已重新构建并复跑：`access-point-selftest` 7/7、`tests/warehouse-prototype.mjs` 全过、`tests/test-plan.mjs` 64/64，且五组短实验数值与合并前逐项一致。

固定条件：seed 77；仓库固定在合法选址 `(4,2)`（3×3，共享边界 12 格）；`fallbackPenalty=3` 仅作为实验开关，不代表最终数值；单组固定货量 4，竞争组 3 批×4=12；除被测搬运工外其他村民冻结，避免共享劳动调度污染。完整 JSON 见 `access-short-2027-01-02.json`。

### G1 几何：2×2 / 3×3 四向旋转

| 类型 | 每朝向交互格 | 外部边界格 | 四向旋转检查 |
|---|---:|---:|---:|
| 2×2 mill 替身 | 2（正面跨度两格） | 8 | 4/4 通过 |
| 3×3 warehouse | 1（正面中心格） | 12 | 4/4 通过 |

另加“局部点远在边界外”反例：吸附格不在 `∂F`，被拒绝，交互格数 0。几何组 9/9 通过。

### G2 正面完全被岩石阻挡（固定货量 4）

| 模式 | 选择 | 路径成本 | 兜底次数 | 交付量 | 成功率 | 搬运人秒 | 单位人秒/单位 |
|---|---|---:|---:|---:|---:|---:|---:|
| A | any（侧边） | 0 | 0 | 4 | 100% | 0.5 | 0.13 |
| B | fallback（侧边） | 0 | 1 | 4 | 100% | 0.5 | 0.13 |
| C | blocked | — | 0 | 0 | 0% | 0 | — |
| D | fallback（侧边，score=0+3） | 0 | 1 | 4 | 100% | 0.5 | 0.13 |

C 在正面被挡时 `reserveLot` 失败，不能交付；B/D 使用合法侧边兜底。A/B/D 的等待时间均为 0。

### G3 正面可达但较远、合法侧面较近（固定货量 4）

| 模式 | 选择 | 路径成本 | 兜底 | 交付量 | 搬运人秒 | 单位人秒/单位 |
|---|---|---:|---:|---:|---:|---:|
| A | any（近侧边） | 0 | 0 | 4 | 0.5 | 0.13 |
| B | preferred（远正面） | 5 | 0 | 4 | 5.0 | 1.25 |
| C | preferred（远正面） | 5 | 0 | 4 | 5.0 | 1.25 |
| D | fallback（近侧边，score=0+3 < 5+0） | 0 | 1 | 4 | 0.5 | 0.13 |

D 正确用带惩罚的代价选择了近侧边；所有模式成功率 100%。

### G4 同格多角色与用途筛选（固定货量 4，纯机制检查）

- 正面同格同时挂 `worker` 和 `input`：返回格子的 `roles` 为 `['input','worker']`，没有丢角色；背面 `output` 保持独立。
- 用途筛选计数：`worker=2`、`input=2`、`output=2`、`cargo=4`（正面 2 格 + 背面 2 格）。
- 堵住正面后：`worker` 通道返回 `null`，`output` 通道仍能从背面到达。
- `facts()` 的格子不含 `pathCost`/`occupied`/`free`；工人站在正面时纯几何/地形事实仍为 `walkable=true`。
- 5/5 项检查通过。

### G5 三名搬运工竞争 3 个装卸格（固定总货量 12）

| 模式 | 交付量 | 成功率 | 搬运人秒 | 单位人秒/单位 | 等待均值/最大(秒) | 兜底次数 | 不同停靠格 | 选择路径成本 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| A | 12 | 100% | 9.5 | 0.79 | 0.5 / 1 | 0 | 3 | 2, 3, 4 |
| B | 12 | 100% | 13.0 | 1.08 | 0.5 / 1 | 2 | 3 | 9, 2, 3 |
| C | 12 | 100% | 24.0 | 2.00 | 8 / 16 | 0 | 1 | 9, 9, 9 |
| D | 12 | 100% | 9.5 | 0.79 | 0.5 / 1 | 3 | 3 | 2, 3, 4 |

- 原有工位占用机制仍在运行时生效：A/B/D 三名工人落到 3 个不同边界格；C 只有一个正面格，搬运工必须等前一工人交付后才能继续预约（reserve 尝试 1/16/16 次，平均等待 8 秒），但最终全部交付。
- B 第一个工人被正面吸引走远路（成本 9），后续因正面被占而兜底到附近侧格；D 则三个都选附近侧格并付惩罚。说明“偏好 / 工位占用 / 路径成本”三者没有混进几何函数。

## 测试结果

```text
$ node experiments/access-point-selftest.mjs
ACCESS-POINT SELFTEST 7/7

$ node tests/warehouse-prototype.mjs
ok 1 warehouse definition / food isolation
ok 2 output delivery + conservation
ok 3 capacity reservation + partial delivery
ok 4 input source / global totals / distributed stock
ok 5 distributed partial input / construction source + refund
ok 5b sorting-rack refill + fallback
ok 7 shared boundary exposes all four warehouse sides
ok 6 no-warehouse behavior unchanged
warehouse prototype mechanism tests passed

$ node tests/test-plan.mjs
TEST PLAN CONTRACTS 64/64 passed

$ node experiments/access-short-experiment.mjs --out=/tmp/access-short.json
（G1 9/9；G2/G3/G5 结果见上表；G4 5/5）
```

## 未解决风险与下一步

- **仍是实验补丁**：`src/` 未声明任何生产建筑的 `accessPoints`；`rotateInspect`、建造预览、检查器、GameAPI、AI 还没有读取统一交互面事实；仓库仍是内存原型，无持久化/拆除掉落/暂停/正式模型与菜单。
- **用途调用点尚未全面接线**：实验里仓库、水磨替身可通过 `purpose` 验证筛选，但生产 `src/` 里仍有很多 `buildingApproach(b,v)` 不传用途的调用，正式接入前需要逐调用点标注 `worker/input/output/storage`，否则默认 `*` 会退回兼容行为。
- **旧长周期仓库数值已过时**：`docs/warehouse-experiment-2027-01-02.md` 的 4 年结果生成于手写东/南候选坐标时期；本轮既修正了仓库边界候选，长周期绝对数值可能变化，不能直接拿旧表与新机制拼比，机制结论仍需后续重跑。
- **D 惩罚不是平衡值**：`fallbackPenalty=3` 只是用于验证代价模型可区分的实验参数；单位是 `travelCost` 不是秒，正式值应由玩法设计配置并通过实验校准。
- **同时派工边界**：`workSpots` 不含 `toPickup` 状态的终点，若多个工人同一 tick 同时预约，仍可能选中同一停靠格；本轮 G5 用受控派工验证“前一人进入 return 后工位被占用”的原机制，没有修改调度器，也没有宣称已解决并发竞争；后续若要让仓库多工位严格排队，需单独实验。
- **其他手写候选仍存在**：仓库分支已统一到共享边界；`stockpileApproach` 里粮仓/谷仓的食物存放候选仍是旧手写公式，后续若推广到所有建筑应一并迁移。

## 复现

```bash
cd /home/user/frosthold
node build.mjs
node experiments/access-point-selftest.mjs
node tests/warehouse-prototype.mjs
node tests/test-plan.mjs
node experiments/access-short-experiment.mjs --out=/tmp/access-short.json
# 可选：D 模式长周期入口已接受 --access-mode=D（本轮未跑多年实验）
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=6 --modes=l0 --variant=storage --schedule=fixed --placement=food --access-mode=D --mill-rot=0 --out=/tmp/access-D.json
```
