// ===== P2-2.1：铁矿石与工具（矿场 / 铁匠铺） =====
// 数据契约：
//   resources.ore        初始 0，下限 0，无上限
//   resources.tools      初始 20，范围 0..p2ToolCap()（下限 30，随需工具岗位数增长）
//   resources.toolWear   内部损耗计数 0..39，每 40 个生产周期扣 1 件工具
//   deliveries.ore / deliveries.tools  初始 0，只增不减
// 矿场：贴岩石露头（圆心半径 2.0 内至少 1 块原岩格）才能建；岗位与开工时也检查原岩格，否则退岗提示。
// 铁匠铺：6 s 周期消耗 2 ore + 1 wood 产出 1 tool（库存上限为 max(30, 需工具岗位数)），条件不足原地等下一 tick，不吃工具折扣。
// 工具倍率（2026-12-29 P1 修订）：按工具对生产岗位的覆盖率连续计算
//   η = 0.65 + 0.35 × min(1, tools / 需工具岗位数)（只乘产出，不减免输入）；
//   岗位数 = 已完工、未关闭、会调用 yieldMult 的岗位格数（排除铁匠铺；无此类岗位时 η=1）。
// 本卡不新增任何 rnd() 调用，不改变既有随机序列。

const P2_TOOLS_CAP=30;
const P2_TOOL_WEAR_LIMIT=40;
const P2_BLACKSMITH_ORE_COST=2;
const P2_BLACKSMITH_WOOD_COST=1;
const P2_NO_TOOL_MULT=0.65;
const P2_MINE_ROCK_RADIUS=2.0;

// 新开局默认值（旧存档由 p2.afterLoad 回填）
resources.ore=0;
resources.tools=20;
resources.toolWear=0;
deliveries.ore=0;
deliveries.tools=0;

Object.assign(buildingDefs,{
  mine:{label:'矿场',cost:{wood:20,stone:10},w:2,d:2,desc:'靠近金色岩格采铁，清障后仍可采铁',jobs:1},
  blacksmith:{label:'铁匠铺',cost:{wood:25,stone:10},w:2,d:2,desc:'铁矿石与木材锻造工具，配齐后采石工时减半',jobs:1},
});

function ironSite(t){return t&&(t.type==='rock'||clearedRock.has(t.z*SIZE+t.x))}
function p2MineHasRock(x,z){return grid.some(t=>ironSite(t)&&Math.hypot(t.wx-x,t.wz-z)<=P2_MINE_ROCK_RADIUS)}
p2.placeRules.mine=(x,z,rot,cells)=>p2MineHasRock(x,z);

// 需工具的岗位格数：已完工且未关闭的生产建筑。
// 共享排除名单（R6 收敛）：铁匠铺/大厅/磨坊/裁缝不调用 yieldMult；学校/市集/贸易站是
// 服务岗位，不消耗工具，也不抬高需工具岗位数。原先分散在 21-school / 21-storage-market /
// 23-trade 的 p2ToolPosts 多层包装已删除，统一在这里维护。
const P2_NO_TOOL_POST_TYPES=['blacksmith','hall','mill','tailor','school','market','tradingPost'];
// 服务岗位的工作周期也不计工具磨损（铁匠铺/裁缝保持既有磨损行为不变）。
const P2_NO_TOOL_WEAR_TYPES=['school','market','tradingPost'];
function p2ToolPosts(){
  let n=0;
  for(const b of buildings){
    if(!b||b.progress<1||b.active===false)continue;
    if(!p2.isJobType(b.type)||P2_NO_TOOL_POST_TYPES.includes(b.type))continue;
    if(!groupHead(b))continue;
    n+=Math.min(maxJobs(b)??0,b.staffLimit??buildingDefs[b.type].jobs??0);
  }
  return n;
}
// 工具仓储上限：至少 30，且能覆盖当前全部需工具岗位；岗位增加时上限同步增长。
function p2ToolCap(){return Math.max(P2_TOOLS_CAP,p2ToolPosts())}
function p2ToolMult(){
  const posts=p2ToolPosts();
  if(posts<=0)return 1;
  const ratio=Math.min(1,Math.max(0,(resources.tools||0))/posts);
  return P2_NO_TOOL_MULT+(1-P2_NO_TOOL_MULT)*ratio;
}
p2.tools={posts:p2ToolPosts,cap:p2ToolCap,mult:p2ToolMult};

