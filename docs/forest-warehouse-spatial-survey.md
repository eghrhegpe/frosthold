# 森林与仓储空间测绘（真实源查询）

本工具不是评分器、推荐最优解或第二套模拟器。基线为真实严格零库存世界，
固定种子、t=0、现有建筑占用；每个方案只做查询和拟建占地反事实，
不推进时间、不施工、不改资源、正式规则或世界尺寸。完整 GameSnapshot
在测绘前后逐字段相同。脚本使用 GameAPI 的全部合法选址和真实
canPlace/footprintCells，而非凭网格颜色推断建筑合法性；空间合法不代表材料已筹齐。

## 可复现入口与当前实际产物

```sh
node build.mjs
d=experiments/.experiment-cache/spatial-survey
mkdir -p "$d"
node experiments/spatial-survey.mjs --seed=37 --size=22 --out="$d/seed37-22.json" --csv="$d/seed37-22.csv"
node experiments/spatial-survey.mjs --seed=37 --size=36 --out="$d/seed37-36.json" --csv="$d/seed37-36.csv"
node experiments/spatial-warehouse-scene.mjs --out="$d/seed77-warehouse-history.json"
node experiments/spatial-survey-summary.mjs "$d/seed37-22.json" "$d/seed37-36.json" "$d/seed77-warehouse-history.json" --out="$d/receipt.json"
```

预测路径最慢约20–30秒（36²），`--routes=none` 仅测静态资源/合法空间，
不称不可达；64²仅在实验 VM 放宽尺寸验证，生产范围不动：
```sh
node experiments/spatial-survey.mjs --seed=11 --size=64 --routes=none --out="$d/seed11-64.json"
```
仓库中的 [关键点真实小收据](../experiments/fixtures/spatial-survey/key-points.json)
保留源、完整JSON SHA、完整合法计数、关键坐标的原始字段、联合树ID和验证结果。
完整 JSON/CSV/HTML 输出到已有 gitignore 的实验缓存目录，不把每次多MB重复数据
入库。可视化以实际 JSON 为输入，不重新模拟经济。

当前两个正式大小的数据实际测于
`a9f09d59cae6d8efdeae714d4b69e95292d6dc80`，src
`0776e56c39b22a783194d76cb4c43d8f766c344d`（已有正式建筑 access 模块；
该版本只为水磨声明访问点，护林/采集仍为旧的真实外围入口）。脚本检查建筑
是否声明 accessPoints：有声明逐旋转分析；没有声明且真实 footprint 相同才合组；
所有四向候选都用原 canPlace 验证。全层覆盖、rot组和证据单独记录：

| 场景 | 护林合法位置/旋转 | 采集合法位置/旋转 | 实际路径评估 |
|---|---:|---:|---|
| seed37 22² t0 | 373 / 1492 | 359 / 1436 | 全部位置，约2.27s |
| seed37 36² t0 | 1157 / 4628 | 1143 / 4572 | 全部位置，约19.13s |
| seed11 64²* t0 | 3901 / 15604 | 3880 / 15520 | 未评估，静态约9.09s |
| seed77 22² t4320 | 不混入本图 | 不混入本图 | 3个历史实验仓位样本 |

*64²结果明确绑定历史源 `dd7d0e677a045a97a3215f1c4437327523967f39`
(src `e015548cfcdc4e4eb0d4e40aaec3cae1f3c31b17`)，不称为新版本运行。
它是静态尺寸压力图而非稳定64²实际经营。以上最新22/36的关键点原生 GameAPI
explain、完整位置顺序及场景范围独立对拍通过；历史场景校验数据完整性和源
而不是用最新规则伪造旧证据。

## 森林事实与字段边界

