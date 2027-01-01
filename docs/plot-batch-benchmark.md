# 连片耕地性能基准与 buildArea（P1）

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

## 改造前基线（逐格 `build`）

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

## 实现：`buildArea` 批量动作

`src/61-game-api.js` 新增动作：

```js
{ type: 'buildArea', building: 'plot', cells: [{ x: 0, z: 4 }, ...], rot: 0 }
```

语义：

- **全局检查一次**：`gameApiBuildState` 只调用一次，统一检查阶段锁定、资源、功能禁用与 `no_legal_site`；参数非法（空 cells、非整数坐标、超过 4096 格、非法 variant/rot）在任何写入前拒绝，零副作用。
- **逐格局部检查**：按 `cells` 给定顺序逐格检查批内剩余资源 `buildingShortage` 与选址 `canPlace`（顺序与单格 `build` 的全局检查一致：资源不足 `shortage` 优先于选址阻塞 `blocked`），每个成功格仍调用统一 `placeBuilding(..., batch=true)`，不绕过成本/清障/施工队列/建筑 ID 分配。
- **顺序部分成功**：失败的格记录 `{ok:false,x,z,code,error}` 并继续后续格，已成功格不回滚；`results` 保持请求格序，`failures` 为失败子集，`succeeded/failed/complete/partial` 为汇总。
- **一次收尾**：每个成功格仍执行 `clearDropFootprint()`（保持与逐格 `build` 一致的地面批次位置），整个批次结束后 `refreshHUD()` 只调用一次。
- **返回**：至少成功一格返回 `{ok:true,result:{mode:'partial_sequential',requested,succeeded,failed,complete,partial,results,failures,...}}`；全部失败返回 `{ok:false,code:第一个失败码,error,result}`。
- **等价性**：`tests/game-api.mjs` 的 GA18 对同一组含重复格的坐标同时跑“逐格 build”和一次 `buildArea`，比对完整 `observe()`、原生存档、live 状态与建筑 ID 一致；GA19 覆盖全局 locked/shortage 零副作用、批内资源耗尽时第一格成功第二格 `shortage`、全失败零副作用；GA20 在推进 260 秒后的中期世界（已有地面批次、村民施工任务、木材边界）对比两路径完整存档/live/observe，并回归了“缺料格同时选址非法时 `buildArea` 曾报 blocked、单格 build 报 shortage”的失败码优先级差异；GA21 用 24 组确定性差分随机用例（多种子/建筑/朝向/重复格/越界格）比对成功模式、建筑 ID、失败码与最终状态。

### 浏览器/CLI 接入

- `src/31-placement.js` 的 `plantRectangle` 把矩形内 `plotRectangle` 判为 `ok` 的格一次提交 `buildArea`，不再逐格调用 `build`。
- **放置模式与预览保留**：批量提交后仍停留在 `plot` 放置模式、建造卡片保持激活，下一次拖拽立即显示矩形预览与可建格数；单座建筑放下后也保持原放置模式，鼠标移到下一个位置时建筑预览恢复可见（S42 用真实鼠标操作验证）。S43 进一步覆盖部分合法（2 格已占用 → 预览可建 4 格·跳过 2 格）与全红格（可建 0 格·请避开红格 → 不调用 GameAPI、不新增建筑、仍保留模式），并验证之后继续拖拽可正常建 1 格。S44 用真实触屏事件验证移动端两角点选 → 确认经 `buildArea` 建 4 格 → 仍停留 `plot` 模式 → 再点地图立即恢复预览并可继续确认建下一格。
- `experiments/play-cli.mjs` 新增 `buildarea <type> <x1> <z1> <x2> <z2> [rot]`，按与浏览器矩形相同的 `z` 外层、`x` 内层顺序生成 cells，并把完整 `buildArea` 动作写入动作账本。

## 实际结果（改造后 `buildArea`）

同机、同脚本、同样 5 轮中位数：

