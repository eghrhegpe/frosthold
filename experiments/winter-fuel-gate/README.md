# 冬季燃料门禁与口粮收支只读诊断（归档）

这一目录把原先放在会话目录里的冬季诊断脚本收进仓库，并加入 29 人口粮崩溃诊断。所有脚本都只通过 `experiments/game-api.mjs` 读原生存档、调用 `api.advance()` 推进；不注入资源、不执行玩家建造/交易动作。

先构建单文件游戏：

```bash
cd /home/user/frosthold
node build.mjs
```

## 1. 冬季 90 秒对照诊断

```bash
node experiments/winter-fuel-gate/winter-diagnose.mjs
OUT_DIR=/tmp/winter NOPATCH=1 SUFFIX=fixed25 node experiments/winter-fuel-gate/winter-diagnose.mjs
SEED=77 SUFFIX=fixed77 NOPATCH=1 OUT_DIR=/tmp/winter \
  node experiments/winter-fuel-gate/winter-diagnose.mjs \
  experiments/fixtures/warehouse-fixture-seed77-12y.json
```

- 默认存档：`experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json`
- 默认输出目录：`experiments/fixtures/winter-fuel-gate/`
- 环境变量：`FROSTHOLD_HEAD`（默认本仓库根）、`OUT_DIR`、`SEED`、`SUFFIX`、`NOPATCH=1`
- 不加 `NOPATCH` 时脚本会把面包房目标覆写为固定 B48+F24（仅用于对照变量）；`NOPATCH=1` 使用存档默认规则。

## 2. 跨两个冬季的 900 秒复验

```bash
node experiments/winter-fuel-gate/verify-winter-fix.mjs
# 或指定输入/输出
node experiments/winter-fuel-gate/verify-winter-fix.mjs \
  experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json \
  /tmp/winter-verify.json
```

默认推进 900 秒、每 45 秒采样，检查第二年冬季口粮/供暖/木柴是否恢复。环境变量 `HORIZON`、`SEED`、`FROSTHOLD_HEAD` 可覆盖。

## 3. 29 人口粮崩溃三年只读诊断

```bash
node experiments/winter-fuel-gate/food-collapse-diagnose.mjs \
  --save=experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json \
  --seed=2027 --years=3 \
  --out=/tmp/food-pop25-3y.json

node experiments/winter-fuel-gate/food-collapse-diagnose.mjs \
  --save=experiments/fixtures/warehouse-fixture-seed77-12y.json \
  --seed=77 --years=3 \
  --out=/tmp/food-seed77-3y.json
```

默认就是第一组（25 人合法存档，seed 2027，3 年）。输出 JSON 包含：

- `start` / `end` / `snaps`：每 5 秒时间线，以及面包房/水磨/劈柴场的停线原因（`prod`）；
- `yearRows`：每年 `ΔF = 农业 + 采集/渔猎 + (面包入账 − 磨粉耗原粮) + 其他 − 日常消耗 − 人口接纳 − 狼袭 − 其他消耗`，并用期初/期末 `resources.food` 校验守恒残差；
- `seasonRows`：春夏秋冬的产出、库存、缺口、零库存秒数；
- `events`：只收集本次推进期间新增的事件（存档历史事件不会混入）。

仓库内保留压缩后的实测样本：

- `experiments/fixtures/winter-fuel-gate/food-collapse-pop25-3y.json.gz`
- `experiments/fixtures/winter-fuel-gate/food-collapse-seed77-3y.json.gz`

## 口径与边界

- 即食库存 `F = resources.food`（原粮/面包/蔬菜/蛋白/水果）；面粉、机内原粮、地面待入库粮单列在 `pipeline`，不混入 `F`。
- 面粉加工净增暂按“面包入账 − 磨粉耗原粮”计；年末未烤的面粉会体现在 `pipeline`，所以单年加工净增可能为负。
- 早霜损失按账本事件 `frost_damage` 的受损畦数 × 8 × loss 估算，不计入守恒残差；狼袭按实际扣除计入。
- 只读推进没有玩家扩田、建造或交易动作；采集、农业与自动人口接纳按存档和现有规则运行，因此结论只描述这些存档在现有布局下的轨迹，不代表最优经营策略。
