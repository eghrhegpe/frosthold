# 第二阶段设计：稳定树木身份、第二树种与鹿群区域种群

状态：**Phase 3.1 首版已实现**（见 `docs/world-entities-phase3-handover.md`、`docs/world-entities-phase31-handover.md`）。前置已完成：P1-port 已合入 main；身份完整性修复与第二种作物豆类已实现；本阶段树木稳定 ID、第二树种松树与鹿群区域种群已落地；3.1 补充了边界测试、鹿群账本门禁、松树配色、护林树种 UI、鹿群查询入口与 3D 代表性鹿表现。鹿群仍默认关闭，可用 `?wildlife=1` 开启。

## 一、边界与目标

本阶段仍不引入 ECS，不建 `WorldEntity` 基类，不扩展 `buildingModelRegistry`。只把不同领域对象已经需要的身份契约落到实处：

- 建筑：已有稳定 `buildingId`，新建/读档唯一性已修复。
- 作物批次：已有独立 `batchId`，随 `sown` 持久化，不复用建筑 ID。
- 树：从“`treePositions` 数组下标 + 渲染实例槽位”升级为“稳定 `treeId` + 独立 `renderSlot`”。
- 动物：只建**区域种群实体**（如鹿群），不建个体 AI、个体寻路、个体实体注册表。
- 岩石：维持地形格键 `cell = z*SIZE+x`，不强行改成对象实体。
- 狼袭：保留事件/表现层，不冒充狼种群。

统一契约只有五项：身份创建规则、当前集合内唯一性、存档序列化规则、读档引用重绑、删除时引用清理。不同领域保留各自自然结构。

## 二、第二交付之后的树：从数组索引到稳定身份

### 1. 现状问题回顾

当前 `treePositions[i]` 同时承担：

- 模拟实体身份（`removedForest/stumps/saplings`、`v.treeId`、林业候选/预留）；
- 渲染实例槽位（`treeInst.setMatrixAt(i, ...)`、`trunkInst`）；
- 林食账本键（`resources.forestForage.used[i]`）；
- 建筑清障引用（`obstacles[].id`）；
- 旧存档 `plantedTrees` 的追加顺序定位。

只要出现第二种树、镜头附近实例重建、槽位复用或删除后重排，这五种语义就会互相污染。

### 2. 目标结构

建议在树木模块内维护：

```text
TreeRecord {
  id: number             // 稳定 treeId，单调递增，持久化
  species: 'oak' | ...   // 树种定义 id
  cell: number           // 所属地形格索引
  x, z, scale            // 世界位置/初始尺寸
  ageSeasons: number     // 树龄（季）
  health: number         // 0..1，预留给病害/干旱，不先做复杂系统
  state: 'sapling' | 'mature' | 'stump'
  plantedYear?: number   // 人工补种来源，可选
  renderSlot: number     // 当前渲染实例槽位，不属于模拟身份
}
```

- `treeRecords` 作为唯一树木状态来源（数组或 `Map<treeId, TreeRecord>`），模块内索引 `treeById` 仅运行时派生。
- **当前实现边界（身份契约）**：`treePositions` 仍是按 `treeId` 连续排列的追加式数组，删除只改 `state` 不压缩；业务读取统一走 `treeRecord(id)` / `record.id`，但数组下标仍等于 ID。因此当前支持“身份与渲染槽位分离”，尚不支持真正稀疏 ID、实体销毁后数组重排；未来需要时必须移除所有 `treePositions[index]` 假设。
- 渲染层只消费 `TreeRecord.renderSlot`：`treeInst/trunkInst/boulderInst` 的槽位可回收、可重排、可整批重建；模拟任务、林食账本、存档只认 `treeId`。
- 允许同一 `treeId` 在批量重建后更换 `renderSlot`，但 `TreeRecord.id` 不变；删除树时先清理模拟引用，再释放/隐藏槽位。

### 3. 关键引用改造

