// 铁匠铺（阶段 4 从 12-p2-tools.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('blacksmith', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    const pad=createSoilPad({width:1.78,depth:1.58,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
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
});
