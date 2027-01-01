# 团队协作手册：主代理 + doubao CLI 子代理
> 适用：Frosthold 这类"源码按文件拆分、构建产物不入库"的项目。实测背景见 `REPORT.md` 第十三～十八节，派单纪律见 `README.md` 的并行约定与「low 模式子代理补充约定」。本文只讲**怎么组织协作**：不等最慢的、打回同一个会话、合并后一次收口。
## 1. 角色分工
| 角色 | 负责 | 绝不碰 |
|---|---|---|
| 主代理（整合者） | 分诊拆任务、建 worktree/分支、写 prompt 派单、非阻塞轮询、代码审查、合并、统一 `node build.mjs` 与全量验证、看截图、同步 `README.md` / `REPORT.md`、清理 worktree | —— 唯一允许合并 main、改 `REPORT.md`、推送的人 |
| 子代理（doubao CLI） | 只在分配的 worktree 里实现、自己 `node build.mjs` + `npm run test:changed -- --base=origin/main --reuse`（按改动域短组，必要时跑相关浏览器场景）、只 `git add` 授权范围内的文件并提交、中文汇报 | 其它文件、`REPORT.md`、`tests/golden.json`、`frosthold-threejs.html`、切分支 / push / 装包 |

**推理强度怎么选**（模型一律默认 DeepSeek V4.1 Flash，禁用 Pro）：

| 场景 | 用法 |
|---|---|
| 单文件小改、文档、单个 audit 场景等验收写死的 1–3 分钟任务 | `--effort low` |
| 跨多文件新系统（如切片 1.1 改 9 个文件）、需读大量现有代码、自己写并调浏览器断言 | `--effort medium` |
| 高风险重构、跨模块契约设计、打回 2 轮仍不过 | **主代理直接做**，不外包 |

**派单 prompt 必须写死**：工作目录是当前 worktree；允许改的精确文件清单（写入范围互不相交）；契约/数值/文案/测试编号；必须自己 build + `npm run test:changed -- --base=origin/main --reuse` 并贴输出（不要无条件跑 core/全量 audit）；必须 commit 且只提交自己的文件；禁止 push / 装包 / 切分支 / `--update-golden`；失败就 `git checkout -- .` 不提交并说明。
## 2. 非阻塞流水线（重要）
**原则**：不要用一个 sleep 死等最慢的子代理。每 15 s 扫一次，任一子代理日志最后一行出现 `EXIT=` 就**立刻**处理它：**(a)** 读日志与 `git diff`，**(b)** 代码审查（第 3 节），**(c)** 通过则合并 main 并 `node build.mjs`，**(d)** 把队列下一个任务派进空出的槽位；慢任务（如 220 s 的 medium）继续在后台跑。实测：先发 A/B/C，B、C 约 50 s 完成即刻合并并追加 D/E/F/G，A 在后台继续，5 路并行互不阻塞（`REPORT.md` 第十八节）。

