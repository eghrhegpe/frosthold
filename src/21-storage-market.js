// ===== Phase 3.4 垂直切片：仓库 barn / 市集 market（仓储与覆盖） =====
// 设计约束（见 _analysis/r4-market.md）：
//  * 本文件在 12（工具）/13（食物品类）/15（健康）之后、25/35/42/45/50/70 之前按名加载
//    （21-storage-market.js）。所有新行为都由「存在已完工 barn/market」或「在岗市集覆盖居民」
//    门控；默认开局没有这两类建筑，foodCap / 仓储房间 / yieldMult / 工具岗位计数 / 随机流
//    与 Phase 3.3 逐位一致。本文件不新增任何 rnd() 调用，也不改 resources/deliveries 初始值。
//  * barn 不设岗位（jobs:0）：每座完工仓库是容量 30 的独立食物仓，复用 granaries() 存储遍历
//    （入库/消耗/搬运就近选择/读档迁移/存档 foodStock），foodCap 按仓型 30/120 求和。
//    仓库不产出、不招人；未完工不计容量，拆除后其存量在存档模型中回归中央堆场余量。
//  * market 1 岗位：完工且 workers 名册非空（已分配小贩，含正在前往岗位者）即视为在岗；
//    半径 MARKET_RADIUS 格内的居民计入覆盖。覆盖居民的采集/生产 yieldMult +MARKET_YIELD_BONUS。
//    选效率加成而非营养/品类改动：foodTypes 是全局库存、13/15 的营养平滑不在本卡写入范围，
//    yieldMult 是 11 文档明确的生产接线点，且默认无市集时倍率严格为 1。
//  * 市集不耗工具：12 的 p2ToolPosts 会把所有 isJobType 岗位计入「需工具岗位」、
//    afterCycle 会给每个周期计工具磨损；本文件在加载后适配这两个函数，把 market 排除。
//    这是加法适配，无 market 时减法量为 0，原函数结果不变。后续共享层可把 'market'
//    直接加进 12 的排除名单，届时删除本文件的两个包装即可（见分析文档「整合注意」）。

// 每座仓库容量 barnCapacity=30 定义在 35-hud.js（与 granaryCapacity 同处，foodCap 唯一口径）。
const MARKET_RADIUS=8;           // 市集覆盖半径（格，欧氏距离）
const MARKET_YIELD_BONUS=0.05;   // 被在岗市集覆盖的居民，采集/生产周期产出 +5%
const MARKET_JOB_TYPE='market';

// ── 建筑查询 ─────────────────────────────────────────────────────────────────────
function barns(){return buildings.filter(b=>b.type==='barn'&&b.progress===1)}
function markets(){return buildings.filter(b=>b.type==='market'&&b.progress===1)}
// 在岗：已完工、未停用，且已有分配到岗的小贩（workers 名册）。
function staffedMarkets(){
  return markets().filter(b=>b.active!==false&&Array.isArray(b.workers)&&b.workers.length>0);
}
// 某居民是否落在任一在岗市集半径内。
function isMarketCovered(v){
  if(!v)return false;
  for(const b of staffedMarkets()){
    if(Math.hypot(v.x-b.x,v.z-b.z)<=MARKET_RADIUS)return true;
  }
  return false;
}
// 覆盖统计：markets=已完工市集数；staffed=其中有小贩的数量；covered=半径内居民数；total=总人口。
function marketCoverage(){
  const ms=markets();
  const staffed=staffedMarkets();
  let covered=0;
  for(const v of villagers)if(isMarketCovered(v))covered++;
  return {markets:ms.length,staffed:staffed.length,covered,total:villagers.length,radius:MARKET_RADIUS};
}
// 建筑定义（barn/market 的 cost/w/d/jobs/desc）统一在 10-defs-buildings.js 的 buildingDefs
// 中声明；本文件只放覆盖/容量逻辑、体块与 p2 接线，避免两处成本漂移。

// ── 简易体块（不依赖额外材质；失败也不影响放置，makeBuilding 有通用兜底） ──
p2.meshes.barn=(g,{box,wood,mats})=>{
  box(2.5,.16,2.3,wood,0,.08,0);
  box(2.05,.6,1.85,mats.sack,0,.46,0);
  box(2.18,.1,1.98,mats.gold,0,.8,0);
  for(const [x,z] of [[-.72,-.55],[.72,-.55],[-.72,.55],[.72,.55]])box(.4,.4,.4,mats.wood,x,.28,z);
};
p2.meshes.market=(g,{box,roofMesh,wood,roof})=>{
  box(2.4,.14,2.2,wood,0,.07,0);
  box(1.9,.5,.6,wood,0,.39,-.55);
  for(const x of [-.95,.95])for(const z of [-.82,.82])box(.12,1.5,.12,wood,x,.82,z);
  roofMesh(2.45,.55,2.25,roof,0,1.7,0);
};

