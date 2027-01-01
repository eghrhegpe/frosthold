# 增量选测与证据复用（V1）

`npm test` 默认改为 `test-plan quick` 快速入口；完整 core 保留为 `npm run test:core`，所有原测试入口、断言、样本、场景与 golden 不变。新增/调整：

| 入口 | 意图 |
|---|---|
| `npm run test:changed -- --base=HEAD~1 --plan` | 只列实际 Git 差异、选择/跳过理由、执行命令、风险维度及预计成本，**计划不是测试通过** |
| `npm run test:changed -- --base=HEAD` | 当前工作树/任务相关选择；changed/quick 默认复用有效凭证，`--no-reuse` 强制实跑；可按需要指定 `--base=` |
| `npm run test:changed -- --base=last-verified --record-base` | 合并阶段在**主 worktree、分支 main** 上用主集成基线累计选测；缺失基线报错不回退；仅干净树、全部通过、测试前后 HEAD/树/祖先关系不变且非 quick 时推进 `.test-integration/main-baseline.json` |
| `npm run test:quick` | 选择器、预算、新局、独立经济、真实劳动/快照对账、挑战契约短闭环；可复用，但**不得**推进集成基线 |
| `npm run test:full` | 完整 core（原样并行 T6.4）及独立经济/物料长期、存档、快照、工地、岗位/生态/兼容测试；强制实际执行 |
| `npm run test:release` | full 再加 1/5/10 年原生自由/挑战配对长期、真实零库存首工具路线及完整浏览器验收；禁止隐式使用旧证据；强制实际执行 |

`tools/test-matrix.json` 是文件/业务域到现有命令的保守映射，不是第二个模拟器或推断出每个子测试独立的依赖图谱。浏览器场景按功能域拆成 `browser-hud`、`browser-pages`、`browser-farm`、`browser-guidance`、`browser-build`、`browser-build-area`、`browser-roads`、`browser-mobile`、`browser-management`、`browser-controls`、`browser-production`、`browser-food`、`browser-market`、`browser-save`、`browser-runtime`、`browser-geometry`、`browser-smoke` 短组（单组通常 15–65 秒），只有共享运行时/未知路径/显式 release 才触发完整 `browser`。地图种子、年份、策略、自由/挑战、原档/快照、负控、浏览器设备是独立覆盖维度；运行既有测试命令本身保存原参数。默认正式发布仍使用实际完整 1/5/10 年 seed12345 配对与核心的 3/11/19 五年挑战、随机 seed 和多世界尺寸，不把一个 seed、短窗或一次通过广播成其它维度。新增完整维度须显式添加命令组。共享初始化/调度/拼接、配置/映射改变、未知新文件、无效或不完整 Git 差异扩大到 full（可能影响 UI 时加 browser）；删除和改名保留旧新两个路径。纯文档变动没有玩法通过的隐含声明。按业务域分组而不移动源文件；当前共享 JS 作用域不允许以片段隔离推断全局安全。

## 收据与失效

选测负责选择要实际验证的风险；未选择的组标记为 not selected，不算 pass。共享测试 oracle 的确证反向消费者用规则 `deferGroups` 标明：普通 changed 先执行相关短消费者（balance → economy-quick/rules，含原先漏登的 house-upgrade；accounting → economy-quick/labor-ledger），受影响的 core/EC 长组另列 `pending-formal-gate`（包含路径、要求的 full/release 阶段与估时），不算已验证、缓存命中或成功收据；等价 oracle 继续执行原 core T59，并明确配对 1/5/10 年仍待 release。已选组不会重复列为 pending；full/release 按原命令重新执行全部正式测试，不复用旧收据。长组实际依赖哈希仍包含这些 oracle，字节变化使旧键失效。收据/日志/锁/历史统计共享存放在 Git 公共目录 `.git/frosthold-test-cache/`（不入 Git），因此多个 worktree 只要输入指纹一致即可互相复用；changed/quick 默认复用，`--no-reuse`、full、release 强制实际执行。集成基线**不**放在共享缓存，只存主 worktree 的 `.test-integration/main-baseline.json`，普通 worktree 只读、不能推进。预算组（`noReuse`）与外部浏览器组每次实际执行，不计算哈希也不写缓存凭证。

