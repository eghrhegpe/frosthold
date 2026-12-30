// ===== Round 3 机制审议 F：裁缝铺窄版原型 + 工具/皮革归因台账（P2-1 候选） =====
// 本文件是 exp/r3-tools-leather 分支的可运行原型，不是已标定平衡：
//   1) 裁缝铺：2 皮革 → 1 成衣（契约 docs/phase1-contracts.md:75、docs/banished-remake-plan.md:256）。
//      成衣不进 foodTypes、不进食物守恒，与 ore/tools/leather 同为独立物理库存。
//   2) 效果只接一处：冬季柴耗 ×(1-k·衣物覆盖率)，k=P2_CLOTHES_FUEL_K 未标定（先取 0.30）。
//      默认 clothes=0、不建裁缝铺时覆盖率为 0，50-world-step.js 走原始表达式，数值逐位不变。
//      衣物暂无磨损/上限/第二出口：clothes≥人口后覆盖率封顶 1，皮革需求会饱和——见分析文档 Q5。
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
  tailor:{label:'裁缝铺',cost:{wood:P2_TAILOR_WOOD_COST},w:2,d:2,desc:'消耗皮革缝制衣物，成衣覆盖率可降低冬季取暖柴耗（原型系数未标定）',jobs:1},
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

// ── 建筑体块：木屋 + 晾晒/缝制架（成衣挂在架上） ─────────────────────────────────────
p2.meshes.tailor=(g,{box,roofMesh,wood,roof,mats})=>{
  box(1.72,.08,1.52,mats.soil,0,.05,0);
  box(1.06,.82,.92,wood,-.3,.46,-.14);
  roofMesh(1.32,.55,1.12,roof,-.3,.95,-.14);
  box(.3,.56,.08,mats.dark,-.3,.29,.33);
  /* 缝制桌 + 彩色布卷 */
  box(.55,.08,.36,wood,.42,.48,.28);
  box(.12,.06,.3,mats.cloth,.28,.55,.28);
  box(.12,.06,.3,mats.tunic[0],.43,.55,.28);
  box(.12,.06,.3,mats.tunic[4],.58,.55,.28);
  /* 挂衣杆 + 三件成衣 */
  box(.06,.92,.06,wood,.34,.49,-.5);
  box(.06,.92,.06,wood,.9,.49,-.5);
  box(.62,.07,.07,wood,.62,.94,-.5);
  box(.22,.38,.05,mats.cloth,.44,.72,-.5);
  box(.22,.34,.05,mats.tunic[0],.62,.72,-.5);
  box(.22,.38,.05,mats.tunic[2],.8,.72,-.5);
  /* 裁缝人台：木杆 + 布身 + 领口，正面一眼是裁缝 */
  box(.06,.72,.06,wood,.55,.38,.62);
  box(.3,.42,.2,mats.tunic[2],.55,.88,.62);
  box(.34,.05,.24,mats.gold,.55,1.1,.62);
};

// ── 生产工种：皮革 → 成衣。先扣输入，再走通用 dropGoods；成衣在 finishLot 通用 else 分支入库 ──
p2.jobs.tailor={
  canAssign(b,v){return true},
  work(v,b){
    if((resources.leather??0)<P2_TAILOR_LEATHER_COST)return false;
    resources.leather-=P2_TAILOR_LEATHER_COST;
    resources.leatherUsed=(resources.leatherUsed||0)+P2_TAILOR_LEATHER_COST;
    dropGoods(v,b,'clothes',P2_TAILOR_CLOTHES_PER_CYCLE);
    return true;
  },
};

// ── UI 注册（全部为追加，不改既有行） ───────────────────────────────────────────────
p2.addBuildButton('tailor','🧥 裁缝铺 · 25木');
p2.pages.newBuild.push(['tailor','裁缝铺','25 木材','每 6 秒消耗 2 皮革缝制 1 成衣；成衣覆盖率降低冬季柴耗（原型数值未标定）']);
p2.pages.productionTypes.push('tailor');
p2.pages.productionDesc.tailor='每 6 秒消耗 2 皮革缝制 1 成衣并运回堆场（成衣不参与食物消耗；覆盖率满后柴耗减免封顶，暂无磨损）';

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
  const mult=p2ToolMult?p2ToolMult():1;
  const leather=Math.floor(resources.leather||0);
  const dTools=Math.round((deliveries.tools||0)*10)/10;
  const dLeather=Math.round((deliveries.leather||0)*10)/10;
  const used=Math.floor(resources.leatherUsed||0);
  return `<span class="overview-ledger">工具/皮革台账 · 工具累计入库 ${dTools}（库存 ${tools}/${toolCap}，磨损 ${wear}/40，需岗 ${posts}，倍率 ${mult.toFixed(2)}）`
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
