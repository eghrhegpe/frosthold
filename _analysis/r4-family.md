# R4 Phase 3.2 家庭与住房实验原型

状态：**实验开关默认关闭，不进入生产默认增长/住房契约。**

分支：`exp/r4-family`。实现集中在 `src/22-family.js`，仅在开关开启时包装既有 `popCap`、床位统计、增长解释、幸福目标、工作间隔、出生/减员和存档序列化。默认关闭时所有包装函数直接转调原实现；新增的 `dorm` 建筑定义和建造行也不会出现在默认建造菜单中。

## 1. 开关与入口

显式开关：

```js
resources.familyExperiment === true
// 或
p2.familyExperiment = true | false
```

- 默认 `false`；全新存档不写入 `resources.familyExperiment`，也不懒创建 `resources.familyState`。
- 开启后 `resources.familyExperiment=true` 随 `resources` 自动存档；读档时由 `p2.onLoad` 恢复家庭关系。
- 另支持新开局 URL 参数 `?family=1`，只在加载时设置一次；没有设置页开关。
- Node/控制台可通过 `p2.family` 检查状态、计时器、宿舍、增长原因和恢复函数。

## 2. 家庭口径

R4 原型把“一户民居”明确为：

- **2 名成年成员 + 最多 1 名儿童**，共 3 人；
- 与现有 `HOUSE_BEDS=3` 对齐，因此开关开启时民居床位上限仍为 3；
- 儿童在实验中不进入 `assignIdle` 岗位分配；`readyAt` 额外设为出生后 120 游戏秒，作为年龄系统落地前的占位延迟。

这不是完整的多孩/年龄/教育模型。R4 只验证“成年男女配对—入住民居—条件满足后生育”的闭环；多孩、成长、教育、继承和家庭破裂留给 Phase 3.1/3.2 后续切片。

初始 5 名村民按当前数组下标确定性分配性别：偶数为 `M`、奇数为 `F`，即 3 男 2 女。**不新增随机流**；配对始终取第一个未配对男性和女性。

## 3. 时间、食物、健康与生育公式

民居为空且已完工时，家庭 tick 按以下顺序处理：

1. 食物与健康门：
   - `food >= 20`
   - `health >= 50`
2. 有可配对成年男女；
3. 有可用民居或宿舍过渡位；
4. 配对并移动到民居；
5. 配对计时：`FAMILY_FORM_SECONDS = 6` 游戏秒；
6. 成立家庭后生育计时：`FAMILY_BIRTH_SECONDS = 14` 游戏秒；
7. 出生时复用既有食物账：`p2.food.consume(10, 'growth')`。

因此从空民居入住到儿童出生的总时间约为 **20 游戏秒**。测试在 0.05s 步长下实测出生时间约为 **20.05s**，断言区间为 `19.9s ~ 20.3s`。

食物或健康在计时期间跌破阈值时，家庭 tick 直接返回，配对/生育计时器暂停；恢复后继续累计。生育还受以下上限约束：

```text
每户儿童数 < 1
house.occupants < 3
```

满员民居不会再由旧的通用移民路径刷人。开关开启时，`50-world-step.js` 的旧 `popTimer` 增长分支被替换为 `p2.familyGrowthTick(dt)`；没有家庭生育时不会产生新的成年移民。

## 4. 住房与宿舍

### 民居

- 每栋完工民居最多绑定 1 个家庭。
- 家庭移动到民居时，`house.occupants` 增加 2；儿童出生后再增加 1。
- 民居的 `familyId` 是运行时索引；它不加入 `buildings` 存档白名单，读档后由 `resources.familyState.families` 重建。
- 若民居已有 R3 床位占用但没有 R4 家庭记录，R4 不会把它误判为空屋；需要先由既有拆房/改派流程清空或迁移。

### 宿舍 `dorm`

新增建筑定义：

```js
buildingDefs.dorm = {
  label: '宿舍',
  cost: { wood: 20 },
  w: 2,
  d: 2,
  jobs: 0,
  // 每栋最多 2 户成年家庭、4 名成人；不能生育。
}
```

宿舍是过渡住房：

- 每栋最多 `FAMILY_DORM_HOUSEHOLD_CAP = 2` 户；
- 每户为 2 名成人，因此 `FAMILY_DORM_CAP = 4`；
- 宿舍家庭可以配对和入住，但不推进生育计时器；
- 当出现空民居时，等待中的宿舍家庭优先迁出，迁出后宿舍床位和 `familyIds` 同步减少。

宿舍幸福惩罚为全局公式：

```text
dormFamilyCount = 当前 status='dorm' 且建筑已完工的家庭数
dormHappinessPenalty =
  min(24, 12 * dormFamilyCount)

happinessTarget = 既有幸福目标 - dormHappinessPenalty
```

实测两户同时住在一栋宿舍时，`dormHappinessPenalty=24`，基础幸福目标 85 变为 **61**；实际幸福按既有 4 点/秒漂移接近 61。

宿舍居民的生产间隔额外增加：

```text
workInterval = 既有 workInterval + 1s
```

普通幸福状态下由 6s 变为 **7s**；若已处于低幸福区间，既有 9s 基础间隔变为 10s。该惩罚按村民当前 `homeHouseKey` 解析到的完工宿舍判定。

## 5. 与既有床位、人口上限和增长原因的关系

开关开启时，R4 包装以下函数；关闭时全部返回原结果：

- `popCap()`：

  ```text
  议事厅床位 5
  + 完工民居数 × 3
  + 完工宿舍数 × 4
  ```

