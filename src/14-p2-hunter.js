// ===== P2 2.4：狩猎小屋（hunter）— 森林旁产出 protein + leather，砍光停产 =====
// 新开局初始值与旧存档回填：resources.leather / deliveries.leather 缺省 0（旧存档由 p2.afterLoad 回填）。
resources.leather=resources.leather??0;
deliveries.leather=deliveries.leather??0;

buildingDefs.hunter={label:'狩猎小屋',cost:{wood:15},w:2,d:2,desc:'在森林旁狩猎，获得蛋白质与皮革',jobs:1};

p2.placeRules.hunter=(x,z,rot,cells)=>grid.filter(t=>t.type==='forest'&&!t.build&&Math.hypot(t.wx-x,t.wz-z)<=4.5).length>=3;

p2.jobs.hunter={
  canAssign(b,v){return gatherForestOk(b)},
  work(v,b){
    if(!gatherForestOk(b)){releaseVillager(v);message('狩猎小屋附近的森林已被砍光，请保留森林或迁建。');return false}
    const mult=p2.yieldMult(v,b);
    v.carry='hunter';
    v.carryAmount=+(2.5*mult).toFixed(2);
    v.carryLeather=+(1*mult).toFixed(2);
    v.cargo.visible=true;v.cargo.children[0].visible=false;v.cargo.children[1].visible=true;v.cargo.children[2].visible=false;
    if(!sendVillager(v,1.8,1.8,'return',b)){v.carry=null;v.carryAmount=0;v.carryLeather=0;v.cargo.visible=false;return false}
    return true;
  }
};

p2.deliver.hunter=v=>{
  const foodAmt=v.carryAmount||0,leatherAmt=v.carryLeather||0;
  const gain=p2.food.add('protein',foodAmt);
  deliveries.food+=gain;
  resources.leather=(resources.leather||0)+leatherAmt;
  deliveries.leather=(deliveries.leather||0)+leatherAmt;
  v.carryLeather=0;
  p2.finishReturn(v);
};

p2.meshes.hunter=(g,{box,roofMesh,wood,roof,mats})=>{
  box(1.7,.08,1.5,mats.soil,0,.05,0);
  /* 小木屋：木墙 + 四坡顶 + 小门 */
  box(1.1,.85,.95,wood,-.28,.47,-.12);
  roofMesh(1.35,.55,1.15,roof,-.28,.98,-.12);
  box(.32,.58,.08,mats.dark,-.28,.3,.37);
  /* 挂晒架：两根立柱 + 横杆 + 绷开的兽皮 */
  box(.06,.95,.06,wood,-.08,.5,-.52);
  box(.06,.95,.06,wood,.92,.5,-.52);
  box(1.2,.07,.07,wood,.42,1.05,-.52);
  box(.34,.46,.04,mats.fur,.42,.78,-.52);
  /* 地上的兽皮与木箱 */
  box(.3,.16,.26,wood,.55,.16,.48);
  box(.4,.05,.3,mats.fur,.38,.42,.48);
};

p2.pages.newBuild.push(['hunter','狩猎小屋','15 木材','需靠近森林，不受季节影响地获得蛋白质与皮革']);
p2.pages.productionTypes.push('hunter');
p2.pages.productionDesc.hunter='每 6 秒获得 2.5 蛋白与 1 皮革，需靠近森林，不受季节影响';
p2.pages.overviewLines.push(()=>`狩猎与皮革 · 皮革 ${(resources.leather??0).toFixed(1)}`);
p2.addBuildButton('hunter','🏹 狩猎小屋 · 15木');

p2.afterLoad.push(()=>{
  if(resources.leather==null||!Number.isFinite(resources.leather))resources.leather=0;
  if(deliveries.leather==null||!Number.isFinite(deliveries.leather))deliveries.leather=0;
});
