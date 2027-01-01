# 测试基础设施冻结与正确性收敛（第四阶段）

日期：2027-01-01。范围：只改测试基础设施与测试契约，不改 `src/` 生产规则、不重录 golden、不改单 HTML 运行时架构。原则：先做真实负控确认问题，再修复；只合入有实测证据的修复与契约。

## 1. 已确认问题与修复

### 1.1 种子缓存条目只校验少量字段，合法 JSON 内容损坏可通过

- **问题**：旧 `validEntry()` 只检查 key/seed/ticks/boots/variant/wallMs/pop/won/challenge 等少量字段。负控结果：完整行返回 `true`；缺少 `food`、`missed` 类型错误（`missed:"none"`）、合法 JSON 中 `food+1` 都仍返回 `true`。原子写入只保证文件写完，不能证明内容未被改写。
- **修复（`tests/t64-cache.mjs`）**：
  - `ROW_FIELDS` 定义完整 16 列行契约：`seed,variant,pop,tools,toolTime,best,dry,cold,lost,food,low,grain,wood,missed,won,challenge`，校验缺失/类型/`challenge` 嵌套类型。
  - 新增 `recordDigest()`：对规范化记录（含行与摘要字段）做 SHA-256，写入 `recordSha256`；`validEntry` 同时验证完整行和摘要。缺摘要、坏摘要、字段缺失、类型错误、数值篡改都拒绝。
  - 保留“模拟计算与 golden 判断分离”：模拟键不包含 golden，缓存命中仍按当前 `challenge_golden.json` 做逐字段比较。
- **负控契约（`tests/t64-cache.test.mjs`）**：6/6 通过，覆盖缺字段、错类型、数值篡改、缺/坏摘要、golden-only 复用与 `workerSha256` 键变化。

### 1.2 文件锁死进程回收存在检查后删除的 TOCTOU 竞争

- **问题**：旧 `tryAcquireLock` 在识别死 PID 锁后执行 `lockInfo(path)` 复核，再 `fs.unlinkSync(path)`；检查与删除之间不是原子操作。真实 8 进程循环抢同一死 PID 锁的压力负控在第 1 轮即出现误删：
  - `VIOLATION {"id":"0","round":1,"expected":"5a68578b7cf5b7c546f6c580","got":"b7dffa30b26c38df6721591c","pid":21420}`
  - 含义：某进程刚创建并持有的有效新锁，被另一个仍在回收旧锁的进程删除。
- **修复（`tools/shared-cache.mjs`）**：
  - 新增 `acquireFileLock` 共享原语；`test-plan` 的单飞锁与 `t64-cache` 组锁都复用它，不再各自实现。
  - 所有死锁/不可读旧锁的删除都通过该锁路径专属的短命 `.reap` 锁串行化（`withReapLock`）：持有 reap 锁后重新读取 token 与 `pidAlive`，确认仍是同一把死锁才删除；`acquireFileLock` 遇到 reap 竞争最多等待 50ms，普通 live holder 仍立即返回 null/等待。
  - 删除 `tests/t64-cache.mjs` 对上层 `tools/test-plan.mjs` 的反向依赖及本地重复的 `readJson/atomicWriteJson/pidAlive/derive`；`tools/test-plan.mjs` 也去掉本地重复的 `pidAlive/sleepSync/acquireFlightLock/atomicWrite`，统一委托 `shared-cache`。
  - 统一缓存根：默认 `<git-common>/frosthold-test-cache/`（优先 `FROSTHOLD_SHARED_CACHE`，其次 `FROSTHOLD_TEST_CACHE_DIR`）；CPU 槽位在同根 `cpu/slots/`，种子在 `t64/seeds/`，收据在 `receipts/`，锁在 `locks/`。旧 `.git/frosthold-cache/` 不再被读取（残留旧文件可忽略或手工清理，不要与新根混用）。
- **负控契约（`tests/cpu-budget.test.mjs`）**：6 进程 × 40 轮并发回收死 PID 锁，无任何 live holder 锁被误删；7/7 通过。

### 1.3 父进程被 KILL 后子进程存活，但 CPU 槽位按死父 PID 提前释放

