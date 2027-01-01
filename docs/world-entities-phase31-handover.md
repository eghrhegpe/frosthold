# Phase 3.1 交接文档 — 多物种生态底座的边界加固与玩家入口

> 对应分支：`exp/world-phase31`（基线 `main/e1f199d`，Phase 3 首版；合并时同步了当时最新 `origin/main` 的 Phase 6 / T3 / 三层谷物经济改动）
> 状态：P0/P1/P2 全部落地；默认场景仍 `wildlife:false`，不改变既有经济、golden 与策略曲线。

## 1. 这次解决了什么

Phase 3 首版证明了“树木稳定身份 + 松树复用林业链 + 鹿群区域种群”的架构可行，但留下四个明确缺口：

1. 树木身份与数组下标仍耦合，缺边界测试与契约文字。
2. 鹿群账本没有守恒门禁，成年/幼年拆分可能损坏；旧空存档开启 wildlife 不会初始化。
3. 松树只有数值差异，没有可辨认的视觉差异；护林小屋没有树种选择入口。
4. 鹿群只有底层模拟，没有场景查询入口和 3D 表现。

Phase 3.1 不增加第四种自然对象，不引入 ECS / WorldEntity 基类 / 动物个体 AI，只加固边界并补玩家入口。

## 2. 改动清单

### P0 树木 ID 与数组下标边界
- `src/00-scene.js`：保持 `treePositions` 追加式连续数组与 `treeRecord(id)/record.id` 权威读取；`repackTreeRenderSlots(order)` 只重排渲染槽位与 `treeById` 派生索引，不改变 `TreeRecord.id`。
- `tests/core.mjs`：新增 `TREE3.1` 测试——放置房屋清障一棵树 → 倒序重排渲染槽位 → 林职预留仍指向同一 `treeId` → 存读后建筑障碍格与树记录位置一致。
- `docs/world-entities-phase-design.md`：把当前边界写入身份契约：数组下标仍等于 ID，删除只改 `state` 不压缩；暂不支持稀疏 ID 与实体销毁重排，未来必须移除所有 `treePositions[index]` 假设。

### P1 鹿群账本与存档完整性
- `src/14b-wildlife.js`：
  - `wildlifeLedger` 增加 `initialPopulation` 基准；`createHerd` 累加基准。
  - `restoreHerds` 兼容旧档：旧账本缺基准时按 `sum - births + deaths + harvests` 反推。
  - 新增 `wildlifeBalanced()`：检查“基准 + 出生 - 死亡 - 捕猎 = 当前总人口”，并逐群检查 `adults + juveniles === population`。
  - `foodReserve` 注释与文档明确为首版“繁殖储备”，不是生态食物库存；避免未来出现两套动物食物账本。
- `src/60-persistence-loop.js`：
  - 读档预验证强制 `adults + juveniles === population`；显式账本基准与守恒结果不一致时抛 `鹿群账本不平` 拒绝加载。
  - 成年/幼年拆分损坏时恢复阶段归一化，仍保证账本平衡。
  - 启用 wildlife 的存档若 `herds` 为空，恢复后调用 `ensureWildlife()` 初始化一个鹿群；已有鹿群不重复生成；空 `herds` 的 `?wildlife=1` 页面也走此路径。
- `tests/core.mjs`：新增 `HERD3.1` 三项测试——账本守恒、成年/幼年损坏拆分归一化、旧空存档开启 wildlife 后自动初始化且再次 ensure 不重复。

### P1 松树视觉表现（不改模拟规则）
- `src/00-scene.js`：`syncCountryside` 新增四季 `pineLeaves` 针叶配色；松树使用独立深色针叶色，保留 `treeSpecies.pine` 的 `saplingSeasons:4 / lumberYield:5 / scale:1.12` 与现有林业算法不变。
- 当前松树仍是同一套几何 + 尺寸倍率 + 独立针叶配色；独立松树几何模型不在本次范围。

### P2 护林小屋树种 UI
- `src/template.html`：`#forestControls` 增加 `#forestOak/#forestPine`；`#siteInfo` 弹层增加 `#sitePlant`（`#sitePlantOak/#sitePlantPine`）。
- `src/30-bootstrap-input.js`：`forestSpeciesControls`、`refreshForestInspect` 激活态与提示、`setForestPlantSpecies`。
- `src/31-site-inspector.js`：`sitePlantControls`、`refreshSitePlant`，按建筑类型显示并处理点击。
- `src/ui/base.css`：复用作物品种按钮样式。
- `src/60-persistence-loop.js`：building 存档白名单加入 `plantSpecies`。
- 该入口只设置护林小屋的种植树种（默认橡树，可切松树），不改变已有树木、不引入混交林区域配置。

