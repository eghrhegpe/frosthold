// ===== P2-2.1：铁矿石与工具（矿场 / 铁匠铺） =====
// 数据契约：
//   resources.ore        初始 0，下限 0，无上限
//   resources.tools      初始 0，范围 0..p2ToolCap()（下限 30，随需工具岗位数增长）
//   resources.toolWear   内部损耗计数 0..39，每 40 个生产周期扣 1 件工具
//   deliveries.ore / deliveries.tools  初始 0，只增不减
// 矿场：贴岩石露头（圆心半径 2.0 内至少 1 块原岩格）才能建；岗位与开工时也检查原岩格，否则退岗提示。
// 铁匠铺：6 s 基础周期消耗 2 ore + 1 wood 产出 1 tool（库存上限为 max(30, 需工具岗位数)），条件不足原地等下一 tick。
// 工具倍率（工时口径）：按工具对执行中岗位的覆盖率计算
//   η = 0.6 + 0.4 × min(1, tools / 实际使用人数)；
//   工具只缩短工时（周期 = 基础周期 / η），不降低单批产量、不减免输入；零工具仍按 η=0.6 正常生产。
//   名义岗位数（派工估算）= 已完工、未关闭、非服务岗位格数，含加工与铁匠铺；学校/市集/贸易站是纯服务，继续排除。
// 磨损只属于已完成的动作：所有非服务生产/采集/加工动作 1 点，采石场 4 点，凿岩 20 点，服务 0 点。
// 本卡不新增任何 rnd() 调用，不改变既有随机序列。

const P2_TOOLS_CAP=30;
const P2_TOOL_WEAR_LIMIT=40;
const P2_BLACKSMITH_ORE_COST=2;
const P2_BLACKSMITH_WOOD_COST=1;
const P2_NO_TOOL_MULT=0.6;
const P2_MINE_ROCK_RADIUS=2.0;

// 新开局默认值（旧存档由 p2.afterLoad 回填）
resources.ore=0;
resources.tools=0;
resources.toolWear=0;
deliveries.ore=0;
deliveries.tools=0;

Object.assign(buildingDefs,{
  mine:{label:'矿场',cost:{wood:20,stone:10},w:2,d:2,desc:'靠近金色岩格采铁，清障后仍可采铁',jobs:1,
    recipe:{outputs:{ore:1}}},
  blacksmith:{label:'铁匠铺',cost:{wood:25,stone:10},w:2,d:2,desc:'铁矿石与木材锻造工具，本铺也按工具覆盖率缩短锻造工时',jobs:1,
    recipe:{inputs:{ore:P2_BLACKSMITH_ORE_COST,wood:P2_BLACKSMITH_WOOD_COST},outputs:{tools:1}}},
});

function ironSite(t){return t&&(t.type==='rock'||clearedRock.has(t.z*GRID_W+t.x))}
function p2MineHasRock(x,z){return grid.some(t=>ironSite(t)&&Math.hypot(t.wx-x,t.wz-z)<=P2_MINE_ROCK_RADIUS)}
p2.placeRules.mine=(x,z,rot,cells)=>p2MineHasRock(x,z);

