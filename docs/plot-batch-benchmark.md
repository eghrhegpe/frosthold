# 连片耕地性能基准（P1）

## 问题

浏览器划定矩形农田时，`src/31-placement.js` 的 `plantRectangle(a,b)` 先调用 `plotRectangle(a,b)` 列出候选格，然后对每个 `ok` 的格执行：

```js
GameAPI.execute({ type: 'build', building: 'plot', x: t.x, z: t.z, rot: rotation })
```

`GameAPI.execute(build)` 每次都会走 `gameApiBuildState`，其中 `gameApiSiteCount('plot')` 需要计算全图合法选址。每建成一格，地图占用变化使选址缓存指纹失效，下一格重新扫描全图。因此大块连片耕地的成本近似：

\[
T(N) \approx N \cdot (T_{\text{fingerprint}} + T_{\text{site scan}})
\]

这是重复工作，不是单格建造本身慢；先测量再决定是否引入批量动作。

## 测量方法

- 构建产物：`frosthold-threejs.html`（`node build.mjs`）。
- 脚本：`experiments/plot-batch-benchmark.mjs --rounds=5`，使用真实构建产物模块与 Node 无头宿主 `experiments/game-api.mjs`，调用真实 `plantRectangle`（不复制算法）。
- 场景：种子 11、默认 22×22 地图；`(0,4)-(7,11)` 是 8×8 全合法连续耕地（无岩石/水/建筑），可完整种下 64 格。
- 每档重新创建世界，记录 `plantRectangle` 调用耗时中位数（Node 22.24.0，linux，纯模拟 + 桩环境；不包含 WebGL 渲染，`refreshHUD` 只在整个矩形完成后调用一次）。

## 实际结果

| 边长 | 格数 | 实际种下 | 中位耗时 (ms) | 每格 (ms) | 最小–最大 (ms) |
|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 1 | 2.9 | 2.91 | 2.9–7.5 |
| 2 | 4 | 4 | 11.9 | 2.98 | 10.2–16.6 |
| 3 | 9 | 9 | 25.1 | 2.79 | 24.2–25.9 |
| 4 | 16 | 16 | 42.6 | 2.66 | 39.9–44.4 |
| 5 | 25 | 25 | 65.3 | 2.61 | 63.6–66.7 |
| 6 | 36 | 36 | 97.8 | 2.72 | 96.8–99.7 |
| 7 | 49 | 49 | 142.5 | 2.91 | 141.7–145.0 |
| 8 | 64 | 64 | 201.3 | 3.15 | 199.5–205.6 |

1 格中位 2.9ms，64 格中位 201.3ms，约 3.15ms/格，随格数近似线性增长。每格成本里全图选址扫描是主要部分（22×22 地图约 484 格 × 4 朝向）。

## 结论与边界

- **当前 22×22 默认地图**：种子 11 最大连续空地为 8×8，64 格约 200ms，表现为一次可感知的释放卡顿，但还不至于阻塞游玩。
- **真实风险**：单格 `siteCount` 扫描随地图面积增长；未来 30–36 尺寸地图或更大片空地会把“200ms”继续放大，且 UI 释放一次会同时触发预览/落格两次矩形检查。
- **本轮不直接改生产 GameAPI 契约**：是否增加批量 `buildArea` 属于动作契约扩展，先保留测量结果与设计边界，等待确认后再实施。
- 若确认要做，建议语义：
  - 一次检查全局建造阶段、资源与功能限制；
  - 按既定格序逐格执行局部合法性检查与统一建造实现，保持顺序“部分成功”语义，失败格返回原因；
  - 不在每格重复全图 `siteCount`，统一刷新 HUD，返回成功格列表/数量；
  - 用基准与现有 `build` 行为回归（包括在途材料、施工队列、事件账本）证明等价后再替换 `plantRectangle`。

## 复现

```bash
node build.mjs
node experiments/plot-batch-benchmark.mjs --rounds=5
```

## 相关验证

- `node tests/game-api.mjs`：17/17 passed（含 GA15 选址缓存失效、GA16 森林种植失效、GA17 静态防绕过）。
- `python3 tests/audit.py frosthold-threejs.html s40`：13/13 passed（补齐剩余管理控件真实 UI 与 CLI 等价）。
- 旧实验 loader 已修复：`experiments/village-depth.mjs`、`experiments/five-village-experience.mjs` 按传入 `--seeds` 注入 `?new=1&seed=N`，不同种子现在生成不同世界。
