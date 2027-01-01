# T6.4 种子级共享缓存与跨 worktree CPU 预算（第三阶段）

日期：2027-01-01。范围：只改测试执行基础设施与测试契约，不改 `src/`、生产规则、RNG、步进、经济或 golden；保留上一阶段的主 worktree 集成基线、共享收据缓存、单飞锁与效率诊断。

## 解决的问题

1. 三个挑战种子（11/3/19）此前在单个 T6.4 worker 进程里顺序执行，且 worker 收据绑定 `challenge_golden.json` / `golden.json` 哈希：只改比较基线也要重跑 3×5 年模拟；多个 worktree 同输入同时跑时重复计算。
2. 每个 `test-plan` 进程只按自己的组数并发，没有跨 worktree 的全局 CPU 预算；三个 AI 同时跑 core 时可能争用同一组 4 核。
3. 缺少把“模拟输入/输出”和“与 golden 比较”分开的缓存契约，也没有单种子可验证的缓存条目和异常退出/并发竞争测试。

## 改动清单

- `tests/core.mjs`：T6.4 并行路径接入种子共享缓存。按 `html/core/campaign/policy/seed/node/platform/arch` 计算模拟指纹，**故意不包含 golden 文件**；命中时直接使用缓存行，部分未命中时抢完整三种子集合的锁、锁内重新扫描独立校验的精确种子条目，仅请求缺失/损坏的种子实际 36000 tick；父方按请求顺序验证 worker 收据（含实际 boot 数），与既有命中合并为原 11/3/19 完整集合，原样执行挑战门禁；完整失败行作为失败证据而非胜利，已有有效条目不重新写入；接受前重新检查真实输入 SHA，按种子原子写入新结果；其他进程持锁时在 T6.4 等待点轮询共享结果，持锁进程失败/退出后可接管。`--serial-core`、`--update-challenge-golden`、`--no-t64-cache` 与 `FROSTHOLD_DISABLE_SHARED_CACHE=1` 强制实际模拟；full/release 由 test-plan 设置该环境变量。
- `tests/t64-cache.mjs`、`tests/t64-cache.test.mjs`：共享缓存放在统一缓存根（`<Git common dir>/frosthold-test-cache/t64/`），键为内容寻址 SHA-256；条目校验版本/种子/36000 tick/单次 boot/完整 16 字段行契约与 `recordSha256` 摘要；锁、原子写、PID 检查与缓存根统一来自 `tools/shared-cache.mjs`。契约测试覆盖 golden-only 复用、损坏/缺字段/错类型/数值篡改条目拒绝、死 PID 锁回收、有两个已有有效种子时两个真实子进程只补一个缺失种子并得到所有行；真实 IPC 子集 fixture 只执行一个 boot/36000 次轻量 tick，拒绝冒充完整收据。后续收敛见 `docs/test-infra-freeze-and-correctness.md`。
- `tools/shared-cache.mjs`、`tests/cpu-budget.test.mjs`：无守护进程的跨 worktree 加权信号量，槽位锁统一放在 `<Git common dir>/frosthold-test-cache/cpu/slots/`（可用 `FROSTHOLD_SHARED_CACHE` 或 `FROSTHOLD_TEST_CACHE_DIR` 覆盖）；槽位数默认 `os.availableParallelism()`（逻辑并行度，`cpuBudgetInfo` 字段为 `parallelism`），可用 `FROSTHOLD_CPU_BUDGET` 覆盖；支持异步与同步调用、死 PID 锁回收（`reap` 锁串行）、请求权重超过槽位报错/单核包装进程降级、超时诊断。
- `tools/test-plan.mjs`、`tools/cpu-budget-exec.mjs`：每条实际测试命令由独立包装进程按权重持有 CPU 槽位后再执行原命令（`core`/`release-longrun` 权重 2，其余 1；单逻辑核时包装权重降为 `min(权重, 槽位数)`；浏览器仍走自己的 FIFO 锁，不与 CPU 信号量共用一把锁）；复用/合并命中不占 CPU 槽。`TEST EFFICIENCY` 和 diagnostics 增加 `cpuWaitMs`、`cpuBudget`，对 CPU 排队超时/超额分配告警但不把低跳过率当失败；full/release/--no-reuse 传 `FROSTHOLD_DISABLE_SHARED_CACHE=1`。
- `tools/measure-concurrency.mjs`：Linux `/proc` 采样并发测试进程的墙钟、累计 CPU 时间、峰值 RSS 和吞吐量，输出每个并发度与汇总 JSON。
- `tools/test-matrix.json`：`worker` 独立组加入 `tests/t64-cache.test.mjs` 与 `tests/cpu-budget.test.mjs` 并声明实际输入，`selector` 缓存输入补 `tools/shared-cache.mjs`/`package.json`；T6.4 规则覆盖新缓存/预算契约文件。

