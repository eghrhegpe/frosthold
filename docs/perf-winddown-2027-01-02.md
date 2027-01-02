# 性能专项收尾：供热停产口径与 CPU 锁租约（2027-01-02）

基线：`81723f646bbdf789687432dbb605c92fdf9a0e9f`
代码提交：`03db3579a1441508905c27c489d2c8b99e6fb624`
范围：只收口 PF3、工位纪元定向测试与异主机 CPU 锁；不新增缓存框架，不跑多年经营模拟。

## 1. PF3：物理库存、有效供热保障与停产依据

问题：`tests/production-facts.mjs` 的 PF3 初始断言来自旧口径 heating fuel 供应 = 物理木柴 8；`288bd20` 后将逐屋需求封顶接入 `heatingHeatFacts()`，自动劈柴场的 `stop.stock` 变为**有效供热保障**，该夹具中为 5.4，因此基线 `74e2284` 与 `81723f6` 上 PF3 都是 7/8。

实际夹具（t≈冬末、5 人议事厅本地木柴 6、中央木柴 2、无在途、无加工预留）：

| 量 | 值 | 来源 | 语义 |
| --- | ---: | --- | --- |
| 中央库存 `stop.stored` / `observe().firewood.global` | 2 | `resources.firewood` | 公共堆场实物 |
| 物理取暖木柴 | 8 | `firewoodHousingStock()` / `observe().firewood.housingStock` | 中央 2 + 在住可达/本地 6（含在途） |
| 有效供热保障 `stop.stock` | 5.4 | `heatingHeatFacts()`：`localCovered 5.4 + min(publicWood 2, gap 0)` | 逐屋封顶后可用于满足需求的保障；住宅超额本地柴不外溢 |
| 停产目标 `stop.target` | 5.4 | `fuelReserveGate()` 需求 5.4 + `firewoodProcessingReserve()` 0 | 自动劈柴场达到该目标即停产 |
| 物理停产依据 `basis=heatingSupply` | — | `stockReached()` | 比较 `stop.stock >= stop.target`；不是拿物理 8 去比 |

修复（不改硬编码期望值）：

- `src/49-economy.js`：`stockReached()` 自动劈柴场额外写出 `physical = firewoodHousingStock()`（只用于显示/解释）；`stop.stock` 继续表示有效保障与停产比较值，`stop.stored` 继续表示中央库存。
- `src/49-economy.js`：`productionStopBasis.heatingSupply` 从“取暖池及待入库木柴”改为“有效供热保障”；`productionStopText()` 同时输出有效保障/目标、中央库存和物理木柴。
- `src/31-site-inspector.js`：劈柴场概览大数字与第一张统计牌显示**物理木柴 8**（标签“木柴库存”，副文“中央 2 · 有效供热保障 5.4 · 已达停产线”）；第二张牌显示“停产线 自动 5.4 / 有效供热保障”，避免把 5.4 标成实际库存。
- `tests/production-facts.mjs` PF3 同时断言三种业务量及 UI 文案，不再把旧物理 8 当作 `stop.stock`。

## 2. 工位占用释放与 workStationStateEpoch 的真实契约

新增测试：`tests/pickup-board-local-invalidation.mjs` 的“工位占用释放：同一 dispatch 作用域推进工位纪元并重建交付可行性缓存键”。

实测结论与预期有一处边界：`stockpileApproach()` 在无空闲候选后会回退到 `geom.depot` 共享交付点，而该回退不检查 `freeStation()`。因此**单靠一个/全部工位被占，布尔可行性不会变成 false**；把 false→true 当作当前实现的直接行为是不成立的，除非删除共享兜底（会改变拥挤村庄的交付语义，不应做）。

本轮测试锁定真实契约：

1. 居民用 `sendVillager(...,'toWork',...)` 停靠到堆场环位后，在同一个 `withTickDispatchCache` 作用域内连续查询 `foodPickupApproachAvailable(lot)`：同一纪元只命中一次缓存。
2. 用 `sendVillager(...,'idle',...)` 离开工位后，`workStationStateEpoch` +1，缓存键 `foodPickupApproach:<lot.id>:<epoch>` 变为新键并重新计算；共享兜底存在时布尔值仍为 true。
3. 容量释放/仓储完工/拓扑开放的 false→true 仍由既有 3 条测试覆盖。

## 3. 异主机 CPU 锁：旧持有者恢复与 token 身份

审查 `tools/shared-cache.mjs` 发现两个问题：

1. **释放竞态**：`release()` 先 `lockInfo()` 检查 token，再在 reap lock 之外 `unlinkSync()`；若旧持有者在检查后暂停，锁被 TTL 回收并由新持有者写入，旧持有者恢复执行会误删新锁。
2. **心跳污染**：`heartbeat()` 直接 `utimesSync()`，不校验 token；旧持有者恢复后会刷新新持有者锁的 mtime，可能让已死的新持有者锁持续不过期。

修复：

- 复用现有 `.reap` 串行锁：新增 `removeOwnedLock()` / `refreshOwnedLock()`，在 reap lock 内重新读取 token 后才 unlink/utimes；`release()` 改为串行、重试、token 校验的删除，旧持有者无法删除替代锁。
- `heartbeat()` 返回 boolean（所有槽位 token 仍属于自己）；`tools/cpu-budget-exec.mjs` 在确认租约丢失时向子进程发 SIGTERM，并在 meta 标记 `leaseLost`。
- `tests/cpu-budget.test.mjs` 增 2 条：① 用 `fs.readFileSync` 注入“旧 token 的过期读”模拟 TOCTOU，验证旧 `release()` 不删除替代锁；② 旧持有者被伪装成过期异主机锁、新持有者接管后，验证旧 heartbeat 返回 false 且不刷新新 mtime、旧 release 不删除新锁。

## 4. 验证结果（可复现命令）

```bash
cd /home/user/frontier-tool-model
node build.mjs
node tests/production-facts.mjs                 # 8/8
node tests/pickup-board-local-invalidation.mjs  # 10/10
node tests/cpu-budget.test.mjs                  # 10/10
node tools/test-plan.mjs quick                  # 23/23 groups, failed 0
node tools/research-index-check.mjs
```

`quick` 由 `node tools/test-plan.mjs quick` 实际执行，退出码 0，summary `selectedGroups=23, executedGroups=23, failed=0`。

## 5. 未解决风险与边界

- `workStationStateEpoch` 当前对食物拾取布尔值不产生 false→true 可观察差异（共享兜底绕开 `freeStation`）；本测试只锁定“工位变化使缓存键失效”。若未来收紧共享兜底，需要补充直接 false→true 测试。
- CPU 租约丢失只在写 meta/日志中标记，并尝试 SIGTERM 当前子进程；若子进程另有后代进程，包装器没有进程组级强杀，极端情况下后代可能短暂续跑。
- `heartbeat()` 遇到 `.reap` 互斥忙时会跳过本次刷新但返回 true（不误报丢锁）；若连续 30 分钟（默认 TTL）都被异常占住 reap lock，仍可能被回收，概率极低但尚无专门测试。