在主仓根目录开一个 pwsh 7 窗口。`_split\prompt-<任务名>.txt` 放 prompt，子进程日志写 `_split\<任务名>.log`，结束时自动追加 `EXIT=<码> ELAPSED=<秒>s` 为最后一行。整段可直接复制运行：
```powershell
$Root  = Split-Path -Parent (git rev-parse --git-common-dir)   # 主仓根目录（在 worktree 里执行也指向主仓）
$Split = Join-Path $Root "_split"; New-Item -ItemType Directory -Force $Split | Out-Null
$running = @{}                                                  # 任务名 → 本次日志路径
function Start-Sub([string]$Name) {
    $wt = Join-Path $Root "_worktrees\$Name"; $br = "exp/$Name"
    if (-not (Test-Path $wt)) { git -C $Root worktree add -b $br $wt main | Out-Null }
    $prompt = Join-Path $Split "prompt-$Name.txt"; $log = Join-Path $Split "$Name.log"
    $cmd = @"
`$OutputEncoding = [Text.UTF8Encoding]::new(`$false)
`$sw = [Diagnostics.Stopwatch]::StartNew()
Get-Content -Raw -Encoding utf8 '$prompt' | doubao -p - -C '$wt' --permission-mode always_allow --effort low --output-format text *> '$log'
"EXIT=`$LASTEXITCODE ELAPSED=`$(`$sw.Elapsed.TotalSeconds.ToString('0.0'))s" | Add-Content -Encoding utf8 '$log'
"@
    Start-Process pwsh -WindowStyle Hidden -ArgumentList '-NoProfile','-EncodedCommand',([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd))) | Out-Null
    $running[$Name] = $log
}
# 每 15 s 扫一遍；任一完成就打印 (a) 的现场并返回，其它任务不受影响
function Wait-AnyDone {
    while ($true) {
        Start-Sleep -Seconds 15
        foreach ($name in @($running.Keys)) {
            $log  = $running[$name]
            $last = if (Test-Path $log) { (Get-Content -Encoding utf8 $log | Where-Object { $_.Trim() } | Select-Object -Last 1) } else { '' }
            if ($last -notmatch '^EXIT=') { continue }
            $running.Remove($name)
            $wt = Join-Path $Root "_worktrees\$name"
            "=== $name 完成：$last ==="
            git -C $wt log --oneline -1          # (a) 是否真的提交了
            git -C $wt status --short            # 提交是否脏（应为空）
            git -C $wt diff --stat main...HEAD   # 改了哪些文件、多少行
            return $name
        }
    }
}
# 主循环：主代理亲自审查；审查不过走第 3 节发还，并重新登记 $running[$name] = 新日志路径
$queue = [System.Collections.Generic.Queue[string]]::new()
'a','b','c' | ForEach-Object { $queue.Enqueue($_) }        # 任务名 = _split\prompt-<name>.txt 的名字
1..2 | ForEach-Object { if ($queue.Count) { Start-Sub $queue.Dequeue() } }
while ($running.Count -gt 0) {
    $name = Wait-AnyDone
    # (b) 审查：git -C "_worktrees\$name" diff main...HEAD（清单见第 3 节）
    #     不通过 → feedback 走 --resume 发回（第 3 节），重新登记 $running[$name] 后继续循环
    # (c) 通过 → 合并 + 统一构建：
    git -C $Root merge --no-ff "exp/$name"
    Push-Location $Root; node build.mjs; Pop-Location
    # (d) 腾出的槽位立刻补下一个任务
    if ($queue.Count) { Start-Sub $queue.Dequeue() }
}
```
> 合并冲突不要硬合：先在 worktree 里 `git rebase main` 或主代理手工解冲突再合。`REPORT.md`、`golden.json`、html 出现在子代理 diff 里本身就是打回理由。
## 3. 审查—发还（review → resume）协议
子代理提交 ≠ 完成，合并前逐项过清单：

- [ ] **写入范围**：`git diff --name-only main...HEAD` 全在授权清单内，没有顺手改别的文件或提交 html。
- [ ] **契约一致**：字段名、默认值、阈值、文案、测试编号符合 `docs/phase1-contracts.md` 与任务卡；契约未覆盖处有说明。
- [ ] **断言够硬**：新测试有数值对照、边界与不变量（不是只断言"无报错"）；旧测试未改，`tests/golden.json` 未被误改（不得 `--update-golden`）。
- [ ] **性能/越界**：没有每帧新分配、draw call 增长、循环缺上限；旧存档兼容（`??=`）已处理。
- [ ] **提交干净**：工作区无未提交改动，commit message 清晰、只含自己的文件。

有问题就把问题整理成具体反馈，用 `--resume` 发回**同一个会话**（保留上下文，不重开子代理）。在主仓根目录执行：
```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$sid = (Get-Content -Encoding utf8 "_split\<name>.log" -TotalCount 1 | ConvertFrom-Json).session_id
Get-Content -Raw -Encoding utf8 "_split\feedback-<name>-r1.txt" |
  doubao --resume $sid -p - -C "_worktrees\<name>" --permission-mode always_allow --effort low --output-format text *> "_split\<name>.r1.log"