// 需工具的岗位格数：已完工且未关闭的非服务生产建筑（含铁匠铺与全部加工工种）。
// 唯一排除名单是纯服务岗位（学校/市集/贸易站）：它们不占工具岗位、不进实际工具
// 使用者分母、不享受工具工时加速，也不计工具磨损。需求、实际使用、效率与磨损共用
// 这一份语义，避免“被排除却仍磨损”的历史分叉。
const P2_SERVICE_TYPES=Object.freeze(['school','market','tradingPost']);
const P2_NO_TOOL_POST_TYPES=P2_SERVICE_TYPES;
const P2_NO_TOOL_WEAR_TYPES=P2_SERVICE_TYPES;
// Wear belongs to a completed action, not to the building that will eventually occupy a site.
const TOOL_WEAR_POINTS=Object.freeze({production:1,harvest:1,stonePit:4,surfaceRock:entityMaterialsEnabled()?1:20,clearTree:entityMaterialsEnabled()?1:0,service:0});
function completeToolAction(v,b,action){
  if(!Object.hasOwn(TOOL_WEAR_POINTS,action))throw new Error('unknown tool wear action '+action);
  return p2.afterCycle(v,b,TOOL_WEAR_POINTS[action],action);
}
function productionToolAction(b){
  return b.type==='stonePit'?'stonePit':P2_NO_TOOL_WEAR_TYPES.includes(b.type)?'service':'production';
}
function p2ToolPosts(){
  let n=0;
  for(const b of buildings){
    if(!b||b.progress<1||b.active===false)continue;
    if(!p2.isJobType(b.type)||P2_NO_TOOL_POST_TYPES.includes(b.type))continue;
    if(!groupHead(b))continue;
    // 自动田区的名义备货岗位用满工具的固定参考需求，不由当前覆盖率反向定义。
    if(isField(b)){
      const nominal=plannedFarmToolJobs(b);
      n+=b.manual?Math.min(nominal,b.staffLimit??nominal):nominal;
    }else n+=Math.min(maxJobs(b)??0,b.staffLimit??buildingDefs[b.type].jobs??0);
  }
  return n;
}
// 工具仓储上限：至少 30，且能覆盖当前全部需工具岗位；岗位增加时上限同步增长。
function p2ToolCap(posts=p2ToolPosts()){return Math.max(P2_TOOLS_CAP,posts)}
// 覆盖岗位与自动补货目标不同于仓容；保留一件缓冲（不是已标定的维护预测）。
function p2ToolAutoTarget(posts=p2ToolPosts(),cap=p2ToolCap(posts)){
  return posts>0?Math.min(cap,posts+1):0;
}
// 同一真实工人只占一份工具预算；D 材料单位中的成树清障也需要工具。
function toolUsingWorker(v){
  const b=v?.job;
  if(!b||!readyWorker(v)||b.removed||b.active===false)return false;
  if(v.state==='toRock'||v.state==='workingRock')
    return excavations.includes(b)&&b.worker===v&&(b.trees?entityMaterialsEnabled()&&!!clearingTreeWood(b.trees[0]):b.t?.type==='rock');
  if(v.state==='toBuild'||v.state==='clearingSite')
    return b.progress<1&&b.workers?.includes(v)&&((b.obstacles?.[b.obstacleIndex]?.kind==='rock'&&b.obstacles[b.obstacleIndex].t?.type==='rock')||(entityMaterialsEnabled()&&b.obstacles?.[b.obstacleIndex]?.kind==='tree'&&!!clearingTreeWood(b.obstacles[b.obstacleIndex].id)));
  if(v.state!=='toWork'&&v.state!=='working')return false;
  if(b.progress<1||!b.workers?.includes(v)||!p2.isJobType(b.type)||P2_NO_TOOL_POST_TYPES.includes(b.type))return false;
  if(b.type==='lumber')return !v.planting&&Number.isInteger(v.treeId)&&forestTask(b,v.treeId)==='cut';
  if(isField(b))return v.bed!=null&&fieldBedReady(b,v.bed);
  return true;
}
function actualToolUsers(){return villagers.reduce((n,v)=>n+(toolUsingWorker(v)?1:0),0);}
function toolCoverage(stock,users){return Math.min(1,Math.max(0,Number(stock)||0)/Math.max(1,users));}
function toolFactor(coverage){return P2_NO_TOOL_MULT+(1-P2_NO_TOOL_MULT)*coverage;}
// 冻结每个实际 world 子步（包括换季切分）的使用者与工具总数；子步内入库、磨损、
// 完成/改派不再反向改变本步其他人的效率。子步之外可实时只读推导，不写入存档。
let toolStepEpoch=null;
function beginToolStep(){
  const previous=toolStepEpoch;
  const stock=Math.max(0,Number(resources.tools)||0);
  // Keep immutable coverage and a separate, depleting wear budget. A delivery
  // in this substep cannot make a new tool eligible for old completed work.
  toolStepEpoch={actual:actualToolUsers(),stock,wearStock:stock,posts:p2ToolPosts()};
  return previous;
}
function endToolStep(previous){toolStepEpoch=previous;}
function p2ToolActual(){return toolStepEpoch?.actual??actualToolUsers();}
function p2ToolCoverage(){return toolCoverage(toolStepEpoch?.stock??resources.tools,p2ToolActual());}
function p2ToolMult(){return toolFactor(p2ToolCoverage());}
// Speed-capitalized jobs share the same personal duration and frozen execution coverage.
// Explicit-base cycles (mill 5s / hand mill 12s) divide their own base by η so tool
// speed only shortens work and does not silently replace an existing base period.
function toolBareDuration(base){return base/P2_NO_TOOL_MULT;}
function toolSpeedInterval(base){return base/p2ToolMult();}
function toolSpeedWorkInterval(v){return toolSpeedInterval(p2.workInterval(v));}
// 派工估算固定用名义编制和本步工具存量，不读实际使用人数，从而切断编制反馈环。
function p2ToolPlanCoverage(){return toolCoverage(toolStepEpoch?.stock??resources.tools,toolStepEpoch?.posts??p2ToolPosts());}
function p2ToolPlanMult(){return toolFactor(p2ToolPlanCoverage());}
p2.tools={posts:p2ToolPosts,cap:p2ToolCap,autoTarget:p2ToolAutoTarget,mult:p2ToolMult,
  actual:p2ToolActual,coverage:p2ToolCoverage,planCoverage:p2ToolPlanCoverage,planMult:p2ToolPlanMult};

