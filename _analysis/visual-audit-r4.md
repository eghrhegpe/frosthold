# Frosthold R4 真实浏览器视觉审查

- 分支：`exp/r4-visual-audit`
- 基线：`origin/main` 的 `c6fd003`（Round 2/3 整合后）
- 审查时间：2026-12-29
- 审查方式：Playwright 真实 Chromium 截图；所有 PNG 均已逐张打开查看，并用 `audit-metrics.json` 记录滚动尺寸、粒子存活数、车轮旋转值、按钮位置等运行时数据。
- 结论：**未发现 P0/P1 级遮挡、横向溢出、模态阻断或核心交互失效。** 有 1 个视觉反馈偏弱问题、4 个低优先级可达性/辨识度问题和 1 个控制台 404 噪声。未修改 `src/`、`tests/golden.json`、`REPORT.md` 或构建产物。

## 1. 环境与复现

```bash
cd /home/user/frosthold/_worktrees/r4-visual-audit
node build.mjs
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/visual_audit_r4.py
```

- Chromium：`/opt/vm/preinstall/ms-playwright/chromium-1169/chrome-linux/chrome`
- 版本：Chromium `136.0.7103.25`
- 桌面视口：`1280×800`，截图实际尺寸一致。
- 移动视口：`390×844`，截图实际尺寸一致。
- 浏览器会话：单次启动，桌面/移动两个 context；脚本复用 `tests/harness.py` 的 `launch()`、`serve()` 与全机浏览器锁。最终运行约 144 秒（含启动、等待和截图）。
- 产物：`_analysis/visual-r4/` 下 29 张 PNG 与 `audit-metrics.json`。

脚本只通过 `window.__frost` 读取/设置测试状态、调用既有放置与步进接口，并用临时 inline style 展开长面板用于完整截图；没有为截图修改生产源码。展开样式仅作用于当前页面，截图结束后不写回源码。

## 2. 截图逐项检查

> `*-full.png` 是临时解除面板高度/滚动限制后的完整内容截图，用于检查长文本；真实首屏布局以 `*-top.png`、`*-01-overview-top.png` 等自然视口截图为准。

### 桌面 1280×800

| 截图 | 检查结果 |
|---|---|
| `desktop-01-overview-top.png` | 总览自然首屏：两条红色警告、当前目标、柴火/原粮快捷行、资源卡、底部建造条均在。面板内部滚动，首屏下方诊断行需下滑，属于既有滚动容器行为。 |
| `desktop-03-overview-full.png` | 展开完整总览：口粮诊断、食物构成、衣物/裁缝、工具/皮革台账、福祉原因分解、生产与建设列表均完整；中文长句正常换行，无横向溢出或文字裁切。 |
| `desktop-04-world-working.png` | 工作中全景：议事厅、铁匠铺、水磨、居民、木石堆场和水面同屏；顶部有工作状态提示。远景下烟囱烟非常弱，见问题 V1。 |
| `desktop-04b-smoke-close.png` | 铁匠铺/议事厅烟囱近景：烟囱口位置与建筑体块对齐；截图中烟粒仍不醒目，运行时粒子池有存活粒子（见度量）。 |
| `desktop-04c-wheel-close-a.png` | 水磨近景 A：水车轮位于临水侧，轮轴沿建筑侧向伸出，轮辐几何方向正确。 |
| `desktop-04d-wheel-close-b.png` | 水磨近景 B：与 A 间隔约 0.65 秒；结合运行时 `rotation.x` 增加，确认工作状态下轮盘在转。静态截图只能证明姿态/几何，不单独证明水流方向。 |
| `desktop-05-world-stopped.png` | 停工对比：`active=false`、工人状态为 `idle`，停止后粒子存活数为 0；没有新增烟雾，旧粒子按生命周期消失。 |
| `desktop-06-tailor-world.png` | 裁缝铺建成后的世界：可见木台、屋面、挂架和居民；但成衣挂架在远景中偏暗，容易被看成黑板/货箱，见 V3。 |
| `desktop-06b-buildbar-tailor.png` | 横向建造条滚动到末尾：`🧥 裁缝铺 · 25木` 按钮存在、未禁用，旁边还有旋转/速度/重置；初始位置在 1280 视口外，需横向滚动，见 V4。 |
| `desktop-07-tailor-overview.png` | 裁缝铺建成后的总览：成衣覆盖、皮革消耗、工具/皮革台账、生产列表中的“裁缝铺”说明完整。 |
| `desktop-08-yearbook.png` | 真实冬末跨年触发的“第 1 年回顾”模态：人口/口粮/木柴/完工数、本年大事、下一年目标和“继续经营”按钮完整；关闭按钮和主按钮可点，未挡住关键操作。 |
| `desktop-09-almanac.png` | 旅商公告自然视口：商队文案、两个换货按钮和婉拒按钮位于面板滚动区；首屏只能看到部分操作，需下滑，见 V5。 |
| `desktop-10-almanac-full.png` | 旅商公告完整展开：换货选项、婉拒、事件年鉴最近事件、口粮/福祉/衣物/台账和生产管理均无横向溢出。 |

