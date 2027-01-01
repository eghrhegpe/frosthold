# 测试缓存与累计验证基线收敛（第二阶段）

日期：2027-01-01。范围：只改测试基础设施、测试契约与文档，不改 `src/` 生产代码，不删除既有回归，不重录 golden，不新增长期模拟；保留第一阶段 17 个浏览器短组、FIFO 浏览器锁和增量选测矩阵，不重跑完整 core/browser、五年模拟或 release。

## 解决的问题

第一阶段已经拆细测试并缩短锁等待，但验证成本仍有三处浪费：每个 worktree 各自写 `.test-receipts`，相同输入不能跨 worktree 复用；必须手动 `--reuse` 才使用凭证；`budget` 等 `noReuse` 组每次仍扫描整个仓库计算指纹。同时旧 `integrated-base` 放在可写测试目录，缺少基线时会静默退回 `HEAD~1`，任意 worktree 都可能推进集成基线，存在漏测风险。

## 改动清单

1. **累计验证基线契约（`tools/test-plan.mjs`、`.gitignore`）**
   - 集成基线与普通 worktree 缓存分离：基线只存放在**主 worktree** 的 `.test-integration/main-baseline.json`（已加入 `.gitignore`），共享缓存只在 `.git/frosthold-test-cache/`。
   - `readBaseline`/`writeBaseline` 使用带 schema 的 JSON：必须 `branch=main`、模式为 `changed` 或 `full`、`clean=true`、`testsPassed=true`、完整 base/head SHA；quick、dirty、失败或损坏文件一律拒绝/读为空。
   - `--base=last-verified` 读取主基线；缺失时以退出码 2 报错，**不回退 `HEAD~1`**。`--record-base` 必须同时使用 `--base=last-verified` 或显式 `--base=<commit>`；隐式 `HEAD~1`、quick、release 均拒绝推进。
   - `verifyAndAdvanceBaseline` 在测试结束后重新确认：测试起始分支为 `main`、当前仍在主 worktree 且分支为 `main`、当前 HEAD/tree 与测试开始一致、工作树仍干净、起始 base 是 HEAD 祖先、基线没有被并发推进且旧基线仍是 HEAD 祖先。任何一项失败都不写基线。`nothing-selected`（纯文档）不推进基线。

2. **共享内容寻址缓存与单飞（`tools/test-plan.mjs`、`tools/test-matrix.json`）**
   - 收据、日志、锁、效率历史统一放在 Git 公共目录 `.git/frosthold-test-cache/{receipts,logs,locks,stats}`，所有 worktree/分支只要输入指纹一致即可跨 worktree 复用；但仍不把收据当作跨环境签名凭证。
   - `changed`/`quick` 默认复用有效凭证；`--no-reuse`、`full`、`release` 强制实际执行。`noReuse`（预算）与 `external`（浏览器）组不计算依赖哈希、不写凭证、不参与缓存命中率分母。
   - 相同指纹的并发请求通过 `locks/<fingerprint>.lock` 单飞合并：先查收据，抢锁后再次检查；后到者复用先到者刚写入的收据。锁含 PID/token/启动时间与死进程/过期回收；凭证和日志使用带 PID+随机后缀的临时文件原子 rename。
   - 环境指纹新增 Python 版本（`python3 --version`），避免 Python 契约跨解释器误复用。
   - 失效原因可区分：`cold`、`inputs-changed`（列出变化文件）、`previous-failed`、`log-hash-missing/hash-mismatch`、`fingerprint-mismatch`、`group-mismatch`、`receipt-metadata`、`inputs-changed-during-run` 等；查找同组最近收据以报告依赖变化，而不是把输入变更误报成冷缓存。

3. **经证明的独立依赖范围（`tools/test-matrix.json`）**
   - 新增 `cacheInputs` 显式依赖清单，只覆盖已核对实际加载文件的独立组：
     - `selector`：`tools/test-plan.mjs`、`tests/test-plan.mjs`、`tools/test-matrix.json`、`package.json`；
     - `python-contracts`：`tests/test_audit_scenarios.py`、`tests/test_browser_lock.py`、`tests/audit.py`、`tests/harness.py`、`tests/scenarios/*.py`（移除原 `external: true`，环境指纹含 Python 版本）；
     - `worker`（T6.4 独立调度/收据数学契约）：`tests/t64-worker.test.mjs`、`tests/t64-worker.mjs`。
   - 其余加载共享拼接运行时的组继续使用完整非文档输入闭包，不凭文件名前缀猜测独立性。

