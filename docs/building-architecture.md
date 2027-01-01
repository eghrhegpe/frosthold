# 建筑建模架构（阶段 1–5）

> 阶段 1（共享模块列表/目录）、阶段 2（通用零件抽取）、阶段 3（民居迁入）、阶段 4（其余 19 个建筑全部迁入）、
> 阶段 5（独立纯 three.js 预览器）均已落地。原则：**现有外观、存档字段、游戏逻辑不变**。

## 1. 目录结构

```
src/buildings/
├── core/
│   ├── registry.js      # 建筑注册表：register/get/list（最先加载）
│   ├── materials.js     # createMats()：共享材质表（00-scene.js 与预览器共用这一个来源）
│   ├── palette.js       # 民居配色 cottageStyles/cottagePaints/cottagePaint
│   └── generic.js       # 通用小屋兜底 genericBuildingModel，同时注册 market
├── parts/
│   ├── roofs.js         # createGable(ctx)：双坡屋顶零件（原 makeBuilding 内的 gable）
│   └── gardens.js       # cottageYard()：顶点色庭院
├── agriculture/farm.js  # farm + plot（makeBeds、作物行列常量也迁到这里）
├── civic/               # hall / school / tradingPost
├── defense/watch.js
├── production/          # mill / lumber / woodcutter / gather / mine / blacksmith / stonePit / tailor / hunter
├── residential/         # house（木屋 + 石基变体）、dorm
└── storage/             # granary / barn
```

- `00-scene.js` 顶层的 `mats` 改为 `const mats=createMats();`：`createMats` 是函数声明，跨文件拼接后在
  同一模块作用域里提升，因此可以写在 `buildings/core/materials.js`，00-scene.js 先执行也没问题；
  这里只放纯函数，不依赖其它顶层 const。
- `boxGeo/coneGeo/_boxGeoCache/_edgesGeoCache`、`buildingDefs`、`meshOffset`、`makeBuilding`、`makeConstructionSite`、
  `heightAt` 等仍在 `src/10-defs-buildings.js`（被大量非建筑代码共用）。
- `16-fields.js` 的 `makeBeds` 与 `cropOffsets/cropRows/plantsPerBed` 已迁到 `agriculture/farm.js`，同一作用域内
  `syncBeds` 继续引用它们。

所有 `src/buildings/**/*.js` 是**拼进同一个脚本作用域的普通脚本**（无 import/export），新增文件只需放对目录。

## 2. 模块加载顺序（单一事实来源）

`tools/src-modules.mjs` 的 `listSourceModules(srcDir)` / `readSourceModule(srcDir, relPath)`：

1. `src/` 顶层 `*.js` 按文件名排序；
2. `src/buildings/**/*.js` 作为一整组插到 `10-defs-buildings.js` 之后、`11-p2-hooks.js` 之前，组内顺序：
   - `buildings/core/registry.js`（必须最先：注册表 `const buildingModelRegistry` 先初始化）
   - 其它 `core/*`（generic/materials/palette）
   - `parts/*`
   - 其余分类目录按 posix 路径排序
3. `build.mjs`、`tests/core.mjs` 的 T0.1、`tools/bloat-report.mjs`、`tests/verify_event_catalog.mjs`、
   `tools/build-viewer.mjs` 全部走这个函数，**不要再写第二套目录枚举**。

## 3. 建筑注册表 API（`core/registry.js`）

```js
registerBuildingModel(type, factory)          // 注册/覆盖；返回 factory
getBuildingModel(type)                        // 未注册返回 null
listBuildingModels()                          // 已注册 type（排序数组；当前 20 个）
registerBuildingVariant(type, key, meta)      // 登记变体（须先注册 type）；meta = { label, def?, ... }
getBuildingVariants(type)                     // 变体数组（按 key 排序；无变体返回 []）
```

工厂签名：

```js
function buildingFactory(g, ctx) {
  // g: 已设置 position/rotation/userData 的 THREE.Group
}
```