| 当前引用 | 目标 |
|---|---|
| `treePositions` 下标即 id | `TreeRecord.id`；位置/格坐标从 record 读取 |
| `treeInst.setMatrixAt(id, ...)` | `treeInst.setMatrixAt(record.renderSlot, ...)` |
| `v.treeId`、`forestryCandidates/forestTreeAllowed/forestReservedIds` | 保持字段名 `treeId`，值改为稳定 `treeId` |
| `resources.forestForage.used[i]` | 以稳定 `treeId` 字符串/数值键记账；每次存读后按 ID 重建索引 |
| 建筑 `obstacles: [{kind:'tree',id}]` | 字段可保留 `id` 但语义改为稳定 `treeId`；读档找不到时从障碍列表清理并从已清理进度回退/重算 |
| `removedForest`、`stumps`、`saplings` | 统一落到 `TreeRecord.state` + `ageSeasons`，旧 Set/Map 如保留只作派生视图 |
| `plantedTrees` 存 cell 数组 | `trees` 存档记录数组（含 id/species/cell/age/state/plantedYear），不再靠 cell 顺序推导身份 |
| `restorePlantedTreeSlots(cells)` | 改为读档阶段 2 重建 `treeRecords/treeById/renderSlot` 映射 |

### 4. 旧存档迁移策略（一次性边界）

读档预验证阶段检测 `d.trees` 是否存在：

- 新档：直接按记录恢复，`treeIdSeq = max(保存的 treeIdSeq, max(tree.id))`。
- 旧档没有 `d.trees`：按旧规则重建当前树集合，**先给原生树保留旧下标作为 `treeId`**，再按 `plantedTrees` cell 顺序给追加种植树分配新 `treeId`；将旧 `removedForest/stumps/saplings` 按旧下标映射到 `TreeRecord.state/ageSeasons`；旧 `forestForage.used` 的数值键按同一映射转为新 `treeId`；建筑障碍中的旧下标同步映射。
- 迁移后一次保存写入新 `trees` 结构；后续不再解析旧三种集合。迁移必须是纯内存预验证，失败不得改运行时状态。

### 5. 树种静态定义（第二个树种的落点）

只在需要第二树种时增加一张轻量 `treeSpecies` 表，不先做通用物种注册框架：

```text
treeSpecies = {
  oak:  { label:'橡树',  goods:'wood', yield:8, matureSeasons:8, saplingSeasons:6, stumpRegrow:false, trunkScale:1.35, canopyColor:... },
  pine: { label:'松树',  goods:'wood', yield:7, matureSeasons:5, saplingSeasons:4, stumpRegrow:false, trunkScale:1.20, canopyColor:... }
}
```

第一版只需要字段真正有消费者的部分（产出、成熟季数、树苗季数、视觉缩放/颜色）；不要提前建“所有可能能力”的通用属性系统。

- 采伐：`lumberWork` 按 `treeRecord.species` 读取产量；护林储备线目前按“成熟树棵数”，若第二树种产量差异大，可在储备线评估中按 `speciesWeight` 加权，但保留“可采伐成熟树数”作为硬底线。
- 林食：`forestForage` 仍按每棵树/每季配额，若树种不同产量不同，由 `treeSpecies.forageYield` 驱动。
- 补种：`lumber` 的 planting 目标从“空地→默认树”扩展为按当前树/区域默认树种，第一版允许单区域一个 `plantSpecies` 选择，不做逐棵混交林 UI。

### 6. 第二树种切片验收

- 旧存档迁移后树木数量、砍伐/补种状态、林食已用额度与迁移前逐项一致；连续存读 5 次不重复、不丢失。
- 同一 `treeId` 改变 `renderSlot`（重新打包/重排实例）后，任务、障碍、账本引用仍指向同一棵树。
- 第二树种与默认树成熟季数/采伐产量不同；资源守恒仍走 `dropGoods`→批次→仓储。
- 无重复树 ID、无悬挂 `v.treeId`/障碍引用/林食键；`removedForest` 等旧集合若保留，必须与 `TreeRecord.state` 一致。

## 三、鹿群区域种群模型（不引入个体 AI）

### 1. 与现有系统的边界

- 现有 `raid` 是狼袭**事件**：有临时 x/z/hp/mesh，不存档；保留为事件，不改造成动物种群。
- 现有 `hunter` 不追踪动物，只通过 `forageConsume` 扣公共林食额度后产出 `kind='hunter'`（蛋白+皮革）；鹿群上线时必须把“狩猎产出”从森林林食账本中拆出或建显式双来源约束，不能继续用“森林额度=动物数量”。
- 动物种群不继承树的生命周期实现：树是点实体，作物是建筑内批次，鹿群是区域种群实体。

### 2. 数据结构