- **问题**：旧实现由 `test-plan` 父进程以自身 PID 持有 CPU 槽位再运行命令。真实负控：在命令运行期间对父进程发送 SIGKILL，真实命令子进程仍存活，但槽位锁 PID 已死，被新进程在 41ms 内回收，发生超额分配。
- **修复（新增 `tools/cpu-budget-exec.mjs`，`tools/test-plan.mjs` 调整）**：
  - 每条实际测试命令由独立包装进程 `node tools/cpu-budget-exec.mjs <weight> -- <command...>` 获取并持有加权槽位，再同步 `spawnSync` 原命令并继承 stdio；槽位按包装进程 PID 存活判定。
  - 包装进程把实际 `cpuWaitMs/cpuSlots/cpuWeight` 写到临时 `FROSTHOLD_CPU_META_FILE`，`test-plan` 回填诊断。
  - 单逻辑核降级：`weight > slots` 时包装进程使用 `Math.min(weight, slots)`，避免 `FROSTHOLD_CPU_BUDGET=1` 下 core（权重 2）直接报错。旧错误：`cpu budget weight 2 exceeds available slots 1`；修复后 core 组实跑通过，`cpuWeight=1,cpuSlots=1`。
  - 报告与告警字段统一使用“可用逻辑 CPU 并行度”`parallelism`（`os.availableParallelism()`），移除误导性的 `physical` 字段。
- **负控契约（`tests/cpu-budget.test.mjs`）**：杀死 `test-plan` 父进程后槽位仍阻塞，直到包装进程及其子进程退出才可回收；单槽降级 core 组通过；7/7 通过。

### 1.4 依赖闭包与矩阵规则补齐

- `tests/t64-worker.mjs`、`tests/core.mjs`：`inputIdentity` 新增 `workerPath`/`workerSha256`，模拟键现在覆盖 `html/core/campaign/policy/worker + node/platform/arch`；worker 入口文件变化会使旧种子缓存失效。
- `tools/test-matrix.json`：`selector` 与 `worker` 的 `cacheInputs` 加入 `tools/cpu-budget-exec.mjs`（并保留远端加入的 `tools/test-matrix.json`）；新增精确规则 `^tools/(shared-cache|cpu-budget-exec|measure-concurrency)\.mjs$` → `["selector","worker","core"]`，避免新工具落入 unknown 触发 full+browser。未改生产源码、golden、矩阵组数与估时秒数。

## 2. 验证结果（合并后最终树，2027-01-01）

短契约（均在分支 `fae39b7` 合并 `origin/main` 后跑）：

| 测试 | 结果 |
|---|---|
| `node tests/test-plan.mjs` | 35/35 通过 |
| `node tests/t64-cache.test.mjs` | 6/6 通过 |
| `node tests/cpu-budget.test.mjs` | 7/7 通过 |
| `node tests/t64-worker.test.mjs` | 23/23 通过 |

完整 core（最终代码树，4 逻辑核，默认共享缓存）：

| 场景 | 结果 | 墙钟 | 说明 |
|---|---|---|---|
| 冷运行（新键首次） | 524/524 通过 | 180.848s（Node 内 180.527s） | T6.4 `computed+cached`：3 个种子 107.286s；`records`: seed 11 37.080s / seed 3 35.403s / seed 19 34.803s |
| 热运行（种子命中） | 524/524 通过 | 117.139s（Node 内 116.778s） | T6.4 全部 `cached:true`，`waitMs:0`；`parentBoots:421` |

quick（隔离缓存 `/tmp/frosthold-final4`，避免与主线缓存混用）：

| 场景 | 结果 | 墙钟 | 执行/复用 |
|---|---|---|---|
| 冷运行 | 8 组全通过，failed=0 | 52.874s | `executedGroups:8`，`executedActualMs:45265`，`reusedGroups:0` |
| 热运行 | failed=0 | 6.061s | `reusedGroups:7`，仅 `budget`（noReuse）实跑 `636ms` |

并发性能模型（`tools/measure-concurrency.mjs`，4 逻辑核；CPU 百分比 = CPU/wall，括号内为约占逻辑核数）：

