# 食物单一账本实验（替换式优化切片）

## 问题

`resources.food` 是可写标量总量，`resources.foodTypes` 是挂在其上的非枚举镜像；
每次食物加减都要 `syncFoodTypes()` 双向对账，读档还要 `afterLoad` 回填，保存则靠自定义 `toJSON`。
这是典型的追加式兼容层：同一个事实存两份，再加同步函数维持一致。

## 本切片

- 唯一可变账本改为 `resources.foodTypes={grain,vegetable,protein,fruit}`。
- `resources.food` 改为 enumerable getter：读取时 `sum(foodTypes)`，不再保存第二份数字库存；
  保留 setter 仅兜底旧测试/旧代码直接写总量（按原口径：增加补 vegetable，减少优先扣最大品类）。
- 删除 `installFoodTypes()`、`syncFoodTypes()` 和自定义 `toJSON`；`p2.food.add/consume` 直接读写 `foodTypes`。
- 旧存档兼容只在 `load()` 边界做一次：`foodLedgerNormalize()` 把 `food` 标量（或旧 `food`+`foodTypes`）
  规整为唯一账本。新存档仍输出 `food` 数字视图 + `foodTypes`，旧读者也可读。
- 顺带修掉仓容双公式：`finishLot()` 原粮入库改用 `storageCapacity(store)`（barn=30，granary=120），
  不再对 barn 误用 `granaryCapacity=120`。

## 验证结果（基线 origin/main 37bd6e2）

- `node tests/core.mjs`：**252/252**（新增 `Raw grain delivery respects barn storageCapacity`）。
- `node tests/budget.mjs`：**5/5**；src `454,902 → 453,661 B`（-1,241 B），HTML `488,000 → 486,759 B`（-1,241 B）。
- 浏览器场景 `s21/s23/s29/s33` 与干净基线逐项一致（原有失败在基线同样复现，无新增回归）；
  `tests/check_align.py`：31 ok，0 bad，无 page error。

## 尚未做 / 风险

- 本次没有把 `resources.food` 直接改成对象字段 `{grain,...}`：那会波及 src/tests 中约 240 处
  `resources.food` 引用与多个浏览器场景，属于下一级核心契约变更，需确认后再做。
- `resources.food = n` 的 setter 仍在（为了旧测试直接赋值）；新生产代码应只通过 `p2.food` 或 `foodTypes` 修改。