"EXIT=$LASTEXITCODE" | Add-Content -Encoding utf8 "_split\<name>.r1.log"
```
**feedback 模板**（`_split\feedback-<name>-r1.txt`：问题 / 证据 / 期望 / 验证命令 / 提交要求）：
```text
审查未通过（第 1 轮）。仍在当前 worktree 内修复并追加一个新 commit，不要合并，不要改授权范围外的文件。
1. 问题：<一句话说清哪里不对>  证据：<文件:行号 或 实际输出，例：tests/core.mjs 的 T8.3 只打印未断言>  期望：<改成什么、断言什么、数值/文案是什么>
2. 问题：……  证据：……  期望：……
验证命令（全部跑完并贴输出）：node build.mjs；npm run test:changed -- --base=origin/main --reuse（或对应的相关短测试组/浏览器场景号）
提交要求：只 git add <你的文件>，git commit -m "fix(<范围>): <摘要>"；不要提交 html / golden.json / REPORT.md。
完成后中文汇报：改了什么、测试输出、新 commit hash。
```
- 最多打回 **2 轮**（r1、r2）；第 2 轮仍不过 → 主代理接管自己修，或放弃该分支（`git worktree remove --force` + `git branch -D`）并把结论写进 `REPORT.md`。
- resume 日志必须写新文件名（`<name>.r1.log`）：旧日志最后一行已是 `EXIT=`，复用会被轮询误判为已完成。
## 4. 合并与收口
每合入一个分支就 `node build.mjs` 重建 html；整批合完后用累计变更选测，不重复跑每个分支的全量套件：
```powershell
node build.mjs
npm run test:changed -- --base=last-verified --record-base
```
首次没有 `.test-integration/main-baseline.json` 时显式传 `--base=<上次集成提交>`（`last-verified` 缺失会报错而不是回退 `HEAD~1`）；已有基线后普通推进不得用显式 base 跳过覆盖范围，重建须用 `full --base=<commit> --record-base --reset-baseline`；集成基线只在主 worktree 的 `main` 分支、干净树、全部通过且测试前后 HEAD/树/祖先关系未变时，在基线锁内复核旧基线后推进（并发推进只有一个成功），quick 不推进；普通 worktree 只共享 `.git/frosthold-test-cache/` 中的收据/日志，不推进集成基线。显式全量/发布门禁才跑 `npm run test:full` / `npm run test:release`（完整 core、全量浏览器审计、长期模拟）。
- **浏览器测试**有跨 worktree FIFO 文件锁自动排队（默认排队/等待持有者各最多 300 秒）；子代理按功能域运行短组或单个相关场景（如 `python tests/audit.py frosthold-threejs.html s14`），不要每个分支跑全量 `audit.py`。
- **audit 场景文件约定**：新场景写到 `tests/scenarios/s<N>_<name>.py`（文件名数字即场景号，如 `s20_tools.py` → `s20`），导出 `def scenario(pw, url):`，`audit.py` 自动发现并按号注册；`s18` 仍在 `audit.py` 内。新增前先 `Get-ChildItem tests\scenarios` 与 `audit.py` 的 `SCENARIOS` 看当前最大号，从下一个号顺延（当前已用到 `s22`，下个是 `s23`）。
- **人工看截图**：真的打开 `tests\shots\` 的图看（新 HUD / 新建筑 / 新页面行是否遮挡、错位、移动端溢出），不能只看 PASS。
- **文档同步**：`README.md` 的状态行、测试计数与命令表；`REPORT.md` 顶部结论行 + 新增一节（批次表、全量验证、文档同步、风险）。只由主代理改。
- **清理**（文档提交之后）：`git worktree remove --force _worktrees\<任务名>`、`git branch -D exp/<任务名>`；`_split\` 的 prompt 与日志是 `.gitignore` 内的复盘证据，确认不需要后再手动删。
## 5. 成本与时间参考（均为已有实测）
| 配置 | 任务类型 | 实测耗时 | 结论 |
|---|---|---|---|
| Flash + `--effort low` | 单文件改动 / 单个 audit 场景 / 文档 | 30–105 s（第四轮 4 路并发各约 1 分钟；第六轮单文件任务 32–104 s） | 默认选择，多而小并行 |
| Flash + `--effort medium` | 跨 9 文件新系统（切片 1.1 木柴/劈柴场） | 220 s，一次通过 | 跨文件、写浏览器断言用它 |
| Flash 三路并发（medium×2 + low×1） | 第九轮 Phase 2 三卡：2.1 工具链（medium 320 s）、2.2 foodTypes（medium 495 s）、2.4 狩猎小屋（low 227 s） | 同时启动，墙钟约 8 分钟全部一次通过（主代理 P2-0 钩子接入后零共享写域） | 私有文件 + 只在 `tests/core.mjs` 同点追加，合并只需拼接 |
| `--resume` 续接同一会话 | 同一文件两步串行优化 | 续接约 50 s（51.5 s + 49.4 s） | 上下文保留、各自提交 |
| DeepSeek V4 Pro | 第三轮村民实例化 | 约 17 分钟、574 活动额度 | **已禁用**，任何任务都不用 |

- 并行的前提是写入范围不相交：一个文件同一时间只归一个子代理，跨文件改动由单分支独占。
- low 单次消耗十几到一百多活动额度（详见 `README.md`）。

## 6. 子代理友好提示词（第 7 轮复盘）
给 low/medium 子代理写 prompt 时，降低的是**任务的认知复杂度**，不是把所有风险都转嫁过去。过度堆叠「禁止 / 如果 / 优先 / 不得」会抢走模型注意力，让它花大量推理处理边界条件而漏掉真正要交付的东西。应增减的是：

| 应当增加 | 应当减少 |
|---|---|
| 领域核心知识（唯一需要掌握的谓词、状态关系） | 防御性措辞（"绝不能…""务必…"） |
| 明确的状态关系与状态转换路径 | 条件分支指令的堆砌 |
| 可观察的正确结果（测试断言要观察什么） | 重复的权限声明（每段都贴同样的禁令） |
| 可复用的源码/测试入口（先读哪些文件） | 微观操作规定（一步一句怎么做） |
| 有价值的测试设计（如从"已告警"状态切到非冬季） | 工程治理流程（把主代理的审查清单搬进 prompt） |

写法骨架：一句话任务 + 写入范围 → 先读哪些文件 → 业务规则（一两句）→ 要观察的结果清单（3–5 条）→ 构建与验证命令 → 提交要求（一句话，失败就报告不提交，**不写全局回滚命令**，避免误删工作区里别人的改动）→ 中文简报要什么。

反例（第 7 轮 s18 首版）：把"只改 tests/audit.py"扩写成三段禁令清单、给每条断言写死实现步骤和兜底。正例（精简版）：只给"木柴 30；冬季且 ≤0 才告警红、其余恢复"这条谓词，加五项检查的**可观察结果**，其余交给子代理读现有 s13/s16/s17 自行复用。
