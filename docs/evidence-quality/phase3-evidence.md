# 测试治理第三阶段：证据质量（2027-01-01，基线 148fd07）

本阶段不新增缓存功能、统计字段、测试组或测试数量；不迁移 Bazel/Nx，不自研性质/变异/调度框架，不改单 HTML 共享运行时架构，不重录 golden。所有改动只基于下面的实测证据。

## 1. 动态 cacheInputs 读取审计（补跑，覆盖 cpu-budget-exec）

方法：只读 LD_PRELOAD 探针拦截 `open/open64/openat/openat64`，解析 `/proc/self/fd/<dirfd>` 与 cwd 得到绝对路径，将读取文件与 `tools/test-matrix.json` 对应组的 `cacheInputs` 声明做差集。探针源码：`docs/evidence-quality/audit-open.c`。动态观测只作为证据，不替代保守闭包。

注意点：
- 第一版探针按仓库根解析相对路径，误报 7 个未声明文件；改用 dirfd+cwd 解析后全部清零。
- Python 若复用旧 `PYTHONPYCACHEPREFIX` 下的 pyc 会不读源码，审计前清空 `/tmp/audit-pycache`。
- selector 组运行时不能设置 `FROSTHOLD_SHARED_CACHE`/`FROSTHOLD_TEST_CACHE_DIR`，否则 `tests/test-plan.mjs` 里默认路径断言会失败。

结果（均为 tracked 文件）：

| 组 | 观测读取 | 声明 | 未声明 |
| --- | ---: | ---: | ---: |
| selector | 5 | 6（含保守多声明的 `package.json`） | 0 |
| worker | 9 | 9（含 `tools/cpu-budget-exec.mjs`、`tools/shared-cache.mjs`、`tools/test-plan.mjs`、`tools/test-matrix.json`） | 0 |
| python-contracts | 38 | 38 | 0 |

结论：三组 scoped `cacheInputs` 与观测读取一致，无漏声明。它只证明本次运行读到的文件集合，不证明不存在运行时分支才读取的文件。

## 2. 历史提交文件级回放（400 commits 窗口）

从 `git log -n 400` 提取同时改 `src/*.js` 和测试文件的提交 136 个；用当前 `select(files, 'changed')` 判定选中组是否覆盖被改测试文件所属组命令。结果：136/136 被选中覆盖，文件级漏检 0。局限：只做文件级映射，且测试文件→组映射按组命令直接出现的路径建立，未包含被测试 import 的契约文件（例如 `tests/ui-copy-contract.mjs` 被 `tests/core.mjs` 导入）；定向变异补上了这一盲区。

## 3. 定向变异（先负控、后确认）

变异都在独立 worktree `/home/user/frosthold/_worktrees/evidence-quality` 上临时施加，运行后 `git checkout --` 还原。每次先看 `node tools/test-plan.mjs changed --base=HEAD --plan` 选中的组，再运行这些组，最后单独跑 `node tests/core.mjs` 确认捕获断言。

### 3.1 存活变异（不是缺陷，记录负控设计教训）
把 `src/17-causal-ledger.js` 的 `food_low` 明细 `口粮 ${ev.food}（低于 ...）` 改成 `口粮${ev.food}（低于 ...）`（去掉空格）。选测组与 full core 都通过：契约对 `口粮 19.9` 的包含检查不要求空格，该变异本来就不违反契约。

### 3.2 确认漏检 1：`src/17-causal-ledger.js` 年账文案被四舍五入
变异：`detail:ev=>\`口粮 \${Math.round(ev.food)}（低于 \${P2_LEDGER_LOW_FOOD}）\``（19.9 显示为 20）。
- 选测：`budget`、`challenge-contract`、`architecture-isolation`、`browser-guidance`；`core` 在 skipped。
- 选中组全部通过（`failed: 0`）。
- `node tests/core.mjs`：`CORE SUMMARY: 522/524 passed`，失败 T12.3l 与 T12.3m（`detail:"口粮 20（低于 20）"`）。
- 结论：选测矩阵规则 `^src/(17-|17b-|48-|51-|52-)` 漏掉唯一捕获该文案契约的 `core`。

### 3.3 确认漏检 2：`src/33-build-advice.js` 任务 HUD 标题文案
变异：`<b data-build-guide="1">💡 发展建议</b>` → `💡 建议`。
- 选测：`budget`、`api`、`snapshot`、`site`、`fields`、`browser-build`、`browser-roads`（预估 178s）；`core` 在 skipped。
- 选中 7 组全部通过（`failed: 0`）。
- `node tests/core.mjs`：`CORE SUMMARY: 523/524 passed`，失败 T12.3m（`freshMatches:false`）。
- 结论：规则 `^src/(33-|40-)` 漏掉 `core`；同时 `tests/scenarios/s33_build_sequence.py`、`s34_stage_warn.py` 也断言该文案，但它们映射的 `browser-pages` 同样不在该规则内（未单独跑负控，仅记为风险）。

### 3.4 确认漏检 3：契约真值文件 `tests/ui-copy-contract.mjs` 自身被改
变异：`taskHudShortageWood15` 中 `还差 15` → `还差 16`。
- 选测：`challenge-contract`、`architecture-isolation`、`browser-hud`、`browser-guidance`（预估 82s，实际 88.5s）；`core` 在 skipped。
- 选中 4 组全部通过（`failed: 0`）。
- `node tests/core.mjs`：`CORE SUMMARY: 523/524 passed`，失败 T12.3m。
- 结论：规则 `^tests/ui-copy-contract\.mjs$` 漏掉读取该真值的 `core`。