收据记录实际命令、种子/年份/模式范围、执行源提交/树/dirty/变化路径、依赖输入 SHA256、运行环境/配置指纹（含 Python 版本）、执行时间与退出码、日志及其 SHA256。共享拼接运行时的测试仍保守使用完整非文档输入闭包；只有经代码核对并显式声明 `cacheInputs` 的组（当前 `selector`、`python-contracts`、独立 `worker` t64 契约）才按声明文件集计算指纹。`tests/test-matrix.json` 的 `reference` 定义参考套件（full 全部 Node 组 + 17 个浏览器短组，不含重复 aggregate browser 与 release-*），用于时间加权诊断。

只有完整实际成功、当前命令/范围/平台/输入一致、执行前后输入不变、输出存在且没有失败/跳过、实际日志 SHA 与记录一致才复用，显示 originalHead 及当时耗时；缺失/损坏/旧 schema 或最新运行失败会重新运行。A→B→A 时直接读取当前指纹的唯一精确路径，其他指纹更晚的 mtime 仅用于缺失时诊断，不能阻挡或代替精确凭证。同一指纹的最新失败使先前绿收据失效；精确凭证损坏亦不得退回其他凭证。收据是本地可信运行记录而非远程签名凭证。失效原因按 `inputs-changed`（列出变化文件）、`previous-failed`、`log-hash-mismatch`、`fingerprint-mismatch` 等记录。相同指纹的并发请求通过 `.git/frosthold-test-cache/locks/<fingerprint>.lock` 单飞合并，获得者再次检查收据，后到者复用其结果；复用前重新验证输入指纹，若读取日志或等待执行权期间输入变化则拒绝原计划，不写错指纹凭证；凭证写入使用 PID+随机后缀临时文件原子 rename。Audit 的 `SUMMARY` 必须非空且零失败，不能依赖其退出0；longrun 必须实际输出完整 1/5/10 年且配对守恒通过，不能接受空 `every([])`。浏览器不能启动时如实失败，不能被空结果冒充。

## 测试效率诊断

每次 `plan`/实际运行输出计划与实测指标（`diagnostics` + `TEST EFFICIENCY`）：

- 选测节约率 `1 - 选测估时 / 参考套件估时`（估时来自矩阵秒数，实测墙钟单列）；
- 可缓存部分时间加权命中率 `复用估时 / (复用估时 + 实际执行可缓存估时)`（`noReuse`/external 不计入分母；`--no-reuse`/full/release 为 null）；
- 实际执行耗时、缓存节约估时、构建/哈希/门锁等待耗时、各缓存失效原因与变化文件；
- 警告只诊断不使测试失败：局部改动选测超过参考套件 50% 耗时（除非属于共享运行时保守规则）、未知路径触发 full+browser（指出文件与 matrix 规则）、相同输入已有凭证却未命中（<90% 时列出损坏/失败/配置原因）、runtime 闭包变化导致低命中（列出文件并建议核对 `cacheInputs`）、连续 10 轮增量可复用命中率 <30%、同请求排队等待超过实际执行、单飞等待超时。冷缓存与显式 full/release 不触发低跳过率警告。

## 浏览器锁与并行合并流程

若同一次计划已经必须运行完整 `browser`，只有同一 `audit.py`、同一 HTML、没有独立配置或其它命令的外部子组才合并。计划将这些子组标成 `coveredBy: browser`，不单独声明通过；完整审计仍遍历实际场景注册表，并对合并场景逐个要求非空成功结果（`AUDIT REQUIRED`），缺失、无断言或失败都不会通过。未触发完整浏览器时保留原短组；显式 full/release 的实际门禁不减。比如未知源文件和 HUD 同改时，省一次浏览器启动和 s13/s18/s19/s30 四个重复场景，28 秒是该组矩阵估时，不是实测加速。

