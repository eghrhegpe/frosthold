// ===== Round 3 机制审议 F：裁缝铺窄版原型 + 工具/皮革归因台账（P2-1 候选） =====
// 本文件是 exp/r3-tools-leather 分支的可运行原型，不是已标定平衡：
//   1) 裁缝铺：2 皮革 → 1 成衣（契约 docs/phase1-contracts.md:75、docs/banished-remake-plan.md:256）。
//      成衣不进 foodTypes、不进食物守恒，与 ore/tools/leather 同为独立物理库存。
//   2) 效果只接一处：冬季柴耗 ×(1-k·衣物覆盖率)，k=P2_CLOTHES_FUEL_K 未标定（先取 0.30）。
//      默认 clothes=0、不建裁缝铺时覆盖率为 0，50-world-step.js 走原始表达式，数值逐位不变。
//      衣物暂无耐久上限/第二出口：clothes≥人口后覆盖率封顶 1，皮革需求会饱和——见分析文档 Q5。
//      工具只缩短缝制工时，每批计 1 点工具磨损（与全生产工种一致；旧“暂无磨损”文案已废弃）。
//   3) 只读归因行：工具/皮革的「只增累计入库」与磨损计数此前不在总览交付卡里，玩家无法归因损耗。
// 与未合入的 events-almanac 旅商（2 皮革→12 口粮，src/19-almanac.js）的关系：
//   旅商解决即时口粮、裁缝解决冬季柴耗缓冲；两者并存时皮革形成竞争用途，但本基点不含旅商，无代码冲突。
// 本文件不新增任何 rnd() 调用，不改变既有随机序列。

const P2_TAILOR_WOOD_COST=25;
const P2_TAILOR_LEATHER_COST=2;
const P2_TAILOR_CLOTHES_PER_CYCLE=1;
const P2_CLOTHES_FUEL_K=0.30;   // 未标定：全员成衣时冬季柴耗最多降 30%，需多 seed/对照局标定

// 新开局默认值（旧存档由 p2.afterLoad 回填）
resources.clothes=resources.clothes??0;
deliveries.clothes=deliveries.clothes??0;
resources.leatherUsed=resources.leatherUsed??0;   // 裁缝累计消耗的皮革（单调；区别于只增的 deliveries.leather 入库）

Object.assign(buildingDefs,{
  tailor:{label:'裁缝铺',cost:{wood:P2_TAILOR_WOOD_COST},w:2,d:2,desc:'消耗皮革缝制衣物，成衣覆盖率可降低冬季取暖柴耗（原型系数未标定）',jobs:1,recipe:{inputs:{leather:P2_TAILOR_LEATHER_COST},outputs:{clothes:P2_TAILOR_CLOTHES_PER_CYCLE}}},
});

// 成衣覆盖率：库存件数 / 人口，封顶 1。人口至少按 1 计，避免空聚落除零。
function p2ClothesCoverage(){
  const pop=Math.max(1,villagers.length);
  return clamp((resources.clothes??0)/pop,0,1);
}
// 冬季柴耗乘数：覆盖率 0 时为 1（默认轨迹不变）；满覆盖时为 1-k。
function p2ClothesFuelMult(){
  return 1-P2_CLOTHES_FUEL_K*p2ClothesCoverage();
}
p2.clothesCoverage=p2ClothesCoverage;
p2.clothesFuelMult=p2ClothesFuelMult;
// 裁缝是否需要继续做衣服：成衣库存+在途达到人口（全员覆盖）后停自动生产，避免把皮革耗成多余成衣。
function tailorNeedsClothes(){
  const pop=Math.max(1,villagers.length);
  const pending=typeof pendingGoods==='function'?pendingGoods('clothes'):0;
  return (resources.clothes||0)+pending+1e-9<pop;
}
p2.tailor={needsClothes:tailorNeedsClothes};

// ── 建筑体块：木屋 + 晾晒/缝制架（成衣挂在架上） ─────────────────────────────────────


