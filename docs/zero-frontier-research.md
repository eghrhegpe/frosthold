# Frosthold：真正零库存开局是否可行？
研究基线 `e787c72bf47cc87720858bc0a847d89c941ba3ba`。正式游戏源码、开局模式、五年挑战及历史 golden 均未修改。

## 可重复运行
```sh
node build.mjs
node experiments/zero-frontier-research.mjs --suite=1 > /tmp/zero-frontier.json
# 或仅看一个臂：
node experiments/zero-frontier-research.mjs --seeds=11 --modes=camp-fast --until=120
```
[机器可读研究结果](../experiments/fixtures/industry-economics/zero-frontier.json) 有8次短程模拟（2次120秒失败对照 + 6次360秒首冬），另有一处真实采石堆试验。不包含全轨迹、用户数据或稳定性golden。历史JSON固定实测源码树 `0bdf7ddd5d1b059411e7d1f9e39ebfed7d3d7470`；此后研究脚本记录调用时实际HEAD及源码树，检查构建产物无陈旧、源码无未提交变化，相关源锚点不唯一或消失即中止。不把旧数据冒充后续主线测试。

这是新世界原型：脚本对已构建模块做明确、唯一源码锚点替换，复用现有 `bootGame`、`GameAPI`、原生调度与劳动账本，所有生产、建设和资源进仓均由实际模拟完成，没有直接调用生产work或写入运行中资源/人口。

## 1. 严格初始状态及必须承认的基础设施

- 只放置零木零石的议事厅**蓝图**（正常 `placeBuilding`，初始进度0，需要28.57秒纯施工），5位居民；没有已完成建筑、田、道路。不存在初始木/粮/柴/石/矿/工具、面粉、皮革、衣物、任一食物分项和在途物资，所有库存实查均0。
- 引擎中中央露天空堆场 `depotCenter` 不是建成建筑，不取决于议事厅，仍可实际合法收货。这是保留下来的无材料基础设施，不假装完全无仓储。原生初始总床位计数仍默认议事厅5，但未完成时居民没有实际床位。候选H在议事厅实际完工后复用空床改派，使现有居民真正入住。原生基线零存量的120秒以内无取暖，不受该修正影响。
- 依旧5人、真实营养/饥饿/流失、真实季节、温度、狼袭与搬运，没有暂停生存时间，也没有第一份免费食物。

## 2. 当前规则困境：可以生产，不是数学死锁；但保不住第一人

若找不到食物，健康85每秒降4，约15s抵达25，再累计40s开始减员（55s）。原生还有免费耕地蓝图但无法即时成熟，因此不能解决春初急粮。合法人工清障允许从0木开工；零成本大厅也能建成；然而首座有10木成本的采集屋需要实际砍树、送材和28.57s施工，首粮过晚。

| seed11，严格无路 | 原生 | H付费采集屋 |
|---|---:|---:|
| 首份合法木材到达 | 10.75s（2木） | 17.5s（1木） |
| 采集下单 | 19s（10木） | 23s（3木） |
| 采集屋完成 | 50.75s | 52s |
| 首粮实际交付 | 62.75s（3粮） | 66.75s（1粮） |
| 第一人离开 | 55s | 55s |
| 120秒人口 | 4 | 4 |
| 累计口粮缺供 | 62.60s | 66.55s |

两臂开局造价不足的采集下单实际失败，后续人工清树与建设都合法。该反例也说明只把木石和价格一起缩单位并不能解决立即口粮。上一研究提出H零资源路径，必须额外解决**第一份口粮的时间约束**，而不送粮、不延长饥饿容忍或者赠已完成建筑。

## 3. 最小解除条件与H两种真正竞争

临时营地原型不是新增建筑模型：在隔离脚本里复用同一种 `gather`，将其造价0、现实下单的施工劳动3.33s（相当于简单整理现场），生产仍须走到真实森林附近工作、领取季配额、交付。**不是赠一座完成的正式采集建筑**。正式3木采集屋仍有28.57s施工，且已在付费控制组验证失败。最终营地独立外观/升级/成本差异另做设计，本轮没有解决可免费堆多座营地的正式平衡。

共同H规则：树木/石堆每格确定性随机1–3个，按现有地形保留原随机流（又一独立hash决定位数，未改变岩林格分布）；橡松每成树1木，清障与伐木均按9.23秒裸手每棵，普通工作6/0.65秒，森林每树0.5、每格1每季共享。砍树、地表资源皆按实体计量；**本原型地表石仍整堆一个job**，N个可见石→N单位工作量与N石交付、N点磨损；不声称有逐块中途移除/存档的完整实现。旧有地下石规则保留。工具未生产，人工清树的完整工具覆盖/折旧与生产配方oracle尚未迁移。主要造价H：护林4、劈柴4、新田1、矿5木5石、铁匠7木5石。劈柴原2木→4柴改试1木→8柴、满工具12秒，保持原橡木一棵对供暖产出比例；真实输入缓存匹配新配方。

- 稳态两岗位：每批1粮、裸手9.23s、2名采集岗位；正常季单人理论才39粮/年。
- 单人快速：每批1粮、裸手正常幸福6s、1名岗位；满工具3.9s。冬季5人需求0.175粮/s，裸手一人即使不走路仅1/6≈0.167粮/s。不能凭该时间保证实际吃饱。

## 4. 真正首冬数据（都从0起建）

近站策略先下营地；只在工地完工后才合法清森林、避免挤占首粮任务；付木1扩田、再用木材4建护林和4建劈柴。各四季一共360s、无资源注入，首冬前没有送柴。初始资源零，所有下面的粮/柴/木来自真实生产。

| seed | 营地 | 首粮/首木 秒 | 首田/护林/劈柴完工 秒 | 实际采集/原粮/柴交付 | 粮短缺秒 | 最低健康 | 年末人口/健康/粮/柴 |
|---|---|---|---|---|---:|---:|---|
| 11 | 双岗9.23 | 15.25/40.5 | 62.5/132/179.25 | 30.5/12/16 | 36.40 | 3.96 | 5/77.26/4.13/10 |
| 37 | 双岗9.23 | 17.25/27.5 | 33.25/136.25/172.25 | 26.5/12/16 | 48.05 | 2.68 | 5/67.12/1.87/10 |
| 11 | 单岗6 | 12.5/42 | 67.75/115.5/154.75 | 29.5/12/16 | 34.70 | 5.06 | 5/72.17/2.97/10 |
| 37 | 单岗6 | 18.5/25.25 | 33.25/132.75/167 | 22.5/12/16 | 72.90 | 0.91 | 5/54.98/0.34/10 |

