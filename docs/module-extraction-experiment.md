# 最小模块化实验：产业拓扑独立 ES 模块 + 单 HTML 内联（2027-01-01）

## 问题

`src/` 的 83 个片段共享同一个脚本作用域：Node 测试无法直接 import 其中任何纯计算函数，
想验证产业图的配方/生产者/环逻辑只能先启动完整单 HTML、DOM 桩和 Three.js，约 1.5 s/次，
且任何 UI 改动都会让这份测试的缓存指纹失效。

## 方案

只迁移一块真正独立的纯计算：产业拓扑（配方表查找、生产者列表、投入产出/工具消耗边、环检测）。

- 新增 `src/lib/industry-topology.mjs`：真实 ES 模块，所有世界数据由参数传入
  （`defs/crops/defaultCropId/toolConsumerTypes/wearLimit`），不读 DOM、Three.js 或世界状态。
- `src/34-industry.js` 改为薄包装：保留原有全局函数名，读取世界状态后调用模块函数，
  `industryGraph()` 只额外附加 built/pending/active 与库存装饰。
- `tools/src-modules.mjs` 把 `src/lib/*.mjs` 排进拼接顺序，并提供 `inlineSourceModule()`
  在构建时剥掉顶层 `export ` 关键字；`build.mjs` 与 `tests/core.mjs` T0.1 共用该函数。
- `tests/industry-topology.test.mjs` 直接 import 模块（4 项纯契约），挂进矩阵 `industry-module` 组，
  `cacheInputs` 只声明模块与自身测试。
- `tests/industry-graph.mjs` 新增 IG10：同一份 `buildingDefs/cropDefinitions` 下，
  模块拓扑与打包单 HTML 内的 `industry.graph()/industryRecipeOf/industryProducers` 逐项 JSON 相等。

## 结果

- 构建：84 模块，861,739 字节（基线 83 模块 859,469 字节，+2,270 字节 / +0.26%），
  构建耗时 215 ms（基线 216 ms），`build --check` 通过，产物内无 `export` 残留。
- 契约：`industry-topology` 4/4（84 ms）；`industry-graph` 10/10（含 IG10，约 1.55 s，与基线持平）；
  `test-plan` 32/32；`budget` 3/3；`event catalog` 133/133。
- 缓存隔离：仅修改 `src/35-hud.js` 后，`industry-module` 组指纹不变
  （`20644405…`），而运行时闭包组 `industry-graph` 指纹变化。
- 依赖：零新增 npm 依赖。仅在 /tmp 实测了 esbuild 0.28.2：
  - 打包本模块 `--bundle --format=iife` 可行（产物 4,457 字节）；
  - 把现有 `src/*.js` 当普通模块逐个 import 打包，构建不报错但运行即
    `ReferenceError: WORLD_BOOT is not defined`——共享作用域里各文件相互引用全局标识符，
    完整打包迁移必须为 83 个文件补齐 import/export，成本远高于本次局部方案。

## 结论与边界

证据支持「局部模块化」作为渐进路径：单块纯计算可以同时被 Node 直接 import、
进入现有单 HTML 产物，并享受独立缓存输入；不建议立即全量迁移，也不建议为它引入打包器。
本次只迁移产业拓扑一块，34-industry.js 的状态装饰与推导逻辑未动。