| 边长 | 格数 | 实际种下 | 中位耗时 (ms) | 每格 (ms) | 最小–最大 (ms) |
|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 1 | 3.8 | 3.75 | 3.1–7.2 |
| 2 | 4 | 4 | 4.5 | 1.12 | 3.5–5.9 |
| 3 | 9 | 9 | 4.6 | 0.51 | 3.9–8.1 |
| 4 | 16 | 16 | 4.8 | 0.30 | 4.5–9.3 |
| 5 | 25 | 25 | 6.7 | 0.27 | 5.4–10.3 |
| 6 | 36 | 36 | 6.5 | 0.18 | 6.5–10.8 |
| 7 | 49 | 49 | 7.7 | 0.16 | 7.4–9.4 |
| 8 | 64 | 64 | 8.8 | 0.14 | 8.4–11.4 |

- **64 格从 201.3ms 降到 8.8ms（复跑 9.2ms，约 22–23× 提速）**，每格从 3.15ms 降到 0.14ms。
- 1 格从 2.9ms 到 3.4–3.8ms 属于单次测量噪声/一次额外全局扫描固定成本；4 格起耗时基本不再随格数线性增长（主要成本是开头一次全图扫描 + 本地局部检查）。
- 结论：当前默认 22×22 地图上 64 格释放卡顿已从约 200ms 降到约 9ms；大地图上的重复全图扫描问题也通过“一次全局检查 + 逐格局部检查”消除。后续若增加更大批量/多格建筑，可沿用同一 `buildArea` 结构，但需继续按实际需求测量。

## 复现

```bash
node build.mjs
node experiments/plot-batch-benchmark.mjs --rounds=5
node tests/game-api.mjs
python3 tests/audit.py frosthold-threejs.html s42
python3 tests/audit.py frosthold-threejs.html s43
python3 tests/audit.py frosthold-threejs.html s44
```

## 相关验证

- `node tests/game-api.mjs`：**23/23 passed**（新增 GA18 buildArea 与逐格 build 完整状态等价；GA19 全局限制/批内 shortage/全失败零副作用；GA20 中期完整状态与失败码优先级；GA21 40 组确定性差分用例，覆盖全 20 种建筑解锁后的成功/失败路径；GA22 CLI 反向坐标矩形/全失败不写账本/buildingType 别名；GA23 石基住宅 `stoneHouse` 与 `house+variant:'stone'` 同逐格 build 完整状态一致）。
- `node tests/core.mjs`：最新主线（含上游 `bdb049e`/`f93ec64` 零资源修复及 `a97a27e` 统一拆除）**526/526 passed**（424 fresh sims，169.5s）。
- `python3 tests/audit.py frosthold-threejs.html s42`：**14/14 passed**：真实拖拽 3×3、2×2 连片耕地只调用 `buildArea`；提交后仍停留 `plot` 模式并继续预览/提交；单座 `gather` 放下后模式保留、预览重新可见、可继续放下第二座；CLI `buildarea`/`build` 的 observe 与原生存档一致。
- `python3 tests/audit.py frosthold-threejs.html s43`：**10/10 passed**：部分合法/全红格矩形的预览文案、跳过提示、无副作用与模式保留；全红后继续拖拽可建 1 格。
- `python3 tests/audit.py frosthold-threejs.html s44`：**7/7 passed**：移动端真实 touch 两角点选、确认经 `buildArea` 建 4 格、确认后模式保留与下一格预览/确认。
- 测试收敛后 `python3 tests/audit.py frosthold-threejs.html s37 s38 s40 s42 s43 s44 s45`：**63/63 passed**，共享辅助在 `tests/audit.py`，断言与场景编号不变。
- 旧实验 loader `village-depth.mjs`、`five-village-experience.mjs` 已修复 `?new=1&seed=` 注入（见 `docs/game-api-and-autonomous.md`）。