// ── 生产工种：皮革 → 成衣。先扣输入，再走通用 dropGoods；成衣在 finishLot 通用 else 分支入库 ──
p2.jobs.tailor={
  cycle:toolSpeedWorkInterval,
  canAssign(b,v){return true},
  work(v,b){
    if(buildingOutputFull(b))return false;
    if(!tailorNeedsClothes())return false;
    const recipe=buildingDefs.tailor.recipe;
    if(!buildingConsumeInput(b,'leather',recipe.inputs.leather))return false;
    resources.leatherUsed=(resources.leatherUsed||0)+recipe.inputs.leather;
    dropGoods(v,b,'clothes',recipe.outputs.clothes);
    return true;
  },
};

// ── UI 注册（全部为追加，不改既有行） ───────────────────────────────────────────────
p2.addBuildButton('tailor','🧥 裁缝铺 · 25木');
p2.pages.newBuild.push(['tailor','裁缝铺','25 木材','基础 6 秒消耗 2 皮革缝制 1 成衣；工具只缩短缝制工时，成衣覆盖率降低冬季柴耗（原型数值未标定）']);
p2.pages.productionTypes.push('tailor');
p2.pages.productionDesc.tailor='基础 6 秒消耗 2 皮革缝制 1 成衣并运回堆场；工具只缩短工时（满工具6秒、零工具约' + toolBareDuration(6) + '秒），每批计 1 点工具磨损；成衣不参与食物消耗，覆盖率满后柴耗减免封顶';

// 衣物覆盖率行（默认 0 件 / 0%）
p2.pages.overviewLines.push(()=>{
  const clothes=Math.floor(resources.clothes||0);
  const pct=Math.round(p2ClothesCoverage()*100);
  return `<span class="overview-ledger">衣物与裁缝 · 成衣 ${clothes} 件（全员覆盖 ${pct}%）</span>`;
});

// 工具/皮革归因台账：只增累计入库 + 磨损/消耗计数，回答「工具/皮革去哪了」。
// 不新增 statCard；现有「矿冶与工具」「狩猎与皮革」两行保持原样（s20/s22 按前缀精确匹配）。
p2.pages.overviewLines.push(()=>{
  const tools=Math.floor(resources.tools||0);
  const toolCap=p2ToolCap?p2ToolCap():30;
  const wear=resources.toolWear||0;
  const posts=p2ToolPosts?p2ToolPosts():0;
  const actual=p2.tools.actual();
  const execution=actual>0?`已派工用工具 ${actual} 人，执行覆盖 ${Math.round(p2.tools.coverage()*100)}%，工具倍率 ${p2.tools.mult().toFixed(2)}`:'当前无用工具的已派工作业';
  const leather=Math.floor(resources.leather||0);
  const dTools=Math.round((deliveries.tools||0)*10)/10;
  const dLeather=Math.round((deliveries.leather||0)*10)/10;
  const used=Math.floor(resources.leatherUsed||0);
  return `<span class="overview-ledger">工具/皮革台账 · 工具累计入库 ${dTools}（库存 ${tools}/${toolCap}，磨损 ${wear}/40，计划岗位 ${posts}，${execution}）`
    + `；皮革累计入库 ${dLeather}（库存 ${leather}，裁缝消耗 ${used}）</span>`;
});

// ── 读档回填 / 迁移 ─────────────────────────────────────────────────────────────────
p2.afterLoad.push(()=>{
  if(resources.clothes==null||!Number.isFinite(resources.clothes))resources.clothes=0;
  if(deliveries.clothes==null||!Number.isFinite(deliveries.clothes))deliveries.clothes=0;
  if(resources.leatherUsed==null||!Number.isFinite(resources.leatherUsed))resources.leatherUsed=0;
  resources.clothes=Math.max(0,resources.clothes);
  deliveries.clothes=Math.max(0,deliveries.clothes);
  resources.leatherUsed=Math.max(0,resources.leatherUsed);
});
