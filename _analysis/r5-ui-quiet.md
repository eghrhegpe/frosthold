# R5 UI Quiet：总览信息降噪

日期：2026-12-29
分支：`exp/r5-ui-quiet`
基线：`origin/main` = `0f072f8`

## 1. 目标与结论

在不删除任何诊断文案、台账字段、告警或测试断言的前提下，降低总览页默认信息密度：

- 口粮诊断、福祉诊断改为原生 `<details>` 折叠区，默认收起；摘要保留关键状态，展开后仍是原正文。
- 衣物/工具皮革、仓储市集台账保留为单行信息，仅降低视觉权重并允许长词换行；没有把它们改成会改变 `textContent` 精确断言的折叠结构。
- 6 张 `.statCard`、当前目标 chips、低粮/低柴/健康告警均保留；统计卡前置，目标行紧随其后，卡点卡片移到目标行下方，避免默认首屏被目标卡点挤出。
- 折叠状态只存在于当前页面内存，不写入存档、`localStorage`、golden 或默认存档格式。
- 新增 `s30_ui_quiet.py`，覆盖桌面/移动首屏、真实点击展开收起、自动重渲染保持、告警可见、无横向溢出和无 `pageerror`。

## 2. 信息层级变化

### 改动前的默认顺序

1. 页面操作按钮。
2. 低粮 / 低柴 / 健康告警。
3. 当前目标 chips + 目标卡点 `.listCard`。
4. 6 张 `.statCard`。
5. 全村库存。
6. `overviewExtraHtml()` 注入的矿冶、食物构成、狩猎、口粮诊断、裁缝、工具皮革、福祉、仓储市集等长行。

在默认住房已满等卡点存在时，目标卡点会把 6 张统计卡推到桌面面板首屏之外；口粮/福祉正文也会直接占据大量纵向空间。

### 改动后的默认顺序

1. 页面操作按钮。
2. 低粮 / 低柴 / 健康告警（仍在最前，且增加稳定测试 class）。
3. 6 张 `.statCard`。
4. 当前目标 chips。
5. 当前目标卡点 `.listCard`（内容不删除，只移到目标 chips 后）。
6. 全村库存。
7. 矿冶、食物构成、狩猎等既有行。
8. 口粮诊断折叠区：
   - 摘要：`口粮诊断 · 覆盖率 75%`；断粮时为 `口粮诊断 · 已断粮`。
   - 展开正文：原 `head`、消耗速率、营养满足率、四项即时覆盖、最缺品类、原粮积压提示等。
9. 衣物裁缝、工具/皮革台账、仓储市集紧凑单行。
10. 福祉诊断折叠区：
    - 摘要：`福祉诊断 · 健康 85 / 幸福 85`。
    - 展开正文：原健康/幸福因子、后果、缺柴规则备注。
11. 当季、实际交付、生产建设、快捷操作等原有区块。

## 3. 改动文件

| 文件 | 改动 |
|---|---|
| `src/70-pages.js` | 新增 `overviewFoldState` 与 `overviewFoldHtml()`；监听 `toggle` 事件恢复内存展开态；三条告警增加 `overview-alert-food/firewood/health` class；拆分 `goalGuideHtml()` 与 `goalBlockersHtml()`，统计卡前置、目标卡点后置。 |
| `src/ui/base.css` | 增加 `.overview-fold`、摘要箭头/触控高度、展开正文换行与弱化样式；台账使用 `.overview-ledger`；`.pageSection` 增加 `overflow-wrap:anywhere`。 |
| `src/18-food-diagnostic.js` | 原完整诊断字符串作为折叠正文；摘要使用营养覆盖率，断粮时显示已断粮。 |
| `src/18-wellbeing-diagnostic.js` | 原福祉原因分解 HTML 作为折叠正文；摘要显示当前健康/幸福值。 |
| `src/18-tailor.js` | 两行台账文本外包 `.overview-ledger`，文本与数值不变。 |
| `src/21-storage-market.js` | 仓储市集行外包 `.overview-ledger`，文本与数值不变。 |
| `tests/scenarios/s30_ui_quiet.py` | 新增 S30 桌面/移动 UI 降噪场景。 |

未修改 `tests/scenarios/s23_wellbeing.py`、`s24_first_year.py`、`s25_almanac.py`、`s26_yearbook_feedback.py`、`s27_food_chain_diag.py`、`s28_tailor.py`、`s29_market.py`。这些测试读取的是折叠区 `textContent`，收起状态下原文仍在 DOM；S28/S29 的精确单行断言也因未改变文本节点而保持兼容。

## 4. 验证度量

### 4.1 构建与 core

命令：

```bash
node build.mjs
node tests/core.mjs
```

结果：

```text
built frosthold-threejs.html: 35 modules (...), 366585 bytes
CORE SUMMARY: 132/132 passed; booted 53 fresh sims; 34306 ms total
```

### 4.2 S30 新增场景

命令：

```bash
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s30
```

结果：`SUMMARY: 21/21 passed; 0 failed`。

桌面 `1280×800` 初始度量：