### P2 鹿群场景入口与 3D 代表性鹿
- `src/05-scenario.js`：`?wildlife=1` 查询入口（`WILDLIFE_QUERY`）将 `SCENARIO.features.wildlife` 置为 true；默认场景仍关闭。
- `src/60-persistence-loop.js`：存档写入 `features.wildlife`；以 wildlife 模式存档后，即使从默认地址重开也会恢复开关并按鹿群狩猎；旧档有非空 `herds` 但无 `features` 字段时推断启用；`?wildlife=1` 对空存档仍可原地开启。
- `src/14b-wildlife.js`：`herdVisualRoot` 命名为 `wildlife-herds`，每个鹿群最多渲染 6 只简单几何鹿，命名为 `deer-<herdId>-<idx>`；创建、恢复、换季与狩猎后重建；仅做表现，不改变 `HerdRecord`。兼容 Node stub 的 `.name` 赋值异常用 try/catch 包裹。

### 测试与文档
- `tests/core.mjs`：HOOK 增补鹿群、树木槽位与账本所需符号；新增 TREE3.1 / HERD3.1 测试；松树测试增加 `plantSpecies` 存读保持断言。
- `tests/inspect_browser.py`：新增点击 `#forestPine/#forestOak`、`#sitePlantPine/#sitePlantOak` 的浏览器断言；新增 `?wildlife=1` 页面断言 `wildlife-herds` 存在且有 6 只代表性鹿。
- `docs/world-entities-phase-design.md`：状态行、树木身份边界、鹿群 `foodReserve` 语义更新。


### 合并主线时修复的基线问题（三层谷物经济）
- `src/69-mobile-tools.js`：`ECON_QUICK_GROUPS` 库存资源组补上 `flour`。主线新增 `flowKeys.flour` 后面板循环找不到对应按钮，`setAttribute` 抛错导致移动端经济详情整块空白；补入口后经济详情恢复正常。
- `tests/inspect_browser.py`：存储详情夹具改用新单账本字段 `foodStock:11, flourStock:0`（旧 `foodStock:7 + rawGrain:4` 不再合并计入）；施工进度断言改用 `house`，避免谷仓详情优先显示库存。
- `tests/quick_panels.py`：粮食经济详情断言更新为主线新文案“口粮（含原粮/面包等即食）”。

## 3. 验证结果（2026-12-31）

在 `/home/user/frosthold/_worktrees/p1-port` 执行：

```bash
node build.mjs
node tests/core.mjs
node tests/budget.mjs
python3 tests/check_align.py frosthold-threejs.html
python3 tests/inspect_browser.py
python3 tests/quick_panels.py
```

结果：
- `node tests/core.mjs`：`CORE SUMMARY: 460/460 passed; booted 351 fresh sims; 176336 ms total`
- `node tests/budget.mjs`：`3/3 hard gates passed; 2 size warning(s)`（源码/构建 HTML 体积提示为既有 WARN，不阻断）
- `check_align.py`：`ALIGN SUMMARY: 31 ok, 0 bad, pageerrors: []`
- `inspect_browser.py`：通过；输出 `wildlife visual {'root': True, 'count': 6}`，1360/360/320 全部建筑检查通过
- `quick_panels.py`：`PASS mobile management`
- `node tests/ui-copy-contract.mjs`、`node tests/equivalence.mjs`：退出码 0（主线新增测试同步后通过）

临时视觉审查（未入库、非正式交付）：`?wildlife=1` 页面可见 6 只棕色低多边形鹿；护林小屋设 `plantSpecies='pine'` 快进 4 个 75s 后，冬季松树呈深绿偏青针叶色，与雪白落叶树明显区分；两次 pageerror 均为 `[]`。

## 4. 已知边界与未解决风险

1. **树木 ID 与数组下标仍相等**：当前仅支持“身份与渲染槽位分离”，不支持稀疏 ID、实体销毁后数组重排。已在设计文档身份契约中写明，未来做稀疏/销毁时必须先把所有 `treePositions[index]` 读取改为 `treeRecord(id)`。
2. **鹿群 `foodReserve` 是繁殖储备**：不模拟草料消耗、树苗啃食、冬季食物短缺或栖息地退化；不要把它当生态食物库存，也不要再并列建立第二套动物食物账本。
3. **wildlife 默认关闭，无正式 HUD/管理面板**：新档默认关闭；已有本局存档后开关随 `features.wildlife` 保存并在默认地址恢复。目前仍只有 `?wildlife=1` 作为新档开启入口与 3D 表现，没有鹿群管理、狩猎按钮或正式 HUD 入口；不应在正式经济平衡中默认打开。
4. **松树视觉仅针叶配色 + 尺寸倍率**：没有独立松树几何模型；后续加模型不得改林业算法。
5. **护林 UI 只设单建筑 Default 树种**：没有混交林/区域树种配置；`plantSpecies` 只存在 building 存档。
6. **既有基线噪声**：`budget` 体积 WARN、`tests/audit.py frosthold-threejs.html s33 s34` 的 `__frost-report` 404、`--first30 --all` 的 `dry+cold+lost` 断言为既有基线问题，非本轮新增。
7. **Node stub 兼容**：`src/14b-wildlife.js` 对 `visual.name` 赋值保留 try/catch，防止 Node 测试沙箱只读 `name` 抛错；浏览器路径正常设置名称。

