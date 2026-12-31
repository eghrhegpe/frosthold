// 贸易站（阶段 4 从 23-trade.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
// 轮子几何沿用原模块常量：
const TRADE_WHEEL_GEO = new THREE.CylinderGeometry(.2, .2, .09, 8);
registerBuildingModel('tradingPost', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    const pad=createSoilPad({width:2.55,depth:2.35,thickness:0.16,material:mats.soil});pad.position.set(0,0,0);g.add(pad);
    box(1.55, .88, 1.22, wood, -.36, .52, -.12);
    roofMesh(1.86, .64, 1.54, roof, -.36, 1.25, -.12);
    /* 贸易站：蓝布幌 + 前摊台 + 货箱 + 手推货车，「交易」看幌子、摊台和车 */
    box(.5, .7, .05, mats.cloth, -1.17, .62, -.12);
    box(.9, .4, .5, mats.wood, .55, .2, .6);
    box(.95, .08, .55, mats.gold, .55, .44, .6);
    box(.48, .42, .48, mats.wood, .78, .29, -.36);
    box(.4, .34, .4, mats.sack, .38, .23, -.58);
    box(.34, .3, .34, mats.sack, -.78, .22, .78);
    /* 手推货车：木斗 + 两个轮子 + 车把 + 车上货箱 */
    box(.9, .26, .42, wood, .35, .36, 1.08);
    box(.3, .26, .26, wood, .15, .6, 1.08);
    box(.28, .24, .24, mats.sack, .48, .59, 1.08);
    const w1=new THREE.Mesh(TRADE_WHEEL_GEO,mats.dark);w1.position.set(.12,.2,1.3);w1.rotation.z=Math.PI/2;w1.castShadow=true;g.add(w1);
    const w2=new THREE.Mesh(TRADE_WHEEL_GEO,mats.dark);w2.position.set(.58,.2,1.3);w2.rotation.z=Math.PI/2;w2.castShadow=true;g.add(w2);
    box(.06, .06, .36, wood, .8, .44, 1.08);
    /* 门前立杆挂金幡 */
    box(.08, .86, .08, wood, 1.05, .55, -.75);
    box(.52, .24, .07, mats.gold, 1.05, .98, -.75);
});
