# 研究资产整理与知识索引（2027-01-02）

范围：只整理研究知识的表达、索引与原始证据存储；**不开展新经济实验、不改生产规则/平衡参数/golden**。起点基线 `e4af4dea50fa77b520bde40ea868de9f505d2257`；提交前合并上游 `25bb3ec53ae939481355c62b9d27d2c5a79c249b`（并行性能/测试清理），最终体积对比以 `25bb3ec` 为整理前基线。

## 结论先行

1. 建立 **L0 [research-current.md](research-current.md)**（15,945 字节、94 行）与 **L1 [research-index.json](research-index.json)**（39 条实验/实现/审计记录，含完整提交、输入输出 SHA-256、状态与替代关系；合并上游后补入 P2b/P6b，收尾补入 P1/P4/P5/P6），并加轻量校验工具 `tools/research-index-check.mjs`。
2. **只归档无代码读取者的历史大 JSON**：18 个文件由 49,860,769 字节压到 3,568,408 字节，净省 **46,292,361 字节（原始 18 个文件的 92.8%）**；总跟踪体积 **102.50 → 58.43 MiB（−44.07 MiB，约 −43.0%；起点 e4af4de 时 99.03 MiB，上游新增约 3.47 MiB）**。关键合法存档、测试夹具、`summary.json` 保持明文可读。
3. 未发现阻塞级重复代码/重复动态模拟；`dedupe-scan` 给出 `blocking=0, review=7`（均为既有 mine/woodcutter 等同类测试标题/正文相似，非重复运行证据）。`quick` 仍是 23 组 49 条命令（约 105 秒估算），历史长周期研究未进 quick；本轮没有新增任何 quick 测试。
4. 重复事实源只做“新文档不复制大表、旧报告保留证据原文”的收敛：新 L0 只写结论/边界并链接证据；新增/修改的 README 与脚本指向 `summary`/raw，不再另抄一份年度数字。

## 一、整理前后文件体积

统计 `git ls-files` 跟踪文件，不含 `.git` 与未跟踪构建产物；整理后数字包含本轮新增的 L0/L1、校验工具与本报告。

| 范围 | 整理前文件数 / 体积 | 整理后文件数 / 体积 | 变化 |
| --- | ---: | ---: | ---: |
| 总计 | 1,343 / 102.50 MiB | 1,347 / 58.43 MiB | **−44.07 MiB（−43.0%）** |
| `docs/` | 218 / 4.12 MiB | 221 / 4.19 MiB | +3 文件，+0.07 MiB（当前知识 + 索引 + 本报告） |
| `experiments/` | 727 / 77.03 MiB | 727 / 32.88 MiB | −44.15 MiB |
| └ `experiments/fixtures/` | 479 / 71.91 MiB | 479 / 27.76 MiB | −44.15 MiB |
| `tests/` | 189 / 10.12 MiB | 189 / 10.12 MiB | 不变 |
| `tools/` | 18 / 0.26 MiB | 19 / 0.27 MiB | +校验工具 |
| `src/` | 93 / 1.10 MiB | 93 / 1.10 MiB | 不变（生产规则未改） |

> 本表为整理提交基于 `25bb3ec` 的对比；此后主线继续新增性能研究（如 `58ad376` 的 P-AB/B/C 夹具与报告），会使当前跟踪体积继续变化，但不改变 18 个归档文件的 46,292,361 字节净节省。

### 新增知识资产长度

| 文件 | 大小 | 说明 |
| --- | ---: | --- |
| `docs/research-current.md` | 15,945 B / 94 行 | 当前结论、适用边界、未解决问题；只写结论不搬大表 |
| `docs/research-index.json` | 44,712 B / 1,163 行 | 35 条记录：35 个提交、16 个输入哈希、25 个输出哈希；机器可读，按需查单条 |
| `tools/research-index-check.mjs` | 3,984 B / 85 行 | 校验路径、SHA-256、提交存在性、`supersedes`/`supersededBy` 对称性 |

日常推荐阅读顺序：`AGENTS.md` → `docs/research-current.md` → 相关 `src/`/`tests/`；做机制研究时再查 `docs/research-index.json` 的对应条目 → 实验 README/报告 → 脚本或解压 `.json.gz`。`docs/` 其余 200+ 份历史报告不默认加载。

