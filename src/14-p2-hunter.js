// ===== P2 2.4：狩猎小屋（hunter）— 森林旁产出 protein + leather，砍光停产 =====
// 新开局初始值与旧存档回填：p2.ensureResource/ensureDelivery 同时覆盖当前会话与读档后重填。
p2.ensureResource('leather',0,Number.isFinite);
p2.ensureDelivery('leather',0,Number.isFinite);

buildingDefs.hunter={label:'狩猎小屋',cost:{wood:15},w:2,d:2,desc:'在森林旁狩猎，获得蛋白质与皮革',jobs:1};

p2.placeRules.hunter=(x,z,rot,cells)=>grid.filter(t=>t.type==='forest'&&!t.build&&Math.hypot(t.wx-x,t.wz-z)<=4.5).length>=3;

p2.jobs.hunter={
  stockKey:'food',
  canAssign(b,v){return gatherForestOk(b)},
  work(v,b){
    if(!gatherForestOk(b)){releaseVillager(v);message('狩猎小屋附近的森林已被砍光，请保留森林或迁建。');return false}
    const mult=p2.yieldMult(v,b);
    dropGoods(v,b,'hunter',+(2.5*mult).toFixed(2),+(1*mult).toFixed(2));
    return true;
  }
};

p2.meshes.hunter=(g,{box,roofMesh,wood,roof,mats})=>{
  box(1.7,.08,1.5,mats.soil,0,.05,0);
  /* 小木屋：木墙 + 四坡顶 + 小门 + 门旁兽皮 */
  box(1.1,.85,.95,wood,-.28,.47,-.12);
  roofMesh(1.35,.55,1.15,roof,-.28,.98,-.12);
  box(.32,.58,.08,mats.dark,-.28,.3,.37);
  box(.24,.3,.05,mats.sack,.12,.5,.37);
  /* 门楣鹿角：猎人小屋的标志 */
  for(const sg of[-1,1]){
    const stem=box(.05,.32,.05,mats.dark,-.28+sg*.14,.78,.4);stem.rotation.z=sg*.35;
    const tine=box(.05,.22,.05,mats.dark,-.28+sg*.27,.94,.4);tine.rotation.z=-sg*.5;
    const tine2=box(.15,.05,.05,mats.dark,-.28+sg*.23,.8,.4);tine2.rotation.z=sg*.25;
  }
  /* 挂晒架：两根立柱 + 横杆 + 两张兽皮 */
  box(.06,.95,.06,wood,-.08,.5,-.52);
  box(.06,.95,.06,wood,.92,.5,-.52);
  box(1.2,.07,.07,wood,.42,1.05,-.52);
  box(.3,.44,.04,mats.fur,.26,.78,-.52);
  box(.24,.32,.04,mats.sack,.66,.74,-.52);
  /* 地上的兽皮、木箱与猎弓 */
  box(.3,.16,.26,wood,.55,.16,.48);
  box(.4,.05,.3,mats.fur,.38,.42,.48);
  const bow=box(.04,.55,.04,mats.dark,.78,.72,.15);bow.rotation.z=.18;
};

p2.pages.newBuild.push(['hunter','狩猎小屋','15 木材','需靠近森林，不受季节影响地获得蛋白质与皮革']);
p2.pages.productionTypes.push('hunter');
p2.pages.productionDesc.hunter='每 6 秒获得 2.5 蛋白与 1 皮革，需靠近森林，不受季节影响';
p2.pages.overviewLines.push(()=>`狩猎与皮革 · 皮革 ${(resources.leather??0).toFixed(1)}`);
p2.addBuildButton('hunter','🏹 狩猎小屋 · 15木');
// leather 的缺省/有限性回填已由文件顶部 p2.ensureResource/ensureDelivery 注册的 afterLoad 完成。
