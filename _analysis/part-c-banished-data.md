# Part C · 本机 Banished（放逐之城）静态取证报告

- 取证时间：2026-12-29（本机只读扫描，未联网、未运行游戏、未修改安装目录）
- 取证对象：`C:\Program Files (x86)\Banished`（中文 v5.5 整合 / MegaMod 版，2017 年文件时间）
- 配套产物：`scan-c-inspect.py`、`scan-c-packages.py`、`scan-c-decode-docs.py`、`scan-c-textprobe.py`、`scan-c-chinese.py`；`scan-c-pkg-small.json`、`scan-c-pkm-large.json`、`part-c-docs-decoded.txt`、`part-c-chinese-samples-IdleYao.txt`、`scan-c-textprobe-large.txt`
- 口径声明：本报告只做**安装目录静态取证**；Frosthold 源码分析不在本报告范围，所有 Frosthold 对照单元格统一写「待另一份报告填入」。

---

## 一、结论要点（先看数字）

1. **整个安装目录 3,692.34 MB（约 3.61 GiB）、383 个文件**；其中 `Windata\` 游戏数据包 3,270.9 MB（7 个文件，占 88.6%），`运行库\` 是第三方 DirectX/VC++ 修复工具及其运行时（410.15 MB、361 个文件，占 11.1%），根目录程序与文档仅 11.29 MB。
2. **体积高度集中在整合 Mod 包**：`MegaMod.pkm` 2,038.3 MB（占 Windata 62.3%）、`MegaModDecoPack.pkm` 746.4 MB（22.8%）、`IdleYao.pkm` 321.9 MB（9.8%）；原版基础包 `data0.pkg` 125.9 MB + `data1.pkg` 38.35 MB 合计仅 164.3 MB（5.0%），两个 patch 可忽略（<0.1 MB）。
3. **数据包是自定义序列化格式，条目名明文可扫，但不是标准压缩包**：各包魔数不同（如 data0 为 `D8 65 DD 87`、MegaMod 为 `A2 69 53 FF`），版本字段均为 `01 00 00 00`，路径以 ASCII 明文夹杂长度/标志字节存储（例：`Audio\Animal\Chicken.rsc:re\x0bSource`，类型后缀会被长度字节打断）。因此「精确文件条目总数」无法用正则给出，本报告给三个互补口径：**去重明文路径数、原始扩展名标记次数、`Template\` 名称段去重数**（均为下界/引用次数，非真实归档文件数）。
4. **可识别内容量级：原版是「数百个资源条目 + 约 140 个 Template 名称段」，整合 Mod 把量级推到「数千」**。data0 去重路径 662、原始 `.rsc` 标记 4,159 次、`Template\` 名称段 141、`Models\Buildings\` 名称段 50；data1 为 74 / 807 / 32 / 1。MegaMod 去重路径 **10,116**、`.rsc` 标记 **49,289** 次、`Template\` 名称段 **2,233**；DecoPack 4,310 / 26,127 / **1,432**；IdleYao 1,626 / 6,871 / 31（但含 838 个 `.rsc`、734 个 `.png`、53 个 `.fbx` 的完整资源路径）。
5. **原版建筑/资源英文名可大量辨认**：data0 中 Wood 命中 325 次、Stone 280、Fish 84、Iron 97、Tailor 52、Gatherer 44、Market 39、Doctor 36、Forester/Fisherman/Hunter 各 34~39；`Template\` 段可见 TownHall、Market、Chapel、SchoolHouse、DoctorHouse、TradingPost、Well、Quarry、IronMine、ForesterLodge、HunterLodge、FishermansDock、GatherersShelter、Herbalist、Cemetery、CropField、Orchard、Pasture、StorageBarn、Tavern、Toolmaker、WoodHouse、StoneHouse 等。
6. **中文文本主要在 `IdleYao.pkm`（UTF-8 明文）**：连续中文片段 1,124 段、去重 898 段，可读到「教堂、农舍、磨坊主、果酒厂、榨油坊、梯田、风车、仓库、市场、医院、学校、铁匠、裁缝、蓝图、石材、建造需求、幸福度、教育、人口、燃料」等；data0/data1 与 MegaMod/Deco 中未发现成段中文（少量 GBK/UTF-16 命中经上下文核对为压缩/二进制随机字节）。文档自述 V5.5 是「全覆盖式」中文整合 Mod，创意工坊 Mod 名 `IdleYao`。
7. **平衡数值无法从本地二进制直接读出**：`.rsc` 是编译后的序列化资源，数值是与字符串交错的原始浮点/整数（如 Chicken.rsc 头部可见 `3F E0 1C 32` 等 IEEE 浮点字节），在没有字段 schema/解析器的情况下不能把「木材产量、人口容量、价格」映射到具体字段。文档里的造价/容量数字属于**Mod 作者文字自述**（102 行建造需求、仓库 6000→10000、大仓库 15 万、国库 3,999,999 等），不能等同于从包内提取的数值。
8. **没有随包地图/存档**：`save\` 目录为空；只见到 `Dialog\MapParams.rsc`、`Dialog\Scenario.rsc`、`Game\Scenario\Tutorial*`、`Template\UtilityMapLarge/Medium` 等地图参数/教程场景资源，Banished 地图由种子程序化生成。更新说明提到的「72 张载入图」是用户存档，当前安装目录内不存在。

---

## 二、方法与可复现命令

### 2.1 只读约束

- 仅对 `C:\Program Files (x86)\Banished` 做 `Get-ChildItem` / `Get-Item` / 流式 `open(...,'rb')` 读取；未写入安装目录、未运行 `Game-64.exe`、未联网。
- 所有脚本与结果只写 `D:\GameDev\projects\frosthold\_analysis\`，文件名均以 `scan-c-` 或 `part-c-` 开头。
- 大文件采用 8 MiB 分块 + 512 B 块间重叠读取，不整包入内存；单条 PowerShell 命令均在 2 分钟内完成（MegaMod 2.0 GB 扫描为后台任务）。

### 2.2 头部格式确认（先 hex，再写正则）

```powershell
python D:\GameDev\projects\frosthold\_analysis\scan-c-inspect.py `
  "C:\Program Files (x86)\Banished\Windata\data0.pkg" 512
```