四个候选均没有人口减少、无取暖缺口，首份自产柴174.25–198.75s，年度真实烧柴5.4，中央余柴10（另有住宅柴垛，见劳动力账）。真实采集岗位工作+步行的两部分：双岗11为323.55+71.30人秒、37为286.55+103.25；单岗11为181.50+38.15、37为139.15+92.70。额外通用搬运在总账单独计入。

**只通过存活下界，未通过健康经营。** 五人实际要求基础粮40.05，再有狼袭试图消耗12。四组实际日粮只消费33.49–36.93（本应40.05），因缺粮及事件，各自仍有严重缺供、健康接近0。年底有库存/5人不等于全年充足；旧现行配方oracle在每个首冬H实验报告2个不匹配，恰有两次候选新劈柴批次，不能称正式守恒测试已经适配。零粮生存机制本身未被取消。

### 只改策略，不改规则的负结果

用同一H双岗、同种子与资源密度，优先高真实季配额13（若无则最高）、独立林场至少6棵不与采集共享，并尝试春前多投资一畦田。原地图最近有8/7季容量的清地候选；最高可用候选11.5/11，却离堆场10.02/8.68格。11/37首粮慢到33/30.75s，实际采集29/31、仅原粮6/6；全年缺粮65.35/56.80秒，最低健康均0，年末健康53.47/58.84、粮0.82/1.14、人口5、仍自产16柴且冬季无缺口。全员步行时间从双岗近站229.85/263.3升至412.25/416.2人秒。**贪高产远站未成功改善健康；必须在生成保障中同时处理可达距离、近处林食密度、独立伐木空间和春播窗口。** 未来不应再只通过提高配额或速度掩盖地图与物流问题。

### 实体石微对照
H seed11在另一零库存局，真实GameAPI下单一个有2个可见石的岩格，单位有效工作时间按N=2倍计，首次实际交付28.75s正好2石、再次同地块清理被拒绝。只证明这个新开局整堆数量/重复拒绝一致，不是逐块耗尽/历史存档完整实现，也没有跑矿冶链。

## 5. 下一步：地图先满足近仓生产前提，再重验生存

独立几何研究在618张地形尺寸/种子样本中用H的季共享配额、≥50粮/年（五人基本需求+20%缓冲）及四个清地2×2站点互不重叠、护林独立≥6可采做布局合格判定，原算法仅187/618符合。保持全图树石总量，从外围向最佳可达营地覆盖圈移植少量树、优先填现有1树地格至2（格配额已满），复验618/618；平均移植2.519棵、最多10棵。该结果是独立几何约束原型，不是本研究运行的生成器、更不是618个真实经营成功。**本研究的H仅改变旧图1–3实体数，未使用这一移植布局。**

推荐先将这一近仓高配额布局研究转成隔离可执行地图候选，要求清晰可再生/有限资源、1–3实体密度、保留确定性种子及旧档。近仓合理距离优先于全图高产；可达石预算至少首矿冶10另留2、否则现有地下场备用；初始无赠料，允许所有合法路线。只在实际新增地、真实采集与付费田用地正确时，让农田和林业自然分工。接下来以5人首冬**无额外人口流失、日粮实际需求充分覆盖（狼袭另核）、第二阶段稳定供粮后健康≥50且实际自产柴覆盖冬需求**作为经济候选，不把本轮这些几乎饿死的样本当正式发版通过。严格零资源第一餐不可能立即到达；量化早期不可避免的短缺与健康下跌，单独寻找更近/更快现场采食，不赠物资，也不强行开放硬人口解锁。

## 6. 近仓布局与首冬：森林总量不变的原生验证

生产源码基底 `45a896e755270a9e3ea1727dd77939ee4062e30e`。下述实测使用其源码树不变，研究脚本分别提交后绑定当时 HEAD、`src` tree 与实际变体源码 SHA256。旧 e787 数据完整保留。两轮只改变隔离新世界生成／合法操作策略，不修改H生产工时、单批产量、季配额、造价、初始库存，也不赠道路或完工产业建筑。

```sh
node build.mjs
node experiments/zero-frontier-research.mjs --layout-pairs=1 --seeds=11,37 > /tmp/layout-pairs.json
node experiments/zero-frontier-research.mjs --modes=camp-steady --layout=near-60 --policy=field-first --seeds=11,37 > /tmp/layout-strategy.json
```

[紧凑机器可读证据](../experiments/fixtures/industry-economics/zero-frontier-layout.json)：6个360秒真实模拟；保留真实动作、实际源摘要、配额、粮柴交付、逐季工时与饥饿分段。两轮使用原生 H 单批1粮与裸手约9.23 s、两采集岗位，没有再跑五年挑战。

### 6.1 守恒布局

区别于早期618张几何研究的全局重新分配，这次直接以**原H同seed地图**为起点，逐棵搬迁已有树记录（保留实际ID、树种、尺寸及转角；复制到目标格的新坐标在其内部），不创建额外树；岩格位置、每格石数、全图树/石数量与随机流保持相同。先用四邻BFS从中央堆场找可到达的干净2×2营地（排除厅、岩、水及堆场；实际营地经GameAPI下单），保守覆盖半径4.04格以容纳树木位置偏移，按每树0.5／每格1季粮计算目标≥15/季。保留中央广场，优先对已有1棵树格补到2，不增加三棵以上；捐树从营地覆盖外优先远端。要求有独立候选护林站（≥12棵、覆盖外至少6棵）、另一个劈柴站及至少3个近仓清地田格。几何候选检查不是在所有未来建造后自动保障道路可达；实际模拟是独立验收。

| seed | 原/约束树量 | 原/约束石量 | 搬迁树数 | 实际营地原→约束季容量 | 营地到仓中心距离 |
|---|---:|---:|---:|---:|---:|
| 11 | 118/118 | 28/28 | 18 | 9.5→17 | 2.51→1.22 |
| 37 | 130/130 | 65/65 | 23 | 9→16.5 | 5.91→1.22 |

两个约束图的实际初始配额平均每年分别68/66，而不是组内加产量；岩石坐标＋实际单位哈希逐字相同、各格可见1–3单位断言均成立。**只验证两个原生种子**，不宣称此种保持原H总量的地图算法618/618通过。起始配额仍是理论可采额，不是年度实际到仓量。

### 6.2 第一轮：同一合法策略，只改变布局

两组均用 `local-floor`：优先6格内的真实高额营地、相同两岗与清障、同样付木1尝试春前豆田；实际用时按居民每个 native leaf tick 计，首粮后的日粮不足与必然首餐等待精确分开。

