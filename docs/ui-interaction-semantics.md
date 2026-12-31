# UI 交互语义契约（Phase UI-1）

本文定义 Frosthold 界面中“状态、设置、命令、导航、展开、确认”的真实结构、ARIA 语义与验收判据。`data-ui-role` / `data-ui-surface` 只用于自动化稳定识别，不能代替真实交互结构。

## 交互语义

| 语义 | `data-ui-role` | 真实结构 | 不允许 |
|---|---|---|---|
| 只读状态 | `status` | `output` / `span` / `div` / `p`，非按钮 | 做成同级按钮、伪装成可点击控件 |
| 展开详情 | `disclosure` | `button` + `aria-expanded` + `aria-controls` | 点击后弹居中模态/居中 popover |
| 开关 | `setting-switch` | `button role="switch"` + `aria-checked`，或原生 checkbox | 用 `aria-pressed` 冒充开关；关闭后仍可操作 |
| 互斥单选 | `setting-radio` | `role="radiogroup"` + `button role="radio" aria-checked` | 两个独立开关长得像单选；父开关关闭后仍可选 |
| 分段档位 | `setting-segmented` | `role="radiogroup"` + `role="radio" aria-checked` | 点击循环且不显示当前档位 |
| 数值步进 | `setting-stepper` | 分组内 `−` / 当前值 `output` / `＋` / 可选重置 | 全局上限与本楼上限混成同一项设置 |
| 命令 | `command` | `button`，动词标签 | 把当前状态和下一步动作挤在同一句 |
| 导航 | `navigation` | 固定位置导航按钮 | 与普通设置/命令混排 |
| 次级操作 | `secondary` | 低视觉重量按钮或折叠区 | 与主命令同面积同颜色抢注意力 |
| 危险确认 | `danger-confirm` | 内联确认条或符合模态规则的对话框 | 无确认/取消路径 |

视觉关系：
- 同一表面最多一个主要金色命令；`status` 不采用按钮卡片样式；设置显示当前值。
- 选中/未选中、禁用/可用、运行/暂停、等待材料/正常施工至少有文本 + 视觉两类差异。
- 禁用既体现在真实 `disabled`，也体现在视觉灰化；脚本强制 `click()` 也不得改变状态。

## 上下文层与模态层（双轨判据）

可见层通过 `data-ui-surface="contextual|modal"` 标记：

- `contextual`（上下文编辑器/内联展开）：属于当前建筑或当前经营面板；无独立遮罩、无焦点陷阱；必须在来源面板内，或与来源面板/触发控件锚定相邻（矩形相交）；不得遮住来源面板标题（`#inspectTitle` / `#pageTitle`）；允许覆盖地图；**不要求与父面板重叠面积为 0**。
- `modal`（模态对话框）：`role="dialog"` + `aria-modal="true"`（或原生 dialog 模态）；必须有遮罩、焦点限制、`Esc` 关闭、明确确认/取消；允许覆盖父面板；不检查与父面板重叠面积。仅用于确有阻断必要的危险确认，不得用于属性编辑或列表下钻。
- 检查面板与快捷面板内部禁止用居中 `popover` 承载属性编辑、详情或列表；`#siteInfo` 与 `#quickInfo` 不再作为 popover 使用。

## 本轮已落地的契约点

- `#openStaff` → `#inspectStaff` 内联步进器（`data-scope="local-building"`），仅管理本楼岗位上限；全局上限在「居民」页。
- `#forestCut` / `#forestPlant`：`role="switch"`；`#forestOak` / `#forestPine`：`role="radiogroup"` 内 `role="radio"`。关闭种植时树种真实 `disabled`，保留已选值但不可执行；只有一个补种树种入口。
- `#inspect` 分区：`object-status`（只读状态 + 详情 disclosure）→ `object-settings`（在岗、优先级分段、生产开关、林业/作物设置）→ `object-commands`（命令/次级操作）；`#siteData` 与 `#inspectMore` 控制内联详情/更多操作。
- `#quickInfo` 为 `#pagePanel` 内的 `role="region"` 内联详情（聚落/居民/规划共用）；点击同一切换收起，不产生居中层；经济 `#economyDetail` 保持原内联模式。