## 5. 复现方式（给明天什么都不懂的自己）

环境：Linux 云主机或本地 Node 22 + Python 3（含 Playwright/Chromium）；仓库工作树 `/home/user/frosthold/_worktrees/p1-port`。

```bash
cd /home/user/frosthold/_worktrees/p1-port
git status --short
git log --oneline -3
node build.mjs                         # 生成不入库的 frosthold-threejs.html
node tests/core.mjs                    # 核心回归，约 180s，期望 460/460
node tests/budget.mjs                  # 3/3 hard gates
python3 tests/check_align.py frosthold-threejs.html
python3 tests/inspect_browser.py       # 浏览器 UI + ?wildlife=1 鹿群断言
python3 tests/quick_panels.py          # 面板冒烟
```

手动看效果：本地起静态服务器（或直接打开构建产物）访问 `frosthold-threejs.html`，默认场景不启用鹿群；加 `?wildlife=1` 开启场景入口并看到场景中 6 只代表性鹿。护林小屋检查面板与站点信息弹层有“橡树/松树”树种按钮，选择松树后存档并快进季节可见深色针叶松树。

## 后续纠正：独立鹿群实验契约（2027-01-01）

以上是历史交接记录。此后独立鹿群仍默认关闭；以下只影响新世界 `?wildlife=1` 或保存的已启用世界：

- 初次新建从实际未占用成熟林格的唯一格 ID 选半径 4.5 内最多 12 格（优先格数最多，平局取较小 seed 格 ID），首次种群至多 12 头且不超初始承载量。固定领地 ID 随档保存，旧档领地不重选。现时承载量 `floor(1.25 × 领地内有效成熟林格数)`；建筑/工地、道路/在建道路、水域和岩格不计。重复树木、重复格 ID 不扩大承载量。砍林立即缩小可猎范围，个体死亡仍只在换季处理；恢复树木不凭空补种群。
- 仍是一季最多生 1 头的离散模型，出生阈值从 6 头降至 2 头（仍检查繁殖储备和承载量），因此禁止猎捕至 4 头后可恢复，0/1 头不能无源繁殖。没有个体 AI、配偶性别、迁徙、真实年龄推进或真实生态标定；肉/皮革产物、工具倍率和禁猎线均未改。
- 选址、实际派工及猎捕共用距活领地格 6.5 的同一作用范围。拟建占地不作将来猎场；低于禁猎线的未灭绝群允许先建、恢复再开工，0 头或无活林格不准新建。村民仍通过现有路径去猎屋工作，不宣称已模拟到每只鹿的寻路。GameAPI 选址缓存追踪真实活格与种群存在性。
- 旧档保存的明确 `features.wildlife`（true/false）优先于地址栏；旧无开关但有非空 `herds` 推断开启。已保存的空群/灭绝或缺群记录不因重开生成新群；用户仍可在新世界入口启用。默认旧狩猎/林食账本及农业不变。
- `tests/wildlife-herd-contract.mjs` FC8–14 覆盖原生换季、砍林/成熟、真实 GameAPI 建造派工配送、缓存失效、显式关闭与灭绝存档。

## 新局正式统一入口（后续）

以上实验修复后，新开世界默认真实鹿群，不再有需要玩家手工传入的 wildlife 查询开关。旧世界不自动切换经济：明确 false 或无开关/无群的历史档继续森林林食狩猎，并在选址、猎屋检查、总览与 GameAPI 标出“历史世界”。旧已有猎屋、库存、账本与地形不迁移；要体验正式新规则可创建新世界。已启用世界的空群或灭绝仍保留，无补群。

`huntingStatus` 为统一可观测入口，真实群调用 `herdHuntStatus`；实际捕猎从同一活栖息地范围选群，保护线不可突破。选址允许在非灭绝群休养时提前施工，预测扣除拟建占地；派工、捕猎要求可猎数量>0。画面范围与API均为6.5格，检查面板、预览、API.explain/observe 使用同一群 ID、全群存量、全群承载量、共用可猎数（不是每屋专有额度）、保护线及停工原因。API全局 wildlife 投影是观察数据，不参与供给结算。历史兼容读取原有林食账本。已删除无调用的挑战专用 `lessonForage`。

这仍是单一固定领地鹿群模型：一季最多出生一头，一群长期可持续捕猎上限约四头/年（达到容量且生存等条件满足），不是完整生态或食物平衡承诺；短启动只证明初始可建、可产。未重录长跑 golden。