| seed | 布局 | 首粮/首木/首柴 s | 首粮前欠供 s | 首粮后欠供 s | 真实日粮/40.05 | 狼实际取粮/12 | 年末人口/健康/粮/中央柴 |
|---|---|---|---:|---:|---:|---:|---|
| 11 | 原H | 13.5/34.5/186.25 | 13.5 | 49.00 | 31.938 | 9.447 | 5/11.16/0.61/10 |
| 11 | 约束 | 15.1/40.5/215 | 15.1 | 1.95 | 38.515 | 2.591 | 5/69.99/10.89/10 |
| 37 | 原H | 24.9/27.25/205.75 | 24.9 | 57.55 | 29.527 | 4.473 | 5/0.84/0/10 |
| 37 | 约束 | 15.1/39/214.5 | 15.1 | 4.65 | 38.272 | 7.591 | 5/69.09/5.14/10 |

两seed约束布局的后续断粮分别下降96.0%／91.9%；实际到仓总粮42→52、34→51、全员步行321.85→267.20、297.25→242.25人秒（搬运时间306.05→383.35、381.05→410.45，确有更多货物）。但是首春多下单不等于多播种：11仅一田实际播收5豆，37零田；狼袭时实际库存不足12，不应把狼只能抢几粮称为生存通过。

### 6.3 第二轮：同一约束图，仅调整合法阶段顺序

`field-first` 只排一条清障订单；已有木材先付第一田，完整地实际播种后，若仍有春季时间才排第二田（农事优先3），不连续堆施工占满劳工。仍保留2采集岗位、付木进行护林/劈柴、自产柴覆盖冬季。首年2个豆田各消费1木、实际收5粮，并非直接注粮。

| seed | 第一/第二实际播种 s | 实际两次收获 s | 首粮/首木/首柴 s | 首粮前/后欠供 s | 狼175.2s实际抢粮 | 年末人口/健康/粮/中央柴 |
|---|---|---|---|---|---:|---|
| 11 | 57.55/74.60 | 173.80/175.15 | 15.05/33.75/244.75 | 15.05/0 | 12/12 | 5/70/16.30/10 |
| 37 | 49.75/71.80 | 172.50/176.80 | 18.30/35/223 | 18.30/0 | 12/12 | 5/70/19.10/10 |

两臂到仓粮67／69.5（采集57／59.5、豆田10/10），真实日粮38.695／38.403，欠量1.355／1.647完全发生于首粮前；t150实存12.85／14.15粮，狼到来前t175实存19.60／20.90（在途0），足额承受12粮事件；冬前t270粮18.05／20.85，之后冬日粮15.75全覆盖。自产柴16、真实烧5.4、热欠供0、中央余柴10（另有本地柴垛），5人口全年不减。全部动作都走本项目原生 GameAPI，年劳动账本闭合；全员工作/走路/搬运11为1004.65/255.75/335.50，37为1059.25/195.75/352.75人秒。

**当前证据证明两个seed的严格零库存原型，首餐之后可持续渡过一次完整冬季且足额承受本年狼事件；不是整体游戏平衡已经完成。** 首粮等待仍令健康最低24.8／11.8，需研究合法更近的首餐（不能送粮或取消饥饿）；年末健康受现有营养等影响达70，不等于100。实际经营所选护林站并非完全不重叠，37营地季容量由16.5降至14.5；未来需验证森林再生、实际独立伐木与采集、多年资本/工具/矿冶。旧未迁移配方oracle在每臂仍对两批H劈柴报不匹配，不能宣传正式物料守恒套件已适配。首年策略成果不直接替代现有正式默认，两个阶段的结果作为研究证据保留。

## 7. 第二年矿冶启动：原地续经营而非赠材料（2臂）

最新生产基底 `3eaf67e08216837ee2c60451b5b801080dd58587`，原生实际 `src` 树 `7611376af034e328036507e790724244f2ba5859`。研究脚本执行HEAD `c377ac01eee9389a96132c7ca0caf2438e2e76b6`，两seed相同变体源码 SHA256 `1659b180de137b3a1a27bdf69d13cf36c7383514568d81b59e760a8bd4f89b89`。无新增地图或生产参数变体。命令：

```sh
node build.mjs
node experiments/zero-frontier-research.mjs --tool-frontier=1 --seeds=11,37 > /tmp/tool-frontier.json
node tests/zero-frontier-accounting.mjs
```

[两个完整720秒原生证据](../experiments/fixtures/industry-economics/zero-frontier-tool-chain.json)；每个seed从无资源、厅蓝图、无路的同一真实开局，先执行第6.3节 `field-first`，在实际t360状态直接继续至第二冬t720，没有载入构造库存或重新开局。首工具所需建设合计12木＋10石，首锻造另需1木2矿；同一时刻最多一个新增清障或建设来源，保护采集圈、选净地并预检真实道路可达。矿依原露头（包括已清理岩格）建，按手动目标2矿／1工具逐链启动；未改变正式自动策略。五人原有2采集、2付费豆田、护林、劈柴不关闭。实际GameAPI拒绝两类负控：缺石尝试建铁匠及再次清已耗岩，四次都经真实 `GameSnapshot.compare` 全状态等价。

| seed | t360真实木/粮/柴库存 | 地表石实际到仓总量 | 矿完工/首矿到仓 | 铁匠完工/首工具实际到账 | t720 木/石/矿/工具 |
|---|---|---:|---|---|---|
| 11 | 4/16.30/10 | 8 | 578.75 / 604.75 | 未建/未产 | 1/3/2/0 |
| 37 | 8/19.10/10 | 15 | 501.25 / 512.15 | 654.75 / **676.60** | 0/5/2/1 |

seed37的首工具由真实铁匠岗位完成（独立预期-2铁矿、-1木、+1工具与实际完全相等），地面物料再真实交付中央仓。676.60秒交付的同一native子步冻结旧0.65效率；676.65秒两实际工人共享一份工具，覆盖0.5，效率0.825，采集对应相同6秒基础周期 **9.231→7.273秒（缩短21.2%）**；684.8秒四使用者，1/4覆盖，实际0.7375（记录四舍五入0.738），周期8.136秒。这里是实际被执行工人读取的动态周期，不冒充整个产业的吞吐增幅；并非所有岗位立即满工具。37后续仍真实入库两矿，存量1工具保留到第二冬结束。11不声称已打通首工具。

两局真实首年后日常食物欠供均为0，第二年日粮40.05/40.05、两次狼袭实际均完整付24/24、供暖5.4/5.4，无饥荒/断热/人口减少；t720均5人、健康70，余粮21.25／12.55，中央余柴4。两个完整首冬均有真实自产柴16。**这是1/2合法打通矿冶、2/2连续两年经营安全的实证，不是全地图首工具通过。**

