# Frosthold 数值平衡实验

直接在项目根目录用 Node 24 复跑。游戏构建需与 src 同步。运行 node build.mjs --check 后依次运行 node experiments/balance/run.mjs 和 node experiments/balance/report.mjs。可单独运行 node experiments/balance/run.mjs base orders，或运行 node experiments/balance/timing.mjs 查看首年逐格播种。默认 8 个并发，可通过 JOBS 调低。中间结果放在系统临时目录，缓存键包含游戏文件及模拟和统计代码的哈希。报告生成时检查全部实验是否齐备。

## 读表

- runs.csv 每次模拟一行，id 可以关联其他表。foodIn 是口粮交付，harvest 是收割原粮，backlog 包括库内原粮、水磨原料、地面和在途的粮食。food 是期末可吃库存。存量和流量分开核算。
- missing 是实际在村人口未满足的日常口粮，missingPct 以实际需求为分母。狼袭和入住另记。empty 是每步结束口粮为零的累计游戏秒，peakEmpty 是最长连续时长。exits 计离开次数，补员不会抹掉离开记录。人口流失会压低以后需求，务必结合 pop 和 avgPop。noFuel 只统计冬季。
- ranks.csv 按同场景同随机序列，将每个参数上下浮动 10% 分别与基线配对。absMissing 为 18 个差值绝对值的平均，minusMissing 和 plusMissing 是各方向带符号均值。同理统计交付、收割、断粮秒数、流失和期末余粮。它衡量设定范围内的敏感度，不能相加或解释为方差贡献。
- actions.csv 汇总 9 组开局行动。starved 和 lost 为发生缺粮或流失的次数，其他结果列为均值。paid 开头的行动实际支付材料并施工。peace 关闭袭击用于分辨原因。reserve 启用固定农职，hand 省去水磨，haul 和 builder 将对应目标设为 1。
- orders.csv 用同一默认随机序列单独重排一个数组。村民和建筑开局各打乱一次，保留对象及田块关系。地面货物每年首次有至少两批无人认领时只打乱这些槽位。distinct 数的是不同经济结果。24 次尝试可能产生同一个交换，不能当作独立样本。natural 为无重排的 9 组基线。
- annual.csv、labor.csv、series.csv 分别给出默认序列的年度账、按人秒统计的工时、每 10 秒的轨迹。包含基线、行动、压力和长测。labor 的 year 与 spring 分别是全年及当年春季，details 是全年明细，不重复相加。生产含岗位计时，搬运含取货、返程、建材配送，走路仅指前往岗位、工地及矿点。idle 包括闲逛，woodWait 是已到劈柴周期但木材不足，arriving 是安置期。
- 因素名与唯一匹配的游戏常量见 sim.mjs 的 factors。speed 同时改两种步速，carrySpeed 只改负重速度。work 不含水磨及手磨。cold 仅改冬季口粮，ration 改全年。raidGap 只改后续间隔。maturity 是成熟积温需求。它们分别独立施加。

## 场景与限制

模拟读取本地 HTML 的游戏脚本，在独立 VM 中禁用绘制、存档和真实时钟回调。每步调用 stepWorld(0.05)，一年 360 秒。逐年校验可食库存、全链粮食守恒、食物分类、人口、作物、工时和消费步数。时间均为游戏秒。默认随机状态加 101 到 808 的 8 个序列只改变开局后的随机过程，同一地图、同一选址。不能外推成所有地图的概率。

starter 为 5 人 9 格田、议事厅手磨，build 在同一开局同时下单民居、劈柴场、水磨和 7 格田，允许迁入。fixed 和 scaled 为隔离承载力的预建场景，均额外预建 12 栋民居，冻结迁入但保留流失。fixed 固定 9 格手磨，scaled 每人 1.8 格加一座水磨。基础口粮均为 86。stock 提高到每人 6 份，two 和 four 指水磨总数。stores 为额外粮仓数，每座 120 容量。压力场景不计预建成本，选址会改变路线。加仓和加磨结果仅适用于实测布局。full 是中央原粮与全局口粮之和达到初始总仓容的时间，不能用它判断单仓剩余空间或停摆。

long 每组跑十年，其余均为五年。模拟验证机制与数值，不覆盖画面、帧率、存取档与玩家临场操作。