- `houseBeds()`：仍为 `完工民居数 × 3`。
- `totalBeds()`：在 R3 的议事厅/民居床位上增加宿舍床位。
- `totalOccupied()`：计入宿舍 `occupants`。
- `growthBlockReason()`：返回 R4 的 `food` / `health` / `housing` / `pair` / `ready` 解释。

R4 没有改变默认 `HOUSE_BEDS=3`、`HALL_BEDS=5`，也没有改变默认 `popCap=5+3*houses`。R3 的 `homeHouseKey`、`occupants`、拆房改派和旧档推断仍是床位守恒基础；R4 只在其上增加家庭对象和家庭级成员关系。

## 6. 存档字段

`resources.familyExperiment`：

```json
true
```

`resources.familyState`：

```json
{
  "version": 1,
  "nextFamilyId": 2,
  "profiles": [
    {
      "sex": "M",
      "ageStage": "adult",
      "familyId": 1,
      "spouseIndex": 1,
      "childOf": null
    }
  ],
  "families": [
    {
      "id": 1,
      "husbandIndex": 0,
      "wifeIndex": 1,
      "houseKey": "-7,-10",
      "dormKey": null,
      "status": "active",
      "formTimer": 6.05,
      "birthTimer": 0,
      "formedAt": 6.05,
      "birthAt": 20.05,
      "children": [5]
    }
  ]
}
```

- `profiles` 按下标与 `villagers` 对齐；`spouseIndex`、`children`、`husbandIndex`、`wifeIndex` 也使用村民下标。
- 既有 `homeHouses`、建筑 `occupants`、`population`、`readyTimes` 继续由原存档逻辑保存。
- 读档时先执行 R3 住房迁移，再执行 R4 `familyRestore()`：恢复 `sex/ageStage/familyId/spouseIndex/childOf`，按家庭位置重算民居/宿舍计数，并把运行时 `house.familyId`、`dorm.familyIds` 重建出来。
- 读档人口补齐阶段会临时抑制 `familySerialize()`，避免新增的补齐村民把尚未恢复的 `profiles` 覆盖成默认值；恢复完成后强制序列化一次。

## 7. 实测结果

验证命令：

```bash
cd /home/user/frosthold/_worktrees/r4-family
node build.mjs
node tests/core.mjs
node tests/verify_housing_r3.mjs
node tests/verify_family_r4.mjs
```

本轮实测：

- `core.mjs`：**132/132 passed**，53 个新模拟局；
- `verify_housing_r3.mjs`：**28/28 passed**；
- `verify_family_r4.mjs`：**40/40 passed**。

R4 脚本覆盖：

1. 默认关闭：无 `familyExperiment`/`familyState` 写入、无家庭状态、旧通用增长仍在约 12s 后补员；
2. 开启后初始男女确定性、配对、夫妻双向索引、民居一户和 3 人床位；
3. 空民居约 20s 生育，出生消耗 10 食物；
4. 满员后继续快进 30s 不新增人口/儿童；
5. 第二栋空民居形成第二户；
6. 食物/健康门、运行中关闭开关；
7. 宿舍两户/4 人、不能生育、幸福目标 85→61、宿舍工作间隔 6→7；
8. 宿舍家庭迁入民居后生育；
9. 存档/读档关系、床位、儿童和二次存档 JSON 不漂移；
10. 两户民居+议事厅剩余单身成人的床位守恒（3+3+1=7）。

## 8. 未决问题与整合风险

1. **拆房改派尚未与家庭状态完全联动。** R3 拆房时会移动 `homeHouseKey` 并改派床位，但 R4 的 `families[].houseKey/dormKey`、计时器和 `house.familyId` 不会自动迁移。当前 R4 测试覆盖正常入住、生育、宿舍迁出和读档；未覆盖“家庭居住期间拆房”。整合时需要决定：拆房是否禁止有儿童的家庭、是否整体迁移家庭对象，或把家庭迁移接到 `reassignDisplacedHomes`。
2. **开关中途开启的旧档只支持空屋配对。** 已有 R3 居民可能全部占用民居，且没有 `familyId`；R4 不会强制拆散既有床位。需要后续做旧档家庭推断或明确“实验只对新开局/空屋生效”。
3. **儿童不是完整年龄系统。** 当前仅阻止空闲岗位分配，120s 后的成长、教育、多孩、继承和家庭寿命均未实现。
4. **宿舍数值未做玩法平衡。** 全局幸福惩罚 12/户、封顶 24，以及工作间隔 +1s 是实验值；宿舍是否应影响生育意愿、流民速率或建筑上限仍需浏览器实测。
5. **HUD/设置入口不完整。** 目前只有建造页宿舍行和开启时的 buildbar 按钮；没有家庭总览、生育倒计时、宿舍惩罚说明或设置页开关。R4 未改总览页既有默认 DOM。
6. **未跑浏览器 audit/真机截图。** 本卡按要求以 Node 验证为主；Three.js 宿舍外观仅复用简单盒体/屋顶，视觉与点击绑定需要后续浏览器子集验证。
7. **`familyState` 是新增存档资源。** 默认关闭的新档不写该字段；但开启后关闭开关，已保存的 `familyState` 会保留，以便再次开启时恢复。若产品要求关闭即清除实验数据，需要在 setter 中显式删除并做存档迁移。

## 9. 为什么不默认开启

R4 改变的是人口增长触发条件、生育食物消耗、家庭与民居的绑定、宿舍幸福/工作间隔以及存档结构。虽然默认关闭时 `core.mjs` 132/132、R3 28/28 和默认存档字段均保持不变，但开启后的玩法节奏、拆房迁移、旧档兼容和浏览器 UI 还没有完整验收。因此本卡只交付可复算的实验原型与独立测试，不替换生产默认增长契约。