4. **测试效率诊断（`tools/test-plan.mjs`、`docs/incremental-test-plan.md`）**
   - 每次运行输出 `diagnostics` 与一行 `TEST EFFICIENCY`：选测节约率、时间加权缓存命中率、实际执行耗时、缓存节约（估算秒数与复用组历史实测毫秒）、构建/哈希/排队等待耗时、各缓存失效原因及变化文件。
   - 参考套件由 `tools/test-matrix.json` 的 `reference` 定义（full Node 组 + 17 个浏览器短组，共 36 组/1163s 估时，不含重复 aggregate `browser` 与 `release-*`）。
   - 新增仅告警不失败的诊断：局部改动选测超过参考套件 50% 耗时（指出文件/组/规则）、未知路径触发 full+browser（指出文件并提示补 `tools/test-matrix.json`）、相同输入已有凭证却未命中（命中率 <90% 时列损坏/失败/配置原因）、runtime 闭包变化导致低命中（列出变化文件并提示核对 `cacheInputs`）、连续 10 轮可复用命中率 <30%、同请求排队超过实际执行、单飞等待超时。冷缓存、显式 full/release 不触发低跳过率告警。

5. **文档同步**
   - `README.md`、`docs/team-collaboration.md`、`docs/incremental-test-plan.md` 更新主 worktree 基线位置、缺失基线报错、quick 不得推进、共享缓存默认复用、独立 `cacheInputs` 与低效诊断说明。

## 验证结果（2027-01-01，全部短测试）

| 验证 | 结果 | 实测耗时 |
|---|---|---|
| `node tests/test-plan.mjs` | 32/32 通过（含并行 main 新增 mine/lumber/gather-speed 契约与本轮基线/缓存/诊断新契约） | 约 6.6s |
| 临时 Git 仓库连续 5 次提交累计选测 | c1..c5 各领域均被累计选中；推进后新提交只覆盖新差异，早期领域不再遗漏 | 包含在上述 6.7s |
| 基线负控（临时仓库） | 缺失基线报错且不写文件；quick/dirty/failed/HEAD 变化/分支切换/链接 worktree 均拒绝推进；主 worktree 干净 `changed` 才推进 | 包含在上述 6.7s |
| 跨 worktree 缓存命中（临时仓库，fixture 进程） | 冷执行 1 次，热命中不再执行；共享目录为 `.git/frosthold-test-cache`，基线路径在缓存外 | 子进程冷 237ms / 热 136ms；同 fixture 直接冷 126ms / 热 36ms |
| 并发相同指纹（两个子进程） | 仅执行 1 次，结果 `reused+passed`，后到者等待约 554ms | 两进程墙钟 727ms |
| 无关文件/真实依赖/损坏日志/失败凭证/环境变化 | 无关文件保持命中；`input.txt`/`run.mjs` 改动分别以 `inputs-changed` 重跑；runtime 组对 `docs/` 保持命中、对 `unrelated.js` 重跑；篡改日志、失败凭证、context 变化均不复用 | 包含在上述 6.7s |
| 真实短计划 `test-plan changed --base=origin/main` 冷缓存（临时 `--cache-dir`） | selector 6697ms、budget 405ms、python-contracts 4099ms，failed=0 | 墙钟 13186ms（运行内 `wallMs=12388ms`） |
| 同一真实短计划第二次（热缓存） | selector/python-contracts 复用，budget(`noReuse`) 实跑 395ms；时间加权缓存命中率 100%（5/5 可缓存估时秒），缓存节约历史实测 10796ms，选测节约率 99.48%，综合节约率 99.91% | 墙钟 2300ms（运行内 `wallMs=1410ms`） |

说明：估时来自矩阵秒数，命中率按估时加权；墙钟包含 Node 启动/进程与构建，均有单列。以上冷/热实测在合并最新 `origin/main`（含并行 speed 契约与场景断言修复）后的最终树上执行。最终有效验证只运行上述短契约与短计划；期间有一次在未同步最新 `origin/main` 前误用较新远端提交作 base，触发旧树上的 core（523/524，非本轮目标）并已中止后续 browser-pages，同步最新 main 后重跑短计划全部通过。未修改生产代码或 golden。

## 重点审查位置与剩余风险

- `tools/test-plan.mjs` 的 `verifyAndAdvanceBaseline`、`parseOptions`、`executeGroupWithCache`、`resultWarnings`：基线推进守卫、单飞锁和依赖范围判断集中在这里。
- `tools/test-matrix.json` 的 `reference` 与三个 `cacheInputs`：`cacheInputs` 是人工声明契约，若这些测试以后新增读取文件/脚本，必须同步更新清单，否则存在错误复用风险。runtime 组仍保守完整闭包，不会因文件名猜测放宽。
- 基线只在主 worktree `main` 上生效；本次修改提交在功能分支，未创建真实主基线文件。首次主线集成需显式 `--base=<上次集成提交> --record-base` 建立基线；之后日常 `changed` 可默认复用，主线合并用 `--base=last-verified --record-base`。
- 收据仍是本机共享目录中的本地运行记录，不是远程签名；跨机器/CI 不共享。缓存目录可按需清理（`.git/frosthold-test-cache/`），删除后只是冷启动，不会伪造通过。
- 浏览器组保持 external 不缓存；`noReuse` 的 budget 每次实跑（388ms），这是为了保留预算门禁语义；如果后续改为可缓存，需要先声明 `cacheInputs` 并核对 build/场景依赖。
- 纯文档/零选组不推进基线（保守）；`full`/`release` 强制实际执行但仍可为后续 changed 留下有效凭证；`quick` 只可复用、永不推进基线。