### 移动 390×844

| 截图 | 检查结果 |
|---|---|
| `mobile-01-overview-top.png` | 移动总览首屏：资源条、季节、警告卡、目标行、柴火/原粮快捷操作和底部五键导航可见；警告长句换行正常。 |
| `mobile-02-overview-bottom.png` | 滚动到底部：实际交付累计、议事厅/耕地/伐木场查看入口、建筑管理/整理土地按钮可达；没有被底部导航永久遮挡。 |
| `mobile-03-overview-full.png` | 完整长总览：口粮诊断、营养构成、衣物与裁缝、工具/皮革台账、福祉分解等全部可读；度量 `overflow=0`，无横向滚动或截断。 |
| `mobile-04-world-working.png` | 移动工作全景：顶部状态提示、建筑与底部导航同屏；未出现面板遮挡世界的问题。 |
| `mobile-04b-smoke-close.png` | 移动铁匠铺近景：烟囱和工人可见；烟粒弱的问题与桌面一致。 |
| `mobile-04c-wheel-close-a.png` | 移动水磨近景 A：水车轮贴近水面，侧向轮轴和轮辐清楚。 |
| `mobile-04d-wheel-close-b.png` | 移动水磨近景 B：轮盘姿态变化，运行时旋转值增加。 |
| `mobile-05-world-stopped.png` | 停工后无新烟；底部导航仍可操作。 |
| `mobile-06-tailor-world.png` | 裁缝铺近景：挂架、台面和居民可见；成衣辨识度问题同 V3。 |
| `mobile-07-tailor-overview.png` | 移动裁缝总览：长文本、按钮和生产列表正常；底部“建筑管理/整理土地”在滚动内容末尾。 |
| `mobile-08-yearbook.png` | 移动年度回顾：模态宽度适配 390px，统计卡、事件列表、目标 chips 和主按钮均在面板内；无横向溢出。 |
| `mobile-09-almanac-top.png` | 移动旅商首屏：公告和换货按钮开始出现，第三个“婉拒”按钮位于滚动下方，见 V5。 |
| `mobile-10-almanac-full.png` | 旅商完整内容：按钮纵向堆叠、文字不溢出，事件年鉴和后续诊断完整。 |
| `mobile-11-tailor-world-nav.png` | 关闭总览后回到世界：底部是移动端主导航而非桌面横向建造条；这是现有响应式设计，不是按钮丢失。 |
| `mobile-12-build-catalog.png` | 移动“建造”图标目录：12 个图标可点，但图标本身无文字标签；点选后进入详情，见 V6。 |
| `mobile-13-tailor-detail.png` | 裁缝铺详情页：名称、`25 木材`、皮革/成衣机制说明和“选址”按钮完整，移动入口可达。 |