| 命令 | 并发 | 墙钟 | CPU 时间（占比） | 峰值 RSS | 吞吐（次/秒） | 相对单进程吞吐 |
|---|---|---|---|---|---|---|
| `tests/economy-conservation.mjs --quick` | 1 | 2263ms | 3740ms（165.3%） | 126MB | 0.442 | 1.00× |
| 同上 | 2 | 2804ms | 7890ms（281.4%） | 275MB | 0.713 | 1.61× |
| 同上 | 3 | 3739ms | 12730ms（340.5%） | 409MB | 0.802 | 1.81× |
| `tests/architecture-isolation.mjs` | 1 | 15770ms | 30080ms（190.7%） | 190MB | 0.063 | 1.00× |
| 同上 | 2 | 18701ms | 60630ms（324.2%） | 358MB | 0.107 | 1.70× |
| 同上 | 3 | 26800ms | 96830ms（361.3%） | 561MB | 0.112 | 1.78× |

结论：单个 Node 重测试进程实际可吃 1.6–1.9 个逻辑核，当前 `weight=1` 对重测试偏乐观、`weight=2` 对 core/release 接近实测，但本轮按“冻结功能、不增统计字段”原则不改默认权重。第三进程边际吞吐收益很小（architecture-isolation 2→3 仅 +4.7%），而单项延迟继续上升；交互式等待与批量吞吐应分别选择并发。矩阵标称 `architecture-isolation` 5s、实测单进程墙钟 15.77s（约 3× 低估算时），属于选测估时偏差，本轮已按实测将矩阵估时由 5s 修正为 16s。

core 热运行热点（`node --cpu-prof tests/core.mjs --parallel-core`，一次运行墙钟 124.0s、524/524；profiler 有少量开销）：约 106.4s 的采样落在共享运行时 `frosthold-module.js`，`tests/core.mjs` 自身只有约 8.5s（`makeStub`/`get`/`set` 等检查夹具），原生/GC 约 8.1s。按函数聚合自耗时靠前：`stepVillagers` 15.7s、匿名函数 7.3s、GC 6.9s、`stepWorld` 6.0s、`syncVillagerInstance` 4.6s、`commitVillagerInstances` 4.2s、`productionQueue` 3.6s、`clamp` 2.7s、`forestRange` 2.4s、`reachableApproach` 2.2s。结论：热缓存后剩余 117s 主要是 421 次非 T6.4 新局 boots/步进及渲染/同步逻辑，没有单一可摘除的检查单元；若还要显著降 core 耗时，应减少重复新局/合并同类断言或减少运行中实例同步，而不是继续加缓存层。

## 3. 历史缺陷对拍（复用现有契约，不新增测试代码）

- 方法：临时 detached worktree 检出生产修复 `f44d3bc` 的父提交 `67b049c`，`node build.mjs` 后用当前 `tests/tool-wear-actions.mjs` 对旧树运行；随后清除临时 worktree（未改仓库文件、未新增测试）。
- 旧树结果：退出码 1，`WEAR-ACTION-CONTRACTS 1/12`；最小反例 WA1：`school/market/tradingPost` 工地清岩后仍为 `{tools:2,toolWear:20,stoneLots:5}`（旧代码按未来建筑服务类型豁免磨损，未扣 20 点、工具未消耗）；WA1 house 旧实现还缺 action 身份（`action:undefined`），WA3/WA4 旧 `__sim` 尚未暴露 `removeBoulder`。
- 当前主线结果：同一契约测试 `12/12` 通过。生产修复本身在原提交 `f44d3bc`（+162/-17 行），本轮测试代码净新增 0。
- 解释：这是“历史缺陷回放/对拍”证据，不是新随机性质测试；本轮未自研性质/变异框架。

## 4. 复现运行方式（明天照做即可）

所有命令在仓库根执行（本机为 `/home/user/frosthold`，4 逻辑核，Node v22+）：

