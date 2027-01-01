# 林食容量和选址

## 看懂采集范围

选址预览、采集小屋数据面板、`GameAPI.observe().buildings[].forage` 与
`GameAPI.explain({building:'gather',x,z,rot}).building.forage`
使用同一只读概览 (`forageRangeStats`)：

- `forestCells` / `matureTrees`：实际范围内未清除、未被建筑占用的林格 / 成树，
  预览额外排除拟建建筑的占地。
- `seasonCapacity`：当前生长状态下的本季名义额度。
- `seasonUsed` / `seasonRemaining`：已经提取及当前还能提取的共享林食。
  额度不是各楼各有一份，不能直接相加；也不保证村民工时、仓容、搬运或即时入库。

纯查询不创建或重置季账本。先用真实的 `tests/forest-food-visibility.mjs`
验证选址、观察、检查面板逻辑和重叠范围，再单独评估平衡参数。
