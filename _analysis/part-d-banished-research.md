# Banished（放逐之城，2014）联网调研：设计、数值、规模与口碑

> 调研日期：2026-12-29（UTC+8）。仅使用公开网页；未读取 Frosthold 源码，未访问本机 Banished 安装目录。
> 口径说明：Banished 官方从不公布完整数值表，下文大量数字来自玩家实测、社区 Wiki、数据挖掘（逆向）与媒体采访，均标注来源与版本；**凡标"社区估算/未找到官方来源"的，不要当成设计常量直接抄进 Frosthold 契约**。

---

## 结论要点（先看这 8 条）

1. **它是"无金钱、无战斗、无科技树"的命令经济生存经营游戏**：玩家不直接控制小人，只分配职业、规划建筑与资源；官方商店页明确写"there is no money"、"twenty different occupations"。来源：[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)。
2. **开局是"家庭数 + 有限物资 + 冬季倒计时"的强压力模型**：简单/中等/困难分别为 6/5/4 个家庭；简单送 6 栋木屋、1 个仓库、种子与牲畜，困难几乎无种子、无牲畜、无初始木石（社区整理的精确清单见第 2 节）。来源：[Fandom Wiki - Getting Started](https://banished.fandom.com/wiki/Getting_Started)、[3DM 数据整理帖（2014，v1.0.x）](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
3. **最常被引用的食物消耗"约 100 食物/人/年"是社区估算，不是官方数值**；Fandom 食物页原话是"游戏内未给出每人每年需求，估计约 100kg/人/年（含儿童）"。来源：[Fandom Wiki - Food](https://banished.fandom.com/wiki/Food)。
4. **内容体量是"小而密"而非"大而全"**：官方建筑模板共 **31 个可放置条目**（含道路/桥/隧道 4 项、料堆 1 项），即约 **26 种功能性建筑**；8 种作物、8 种果园作物、3 种牲畜、约 20 种食物、20 个职业。来源：[banished-wiki - Buildings](https://banished-wiki.com/wiki/Buildings)、[banished-wiki - Professions](https://banished-wiki.com/wiki/Professions)、[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)。
5. **口碑是"玩家极爱、媒体中上"的分化结构**：Steam 全语言 37,704 条评测、约 90% 好评（2026-12-29 实时抓取）；Metacritic 73/100（32 家媒体）。媒体一致批评"后期生存压力消失、缺乏目标与反馈、建筑网格僵硬"。来源：[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)、[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))。
6. **销量与收入均为第三方估算**：2015 年 11 月中文媒体引 SteamSpy 称累计 130 万+份、按 $19.99 计约 2,000 万美元；2026 年第三方模型给出的终身口径在 200–300 万份 / 毛收入约 2,200 万–5,600 万美元之间，差异很大。开发者最初预期仅 5 万份。来源：[GameLook（2015）](http://www.gamelook.com.cn/2015/11/234955/)、[Steamlense](https://steamlense.com/game/banished)、[GameRevenueData](https://gamerevenuedata.com/games/banished/)。
7. **长尾靠模组续命，而不是官方更新**：官方 Mod 支持 2014-11 上线；Steam 创意工坊检索快照约 **1,490 个物品**；MegaMod 集成 95+ 个模组、Colonial Charter 是最大的独立大型模组之一（v1.76 仍在传播）。开发者 2017 年后基本停止功能更新，续作 2018 年公布、2022 年最后一篇博客提到"code rot"，此后无官方消息。来源：[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))、[Steam Workshop](https://steamcommunity.com/app/242920/workshop/)、[GamersDecide](https://gamersdecide.com/articles/best-banished-mods)、[Shining Rock 官方博客](https://shiningrocksoftware.com/2022-04-17-code-rot/)。
8. **"十年后仍被比较"的核心是可度量的生存闭环 + 极小体量 + 单开发者传奇**：一个人自研 C++ 引擎、约 5,500+ 开发小时、3 年完成，174MB 安装体积、512MB 内存即可运行；"食物—柴火—衣物—工具—教育—人口"的因果链让每局都有可复盘的失败原因。来源：[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))、[Steam250](https://club.steam250.com/app/242920)、[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)。

---

## 1. 基本事实

| 项目 | 事实 | 来源 |
|---|---|---|
| 发售日 | 2014-02-18（Windows，全球同步）；2014-01-09 官方确认日期 | [Steam 商店页](https://store.steampowered.com/app/242920/Banished/)；[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game)) |
| 开发商/发行商 | Shining Rock Software LLC（一人工作室）；设计师 Luke Hodorowicz；开发始于 2011-08，约 5,500+ 小时 | [Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))；[Steam 商店页](https://store.steampowered.com/app/242920/Banished/) |
| 平台/语言 | 仅 Windows；Steam 页面标注仅英语（界面/完整音频/字幕均为 English）。Mac/Linux 曾在 2016–2017 年跑通但**最终未发布**，官方称停止开发 | [Steam 商店页](https://store.steampowered.com/app/242920/Banished/)；[Shining Rock Devlog 2017](https://shiningrocksoftware.com/devlog/page/5/) |
| 引擎/配置 | 自研引擎（社区与开发者博客均提到"自己写引擎"，C++）；Windows 版要求 DirectX 9.0c（Shader Model 2），最低 512MB 内存、250MB 磁盘、2GHz 双核；推荐 DX11 | [Hacker News 讨论引官方博客](http://www.shturl.cc/00a0225c7df0f5a27ef30d7fb154ea91)；[Steam 商店页](https://store.steampowered.com/app/242920/Banished/) |
| 原价 | $19.99（Steam 首发价；Steam250 记录历史最低价 $4.99，2015-06-17；平均成交价约 $18.16） | [Steam250](https://club.steam250.com/app/242920) |
| Steam 评价（检索日 2026-12-29） | **全部语言 37,704 条，英语 25,681 条中 90% 好评（Very Positive）；近 30 天 78 条中 92% 好评**。第三方聚合站 2026 年快照为约 3.8 万–3.94 万条、90% 正面 | [Steam 商店页](https://store.steampowered.com/app/242920/Banished/)；[Steamlense](https://steamlense.com/game/banished)；[Steam250](https://club.steam250.com/app/242920) |
| Metacritic | **73/100**，基于 32 篇评测，"mixed or average" | [Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))；[Metacritic 入口](https://www.metacritic.com/game/pc/banished) |
| 媒体分项 | IGN 8.3/10、GameSpot 8/10、Game Informer 8/10、Polygon 7.5/10、PC Gamer 70/100、Eurogamer 6/10、The Escapist 3.5/5 | [Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game)) |
| 销量（非官方） | 2015-11 中文媒体引 SteamSpy：发售至当时 **130 万+份**，按 $19.99 估算约 **2,000 万美元**收入；开发者称最初预期仅 5 万份。2026 年第三方模型：Steamlense 估 200–300 万份、毛收入约 $37M–$56.2M（均价按历史折扣约 $18.48）；GameRevenueData 2026-03 模型估终身毛收入 $22.1M、净收入 $13.3M（置信度 96%，非真实回款）。**这些数字口径互不相同，均非官方披露** | [GameLook 2015](http://www.gamelook.com.cn/2015/11/234955/)；[Steamlense](https://steamlense.com/game/banished)；[GameRevenueData](https://gamerevenuedata.com/games/banished/) |
| DLC/资料片 | **未检索到任何官方 DLC 或资料片**；Steam 商店页无 DLC 条目（2026-12-29）。官方后续仅为免费补丁与 Mod 工具。注意：搜索中出现的"You've been banished"成人内容 DLC 是同名电视剧/其他作品的污染结果，与本游戏无关 | [Steam 商店页](https://store.steampowered.com/app/242920/Banished/) |
| 续作 | 2018-09-19 Luke 宣布开发续作；2022-04-17 官网最后一篇博客《Code Rot》提到项目受"代码腐烂"困扰；Wikipedia 称此后开发者沉默、续作是否取消"suggesting development was ceased"（**属推测，未见正式取消公告**）。截至检索日无续作发售或官方复活消息 | [Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))；[Code Rot 博客](https://shiningrocksoftware.com/2022-04-17-code-rot/) |
| 成就 | **36 个 Steam 成就**（Steam 商店页"Includes 36 Steam Achievements"）；无通关/结局条件，成就本质是挑战目标 | [Steam 商店页](https://store.steampowered.com/app/242920/Banished/) |

---

## 2. 核心设计

### 2.1 开局条件

三档难度，官方 Wiki 只确认家庭数与资源"多少"，精确物资表来自 2014 年中文玩家整理（3DM 帖，标注为"搜集整理"）：

| 难度 | 家庭/人口 | 种子/牲畜/建筑 | 初始物资（社区整理，v1.0.x） |
|---|---|---|---|
| Easy | **6 个家庭**；Steam 指南另记成年/儿童约 12/8（数字格式有歧义，见存疑） | 2 枚种植种子 + 2 枚果园种子（可能随机重复）、8 只牲畜、1 个储物仓、**6 栋预制木屋** | 40 件兽皮大衣、2400 食物、50 件工具、150 木材、400 柴火、70 石材、50 铁 |
| Medium | **5 个家庭**；指南记约 10 成年/7 儿童 | 2+2 种子、无牲畜、1 个储物仓 | 30 件大衣、1800 食物、40 工具、120 木材、200 柴火、60 石材、40 铁 |
| Hard | **4 个家庭**；指南记约 8 成年/6（或 5）儿童 | **无任何种子、无牲畜**；1 辆载货马车（容量 2500，占地 2×2） | 20 件大衣、1200 食物、20 工具、100 柴火（该整理表未列木/石/铁，可能为 0 或未记录） |

来源：[Fandom - Getting Started（家庭数与"简单送预制房/种子/牲畜、困难无种子"定性）](https://banished.fandom.com/wiki/Getting_Started)；[3DM 数据整理帖（精确清单）](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)；[Steam 社区指南（人口数口径）](http://www.shturl.cc/0b42f49ae33b220124c1a7eabb48e9ca)。

开局即有 4 个教程（Getting Started / Survival / Food Production / Trade），Fandom 建议先完成教程。来源：[Fandom - Getting Started](https://banished.fandom.com/wiki/Getting_Started)。

### 2.2 地图、地形与气候

- **地图尺寸 3 档**：Small / Medium / Large。逆向工程（Un-Banished，非官方）测得内部半边长 `n = 256 / 384 / 512` 格，**可玩区域为中央 n×n 格**，整张地形（含外围装饰环）为 2n×2n，即 512/768/1024 格。来源：[Un-Banished - Terrain generation](https://tanepiper.github.io/unbanished/topics/terrain)、[Un-Banished - Terrain reference](https://tanepiper.github.io/unbanished/reference/terrain)。
- **地形类型 2 种**：Valleys（河谷，较平坦）、Mountains（山地，可建平地少、更难）。来源：[GOBanished - 场景设置](https://gobanished.de/banished-szenario-kartengroesse-schwierigkeitsgrad-katastrophen/)、[Neoseeker FAQ](https://www.neoseeker.com/banished/faqs/833289-walkthrough.html)。
- **气候 3 档**：Mild / Fair / Harsh（冬季长度与气温不同）。来源：[GOBanished](https://gobanished.de/banished-szenario-kartengroesse-schwierigkeitsgrad-katastrophen/)。
- **种子（Map Seed）**：相同种子+相同地形/气候/尺寸设置生成同一张图；可复制种子分享地图。来源：[Neoseeker FAQ](https://www.neoseeker.com/banished/faqs/833289-walkthrough.html)。
- **灾害开关**：新建游戏可选择是否允许自然灾害（龙卷风等）。来源：[GOBanished](https://gobanished.de/banished-szenario-kartengroesse-schwierigkeitsgrad-katastrophen/)。
- 地形生成与气候、起始条件分别由 `Game/Terrain/*.rsc`、`Game/Climate/*.rsc`、`Game/StartCondition/*.rsc` 定义（逆向口径）。来源：[Un-Banished - Terrain generation](https://tanepiper.github.io/unbanished/topics/terrain)。

### 2.3 建筑、资源、作物、职业的内容规模

**建筑总数**：banished-wiki 的官方建筑模板列出 **31 个条目**，按 6 类组织；扣除道路/桥/隧道 4 项与"料堆（Stock Pile）"这一区域型存放点，**真正的功能性建筑约 26 种**。全部建筑开局即可建造，无科技树/解锁，只受资源与劳工限制。

| 分类 | 条目 |
|---|---|
| 住房 Homes | Wooden House、Stone House、Boarding House（寄宿屋/大屋） |
| 道路与桥隧 | Dirt Road、Stone Road、Bridges、Tunnel |
| 仓储/市场/贸易 | Storage Barn、Stock Pile、Market、Trading Post |
| 城镇服务 | Well、School、Hospital、Town Hall、Chapel、Cemetery |
| 食物生产 | Crop Field、Orchard、Pasture、Fishing Dock、Hunting Cabin、Gatherer's Hut |
| 资源/加工 | Wood Cutter、Forester Lodge、Herbalist、Blacksmith、Tailor、Tavern、Mine、Quarry |

来源：[banished-wiki - Buildings](https://banished-wiki.com/wiki/Buildings)、[GOBanished 全建筑表（v1.0.0 / Build 140210，2014-02）](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)。

**作物/果园/牲畜**：

- 农田 **8 种作物**：beans、squash、cabbage、potatoes、peppers、wheat、corn、pumpkins（另有浆果、蘑菇、洋葱、根茎等采集物，不计入种植）。来源：[Steam 社区指南](http://www.shturl.cc/7b14462cbf17affbd6b42c39d4bb9a52)、[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
- 果园 **8 种**：walnut、chestnut、pecan、pear、peach、plum、cherry、apple。来源：[Steam 社区指南](http://www.shturl.cc/7b14462cbf17affbd6b42c39d4bb9a52)。
- 牧场 **3 种牲畜**：cattle（牛肉+皮革）、sheep（羊肉+羊毛）、chickens（鸡肉+蛋）。来源：[Steam 社区指南](http://www.shturl.cc/7b14462cbf17affbd6b42c39d4bb9a52)。
- Fandom 食物页列出的具体食物约 **21 种**（鱼、鹿肉、牛肉、鸡肉、蛋、浆果、蘑菇、各类水果蔬菜坚果等），并把饮食分为 4 大类（蔬菜、水果、蛋白质、谷物）。来源：[Fandom - Food](https://banished.fandom.com/wiki/Food)、[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)。

**职业数**：Steam 官方介绍称"**twenty different occupations**"。banished-wiki 职业模板列出 20 个岗位/身份：

- 资源：Forester、Miner、Stonecutter、Woodcutter；
- 食物：Farmer、Fisherman、Gatherer、Herdsman、Hunter；
- 加工：Blacksmith、Brewer、Tailor；
- 其他：Builder、Cleric、Herbalist、Laborer、Physician、Teacher、Trader、Vendor。

其中未分配职业的居民自动成为 Laborer；职业可随时转换，无工作时专业工人也会去做苦力。来源：[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)、[banished-wiki - Professions](https://banished-wiki.com/wiki/Professions)。

**商品/交易品**：3DM 整理的可交易品覆盖谷物/水果/蔬菜/鱼、蛋、木材、肉类、柴火、草药、羊毛/铁、煤、石材、工具/酒、钢具/皮革、兽皮/羊毛大衣/保暖大衣等约 20 个交易品类；种子、牲畜、食物、日用品、综合商共 5 类商人。来源：[3DM 数据帖（价格与商人）](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。

### 2.4 每个居民是否独立模拟

**是，个体级模拟是 Banished 的核心卖点**。Fandom Citizen 页明确：每个居民有自己的优先级——饿了回家、冷了回家或去邻居家取暖、抑郁时会去能让自己开心的地方闲逛而非工作；会从城镇仓库/市场把食物和柴火运回自己家；选中单个居民可查看健康、幸福、教育、职业、当前动作、携带物品，并可跟随视角、定位其家与工作地。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)。

居民属性至少包括：

- **年龄/生命周期**：出生、成长、结婚、生育、衰老、死亡；初始移民与后续世代不同（初始居民被视为受过教育）。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)。
- **家庭与住房**：一户一屋、每屋最多 5 人（一个家庭）；成年人需有空屋才能配对、搬入并生育；寄宿屋（Boarding House）供无家可归者/流民暂住，最多 5 个家庭。来源：[GOBanished 建筑表](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)、[Steam 指南](http://www.shturl.cc/0b42f49ae33b220124c1a7eabb48e9ca)。
- **教育**：学校提供教育；Fandom 称受教育者约有 **30% 生产力加成**、能携带更多物品、更少引发火灾，并降低工伤死亡与分娩死亡风险；教育只提高效率、不提高行走速度，因此站立型岗位（铁匠、渔夫）收益大于走动型岗位（护林、采集）。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)。
- **健康/幸福/温暖**：健康取决于饮食多样性、草药与衣物；幸福影响工作空闲率；寒冷、饥饿、疾病、死亡、失业会降低幸福，出生/结婚/市场/水井/酒馆/贸易站/墓地/教堂等提升幸福；矿山、采石场等工业建筑会降低附近居民幸福。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[Steam 社区指南](http://www.shturl.cc/8f0505585a58535261d390bb198f41dc)。
- **工具/衣物/库存**：工具会周期性损耗（采矿、农耕等高频岗位更快），需铁匠持续生产；衣物分兽皮大衣、羊毛大衣、保暖大衣三级；居民有个人携带库存与家庭库存（食物、柴火）。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
- **职业/通勤**：居民自动寻路，道路提速（3DM 实测泥路比草地快约 20%，石路再快约 20%——**玩家观察值**）；工作地、住房、市场、仓库距离直接影响有效工作时间。来源：[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)、[GOBanished（市场覆盖与通勤）](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)。

### 2.5 寻路、仓储优先级、市场与贸易

- **仓储优先级**：居民会去仓库/市场取食物、柴火等运回自家；市场在覆盖范围内把生产物集中分发，居民无需长途往返仓库，从而提升生产力。市场的覆盖半径是放置与布局的核心参数。来源：[GOBanished（市场作用圈）](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)、[日语 Wiki 市场条目](https://w.atwiki.jp/banished/pages/24.html)。
- **容量（3DM 整理，玩家实测）**：储物仓约 6000 体积；集市约 10000；贸易站约 20000；料堆每格约 1000；食物体积 1（蘑菇 4）、木材 44、柴火 16、石/煤 60、铁 100、工具/衣物/皮革/羊毛 10。来源：[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
- **贸易站**：建在水边（贸易船/商人到达），最多约 20 名商人（GOBanished v1.0.0 表）；商人分为种子、牲畜、食物、日用品、综合五类；订购商品需加收约 25%（3DM 整理价格表）。来源：[GOBanished](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)、[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
- **商队频率**：Steam 指南有"商人约每 5 个季节到来一次、随人口增加而更频繁"的说法；3DM 则称"前 50 年约每年一次、之后约半年一次，但不确定"。**两者口径冲突，且"季节"在游戏术语中可能指一整年（见存疑），无官方周期常量**。来源：[Steam 指南](http://www.shturl.cc/0624bfc1f2f1a96df8ca7c773b649457)、[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
- **贸易风险**：官方介绍明确"漫长的贸易路线可能带来国外疾病"；接受流民同样增加疾病概率。来源：[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)、[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)。

### 2.6 灾难、流民与"通关"

- **灾难/负面事件**（Fandom 灾难页分类）：饥荒（Starvation）、早霜/天气（Weather，过早降温毁掉作物）、寒冷冻死（Freezing）、虫害（Infestations，可传染同类作物/牲畜）、疾病（Sickness，健康差更易染病，医院遏制扩散）、龙卷风（Tornadoes，"非常罕见"，可毁建筑/作物并杀死牲畜与居民）、火灾（Fires，居民从最近水源取水扑救，远离河湖需水井）。来源：[Fandom - Disasters](https://banished.fandom.com/wiki/Disasters)。
- **流民（Nomads）**：需要先有 **Town Hall + Market + Trading Post**（市场/贸易站可以只是规划脚印），流民会偶尔到达；他们是快速补充成年人口的方式，但未受教育、可能带疾病，玩家可拒绝。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[Steam 指南](http://www.shturl.cc/0624bfc1f2f1a96df8ca7c773b649457)。
- **没有"通关"**：游戏无终局目标，可无限进行直到全部饿死/冻死或玩家主动结束；36 个成就属于挑战型目标。媒体批评其"后期缺乏 end game goal"。来源：[Wikipedia 引 The Escapist 评测](https://en.wikipedia.org/wiki/Banished_(video_game))、[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)。

---

## 3. 关键平衡数值（含版本与口径）

> 下表"社区实测"主要来自 2014 年 v1.0.x 玩家整理（3DM 帖）与 Steam 指南；**官方只确认机制，不确认这些常数**。不同版本（尤其 1.0.7）可能调整，引用时建议标注"约/社区口径"。

### 3.1 食物与燃料

| 项目 | 数值/区间 | 口径与版本 | 来源 |
|---|---|---|---|
| 每人每年食物消耗 | **约 100 食物/人/年（含儿童）**；Fandom 明确"游戏内未给出，估计约 100kg"；Steam 社区普遍建议额外 25%–50% 冗余 | 社区估算，非官方；儿童与成人消耗量相同（社区共识） | [Fandom - Food](https://banished.fandom.com/wiki/Food)、[Steam 指南](http://www.shturl.cc/d3dec42e4a08f972e3f979b7d3eae3ca)、[Steam 讨论](http://www.shturl.cc/4dfb4932c2c18ec8dc2d8e09b8d77c6a) |
| 食物四类与健康 | 谷物、水果、蔬菜、蛋白质（肉/坚果）；单一食物可存活但多样性影响健康；草药补健康，医院只处理流行病 | 机制官方 Wiki 确认；具体权重未公开 | [Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[Steam 指南](http://www.shturl.cc/5b490f9cb5dc664bbc5474cc3bad79b1) |
| 取暖温度阈值 | 气温低于约 **10°C** 时住房才消耗柴火（3DM 实测）；柴火与煤炭取暖效果相同 | 玩家实测，非官方 | [3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026) |
| 每屋燃料消耗 | 社区口径：木屋约 **25–30 柴火/年**、石屋约 **15 柴火/年**（随气温、人口、煤替代浮动）；3DM 相对比例为整栋木屋:石屋:寄宿屋 ≈ **1.5:1.0:1.5**，按每户均摊则为 **1.5:1.0:0.3**（寄宿屋 5 户） | 两套社区口径并存；"25/成人/年"的说法也见于 Steam 讨论，与"每屋"口径不完全等价 | [MMOBase 指南](https://www.mmobase.de/spiele/banished/)、[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)、[Steam 讨论](http://www.shturl.cc/71aaa98ff8fd57a6c79f12b336da6231) |

### 3.2 建筑造价与工人上限（v1.0.0 / Build 140210 表）

| 建筑 | 占地 | 木材 | 石材 | 铁 | 建造劳工 | 容量/工人上限 |
|---|---|---:|---:|---:|---:|---|
| Wooden House 木屋 | 4×4(+1路) | 16 | 8 | — | 10 | 5 居民/1 家庭 |
| Stone House 石屋 | 4×4(+1) | 24 | 40 | 10（Steam 指南口径；GOBanished 表铁列显示为"–"，存版本/排版差异） | 10 | 5 居民/1 家庭 |
| Boarding House 寄宿屋 | 14×16(+1) | 100 | 45 | — | 150 | 5 个家庭 |
| Storage Barn 储物仓 | 5×6(+2) | 48 | 16 | — | 60 | 仓容约 6000（3DM） |
| Market 市场 | 12+2×12+2 | 58 | 62 | 40 | 100 | GOBanished 记最多 25 名商贩；日语 Wiki 记 12 名零售员（**口径冲突**） |
| Trading Post 贸易站 | 12×10(+1) | 62 | 80 | 40 | 140 | 20 名商人；仓容约 20000（3DM） |
| School 学校 | 5×7(+1) | 50 | 50 | 16 | 80 | 1 教师 / 20 学生 |
| Hospital 医院 | 7×6(+1) | 52 | 78 | 32 | 150 | 1 医生 / 30 病人 |
| Chapel 教堂 | 8×11(+1) | 50 | 130 | 30 | 150 | 1 牧师 / 200 信徒 |
| Cemetery 墓地 | 7×7 至 20×20 | — | 24–76 | — | 24–76 | 144 个坟墓 |
| Town Hall 市政厅 | 10×8(+1) | 63（日语 Wiki 作 62） | 124 | 48 | 160 | 无生产，解锁统计/报告 |
| Well 水井 | 1+1×1+1 | 4 | 40 | — | 80 | 灭火/幸福 |
| Gatherer's Hut 采集屋 | 7×4(+1) | 30 | 12 | — | 45 | 4 采集工（3DM 称 1 人效率最高） |
| Hunting Cabin 狩猎屋 | 8×5(+1) | 54（MMOBase 作 34，**版本差异**） | 12 | — | 45 | GOBanished 记 3 猎人；3DM 称最多 4 人 |
| Fishing Dock 渔屋 | 4×8(+1) | 30 | 16 | — | 45 | 4 渔民 |
| Forester Lodge 护林屋 | 8×5(+1) | 54 | 12 | — | 45 | 4 护林员 |
| Wood Cutter 劈柴场 | 6×6(+1) | 24 | 8 | — | 45 | 1 樵夫 |
| Herbalist 草药铺 | 6×6(+1) | 30 | 12 | — | 45 | 4 草药师（3DM 称最多 2 人） |
| Blacksmith 铁匠铺 | 7×4(+1) | 55 | 32 | 32 | 90 | 1 铁匠 |
| Tailor 裁缝铺 | 7×5(+1) | 32 | 48 | 16 | 80 | 1 裁缝 |
| Tavern 酒馆 | 6×6(+1) | 52 | 12 | 20 | 90 | 1 酿酒师 |
| Quarry 采石场 | 21×16(+1) | 80 | 40 | — | 100 | 30 采石工 |
| Mine 矿井 | 12×11(+1) | 48 | 68 | — | 100 | 30 矿工 |
| Pasture 牧场 | 7×7 至 20×20 | 24–76 | — | — | — | 2 牧民；容量按占地：鸡约 1 只/6 格、羊 1 只/16 格、牛 1 只/20 格（GOBanished 另给上限 66 鸡/25 羊/20 牛） |
| Crop Field 农田 | 4×4 至 15×15 | — | — | — | — | 最多 6 农民（3DM/社区常用 11×11、1 人） |
| Orchard 果园 | 4×4 至 15×15 | — | — | — | — | 最多 4 农民 |

来源：[GOBanished 全建筑表](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)、[日语 atwiki 建筑页](https://w.atwiki.jp/banished/pages/24.html)、[Steam 完整指南（木屋/石屋/裁缝等）](http://www.shturl.cc/dd21dfdf1b8e71c35300ccf048a11c13)、[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)、[MMOBase](https://www.mmobase.de/spiele/banished/)。

### 3.3 年产/产出区间（社区实测，非官方公式）

| 岗位/产业 | 观察到的产出 | 口径 |
|---|---|---|
| 采集 | 1 名工人在密林约 **600–900 食物/年**（3DM） | 取决于林地密度、距离与教育；Fandom 称采集在"移除了石铁的密林"峰值 |
| 渔业 | 每座渔屋（约 2 人）按水域占比：1/3 水面约 **400–500**、1/2 约 **600–700**、2/3 约 **800–900 食物/年**（3DM 观察） | 水域面积与周围障碍（桥/贸易站/其他渔屋）显著影响 |
| 狩猎 | 约 **3 只鹿/年/人**；3DM 整理口径 1 鹿≈**160 肉+4 皮革**（教育后 200 肉+6 皮） | 鹿群会被猎尽，需可持续；具体数值为玩家整理 |
| 劈柴 | 1 人约处理 **150 木材/年→450 柴火**（教育后约 600）；3DM 另记"最多见过 700+ 柴火/年" | 1 木→3 柴（教育后 4 柴） |
| 农田 | 每格基础产值约 **5 食物**（教育后 7）；农民每年约 1/3 时间在田里；社区推荐 11×11/1 人 | 随作物、气温、季节变化 |
| 果园 | 每棵树约 **25 食物**（教育后 32.5）；3DM 估算 15×15 规划约 40 棵树、每格产值约 5.8 | 果园生长慢、受早霜影响 |
| 牧场 | 3DM 按对/年估算：鸡约 24 蛋+鸡肉；羊约 6 羊毛+羊肉；牛约 4 皮革+牛肉（肉量按其口径约 160/头，教育后提升） | 玩家经济模型，非官方 |
| 铁匠 | 1 木+1 铁→1 工具（教育后 2 件）；实测上限约 **150 件工具/年**；钢具另需煤 | 工具持续损耗 |
| 裁缝 | 2 皮革或 2 羊毛→1 件大衣（教育后 2 件）；实测上限约 **180 件/年**；保暖大衣需 2 羊毛+2 皮革 | 3DM 贸易比价认为皮大衣/保暖衣在未教育时可能"亏"，羊毛大衣更划算 |
| 酒馆 | 30 水果→7 麦酒（教育后 10）；实测上限约 **600 桶/年**（3DM）；麦酒单价 8、可提升幸福 | 小麦酿酒（100 小麦→7 酒）被 3DM 判定为低效 |

来源：[3DM 数据帖（含教育前后产出对照表）](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)、[Fandom - Getting Started](https://banished.fandom.com/wiki/Getting_Started)、[Steam 指南（11×11 农田等经验）](http://www.shturl.cc/d3dec42e4a08f972e3f979b7d3eae3ca)。

### 3.4 教育、健康、幸福与人口增长

- **教育加成**：Fandom 通用口径约 **+30% 生产力**、可携带更多物品、降低火灾与意外死亡；3DM 给出分产业倍率（如粮食每格 5→7、狩猎肉 160→200、皮革 4→6、伐木 1 木 3 柴→4 柴、铁匠/裁缝教育后单次产出翻倍等）。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[3DM](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
- **学校/医院容量**：学校 1 教师/20 学生；医院 1 医生/30 病人。来源：[GOBanished](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)。
- **幸福机制（定性为主）**：食物、衣物、工具、市场覆盖、水井、酒馆、贸易站、墓地、教堂、出生/结婚提升幸福；死亡、疾病、饥饿、寒冷、矿山/采石场邻近降低幸福；不幸福的居民会更多 idle，直接影响产出。**没有公开的幸福数值公式**。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[Steam FAQ 指南](http://www.shturl.cc/8f0505585a58535261d390bb198f41dc)。
- **人口增长条件**：成年男女配对 + 有空屋 + 居民满意/健康；每屋最多约 3 个孩子（社区说法）；女性生育年龄上限约 40 岁（Steam 指南），Mod 说明称原版婚姻/生育窗口约 15–40/15–45（**Mod 作者转述，非官方**）。来源：[Steam 指南](http://www.shturl.cc/d3dec42e4a08f972e3f979b7d3eae3ca)、[Steam 讨论](http://www.shturl.cc/86bb8646b368e1facd329ffeb6021084)、[Nexus Mods - One is One 说明](https://www.nexusmods.com/banished/mods/144)。
- **年龄换算（存在冲突）**：多数社区实测与 Mod 说明为 **1 游戏年≈5 个人类年**（如新生儿约 2 个游戏年到 10 岁）；也有旧帖称"4 年/游戏年"。无学校时 10 岁成为劳力，有学校时 10 岁入学、约 18–22 岁毕业（人类年龄）。来源：[Steam 讨论（事件日志实测）](http://www.shturl.cc/b1b7b2dd227ae9d071066a53038581da)、[Steam 讨论（10 岁/毕业年龄）](http://www.shturl.cc/86bb8646b368e1facd329ffeb6021084)、[Nexus Mods](https://www.nexusmods.com/banished/mods/144)、[NeoGAF 旧帖（4–5 年口径）](https://www.neogaf.com/threads/banished-ot-its-like-simtown-but-by-one-guy-instead-of-maxis-oh-and-its-great.767594/page-12)。

### 3.5 时间流速

- 开发者 Luke Hodorowicz 在 2013-05 采访中称：**正常速度一个季节约 15 分钟、一整年约 1 小时；10 倍速约 6 分钟/年**（发售前口径）。来源：[Prima Games 开发者采访](https://primagames.com/gaming/banished-interview-with-developer-luke-hodorowicz)。
- 日语 Wiki 记录发售后口径：正常约 1 小时/年，最快约 10 分钟/年（"快 10 倍"的描述与 6 分钟略有出入，可能来自版本或取整）。来源：[atwiki 模拟速度](https://w.atwiki.jp/banished/pages/142.html)。
- 逆向工程：引擎以整数微秒计时，**1 游戏年 = 3600 游戏秒（速度 1 时）**，共 12 个月；速度档为 **1/2/5/10**，每帧执行对应次数的模拟迭代。来源：[Un-Banished - Game loop](https://tanepiper.github.io/unbanished/topics/game-loop)。

### 3.6 工具/衣物消耗速率

**未找到官方或可靠的逐年消耗常数。** 可确认的只有：工具会随工作周期性磨损（采矿、农耕等高频职业更快），需铁匠补充；衣物分三级，会随时间损耗，需裁缝持续生产；社区经验是"工具/衣物断供会导致居民离岗去取，显著降低有效工时"，但具体寿命（如一件大衣穿几年）在公开资料中未见一致数字。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)、[3DM 数据帖（机制定性）](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。

---

## 4. 内容与系统深度、资产体量、Mod 生态

### 4.1 文件/资产体量

- 第三方统计：安装占用约 **174 MB**（182,364,752 字节），下载约 **104 MB**（108,650,368 字节）；Steam 商店最低要求写 250MB 可用空间。来源：[Steam250](https://club.steam250.com/app/242920)、[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)。
- **未找到官方公布的模型/贴图/音效/配乐数量或资产清单**。可确认的是：音乐与测试由开发者兄弟 Joseph Hodorowicz 参与（社区指南转述）；游戏为写实风格 3D 低面数资产，整体以"小体量、可在低配机运行"为特征。来源：[Steam 指南](http://www.shturl.cc/d81a7a2eb5aa21317d06b3729015a27c)。

### 4.2 官方 Mod 支持与工坊规模

- 官方 Mod 支持 2014-07 公布、**2014-11 正式引入**；Mod 以 `.pkm` 等数据包形式分发，Steam 版可直接订阅创意工坊，DRM-Free/GOG 版需第三方手动安装。来源：[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))、[Steam 指南（安装方式）](http://www.shturl.cc/af946402e30faae46afd6a3c2954ac16)。
- Steam 创意工坊条目数：搜索快照显示 **"Items posted in this Workshop: 1,490"**，集合（Collections）约 540 个（**检索时动态值，会随时间变化**）。来源：[Steam Workshop 快照](https://steamcommunity.com/app/242920/workshop/)（经搜索结果镜像：[条目计数页](http://www.shturl.cc/7efa8850fe32634d862bb61f737fe84c)）。
- 大型 Mod：
  - **MegaMod**：由 Colonial Charter 作者团队整合，媒体称包含 **95+ 个 Mod**，新增开局条件、地形、建筑、作物、工具与 UI 改进等，是"mod of all mods"。来源：[GamersDecide（2024）](https://gamersdecide.com/articles/best-banished-mods)、[Respawnage（2024）](https://www.respawnage.com/gaming/best-banished-mods)。
  - **Colonial Charter（CC）**：大型殖民主题 overhaul，工坊长期维护版本如 **1.76 "Journey"**；社区还衍生 Colonial Charter Turbo 等整合。来源：[Steam Workshop 合集页](http://www.shturl.cc/0b5b4992f20f04ce1de518461056e36f)、[Steam 指南](http://www.shturl.cc/0624bfc1f2f1a96df8ca7c773b649457)。
  - 其他流行 Mod：New Medieval Town、One Year is One Year（改年龄速率）、Debug Menu、更大型地图（Larger/Huge）、新作物/畜牧/建筑等。来源：[Steam 讨论 2025-11](http://www.shturl.cc/1a4e5061d71e96b7b1b03859ccdb5f99)、[Nexus Mods](https://www.nexusmods.com/banished/mods/144)。

### 4.3 更新与社区活跃度（截至 2026-12）

- 2017 年开发者发布 1.0.7 Beta（2017-02/03 多篇 devlog），新增 Mod 可用资源标志、资源限制、无硬内存上限的分配器等；社区广泛引用"2017-09 后基本无功能更新，官方称除重大 bug 外不再更新，Mac/Linux 停止开发"。来源：[Shining Rock Devlog 第 5 页](https://shiningrocksoftware.com/devlog/page/5/)、[Steam 社区问答转述](http://www.shturl.cc/e7ac680e75685b53f4abcfc413f5e471)。
- 官网最后一篇博客为 2022-04-17《Code Rot》；此后无公开更新。来源：[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))、[Code Rot](https://shiningrocksoftware.com/2022-04-17-code-rot/)。
- 社区仍活跃：Steam 讨论区在 **2025 年 7 月、11 月**仍有新帖（求 Mod、讨论续作、2025 年仍在推荐 MegaMod 9 / CC 1.76）；第三方评测/数据站 2026 年仍在更新。来源：[Steam 讨论 2025-07](http://www.shturl.cc/3a4d2a7b15ff8d4590251ce04b6b798c)、[Steam 讨论 2025-11](http://www.shturl.cc/1a4e5061d71e96b7b1b03859ccdb5f99)、[Steamlense 2026 快照](https://steamlense.com/game/banished)。
- 玩家时长（弱证据）：第三方游戏时长聚合站的搜索摘要称主线约 16 小时、全收集约 92.5 小时；**本次未取得 HowLongToBeat 一手页面，仅作参考**。

---

## 5. 玩家口碑与批评（正反并陈）

### 5.1 正面：为什么耐玩、为什么被反复比较

- **极简、无战斗、无金钱**：IGN 认为它用"没有货币"制造难度，而非靠金钱；Game Informer 把它比作 Dwarf Fortress/Towns 但更易上手、画面更好。来源：[Wikipedia 引 IGN/Game Informer](https://en.wikipedia.org/wiki/Banished_(video_game))。
- **早期生存压迫感与因果链**：食物、柴火、衣物、工具、疾病、早霜、火灾层层联动；玩家评价"每一次死亡都能回溯到具体短缺"。PC Gamer 称它是城建游戏里的"不错的节奏变化"。来源：[Wikipedia 引 PC Gamer](https://en.wikipedia.org/wiki/Banished_(video_game))、[GameLook 中文复盘](http://www.gamelook.com.cn/2015/11/234955/)。
- **个体模拟带来的共情与叙事**：居民会回家吃饭、取暖、结婚、生育、衰老、死亡；Fandom 强调"他们不是无脑工人"。来源：[Fandom - Citizen](https://banished.fandom.com/wiki/Citizen)。
- **单开发者传奇与时代窗口**：2011–2014 单人自研引擎、约 5,500 小时；恰逢 SimCity 2013 口碑崩塌，玩家寻找替代物，开发者称这是超预期的重要因素。来源：[GameLook 采访整理](http://www.gamelook.com.cn/2015/11/234955/)、[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))。
- **可重玩性与模组长尾**：随机种子、3 种地形/气候/难度、无固定通关；MegaMod/Colonial Charter 把内容量放大数倍，社区十年持续产出。来源：[Neoseeker（种子机制）](https://www.neoseeker.com/banished/faqs/833289-walkthrough.html)、[GamersDecide](https://gamersdecide.com/articles/best-banished-mods)。
- **"慢节奏/放松"标签**：Steam 玩家自定义标签含 Relaxing、Sandbox、Singleplayer；1 倍速约 1 小时/年，适合挂机观察。来源：[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)、[Steam 讨论（1x 速度体验）](http://www.shturl.cc/29d1a88dad61d0280f3f1e880028aea)。
- **长期地位**：RPS 2020 年把它列入 PC 最佳经营游戏前十。来源：[Wikipedia 引 RPS](https://en.wikipedia.org/wiki/Banished_(video_game))、[RPS 原文](https://www.rockpapershotgun.com/2020/11/24/best-management-games-on-pc-2020/)。

### 5.2 负面：公平呈现，避免只夸

- **后期压力衰减、缺少终局目标**：PC Gamer 明确指出"随着人口增长，生存不再是重点，城市管理接管"；The Escapist 称"不用太久就能看完所有内容"，且没有真正的 end game，成就不足以维持动力。来源：[Wikipedia 引 PC Gamer / The Escapist](https://en.wikipedia.org/wiki/Banished_(video_game))。
- **反馈不足、信息不透明**：Polygon 称游戏更像"生存模拟"而非城建模拟，且很难让玩家明确感知行为结果；Eurogamer 同样抱怨难以获得信息。来源：[Wikipedia 引 Polygon / Eurogamer](https://en.wikipedia.org/wiki/Banished_(video_game))。
- **网格与布局僵硬、玩法公式化**：Eurogamer 批评必须在严格网格上建造，模式化。来源：[Wikipedia 引 Eurogamer](https://en.wikipedia.org/wiki/Banished_(video_game))。
- **平衡争议**：社区数据帖显示部分产业链在未教育状态下经济上"亏本"（皮大衣、保暖大衣、小麦酿酒、钢具），采矿/采石场资源有限且留下永久坑洞；教育前后差距大，前期容错低。来源：[3DM 数据帖](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
- **内容深度有限、无战斗/无外部冲突**：没有战争、外交、事件链与科技树，后期主要是数字扩张；这既是风格选择也是批评点。来源：[Wikipedia（无战斗设计与 Anno 影响）](https://en.wikipedia.org/wiki/Banished_(video_game))、[Steam 讨论（玩家期待续作增加内容）](http://www.shturl.cc/3a4d2a7b15ff8d4590251ce04b6b798c)。
- **技术与交付瑕疵**：仅英文、无官方 Mac/Linux；大型城镇的对象数量与内存曾是问题（1.0.7 才更换无硬上限的内存分配器）；2017 年后停止更新，续作悬空。来源：[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)、[Shining Rock Devlog](https://shiningrocksoftware.com/devlog/page/5/)。
- **评测分数本身分化**：Metacritic 73（mixed/average），Eurogamer 6/10；Steam 好评率虽高，但"好评"更多来自早期体验与情感认同，不能等同于内容完备度。来源：[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))、[Steam 商店页](https://store.steampowered.com/app/242920/Banished/)。

---

## 6. 可度量对照维度（供 Frosthold 逐项填数）

> 用法：左列是"赢"的维度，中列是 Banished 已取证的客观事实与数字（带来源），右列留给 Frosthold 对比时填写。建议 Frosthold 一侧也坚持"官方常量 / 实测 / 社区估计"三档标注，避免把社区估算当契约。

| 维度 | Banished 客观事实（2026-12 调研） | Frosthold 待填（本报告不读源码，留空） |
|---|---|---|
| ① 内容广度：建筑/作物/职业/商品数 | 约 26 种功能性建筑（模板 31 项含道路与料堆）；8 作物+8 果园+3 牲畜；约 20 种食物、20 个职业；约 20+ 交易品类。来源：[banished-wiki Buildings](https://banished-wiki.com/wiki/Buildings)、[Professions](https://banished-wiki.com/wiki/Professions)、[Steam](https://store.steampowered.com/app/242920/Banished/) | 建筑 __；作物/食材 __；职业/岗位 __；商品 __ |
| ② 模拟深度：个体代理属性 | 每居民有年龄、家庭/婚姻、教育、健康、幸福、温暖、职业、个人库存与家庭库存、当前动作、寻路与通勤；可跟随/定位。来源：[Fandom Citizen](https://banished.fandom.com/wiki/Citizen) | 个体字段 __；是否有家庭/年龄/教育/库存 __ |
| ③ 数值张力与失败压力 | 食物约 100/人/年（社区估）、冬季柴火（木屋约 25–30/年、石屋约 15/年）、早霜/虫害/疾病/火灾/龙卷风；开局 6/5/4 家庭与有限物资；建议 25%–50% 冗余。来源：[Fandom Food](https://banished.fandom.com/wiki/Food)、[3DM](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)、[Fandom Disasters](https://banished.fandom.com/wiki/Disasters) | 人均消耗 __；燃料/保暖 __；灾害种类与频率 __；初始资源 __ |
| ④ 反馈与可观测性 | 有 Town Hall 统计/生产曲线、居民头顶状态图标、个体详情；但媒体仍批评反馈不足、信息难读。来源：[Fandom Citizen](https://banished.fandom.com/wiki/Citizen)、[Wikipedia 引 Polygon](https://en.wikipedia.org/wiki/Banished_(video_game)) | 报表/图表/告警/事件日志 __；新手可理解度 __ |
| ⑤ 可重玩性与模组 | 3 档地图尺寸×2 地形×3 气候×种子×灾害开关；Steam 工坊约 1,490 物品；MegaMod 集成 95+ Mod、CC 1.76；无固定通关。来源：[Un-Banished](https://tanepiper.github.io/unbanished/topics/terrain)、[Workshop](https://steamcommunity.com/app/242920/workshop/)、[GamersDecide](https://gamersdecide.com/articles/best-banished-mods) | 种子/地图/难度组合 __；Mod 支持与数量 __；终局/目标 __ |
| ⑥ 学习曲线与上手 | 4 个内置教程；无科技树、任何建筑可随时建；但前期资源链与市场/通勤规则复杂，1x 速度约 1 小时/年；Steam 标签含 Difficult。来源：[Fandom Getting Started](https://banished.fandom.com/wiki/Getting_Started)、[Prima 采访](https://primagames.com/gaming/banished-interview-with-developer-luke-hodorowicz) | 教程 __；科技树/解锁 __；节奏（游戏年现实时长）__ |
| ⑦ 性能、规模与优化 | 安装约 174MB、最低 512MB 内存/250MB 磁盘/DX9；大城镇对象数可达数万，1.0.7 才改无硬上限分配器；自研 C++ 引擎；无官方资产构成统计。来源：[Steam250](https://club.steam250.com/app/242920)、[Steam 配置](https://store.steampowered.com/app/242920/Banished/)、[Devlog](https://shiningrocksoftware.com/devlog/page/5/)、[Un-Banished Game loop](https://tanepiper.github.io/unbanished/topics/game-loop) | 包体 __；同屏代理数/帧率 __；内存峰值 __；资产规模 __ |
| ⑧ 价格、交付完整度与长期支持 | $19.99 原价、历史低至 $4.99；36 成就；仅英语；无 DLC；2017 年后无功能更新、Mac/Linux 取消、续作停滞；Steam 约 90% 好评（37,704 条）、MC 73。来源：[Steam](https://store.steampowered.com/app/242920/Banished/)、[Steam250](https://club.steam250.com/app/242920)、[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game)) | 定价/折扣 __；成就/语言/平台 __；更新节奏与支持承诺 __ |

**从这 8 个维度可提炼的"赢面"假设（供 Frosthold 决策，不构成结论）**：

1. 早期失败必须可归因（食物/燃料/衣物/工具/疾病哪一环断了），否则玩家只会觉得"随机死亡"。
2. 数值张力来自"有限库存 + 季节窗口 + 冗余成本"，而不是单纯提高消耗；Banished 的 100 食物/人/年之所以被反复引用，是因为它简单、可心算、可用于备粮决策。
3. 中后期留存的关键是"新目标/新复杂度"，而 Banished 恰恰在人口超过约 100–200 后被批评失去压力——这是 Frosthold 设计阶段应主动补的缺口。
4. 可观测性（Town Hall 式生产/消耗曲线、居民状态图标、断供告警）是把"模拟深度"变成"可玩深度"的必要翻译层；Banished 在此被媒体点名不足。
5. 模组与种子/地图组合是低成本延长寿命的杠杆：1,490 个工坊物品与 MegaMod 证明，即使官方停更，开放数据/模组接口仍能维持十年社区。

---

## 存疑 / 口径差异清单（引用前务必复核）

1. **"100 食物/人/年"非官方**：Fandom 明确"游戏内未给出，估计约 100kg"；社区还存在"儿童与成人消耗量相同"的说法，但没有官方公式。来源：[Fandom Food](https://banished.fandom.com/wiki/Food)。
2. **柴火消耗有两套口径**："每人约 25/年"（Steam 讨论）与"木屋约 30、石屋约 15/年"（MMOBase）；3DM 给的是建筑间相对比例（1.5:1.0:1.5，按户均摊 1.5:1.0:0.3）。温度阈值 10°C、柴煤等效均为 3DM 实测。来源：[Steam 讨论](http://www.shturl.cc/71aaa98ff8fd57a6c79f12b336da6231)、[MMOBase](https://www.mmobase.de/spiele/banished/)、[3DM](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
3. **年龄换算 4 还是 5 人类年/游戏年**：多数实测与 Mod 文本为 5（事件日志：出生后约 2 游戏年到 10 岁），但旧 NeoGAF/部分 Steam 帖称 4；"10 岁当劳力、有学校约 18–22 岁毕业"是人类年龄，不是游戏年内耗时。来源：[Steam 实测帖](http://www.shturl.cc/b1b7b2dd227ae9d071066a53038581da)、[NeoGAF](https://www.neogaf.com/threads/banished-ot-its-like-simtown-but-by-one-guy-instead-of-maxis-oh-and-its-great.767594/page-12)、[Nexus Mods](https://www.nexusmods.com/banished/mods/144)。
4. **开局精确人口构成**：Steam 指南"12/0/8、10/0/7、8/0/6"的三段格式含义不明（可能是男/女/儿童或其他），且不同档有随机浮动；可确认的是 6/5/4 个家庭，儿童约 6–8 人。困难档是否完全没有初始木/石，3DM 表格未列，不能断言为 0。来源：[Steam 指南](http://www.shturl.cc/0b42f49ae33b220124c1a7eabb48e9ca)、[3DM](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
5. **建筑工人上限版本差异**：市场商贩上限 GOBanished 记 25、日语 Wiki 记 12；狩猎屋 GOBanished 记 3 人、3DM 称最多 4 人；草药铺 GOBanished 记 4、3DM 称最多 2；狩猎屋木材造价 GOBanished 54 与 MMOBase 34 不一致。推测与版本（1.0.0 至 1.0.7）或统计口径（岗位数/实际效率）有关，引用时应带版本号。来源：[GOBanished](https://gobanished.de/banished-alle-grundstuecke-gebaeude/)、[atwiki](https://w.atwiki.jp/banished/pages/24.html)、[3DM](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)、[MMOBase](https://www.mmobase.de/spiele/banished/)。
6. **商队与流民频率无官方常量**："每 5 个季节"与"前 50 年每年、之后半年"两种说法冲突；且 Banished 社区常把一个完整游戏年称为一个"season"，术语混用。来源：[Steam 指南](http://www.shturl.cc/0624bfc1f2f1a96df8ca7c773b649457)、[3DM](https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026)。
7. **销量/收入均为第三方模型**：2015 年"130 万份/约 2,000 万美元"来自 GameLook 转引 SteamSpy；2026 年 Steamlense（200–300 万份、$37–56.2M 毛收入）与 GameRevenueData（$22.1M 毛/$13.3M 净）口径不同，且都不是开发者披露；SteamSpy 历史页的 owner 区间也随抓取时间变化。来源：[GameLook](http://www.gamelook.com.cn/2015/11/234955/)、[Steamlense](https://steamlense.com/game/banished)、[GameRevenueData](https://gamerevenuedata.com/games/banished/)、[SteamSpy](https://steamspy.com/year/2014/Feb)。
8. **资产文件构成无公开统计**：仅能确认安装体积约 174MB/下载 104MB；模型数、贴图分辨率、音频时长等未找到官方或可信数据挖掘汇总。来源：[Steam250](https://club.steam250.com/app/242920)。
9. **续作状态是"疑似停止"而非正式取消**：Wikipedia 措辞为"suggesting development was ceased"，依据是 2022-04-17 后无更新；未见 Luke 或 Shining Rock 正式宣布取消。来源：[Wikipedia](https://en.wikipedia.org/wiki/Banished_(video_game))、[Code Rot](https://shiningrocksoftware.com/2022-04-17-code-rot/)。
10. **Steam 评测数随抓取日变化**：本报告主数字为 2026-12-29 Steam 商店实时页（全语言 37,704、英语 25,681/90%、近 30 天 78/92%）；Steam250 等第三方在 2026-12 下旬的快照约 39,354 条/90%，差异来自统计口径与更新时间，不代表错误。来源：[Steam](https://store.steampowered.com/app/242920/Banished/)、[Steam250](https://club.steam250.com/app/242920)。
11. **游戏时长未取得一手来源**：搜索摘要中的"主线约 16 小时、全收集约 92.5 小时"来自聚合/问答站转载，本次未直接打开 HowLongToBeat，建议需要时再以 HLTB 页面复核。

---

## 附：主要引用来源清单（按类型）

**官方/商店/开发者**
1. Steam 商店页（评测、成就、配置、官方介绍）：https://store.steampowered.com/app/242920/Banished/
2. Shining Rock Software Devlog（1.0.7、引擎、Mac/Linux）：https://shiningrocksoftware.com/devlog/page/5/
3. Code Rot（2022-04-17）：https://shiningrocksoftware.com/2022-04-17-code-rot/

**百科/社区 Wiki**
4. Wikipedia EN：https://en.wikipedia.org/wiki/Banished_(video_game)
5. Fandom Banished Wiki 首页：https://banished.fandom.com/wiki/Banished_Wiki
6. Fandom - Getting Started：https://banished.fandom.com/wiki/Getting_Started
7. Fandom - Food：https://banished.fandom.com/wiki/Food
8. Fandom - Citizen：https://banished.fandom.com/wiki/Citizen
9. Fandom - Disasters：https://banished.fandom.com/wiki/Disasters
10. banished-wiki - Buildings：https://banished-wiki.com/wiki/Buildings
11. banished-wiki - Professions：https://banished-wiki.com/wiki/Professions
12. GOBanished 建筑全表（v1.0.0）：https://gobanished.de/banished-alle-grundstuecke-gebaeude/
13. GOBanished 场景/地图/灾害：https://gobanished.de/banished-szenario-kartengroesse-schwierigkeitsgrad-katastrophen/
14. 日语 atwiki 建筑页：https://w.atwiki.jp/banished/pages/24.html
15. 日语 atwiki 速度页：https://w.atwiki.jp/banished/pages/142.html

**数据挖掘/逆向**
16. Un-Banished - Terrain generation：https://tanepiper.github.io/unbanished/topics/terrain
17. Un-Banished - Terrain reference：https://tanepiper.github.io/unbanished/reference/terrain
18. Un-Banished - Game loop（时间/速度）：https://tanepiper.github.io/unbanished/topics/game-loop

**玩家实测/指南/中文整理**
19. 3DM 放逐之城全面数据帖（2014）：https://bbs.3dmgame.com/forum.php?mod=viewthread&tid=4360026
20. Steam 指南 - Complete Banished Guide（建筑造价）：http://www.shturl.cc/dd21dfdf1b8e71c35300ccf048a11c13
21. Steam 指南 - Starting your Settlement（作物/畜牧/职业）：http://www.shturl.cc/7b14462cbf17affbd6b42c39d4bb9a52
22. Steam 指南 - Health & Happiness：http://www.shturl.cc/5b490f9cb5dc664bbc5474cc3bad79b1
23. Steam FAQ 指南（幸福/饮食/柴火）：http://www.shturl.cc/8f0505585a58535261d390bb198f41dc
24. Steam 讨论（100 食物/25 柴/年）：http://www.shturl.cc/71aaa98ff8fd57a6c79f12b336da6231
25. Steam 讨论（年龄实测）：http://www.shturl.cc/b1b7b2dd227ae9d071066a53038581da
26. Steam 讨论（人口增长/毕业年龄）：http://www.shturl.cc/86bb8646b368e1facd329ffeb6021084
27. Steam 指南（流民/商人频率）：http://www.shturl.cc/0624bfc1f2f1a96df8ca7c773b649457
28. MMOBase 德语指南（柴火/灾害/建筑）：https://www.mmobase.de/spiele/banished/
29. Neoseeker FAQ（地图生成）：https://www.neoseeker.com/banished/faqs/833289-walkthrough.html
30. Nexus Mods - One is One（原版年龄速率与生育窗口转述）：https://www.nexusmods.com/banished/mods/144

**销量/价格/评测聚合**
31. Steam250（体积/价格/评测数）：https://club.steam250.com/app/242920
32. Steamlense（销量/收入估算）：https://steamlense.com/game/banished
33. GameRevenueData（终身收入模型）：https://gamerevenuedata.com/games/banished/
34. SteamSpy 2014-02 月度页：https://steamspy.com/year/2014/Feb
35. GameLook 中文复盘（130 万份/2000 万美元）：http://www.gamelook.com.cn/2015/11/234955/

**媒体与 Mod 生态**
36. Prima Games 开发者采访（季节时长）：https://primagames.com/gaming/banished-interview-with-developer-luke-hodorowicz
37. GamersDecide 最佳 Mod（MegaMod 95+）：https://gamersdecide.com/articles/best-banished-mods
38. Respawnage 最佳 Mod：https://www.respawnage.com/gaming/best-banished-mods
39. Steam Workshop（入口与物品计数）：https://steamcommunity.com/app/242920/workshop/
40. RPS 最佳经营游戏（2020）：https://www.rockpapershotgun.com/2020/11/24/best-management-games-on-pc-2020/