## 第三阶段：证据质量与正确性（2027-01-01，基于合并后的 `6411d73`）

范围仍限于测试基础设施：只合入有实测证据的契约修复，不改 `src/`、不迁移 Bazel/Nx、不自研框架、不重录 golden，未运行完整 core/browser、五年模拟或 release。

### 1. 集成基线跳跃与并发 CAS 修复（`tools/test-plan.mjs`、`tests/test-plan.mjs`）

- **问题**：已有可信基线时，`--record-base --base=<较新祖先>` 仍可通过；`verifyAndAdvanceBaseline` 只检查 `startDiff.base` 是 HEAD 祖先、旧基线是 HEAD 祖先，不要求 `startDiff.base === baselineAtStart.head`，因此存在跳过未验证提交的缺口。同时 `readBaseline → 检查 → writeBaseline` 只有单文件原子 rename，没有跨进程锁，两个推进者可能同时通过旧基线检查后先后覆盖。
- **修复**：普通推进要求显式 base 解析后等于当前可信基线 head；`parseOptions` 提前拒绝跳跃并保留只读 `--plan --base=<任意提交>`；确需重建只能 `full --base=<commit> --record-base --reset-baseline`。`verifyAndAdvanceBaseline` 在 `.test-integration/locks/` 的基线锁内重新执行分支/HEAD/tree/干净/祖先校验，并重新读取基线比较 `baselineAtStart.head`，不一致即 `main integration baseline changed concurrently`；默认等锁 5s。
- **验证**：临时 Git 仓库负控：已有基线 h0 时显式 base=h3 被 CLI 与 verify 双重拒绝；`--reset-baseline` 在 changed 被拒、在 full 下成功重建 h3；持有基线锁期间子进程推进等待，主进程先写入 h4 并释放锁后，子进程复核拒绝并发冲突且基线保持 h4。`tests/test-plan.mjs` 35/35 通过（约 8.7s 单次）。

### 2. `cacheInputs` 动态依赖审计（Open 追踪，一次性探针不提交）

- **方法**：`strace` 不可用，使用临时 `/tmp/audit-open.so`（LD_PRELOAD 记录只读 `open/openat` 绝对路径，过滤 `.git/` 与 `.test-integration/` 外的仓库路径）分别运行 selector（`node tests/test-plan.mjs`）、worker（3 条 `node tests/*.test.mjs`）与 python-contracts（2 条 Python 契约测试）；Python 用 `PYTHONPYCACHEPREFIX` 指向临时目录，避免只读旧 `__pycache__` 而漏掉源码访问。
- **观测与修正**：
  - selector 观测 4 个 tracked 文件（`tests/test-plan.mjs`、`tools/test-plan.mjs`、`tools/shared-cache.mjs`、`tools/test-matrix.json`），声明多保留 `package.json`（保守，无遗漏）。
  - python-contracts 清理缓存影响后观测 38 个源码文件（测试入口、`audit.py`、`harness.py`、`scenarios/s19..s53`），全部被现有声明覆盖；`tests/harness.py` 此前被旧 `.pyc` 遮蔽，重定向 pycache 后确认实际读取。
  - worker 观测 8 个 tracked 文件，其中 `tools/test-matrix.json` 未在 `cacheInputs` 中（worker 测试导入 `tools/test-plan.mjs` 时顶层 JSON 被加载）；已补入矩阵并在 `tests/test-plan.mjs` 契约断言，防止矩阵改动时 worker 错误复用旧凭证。
- **限制**：动态观测只证明当前命令在本次 fixture 下的读取集合，不替代保守闭包；未来测试新增读取文件仍需同步清单。探针脚本与日志不提交仓库。

### 3. 历史缺陷回放（python-contracts 有效性证据）

- 在隔离 `/tmp` 副本中把 `tests/harness.py` 回退到 `add1a9c^`（修复“等待上限/分阶段超时”之前），保留当前 `tests/test_browser_lock.py` 运行：12 个测试中 2 失败 1 错误（`TimeoutError` 缺少 `phase`、阶段文案不匹配），退出码 1，耗时约 3.5s。
- 结论：python-contracts 的浏览器锁契约能捕获该历史回归；未运行完整 core/browser，也不宣称全矩阵漏检率为 0。

### 4. 剩余风险

- 基线锁只保护 `verifyAndAdvanceBaseline` 的检查+写入；测试执行本身无锁（且不应持锁跑长测试），并发推进者会在写前复核阶段被拒绝，属于安全失败。
- `--reset-baseline` 仍要求 `startDiff.base` 和旧基线都是 HEAD 祖先，只放宽“必须等于旧基线 head”，并且强制 full 实跑；若未来需要跨无关历史重建，需另行设计。
- 动态审计未覆盖环境变量、Python/Node 版本之外的外部工具版本；runtime 指纹继续覆盖 Node/Python 版本，缓存仍为本机记录而非远程签名。