- **世界实体**：src/00-scene.js `treeRecord`, `treeStateOf`,
  `managedForestSlotCap`, `treeLumberYield`。v2每棵成树基础1木，橡/松同一；
  老v1基础4/5木另有非工具倍率，不混合口径。天然、人工、苗、桩和removed保持
  原ID；名义栽植树位上限v2每格6，旧v1新增槽1，不能拿槽位数当现有成树。
- **范围/作业**：src/45-villager-ai.js `forestCandidateIndex` 原坐标桶，
  `forestRange` <4.8、`forestLand` 排除道路/待建道路/建筑/清障/非林草地及中央
  堆场格，`forestTask`、`forestryCandidates`。matureBefore天然与人工都有；
  workableBefore/After 是原生资源候选，扣拟建 footprint 和活状态，不受库存
  停产线清零。workableTreeIds 是逐树原ID。clearanceQuote 用
  src/31-placement.js 原成熟树清障口径，**不能**和被占地前木量重复计。
- **一次性和可持续**：oneTimeWood 是排占地后所有有效成树基础木量，不声称全可采。
  cutStockUpper 扣 reserve=6 的静态最乐观木材上界（忽略其他站保留树、令牌、路、
  岗和后续生长）。forestCutBudget 的 burst=2、regrow=540s，冻结当前成树的
  令牌回补 M×360/540 只是一年令牌数，**不是年度木材**；每季真实增长改变 M。
  原 forestryPlan 与 forestTreeAllowed 受现有站状态、覆盖多个站的储备和认领限制。
  拟建 eligibleCuts、sustainableWoodPerYear 和净收益均 null（明确未知）。
- **树种与工时证据**：独立实际成熟橡树ID100短作业夹具（dd7）在裸手10秒和
  满工具约6.05秒产1木，随后同桩补种约6.05秒（满工具连续磨损0.672222点）。
  选pine不会立即把既有oak树桩变松：正ID留原树种，旧桩仍6季；新负ID槽才按选定
  树种4/6季。该短工作没有长期运输/成熟，不能作为年度木材收入。
- **林食**：src/46-scenario-engine.js 的 forageRangeStats/forageQuotaParts、src48
  forestTrees 半径<=4.5，源每树.5/季和每格1/季，真实同季used账本；
  seasonCapacity、seasonRemaining 是共享额度，不是到仓粮。联合候选按唯一树ID
  及真实共享格额度再算，不简单相加。
- **实际可达**：src/40-pathfinding.js `siteExteriorAccess` 原生施工阻挡后的外围/村庄
  连接；`buildingApproach(...,'worker')`, `reachableApproach`,
  `treeStation`, `stockpileApproach`。同一初始实际居民，先保留 post-footprint
  工作候选不变，再只读遮挡 footprint 前后比较原生选中路线，try/finally还原；
  不调用会领任务/耗令牌的 lumberApproach。不等于每棵树均可采；测量的是此居民
  此候选的一条潜在有效树站/堆场路径，非园区全部路径/真实人秒。
  pathCells格数、waypoints点数、weightedCost原生加权、worldDistance含吸附原始
  起点及walkingLane的几何格长；personSeconds=null。独立97ab原生6格同路测试草/
  木/石实动4.65/3.50/2.95s而权重5/4.1/3.0303；另单批1木近/远实际交付1.65/
  12.55s。不能以路线权重除固定速度假冒完整劳工时间。

### 实际关键对照，seed37 22²

| 护林锚点 | 成树原范围 | 占地成熟树损失 | 排占地后资源 | 一次性木潜力 | 扣保留的静态上界 | plant cells/名义槽 |
|---|---:|---:|---:|---:|---:|---:|
| (2,3) | 32 | 0 | 32 | 32 | 26 | 60/360 |
| (4,2) | 34 | 0 | 34 | 34 | 28 | 61/366 |
| (4,4) | 36 | 6 | 30 | 30 | 24 | 60/360 |

