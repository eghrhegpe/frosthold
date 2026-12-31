// 采石场（阶段 4 从 12b-stone.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('stonePit', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
   box(1.86,.09,1.86,mats.dark,0,.05,0);
   for(let i=0;i<3;i++){
    box(1.75,.22,1.66-i*.44,mats.rock,0,.18+i*.21,-i*.22);
    box(.48,.22,.33,mats.stone,.58-i*.53,.2,.65);
   }
   box(.12,1.5,.12,wood,-.68,.75,.18);
   box(1.2,.12,.12,wood,-.18,1.45,.18);
   box(.04,.6,.04,mats.dark,.3,1.15,.18);
   box(.38,.26,.36,mats.stone,.3,.8,.18);
});
