// 护林小屋（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('lumber', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  const pad=createSoilPad({width:1.86,depth:1.86,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
  /* 敞棚 + 横梁 */
  box(.14,1.08,.14,wood,-.6,.56,-.5);box(.14,1.08,.14,wood,.6,.56,-.5);
  box(1.5,.14,.1,wood,0,.5,-.78);
  const lshed=box(1.74,.1,1.25,roof,0,1.19,-.1);lshed.rotation.x=.34;lshed.userData.stage='roof';
  for(const sx of[-.6,.6])box(.1,1.0,.1,wood,sx,.52,.55);
  /* 整木垛：三层原木 */
  for(let i=0;i<3;i++)box(1.05,.16,.16,wood,-.38,.13,.25+i*.19);
  for(let i=0;i<2;i++)box(1.05,.16,.16,wood,-.38,.29,.345+i*.19);
  box(1.05,.16,.16,wood,-.38,.45,.44);
  /* 锯坑：暗槽 + 架上原木 + 大锯 */
  box(.7,.05,.9,mats.dark,.48,.03,.2);
  box(1.0,.18,.18,wood,.48,.22,.2);
  const lblad=box(.04,.5,.16,mats.stone,.48,.48,.42);lblad.rotation.z=.12;
  box(.14,.08,.22,mats.dark,.48,.7,.42);
  /* 新伐树桩与放倒的带枝原木 */
  box(.28,.36,.28,wood,.72,.18,-.5);box(.18,.06,.18,mats.pileFood,.72,.37,-.5);
  box(.9,.16,.16,wood,.1,.12,.74);
});
