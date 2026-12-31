// 裁缝铺（阶段 4 从 18-tailor.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('tailor', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    const pad=createSoilPad({width:1.72,depth:1.52,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
    box(1.06,.82,.92,wood,-.3,.46,-.14);
    roofMesh(1.32,.55,1.12,roof,-.3,.95,-.14);
    const tailorDoor=createDoor({width:.3,height:.56,depth:.08,slabMaterial:mats.dark});tailorDoor.position.set(-.3,.01,.33);g.add(tailorDoor);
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
});