## 二、gzip 迁移与读取者检查

迁移规则：只压**无代码读取者、非关键存档/夹具**的完整原始 JSON；统一 `gzip -9`，保留原相对路径并加 `.gz`；文档链接改为 `.gz`；生成脚本支持 `--out=*.gz` 时自动 gzip，避免重跑再生成未压缩副本。原有 5 个 `.json.gz` 保留，本轮新增 18 个，共 23 个跟踪 `.json.gz`。

| 文件（`experiments/fixtures/` 下） | 压缩前 | 压缩后 | 比例 |
| --- | ---: | ---: | ---: |
| `perf-p2-2027-01-02/s8-4e9e7e8-default.json.gz` | 10,623,248 | 1,017,895 | 9.6% |
| `perf-p2-2027-01-02/s8-d46d898-default.json.gz` | 10,623,209 | 1,017,997 | 9.6% |
| `tool-investment-32/results-industrial-warehouse-720s.json.gz` | 3,316,142 | 104,209 | 3.1% |
| `perf-p6-2027-01-02/matrix-key-rounds3.json.gz` | 3,206,106 | 270,779 | 8.4% |
| `tool-investment-32/results-1440s.json.gz` | 2,890,868 | 80,897 | 2.8% |
| `perf-r6-2027-01-02/matrix-final.json.gz` | 2,827,834 | 212,187 | 7.5% |
| `perf-r6-2027-01-02/matrix.json.gz` | 2,812,900 | 204,482 | 7.3% |
| `tool-investment-32/results-low-tool-720s.json.gz` | 2,204,087 | 65,075 | 3.0% |
| `tool-investment-32/results-spatial-720s.json.gz` | 1,894,999 | 54,984 | 2.9% |
| `perf-p2-2027-01-02/steady-500-default.json.gz` | 1,768,542 | 124,595 | 7.0% |
| `tool-investment-32/results-720s.json.gz` | 1,456,961 | 42,300 | 2.9% |
| `tool-investment-32/results-warehouse-proto-720s.json.gz` | 1,396,468 | 37,891 | 2.7% |
| `perf-p2-2027-01-02/s8-4e9e7e8-r5off.json.gz` | 1,168,217 | 79,576 | 6.8% |
| `perf-p2-2027-01-02/s8-071e26d-default.json.gz` | 1,158,013 | 79,512 | 6.9% |
| `perf-p6-2027-01-02/matrix.smoke-rounds3.json.gz` | 924,565 | 94,634 | 10.2% |
| `tool-investment-32/results-360s.json.gz` | 741,972 | 23,186 | 3.1% |
| `perf-p5-2027-01-02/summary.json.gz` | 500,928 | 29,415 | 5.9% |
| `food-growth-50/food-growth-50-raw.json.gz` | 345,710 | 28,794 | 8.3% |
| **合计 18 个** | **49,860,769** | **3,568,408** | **7.2%** |

读取者/脚本核对：

- 18 个文件的均无 `tests/` 或工具代码直接按完整路径读取；`matrix.json`、`results-industrial-warehouse-720s.json` 等只作为实验生成脚本的默认/示例输出路径出现，已同步支持 `.gz`。
- 已加 gzip 写出：`experiments/food-growth-50/food-growth-50-experiment.mjs`、`experiments/perf/r6-fixture-lib.mjs`（`writeJson`）、`experiments/perf/acceptance-matrix.mjs` 默认矩阵输出、`experiments/tool-investment-32.mjs`、`experiments/tool-spatial-32.mjs`、`experiments/tool-warehouse-proto-32.mjs`、`experiments/industrial-warehouse-economics.mjs`。所有相关脚本 `node --check` 通过，`writeJson` gz 往返读取通过。
- 未迁移（保持明文）：关键合法存档（`pop50-*.json`、`pop25-legal-save-3240.json`、`pop29-g2-*.json`、`warehouse-fixture-seed77-12y.json`、`f3-mid719-32.json`、`experiments/harness/snapshots/*.json`）、测试夹具（`industry-economics/scenarios.json`、`tool-demand/results.json`、`tool-production-ladder/*.json` 等有代码读取者的文件）及所有 `summary`/报告引用的可读小 JSON。只压了 18 个最大且无读取者的历史 raw，避免为压缩改测试夹具接口。
- 文档中的机器日志（`.log`）保留当时原文，未回写旧的 `.json` 名称；`.md` 报告与 README 的链接已改为 `.json.gz`。全部 23 个跟踪 `.json.gz`均可 `gzip` 解压并解析为合法 JSON。