- `#pagePanel`：`x=10, y=124, width=340, height=558`，`scrollHeight=1445`、`clientHeight=556`、`scrollTop=0`。
- `#pageContent`：`width=310`，`scrollWidth=clientWidth=310`。
- 6 张 `.statCard` 均在面板可视区域内。
- 当前目标行：`y=529, bottom=584`，在面板 `bottom=682` 内。
- 口粮摘要：`口粮诊断 · 覆盖率 75%`；福祉摘要：`福祉诊断 · 健康 85 / 幸福 85`。
- 两个 details 初始均为 `open=false`，正文不可见；但 `textContent` 仍包含 `平滑营养满足率`、`即时覆盖`、`福祉原因分解`、`增长门槛`。
- 真实点击口粮摘要后 `open=true`、正文可见；等待 1.25 秒跨越 1Hz 自动 `renderPage()` 后仍保持展开。再次点击可收起。福祉展开/收起同样通过。
- 低粮、低柴、健康三种告警分别强制触发，均无需展开折叠区即可见，且位于面板可视区域。
- 折叠/展开/切告警过程无 `pageerror`。
- 执行 `F.save()` 后检查存档原文，不含 `overviewFold` 或 `data-fold`。

移动 `390×844` 初始度量：

- `#pagePanel`：`x=8, y=258.734, width=374, height=523.266`。
- `#pageContent`：`width=372, height=476`，`scrollWidth=clientWidth=372`，`scrollHeight=1374`。
- 6 张 `.statCard` 均在面板可视区域内。
- 当前目标行：`y=618.734, bottom=658.734`，在面板底部 `782` 内。
- 折叠头、展开正文、告警均无面板内横向溢出；`documentElement.scrollWidth=390`。
- 移动真实点击展开、自动重渲染保持、收起、三类告警可见、无 `pageerror` 均通过。

### 4.3 S23–S29 回归

命令：

```bash
FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/audit.py frosthold-threejs.html s23 s24 s25 s26 s27 s28 s29
```

全量汇总：

```text
SUMMARY: 55/56 passed; 1 failed (78.2s)
```

分项通过数：

| 场景 | 结果 |
|---|---:|
| S23 wellbeing | 5/5 |
| S24 first year | 8/8 |
| S25 almanac | 10/10 |
| S26 yearbook feedback | 8/8 |
| S27 food chain diag | 6/6 |
| S28 tailor | 7/8（`S28.5b` 失败） |
| S29 market | 11/11 |

单独重跑 S28 仍为 `SUMMARY: 7/8 passed; 1 failed`，失败项稳定为：

```text
FAIL S28.5b legacy save missing clothes/leatherUsed/deliveries.clothes backfills 0
  {'clothes': 7, 'leatherUsed': 12, 'delClothes': 3}
```

该失败不来自本次折叠改造：

- 本次没有修改裁缝模拟、存档字段、`60-persistence-loop.js` 或 S28 断言。
- 失败发生在“删除 `localStorage` 中旧字段并关闭 page2、再用空白 editor 写入 legacy JSON”的隔离流程。
- `60-persistence-loop.js` 存在每 5 秒 `setInterval(save, 5000)`，并在 `visibilitychange` 隐藏时保存；关页/编辑器切换的自动保存时序可能把删除前的内存值重新写回。
- 由于任务授权中 S28 仅允许在折叠导致选择器/可见性变化时做最小适配，而本次没有任何折叠选择器变化，因此未顺手修改该持久化时序测试或存档逻辑。建议后续单独用“关页前禁用 `save`/`resettingSave`，或把 legacy seed 放到独立 context”的方式修测试竞态。

## 5. 遗留视觉与整合风险

1. **目标卡点顺序变化**：目标 chips 现在位于统计卡之后、卡点列表之前。卡点仍可点击且不删除，但屏幕阅读器/视觉顺序从“目标+卡点+统计”变为“统计+目标+卡点”。这是为保证 6 张卡首屏可见的有意调整，整合时若产品希望卡点优先，可再做紧凑卡点样式或单独折叠。
2. **折叠状态不持久化**：刷新或重新加载后恢复默认收起；这是为避免污染存档。若产品要求跨会话记忆，应新增明确的 UI 偏好字段并同步存档版本/golden，不应复用当前 `resources` 结构。
3. **自动重渲染依赖 `data-fold`**：1Hz `renderPage()` 会重建 DOM，当前通过 `overviewFoldState[data-fold]` 恢复。后续若移除 `data-fold`、改用局部更新或在重渲染时清空内存，需要同步调整。
4. **桌面根节点既有横向溢出度量**：S30 只把 `#pagePanel` / `#pageContent` 作为管理面板横向溢出判据；桌面 `documentElement.scrollWidth=2380` 来自面板外的固定 HUD/3D 页面，`body` 已裁剪，不属于本次折叠内容。移动 390px 根节点无横向溢出。建议后续单独审查顶部 HUD 在窄桌面窗口的换行/溢出。
5. **裁缝与仓储仍是多个单行段**：当前选择保持紧凑单行，没有强行合并成一个折叠组，以避免 S28/S29 的精确 `textContent` 断言和台账可扫描性受损。若后续台账继续增加，可再引入统一“生产与仓储明细”折叠组，但应同步调整测试选择器。