`tests/harness.py` 使用 `.git/frosthold-browser.lock` 与同目录 `.queue/*.ticket`：等待者先登记时间戳票，仅队首尝试持锁，短探针无法反复插队；等待分两阶段计时（排队等待、等待当前持有者释放），默认各最多 300 秒，超时会带 `phase`、排队位置、持有者、已等时长。等待者超时/退出会清理自己的票，持有者崩溃后下个等待者会确认 PID 已死并破锁。

分支日常：`npm run test:changed -- --base=origin/main`（默认复用）；合并：在主 worktree `main` 上跑累计 `--base=last-verified --record-base`，对多个分支影响的测试组按 id 去重；凭证只在输入指纹完全一致时复用，且外部浏览器组从不复用；干净树全部通过、HEAD/树/祖先关系复核后才推进基线，避免连续合并遗漏早期提交。缺少基线时 `--base=last-verified` 直接报错，不静默回退 `HEAD~1`。已有基线时显式 base 必须等于可信基线 head（防止跳过未验证提交）；确需重建用 `full --base=<commit> --record-base --reset-baseline`；推进在基线锁内重新读取并 CAS 校验，多个进程同时推进只有一个成功。

## 已验证及成本（历史与本次实测分开）

早期 V1 固定历史路径+真实临时 Git 项目负控 16/16，覆盖零赠料、独立经济石源、buildArea 失败优先级、道路回档、UI/纯文档、多场景、未知、重命名、未攒齐证据、失败/截断/损坏/配置与种子变化。实际最终冷 quick：selector 0.337s、budget 0.601s、zero-start 1.412s、economic quick 3.109s、labor-ledger 3.043s、challenge 1.446s，含构建约 10.242s（6组全部实际通过；非全量的性能替代）。此前 `5e9d6eb` 上的零启动候选完整 core 523/523、421 boot 217.827s；`0e70b0d` 的经济五年守恒 36/36、74.57s（旧合同），两者只是不同范围/版本的参考，不是 V1 当前完整重跑或同一测试集合的加速比。`--plan` 的耗时是保守估值，运行展示真实墙钟；不冒称测得子进程峰值内存，后续可独立画像。当前轮未执行新 full/release/真实浏览器，发布前必须执行正式入口。2027-01-01 本轮矩阵拆分、锁超时和合并基线实测见 `docs/test-infra-convergence.md`；共享缓存、主基线契约与诊断第二阶段见 `docs/test-cache-baseline-convergence.md`；均仅运行短组，未重跑全量 core/browser/release。

## 场景辅助复用约定（测试收敛）

新增浏览器/CLI 场景时先复用 `tests/audit.py` 的模块级辅助，避免再复制一份 CLI 调用、存档重放或 UI 定位代码：

- CLI 与等价比较：`cli_run`、`cli_json`、`stable_json`、`json_value_diff`、`capture_browser_state`、`normalize_saved`、`cli_replay_save`；
- 建造/耕地真实 UI：`choose_build_card`、`project_tile`、`visible_sites`、`visible_site`、`install_api_call_log`、`api_call_log`、`placement_state`。

`tests/scenarios/s37`（CLI 投影）、`s38`/`s40`（管理控件）、`s42`/`s43`/`s44`（buildArea 放置与预览）已统一使用这些辅助；场景文件只保留自己的操作序列、断言和证据。`tests/game-api.mjs` 内部同样集中了 `runCli`、`directSiteCount`、`findSpacedSites`、`unlockTestWorld`、`assertSameGameState`，新增 API 回归时不再复制选址扫描、解锁和完整状态比较。共享辅助不改变任何断言阈值或检查编号；场景独有的移动端 touch、检查面板操作仍留在各自场景。
