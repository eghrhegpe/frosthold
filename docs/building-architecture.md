# 建筑建模架构（阶段 1–3）

> 面向之后接手「建筑模型重构」的会话。阶段 1（共享模块列表/目录）、阶段 2（通用零件抽取）、
> 阶段 3（民居作为第一个独立建筑迁入 `src/buildings/`）已落地。
> 原则：**现有外观、存档字段、游戏逻辑完全不变**；不迁移其它建筑（阶段 4 起），不做预览工具（阶段 5）。

## 1. 目录结构

```
src/buildings/
├── core/
│   ├── registry.js      # 建筑模型注册表：register/get/list
│   └── palette.js       # 民居配色 cottageStyles/cottagePaint（共享材质缓存）
├── parts/
│   ├── roofs.js         # createGable(ctx)：双坡屋顶零件（原 makeBuilding 内的 gable）
│   └── gardens.js       # cottageYard()：顶点色庭院（围栏/菜畦/晾衣绳/木箱/菜丛/布衣）
└── residential/
    └── house.js         # registerBuildingModel('house', …)，木屋 + 石基变体
```

- `core/`：与具体建筑无关的基础设施（注册表、配色/材质）。
- `parts/`：可被多个建筑复用的几何零件（屋顶、庭院、以后的墙/门/窗/烟囱等）。
- `<分类>/`：按功能分类的建筑模型，如 `residential/`、`production/`、`defense/`。
- 目前**没有** `core/materials.js`：`boxGeo/coneGeo/_boxGeoCache` 等共享几何缓存仍留在
  `src/10-defs-buildings.js`（被大量非建筑代码共用，搬出收益小、重名风险高）；民居专用材质
  集中在 `palette.js`。后续若出现第二个需要集中材质/几何缓存的建筑，再新建 `core/materials.js`，
  注意不要与 10 号文件的 `boxGeo/coneGeo/_boxGeoCache` 等重名。

所有 `src/buildings/**/*.js` 与其它 src 文件一样，是**拼进同一个脚本作用域的普通脚本**
（没有 ES module 的 import/export），顶层 `function`/`const` 对后续文件可见；新增文件只需放对目录，
不需要在任何地方手动登记文件名。

## 2. 模块加载顺序（单一事实来源）

`tools/src-modules.mjs` 导出 `listSourceModules(srcDir)` 与 `readSourceModule(srcDir, relPath)`，
规则：

1. `src/` 顶层 `*.js` 按文件名排序（`00-`、`10-`、`11-` … `71-`）；
2. `src/buildings/**/*.js` 按相对 `src` 的 **posix 路径**排序（`core/…` → `parts/…` → `residential/…`），
   作为一整组插入到 **`10-defs-buildings.js` 之后、`11-p2-hooks.js` 之前**。

这样注册表与零件在 `11-p2-hooks.js` 注册 `p2.meshes`、以及 `60-persistence-loop.js`
末尾 `load()`（会调用 `makeBuilding`）之前全部就绪。

`build.mjs`、`tests/core.mjs` 的 T0.1、`tools/bloat-report.mjs`、
`tests/verify_event_catalog.mjs` 全部改用该函数，**不要再写第二套 `readdirSync().sort()`**。

## 3. 建筑注册表 API（`core/registry.js`）

```js
registerBuildingModel(type, factory)   // 注册/覆盖；返回 factory
getBuildingModel(type)                // 未注册返回 null
listBuildingModels()                  // 已注册 type（排序数组）
```

工厂签名：

```js
function buildingFactory(g, ctx) {
  // g: 已设置 position/rotation/userData 的 THREE.Group（makeBuilding 已就位）
  // ctx: 见下
}
```

`makeBuilding()` 的查找优先级（`src/10-defs-buildings.js`）：

1. **注册表**：`getBuildingModel(type)`；`stoneHouse` 会先归一化成 `house` 再查；
2. **旧扩展钩子**：`p2.meshes[type](g, api)`（`11-p2-hooks.js` 起，阶段 4 前保留）；
3. **内置 if/else 链**：`farm/plot`、`mill`、`granary`、`watch`、`lumber`、`woodcutter`、
   `gather`、`hall`；
