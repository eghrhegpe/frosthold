# 垂直切片：第一年引导 + 只读因果账本（feat/first-year-slice）

来源：`docs/frosthold-vs-banished-analysis.md` §10 的 P0-3（当前目标引导）与 P0-1a（只读事件账本），
两份评估见 `_worktrees/first-year-guide/_analysis/feature-first-year-guide.md`、`_worktrees/causal-winter/_analysis/feature-causal-winter.md`。

本切片**只做纸面到可玩的第一步**：不改任何数值、平衡或随机数序列（`tests/golden.json` 原样通过），
不新增存档字段（账本挂在 `resources.eventLog`，随现有 `save()/load()` 走），旧存档自动回填。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/17-causal-ledger.js`（新） | 只读因果账本：包装 `p2.food.consume` / `p2.wellbeingStep` / `p2.wellbeing.declineStep`，按「边沿」记 9 类事件，环形 100 条；总览页「最近事件」行（最近 3 条，新的在前）；旧档 `afterLoad` 回填 `[]` 并对齐边沿状态 |
| `src/50-world-step.js` | 3 处 `p2.food.consume(...)` 多传一个 reason 标签：`'daily'`（日常耗粮）、`'growth'`（新居民 10）、`'raid'`（狼群破门 12）。数值不变 |
| `src/70-pages.js` | 新增 `goalState()` / `goalGuideHtml()`：总览页在「存粮告急 / 木柴耗尽」提示条之后、6 张 statCard 之前渲染「当前目标」一行（4 个步骤芯片 ✓/●/○）+ 卡点 `.listCard`（标题 + 原因 + 可点按钮） |
| `tests/scenarios/s24_first_year.py`（新） | 8 项浏览器检查锁定上述行为（见下） |

## 账本契约（`resources.eventLog`）

每条事件：`{id, t, year, season, type, cause, pop, food, firewood, health, happiness, amount?}`，
数组上限 100（超出丢最旧）。`id` 递增；`t` 为 `gameTime`；`health/happiness` 保留 1 位小数，`food/firewood` 保留 1 位小数。

| type | 触发时机（边沿） | cause |
| --- | --- | --- |
| `winter_start` | `wellbeingStep` 内发现 `seasonIndex` 进入 3（或跨年） | `season_change` |
| `firewood_empty_winter` | 冬季且 `firewood <= 0` 的第一 tick；回暖/有余柴后复位 | `winter_no_firewood` |
| `health_critical` | `health <= 25` 的第一 tick；回到 25 以上后复位 | `health_low` |
| `food_short` / `food_empty` | 单次 `consume` 实扣 < 需求（`food_empty` = 只扣到 0）的第一 tick；之后会复位，再次发生才再记 | `daily` / `growth` |
| `food_low` | `food` 由上往下跨过 20 | `threshold` |
| `villager_grew` | `declineStep` 发现人口比本 tick 起始多（增长发生在 50 第 39 行） | `growth` |
| `villager_left` | `declineStep` 后人口比调用前少 | `health_low` |
| `raid_breach` | 狼群破门那次 `consume(12,'raid')` | `wolf`（`amount` 为实际被抢量） |

兼容性：`p2.food.consume(amt)` 不传 reason 时按 `'daily'` 处理，旧调用点不用改。
读档时不重复记：`afterLoad` 把断柴/健康告急的边沿状态对齐到存档时的实际状态。

## 当前目标卡（`goalState()`，纯派生、无状态）

步骤芯片（`✓ done / ● active / ○ waiting`）：`备冬柴`（`firewood / ceil(pop×90×0.012)`）、`面包链 · 可选`（水磨/面包房都建成后显示面粉，否则显示原粮）、`空余住房`（`pop/popCap`）、`工具够用`（`tools/posts`）。

卡点（有则按顺序显示一行 `.listCard`，按钮复用现有 `data-mode` / `data-action` 点击代理）：

| 卡点 | 条件 | 按钮 |
| --- | --- | --- |
| 柴火不足 | 秋季 `firewood < pop×1.08`，或冬季 `firewood < pop×剩余秒数×0.012`（至少 0.5） | 无完工劈柴场：`data-mode="woodcutter"` 建劈柴场；有：`page:build` 管理劈柴场 |
| 原粮积压 | `totalGrain() >= 12` 且无运行中的水磨（`workingMills().length === 0`） | 无完工水磨：`data-mode="mill"`；有：`page:build` |
| 住房已满 | `pop >= popCap()` 且 `food >= 20` 且 `health >= 50` | `data-mode="house"` 建民居 |
| 工具不足 | `p2.tools.posts() > 0` 且 `resources.tools < posts` | 无完工铁匠铺：`data-mode="blacksmith"`；有：`page:build` |
| 物资待运 | `groundLots` 中未指派搬运的批次 > 0 且有 `readyWorker && state==='idle'` 的居民 | 查看分工，仓容不足时查看建筑 |

## 怎么复现（Windows / PowerShell）

```powershell
# 进入 worktree（首次：git worktree add _worktrees\first-year-slice feat/first-year-slice）
Set-Location "D:\GameDev\projects\frosthold\_worktrees\first-year-slice"

node build.mjs                      # 生成 frosthold-threejs.html（不入库）；node build.mjs --check 校验一致
node tests\core.mjs                 # 132/132（约 32 s，含 T0.1 构建一致性与 T6.2 golden）
py -3 tests\audit.py frosthold-threejs.html s24   # 8/8，约 40 s

# 想看界面：起一个本地静态服务器打开 frosthold-threejs.html
#   py -3 -m http.server 8000   → 浏览器开 http://127.0.0.1:8000/frosthold-threejs.html
# 或者直接跑审计/截图脚本（需要 playwright 的 python 是 `py -3`，本机 3.14；`python` 是 3.13 没装 playwright）
```

审计子集说明：浏览器场景 s1–s23 在基线 `1bcc564` 上已有 29 项失败（旧断言期待已改版的 UI 文案，例如
「中央堆场 · 已入库 …」行、「当季：春 ×0.8」、旧农田产量系数等）。本分支跑全量 `py -3 tests\audit.py frosthold-threejs.html`
是 **93/121 通过、28 失败**；基线（干净 worktree @ `1bcc564`）是 **84/113 通过、29 失败**，失败集合一致
（S13.2 属偶发），本分支只多出新增的 s24 全部通过，**没有新增回归**。

## 已知限制 / 下一步

- 账本只读：**不改变任何后果**。P0-1b（缺柴硬后果等）未做，按评估文档要求需独立实验后再谈。
- 账本 100 条环形，总览只显示最近 3 条；暂无独立「历史」页面（要等 P0-1 完整版或独立环形日志）。
- `goalState()` 里 `住房已满` 在开局 5/5 时就会亮（初始 5 人、`popCap()` = 5 + 3×完工民居）；这是有意把「建民居」作为第一目标，
  若觉得开局噪音大可以改成仅在人口增长计时器正在推进时才提示。
- 本分支未合并到 `main`，也未推送远端。