`makeBuilding()` 只查**注册表**（`src/10-defs-buildings.js`）：`stoneHouse` 先归一化成 `house`，取 `getBuildingModel(key)`；
**找不到直接在函数入口抛错**（`建筑模型未注册：…`），不再静默回退到通用小屋。`market` 的通用小屋由 `core/generic.js`
显式 `registerBuildingModel('market', genericBuildingModel)`，所以正式建筑漏注册会在 `tests/core.mjs` T12.8/T12.9
和游戏运行时立刻暴露。旧 `p2.meshes` 扩展点已彻底移除（`11-p2-hooks.js` 不再有 `p2.meshes` 字段）。

**契约断言（T12.9 / T12.10）**：`buildingDefs` 每个 key（`stoneHouse` 归一化为 `house`）都必须命中注册表；
注册表不能有 `buildingDefs` 之外的孤儿模型；`makeBuilding('__unregistered_building__')` 必须抛带类型名的错；
预览器 `VIEWER_SUPPLEMENT_DEFS` 的 7 个运行期 def 与游戏真实标题/占地逐项一致；`house` 变体表为 `stone`（标签「石基住宅」、def 指针 `stoneHouse`）。

`ctx` 内容：

```js
{ box, roofMesh, roofPart, gable, wood, roof, mats,
  x, z, rot, progress, variant, type, def }
```

- `box(w,h,d,mat,px,py,pz)`：带阴影 Mesh 并加入 `g`（返回 mesh，可再设 rotation）。
- `roofMesh(w,h,d,mat,px,py,pz)`：四坡尖顶，`userData.stage='roof'`（施工进度 <62% 时隐藏）。
- `roofPart(m)`：标记 `m.userData.stage='roof'` 并返回。
- `gable(w,d,y,rise,overhang,plaster?,tiles?,trim?)`：双坡屋顶，默认材质按当前楼栋捕获（`hall` 用 `mats.roofBlue`）。
- `wood`/`roof`/`mats`：材质快捷方式；`x,z,rot,variant,type,def`：地块/变体/原始定义。

`outline` 轮廓线由 `makeBuilding` 在工厂返回后统一追加，**工厂不要自己加 outline**。

## 4. 零件与组合要点

- **屋顶** `createGable({ g, box, roofPart, wood, roof, mats })`，几何缓存 key `gable:<w>:<d>:<rise>` 仍在 `_boxGeoCache`。
- **庭院** `cottageYard()` 顶点色单例几何，`userData.stage='roof'`。
- **民居** `residential/house.js`：`createHouseBuilder` 按 `foundation → walls → roof → facade → door → step → dormer → chimney → recess → garden` 顺序组合；
  `recess()` 只内收当时 `g.children` 的屋身，`garden()` 之后加入且按 `(floor(x/2)+floor(z/2))%2` 翻转 `scale.x`。
- **农田** `agriculture/farm.js`：`registerBuildingModel('farm'|'plot', …)` 调 `makeBeds(g, ctx.box, small)`，生成 `g.userData.beds` 供 `16-fields.js` 的 `syncBeds` 使用。
- **矿场/贸易站轮子**：`MINE_WHEEL_GEO`、`TRADE_WHEEL_GEO` 随模型迁到各自文件顶层（`buildings` 子树里 THREE 可用）。
- 完整注册表（20 个）：`barn blacksmith dorm farm gather granary hall house hunter lumber market mill mine plot school stonePit tailor tradingPost watch woodcutter`。

## 5. 如何新增一种建筑 / 一个变体

1. 在 `src/buildings/<分类>/<id>.js` 新建文件（自动收录，无需改模块列表）。
2. 顶层调用：

   ```js
   registerBuildingModel('myBuilding', function (g, ctx) {
     const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
     // 用积木搭模型，只往 g 加网格
   });
   ```