// ── 建筑体块 ────────────────────────────────────────────────────────────────────────
const MINE_WHEEL_GEO = new THREE.CylinderGeometry(.15,.15,.08,8);
p2.meshes.mine=(g,{box,roofMesh,wood,roof,mats})=>{
  box(1.72,.08,1.52,mats.soil,0,.05,0);
  /* 矿石堆与散落矿石 */
  box(.78,.3,.66,mats.rock,-.36,.22,.1);
  box(.55,.24,.5,mats.rock,-.42,.46,.06);
  box(.42,.2,.38,mats.stone,.38,.16,-.28);
  /* 矿石轨道 + 矿车 */
  box(1.3,.05,.06,mats.dark,-.05,.09,.56);box(1.3,.05,.06,mats.dark,-.05,.09,.72);
  for(let i=0;i<4;i++)box(.07,.05,.26,mats.wood,-.55+i*.36,.09,.64);
  box(.52,.26,.32,mats.dark,.35,.36,.64);
  box(.44,.12,.24,mats.rock,.35,.55,.64);
  const mw1=new THREE.Mesh(MINE_WHEEL_GEO,mats.dark);mw1.position.set(.22,.18,.78);mw1.rotation.z=Math.PI/2;mw1.castShadow=true;g.add(mw1);
  const mw2=new THREE.Mesh(MINE_WHEEL_GEO,mats.dark);mw2.position.set(.48,.18,.78);mw2.rotation.z=Math.PI/2;mw2.castShadow=true;g.add(mw2);
  /* 井架 + 棚顶 + 吊桶 */
  box(.14,1.28,.14,wood,-.5,.64,.42);
  box(.14,1.28,.14,wood,.5,.64,.42);
  box(1.16,.1,.12,wood,0,1.26,.42);
  box(.14,1.02,.14,wood,-.5,.51,-.42);
  box(.14,1.02,.14,wood,.5,.51,-.42);
  box(1.16,.08,.08,wood,0,1.0,-.42);
  box(.04,1.0,.04,mats.dark,0,.82,.42);
  box(.24,.22,.24,mats.wood,0,.3,.42);
  roofMesh(1.55,.72,1.15,roof,0,1.48,.12);
  /* 靠在矿堆上的十字镐 */
  const pick=box(.05,.8,.05,wood,.62,.42,.18);pick.rotation.z=-.3;
  box(.34,.07,.07,mats.stone,.52,.8,.18);
};
p2.meshes.blacksmith=(g,{box,roofMesh,wood,roof,mats})=>{
  box(1.78,.08,1.58,mats.soil,0,.05,0);
  /* 石炉 + 烟囱 + 炉口 + 炉火 */
  box(.98,.9,.86,mats.stone,-.38,.49,.02);
  box(.62,.32,.5,mats.dark,-.38,.22,.48);
  box(.42,.14,.06,mats.fire,-.38,.24,.75);
  box(.34,1.15,.34,mats.stone,-.62,1.48,-.24);
  /* 风箱：两块木板夹皮囊 */
  box(.4,.05,.5,wood,.52,.54,-.34);
  box(.36,.05,.46,wood,.52,.34,-.34);
  box(.3,.16,.4,mats.dark,.52,.44,-.34);
  box(.05,.3,.05,mats.dark,.78,.44,-.34);
  /* 铁砧 + 台面上待打的铁件 */
  box(.44,.34,.34,mats.dark,.48,.21,.18);
  box(.66,.14,.26,mats.dark,.48,.44,.18);
  box(.24,.05,.05,mats.gold,.48,.53,.18);
  /* 简易棚架与屋顶 */
  box(.13,1.08,.13,wood,.56,.54,-.5);
  box(.13,1.08,.13,wood,-.06,.54,-.5);
  roofMesh(1.72,.74,1.25,roof,.12,1.32,-.32);
};

