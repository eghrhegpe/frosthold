# 测试去重扫描标准

工具：`tools/dedupe-scan.mjs`；命令：`npm run test:dupes`（等价于 `node tools/dedupe-scan.mjs`）。只读扫描，不修改测试。

## 扫描对象

扫描 `tests/*.mjs` 顶层 `check(...)` / `test(...)` 声明：

- **块测试**：第二个参数是函数或箭头函数，记录规范化标题与规范化回调体（去注释、压缩空白、哈希）。
- **内联断言**：第二个参数是布尔表达式，只记录标题，不把断言表达式当成独立测试体，避免把同一故障在阶段 2/3 的两次断言误判为重复。

## 判定级别

| 级别 | 代码 | 条件 | 处理 |
| --- | --- | --- | --- |
| A 阻断（退出码 1） | `DUP-NAME` | 规范化标题在多处完全相同 | 确认归属后删除一处重复声明 |
| A 阻断（退出码 1） | `DUP-BODY-SAME-FILE` | 同一文件内两个回调体规范化后完全相同 | 确认是否重复场景；删除或合并 |
| B 人工复核（仅警告） | `REVIEW-TITLE-CORE` | 去掉 `MS7`/`WS7` 等编号前缀后标题相同 | 对照夹具与对象，可能是矿场/伐木场平行契约，保留 |
| B 人工复核（仅警告） | `REVIEW-BODY-CROSS-FILE` | 跨文件回调体完全相同 | 比较 import/夹具闭包；夹具不同则保留，夹具相同则按 A 处理 |
| B 人工复核（仅警告） | `REVIEW-NEAR-CROSS-FILE` | 跨文件回调体 token 4-gram Jaccard ≥ 0.90 | 只用于提示共享 helper 或冗余覆盖，不自动删除 |

**警告不等于重复，扫描器不自动删测试。** 静态相似只能定位候选；是否重复必须核对业务性质、夹具、断言和调用链。

## 去重流程

1. 运行 `npm run test:dupes`，先清零所有 A 级阻断；B 级逐条在提交说明或文档记录“保留原因 / 合并方案”。
2. 对候选逐个检查：同一业务性质、同一夹具/配置、同一断言集合 → 真重复；只有平行对象（矿场 vs 伐木场）或不同阶段 → 不是重复。
3. 选定唯一归属文件（按契约域，如林食额度留在 `forest-food-capacity.mjs`，鹿群留在 `wildlife-herd-contract.mjs`）。
4. 删除归属文件外的重复块；**候选文件里独有的检查必须先移入归属文件，再删旧块**，禁止整文件盲删。
5. 同步 `tools/test-matrix.json`、`tools/test-plan.mjs`、`tests/test-plan.mjs` 中对应结果计数和检查列表，以及文档引用。
6. 只跑受影响测试文件和 `tests/test-plan.mjs`；完整回归只在合并/发布节点执行。
7. 再运行 `npm run test:dupes` 确认 A 级为 0，并在提交说明写清删除/移动的检查。

## 当前基线（2027-01-01）

- `FC8–FC11` 曾同时在 `forest-food-capacity.mjs` 与 `wildlife-herd-contract.mjs`；拆分后 `forest` 保留 `FC1–FC7`（7/7），`wildlife` 保留 `FC8–FC14`（7/7）。
- 当前仓库扫描结果：`tests=1068 callbacks=207 blocking=0 review=8`；8 条复核项为矿场/伐木场平行契约及 R5/R4 内联标题前缀相似，均非重复。
- 用去重前提交（`49277c1~1`）的两个测试文件回放，扫描器能报出 `DUP-NAME` FC8–FC11 共 4 条阻断。