```bash
# 1) 构建单文件产物（不入库）
node build.mjs

# 2) 四个短契约
node tests/test-plan.mjs          # 期望 35/35
node tests/t64-cache.test.mjs     # 期望 6/6
node tests/cpu-budget.test.mjs    # 期望 7/7
node tests/t64-worker.test.mjs    # 期望 23/23

# 3) 完整 core（冷/热各一次；--profile-core 输出 T6.4 剖析）
node tests/core.mjs --parallel-core --profile-core   # 期望 524/524

# 4) quick 冷/热（用隔离目录避免与主缓存混用；第二次看 TEST EFFICIENCY 命中）
rm -rf /tmp/frosthold-final4
node tools/test-plan.mjs quick --cache-dir=/tmp/frosthold-final4
node tools/test-plan.mjs quick --cache-dir=/tmp/frosthold-final4

# 5) 并发性能模型（4 逻辑核；输出逐并发墙钟/CPU/RSS/吞吐）
node tools/measure-concurrency.mjs --cmd="node tests/economy-conservation.mjs --quick" --counts=1,2,3
node tools/measure-concurrency.mjs --cmd="node tests/architecture-isolation.mjs" --counts=1,2,3

# 6) 主线集成验证：在干净 main 上执行并记录可信基线
git checkout main && git status --short            # 应为空
node tools/test-plan.mjs changed --base=last-verified --record-base   # 已有基线后日常推进

# 首次建立基线（当前尚无 .test-integration/main-baseline.json 时必须显式 base）
node tools/test-plan.mjs changed --base=f44d3bc --record-base

# 7) 任选历史缺陷回放（不要留在仓库里）
git worktree add --detach /tmp/frosthold-old-f44 67b049c
cp tests/tool-wear-actions.mjs /tmp/frosthold-old-f44/tests/
( cd /tmp/frosthold-old-f44 && node build.mjs && node tests/tool-wear-actions.mjs ) ; echo "旧树期望退出码1，1/12"
git worktree remove --force /tmp/frosthold-old-f44
```

运行说明：默认共享缓存根是 `<git-common>/frosthold-test-cache/`，基线文件只在主 worktree 的 `.test-integration/main-baseline.json`（不入库）；`FROSTHOLD_DISABLE_SHARED_CACHE=1` 强制不读写种子/收据，`FROSTHOLD_CPU_BUDGET=N` 可覆盖 CPU 槽位数（不要设超过 `os.availableParallelism()`）。

## 5. 重点审查位置与未解决风险

- `tools/shared-cache.mjs`：`acquireFileLock`、`withReapLock`/`tryAcquireLock` 的回收串行与 token/PID 复核；`cpuSlotCount/cpuBudgetInfo`。
- `tools/cpu-budget-exec.mjs`：包装进程持槽与同步子进程生命周期；`FROSTHOLD_CPU_META_FILE` 回填。
- `tests/t64-cache.mjs`：`ROW_FIELDS` 完整行契约、`recordDigest`/`validEntry`、`simulationIdentity`（含 `workerSha256`）。
- `tools/test-plan.mjs`：`executeGroupWithCache` 的包装命令/单核降级/诊断汇总；保留远端基线与 CAS 逻辑。
- **风险 1（待验证）**：若 `cpu-budget-exec.mjs` 包装进程本身被 KILL 而它 spawn 的命令子进程仍存活，槽位会按包装 PID 已死被回收（父死子活问题被收窄到包装进程层，未彻底根除）；本轮已验证的是“test-plan 父进程被杀”场景。
- **风险 2（待验证）**：`.reap` 锁自身在持有者崩溃后的过期接管仅按常规 live/过期判断，未做多次崩溃后的专项压力负控；不同进程使用不一致的 `FROSTHOLD_CPU_BUDGET` 仍可能超额占槽；weight-1 短任务持续抢占是否饿死 weight-2 大任务尚未实测。
- **风险 3（数据缺口）**：core 热运行仍约 117s；Node CPU profile 已把约 106s 归到共享运行时的 `stepVillagers`/`stepWorld`/GC/实例同步等步进热点，`tests/core.mjs` 自身仅约 8.5s，但尚未把耗时逐条映射到具体 check 名称（421 次新局 boots 分散在多个检查块中）。矩阵对 `architecture-isolation` 的旧估时 5s 明显低于实测 15.77s，已修正为 16s；本轮未改默认权重。
- **风险 4（契约维护）**：`ROW_FIELDS` 是人工维护的 16 列行契约，若 `challenge_golden.json` 未来增减字段需同步测试；动态读取审计（LD_PRELOAD）是在新增 `cpu-budget-exec.mjs` 之前做的，本轮补了矩阵清单但未重跑动态观测；`tests/t64-cache.mjs` 仍按整组三种子命中读取、组锁仍为整组锁，本轮按评审边界未加单种子调度层。
- **未在最终树运行**：完整 browser 组与 release 长跑未在本轮最终树验证；最终树只完成上述短契约、quick 冷热与完整 core（以及后续主线 `changed --record-base` 记录，见提交后的收口记录）。验收结论不应复用其他代码树的 browser/release 记录。