// ── 建筑体块 ────────────────────────────────────────────────────────────────────────



// ── 生产工种：矿场 / 铁匠铺 ─────────────────────────────────────────────────────────
p2.jobs.mine={
  stockKey:'ore',cycle:toolSpeedWorkInterval,
  canAssign(b,v){return p2MineHasRock(b.x,b.z)},
  work(v,b){
    if(!p2MineHasRock(b.x,b.z)){releaseVillager(v);message('矿场附近的岩石露头已采尽，请靠近原岩格建造。');return false}
    const recipe=buildingDefs.mine.recipe.outputs;
    dropGoods(v,b,'ore',+(recipe.ore*p2.nonToolYieldMult(v,b)).toFixed(2));
    return true;
  },
};
p2.jobs.blacksmith={
  stockKey:'tools',cycle:toolSpeedWorkInterval,
  canAssign(b,v){return true},
  work(v,b){
    if(buildingOutputFull(b))return false;
    if(resources.tools+groundLots.reduce((n,l)=>n+(l.kind==='tool'?l.amount:0),0)>=p2ToolCap())return false;
    // 先确认本地矿石与木材都够，再一起扣本地缓存；旧测试桩没有 inputs 时回退到全村库存。
    const recipe=buildingDefs.blacksmith.recipe;
    if(!buildingInputReady(b,'ore',recipe.inputs.ore))return false;
    if(!buildingInputReady(b,'wood',recipe.inputs.wood))return false;
    if(!buildingConsumeInput(b,'ore',recipe.inputs.ore))return false;
    if(!buildingConsumeInput(b,'wood',recipe.inputs.wood))return false;

    dropGoods(v,b,'tool',recipe.outputs.tools);
    return true;
  },
};