实测头部（data0.pkg）：

```text
00000000  D8 65 DD 87 01 00 00 00 0C 00 00 00 53 00 5B 00
...
00000036  41 75 64 69 6F 5C 41 6E 69 6D 61 6C 5C 43 68 69 63 6B 65 6E 2E 72 73 63 3A 72 65
00000051  0B 73 6F 75 72 63 65 00
```

- 前 4 字节是每包不同的魔数/校验（data0 `D8 65 DD 87`、data1 `D3 6D 65 82`、IdleYao `02 BC 12 94`、MegaMod `A2 69 53 FF`、Deco `28 69 9B AE`；patch0/patch1 又是另一种 `xx BF/19 00 80` 形态），随后固定 `01 00 00 00`。
- 路径以明文 ASCII 出现，但**字符串中间会插入长度/类型字节**（`Chicken.rsc:re` + `0B` + `source`；`duck.rsc:reso` + `08` + `rce`），所以朴素的「最长 ASCII 串」会把 `:resource` 截断；本扫描只取到扩展名为止，并用 `Template\` 等前缀正则兜底。
- data1.pkg 头部还保留构建机路径：`C:\Projects\Buildy\bin\WinData\`；`Game-64.exe` 内 PDB 为 `C:\Projects\Buildy\bin\x64.Release\Application-x64.pdb`。

### 2.3 包条目与文本扫描

```powershell
cd D:\GameDev\projects\frosthold\_analysis

# 四个小包（约 172 MB）
python scan-c-packages.py `
  "C:\Program Files (x86)\Banished\Windata\data0.pkg" `
  "C:\Program Files (x86)\Banished\Windata\data1.pkg" `
  "C:\Program Files (x86)\Banished\Windata\patch0.pkg" `
  "C:\Program Files (x86)\Banished\Windata\patch1.pkg" `
  --out scan-c-pkg-small.json

# 三个大包（约 3.25 GB，建议后台跑）
python scan-c-packages.py `
  "C:\Program Files (x86)\Banished\Windata\IdleYao.pkm" `
  "C:\Program Files (x86)\Banished\Windata\MegaMod.pkm" `
  "C:\Program Files (x86)\Banished\Windata\MegaModDecoPack.pkm" `
  --out scan-c-pkm-large.json
```

统计口径（脚本内实现）：