### 7.1 负结果揭示一处真实报价缺陷

seed11在t360后手清两格6成熟树，随后三堆实际各3、2、3石（共8）；建矿后只余3石。先民生的策略要求先有7木再补铁匠剩余石，t579开始连续下达10次合法fell订单，却有9次已完成清苗、木实际全0（第10尚未结束）。同树ID 137与130反复补种再清，被当作有木报价候选。物料oracle按成熟状态独立判断，正确拒绝将幼苗算为木；这是**调度输入报价失真，不是物料凭空消失**。

正式源码 `src/61-game-api.js` 的 `gameApiClearingSites()` 与 `clearCells` 成功回执均用 `job.trees.length*2`（H只缩为1），包括幼苗；而 `clearingQuote` 总木已经基于 `ids.filter(id=>!saplings.has(id))`，实际 `workingRock` 也只有 `mature&&felled` 才产木。下一轮应统一清障报价为确实可交付成熟原料，保护新苗并选择真成熟树，同时考虑剩余2石及12木建设的最短依赖链。此处不在本轮偷偷修正式src或改写历史策略，保留负证据。

### 7.2 森林再生及物料边界

实际同ID的 `sapling→mature` 在t720换季被观测：11九棵、其中八棵进入真实采集范围；37七棵、七棵进入范围。11例ID70（原树）和118（现实补种新ID），37例87（原树）和130（新ID）；均按原生橡木六季，非简单季配额刷新。t360→720实际采集季额度11由15→19、37由13→14.5；成熟发生在观察末端，**证实进入可采范围，未证明这些新成熟树已经在下一季产生采集交付**。手清成熟林格不保留护林stump，清苗0木。末图成熟/苗11=105/44、37=108/58，不能把临时清障当可持续木材产能，也不能从两年推导长期承载力。

H研究使用新的独立 `observeHJob` 及真实actor源核验。每树/格共享季额度、批次1粮（含不足1的尾批）、1成熟树1木、1木8柴、N可见石实体N石、原生矿与铁匠物料契约，皆由实际前后多处库存及在途批次对照。219／216次已核验生产及原料事件，八季全部0失败；明确不等同于整个游戏的一切物料交易（农田通过真实播收/交付账本观察，非此独立配方覆盖）。独立短正负控包括过量/少扣采集源、格超采、伪装林木、错误石实体数、幼苗误产木和错误矿冶配方。旧常规劳动账本默认oracle不变。

## 8. 修复苗木清障报价后的严格720秒对照：正确性已修，节拍尚未全通

正式修复先独立验证（`fc7033b1a7d47cc947ed89143e985b4e9da0bd49`，其后非覆盖叠加兄弟会话变化）：原版AC4新增真实护林29秒自行形成成熟＋幼苗混合及纯幼苗格，红控旧候选纯苗报价2木而正确为0；共享 `clearingTreeWood/clearingJobWood` 依据真实 `treeStateOf`，统一聚合、候选、派单回执、队列剩余木及手工清除时的实际成熟判断。成熟手砍仍2木；苗仍可依法清除，但0木；H只把同一个成熟木常量替换为此前的1，不抬产量。原AI GameAPI契约11/11、现场清障施工3种子＋诊断、经济守恒快速70/70通过。旧历史JSON、正式格数量/生产速度/配额/开局未改。

两个同策略H臂实际源 `dde6fe9c137bfad2f257182897343a119434c713`，运行时研究提交 `fc7033b1a7d47cc947ed89143e985b4e9da0bd49`，另一个seed11石优先的实际研究提交 `b402ea91c26f40c1c44903f24b2c663f87855e48`，**同一个**源树及变体SHA256 `99ec72315930cdb3f90d42e8ca08e59e1f9177ce0d529f26d27089c225450ac5`。保留与旧报价负证据的明确版本区分，不宣称兄弟fisher后续源码已通过同样720s实验。

```sh
node build.mjs
node experiments/zero-frontier-research.mjs --tool-frontier=1 --seeds=11,37 > /tmp/quote-pair.json
node experiments/zero-frontier-research.mjs --tool-frontier=1 --tool-strategy=stone-first --seeds=11 > /tmp/quote-strategy.json
```

[紧凑研究证据（三臂，不是golden）](../experiments/fixtures/industry-economics/zero-frontier-tool-chain-quote-fixed.json)。在同样真实第一年状态继续，五人、两岗采集、两块付费豆田、护林/自然再生、柴火需求均保持；未送物资、不停种、不延长年限。石优先候选只把石和未绑定在途库存放在木订单之前，避免临近入库时重复排木；在途不能付款；新手清只选外围、无幼苗且确有成熟木的格。

| seed / 策略 | 第二年表石首到仓 s | 矿下单/完工 s | 铁匠下单/完工 s | 首工具实际入仓 s | t720木/石/中央矿/工具 |
|---|---:|---|---|---|---|
| 11 / 旧报价（第7节） | 481.75 | 545 / 578.75 | 未下单 | 未产 | 1/3/2/0 |
| 11 / 修报价、原策略 | 481.75 | 545 / 578.75 | 714 / 未完工 | 未产 | 2/2/2/0 |
| 11 / 石优先与在途去重 | 397.25 | 459 / 499.5 | 674 / **715.25** | 未产 | 0/2/0/0 |
| 37 / 修报价、原策略 | 402 | 470 / 501.25 | 613 / 654.75 | **676.60** | 0/5/2/1 |

修报价的11臂已不再清苗：原策略第二年额外六成熟木、四表石（累计12石），714合法下铁匠蓝图，其7木施工材料在t720已送5木，施工进度仍0；石优先在同地图将矿完工提前79.25秒、铁匠下单提前40秒，实建完成后本地缓存已实收2矿，但木输入0、中央木0、一木在途，最后718又依法开了一条外围成熟树清单。首件仍需1木真正入库/进匠铺，以及真实锻造和交付。**严格720秒仍只1/2首工具入仓**，不能把铁匠完工当工具完工。已结束的第三臂没有完整可恢复快照，故不伪造续跑。

37在新报价下与原37轨迹相同：676.60实际交付、下一冻结子步676.65覆盖1/2、采集周期9.231→7.273秒。三个新臂首粮后欠供0、两完整冬供热5.4/5.4、第二年实际日粮40.05/40.05及两次狼袭24/24，均维持5人、健康70；t720余粮分别20.25、12.55、16.25；中央柴4。全部源/配方核验分别209、216、203次，0不匹配；每臂缺石铁匠和重复清岩拒绝仍保持全原生快照等价。11/37在t720真实同ID成熟分别9/7棵，石优先11同样9棵，实采范围容量19/14.5/18.5（先后次序同本段），不声称下一季这些成熟树已经交付粮食。