3. 变体（像 stone 那样不新增 `type`）：在 `makeBuilding` 里归一化原始类型到注册 key，工厂内用 `ctx.variant`/`ctx.type` 分叉，存档只存 `type` + `variant`。
4. 若模型需要 `buildingDefs[type]`（`makeBuilding` 的 `meshOffset`/outline 会读 `w/d`），必须确保定义先于建模存在；
   `tests/building_viewer.py` 会核对预览器补齐的 7 个运行期 def（mine/blacksmith/stonePit/hunter/tailor/school/dorm）。
5. 在 `tests/core.mjs` 的 T12.8 预期类型列表里补上，并跑 `node tests/core.mjs` 与 `tests/building_viewer.py`。

## 6. 迁移状态

- **阶段 3**：`house`（木屋 + `variant==='stone'`；`makeBuilding('stoneHouse')` 归一化到它）。
- **阶段 4（已完成）**：
  - 内置 if/else 链：`farm`/`plot`、`mill`、`granary`、`watch`、`lumber`、`woodcutter`、`gather`、`hall`、通用兜底（注册为 `market`）。
  - 旧 `p2.meshes` 钩子：`mine`、`blacksmith`、`stonePit`、`hunter`、`tailor`、`school`、`barn`、`dorm`、`tradingPost`。
  - 旧文件里的钩子赋值与轮子常量已删除；`10-defs-buildings.js` 不再有 per-type 分支。
- **阶段 5（已完成）**：独立建筑预览器（见第 8 节）。
- **契约收紧（已完成）**：注册表成为 makeBuilding 唯一模型来源（漏注册抛错）、`p2.meshes` 扩展点移除、变体注册表
  `registerBuildingVariant/getBuildingVariants`（预览器变体下拉由注册表驱动，不再硬编码）。
- **阶段 6（未做）**：程序化住宅变体；建筑资产生产效率工具（批量联系表/对比图）。

## 7. 与旧钩子 / 存档 / 逻辑的边界

- `buildingDefs` 数值、`placeBuilding` 的 `stoneHouse → house + variant:'stone'` 转换、占地校验、施工场、资源扣除、
  `b.variant` 存档均未改；`makeConstructionSite`、`meshOffset`、`outline`、`heightAt` 仍在 10 号文件。
- 注册表只决定「用哪个模型建网格」，不参与经济、岗位、建造流程。
- 不要为重构改 `tests/golden.json`、`tests/scenarios/`。

## 8. 构建、测试、视觉回归与预览器

```bash
node build.mjs                  # 拼 frosthold-threejs.html（产物不入库）
node build.mjs --check
node tests/core.mjs             # T0.1 + 全部模拟/结构断言（当前 291/291，含 T12.7/T12.8）
node tests/budget.mjs           # 构建一致性 + 场景编号硬门禁（体积仅 WARN）
node tests/verify_event_catalog.mjs
python3 tests/audit.py frosthold-threejs.html s33
python3 tests/audit.py frosthold-threejs.html s34
```

**确定性视觉回归（推荐）**：`/tmp/base_shot_det.py <html> <输出目录>` 用真实建造流程建 house + stoneHouse，
`fast(260)` 后隐藏 20 个村民实例网格与 `#hint` 胶囊再拍 `village / house-closeup / stone-closeup`。
阶段 4 前后（`313dd92` → 本次）三图逐像素 0 差异、SHA-256 完全一致：
`house 0729056a9293…`、`stone e8b1146ada4a…`、`village 96857edc0fe2…`。
原始 `base_shot2.py` 因村民站位与 HUD 提示淡入相位不同不会哈希全等（差异区域只在人物/HUD），
比较建筑几何时用上面的隐藏动效版本。

**独立建筑预览器（阶段 5，纯 three.js，不含模拟/HUD）**：

```bash
node tools/build-viewer.mjs                       # 生成 building-viewer.html（产物不入库）
node tools/build-viewer.mjs --check               # 校验产物与模型源码一致
python3 tests/building_viewer.py                  # 冒烟：21 个正式建筑（含面包房）逐个渲染、变体、阶段、透明导出
python3 tests/building_viewer.py --shot hall /tmp/hall.png --rot 1 --season autumn --w 1200 --h 800
python3 tests/building_viewer.py --shot house /tmp/house.png --variant stone --progress 1 --transparent
```