- `unique_paths`：匹配 `目录\…\文件.扩展名` 的路径（扩展名白名单含 rsc/png/fbx/wav/dds/ksm 等），归一化（小写、`/`→`\`）后去重；**受序列化插字节影响，是下界**。
- `path_occurrences`：明文路径命中次数；同一资源在索引、序列化数据、引用处会重复出现，不能当文件数。
- `ext_token_count`：原始 `.rsc`/`.fbx`/`.png`/`.wav` 等字节串出现次数，不受路径分片影响，但同样含引用重复。
- `prefix_counts` / `prefix_unique_names`：对 `Template\`、`Models\Buildings\`、`Dialog\`、`Terrain\`、`Audio\`、`Texture\` 等前缀取连续名称段去重（如 `Template\ForesterLodge.rsc` → `foresterlodge`）；名称被插字节截断时会产生 `foresterlod` 这类片段，因此它也是「可识别名称段」而非精确对象数。
- `keyword_hits`：约 60 个英文关键词在 ASCII 与 UTF-16LE 下的出现次数 + 上下文样本。

### 2.4 中文编码与文档解码

```powershell
# 运行库/根目录 txt、ini、doc（GB18030/UTF-8/UTF-16 自适应；.doc 做字符串提取）
python scan-c-decode-docs.py
# 产物：part-c-docs-decoded.txt

# 定向中文词（UTF-8/GB18030/UTF-16LE）+ 地图/存档片段
python scan-c-textprobe.py "C:\Program Files (x86)\Banished\Windata\IdleYao.pkm"

# 连续 UTF-8 中文片段去重导出
python scan-c-chinese.py "C:\Program Files (x86)\Banished\Windata\IdleYao.pkm" 500
# 产物：part-c-chinese-samples-IdleYao.txt
```

### 2.5 程序文件元数据与体积

```powershell
$root='C:\Program Files (x86)\Banished'
Get-Item "$root\Game-64.exe","$root\Runtime-x64.dll" |
  Select-Object Name,Length,LastWriteTime,@{n='Ver';e={$_.VersionInfo.FileVersion}}