```text
HerdRecord {
  id: number                 // 稳定 herdId，单调递增，持久化
  species: 'deer'
  habitatCellKeys: number[]  // 或生态区 key，由地形/森林附近格子派生并验证
  population: number         // 总头数
  adults: number
  juveniles: number
  foodReserve: number        // 首版语义：繁殖储备（非现实生态食物库存；不模拟草料/啃食/冬季短缺）
  health: number
  lastUpdatedSeason: number
  renderGroup?: { ... }      // 仅运行时表现对象，不入档
}
```

- 区域栖息地：首版从既有 `grid` 的 grass/forest 邻域生成固定生态区（或手工配置一块区域），按区域面积/树木数量算 `capacity`；不要扫描全图每 tick。
- 繁殖/死亡：仅 `advanceSeason` 统一入口推进，或按季结算的确定性更新；不引入个体出生、年龄、寻路。
- 表现：渲染层只按 `population` 抽取有限代表个体（如最多 6 只），用固定 `InstancedMesh` 槽位或一个小 Group；镜头变化只改变代表个体数量和摆放，不改变 `HerdRecord.id/population`。
- 存档：`herds: [{id,species,habitatKey,population,adults,juveniles,foodReserve,health,lastUpdatedSeason}]` + `herdIdSeq`；读档阶段 2 重建 `herdById`，阶段 3 校验引用（首版狩猎只按区域查找，不需要建筑到 herd 的持久强引用）。

### 3. 与狩猎/资源账本的关系

建议首版狩猎流程：

1. `hunter` 在 `work()` 前查可猎鹿群：区域匹配、`population > harvestFloor`（如保留最低种群阈值）；
2. 扣减 `population`/`adults`，记录本次收获量；不直接改森林林食 `forestForage`；
3. 产出仍走既有 `dropGoods(v,b,'hunter',amount,leather)`→地面批次→搬运→仓储；蛋白/皮革账本不变；
4. 账本/诊断可另记 `wildlifeHarvest` 统计，但不新增第二套库存；
5. 禁止无鹿群可用时凭林食额度虚空产出蛋白；禁止把猎杀量只记账面不扣种群。

### 4. 首版验收

- 种群守恒：`初始 population + 出生 - 自然死亡 - 被捕猎 = 当前 population`，且与猎获蛋白/皮革数量对账。
- 存读回环：`herdId` 稳定、人口数据不重算、不存在重复 herd；旧存档无 `herds` 时按场景初始化规则处理（明确默认是否开启，开启则需承认默认经济与 golden 变化，绝不把动物产出偷偷塞进旧测试）。
- 渲染独立性：改变代表鹿数量/镜头或重建 InstancedMesh 不改变 `HerdRecord` 数据。
- 不引入个体寻路、个体 AI 或把所有动物变成建筑/实体注册表。

## 四、实施顺序与门禁

1. **先树身份迁移**：完成 `TreeRecord/treeId/renderSlot` 与旧档迁移，补 `tests/core.mjs` 树身份存读/槽位重排测试；不同时引入动物。
2. **再第二树种**：在树身份稳定后加 `treeSpecies` 与一个第二树种，验证采伐/补种/林食/存档；资源产出走现有物流链。
3. **最后鹿群种群**：先只做区域种群与一个猎鹿产出链路；狼袭事件保持原样；不做个体 AI。
4. 每个切片都必须更新 `docs/` 交接说明，跑 `node build.mjs && node tests/core.mjs && node tests/budget.mjs && python3 tests/check_align.py frosthold-threejs.html`，涉及界面/建造面板时补浏览器截图或对应 Playwright 场景审查。
5. 若默认场景开启鹿群或改变树木/狩猎数值，必须把变更视为有意基线更新并重跑/审阅 `tests/golden.json`、`docs/strategy-curves.json`；未准备好前优先以场景配置项隔离，不偷偷改变既有默认曲线。

## 五、明确不做

- 不做 ECS、巨型 `WorldEntity` 基类或统一对象注册表。
- 不让作物批次复用建筑 ID（已用独立 `cropBatchId`）。
- 不让树/动物/作物共享同一套生命周期实现；只共享身份/存档/重绑/清理契约。
- 不把一个 `raid` 事件对象改造成狼群种群。
- 不让鹿群追踪每只鹿的饥饿、路径或社交关系，直到区域种群模型已被证明有稳定消费者。
