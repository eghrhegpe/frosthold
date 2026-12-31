// 狩猎小屋（阶段 4 从 14-p2-hunter.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('hunter', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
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
});