- 源码组成：`src/10-defs-buildings.js` + `src/buildings/**/*.js`（同一份模型/材质）+ `tools/building-viewer/{viewer-runtime.js,app.js}` + `template.html`。
- 页面能力：选建筑/变体（house 木屋/石基，stoneHouse 单独列出）、方向 0/90/180/270°、施工进度滑块（屋顶 <62% 隐藏、整体压扁）、
  四季背景/地面/光照、轮廓线/占地网格/地面/阴影开关、面数/网格/绘制调用统计、重置视角、导出透明底 PNG。
- URL 参数：`?type=house&variant=stone&rot=1&progress=1&season=winter&grid=1&ground=1&outline=1&ui=0&bg=transparent`。
- `window.__viewer` API：`set(opts)`、`getState()`、`exportPNG()`、`fit()`、`structure()`（网格/面数/材质色计数/包围盒/屋顶阶段统计）；`tests/building_viewer.py --shot` 用它做无 UI 截图。
- 预览器不加载 p2 模块，`app.js` 的 `VIEWER_SUPPLEMENT_DEFS` 只读补齐 8 个运行期 buildingDefs（标题 + w/d，含 `bakery`；T12.9b 会与游戏真实 def 逐项核对）。当前已无预览候选，新增建筑若 def 在 p2 文件里，记得同步。
- 变体下拉完全由 `getBuildingVariants(type)` 生成（`house` 默认「木屋」+ 注册表变体「石基住宅」），新增变体只需在模型文件里调用 `registerBuildingVariant`。

## 9. 提交约定

- 只 `git add` 本次写域内文件：`src/00-scene.js`、`src/10-defs-buildings.js`、`src/12-p2-tools.js`、`src/12b-stone.js`、
  `src/14-p2-hunter.js`、`src/16-fields.js`、`src/18-tailor.js`、`src/21-school.js`、`src/21-storage-market.js`、
  `src/22-family.js`、`src/23-trade.js`、`src/buildings/**`、`tools/src-modules.mjs`、`tools/build-viewer.mjs`、
  `tools/building-viewer/**`、`tests/core.mjs`、`tests/building_viewer.py`、`docs/building-architecture.md`、`.gitignore`。
- 不 `git add -f` 构建产物 `frosthold-threejs.html`、`building-viewer.html`（未跟踪、不入库）；不 force push。

## 建筑资产生产工具（tools/building_sheets.py）

独立预览器 `building-viewer.html`（`node tools/build-viewer.mjs` 生成，不入库）之外，批量生产与回归用 `tools/building_sheets.py`：

```bash
node tools/build-viewer.mjs
python3 tools/building_sheets.py sheet out.png --types all --include-variants --season spring --cols 5
python3 tools/building_sheets.py variants house out.png          # 木屋 vs 石基住宅并排对比
python3 tools/building_sheets.py export out_dir --types all --include-variants
python3 tools/building_sheets.py export out_dir --types all --baseline old_dir   # 哈希回归，有差异退出码 1
```

- `sheet`：联系表，支持指定建筑集合（`all` 或逗号列表）、季节、旋转角度、建造进度、每格尺寸、列数、透明底、`--include-variants`。
- `variants`：同一建筑全部已登记变体并排（默认 + 注册表变体），标注面数与哈希前缀。
- `export`：批量透明底 PNG + `manifest.json`（sha256 / 面数 / 网格数 / 绘制调用）；`--baseline` 逐图比对哈希。
- 所有图由页面 `__viewer.exportPNG()` 导出，Pillow 仅负责排版加标签；同参数重复运行哈希一致。

## 建筑零件库（第一批：门窗 / 基础 / 木框架）

目录 `src/buildings/parts/architecture/`，只抽真实多建筑复用的基础构造；生产道具通用库暂缓。
零件统一约定：