## 三、重复内容与测试重复启动审计

- **精确重复内容**：按 SHA-256 扫描，当前剩余 7 组重复文件、涉及 16 个文件、浪费 288,089 字节；主要在 perf 分析/总结同名副本、`tool-tau9-legal` 结果副本与 r10 采样日志副本。它们有独立路径/日志语义，本轮不删除，避免破坏历史脚本的复现路径。
- **近似文本**：`docs/*.md` 184 篇做 8-gram Jaccard 扫描无 >=0.35 的全文近似；数字重复主要出现在“报告叙事 + 汇总表 + 原始数据”，本轮通过新 L0 不复制数字表、实验 README 指向 raw/summary 收敛，历史报告保留原文作为证据。
- **测试代码去重扫描**：`node tools/dedupe-scan.mjs` → `blocking=0, review=7`；7 条 review 为 `mine-speed.mjs` 与 `woodcutter-speed.mjs` 的 4 条同名/近同名断言（机制对称，属刻意并列）以及 `verify_people_r5.mjs`/`verify_school_r4.mjs` 的 1 条相同标题/正文提示。未改测试，避免把对称回归强行合并成共享夹具遮蔽职业差异。
### 本轮验证结果

- `node tools/research-index-check.mjs`：`RESEARCH-INDEX CHECK OK entries=39 commits=39 inputs=17 outputs=43 warnings=0`；负控验证了缺失 `codeCommit`、绝对路径、`..` 越界路径与 `supersedes` 循环均会被拒绝。
- `node tests/test-plan.mjs quick`：`TEST PLAN CONTRACTS 67/67 passed`（测试计划契约，不是完整套件）。
- `node tools/test-plan.mjs quick`：收尾修复后 **23/23 组全部通过**（exit 0）；`node tests/test-plan.mjs quick`：`67/67 passed`。收尾前合并上游 `25bb3ec` 时 quick 仅 `target-projection` 失败：其差异只有 `state.world.terrainVersion`（旧 P30 快照缺字段，恢复逻辑按 version 1 处理；夹具摘要 `09a0e7dc` 不变）；在快照比较中按 `savedTerrainVersion` 规范化旧格式缺省值后，`tests/production-target-projection.mjs` TP1–TP3 全部恢复（`TARGET-PROJECTION 3/3`），显式 `terrainVersion=2` 仍被 `worldMismatch` 拒绝。`tests/snapshot.mjs` 的 SN4/SN9 后续定向定位为夹具前提失效（25 秒后在途木材已送完；旧固定坐标与零库存前提不再可建），已保留原断言语义，改为动态捕捉在途施工时刻并从当前合法站点选 house、补齐测试资源夹具；`tests/snapshot.mjs` 11/11 通过。
- 7 个改动/新增实验写出脚本 `node --check` 通过；`r6-fixture-lib.writeJson` gzip 写出/解压往返测试通过；全部 23 个跟踪 `.json.gz`可解压并解析为合法 JSON；`git diff --check` 无空白错误。

- **动态模拟重复启动审计**：
  - `node tools/test-plan.mjs quick --plan`：23 组 49 条命令，估算 105 秒；日常机制/契约回归。含少量有界专项辅助命令（`stone-road-strategy-experiment`、`d-logistics-batch-experiment --seeds=77 --years=1 --modes=l0` 冒烟）；原 `access-point-selftest` 原型自测已由上游测试清理移除，正式入口覆盖在 `tests/building-access.mjs`。
  - `full` 比 `quick` 多 12 组：`api`、`arena`、`core`、`economy-full`、`fields`、`material-full`、`persistence`、`python-contracts`、`rules`、`site`、`snapshot`、`worker`。
  - `quick` 的 `challenge-contract` 显式跑 `tests/core.mjs --lesson30`；`full` 的 `core` 默认入口不会重复跑 `--lesson30`（`tests/core.mjs` 默认仅跑常规用例），未发现同一次运行中同一长模拟被重复启动。
  - 历史长周期研究（50 人增长、性能矩阵、森林 5–10 年、人口 20→30）不在 quick；本轮没有把研究索引或任何历史研究加入测试计划。索引校验命令为手动 `node tools/research-index-check.mjs`。