接下来若继续研究，应针对最后一件锻造用木与建筑材料储备分开规划、预留真实交付时间而非提高效率；可在下一次运行明确保存t720的原生状态，并仅在该真实世界中验证第三年初到工具的时间。保留本轮严格720的负结果，正式报价正确性不依赖研究胜率。

## 9. 真实720存档恢复、首工具到账与最后一木的生产分配

本轮为保持因果可比，明确使用第8节历史H源树 `dde6fe9c137bfad2f257182897343a119434c713`、变体源SHA256 `99ec72315930cdb3f90d42e8ca08e59e1f9177ce0d529f26d27089c225450ac5`，并非后续主线 `bd28c9c8b7fe1368241bed01905036d70e20c31a` 的渔业/住宅/API等变更。A、B均由实际资源全零新世界执行，真实t360时人口、材料、建筑、苗木、采食容量和在途状态完全相同；不更改成熟单位/工具速度/田产/采集季配额/柴火需求、不赠物资/道路、不暂停补种。A为原 `stone-first`，严格720继承已知未通过；B从第二年开始增加8木真实到仓才下铁匠、石缺额价值排序、施工材料已交足且建设实际开始后至多重叠一条外围全成熟清障。不计在途付款，只计其用于避免重复规划。

[两臂及独立恢复实证](../experiments/fixtures/industry-economics/zero-frontier-checkpoint-and-forge-capital.json)（不是golden）。真实存档与快照文件由以下命令持久生成在**仓库外**，不把数百KB存档提交Git、不使用手写库存摘要代替存档。注意需在对应实测源码树运行；新主线可运行新研究，但不等于旧源码复现。源码摘要校验不匹配时拒绝恢复。

```sh
node build.mjs
node experiments/zero-frontier-research.mjs --tool-frontier=1 --tool-strategy=stone-first --seeds=11 --until=780 --stop-after-tool=1 --checkpoint-dir=../frontier-saves > /tmp/frontier-a.json
node experiments/zero-frontier-research.mjs --tool-frontier=1 --tool-strategy=forge-reserve --seeds=11 --until=720 --checkpoint-dir=../frontier-saves > /tmp/frontier-b.json
node experiments/zero-frontier-research.mjs --resume-receipt=/tmp/frontier-a.json --checkpoint-dir=../frontier-saves --until=810 > /tmp/frontier-resume.json
```

### 9.1 t720的真实原生保存与精确恢复边界

两臂实际执行代码HEAD `c390146a86db03abb32e3969fb969a8d1359d576`。t720由游戏`sim.save()`生成原生JSON字符串，并捕获`GameSnapshot.capture()`完整运行态快照；两文件按实际字节写盘、重读核SHA256。保存不改变模拟状态。另一个VM先原生冷读，再恢复**从磁盘反序列化的完整快照**；原活世界未替换。保存文件如下：

| 策略 | 原生保存字节 / SHA256 | 完整快照字节 / SHA256 |
|---|---|---|
| A | 32,897 / `a7594dde28a046cd2790258a9696c18e4966fef0260efb6ff4818abdf726dca3` | 177,185 / `56aa8f8a74e9cc8a3e157c2b785f2c33dd21b45d552524e8ced1666898182a5a` |
| B | 32,760 / `d40dc93b787bda535094800515f0b7e7defb119778e41023756f3741d63398c2` | 176,687 / `f3b92c401bf18ed50331b6757fba6c687aa1edc34682403b9e83fd21ed761ab9` |

普通原生存档冷开：实际720秒、库存、5人口和剩余岩石/活动清障签名相等，但原生档不试图保存每一段正在执行的行走/拾取/施工安排，完整比较报告runtime差异（返回上限50条，不称只有50处）。两臂完整 `GameSnapshot.restore` 比较**0差**，另验每个剩余地表岩实体数/已清岩/活动清障签名；活局对照亦0差。此证据仅涉及两个实际720检查点，尤其当时没有活动清岩批次，不声称所有H动态石任务持久化已完全支持。保存文件有原始SHA256；重新生成时原生保存诊断墙钟时间可能不同，不用旧sha当未来所有保存的golden。

### 9.2 A第三年初真实首工具：锻造不是到账

A原样复现720：铁匠715.25完成、真实2矿已在匠铺、木0；持续同一活局至780，期间无新玩家操作，首锻造 **777.95**（真实-2矿-1木+1工具），780工具仍未入库。第三年初t750.3另有真实劈柴消耗1木8柴，这不是此前第二年的事件。

随后使用实际720完整保存从另一个VM恢复，以同样无新操作的推进逐一核验：起点完整比较0差；780的所有历史观察字段按原紧凑报告0.001精度相等（旧记录柴1.2，原浮点值1.1999999999997388，不称为完整780快照逐字比较）；首锻时间777.95精确重现。真实工具**同一物资ID175**：777.95由铁匠生成、778.5居民认领、781.75实际携带返回、**783.75原生交付到仓** `deliveryDelta.tools=1`；创建与交付ID相同。到仓时5人、健康68、粮6.52、中央柴12、1真实工具，第三年初63.75秒日粮5.7375和狼事件12均足额，物料检查0错。只执行至首工具即停，旧严格720、连续780的失败都不改写为成功；恢复实验证据不是第三完整冬。

### 9.3 B已有完整13木预算仍未产工具：原料定向分配

| 指标（seed11） | A原石优先 | B预留真实8木与缺额调度 |
|---|---:|---:|
| 实际第二年石交付 | 12 | **10** |
| 矿下单/完工 | 459/499.5 | 459/499.5 |
| 首矿中央交付 | 553.5 | 516.5 |
| 铁匠下单/完工 | 674/715.25 | **629/673.5** |
| t720首件到账 | 否 | 否 |
| t720粮/中央柴/健康 | 16.25/4/70 | 12.75/4/70 |

B在t471的矿施工确实已经收到5木且开工，才合法追加一次外围成熟树清障；t629下铁匠时中央及可用木8整、在途木0、实石5，施工实际用了7木，t674中央余木仍1，t678铁匠已收到2矿。原生实际t720保存中最后1木却在 **716.35** 形成针对`woodcutter#6`的`groundLot#156`（`destType=woodcutter,destKey=wood,amount=1`）；铁匠#8本地2矿、0木、中央0木、尚未锻造。A的同类实存档则为`groundLot#160`，同样716.35定向柴场；两臂第二年**没有实际劈柴批次成功**，故这是已核定向预约的资本分配，不是凭空丢木或误把第二年柴火生产当原因。在途不能用来下单；真实8木到账也不足以保证保留锻造部件。下一轮可单独考察工具/取暖真实生产目标对输入预约及安全储备的优先关系，此次不再为求成功改规则或关闭必要柴场。

