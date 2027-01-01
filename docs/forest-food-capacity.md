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

## 平衡参数变更记录

林食按「每棵成树 `0.75`、每个林格 `2`」共享额度；用地格总上限取代无限单树累加，同时保留 22×22 挑战地图上足够的口粮。曾测试的 `0.75/1` 会让五年挑战种子 11 退化为 `pop 17 / dry 56.35 / won false`；`0.75/2` 三个挑战种子（3/11/19）均为 `pop 20、dry 0、cold 0、lost 0、won true`，随后更新 `tests/challenge_golden.json` 与历史参考元数据，并跑完整 core：**524/524 通过**（426 次 boot，180.4s）。

新世界默认使用真实鹿群狩猎，不扣林食账本；历史存档仍按共享林食狩猎。`tests/forest-food-capacity.mjs` 的 FC1–FC7 覆盖单树/单格共享额度、陈旧票据与旧档兼容；鹿群、栖息地与历史林猎契约独立放在 `tests/wildlife-herd-contract.mjs` 的 FC8–FC14。复现：`node build.mjs && node tests/forest-food-capacity.mjs && node tests/core.mjs`。