4. **通用兜底模型**（`else` 分支；`market` 等没有专用模型的类型也走这里）。

`ctx` 由 `makeBuilding` 注入，当前包含：

```js
{ box, roofMesh, roofPart, gable, wood, roof, mats,
  x, z, rot, progress, variant, type, def }
```

- `box(w,h,d,mat,px,py,pz)`：建一个带阴影的 Mesh 并加入 `g`（返回 mesh，可再设 `rotation`）。
- `roofPart(m)`：把 `m.userData.stage='roof'` 并返回 `m`。
- `gable(w,d,y,rise,overhang,plaster?,tiles?,trim?)`：双坡屋顶，默认材质按当前楼栋捕获
  （`hall` 用 `mats.roofBlue`，其余 `mats.roof`；`trim` 默认 `mats.dark`）。
- `wood`/`roof`/`mats`：与旧闭包一致的材质快捷方式。
- `x,z,rot,variant,type`：地块坐标、旋转、存档变体与原始类型（`stoneHouse` 直调时 `type==='stoneHouse'`）。

`outline` 轮廓线由 `makeBuilding` 在工厂返回后统一追加，**工厂不要自己加 outline**。

## 4. 零件 API 与民居组合方式

### 屋顶 `parts/roofs.js`

```js
const gable = createGable({ g, box, roofPart, wood, roof, mats });
```

`createGable` 返回的函数与旧内联 `gable` 同签名、同几何缓存 key（`gable:<w>:<d>:<rise>`，
缓存在 10 号文件的 `_boxGeoCache`）。`21-storage-market.js` 的 barn 仍通过 `p2.meshes`
回调拿到同一个 `gable`，不要改它的调用方式。

### 庭院 `parts/gardens.js`

```js
const yard = cottageYard();   // 顶点色共享几何，自带 userData.stage='roof'
g.add(yard);
```

庭院几何/材质是模块级单例（`cottageYardGeo/cottageYardMat`），所有民居共享。

### 民居 `residential/house.js`

`registerBuildingModel('house', houseBuildingModel)` 同时服务：

- 木屋：`variant` 非 `stone`，按 `((floor(x/2)-floor(z/2))%3+3)%3` 从 4 套 `cottageStyles` 选色；
- 石基住宅：`variant==='stone'` 或直接 `type==='stoneHouse'`，固定第 4 套配色、更高石基、石材烟囱。

内部用 `createHouseBuilder(g, ctx)` 提供 ctx 风格的组合方法，`build()` 严格按旧代码顺序调用：

```
foundation → walls → roof(gable) → facade(角柱/窗/斜撑)
→ door → step → dormer(山墙上部) → chimney → recess → garden
```

其中：

- `recess()` 复刻旧的「Recess the cottage」：遍历**当时** `g.children`（只含屋身，不含庭院），
  `z = z*.68-.295`、`scale.z*=.68`、`x*=.94`、`scale.x*=.94`；
- `garden()` 在 recess **之后**加入庭院，并按
  `(floor(x/2)+floor(z/2))%2` 决定 `yard.scale.x=-1`。

> 注意顺序约束：庭院必须在 recess 之后 add（否则会被一起内收）；outline 由 makeBuilding
> 在工厂返回后追加，也不会被 recess 缩放。

## 5. 如何新增一种建筑 / 一个变体

1. 在 `src/buildings/<分类>/<id>.js` 新建文件（会被自动收录，无需改模块列表）。
2. 顶层调用：

   ```js
   registerBuildingModel('myBuilding', function (g, ctx) {
     // 用 ctx.box / ctx.gable / ctx.roofPart 等搭积木；
     // 只往 g 加网格；需要屋顶阶段标记就包一层 ctx.roofPart。
   });
   ```

3. 若只是**变体**（像 stone 那样不新增 `type`、复用同一套逻辑）：
   - 在 `makeBuilding` 里把原始类型归一化到注册 key（参考 `stoneHouse → house`）；
   - 工厂内用 `ctx.variant`（或 `ctx.type`）分叉；
   - 存档仍只存 `type` + `variant`，不要改存档字段与 `buildingDefs`。
