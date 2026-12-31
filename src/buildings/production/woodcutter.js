// 劈柴场（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('woodcutter', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  const pad=createSoilPad({width:1.7,depth:1.5,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
  /* 劈柴墩 + 大斧 + 木楔 */
  box(.42,.34,.42,wood,0,.24,.18);
  const wcaxe=box(.06,.55,.06,wood,.11,.6,.2);wcaxe.rotation.z=-.35;
  box(.26,.12,.12,mats.stone,.21,.82,.2);
  box(.07,.12,.07,mats.stone,.14,.44,.18);
  /* 劈好的柴垛两堆 */
  for(let i=0;i<3;i++)box(.95,.11,.14,wood,-.32,.14+i*.11,-.42);
  for(let i=0;i<2;i++)box(.5,.1,.12,wood,.45,.13+i*.1,-.36);
  /* 单坡柴棚 + 棚下新劈的柴 */
  box(.14,1.1,.14,wood,-.6,.55,.45);box(.14,1.1,.14,wood,.6,.55,.45);
  const wcs=box(1.55,.1,.95,roof,0,1.14,.45);wcs.rotation.x=.1;wcs.userData.stage='roof';
  box(.85,.12,.12,wood,0,.12,.48);box(.6,.1,.12,wood,0,.24,.48);
});