// ── 生产工种：矿场 / 铁匠铺 ─────────────────────────────────────────────────────────
p2.jobs.mine={
  stockKey:'ore',
  canAssign(b,v){return p2MineHasRock(b.x,b.z)},
  work(v,b){
    if(!p2MineHasRock(b.x,b.z)){releaseVillager(v);message('矿场附近的岩石露头已采尽，请靠近原岩格建造。');return false}
    dropGoods(v,b,'ore',+(1*p2.yieldMult(v,b)).toFixed(2));
    return true;
  },
};
p2.jobs.blacksmith={
  stockKey:'tools',
  canAssign(b,v){return true},
  work(v,b){
    if(!(resources.ore>=P2_BLACKSMITH_ORE_COST&&resources.tools+groundLots.reduce((n,l)=>n+(l.kind==='tool'?l.amount:0),0)<p2ToolCap()))return false;
    if(!woodPolicy.spend(P2_BLACKSMITH_WOOD_COST))return false;
    resources.ore-=P2_BLACKSMITH_ORE_COST;

    dropGoods(v,b,'tool',1);
    return true;
  },
};


// ── 倍率与周期后损耗 ────────────────────────────────────────────────────────────────
// 显式乘算：工具 × 教育 × 市集 × 霜害；各领域函数未启用时返回 1，不再互相包装/恢复。
p2.yieldMult=function(v,b){
  let mult=p2ToolMult();
  if(typeof schoolYieldFactor==='function')mult*=schoolYieldFactor(v);
  if(typeof marketYieldFactor==='function')mult*=marketYieldFactor(v);
  if(typeof frostYieldFactor==='function')mult*=frostYieldFactor(v,b);
  return mult;
};
p2.afterCycle=(v,b,wear=1)=>{
  if(b&&P2_NO_TOOL_WEAR_TYPES.includes(b.type))return;
  if(resources.tools>0){
    resources.toolWear=(resources.toolWear||0)+wear;
    if(resources.toolWear>=P2_TOOL_WEAR_LIMIT){
      resources.toolWear-=P2_TOOL_WEAR_LIMIT;
      resources.tools=Math.max(0,resources.tools-1);
    }
  }
};

// ── UI 注册 ─────────────────────────────────────────────────────────────────────────
p2.addBuildButton('mine','⛏ 矿场 · 20木10石');
p2.addBuildButton('blacksmith','🔨 铁匠铺 · 25木10石');
p2.pages.newBuild.push(['mine','矿场','20 木材 + 10 石料','靠近金色岩格采铁，清障后仍可采铁']);
p2.pages.newBuild.push(['blacksmith','铁匠铺','25 木材 + 10 石料','铁矿石与木材锻造工具，配齐后采石工时减半']);
p2.pages.productionTypes.push('mine','blacksmith');
p2.pages.productionDesc.mine='靠近金色岩格采铁，清障后仍可采铁：每 6 秒产出 1 铁矿石并运回堆场（清过的岩格仍可采铁）';
p2.pages.productionDesc.blacksmith='每 6 秒消耗 2 铁矿石 + 1 木材锻造 1 工具并运回堆场（工具上限 30，不受无工具减产影响）';
p2.pages.overviewLines.push(()=>`矿冶与工具 · 铁矿石 ${Math.floor(resources.ore||0)} / 工具 ${Math.floor(resources.tools||0)}/${p2ToolCap()}`);

// ── 读档回填 / 迁移 ─────────────────────────────────────────────────────────────────
p2.afterLoad.push(()=>{
  if(resources.ore==null||!Number.isFinite(resources.ore))resources.ore=0;
  if(resources.tools==null||!Number.isFinite(resources.tools))resources.tools=20;
  if(resources.toolWear==null||!Number.isFinite(resources.toolWear))resources.toolWear=0;
  if(deliveries.ore==null||!Number.isFinite(deliveries.ore))deliveries.ore=0;
  if(deliveries.tools==null||!Number.isFinite(deliveries.tools))deliveries.tools=0;
  resources.ore=Math.max(0,resources.ore);
  resources.tools=clamp(resources.tools,0,p2ToolCap());
  resources.toolWear=clamp(Math.floor(resources.toolWear),0,P2_TOOL_WEAR_LIMIT-1);
  deliveries.ore=Math.max(0,deliveries.ore);
  deliveries.tools=Math.max(0,deliveries.tools);
});
