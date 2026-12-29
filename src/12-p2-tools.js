// ===== P2-2.1：铁矿石与工具（矿场 / 铁匠铺） =====
// 数据契约：
//   resources.ore        初始 0，下限 0，无上限
//   resources.tools      初始 20，范围 0..p2ToolCap()（下限 30，随需工具岗位数增长）
//   resources.toolWear   内部损耗计数 0..39，每 40 个生产周期扣 1 件工具
//   deliveries.ore / deliveries.tools  初始 0，只增不减
// 矿场：贴岩石露头（圆心半径 2.0 内至少 1 块 rock）才能建；岗位与开工时也要求岩石仍在，否则退岗提示。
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
  mine:{label:'矿场',cost:{wood:20,stone:10},w:2,d:2,desc:'靠近岩石露头开采铁矿石',jobs:1},
  blacksmith:{label:'铁匠铺',cost:{wood:25,stone:10},w:2,d:2,desc:'把铁矿石与木材锻造成工具',jobs:1},
});

function p2MineHasRock(x,z){return grid.some(t=>t&&t.type==='rock'&&Math.hypot(t.wx-x,t.wz-z)<=P2_MINE_ROCK_RADIUS)}
p2.placeRules.mine=(x,z,rot,cells)=>p2MineHasRock(x,z);

// 需工具的岗位格数：已完工且未关闭的生产建筑（铁匠铺自身不消耗工具，排除）。
function p2ToolPosts(){
  let n=0;
  for(const b of buildings){
    if(!b||b.progress<1||b.active===false)continue;
    if(!p2.isJobType(b.type)||b.type==='blacksmith')continue;
    n+=Math.min(buildingDefs[b.type].jobs??0,b.staffLimit??buildingDefs[b.type].jobs??0);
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
p2.meshes.mine=(g,{box,roofMesh,wood,roof,mats})=>{
  box(1.72,.08,1.52,mats.soil,0,.05,0);
  // 矿石堆与散落矿石
  box(.78,.3,.66,mats.rock,-.36,.22,.1);
  box(.55,.24,.5,mats.rock,-.42,.46,.06);
  box(.42,.2,.38,mats.stone,.38,.16,-.28);
  // 井架 + 棚顶
  box(.14,1.28,.14,wood,-.5,.64,.42);
  box(.14,1.28,.14,wood,.5,.64,.42);
  box(1.16,.1,.12,wood,0,1.26,.42);
  box(.14,1.02,.14,wood,-.5,.51,-.42);
  box(.14,1.02,.14,wood,.5,.51,-.42);
  box(1.16,.08,.08,wood,0,1.0,-.42);
  roofMesh(1.55,.72,1.15,roof,0,1.48,.12);
};
p2.meshes.blacksmith=(g,{box,roofMesh,wood,roof,mats})=>{
  box(1.78,.08,1.58,mats.soil,0,.05,0);
  // 石炉 + 烟囱 + 炉口
  box(.98,.9,.86,mats.stone,-.38,.49,.02);
  box(.62,.32,.5,mats.dark,-.38,.22,.48);
  box(.34,1.15,.34,mats.stone,-.62,1.48,-.24);
  // 铁砧
  box(.44,.34,.34,mats.dark,.48,.21,.18);
  box(.66,.14,.26,mats.dark,.48,.44,.18);
  // 简易棚架与屋顶
  box(.13,1.08,.13,wood,.56,.54,-.5);
  box(.13,1.08,.13,wood,-.06,.54,-.5);
  roofMesh(1.72,.74,1.25,roof,.12,1.32,-.32);
};

// ── 生产工种：矿场 / 铁匠铺 ─────────────────────────────────────────────────────────
p2.jobs.mine={
  canAssign(b,v){return p2MineHasRock(b.x,b.z)},
  work(v,b){
    if(!p2MineHasRock(b.x,b.z)){releaseVillager(v);message('矿场附近的岩石露头已采尽，请保留岩石或另建矿场。');return false}
    v.carry='ore';
    v.carryAmount=+(1*p2.yieldMult(v,b)).toFixed(2);
    v.cargo.visible=true;v.cargo.children[0].visible=false;v.cargo.children[1].visible=false;v.cargo.children[2].visible=true;
    if(!sendVillager(v,1.8,1.8,'return',b)){v.carry=null;v.carryAmount=0;v.cargo.visible=false}
    return true;
  },
};
p2.jobs.blacksmith={
  canAssign(b,v){return true},
  work(v,b){
    if(!(resources.ore>=P2_BLACKSMITH_ORE_COST&&resources.wood>=P2_BLACKSMITH_WOOD_COST&&resources.tools<p2ToolCap()))return false;
    resources.ore-=P2_BLACKSMITH_ORE_COST;
    resources.wood-=P2_BLACKSMITH_WOOD_COST;
    v.carry='tool';
    v.carryAmount=1;
    v.cargo.visible=true;v.cargo.children[0].visible=false;v.cargo.children[1].visible=false;v.cargo.children[2].visible=true;
    if(!sendVillager(v,1.8,1.8,'return',b)){
      // 无路可回：退回本次投入，避免材料凭空消失
      resources.ore+=P2_BLACKSMITH_ORE_COST;
      resources.wood+=P2_BLACKSMITH_WOOD_COST;
      v.carry=null;v.carryAmount=0;v.cargo.visible=false;
    }
    return true;
  },
};

// ── 返程交付 ────────────────────────────────────────────────────────────────────────
p2.deliver.ore=(v)=>{
  const amt=v.carryAmount||0;
  resources.ore=Math.max(0,(resources.ore||0)+amt);
  deliveries.ore=(deliveries.ore||0)+amt;
  p2.finishReturn(v);
};
p2.deliver.tool=(v)=>{
  const amt=v.carryAmount||1;
  const cap=p2ToolCap();
  const gain=Math.min(amt,Math.max(0,cap-(resources.tools||0)));
  resources.tools=Math.min(cap,(resources.tools||0)+gain);
  deliveries.tools=(deliveries.tools||0)+gain;
  p2.finishReturn(v);
};

// ── 倍率与周期后损耗 ────────────────────────────────────────────────────────────────
p2.yieldMult=(v,b)=>p2ToolMult();
p2.afterCycle=(v,b)=>{
  if(resources.tools>0){
    resources.toolWear=(resources.toolWear||0)+1;
    if(resources.toolWear>=P2_TOOL_WEAR_LIMIT){
      resources.toolWear=0;
      resources.tools=Math.max(0,resources.tools-1);
    }
  }
};

// ── UI 注册 ─────────────────────────────────────────────────────────────────────────
p2.addBuildButton('mine','⛏ 矿场 · 20木10石');
p2.addBuildButton('blacksmith','🔨 铁匠铺 · 25木10石');
p2.pages.newBuild.push(['mine','矿场','20 木材 + 10 石料','靠近岩石露头开采铁矿石']);
p2.pages.newBuild.push(['blacksmith','铁匠铺','25 木材 + 10 石料','把铁矿石与木材锻造成工具']);
p2.pages.productionTypes.push('mine','blacksmith');
p2.pages.productionDesc.mine='靠近岩石露头开采铁矿石：每 6 秒产出 1 铁矿石并运回堆场（岩石被采尽后停工）';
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
