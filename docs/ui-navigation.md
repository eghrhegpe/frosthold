# 导航与返回地图

## 问题

`#mobileMap` 曾与「聚落 / 建造 / 经济 / 居民 / 土地」并列为底部主导航第一项（桌面左上导航同样渲染 6 项）。它没有独立经营内容：面板打开时只是收起面板，面板关闭时是 `setMode('select')` 再收起面板，本质是「返回地图」而不是一个经营模块。

“地图”是游戏的主场景和默认背景，不应占用与经营功能平级的主入口。

## 现在的规则

- 主导航只保留 5 个经营入口：**聚落 / 建造 / 经济 / 居民 / 土地**。
- 土地页负责显示森林、岩石、道路与清障状态；道路、采石、伐木、清理和拆除只在「建造 → 土地工具」启动，避免和建筑目录重复。
- 建造目录按用途分为：**聚落**（住宅与公共设施）、**食物**（耕作、采集、狩猎、加工与仓储）、**生产**（木料、矿石、工具与衣物）、**贸易**（市集与贸易站）、**土地工具**。实验性学校/宿舍仍按启用状态出现。
- 移动端底部导航为 5 等分，桌面左上导航同样 5 项。
- 面板打开时：横屏/桌面点当前页签可收起；`#pageClose` 收起面板；点击未被面板遮挡的地图空白处也会收起面板并回到地图。
- 面板关闭时：移动端 `#mobileCancel` 退出放置模式；桌面 `Escape` 退出放置；`#closeInspect` 关闭建筑检查面板。
- 收起面板后没有任何导航页签处于 `active`，地图是默认返回状态。
- `returnToMap()` 统一承接「面板关闭时退出到地图 / 面板打开时收起面板」的返回行为。

## 验证

```bash
node build.mjs
python3 tests/audit.py frosthold-threejs.html s49   # HUD 路由、快捷面板、建筑目录（原 hud_menu_routes/quick_panels/build_catalog）
python3 tests/audit.py frosthold-threejs.html s48   # 世界新建/切换/重置/旧档冲突（原 world_manager/world_lifecycle）
node tests/core.mjs
python3 tests/audit.py frosthold-threejs.html
```

`tests/scenarios/s49_hud_panels.py` 覆盖（原 `tests/hud_menu_routes.py`、`quick_panels.py` 已并入）：导航恰有 5 项且不含 `#mobileMap`；土地页只提供进入土地工具分类的入口；放置模式可由 `#mobileCancel` 退出；关闭面板后无激活页签；点击空白地图收起面板。