# 全目录体积
Get-ChildItem $root -Recurse -File | Measure-Object Length -Sum
```

---

## 三、条目与体积统计表

### 3.1 安装体积构成

| 位置 | 体积 | 文件数 | 占总安装 | 说明 |
|---|---:|---:|---:|---|
| `Windata\`（全部 .pkg/.pkm） | 3,270.90 MB | 7 | 88.6% | 游戏数据与 Mod 包 |
| `运行库\`（DirectX Repair + VC++/DX 运行时） | 410.15 MB | 361 | 11.1% | 第三方修复工具，非游戏资产 |
| 根目录（exe/dll/文档/卸载器/crash.dmp） | 11.29 MB | 15 | 0.3% | 含 0.59 MB `crash.dmp`、1.35 MB 卸载器 |
| `save\` | 0 MB | 0 | — | 空目录（无本地存档） |
| **合计** | **3,692.34 MB** | **383** | 100% | — |

`Windata\` 内部（占 Windata 比例）：

| 文件 | 大小 | 占 Windata | 时间戳 | 初步归属（见第五节） |
|---|---:|---:|---|---|
| `MegaMod.pkm` | 2,038.30 MB | 62.3% | 2017-02-12 | 大型第三方 Mod 资源包 |
| `MegaModDecoPack.pkm` | 746.38 MB | 22.8% | 2017-02-12 | 装饰/植被/地形扩展包 |
| `IdleYao.pkm` | 321.89 MB | 9.8% | 2017-10-12 | 中文整合/汉化 + 药药 Mod（创意工坊 `IdleYao`） |
| `data0.pkg` | 125.92 MB | 3.8% | 2017-06-30 | 原版基础数据（音频/贴图/模型/模板） |
| `data1.pkg` | 38.35 MB | 1.2% | 2017-06-30 | 原版 UI/字符串表/模板/地形 |
| `patch0.pkg` | 0.05 MB | <0.1% | 2017-09-10 | 字体图片补丁（3 个 png） |
| `patch1.pkg` | 0.01 MB | <0.1% | 2017-09-10 | 调试/共享 UI 补丁（3 个 rsc） |

程序二进制（根目录）：`Game-64.exe` 2,061,312 B（1.97 MB，2017-10-06）、`Game-32.exe` 1.74 MB、`Runtime-x64.dll` 2.49 MB、`Runtime-x32.dll` 2.28 MB、`VideoDX11-x64.dll` 0.12 MB、`VideoDX9-x64.dll` 0.12 MB（32 位对应更小）。**所有 PE 的 VersionInfo 字段（ProductName/FileVersion/CompanyName）均为空**（定制打包器未写版本资源）；可从二进制字符串确认内部工程名 `Buildy`、x64 Release PDB 路径与 `textVersion`/`textModVersion`/`modsVersion` 等 UI 字段，但无法离线确定原版精确构建号。

### 3.2 各数据包扫描结果

> 「去重路径」是可打印、带扩展名且归一化后的路径数（受序列化插字节影响，**低估**）；「原始标记」是不依赖路径连续性的扩展名出现次数（含重复引用，**高估**）；`Template`/`Models` 等是前缀名称段去重数（截断变体并存，非精确对象数）。

| 包 | MB | 去重路径 | 路径命中 | 原始 `.rsc` | `.png` | `.fbx` | `.wav` | Template 名称段 | Models\Buildings 段 | Dialog 段 | Terrain 段 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| data0.pkg | 125.9 | 662 | 3,358 | 4,159 | 436 | 653 | 96 | 141 | 50 | 57 | 28 |
| data1.pkg | 38.3 | 74 | 784 | 807 | 5 | 0 | 0 | 32 | 1 | 13 | 22 |
| patch0.pkg | 0.05 | 3 | 3 | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| patch1.pkg | 0.01 | 3 | 23 | 23 | 0 | 0 | 0 | 0 | 0 | 4 | 0 |
| IdleYao.pkm | 321.9 | 1,626 | 5,808 | 6,871 | 1,152 | 897 | 1 | 31 | 26 | 19 | 10 |
| MegaMod.pkm | 2,038.3 | **10,116** | 49,712 | **49,289** | 6,497 | **13,097** | 24 | **2,233** | 36 | 78 | 57 |
| MegaModDecoPack.pkm | 746.4 | 4,310 | 29,624 | 26,127 | 1,323 | 8,888 | 0 | **1,432** | 2 | 17 | 12 |

补充：

- 去重路径的扩展名构成（部分包）：data0 `rsc 360 / png 230 / wav 70 / fbx 1 / sav 1`；data1 `rsc 71 / png 3`；IdleYao `rsc 838 / png 734 / fbx 53 / wav 1`；MegaMod `rsc 4,541 / png 4,470 / fbx 1,051 / tif 27 / wav 18 / jpg 8 / ksm 1`；Deco `rsc 2,988 / png 1,010 / fbx 301 / jpg 11`。
- MegaMod 还出现 `.msh`（3）、`.fx`（4）、`.ksm`（1）等引擎相关格式；data0 出现 1 个 `.sav` 明文标记 `Food.sav`（位于序列化资源内，非独立存档文件）。
- 顶层目录在「完整路径正则」下因插字节被切碎（如 `MaterialInstance` 被统计成 `tance`/`ialinstance` 等碎片），因此**不采用该口径做目录占比**；更可靠的是前缀专项计数（上表右侧）。data0 的 `Audio\` 名称段 121、`Texture\` 5、`Terrain\` 28；MegaMod 的 `Audio\` 33、`Terrain\` 57、`UI` 路径片段 113。
- 关键词命中次数（**字符串出现次数，含重复引用，不是物品数**），节选：

| 关键词 | data0 | data1 | IdleYao | MegaMod | Deco |
|---|---:|---:|---:|---:|---:|
| Wood | 325 | 16 | 315 | 2,925 | 1,942 |
| Stone | 280 | 36 | 322 | 2,261 | 2,864 |
| Iron | 97 | 21 | 120 | 466 | 197 |
| Market | 39 | 13 | 48 | 567 | 100 |
| School | 35 | 3 | 31 | 441 | 5 |
| Tailor | 52 | 2 | 42 | 298 | 1 |
| Quarry | 38 | 4 | 39 | 350 | 4 |
| Fish | 84 | 13 | 68 | 258 | 203 |
| Meat | 0 | 0 | 4 | 372 | 7 |
| Castle | 0 | 0 | 124 | 96 | 1 |
| Church/Chapel | 37/37 | 3/3 | 28/8 | 241/161 | 3/2 |

---

## 四、可辨认名称样本

### 4.1 原版（data0/data1）英文建筑与资源名

`Template\` 前缀去重名称段（data0 141 个、data1 32 个，合并去重后代表性条目）：

- 生产/职业建筑：`foresterlodge`、`gatherershelter`、`hunterlodge`、`fishermansdock`、`ironmine`、`quarry`、`herbalist`、`tailor`、`toolmaker`、`blacksmith`（关键词命中；模板以职业/工坊命名）、`tavern`、`market`、`tradingpost`、`storagebarn`、`storageyard`、`storagecart`、`woodhouse`、`stonehouse`、`hostel`。
- 民生/公共：`townhall`、`schoolhouse`、`doctorhouse`、`chapel`、`cemetery`、`well`、`cropfield`、`orchard`、`pasture`、`woodbridge`、`catteryard`（裁剪/制革相关）、`animalshelter`、`livestockchicken/cow/sheep`。
- 动作/其他模板：`clear`、`cleartree`、`clearrow`、`clearstone`、`cleariron`、`clearpriority`、`naturalresource*`（树/石/矿/草药/蘑菇等自然物）。

`Models\Buildings\` 名称段（data0 50 个，含截断变体）：`townhall`、`market`、`chapel`、`schoolhouse`、`doctorhouse`、`fishermansdock`、`foresterlodge`、`hunterlodge`、`gatherershelter`、`quarry`、`ironmine`、`well`、`stonehouse`、`woodhouse`、`storagebarn`、`tailor`、`tavern`、`toolmaker`、`cemetery`、`catteryard` 等。

字符串上下文样本（data0，偏移可在 JSON 中复查）：

- 职业/标题：`Topic.. ..Woodcutter...itle`、`..Forester...itle`、`..HunterLodge...itle`、`..Fisherman......Tip`、`..GathererWork`、`ProfessionFarmer/Blacksmith/Tailor/Miner`。
- 资源与 UI：`Firewood`、`Coal`、`Iron`、`Tools`、`Herbs`、`Ale`、`Leather`、`Wool`、`WinterCoat`、`Clothing0/Ragged/Fair/Excellent`、`Fish`、`Bread`（MegaMod 中亦有）、`Meat`。
- 资源表字段：`StringTable`、`game\s`、`CountGathered`、`number`、`image`；说明文本片段如 `Wells can be used to help put out fires quickly`、`The school ... provides education`（被序列化字节打断，仅能取残句）。
- 场景/地图相关：`Dialog\MapParams.rsc`、`Dialog\Scenario.rsc`、`Dialog\SaveLoad.rsc`（含 `modsVersion` 字段）、`Dialog\AutoSave.rsc`、`Game\Scenario\TutorialFood...`、`Template\UtilityMapLarge/Medium.rsc`。

### 4.2 整合 Mod 新增名称（MegaMod / Deco / IdleYao）

- **MegaMod 名称段 2,233 个**，样本：`abbey`、`collegework`（学院/工坊）、`ebwindmillstringtable`、`ebwinerystringtable`、`eboilpressstringtable`（风车/酒庄/榨油）、`druidgrove`、`druidherbalist`、`druidhunter`、`animalgrowerbird/cow/deer/horse/pig/sheep/wild`、`animalpen1/2/3`、`garemerchant`、`chootownhall`、`clmeetinghouse`、`dsph*`（成排住宅/仓库/消费生产 UI）、`bltrade`（贸易）等；`Terrain` 段可见 `blbattle`、`blcoldvalleys`、`bldesert2`、`bljunglerivers`、`blmarsh`、`blsandlake`、`blswamp` 等多种地形。
- **DecoPack 名称段 1,432 个**，以装饰/植被/运河为主：`bench01..`、`bush1..10`、`canal/canalb/canall/canalt`、`cart1`、`buckeyetree` 等；模型原始 `.fbx` 标记 8,888 次，是最大的美术资产包。
- **IdleYao（药药/汉化）**：`fishfarm`、`huanyuebuild`、`dongwu`、`traderboat`、`tombstone`、`citizencore`、`citizenhuoshan`、`nomad`、`productionyao`、`storagefm`、`stringtable` 等；中文 UTF-8 片段 898 个（见 4.3）。
- 注意：`Template\` 段中混有动作、UI、材质、地形名，**不能把 2,233/1,432 直接等同于「新增建筑数」**；它是「可识别名称对象段」的量级证据。精确建筑/物品清单需要解析 Template 资源的结构化字段或用 Mod 管理器导出。

### 4.3 中文文本（IdleYao.pkm，UTF-8 明文）

定向词命中（UTF-8 字节；GB18030/UTF-16LE 为 0）：建筑 38、资源 50、食物 37、贸易 39、仓库 30、采集 18、医院 18、学校 15、市场 15、裁缝 26、铁匠 12、地图 11、教堂 9、玉米 10、土豆 5、小麦 4 等。

连续中文片段（`part-c-chinese-samples-IdleYao.txt`，因序列化插字节多为短句/残段）：

> 教堂、药店、农舍、磨坊主、榨油坊、果酒厂、梯田、风车、酒厂、仓库、市场、医院、学校、铁匠、裁缝、水井、伐木、采集、建造需求、石材、原木、蓝图、铁矿、布料、皮革（文档另有）、幸福度、教育、学生、人口、燃料、蔬菜、水果、肉类、食材丰富、麦酒、消防队、公寓、移民点、村庄、城镇、墓碑、钢制、保暖外套、贸易所、货物、商品、囤积、拱门。

完整 898 段（含大量被打断的说明句）已落盘：`part-c-chinese-samples-IdleYao.txt`。

### 4.4 文档自述的 Mod 内容（来自中文 txt/doc，非二进制提取）

`更新说明.txt`（根目录，359 个非空行、约 134 个编号条目；日期 2017-10-10/12，V5.5 段编号到 96）与 `使用说明.doc`（OLE，已提取）自述：

- **版本脉络**：文档出现 V3、V4、V4.5、V5、V5.5 字样；V5.5「加入原版专用工具栏，这里面的建筑全是原版建筑，方便新手」。
- **产物分类**：新增 10 个分类——成品、蓝图、原料、矿石、鲜花、建材、杂物、污拉、银拉、米拉；其中污拉/银拉/米拉为全通货，价值 10/100/10000。
- **建筑造价**：102 行明确写有「建造需求」的建筑条目（`「代号」名称 建造需求：…`），含住宅系列（MF/RK/DSSV/CH/rh 等）、蓄水池、饮品厂、中式餐馆、大仓库、香水作坊、大教堂、医院升级等；例如「原版仓库扩容 6000→10000（成本+25%）」「新增大仓库 15 万存储」「城堡国库容量 3,999,999」。
- **作物/食材**：编号枚举至少到 62（如黄豆、紫甘蓝、龙须根、丛菇、猴头菇、香樟、芦笋等）；V5.5 新增青稞、红薯、大蒜、水萝卜、丝瓜、油白菜、茶树、桂花、香葱、青椒、七星椒、芋头、花生等。
- **产业链/工具**：新增产业链；铜/银/金/金刚石/铂金/被诅咒/被祝福工具；蒸馏、香水、炼金、医药、纺织（羊驼毛、藤蔓）等。
- **地图与难度**：提到「蜀南竹海」「伊甸园」「圣火山-阿斯特药」等自定义地图/难度，以及「从贴吧大佬处获得 72 张载入图」；当前 `save\` 为空，这些存档不在安装目录。
- **Mod 关系与安装方式**：使用说明明确「药药包是独立的**全覆盖式 mod**」「加任何 mod 都不通用、会冲突」「V3 以后不能玩教程、必崩」；Steam 正版流程为「关闭所有 mod → 创意工坊订阅 `IdleYao` → 安装包内除 `IdleYao.pkm` 外的文件复制到正版 `Windata` 覆盖」。这说明 `IdleYao.pkm` 对应创意工坊 Mod，而 data0/data1/patch/MegaMod/Deco 是整合包覆盖文件。
- **兼容性风险（文档自述）**：V5.5 高/低配版不互通、不能读旧版本存档；游戏过程最小化易崩；移山填海可能坏档。

> 文档中的数字是**作者平衡调整记录与造价表**，本报告未在二进制中逐项复核；可机读的编译态平衡数值结论见第七节。

---

## 五、原版 vs 整合 Mod 的归属判断（证据分级）

| 结论 | 证据 | 置信度 |
|---|---|---|
| `data0.pkg`/`data1.pkg` 是 Banished 原版资源的主体（英文条目、官方构建路径、2017-06 时间戳） | `C:\Projects\Buildy\bin\WinData\` 明文；TownHall/Market/ForesterLodge 等原版命名；data1 含 `Dialog\StringTable`、`InternalStringTable`、`Dialog\Debug` | 高（但无法排除整合包在其中混入覆盖文件） |
| `patch0/patch1` 是后续补丁（字体、调试/共享 UI） | 时间戳 2017-09；patch0 为 `uiFont*Image.png`，patch1 为 `Debug.rsc`/`ShareElements.rsc`/`SpriteSheet.rsc` | 中高 |
| `IdleYao.pkm` 是中文汉化 + 药药 Mod（创意工坊 `IdleYao`） | 文档 Steam 安装步骤点名；UTF-8 中文 898 段；`productionyao`、`storagefm`、`citizenhuoshan` 等专属命名；时间戳与根更新说明同为 2017-10-12 | 高 |
| `MegaMod.pkm` 是第三方 MegaMod 大型内容包 | 文件名；2.04 GB；2,233 个 Template 名称段与大量动物/建筑/地形；`MegaMod` 关键词在包内出现；文档称「全覆盖式整合」 | 中（具体版本/作者未在离线材料中确认） |
| `MegaModDecoPack.pkm` 是装饰/植被扩展 | 名称与内容一致（bench/bush/canal/树/地形），782 MB、8,888 个 fbx 标记 | 中高 |
| 根目录 `Game-64.exe`/`Runtime`/`VideoDX*` 为游戏引擎与渲染/音频运行层 | PDB 路径、DX9/DX11 双渲染 DLL、XAudio2 运行库；无版本资源 | 高（具体引擎名称/原版版本号离线不可得） |

需要强调：整合包采用**全覆盖/替换式**打包，data0/data1 与各 pkm 之间存在同名资源覆盖（如 `ForesterLodge`、`Market`、`Well`、`SchoolHouse` 在多个包中重复出现），因此**不能把各包条目数直接相加当作游戏总对象数**；去重合并需要解析归档索引或用游戏 Mod 管理器。

---

## 六、程序与运行环境取证

- **PE 版本资源为空**：`Game-64.exe`、`Runtime-x64.dll`、`VideoDX11-x64.dll` 等 `VersionInfo` 全部字段为空（定制打包/加壳或未链接版本资源）。二进制可提取的身份信息：
  - PDB：`C:\Projects\Buildy\bin\x64.Release\Application-x64.pdb`（32 位对应 `x86`/`WinData` 路径）。
  - 引擎/UI 字符串：`textVersion`、`textModVersion`、`modsVersion`、`Dialog\ShiningRock.rsc`、`Dialog\SaveLoad.rsc`、`BuildUI`、`BuildRequirementUI`。
  - 导入/技术线索：Direct3D 9/11 双后端（`VideoDX9-x64.dll`/`VideoDX11-x64.dll`）、XAudio2/X3DAudio/XACT（随 `运行库\Data\A|B` 分发）、VC++ 2005–2015 运行时（`msvcr100/110/120/140`、`mfc100/110/120/140`，含多语言资源 DLL）。
- **`运行库\` 不是 Banished 引擎文档**：其中 `更新日志.txt`、`技术文档.txt`、`使用说明.txt`、`常见问题解答.txt` 全部属于第三方 **DirectX Repair V3.5**（VB.NET / .NET 2.0，更新日志覆盖 V1.2→V3.5 共 8 个版本节点）。`技术文档.txt` 讲的是该修复工具的 32/64 位检测、DX 诊断、MD5 自校验等，**不含 Banished 引擎、序列化格式或数据结构说明**。
- `运行库\Settings.ini` 仅为 `[DirectX Repair] Language=Chinese FormStyle=Normal`；`log.dat` 是 DirectX Repair 的系统检测日志（记录 2017-02 至 2024-10 的 Windows 7/10/11 运行记录），不是游戏日志。
- 根目录 `更新说明.txt` 为药药整合版更新记录（GB18030）；`使用说明.doc` 为 OLE 复合文档，解码后可见配置要求（高配 64 位/6 GB 内存/约 5 GB 磁盘，低配 32 位/2 GB）、黑屏载入 15 秒–10 分钟、勿最小化、存档版本不通用、Mod 冲突提示等。
- `save\` 为空；根目录另有 2024-10-10 的 `crash.dmp`（0.59 MB）与 `unins000.*` 卸载器。

---

## 七、局限与未决项

1. **精确归档条目数未取得**：`.pkg/.pkm` 是带每包魔数、长度/标志字节与可能的尾部索引的自定义容器，本次只做明文模式扫描，未解析文件表/索引。`unique_paths` 是下界（名称被插字节打断、无扩展名片段被过滤），`ext_token_count`/`path_occurrences` 是含重复引用的上界附近指标；真实文件数、压缩方式、索引位置需逆向格式（建议用已知 Banished pkg 解析器或对比 `data0` 头尾结构）。
2. **平衡数值不可机读**：`.rsc` 为编译序列化资源，数值字段是原始二进制（浮点/整数与字符串交错），没有 schema 无法定位「木材产出、人口容量、价格、寿命、天气参数」等。文档中的造价、容量、倍率是**作者自述**，且 V5.5 之后仍有调整，不能替代从资源反编译的结果。本报告未运行游戏、未读存档，也未联网核对原版数值。
3. **名称统计的截断/重复问题**：`Template\` 名称段会因序列化字节中断产生前缀碎片（如 `foresterlod` 与 `foresterlodge` 并存），跨包同名覆盖导致不能简单求和；MegaMod/Deco 的 2,233/1,432 是「可识别名称段」而非严格建筑数。
4. **中文文本覆盖不完整**：仅 `IdleYao.pkm` 确认有 UTF-8 中文；中文句子被序列化拆成残段，且 `Text\` 前缀在扫描中为 0（路径分隔符/编码方式不同），未还原完整本地化表。`data0/data1` 与 MegaMod 的少量 GBK/UTF-16 命中经上下文核对多为二进制随机字节，不能当作中文文本。
5. **原版版本号与引擎名称**：PE 无版本资源，离线只能确认内部工程名 `Buildy`、x64 Release、D3D9/11 与 XAudio2；Banished 原版官方版本（如 1.0.x）、Shining Rock 引擎细节需联网调研或进一步反汇编，本次按约束未做。
6. **地图/存档**：安装目录无随包地图与 `save\` 存档；「72 张载入图」和自定义地图属于用户数据/文档说法，当前无法核验。
7. **Mod 归属为推断**：MegaMod/Deco/IdleYao 与「药药 V5.5」的具体作者、版本对应关系主要依据文件名、文档与时间戳，未做哈希/签名/创意工坊元数据核验（未联网）。
8. **未做的事**：未提取任何贴图/音频/模型实体（只统计名称与体积）、未分析 `crash.dmp`、未比对各包同名文件差异、未运行游戏做真机截图验证。

---

## 八、Frosthold 对照口径（待另一份报告填入）

> 按任务约定，本报告不读取、不分析 Frosthold 源码；以下仅给出建议的对照字段，数值由 Frosthold 侧报告填写。

| 对照维度 | Banished 本机静态取证结果（本报告） | Frosthold（待填） |
|---|---|---|
| 安装/产物总体积 | 3,692 MB；游戏包 3,271 MB（MegaMod 2,038 + Deco 746 + IdleYao 322 + 原版 164） | 待另一份报告填入 |
| 可识别资源条目量级 | 原版：去重路径 662+74、Template 段 141+32、`.rsc` 标记 4,159+807；整合 Mod：MegaMod 10,116 路径/2,233 名称段、Deco 4,310/1,432、IdleYao 1,626/31 | 待填（建议统一为「去重文件数 + 资源对象数」双口径） |
| 建筑/职业名称 | 原版英文词族 40+（TownHall/Market/Chapel/School/Doctor/Quarry/IronMine/Forester/Hunter/Fisherman…）；Mod 名称段数千；中文本地化片段 898 | 待填 |
| 资源/物品名称 | 原版：Wood/Firewood/Stone/Iron/Coal/Tools/Ale/Fish/Herbs/Wool/Leather/Coat/Bread/Meat…；Mod 文档另列 10 大产物分类与 62+ 作物/食材 | 待填 |
| 平衡数值可机读性 | 否（编译 `.rsc`，无 schema；仅有文档自述造价/容量/倍率） | 待填（Frosthold 为源码/数据配置，预期可直接读取，需注明是配置还是硬编码） |
| 文本本地化 | IdleYao.pkm UTF-8 中文 898 段；原版英文明文；无完整文本表导出 | 待填 |
| 地图/关卡 | 无随包存档/地图；程序化种子地图 + 教程场景资源；文档称 72 张用户载入图（不在目录） | 待填 |
| 工程/测试可复现性 | 只读扫描脚本 5 个 + JSON/文本产物；无自动化测试、未运行游戏 | 待填（建议填构建命令、测试数量、golden/截图校验方式） |
| 主要工程风险 | 自定义归档格式未完整解析；Mod 全覆盖导致同名覆盖；版本/存档不兼容；PE 无版本资源 | 待填 |

---

## 九、复现产物清单

| 文件 | 内容 |
|---|---|
| `scan-c-inspect.py` | 单文件头部 hex+ASCII 转储 |
| `scan-c-packages.py` | 分块流式条目/扩展名/前缀/关键词/CJK 扫描，输出 JSON |
| `scan-c-pkg-small.json` | data0/data1/patch0/patch1 完整结果 |
| `scan-c-pkm-large.json` | IdleYao/MegaMod/DecoPack 完整结果 |
| `scan-c-decode-docs.py` | GB18030/UTF-8/UTF-16 文档解码 + .doc 字符串提取 |
| `part-c-docs-decoded.txt` | 根目录与运行库全部文档解码文本（126 KB） |
| `scan-c-textprobe.py` | 中文词三编码定向探测、地图/存档片段提取 |
| `scan-c-textprobe-large.txt` | 三个 pkm 的定向探测输出 |
| `scan-c-chinese.py` | UTF-8 连续中文片段去重提取 |
| `part-c-chinese-samples-IdleYao.txt` | IdleYao 898 个中文片段（含次数） |

> 所有命令均为只读；如需把 `.rsc` 数值字段真正解析出来，下一步应先逆向包索引与序列化 schema（或借助成熟的 Banished 资源解析工具），并以「字段名→偏移/类型」的方式做独立实验验证，再决定是否纳入 Frosthold 对照。
