// 水磨（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('mill', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  box(1.5,1.15,1.65,wood,-.14,.65,0);
  const millPlinth=createStonePlinth({width:1.58,depth:1.72,height:.22,material:mats.stone});millPlinth.position.set(-.14,.03,0);g.add(millPlinth);
  roofMesh(1.7,.8,1.8,roof,-.14,1.55,0);
  const millDoor=createDoor({width:.34,height:.66,depth:.06,slabMaterial:mats.dark});millDoor.position.set(-.14,.12,.85);g.add(millDoor);
  const millWin=createWindow({width:.2,height:.2,depth:.05,frameMaterial:mats.gold});millWin.position.set(.42,.78,.85);g.add(millWin);
  /* 引水槽 + 水闸：木轮旁一条明确的水路 */
  box(.28,.045,1.95,mats.water,.94,.035,0);
  box(.07,.26,1.95,mats.wood,.80,.13,0);
  box(.07,.26,1.95,mats.wood,1.08,.13,0);
  box(.09,.7,.09,mats.wood,.80,.4,.95);box(.09,.7,.09,mats.wood,1.08,.4,.95);
  box(.42,.09,.14,mats.wood,.94,.74,.95);
  /* 水轮 + 轮轴 */
  box(.18,.18,.18,mats.stone,.76,.62,0);
  for(let i=0;i<8;i++){const wheelSpoke=box(.14,.1,1.05,mats.dark,.86,.62,0);wheelSpoke.rotation.x=i*Math.PI/8;wheelSpoke.userData.wheel=true;}
  /* 门前粉袋、原粮袋与磨盘 */
  box(.34,.32,.3,mats.flour,.35,.16,.78);
  box(.3,.24,.28,mats.sack,-.55,.15,.8);
  box(.38,.08,.38,mats.stone,.58,.07,.7);
});
