// 农田 / 单格耕地（阶段 4 从 16-fields.js 与 10-defs-buildings.js 迁出）。
//
// 田里庄稼的 InstancedMesh 与 userData.beds 仍由本文件创建，16-fields.js 的 syncBeds
// 继续按 userData.beds 同步生长阶段；cropOffsets/cropRows/plantsPerBed 同处一个脚本作用域。
 // Leave both axes clear at each cell centre, including after rotation.
 const cropOffsets=[-1.29,-.71,-.29,.29,.71,1.29];
 const cropRows=cropOffsets.slice(3);
 const plantsPerBed=cropRows.length*cropOffsets.length;
 function makeBeds(g,box,small=false){
  if(small){
   box(.98,.12,.98,mats.soil,0,fieldSurface.top-.06,0);
   for(const z of [-.29,.29])box(.96,.06,.18,mats.cropRow,0,.17,z);
   const plants=new THREE.InstancedMesh(boxGeo(1,1,1),mats.whiteCrop??=new THREE.MeshStandardMaterial({color:0xffffff}),4);
   plants.frustumCulled=false;plants.visible=false;g.add(plants);
   g.userData.beds=[{plants,stage:0}];return;
  }
  box(fieldSurface.half*2,.12,fieldSurface.half*2,mats.soil,0,fieldSurface.top-.06,0);
  g.userData.beds=[-1,1].map(side=>{
   const plants=new THREE.InstancedMesh(boxGeo(1,1,1),mats.whiteCrop??=new THREE.MeshStandardMaterial({color:0xffffff}),plantsPerBed);
   plants.frustumCulled=false;
   plants.visible=false;
   g.add(plants);
   for(const z of cropRows)box(2.74,.06,.18,mats.cropRow,0,.17,z*side);
   return {plants,side,stage:0};
  });
 }

registerBuildingModel('farm', function (g, ctx) {
  makeBeds(g, ctx.box, false);
});
registerBuildingModel('plot', function (g, ctx) {
  makeBeds(g, ctx.box, true);
});
