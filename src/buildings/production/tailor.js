// 裁缝铺（阶段 4 从 18-tailor.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('tailor', function (g, ctx) {
  if (ctx.variant === tailorUpgrade.variant) return displayBayTailorModel(g, ctx);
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

registerBuildingVariant('tailor', tailorUpgrade.variant, { label: tailorUpgrade.label, upgradeOnly: true });

function displayBayTailorModel(g, { box, roofPart, gable, mats }) {
  const timber = cottagePaint(0x593e35), plaster = cottagePaint(0xe5cfa2), tiles = cottagePaint(0x674a76);
  const plum = cottagePaint(0x914c64), moss = cottagePaint(0x64827a), cream = cottagePaint(0xe7d8ac);
  g.add(createSoilPad({width:1.91,depth:1.8,thickness:.082,material:mats.soil}));

  // 左侧保留带门的小工房，右侧是唯一的裁衣桌和开放展衣架。
  g.add(createStonePlinth({width:.88,depth:1.19,height:.16,material:mats.stone,x:-.46,z:-.19}));
  box(.82,.91,1.10,plaster,-.46,.617,-.19);
  for (const x of [-.87,-.05]) for (const z of [-.73,.35]) box(.075,.94,.075,timber,x,.625,z);
  gable(.82,1.10,1.072,.51,.037,plaster,tiles,timber,-.46,-.19);
  const door=createDoor({width:.32,height:.65,depth:.06,slabMaterial:timber,
    handleMaterial:mats.gold,handleSize:.042,handleDepth:.032,handleX:.09,handleY:.31,handleZ:.045});
  door.position.set(-.49,.16,.374); g.add(door);
  box(.49,.075,.24,mats.stone,-.49,.113,.466);
  const attic=createWindow({width:.24,height:.19,depth:.055,frameMaterial:timber,
    glassMaterial:mats.gold,glassWidth:.15,glassHeight:.105,glassDepth:.025,glassZ:.032});
  attic.position.set(-.46,1.23,.374); g.add(attic);

  for (const x of [.04,.831]) box(.075,1.04,.075,timber,x,.604,.59);
  box(.91,.084,.1,timber,.43,1.12,.592);
  box(.88,.115,.08,timber,.43,1.29,-.43);
  box(.067,1.23,.067,timber,.83,.697,-.43);
  for (let i=0;i<7;i++) {
    const x=.065+i*.1295, mat=i%2===0?plum:cream;
    roofPart(box(.13,.044,1.30,mat,x,1.244,.18)).rotation.x=.15;
    roofPart(box(.129,.115,.049,mat,x,1.116,.817));
  }
  for (const x of [.14,.69]) for (const z of [.24,.67]) box(.064,.41,.064,timber,x,.287,z);
  box(.68,.076,.52,mats.wood,.415,.53,.455);
  for (const [x,mat] of [[.20,cream],[.37,plum],[.57,moss]]) {
    box(.14,.063,.29,mat,x,.60,.508);
    box(.145,.034,.21,mat,x+.012,.645,.538);
  }
  box(.65,.045,.045,timber,.43,1.016,-.205);
  for (const [x,mat] of [[.265,moss],[.61,plum]]) {
    box(.026,.084,.032,timber,x,.978,-.205);
    box(.212,.116,.067,mat,x,.875,-.202);
    box(.141,.263,.069,mat,x,.782,-.202);
    box(.146,.026,.073,cream,x,.723,-.203);
  }
  box(.24,.19,.052,timber,-.15,.984,.497);
  box(.139,.048,.02,cream,-.15,.98,.53);
  box(.027,.17,.028,timber,-.15,1.13,.497);
}