// ── 工种：市集小贩。work 是无产出的值守周期；手动把 wait 归零，避免无 dropGoods 释放
//    时工作计时在同一 tick 重复触发（见 45-villager-ai 工作分支）。 ──
p2.jobs[MARKET_JOB_TYPE]={
  canAssign(){return true},
  work(v){if(v)v.wait=0;return true},
};

// ── 产出加成：仅被在岗市集覆盖的居民 +5%。默认无市集时包装前后严格相等。 ──
const _r4BaseYieldMult=p2.yieldMult;
p2.yieldMult=function(v,b){
  const base=_r4BaseYieldMult(v,b);
  if(isMarketCovered(v))return base*(1+MARKET_YIELD_BONUS);
  return base;
};

// ── 工具岗位/磨损适配：市集是服务岗位，不消耗工具，也不应抬高「需工具岗位」数。
//    与 12-p2-tools.p2ToolPosts 同口径统计 market 岗位后从原结果扣除；无 market 时为 0。 ──
function r4MarketToolPosts(){
  let n=0;
  for(const b of buildings){
    if(!b||b.progress<1||b.active===false||b.type!==MARKET_JOB_TYPE)continue;
    if(typeof groupHead==='function'&&!groupHead(b))continue;
    n+=Math.min(maxJobs(b)??0,b.staffLimit??buildingDefs[MARKET_JOB_TYPE].jobs??0);
  }
  return n;
}
const _r4ToolPosts=p2ToolPosts;
p2ToolPosts=function(){return Math.max(0,_r4ToolPosts()-r4MarketToolPosts())};
if(p2.tools&&typeof p2.tools.posts==='function')p2.tools.posts=p2ToolPosts;

// 市集值守周期不计工具磨损（12 的 afterCycle 对所有 p2.jobs 成功周期统一计磨损）。
const _r4AfterCycle=p2.afterCycle;
p2.afterCycle=function(v,b){
  if(b&&b.type===MARKET_JOB_TYPE)return;
  return _r4AfterCycle(v,b);
};

// ── UI：建造条按钮 / 建造页新行 / 生产与人员页白名单 / 总览追加行（不新增 statCard） ──
p2.addBuildButton('barn','📦 仓库 · 30木10石');
p2.addBuildButton('market','🏪 市集 · 25木5石');

p2.pages.newBuild.push(
  ['barn','仓库','30 木材 + 10 石料','3×3 仓库，无需岗位；每座完工提供 30 食物仓容，食物上限同步 +30。'],
  ['market','市集','25 木材 + 5 石料','3×3 市集，1 个岗位；小贩在岗时半径 8 格内居民采集/生产效率 +5%。']
);
// 并入「生产建筑管理」与居民页「生产岗位分配」白名单（p2.isProductive）。
p2.pages.productionTypes.push(MARKET_JOB_TYPE);
p2.pages.productionDesc[MARKET_JOB_TYPE]='市集小贩在岗时，半径 8 格内居民的采集/生产效率 +5%；覆盖居民数见总览「仓储与市集」行。';

p2.pages.overviewLines.push(function(){
  const c=marketCoverage();
  return `<span class="overview-ledger">仓储与市集 · 仓库 ${barns().length} · 市集 ${c.markets} · 覆盖居民 ${c.covered}/${c.total}</span>`;
});

// 读档迁移：市集工人不持久化（与所有生产建筑一致，load 后 workers=[] 由 AI 重新分配），
// 无需新增 resources 字段；barn/market 建筑本身走通用存档（type/x/z/rot/progress/...）。
p2.afterLoad.push(function(){
  // 旧档若残留这两类建筑但缺 staffLimit，按定义补全（load 本身也有兜底，这里双保险）。
  for(const b of buildings){
    if((b.type==='barn'||b.type==='market')&&(b.staffLimit==null||!Number.isFinite(b.staffLimit))){
      b.staffLimit=buildingDefs[b.type].jobs||0;
    }
  }
});