两个严格720臂实际全年仍保持5人、健康70、首餐后无欠供；第二年实际日粮40.05/40.05，狼24/24，冬热5.4/5.4、无断热，全部独立H源/配方检查0错。B纯策略确实减少2石无效采掘、提前41.75秒完成铁匠，却未打通首件仓储；负结果与A真实恢复成功同样保留。

## 10. Same-unit forest / fishing / field experiment (one year, six arms)

Research only — no production default or published historical fixture was changed.
The six arms ran on engine tree `9502e3a147362347d5a5ba2f00233ff437f8181d`
from main `a4f1f1b88f3d2073a458fd23b1b03db523f155d9`, experiment
revision `6386f547fc3ceb18ea9cf58786ee512345c28227`. The actual resource
rules and transformed source hash are in
`experiments/fixtures/industry-economics/zero-frontier-unified-food.json`.
On an unmodified matching source tree, build with `node build.mjs`, then run
`node experiments/zero-frontier-research.mjs --food-unified=1`. For the short
water accounting/ownership/save contract run `--fish-probe=1`; for all
source anchors without simulating time run `--check-transform=1`.

**Common design.** 90-second seasons; per person annual consumption exactly
8 (1.6/1.6/1.6/3.2). Five people require 40 annually plus 12 for the actual
wolf event; a full winter independently costs 5.4 firewood. Normal bare
speed 0.6: six-second base work becomes ten seconds; a farm action uses
twice the shared base interval (20 bare / 12 full tools). Both bean and
barley yield 8 per plot, their existing crop maturity and frost calendars
are unchanged. The first paid plot costs one real delivered wood. One visible
mature tree or surface stone unit yields one material unit; every forest
tree regenerates .5 food entitlement per season, capped at one total per
cell. Both natural food industries produce at most one food per batch,
with an actual .5 forest tail permitted when entitlement is exhausted.
Fishing retains native adjacency, radius 4.5, minimum three effective
water cells and stable first-built exclusive claim sets, but consumes one
whole available water cell from a **single world seasonal** ledger per
one protein lot. No per-hut replenishment or fish biology is invented.

Population, travel, work interruption, hunger, wolves, weather, energy and
heating execute natively; the H zero-cost hall is an actual blueprint with
an implicit outdoor depot, not a completed industry or gifted inventory.
The zero-price two-job gather/fisher camp still requires 3.33 seconds
construction excluding travel/clearing. Candidate H heat chain costs
4 wood for forestry and 4 for the cutter; 1 wood becomes 8 fuel at 12
full-tool / 20 bare seconds. Two strategies prioritize natural food then
heat; the farm arm uses the **identical forest bridge** to obtain emergency
first food, prioritizes getting the paid bean plot sown before spring ends,
then builds heat infrastructure. No pure-agriculture zero-food start was
asserted: bare beans cannot be first harvested before 162+20 seconds even
with instantaneous construction and transport. The first year's result
is an attainable founding sequence, not a sustainable population limit.

### Actual native deliveries and failures, t=360

All six retained five people; all heat demands were exactly 5.4 met from
16 genuinely produced firewood (no heat shortage). Food numbers below
are actual consumption or deposited lots, not potential calendar yield.

| Seed / route | First food (s) | Food delivered (natural + farm) | Daily / 40 | Wolf / 12 | Post-first-food shortage (s) | End food | End health |
|---|---:|---:|---:|---:|---:|---:|---:|
| 11 forest | 18.90 | 58 + 0 | 38.320 | 12 | 0 | 7.68 | 69.89 |
| 11 fishing | 35.45 | 38 + 0 | 31.076 | 6.578 | 36.20 | 0.35 | 38.82 |
| 11 farm bridge | 18.90 | 59 + 8 | 38.320 | 12 | 0 | 16.68 | 70.00 |
| 37 forest | 15.80 | 58 + 0 | 38.596 | 12 | 0 | 7.40 | 69.94 |
| 37 fishing | 43.55 | 37 + 0 | 31.591 | 5.298 | 32.20 | 0.11 | 42.37 |
| 37 farm bridge | 15.80 | 58 + 8 | 38.596 | 12 | 0 | 15.40 | 70.00 |

The forest/bridge daily shortfall is entirely the initial wait for first
food; fishing is **not** a sufficient diet at these actual sites. Both fish
camps own 20 water cells, of which they harvested only 8–11 per season. The
physical sites are genuinely farther away (seed 11 camp (6,8), nine
conservative path cells from depot; seed 37 (6,7), eight path cells and one
real mature-tree clearance). Both forest camps are about 1.22 world units
from the depot, with 17 mature forest cells / 17 and 16.5 seasonal food
capacity initially. The initial terrain/resource-position digests are
identical across the three arms of each seed. We did not move water, clear
shore obstacles for free, gift stock, or improve fishing yield to hide its
logistics bottleneck. The comparison is therefore a real route comparison,
not an equivalently located intrinsic ingredient-rate test.

Measured work + travel + attributed output haul per deposited food unit:
forest 13.153 / 13.318 person-seconds, fishing 26.684 / 24.350 (seeds
11/37); native processing work itself is about ten person-seconds per
produced unit in each (including incomplete task tail). The fish bottleneck
is much larger walking and haul occupancy, not exhausted seasonal water
quota. One true paid field in each bridge arm was actually sown at
81.25/81.20 seconds and harvested at 186/188.85, with 8 arriving at
186.8/189.65 s. Both had 40 production
person-seconds for sow + harvest, and 5.431/5.650 including field travel and
attributed output haul per received bean unit; land capital/clearing/
construction are additional costs, not included in that ratio. Neither
completed a second spring field; bean maturity alone does not fund the
first meal nor arrive before the actual wolf event. Theoretical five
8-yield parcels cover only routine 40; 7 cover routine and the one 12-food
wolf event before spoilage; no conclusion that this many can be legally
sown by the actual founding crew. In particular, the one-year trial does
not establish long-term forest regeneration or fish population dynamics.

### Source and quota controls