- 返回 `THREE.Group`，局部坐标：X=宽、Y=高、Z=正面（+Z），零件不决定建筑整体旋转/放置，由调用者 `position/rotation` 后加入建筑 Group。
- 材质全部由参数注入（`*Material`），零件文件不读取 `mats.*` / `cottagePaint`，也不修改传入材质；需要换色时调用者传入另一份材质。
- 几何参数决定构造（尺寸/厚度/是否有把手/门楣/玻璃/窗台等），不用 `style` 隐形分支。
- 复用现有 `boxGeo` 几何缓存与 `THREE.Group`，不新增几何抽象层。

| 文件 | 函数 | 局部原点 / 约定 | 当前调用建筑 |
|---|---|---|---|
| `architecture/doors.js` | `createDoor(opts)` | 门底中心，+Z 正面；可选门板/把手/门楣 | house、market(generic)、mill、hunter、tailor、school、dorm、granary |
| `architecture/windows.js` | `createWindow(opts)` | 窗框中心，+Z 正面；可选玻璃/窗台 | house、generic、mill、school、dorm、hall |
| `architecture/foundations.js` | `createSoilPad(opts)` / `createStonePlinth(opts)` / `createStonePiers(opts)` | 三者是独立几何函数；垫层/台基原点在底面中心，石墩原点在四墩底面中心；垫层支持厚度、材质、x/z 偏移 | 垫层 11 文件、台基 house/generic/barn/hall/mill、石墩 granary |
| `architecture/frame.js` | `createCornerPosts(opts)` / `createTimberBrace(opts)` | 角柱原点在四柱底面中心；斜撑原点在构件中心，旋转由调用者设置 | house、generic、granary、hall、watch（含斜撑） |

验证命令：

```bash
node build.mjs && node tools/build-viewer.mjs
python3 tests/building_parts.py        # 材质注入/尺寸/可选部件/局部坐标/多建筑复用
# 外观不变：先跑基线，再对比 21 张（20 类型 + house/stone）PNG 的 sha256
python3 tools/building_sheets.py export /tmp/base --types all --include-variants
# 改代码后
python3 tools/building_sheets.py export /tmp/after --types all --include-variants --baseline /tmp/base
```


## 建筑作品库第一件：面包房（v1.1 · 几何修正版 + 已接入游戏）

位置 `src/buildings/production/bakery.js`。模型、离线几何审查与游戏接入均已验收：`buildingDefs.bakery` 在 `src/19-bakery.js` 注册（3×3、30 木 + 12 石、1 岗、阶段 2「储藏与加工」解锁），不再作为预览候选。
游戏接入契约见本文末尾「面包房游戏接入」；`tests/core.mjs` T12.8/T12.9 现在断言 21 个正式建筑、无预览候选，`s36_bakery.py` 覆盖目录/施工/磨坊→面粉→面包/停产/存档。

设计要点：

- 主屋：暖色灰泥墙 + 深色木框双坡顶；正面偏左入口、宽面包展示窗、条纹雨棚、窗外三只面包与挂架招牌。
- 右侧附属石砌烤炉：台基、炉身、收分炉顶、炉口火光（`mats.fire` 独有 1 盏）、高烟囱（高于屋脊）。
- 四周立面完整：正面入口/展示窗/招牌，左侧小窗与柴垛，背面小窗与斜撑；右侧为烤炉。
- 共享零件复用：`createSoilPad`、`createStonePlinth`、`createCornerPosts`、`createTimberBrace`、`createDoor`、`createWindow`；烤炉、烟囱、雨棚、招牌、面包陈列保留为建筑独有构造，未提前抽成新零件。

统计（`window.__viewer.structure()`，春季 rot 0，含占地轮廓线）：**79 网格 / 944 三角形 / 屋顶阶段 16 网格**；包围盒 3.01×2.765×3.00（落在 3×3 占地内）；四向旋转面数一致。

### 屋顶/烟囱几何修正（v1.1）