## 四、实验索引与复用清单

`docs/research-index.json` 共 39 条：`production` 5 条、`validated` 14 条、`conditional` 11 条、`negative` 5 条、`unresolved` 1 条、`superseded` 3 条（按条目状态字段精确分类，见 JSON）。索引记录类型、范围、代码/输入/结果提交、报告、脚本、输入输出哈希、关键结论、未解决项与 `supersedes`/`supersededBy`；`research-index-check` 当前通过：`entries=39 commits=39 inputs=17 outputs=43 warnings=0`。

优先复用的合法存档与证据：

| 复用对象 | 用途 | 注意 |
| --- | --- | --- |
| `experiments/fixtures/food-growth-50/saves/pop50-stable-3y-save-t6480.json` | 真实 53 人合法稳定村庄；50→100、供热/石料/仓储后续基准 | 53 是当前床位；22×22 有空间但 100 人需 36×36 另证 |
| `.../saves/pop50-reached-save-t5280.json` | 达到 50 事件（t=5280）时存档；住房/接纳/稳定条件核对 | 与稳定期末存档同轨，不要混作起点 |
| `.../pop29-g2-legacy-save-4320.json` | 旧 G2 29 人合法存档；历史诊断和增长起点 | 来自旧 `0a63acc`，最新主干重放同动作数值已不同 |
| `experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json` | 25 人合法中期档；G0/G1/G2/G3 与燃料门禁基准 | 旧材料/旧版本起点；跨版本先核对即时状态 |
| `experiments/fixtures/warehouse-fixture-seed77-12y.json` | 32 人合法中期档；工业堆场、工具投资/空间、仓储敏感性、劳动匹配共用 | 单 seed 快照，不外推全局 |
| `experiments/fixtures/wilderness/f3-mid719-32.json` | 32 人 F3 合法档；区域消费、道路 ROI、仓库 F4 对照 | 单快照/240 秒等短窗证据 |
| `experiments/fixtures/food-growth-50/{food-growth-50-raw.json.gz,food-growth-50-raw-summary.json}` | 复算 50 人年度指标与施工/劳动账 | 概览读 summary，复核才解压 raw |
| `experiments/fixtures/food-expansion/food-expansion-3y.json.gz` | G0–G3 三年对照与劳动/森林证据 | 与 50 人实验口径不同，勿混表 |
| `experiments/fixtures/tool-investment-32/*.json.gz` | 32 人工具产业/空间/仓库合法对照 | T4 原型数据已被固定版重跑区分，旧 `tool-warehouse-proto-32.md` 数值作废 |
| `experiments/fixtures/perf-*/**` 的矩阵与原始 gz | 性能回归对照与验收证据 | 不是规则平衡证据；与具体 commit/夹具绑定 |

## 五、限制与后续

- 本轮只压了 18 个“最大且无代码读取者”的 raw，仍有 >100KB 的有读者夹具/原始 JSON（如 `fishery-land-economy.json`、`industry-economics/scenarios.json`、`harness/snapshots`、`perf-p6/runs/*`）未压，避免改测试/脚本读接口；若要继续压缩，先逐文件加兼容读取器再批量迁移。
- 历史报告叙事中的数字未逐篇重写；它们仍是有日期的证据快照，冲突时以 `research-index.json` 的 `status`/`supersededBy`、对应 `summary`/raw 与当前 `src/` 为准。
- 未对 39 条索引之外的所有旧实验补建记录；索引只收当前有决策价值/被 L0 引用的实验与正式实现，旧废弃实验留在 `docs/` 与 `experiments/` 供追溯。
- 测试重复扫描是启发式文本扫描，不是完整 JS 覆盖率；已人工核对 quick 计划与 `core --lesson30` 入口，未执行 full/release 全量；本轮只改实验写出脚本与文档/索引，不改生产 `src/` 或测试断言。