In all six economic runs, independent per-tree/per-cell food, whole
water-cell/food lot, mature wood and H wood-to-fuel observers reported
zero mismatches, zero unknown recipes among observed job callbacks.
The farm harvest is a separate observed native sow/harvest/drop/delivery
chain, not a recipe callback checked by that observer. Actual source
counts, per-season charged IDs, work and transport rows, first/last linked
lots and explicit fiscal negative results are preserved in the compact
fixture. At each season boundary the raw saved ledger key identifies the
**completed** season; site-stat queries already show the **new** season
capacity. Do not subtract a new-season capacity from the old spent map.

Fourteen independent fish oracle positive/fault controls cover unit size,
last cell, consumed-cell repeated harvest, exhaustion, two debits, wrong
quantity/category, foreign/overlapping cell, fraudulent refill and legitimate
new season. The previous thirty independent wood/rock/gather/recipe
controls also remain green. A separate native seed 11 contract ran only
93.5s: first camp owns 20 water with four actually spent by t35.5; duplicate
site rejected with exact before/after snapshot equality. Actual native
save/reopen retained the same world ledger and 16 remaining cells (not a
claim of complete runtime snapshot replay). A legally built second hut's
12 raw water cells overlapped eight, leaving four exclusive. When first
hut was demolished at 60.25, successor gained 12 ownership but only six
unspent, because the six previous debits survived; rebuilt first-site
camp could not refresh them. Ten cells were spent by t90, read-only
preview did not reset, and the first actual summer batch at 93.5
started the next season's ledger. Same-season no-refresh thus has real
GameAPI evidence as well as independent oracle controls.

Recommendation: keep the single-unit and real seasonal ledger anchors
as research candidates. Improve coastal logistics/starting layout first
before changing fish production rate; then test enough annual field
space and spring crew time. Do not automatically promote the six-arm
fixture to golden gameplay requirements or infer five-year viability.

## 11. Comparison with the integer anchors A/B/C (four paired native C arms)