## 3. 运行时度量摘要

来自 `audit-metrics.json`：

- 桌面/移动总览的横向溢出元素数均为 `0`。
- 口粮诊断、福祉分解、工具/皮革台账等元素的 `scrollWidth === clientWidth`，文本高度由内容自然撑开；没有发现 `ellipsis` 截断。
- 工作状态：
  - 桌面：`hall/blacksmith/mill` 均为 `active=true`、工人 `working`；粒子池 64 个槽位中当时有 2 个存活。
  - 移动：同样状态下有 10 个存活粒子。
- 停工状态：
  - 两个视口均为 `active=false`、工人 `idle`，存活粒子数为 `0`。
- 水磨：
  - 工作时轮盘 `rotation.x` 持续增加；停工等待后的数值包含补拍近景期间的累计旋转，代码路径为 `livingFxIsWorking()` 为假时不执行轮盘更新。
- 年度回顾：
  - 真实把 `seasonIndex` 设为冬末并调用 `F.fast(2, .05)` 后，`year` 从 1 进入 2，模态显示，标题为“第 1 年回顾”。
- 旅商：
  - 真实推进到第 2 年秋季并执行 `F.step(.05)` 后，`resources.almanac.offer` 出现两个换货选项，按钮未禁用。
- 桌面裁缝入口：
  - 初始按钮矩形约为 `x=1773, y=731, w=117, h=43`，在 1280 视口外；横向滚动后截图可见。
- 移动裁缝详情：
  - `[data-mobile-tool="tailor"]` 可点击，详情页有“选址”按钮。

## 4. 发现的问题

### V1（P2，视觉反馈偏弱）：工作烟雾在默认镜头下几乎不可见

- 现象：`desktop-04-world-working.png`、`mobile-04-world-working.png` 及近景 `04b` 中，烟囱位置正确，但烟粒对比很低，肉眼难以确认“正在冒烟”。
- 运行时不是完全没有发射：粒子池存在存活粒子；桌面采样为 2、移动采样为 10。
- 复现：运行脚本后查看 `*-04-world-working.png` / `*-04b-smoke-close.png`；或在游戏中让铁匠铺/议事厅有 `working` 居民并保持默认镜头。
- 建议（未在本分支修改）：可评估提高烟粒基础透明度/尺寸、延长寿命或增加一层更柔和的烟团；本次只做审查，不改 `src/18-living-fx.js`，避免与其他子代理冲突。
- 备注：烟囱锚点坐标与 `10-defs-buildings.js`、`12-p2-tools.js` 的烟囱体块一致；当前没有证据表明锚点明显偏移。

### V2（P3，可读性）：移动端旅商主要操作在首屏折叠线以下

- 现象：`mobile-09-almanac-top.png` 中两个换货按钮只露出一部分，“婉拒”需要继续下滑；`desktop-09-almanac.png` 也处于面板滚动区底部。
- 影响：不是遮挡或不可点，面板滚动正常；但新用户可能没意识到还有第三个操作。
- 建议：可让商队卡的操作区在移动端使用 sticky 底部操作条，或在首屏露出“下滑查看全部选项”的弱提示。

### V3（P3，辨识度）：裁缝铺成衣挂架在远景中偏暗

- 现象：`desktop-06-tailor-world.png`、`mobile-06-tailor-world.png` 中裁缝铺的挂架/成衣是深灰小块，和旁边木料、黑石或黑板状构件区分度不足。
- 已验证：近景和详情页能说明这是裁缝铺；`mobile-13-tailor-detail.png` 也有明确文字与成本。
- 建议：后续可给成衣增加浅色/暖色布料材质、挂衣轮廓或轻微摆动；不阻塞本轮验收。

### V4（P3，可发现性）：桌面建造条横向溢出，裁缝入口初始不可见

