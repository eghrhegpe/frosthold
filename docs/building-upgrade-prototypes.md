# 建筑升级外观预制

表中的模型只在独立建筑预览器中登记，**不是已实装的升级**。不改正式建筑的尺寸、用工、配方、产出、升级条件、建造菜单或存档。

| 基础建筑 | 预制外观 | 占地 | 造型意图（非玩法承诺） |
| --- | --- | --- | --- |
| 贸易站 | 带顶卸货贸易站 `tradingPost/coveredDock` | 3×3 | 保留蓝幌商人屋，侧棚下有装卸台、木箱和一辆货车；没有新增摊位，不承诺提高交易额度。 |
| 护林小屋 | 林边集材小屋 `lumber/timberCollect` | 2×2 | 保留小工屋，右侧是单个整木堆位和两端开放的集材棚：林侧来料、路侧出货，不增加树位或采伐工位。 |
| 粮仓 | 带棚装卸粮仓 `granary/millLoading` | 2×2 | 保留独立石墩、麦穗标记和通风楼；同一面向水磨的装卸台上，踏道与待运粮袋分开。不同于正式的高架扩容变体。 |

分料架铁匠铺 `blacksmith/sortingRack` 、有棚市集 `market/coveredStalls` 与备料面包房 `bakery/coveredPrep` 以及双磨盘水磨 `mill/twinMillstones`、架空柴棚 `woodcutter/dryingRack`、展衣裁缝铺 `tailor/displayBay` 已转为正式变体，预览器直接使用游戏模型，不再重复登记预制。

理网渔夫小屋 `fisher/netShelter`、支护矿场 `mine/bracedShaft`、吊架采石场 `stonePit/derrickYard` 也已转为正式升级。分别消耗 3、4、3 石，在 2×2 原址缩短每批作业工时 20%。有效水域、季节渔获配额、铁矿选址及地下石料储量沿用原规则。

分拣采集小屋 `gather/sortingShelf` 花费 2 石，单批作业工时缩短 20%，季节配额不变。育苗护林小屋 `lumber/seedlingYard` 花费 3 石，本小屋在完工后新补种的橡树 6→5 季、松树 4→3 季成材。现有幼苗的剩余季数照常保存，无需额外存档字段。两项沿用 2×2 原址。

晾皮狩猎小屋 `hunter/hideFrame` 花费 3 石，每累计产出 4 份基础皮革，随触发批次额外产出 1 份皮革。仍占 2×2，肉量和鹿群扣减沿用原规则。

集材小屋和装卸粮仓可在独立预览器切换「显示入口格」。标记跟随朝向，但只表达预想的交接面，不接入实际路径调度。已有[集材实验](forestry-reachable-timber-2027-01-02.md)表明首段运得快不等于木材能接着送到下游；[水磨搬运研究](r10-grind-logistics-report.md)也应区分原粮送料与成品搬出。集材小屋尚未指定缓冲量或节省工时。装卸粮仓的无头试验只调高粮仓取料的单趟上限：水磨缓冲空、需求与安全储备均允许时，从两趟各 6 份合为一趟 12 份，粮仓均扣 12，水磨均入账 12。试验直接调用到货结算，磨工等待和实际路程尚待测量。正式接入还需让玩家在装卸与高架扩容之间选择。

小地图可以在 2×2 原址升级。双磨盘水磨、架空柴棚、展衣裁缝铺分别花费 4、3、2 石，每批加工工时缩短 20%，配方和岗位数保持原值。石基住宅还可花费 10 石加建为紧凑三层公寓 `house/apartment`，床位由 5 增至 9，整栋基础耗柴由 3.24 增至 5.4 柴/冬。

运行 `node tools/build-viewer.mjs`，通过 HTTP 打开 `building-viewer.html`，选建筑后切换「基础」和带「预制」的变体。也可直接附上 `?type=mill&variant=twinMillstones`，再旋转、换季、调整施工进度或导出透明 PNG。

批量导出原版和预制版对照：

```sh
python3 tools/building_sheets.py sheet upgrades.png --types mill,bakery,market,blacksmith,woodcutter,tailor,lumber,fisher,gather,mine,stonePit,tradingPost,hunter,granary --include-variants --cols 2
```

模型工厂在 `tools/building-viewer/upgrade-prototypes.js`。如果后来选用某款，迁移对应模型到游戏建筑模型目录，由最终升级方案决定变体名、经济效果和接入条件，不要把预览注册直接搬进游戏。