问题：`gable()` 默认把双坡顶放在 `(0,0)`，而面包房主屋墙体中心是 `(-0.32, -0.20)`，屋顶整体偏移 0.32×0.20；右侧烟囱与偏移后的屋面相交（64 对三角面命中），且旧烟囱肩部只与炉顶差 0.01 接触，未形成实体连接。

修复：
- `createGable(ctx)` 新增**可选**参数 `(..., cx=0, cz=0)`，将山墙、两片坡面、檐口、屋脊整体对齐到墙身中心；旧调用不传时输出逐位不变。面包房调用改为 `gable(..., timber, mx, mz)`。
- 屋顶/山墙网格打语义标记 `userData.auditPart='roof'|'gableWall'`；面包房主墙 `wall`、石台基 `foundation`、垫层 `pad`、烤炉 `oven`、烟囱 `chimney`。这些标记只服务离线审查，不影响渲染。
- 烟囱肩部改为 `box(.38,.4,.38, stone, 1.12, 1.38, -.1)`：与炉顶嵌入约 0.08，与上段烟囱重叠 0.02，保证烟囱—烤炉实体连通，同时不移动烟囱中心/建筑逻辑。

| 指标（0°/90°/180°/270° 四向一致） | 修正前 | 修正后 |
|---|---|---|
| 屋顶 vs 墙体中心偏差 (dx,dz) | (0.32000, 0.20000) | (0.00000, 0.00000) |
| 屋顶三角面 × 烟囱三角面相交对数 | 64 | 0 |
| 屋顶三角面 × 烤炉三角面相交对数 | 0 | 0 |
| 烟囱 × 烤炉实体相交对数 | 0（间隙 0.01） | 13（实体连通） |
| 山墙—墙顶间隙 / 墙—台基间隙 / 炉—垫层间隙 | 山墙偏移失败 | 0.000 / 0.000 / −0.120（嵌入垫层） |
| 整体网格边界（3×3 占地 ±1.50） | 通过（但屋顶偏心） | 通过（X∈[-1.51,1.44], Z∈[-1.30,1.36], Y∈[0,2.765]） |

### 离线建筑几何审查（Architectural Geometry Integrity V1.1）

工具 `tools/building_geometry_audit.py`，仅用于开发/测试/作品验收，**不接入游戏运行时**。通过 `window.__viewer.geometry()` 提取模型局部坐标的真实 THREE 三角网格，Python 侧做不依赖物理引擎的检查：

1. **中心对齐**：`roof` / `gableWall` 总包围盒中心与 `wall` 比对；同时逐个屋面构件检查（Z 中心对齐墙心，X 跨度必须关于墙体中心线镜像成对/对称）与逐个山墙网格检查，容差 0.01。避免左右构件错位在总包围盒里相互抵消。
2. **实体碰撞**：三角面级 SAT，不用整体 AABB 近似；检查屋面 × 烟囱、屋面 × 烤炉，不允许相交。
   - 先求单位法线做平面分离，并判定是否共面。
   - **共面**：投影到法线主轴之外的二维平面，对两个三角形的 6 条边法线做二维 SAT（纯 3D 边叉积在共面时全部平行于法线，会误报分离的共面三角形）。
   - **非共面**：11 轴 SAT（2 个面法线 + 9 个边叉积），各轴单位化后比较；面积为零的退化三角形直接判不相交。
   - 说明：该检查判断的是**三角面表面相交/接触**，不是完整实体布尔包含检测；若未来出现一个构件完全包在另一个构件内部（表面不相交），需另加体积包含检查。当前盒状构件的穿模都能由表面相交捕获。
