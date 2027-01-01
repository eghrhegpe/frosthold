# 仓储选址隔离与延迟扩容压力实验（2027-01-02）

## 实验增量（仅实验脚本，不改生产规则）

`experiments/d-logistics-batch-experiment.mjs` 新增两个开关：

- `--schedule=fixed`：仓储扩容改按固定时间排程（粮仓 t≥1800/2400，仓库 t≥3600/3900/4200/4500），不再由利用率阈值触发，用于减弱“选址通过反馈改变扩容时机”的混杂；仍只在合法动作 `api.sites`/`api.execute` 下下单。
- `--pressure=delayed|never`：`delayed` 仅在仓储利用率≥90% 时补粮仓/仓库（上限仍 2/4）；`never` 完全不新增粮仓/仓库，用于观察初始容量（270）在 32 人口下是否被顶满或拒收。
- 修复实验脚本一个分支边界：`--pressure=never` 之前会落入非 storage 分支的 `utilization>=0.78` 逻辑，现已限制为 `!storageVariant`。

默认仍 `placement=first, schedule=threshold, pressure=active`，旧行为不变。

## 1. 固定排程下的选址对照（seed77，L0，12 年，storage 变体）

| 指标 | first（固定排程） | food（固定排程） |
|---|---:|---:|
| 人口 / 民居 / 田地 / 采集 | 32 / 9 / 32 / 3 | 32 / 9 / 32 / 3 |
| 完工粮仓 / 仓库 | 2 / 2 | 2 / 3 |
| 最终食物 | 275.76 | 280.39 |
| 仓储利用率 max / avg | 94% / 39% | 78% / 32% |
| ≥80% / ≥90% / 满仓 | 285s / 60s / 0s | 0s / 0s / 0s |
| 搬运占人口工时 | 35.27% | 34.44% |
| 载货总距离 / 趟数 / 每趟 | 13809.66 / 1369 / 10.09 | 15188.45 / 1552 / 9.79 |
| 原料等待 episode / 均时长 | 67 / 21.97s | 85 / 22.28s |
| 面包入库 / 链路趟数比 | 42 / 6.33 趟/单位 | 73 / 4.49 趟/单位 |
| 铁匠 noWorker 秒数 | 205 | 20 |

结论：去掉利用率触发反馈后，`food` 仍复现“每趟载货距离更短、面包入库更多、链路运输强度更低、铁匠开岗中断更少”的方向；但仍不是完全单变量——固定排程只固定触发时钟，实际建成时间仍受资源/待建队列影响（first 粮仓 t2165/2400，food t2165/2550；仓库 first t4130/4180/4315，food t3715/3900/4200）。

## 2. 延迟/不扩容压力策略（seed77，L0，12 年，storage 变体）

| 指标 | active first（基线阈值 0.50/0.55） | delayed first（≥90%） | delayed food（≥90%） | never（不新增仓储） |
|---|---:|---:|---:|---:|
| 人口 / 民居 | 32 / 9 | 32 / 9 | 32 / 9 | 32 / 9 |
| 完工粮仓 / 仓库 | 2 / 1 | 1 / 0 | 2 / 0 | 0 / 0 |
| 最终容量 | 510 | 390 | 510 | 270 |
| 仓储利用率 max / avg | 87% / 37% | 95% / 36% | 97% / 41% | 96% / 48% |
| ≥80% / ≥90% / 满仓 | 130s / 0s / 0s | 365s / 220s / 0s | 745s / 475s / 0s | 1670s / 970s / 0s |
| 最终食物 / 工具 | 264.16 / 20 | 190.33 / 18 | 300.95 / 20 | 227.64 / 10 |
| 搬运占人口工时 | 34.94% | 35.16% | 32.71% | 37.87% |
| 载货总距离 / 趟数 / 每趟 | 14183.81 / 1403 / 10.11 | 15348.48 / 1463 / 10.49 | 14527.09 / 1518 / 9.57 | 16177.80 / 1714 / 9.44 |
| 面包入库 / 链路趟数比 | 42 / 6.45 | 72 / 4.32 | 63 / 5.68 | 108 / 5.19 |
| `outputFullSecondsByType` | {} | {} | {} | {} |

关键观察：

- 即使完全不加粮仓/仓库（容量固定 270），32 人口运行 12 年仍能维持人口和食物（最终食物 227.64），仓储利用率最高 96%，`timeAt90=970s`，但**从未达到 99.9% 满仓，也没有产物因仓满被拒收**；压力表现为地面堆料（原粮 69.33）、工具降到 10、`global_available_not_claimed` 升到 646s。
- 延迟到 ≥90% 才补仓时，first 只在利用率破 90 后补了 1 座粮仓；food 补了 2 座粮仓；两者都没有补过仓库。相比 active 的主动补仓，仓库在当前 12 年窗口里并不是必需容量。
- 这说明上一轮的“4 仓库 + 630 容量”确实超出了当前阶段真实需求；真正的仓满拒收仍需 `never` 继续延长观察、或提高人口/产量形成持续满仓，当前 seed77 12 年还没有触发。

## 当前未解决风险

1. 仍只有 seed77 一个有效种子；seed23 早期退化问题未变。
2. 固定排程没有锁定实际建成时间，且仓储位置仍会影响资源采集/任务分配，选址因果仍需固定坐标或多次重复验证。
3. 延迟/不扩容未测到 `outputFull` 拒收，不能据此断言仓储不会成为瓶颈；只说明在 32 人口、12 年窗口内主动补 4 仓库偏早。
4. `delayed food` 最终补到 2 座粮仓，`delayed first` 只补 1 座，说明压力路径仍受选址反馈影响。

## 复现

```bash
cd /home/user/frosthold/_worktrees/d-logistics-audit
node build.mjs
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --schedule=fixed --placement=first --out=/tmp/sp-fixplace-first.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --schedule=fixed --placement=food --out=/tmp/sp-fixplace-food.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --pressure=delayed --placement=first --out=/tmp/sp-delayed-first.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --pressure=delayed --placement=food --out=/tmp/sp-delayed-food.json
node experiments/d-logistics-batch-experiment.mjs --seeds=77 --years=12 --modes=l0 --variant=storage --pressure=never --out=/tmp/sp-never.json
```
