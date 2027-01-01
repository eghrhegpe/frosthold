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

2027-01-01：提交 `924e979` 曾把林食改为「每棵成树 0.75、每林格 1」并加入
`tests/forest-food-capacity.mjs`，但未合入对应的长期平衡验证，导致五年挑战种子 11
从 `pop 20 / dry 0 / won true` 退化为 `pop 17 / dry 56.35 / won false`，T6.4
与 `tests/challenge_golden.json` 失配。该提交已回退，林食恢复为原来的每树 1.5/季；
选址概览和 `tests/forest-food-visibility.mjs` 保留。

后续若重新引入单格上限，必须先用
`node tests/core.mjs --first30 --seed=11`、`--seed=3`、`--seed=19` 确认三个种子都满足
T6.4a（`pop=20、dry=0、cold=0、won=true、有工具`）并跑完整 `node tests/core.mjs`，
再按通过后的实测结果更新 `tests/challenge_golden.json`；不得只改断言或重录 golden
来掩盖挑战失败。日常复现命令：`node build.mjs && node tests/core.mjs`。

新世界默认使用真实鹿群狩猎，不扣林食账本；历史存档仍按共享林食狩猎。`tests/forest-food-capacity.mjs` 保留共享林食与鹿群/栖息地合约（FC1–FC14），不再测试已回退的单格上限。