4. 若该建筑已有 `p2.meshes` 钩子（如 mine/barn），迁移时把注册放到 `p2.meshes` 之前即可，
   但要确认旧钩子没有别的调用方依赖；阶段 4 再批量迁移，避免一次性大改。
5. 新增后在 `tests/core.mjs` 的 T12.7 附近补注册表/结构断言；几何一致性靠浏览器截图回归
   （见第 8 节），不要只靠 Node 桩环境数 children（THREE 在 core 测试里是惰性 Proxy）。

## 6. 当前迁移清单

**已迁入注册表（阶段 3）：**

- `house`（木屋 + `variant==='stone'` 石基住宅；`makeBuilding('stoneHouse',…)` 也归一化到它）。

**尚未迁移（阶段 4 及以后）：**

- 内置 if/else 链：`farm`/`plot`（`makeBeds`）、`mill`、`granary`、`watch`、`lumber`、
  `woodcutter`、`gather`、`hall`，以及通用兜底（`market` 等无专用模型的类型）。
- `p2.meshes` 旧钩子：`mine`、`blacksmith`、`stonePit`、`hunter`、`tailor`、`school`、
  `barn`、`dorm`、`tradingPost`。
- 这些建筑的分支/钩子一行未改；`gable` 仍被 `granary`、`hall`、通用兜底与 `21-storage-market.js`
  的 barn 使用，迁移时保持 `createGable` 产出的闭包语义。

## 7. 与旧钩子 / 存档 / 逻辑的边界

- `buildingDefs` 的成本、占地、desc、`heatBase/insulation` 等数值与字段未改；
  `placeBuilding` 的 `stoneHouse → house + variant:'stone'` 转换、占地校验、施工场、
  资源扣除、`b.variant` 存档均未改。
- `makeConstructionSite`、`meshOffset`、`outline`、`heightAt` 等仍在 10 号文件。
- 注册表只决定「用哪个模型建网格」，不参与经济、岗位、建造流程。
- 不要为了重构改 `tests/golden.json`、`tests/scenarios/`；模拟数值不变时 golden 应保持通过。

## 8. 构建、测试与视觉回归

```bash
node build.mjs                 # 拼接 src/（含 buildings 子树）到 frosthold-threejs.html（产物不入库）
node build.mjs --check         # 只校验产物是否最新
node tests/core.mjs            # T0.1 模块一致性 + 全部模拟/结构断言（当前 281/281）
node tests/budget.mjs          # 构建一致性 + 场景编号硬门禁（体积仅 WARN）
node tests/verify_event_catalog.mjs
python3 tests/audit.py frosthold-threejs.html s33
python3 tests/audit.py frosthold-threejs.html s34
python3 tests/quick_panels.py
python3 tests/hud_menu_routes.py
```

视觉回归（无头浏览器确定性截图，Pillow 逐像素比对）：

```bash
python3 /tmp/base_shot2.py <输出目录>
# 与 shots/refactor/before 对比 house-closeup.png / stone-closeup.png / village.png
```

阶段 3 结果：`house-closeup.png`、`village.png` 与基线 SHA-256 完全一致（0 差异像素）；
`stone-closeup.png` 仅右上角「左键旋转…」操作提示 DOM 胶囊的淡入相位不同
（5968 像素、最大通道差 19，全部位于 y<125 的 HUD 区域），3D 视口 y≥125 零差异，
屋体几何与旧实现一致。

## 9. 提交约定

- 只 `git add` 本次写域内文件（`build.mjs`、`tools/src-modules.mjs`、`tools/bloat-report.mjs`、
  `tests/core.mjs`、`tests/verify_event_catalog.mjs`、`src/10-defs-buildings.js`、
  `src/buildings/**`、`docs/building-architecture.md`）。
- 不 `git add -f` 构建产物 `frosthold-threejs.html`（未跟踪、不入库）；不 force push。
- 提交到 `exp/building-system-phase1`；集成到 `main` 由整合者统一处理。
