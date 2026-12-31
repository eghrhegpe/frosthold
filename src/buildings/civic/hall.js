// 议事厅（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变；屋顶用 hall 专属 roofBlue）。
registerBuildingModel('hall', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  g.add(createStonePlinth({width:2.9,depth:2.7,height:.16,material:mats.stone}));box(1.5,.08,.44,mats.stone,0,.06,1.4);
  box(2.5,1.06,2.3,wood,0,.69,0);box(2.62,.13,2.42,mats.gold,0,1.16,0);
  box(.78,.92,.1,mats.dark,0,.62,1.16);box(.08,.92,.12,mats.gold,0,.62,1.17);box(.95,.13,.16,mats.gold,0,1.24,1.17);
  for(const sx of[-.75,.75]){const w=createWindow({width:.26,height:.24,depth:.05,frameMaterial:mats.gold});w.position.set(sx,.66,1.16);g.add(w);}
  box(2.5,.72,2.3,wood,0,1.58,0);
  g.add(createCornerPosts({width:.14,depth:.14,height:1.78,spanX:2.4,spanZ:2.2,baseY:.16,material:mats.dark}));
  for(const x of[-.75,0,.75]){const w=createWindow({width:.28,height:.31,depth:.07,frameMaterial:mats.gold});w.position.set(x,1.58,1.16);g.add(w);}
  gable(2.5,2.3,1.94,1.12,.18);
  roofPart(box(.32,.99,.32,mats.stone,-.5,2.64,-.3));
  // 镂空钟楼，金钟悬在四柱之间。
  roofPart(box(.82,.58,.82,wood,0,2.98,0));
  roofPart(box(.94,.1,.94,mats.dark,0,3.29,0));
  for(const x of[-.34,.34])for(const z of[-.34,.34])roofPart(box(.1,.68,.1,mats.dark,x,3.65,z));
  roofPart(box(.29,.37,.29,mats.gold,0,3.79,0));
  roofPart(box(.44,.1,.44,mats.gold,0,3.58,0));
  roofMesh(1.04,.64,1.04,roof,0,4.28,0);
  roofPart(box(.06,.8,.06,mats.dark,0,4.8,0));
  roofPart(box(.56,.31,.05,mats.gold,.3,5,0));
  for(const sx of[-1.3,1.3]){box(.15,.66,.15,mats.stone,sx,.49,1.28);box(.19,.1,.19,mats.gold,sx,.85,1.28)}
});
