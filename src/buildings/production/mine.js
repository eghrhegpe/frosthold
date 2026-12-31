// 矿场（阶段 4 从 12-p2-tools.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
// 轮子几何沿用原模块常量：
const MINE_WHEEL_GEO = new THREE.CylinderGeometry(.15,.15,.08,8);
registerBuildingModel('mine', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    const pad=createSoilPad({width:1.72,depth:1.52,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
    /* 矿石堆与散落矿石 */
    box(.78,.3,.66,mats.rock,-.36,.22,.1);
    box(.55,.24,.5,mats.rock,-.42,.46,.06);
    box(.42,.2,.38,mats.stone,.38,.16,-.28);
    /* 矿石轨道 + 矿车 */
    box(1.3,.05,.06,mats.dark,-.05,.09,.56);box(1.3,.05,.06,mats.dark,-.05,.09,.72);
    for(let i=0;i<4;i++)box(.07,.05,.26,mats.wood,-.55+i*.36,.09,.64);
    box(.52,.26,.32,mats.dark,.35,.36,.64);
    box(.44,.12,.24,mats.rock,.35,.55,.64);
    const mw1=new THREE.Mesh(MINE_WHEEL_GEO,mats.dark);mw1.position.set(.22,.18,.78);mw1.rotation.z=Math.PI/2;mw1.castShadow=true;g.add(mw1);
    const mw2=new THREE.Mesh(MINE_WHEEL_GEO,mats.dark);mw2.position.set(.48,.18,.78);mw2.rotation.z=Math.PI/2;mw2.castShadow=true;g.add(mw2);
    /* 井架 + 棚顶 + 吊桶 */
    box(.14,1.28,.14,wood,-.5,.64,.42);
    box(.14,1.28,.14,wood,.5,.64,.42);
    box(1.16,.1,.12,wood,0,1.26,.42);
    box(.14,1.02,.14,wood,-.5,.51,-.42);
    box(.14,1.02,.14,wood,.5,.51,-.42);
    box(1.16,.08,.08,wood,0,1.0,-.42);
    box(.04,1.0,.04,mats.dark,0,.82,.42);
    box(.24,.22,.24,mats.wood,0,.3,.42);
    roofMesh(1.55,.72,1.15,roof,0,1.48,.12);
    /* 靠在矿堆上的十字镐 */
    const pick=box(.05,.8,.05,wood,.62,.42,.18);pick.rotation.z=-.3;
    box(.34,.07,.07,mats.stone,.52,.8,.18);
});
