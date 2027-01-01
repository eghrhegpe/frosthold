# 建筑升级外观预制

以下模型只在独立建筑预览器中登记，**不是已实装的升级**。不改正式建筑的尺寸、用工、配方、产出、升级条件、建造菜单或存档。

| 基础建筑 | 预制外观 | 占地 | 造型意图（非玩法承诺） |
| --- | --- | --- | --- |
| 水磨 | 双磨盘水磨 `mill/twinMillstones` | 2×2 | 侧面仍是一只水轮，正面加工间可看见两套磨盘，表达同一处工位的加工改良。 |
| 面包房 | 备料面包房 `bakery/coveredPrep` | 3×3 | 原烤炉、烟囱与门面保留；炉前加有遮雨的面粉架和柴垛，强调备料而非增加烤炉。 |
| 市集 | 有棚市集 `market/coveredStalls` | 3×3 | 条纹棚下布置两个开放货摊，中间留通道；两个货摊不代表两个岗位。 |
| 劈柴场 | 架空柴棚 `woodcutter/dryingRack` | 2×2 | 前左仍是劈柴墩，右后用离地的通风柴架摆放劈好的柴；不暗示增加原木库存。 |
| 裁缝铺 | 展衣裁缝铺 `tailor/displayBay` | 2×2 | 左侧保留小工房，右侧用条纹棚遮住裁衣桌、叠布和成衣架，不新增裁衣工位。 |
| 护林小屋 | 育苗护林小屋 `lumber/seedlingYard` | 2×2 | 左边还是架锯和整木，右边用两列苗床把育苗与采伐分开；不承诺林业增产。 |
| 渔夫小屋 | 理网渔夫小屋 `fisher/netShelter` | 2×2 | 保留木桩平台和一只小船，侧棚下添理网桌和挂鱼杆，不扩大可捕鱼水域。 |
| 采集小屋 | 分拣采集小屋 `gather/sortingShelf` | 2×2 | 保留开敞草顶，里面新增浆果、香草的双层分拣架，不暗示凭空产粮。 |
| 矿场 | 支护矿场 `mine/bracedShaft` | 2×2 | 带坑木和灯的凹进洞口、对齐枕木的短轨和一辆矿车；不代表矿脉或输送范围变化。 |
| 采石场 | 吊架采石场 `stonePit/derrickYard` | 2×2 | 裸露阶梯岩面、木质吊架和前部石块装卸台；吊块是静态造型，不暗示石料产量增加。 |
| 贸易站 | 带顶卸货贸易站 `tradingPost/coveredDock` | 3×3 | 保留蓝幌商人屋，侧棚下有装卸台、木箱和一辆货车；没有新增摊位，不承诺提高交易额度。 |
| 狩猎小屋 | 晾皮狩猎小屋 `hunter/hideFrame` | 2×2 | 保留鹿角门楣，前院用斜撑木架和张绳摊开一张兽皮；不代表猎场扩大或皮革增产。 |
| 护林小屋 | 林边集材小屋 `lumber/timberCollect` | 2×2 | 保留小工屋，右侧是单个整木堆位和两端开放的集材棚：林侧来料、路侧出货，不增加树位或采伐工位。 |
| 粮仓 | 带棚装卸粮仓 `granary/millLoading` | 2×2 | 保留独立石墩、麦穗标记和通风楼；同一面向水磨的装卸台上，踏道与待运粮袋分开。不同于正式的高架扩容变体。 |

分料架铁匠铺 `blacksmith/sortingRack` 已转为正式变体，预览器直接使用游戏模型，不再重复登记预制。

集材小屋和装卸粮仓可在独立预览器切换「显示入口格」。标记跟随朝向，但只表达预想的交接面，不接入实际路径调度。已有[集材实验](forestry-reachable-timber-2027-01-02.md)表明首段运得快不等于木材能接着送到下游；[水磨搬运研究](r10-grind-logistics-report.md)也应区分原粮送料与成品搬出。这一轮均不指定缓冲量、仓容增幅或节省工时。

运行 `node tools/build-viewer.mjs`，通过 HTTP 打开 `building-viewer.html`，选建筑后切换「基础」和带「预制」的变体。也可直接附上 `?type=mill&variant=twinMillstones`，再旋转、换季、调整施工进度或导出透明 PNG。

批量导出原版和预制版对照：

```sh
python3 tools/building_sheets.py sheet upgrades.png --types mill,bakery,market,blacksmith,woodcutter,tailor,lumber,fisher,gather,mine,stonePit,tradingPost,hunter,granary --include-variants --cols 2
```

模型工厂在 `tools/building-viewer/upgrade-prototypes.js`。如果后来选用某款，迁移对应模型到游戏建筑模型目录，由最终升级方案决定变体名、经济效果和接入条件，不要把预览注册直接搬进游戏。