The sibling's [design calculation and runtime facts at e4145b6](https://github.com/eghrhegpe/frosthold/blob/e4145b674833d3fe94c0d854eb6984b08857929c/docs/integer-economy-anchors-experiment.md)
and [reproducible script](https://github.com/eghrhegpe/frosthold/blob/e4145b674833d3fe94c0d854eb6984b08857929c/experiments/integer-economy-anchors.mjs)
are complementary, not a second simulation engine. Source-bound agricultural
calendar and integer land accounting are valuable. Their A/B/C comparisons
are theoretical, with unmodified normal boot facts (including nine prebuilt
fields). D and four new C arms instead run the real native game from zero
resources, zero fields, no completed industry. Starter field endowment is a
different difficulty variable from the quantity/price anchor.

| Anchor | Per-person spring/summer/autumn/winter | Annual / winter share | Barley / beans yield | Bare work per barley / bean food (s) | Five-person barley / bean cells, routine only | Full forest or water cells including 12 wolf (annual capacity only) |
|---|---|---|---|---|---|---:|
| A, theoretical | 2/2/2/2 | 8 / 25% | 8/5 | 5/8 | 5/8 | 13 |
| B, theoretical | 1/2/2/3 | 8 / 37.5% | 8/5 | 5/8 | 5/8 | 13 |
| C, this paired run | 2/2/2/4 | 10 / 40% | 10/8 | 4/5 | 5/7 | 16 |
| D, previous actual trial | 1.6/1.6/1.6/3.2 | 8 / 40% | 8/8 | 5/5 | 5/5 | 13 |

All candidates keep 10 s bare / 6 s full-tool natural food batches of no
more than one food, one seasonal unit per fully stocked forest/water cell,
and 20+20 s bare / 12+12 s tool-equipped crop actions (40/24 person-seconds
per field-year before all travel and loss). A/B/C/D barley has theoretical
2×/2×/2.5×/2× direct labor advantage over gathering; C beans retain 2×
(A/B beans 1.25×). Integer field count must be rounded **by crop**. For
five people including the actual 12-food wolf event, C requires 7 full
barley or 8 bean fields, D 7 of either, A/B 7 barley or 11 bean fields.
C's quarterly five-person demand is 10/10/10/20, annual 50; plus wolf 12
is 62. Even 16 saturated natural cells offer only 64 in annual entitlement;
this neither guarantees delivery nor winter coverage. A/B/D routine
demand 40 (10 full cells) plus same wolf yields 52 (13 cells); C routine
alone requires 13 cells. A's winter has no extra burden; B winter 15;
D 16; C 20. H near-depot forest rings begin at 17 or 16.5 seasonal
capacity, but subsequent forestry/area competition reduce it. C's
20-food winter cannot be supplied by 16 natural cells absent advance stock.

The sibling's calendar use is important: maturityOffsetSec(crop,2,90)=0
means both crops already mature at autumn entry, not that their absolute
maturation times coincide. For spring-sown crops, beans mature at t162,
barley t180. Before winter decay at270 their potential mature intervals
are 108/90 seconds; before early frost at266 (which halves unharvested
yield) 104/86. Native summer automatic farming still uses a soft one-post
limit, so early beans do not guarantee early deliveries. Ignoring all
movement, a 90-second work window fits floor(90/20)=4 bare or floor(90/12)=7
tool-equipped field actions per person. Native farmLaborNeed also uses
its .75 travel factor (3/5 whole actions under that discount), and real
clearing, hauling, construction, travel and frost can further reduce it.
Our single bean field took until t186/188.85 to harvest and 186.8/189.65
to arrive, after the wolf around t175. C's nominal barley yield ten was
**not grown**; these arms planted unchanged eight-yield beans. No
experimental claim for the actual 10-yield barley.

### Strictly matched source and observed route outcomes

D's six-arm receipt remains untouched. C's four arms used exactly the
same source tree 9502e3a147362347d5a5ba2f00233ff437f8181d, run head
7d0fd5d9f7f0bdea44ed915478936ee9295564aa. D transformed SHA256 remained
byte-identical to its original receipt, while C transformed SHA256 is
849ed8c5d881ffb84d861c0ebacb37acfcf75e89ed920c300e559fa7110baa9c.
The derived annual milling reserve 10 follows C's new ration;
neither route activates grain milling. No physical, work, logistics,
price, survival, wolf, forest or heating settings are otherwise changed.
Per pair the initial terrain and trees, complete map, **executed action
receipts**, first meal, deposited totals, sow/harvest, and full
gather/haul times were identical. No D or fish arm was re-run.

Reproduce with matching historical source:
    node build.mjs
    node experiments/zero-frontier-research.mjs --food-unified=1 --food-anchor=C

C defaults to the four forest/farm arms (seed11/37); D remains original
default/six-arm behavior. Both anchors compile with --check-transform=1
without world ticks. Evidence in
experiments/fixtures/industry-economics/zero-frontier-anchor-c.json.

| Seed / route | Actual deposited natural + crop (D=C) | D routine eaten /40 | C routine eaten /50 | D/C wolf taken /12 | D/C post-first-meal shortage s | D/C closing food | D/C closing health |
|---|---:|---:|---:|---:|---:|---:|---:|
| 11 forest | 58+0 | 38.320 | 47.539 | 12 / 9.633 | 0 / 3.25 | 7.68 / .83 | 69.89 / 51.24 |
| 37 forest | 58+0 | 38.596 | 45.011 | 12 / 12 | 0 / 17.55 | 7.40 / .99 | 69.94 / 32.12 |
| 11 forest→farm | 59+8 | 38.320 | 47.900 | 12 / 12 | 0 / 0 | 16.68 / 7.10 | 70 / 69.99 |
| 37 forest→farm | 58+8 | 38.596 | 47.778 | 12 / 12 | 0 / 4.20 | 15.40 / 6.22 | 70 / 70 |

All four C arms cover 360 seconds, retained five people, delivered 16
firewood and met 5.4/5.4 actual winter heat, with no independent
production/source oracle mismatches. First-meal times unchanged
(18.90/15.80s), but C routine shortage amount is larger at that time.

By season **actual** C routine consumption:
- seed11 forest: 7.900 / 9.639 / 10 / 20 out of 10/10/10/20;
  wolf only 9.633 of 12. Smaller wolf loss arises from insufficient
  stock (t175 about 9.66), not successful defense.
- seed37 forest: 8.244 / 9.756 / 9.578 / 17.433; wolf 12. Post-first
  starvation spans 2.2 summer, 3.8 autumn, 11.55 winter seconds.
- seed11 bridge: 7.900 / 10 / 10 / 20; wolf 12. No starvation after
  first meal; actual bean after wolf helps recover stock.
- seed37 bridge: 8.244 / 9.756 / 9.778 / 20; wolf 12. Still 4.2
  seconds summer/autumn shortage even though ending healthy.
  The wolf is a timing problem that late harvest cannot erase.

Like D, C each has exactly one paid field sown at 81.25/81.20s.
Forest gather's actual task+movement+haul cost per deposited food was
13.153/13.318 s, bridge forest cost 13.080/13.025; actual bean
task+walk+haul 5.431/5.650 s, not the theoretical 4 seconds for
unplanted C barley. Extra field/clearing capital remains additional.
Forest alone deposited four fewer units than the full C 62 budget,
notwithstanding positive terminal stock: unmet routine and/or wolf
depletion explain the balance. Mixed beans improve annual balance,
not necessarily uninterrupted food before first harvest. D fishing
historically deposited only 38/37 at its distant legal shore, already
insufficient for D's 52; unchanged delivery would be further from
C's 62. We did not run C fishing and cannot claim an observed result.

### Phase-aware stock display and decision

The sibling stock-only coverage model assumes a full first season.
At C 5 people, 20 food stock, autumn 80 seconds elapsed: the remaining
10 autumn seconds consume 10/9 food; stock 170/9 supports 85 winter
seconds, so coverage = 95s ≈ 1.056 seasons, not 1.5 from assuming a
full autumn. Use firstDuration = 90 - seasonTime, actual continuous
seasonal ration, full future seasons and final fractional duration.
Keep plain stored-food coverage apart from a forecast including
expected harvest/arrivals. This is a design correction, not new UI
implementation. The fixed low-food warning 20 should scale to population
and time to replenishment.

C makes intensive agriculture more valuable but is not a drop-in safe
founding balance until food/crop capital actually bridge first summer,
wolf and winter. D remains the stronger validated zero-resource
benchmark. A/B remain theoretical comparators for exploring start-spring
relief (B) versus winter simplification (A). Keep starting field endowment
independent of the economic anchor; judge genuine delivered food, shortage
windows and unmet demand instead of closing population alone.

## 12. Formal D food/work migration (first independent production slice)

Unlike the research above, this change updates the normal production engine:
continuous seasonal ration 1.6/1.6/1.6/3.2 (8 per resident-year), ordinary
tool speed .6+.4×coverage (only time), 12/20 second farm actions and eight
food per both crop parcels, two gathering posts with .5/tree and 1/cell
per season, maximum one natural food per batch, and two fish posts consuming
exactly one valid water-cell seasonal unit into one protein lot. Former forest
hunting saves keep the shared ledger; old same-season spent amounts in
excess of the new ceiling are not truncated/refunded. New fishery spent
is world/season/cell keyed, independent of its current hut owner.
A depleted hut remains a valid site but stops assignment until the next
season. No per-tick rounding, no crop maturity/frost change, no altered
tool-wear policy or initial resources. Stored meal coverage integrates
remaining time in the actual season; the historical 20-food growth
warning remains a distinct condition.

This is not the H material-price transition: current tree/stone yields,
all building and road prices, upgrades, trade, woodcutter recipe, and
starter settlement stay unchanged. Do not use the former H zero-resource
research receipt as proof that formal zero-stock deployment is safe.
Research source detection explicitly verifies already-applied D anchors;
a new H run on the formal D source is a **new** run, never the prior
historical receipt. Exact historic experiments still require their
recorded run head/source tree.

One actual native seed37 first winter at formal source tree
aafac28697f892c8aa553ba4b4e512788ba32ebe (208bcd2): normal default 86
food, nine free fields, original 12 firewood. Two public paid building
orders (gather, woodcutter) and actual 360s ticks; no gifted stock or
settlement editing. All nine fields delivered 72 raw grain, 22
gathered food deposited, daily 8/8/8/16 fully consumed, wolf12/12,
winter heat5.4/5.4, no shortage, population5, closing food128,
health99.996. Initial fuel carried the winter (no new firewood delivery);
this is **only current ordinary-start evidence**, not H material/zero
starter qualification. The separate original zero-inventory contract
still includes the free starter fields and existing famine grace, another
explicitly different fixture.

Independent short verification on formal production source: real harvest
and economy 70/70, actual ordinary/farm progress 8/8, tool coverage12/12,
gather11/11, forest7/7 including old over-cap read, fish43/43 including actual
worker lot/delivery, native read, overlapping site/depleted/rebuild
and next-season controls, tool careers23/23, balance9/9, zero-start10/10,
farm VM25/25. The short fixture for two workers shrinking to one uses
five parcels (9×12 cannot fit the 90s window with one full-tool worker).
No historical golden was re-recorded; the five-year challenge and full
core were not executed to certify this economic balance. Material/price
coordinated migration and truly zero-stock default remain separate gates.