### 3.5 确认漏检 4：`src/70-pages.js` 总览存粮告警文案
变异：总览告警 `⚠ 存粮告急：当前存粮` → `⚠ 口粮紧张：当前存粮`。
- 选测：`budget`、`browser-pages`、`browser-guidance`、`browser-controls`、`browser-world`（预估 212s）；`browser-hud` 与 `core` 在 skipped。
- 选中 5 组全部通过（`failed: 0`，实际 182.6s）。
- 直接运行 `python3 tests/audit.py frosthold-threejs.html s13 s18 s19 s30`（browser-hud 组命令）：`SUMMARY: 33/35 passed; 2 failed (26.6s)`，失败 S30.3 与 S30.5b（`.overview-alert-food` 文案不含“存粮告急”）。
- 结论：规则 `^src/70-pages\.js$` 漏掉 `browser-hud`。

## 4. 修复（只把已有组加入既有规则，不新增组/测试/字段）

`tools/test-matrix.json`：
- `^src/(17-|17b-|48-|51-|52-)` 的 groups 增加 `core`；
- `^src/(33-|40-)` 的 groups 增加 `core`；
- `^tests/ui-copy-contract\.mjs$` 的 groups 增加 `core`；
- `^src/70-pages\.js$` 的 groups 增加 `browser-hud`（本机实测 browser-hud 约 26.6s，矩阵预估 28s）；同步更新 `tests/test-plan.mjs` 的既有“细粒度浏览器分组”预期表（70-pages 必须含 `browser-hud`，时长上限 220→240s），未新增测试用例。

验证：`select(['src/17-causal-ledger.js'])`、`select(['src/33-build-advice.js'])`、`select(['tests/ui-copy-contract.mjs'])` 均包含 `core`，`select(['src/70-pages.js'])` 包含 `browser-hud`；`node tests/test-plan.mjs` 37/37 通过，`node tests/budget.mjs` 3/3 hard gates 通过。

代价：改到前三类路径时选测会多跑 `core`（本机实测 108–166s，矩阵预估 170s），例如 `src/33-*` 预估从 178s 变为约 348s；改 `src/70-pages.js` 预估从 212s 变为约 240s。这是用更多默认时长换正确性，未新增缓存或分组来规避。

## 5. fast-check 小而真实的性质/对拍实验

工具：fast-check 5.0.1 临时安装在 `/tmp/fc-probe`（仓库 `package.json` 未加任何依赖）。脚本：`docs/evidence-quality/fast-check-properties.mjs`。

```
mkdir -p /tmp/fc-probe && (cd /tmp/fc-probe && npm init -y && npm i fast-check)
cd <repo>
FAST_CHECK_MODULE=/tmp/fc-probe/node_modules/fast-check/lib/fast-check.js \
FROSTHOLD_REPO=$PWD node docs/evidence-quality/fast-check-properties.mjs
```

结果：`11 properties x 300 runs (seed 20270101)` 全部通过。覆盖：
1. `select` 确定性、无重复、保持矩阵 group 顺序、id 均存在；
2. `select` 对文件集合单调（增加改动文件不会丢组）；
3. `select` 与按 `test-matrix.json` 独立写的 oracle 对拍一致（含 unknown/conservative 行为）；
4. 绝对路径/含 `..` 等非法路径必入 unknown 并强制 `full`+`browser`；
5. `quick` 模式等于矩阵 quick 列表；
6. `fingerprint` 对相同输入确定、对输入字典或命令变更敏感；
7. 合成合法 receipt 被 `checkReuse` 接受（`reused`）；
8. 20 种 receipt 篡改（schema/status/fingerprint/inputAfter/results/argv/log 名/日志内容/日期/输入变化等）全部被拒；
9. `external`/`noReuse` 永不复用；
10. `resultOK` 拒绝注入 `FAIL/SKIP/ERROR` 行与非零退出码；
11. `resultOK` 拒绝空/纯空白输出。

## 6. 未见效/未解决风险

- `^src/(33-|40-)` 仍未命中 `browser-pages`（`s33`/`s34` 同时有 HUD 文案与 DOM 指针/点击可用性断言）：HUD 标题文案变异已被新补的 `core` 捕获（`select(['src/33-build-advice.js'])` 含 `core`），但 `s33`/`s34` 里仅由 `browser-pages` 覆盖的 DOM 交互断言是否会被其他选中组漏掉，尚未做负控。
- 历史回放仍是文件级，不代表行为级零漏检；同类 UI 文案/契约真值编辑可能还有未发现规则缺口。
- 三处 `core` 补入显著抬高默认选测时长；若后续要降成本，需要另行实验（例如已有 core 子集能力），本轮按“不堆新规则/分组”未做。
- 动态 LD_PRELOAD 观测依赖 Linux；审计用的 `/tmp/audit-open.so`、缓存与日志为一次性产物，未入库（探针源码已存档）。
- fast-check 脚本依赖外部 `/tmp/fc-probe` 安装，未接入 CI，也不应作为仓库依赖变更。