- 现象：`desktop-01-overview-top.png` / `desktop-04-world-working.png` 底部建造条只显示到“采石”等前 10 余项；裁缝按钮位于 `x≈1773`，需横向滚动。
- 已验证：滚动后 `desktop-06b-buildbar-tailor.png` 中裁缝按钮和“旋转/速度/重置”均正常，按钮未禁用。
- 建议：可给横向滚动条加边缘渐隐/滚动提示，或把高频生产建筑排序提前；当前浏览器隐藏了原生滚动条，用户只能通过拖动/滚轮发现更多项。

### V5（P3，移动端信息架构）：移动建造图标页首屏没有文字标签

- 现象：`mobile-12-build-catalog.png` 只有图标，裁缝铺需点选后在 `mobile-13-tailor-detail.png` 才看到名称、成本和机制。
- 影响：点按目标明确，且详情页完整；但纯图标目录对新用户的学习成本略高。
- 建议：可在图标下增加极小标签，或长按/选中后保持名称常驻。

### V6（P4，控制台噪声）：每次加载有一个资源 404

- 现象：桌面和移动均有一条 `Failed to load resource: 404 (File not found)`；没有 `pageerror`，游戏模块、Three.js 和截图流程均正常。
- 模板没有显式 `favicon` 声明，推测为浏览器默认请求 `/favicon.ico`，但本次 response 监听未拿到具体 URL，未把推测写成已证实结论。
- 建议：后续可补一个内联 SVG favicon，或在静态服务器日志中确认具体资源。

## 5. 明确不是缺陷的项

- 桌面总览首屏只显示部分诊断行：面板本身是固定高度滚动容器，完整展开截图和运行时 `scrollHeight/clientHeight` 证明内容没有被裁切。
- 移动底部“建造条”不显示：`src/ui/mobile.css` 在窄屏下隐藏 `#bottom > .panel`，改用底部五键导航；建造入口在“建造”页内。
- 裁缝铺附近的红色通用小屋体块：初始存档本身有 `lumber` 伐木场（`(3,-2)`），不是裁缝铺误渲染。裁缝铺自定义木台/挂架在 `mobile-06`、`mobile-13` 中可辨认。
- 年度回顾早期合成事件曾出现 `NaN`：那是第一版脚本手工构造的 `villager_grew` 事件缺少 `pop/food` 字段；修正脚本使用真实账本字段后，`desktop-08`、`mobile-08` 均正常。生产代码的 `p2LedgerPush()` 会写入这些字段。
- 强制瞬间完工时仍出现“施工场地已划定”状态条：这是脚本直接设置 `progress=1` 但没有走完整施工消息流程导致的测试造数现象，不是真实建造流程缺陷。

## 6. 未覆盖与局限

- 没有做真实触摸拖拽、双指缩放和物理键盘操作；只验证了 390px CSS 媒体查询、按钮布局和 Playwright 点击。
- 没有触发完整的早霜作物灾害横幅；本次通过真实旅商公告、事件年鉴最近事件和年度回顾覆盖事件系统。早霜活跃横幅的触发依赖成熟作物/季节时间，留待专项场景。
- 没有发现独立“市集/贸易建筑”或市集总览行；当前交易形态是季度旅商公告。
- 未做长时间帧率/内存测试；本次目标是视觉审查，单次浏览器会话约 144 秒。
- 其他并行 r4 子代理曾占用全机浏览器锁，期间一次页面加载超时；等待锁释放后最终运行退出码为 0，未改动测试之外的文件。

## 7. 验证命令结果

```text
node build.mjs
built frosthold-threejs.html: 32 modules

node tests/core.mjs
CORE SUMMARY: 132/132 passed; booted 53 fresh sims; 34099 ms total
```

Git 状态仅包含：

- `tests/visual_audit_r4.py`
- `_analysis/visual-audit-r4.md`
- `_analysis/visual-r4/`（29 张 PNG + `audit-metrics.json`）

未修改 `src/`、`tests/golden.json`、`REPORT.md`；`frosthold-threejs.html` 为构建忽略产物，未纳入提交。