(2,3)/(4,2) 同时扣两方占地：32和34的交集32、并集34，只新增2个唯一成熟树；
不是66木独立产能。真实受控完成两座站、不扣价不推进时间，
forestryPlan的eligible集合并集也只有34；A stopAt=0时原始计划mature0/eligible0，
实物成熟32完全保留。随后 GameSnapshot 回到原局逐字段一致。36²种子同图：
两场31/29附近（具体第一/第二29/31），交26、并34，新增5树。采集层联合配额
另按共享格调用原 forageQuotaParts。

## 仓储：独立历史原型，不冒充正式设施

[仓储小证据](../experiments/fixtures/spatial-survey/warehouse-seed77-dd7.json) 是
dd7历史 prototype+access A/D 的独立真实原生路线研究。真实 seed77存档 t4320，
32人59栋，中央木192/矿1，16个1木实体lot中只有10个可达中央。展示器把同一
原始存档（SHA256见小fixture）在最新源重新加载为地图背景，核验全部16个lot
ID/数量/坐标及人口建筑数；路径数字**保留原历史源**，不用已变化的access patch
伪造当前仓库经营。spatial-warehouse-scene重建地图和显示历史测量，不自动重测
历史路线。

| 候选仓点 | 对同10批假想重载运输理想人秒 | 新占地阻断原中央lot数 | 假想仓→铁匠/劈柴人秒 |
|---|---:|---:|---:|
| 原中央 | 237.572 | 0 | 8.696 / 0.741 |
| (5,-6) 正面受阻可兜底 | 139.312 | 0 | 18.293 / 32.078 |
| (1,-7) | 128.008 | 3 | 17.939 / 25.636 |
| (10,1) | 192.354 | 2 | 36.006 / 49.791 |

条件模型只算同样10批重载路线的各段速度积分（非pathCost，空载1.35、载1.15、
木路倍率1.35/石路1.65）；无空载取货、交通、等待、交付、建造与后续补料。
三个仓是几何完成体夹具，容量60，**实际没有货**，未建造付款、不转库存。
原型实际选源仍中央，矿库存1不足整批2。故不是已实现节省98/110/45人秒，
更不是一年盈利；净收益=null。仍有已知跨区风险：全局物理库存不能代替生产者
可达库存（断桥可造成远仓物资让本地矿场误停）。本测绘不改仓储规则。

## Schema

场景 `frosthold-spatial-survey-v1` 记录真实source/world、row-major grid（cell为
z*width+x、world wx/wz半格中心）、原生treeRecords，layers 逐type有
status/coverage/metrics（单位/解释/证据）和sites。site.x/z 是世界建筑锚点，
rot为0–3；footprint 扁平cell ID，legalRotations 为该行完整合法方向集合。
gridPath 使用零基格索引坐标[x,z]，worldDistance为几何格长；缺值/null并非零。
layers.warehouse 使用独立历史实验场景，coverage=sampled（未记录位置不能推断非法）。
pairs提供双方排占地后的唯一集合/交集/边际，每个场景只展示自己的坐标与规则。
highlights 是明确位置和单一指标关键点，不产生综合评分或排行榜。

## 离线交互预览

上述三份真实 JSON 生成后，在仓库根目录执行（不重新运行测绘）：

```sh
D=experiments/.experiment-cache/spatial-survey
node experiments/spatial-survey-preview.mjs "$D/seed37-22.json" "$D/seed37-36.json" "$D/seed77-warehouse-history.json" --out="$D/spatial-survey-preview.html"
node experiments/spatial-survey-preview-check.mjs "$D/spatial-survey-preview.html"
```

浏览器打开输出 HTML 即可；不需要服务器，也没有外部依赖。独立历史 64² 数据如已保留在 `$D/dd7d0e6/seed11-64.json`，可用同一生成器另输出 `$D/forest-dd7-64-static.html`，不能解释为当前正式大地图。详细验证范围和复现步骤见 [预览器说明](../experiments/spatial-survey-preview.md)。生成数据及 HTML 不入 Git。