// ── 倍率与周期后损耗 ────────────────────────────────────────────────────────────────
// 非工具产量因素共享一处；它们只改变“每批结算量”，不再混入工具倍率。
// 所有非服务生产工种（含农田、狩猎、铁匠、水磨/手磨、裁缝、面包房）的工具都只改工时。
function applyNonToolYieldFactors(v,b,mult=1){
  if(typeof schoolYieldFactor==='function')mult*=schoolYieldFactor(v);
  if(typeof marketYieldFactor==='function')mult*=marketYieldFactor(v);
  if(typeof frostYieldFactor==='function')mult*=frostYieldFactor(v,b);
  return mult;
}
// 兼容旧调用名：历史 yieldMult 曾把工具倍率乘在产量上；现与 nonToolYieldMult 等价。
// 新生产代码应直接调用 nonToolYieldMult/fieldYieldMult，明确不含工具。
p2.nonToolYieldMult=function(v,b){return applyNonToolYieldFactors(v,b)};
p2.yieldMult=p2.nonToolYieldMult;
p2.fieldYieldMult=p2.nonToolYieldMult;
p2.afterCycle=(v,b,wear=1,action=null)=>{
  // Numeric-only calls remain compatible with historical fixtures. Actual gameplay supplies
  // an action and cannot accidentally inherit the future building's service exemption.
  if(action!==null){
    if(!Object.hasOwn(TOOL_WEAR_POINTS,action))throw new Error('unknown tool wear action '+action);
    wear=TOOL_WEAR_POINTS[action];
  }else if(b&&P2_NO_TOOL_WEAR_TYPES.includes(b.type))return;
  if(!(wear>0))return;
  // Outside a world substep (legacy direct calls), preserve live inventory
  // semantics. Within a substep, only tools already present at its start can
  // pay wear. Keep the historical threshold remainder, even when stock is 0.
  const eligible=Math.min(resources.tools,toolStepEpoch?.wearStock??resources.tools);
  if(eligible>0){
    resources.toolWear=(resources.toolWear||0)+wear;
    if(resources.toolWear>=P2_TOOL_WEAR_LIMIT){
      resources.toolWear-=P2_TOOL_WEAR_LIMIT;
      const spent=Math.min(1,eligible);
      resources.tools=Math.max(0,resources.tools-spent);
      if(toolStepEpoch)toolStepEpoch.wearStock=Math.max(0,toolStepEpoch.wearStock-spent);
    }
  }
};

// ── UI 注册 ─────────────────────────────────────────────────────────────────────────
p2.addBuildButton('mine','⛏ 矿场 · 20木10石');
p2.addBuildButton('blacksmith','🔨 铁匠铺 · 25木10石');
p2.pages.newBuild.push(['mine','矿场','20 木材 + 10 石料','靠近金色岩格采铁，清障后仍可采铁']);
p2.pages.newBuild.push(['blacksmith','铁匠铺','25 木材 + 10 石料','铁矿石与木材锻造工具；本铺按工具覆盖率缩短工时']);
p2.pages.productionTypes.push('mine','blacksmith');
p2.pages.productionDesc.mine='靠近金色岩格采铁（清障后仍可采）：每批基础产出 1 铁矿石，工具只缩短作业工时（正常幸福时满工具6秒、徒手约' + toolBareDuration(6) + '秒），再运回堆场';
p2.pages.productionDesc.blacksmith='基础 6 秒消耗 2 铁矿石 + 1 木材锻造 1 工具并运回堆场（工具只缩短工时：满工具6秒、零工具约' + toolBareDuration(6) + '秒；仍消耗1点磨损，工具上限按需工具岗位数增长）';
p2.pages.overviewLines.push(()=>`矿冶与工具 · 铁矿石 ${Math.floor(resources.ore||0)} / 工具 ${Math.floor(resources.tools||0)}/${p2ToolCap()}`);

// ── 读档回填 / 迁移 ─────────────────────────────────────────────────────────────────
p2.afterLoad.push(()=>{
  if(resources.ore==null||!Number.isFinite(resources.ore))resources.ore=0;
  if(resources.tools==null||!Number.isFinite(resources.tools))resources.tools=0;
  if(resources.toolWear==null||!Number.isFinite(resources.toolWear))resources.toolWear=0;
  if(deliveries.ore==null||!Number.isFinite(deliveries.ore))deliveries.ore=0;
  if(deliveries.tools==null||!Number.isFinite(deliveries.tools))deliveries.tools=0;
  resources.ore=Math.max(0,resources.ore);
  // 动态仓容下降只限制新增入库；读档不能删除已有实体工具。
  resources.tools=Math.max(0,resources.tools);
  resources.toolWear=clamp(Math.floor(resources.toolWear),0,P2_TOOL_WEAR_LIMIT-1);
  deliveries.ore=Math.max(0,deliveries.ore);
  deliveries.tools=Math.max(0,deliveries.tools);
});