3. **连接关系**：烟囱 × 烤炉三角面相交数 > 0；墙体落在台基上（竖向间隙 ≤ 0.02）；烤炉接触垫层；屋顶覆盖墙体且山墙底贴合墙顶。
4. **局部空间边界**：全部网格包围盒不越出 `w×d` 占地与地面。
5. **四向世界坐标检查**：刚体旋转不改变局部几何，因此完整几何正确性只做一次（0° 局部坐标）；0°/90°/180°/270° 各提取一次世界坐标网格，按旋转后的 `w×d` 占地（奇数格含网格偏移原点）检查世界包围盒、地面与高度边界。报告字段：`local`（局部几何审查）、`worldOrientations`（四向世界占地）。
6. **SAT 自检**：`--self-test` 覆盖共面分离/重叠/包含/顶点接触/平行不同高度、非共面相交/分离、退化三角形、盒子实体、逐屋面构件偏心、0.32 屋顶偏移和旋转后世界占地越界。

角色约定：模型给关键结构网格写 `userData.auditPart`（`wall` / `roof` / `gableWall` / `oven` / `chimney` / `foundation` / `pad`）；未标注网格归为 `other`。后续旅店/教堂沿用同名角色即可复用同一审查工具，不需要在游戏运行时执行碰撞检测。

验证命令：

```bash
node build.mjs && node tools/build-viewer.mjs
python3 tools/building_geometry_audit.py bakery --self-test
python3 tools/building_geometry_audit.py bakery --json /tmp/bakery_geo_audit.json   # 局部 + 四向世界占地 PASS 才返回 0
python3 tests/building_geometry.py          # SAT 自检 + 面包房局部几何/逐构件/四向世界占地回归
python3 tests/building_composition.py      # 面包房静态复用 + 四向/尺寸/材质/施工阶段/透明导出
python3 tests/test_building_baseline.py    # 22 张透明 PNG（21 旧 + bakery）逐张 SHA-256 比对 tests/building_golden.json
```

外观基线：`tests/building_golden.json` 固定 22 张图（spring / rot 0 / progress 1）。几何修正只更新 `bakery.png` 自己的基线
`sha256 9f25d162f02c85f9…`（944 tri / 79 mesh）；**其余 21 张旧建筑哈希不变**。
未来单个建筑做 V2 改造时只更新该建筑自己的基线条目，不整体刷新；外观哈希与几何正确性分别验证，互不替代。


## 面包房游戏接入

- 注册：`src/19-bakery.js` 注册 `buildingDefs.bakery={label:'面包房',cost:{wood:30,stone:12},w:3,d:3,jobs:1}`；阶段 2「储藏与加工」解锁；农业建造分类与 `#buildbar` 按钮「🍞 面包房 · 30木12石」。
- 食物账本：沿用四品类单账本，面粉 = 磨坊产出的 `foodTypes.grain` 中非面包部分；`resources.breadStock` 只记录已入库面包的来源存量，禁止面包反向当面粉回炉。`p2.food.flourAvailable()` 返回可烘焙面粉量。
- 生产：`p2.jobs.bakery` 每 6 秒消耗 `2 面粉 + 1 木柴`，产出 3 面包，经通用 `dropGoods`/`finishLot` 运回堆场/粮仓后入库；净增 1 谷物口粮。累计写入 `resources.breadBaked / flourUsed / bakeryFuelUsed`（随存档保存，旧档 `p2.ensureResource` 回填 0，`breadStock` 同理）。
- 目标与停产：`productionTargets().bakery={stock:谷物总量,pending:面包房待运面包,flour:可用面粉,bread:面包存量,target}`，目标 `min(foodCap(), max(48, ceil(villagers.length*6)))`；`productionJobOpen/Stopped` 判断可用面粉≥2、木柴≥1、有食物仓容、谷物总量+待运未达目标；不引入独立调度系统。
- UI：总览 `overviewLines` 追加面包房账本行；检视/生产管理行显示原料、面粉/面包/待运、目标、累计出炉与耗料；`ROLE_LABELS.bakery='面包师'`，`69-mobile-tools` 加入农业分类与图标。
- 验证：`node tests/core.mjs` T46（经济/旧档/面包不回炉）与 `python3 tests/audit.py frosthold-threejs.html s36`（真实付费建造、磨坊链、目标停产、HUD、截图、存档）通过。