## 实测结果（本机 4 逻辑核）

并发负载：`node tests/economy-conservation.mjs --quick`，每个并发度同时启动对应数量进程（`node tools/measure-concurrency.mjs`）：

| 并发进程 | 墙钟 ms | 累计 CPU ms | CPU 利用率（相对墙钟） | 峰值 RSS 合计 MB | 吞吐（次/秒） | 相对单进程 |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 2274 | 3790 | 166.7% | 146 | 0.440 | 1.00× |
| 2 | 2845 | 7780 | 273.5% | 262 | 0.703 | 0.80× 墙钟加速 / 1.60× 吞吐 |
| 3 | 3660 | 12510 | 341.8% | 399 | 0.820 | 0.62× 墙钟加速 / 1.86× 吞吐 |

结论：单进程自身已有并行；2/3 进程同时运行时总吞吐分别提升约 60%/86%，但边际收益递减、内存线性增加（~146/262/399 MB），因此需要全局槽位预算避免每个 AI 都按 4 核自分配。槽位默认等于物理可用核数，core 权重 2，可在 `TEST EFFICIENCY` 看到 `cpuWaitMs` 与 `cpuBudget`；排队超过 5s 且超过实际执行时间会输出 `cpu-budget-contention`，覆盖槽位超过物理核数会输出 `cpu-budget-overcommit`。

## 复现运行

```bash
node build.mjs
node tests/t64-cache.test.mjs
node tests/cpu-budget.test.mjs
node tests/t64-worker.test.mjs
node tests/test-plan.mjs
node tools/measure-concurrency.mjs --cmd="node tests/economy-conservation.mjs --quick" --counts=1,2,3
# 可选：真实核心（默认走 T6.4 共享缓存）
node tests/core.mjs --parallel-core --profile-core
# 第二次应看到 mode=shared-cache；强制实际模拟：
node tests/core.mjs --parallel-core --no-t64-cache
```

## 重点审查与剩余风险

- `tests/core.mjs` 约 330–360 与 2100–2165 行：缓存命中/抢锁/接管分支、收据身份与 golden 比较分离；缓存命中路径仍执行原 T6.4a 自给断言和原逐字段 golden 比较。
- `tests/t64-cache.mjs` 只依赖 `tools/shared-cache.mjs` 的共享锁/原子写；模拟指纹包含 `workerSha256`、`core.mjs` 本身，因此改动 worker/core 会保守失效，golden-only 改动不会。
- `tools/shared-cache.mjs` 的锁以 PID liveness 回收；跨主机共享目录不适用（本仓库缓存定位是本机多 worktree 共享）。
- 只有通过 test-plan 启动的进程使用 CPU 预算（由 `cpu-budget-exec.mjs` 包装进程持槽）；直接 `node tests/core.mjs` 不强制排队（但共享缓存仍生效）。
- 浏览器组继续只缓存外部不写收据，CPU 预算与浏览器 FIFO 锁分离；本轮不跑完整 release/browser。
