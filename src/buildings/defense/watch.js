// 哨塔（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('watch', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  /* 瞭望塔：四柱脚手架 + 斜撑 + 平台护栏 + 顶棚 + 梯子 + 火盆 + 旗，剪影就是塔 */
  for(const sx of[-.5,.5])for(const sz of[-.5,.5])box(.14,2.1,.14,wood,sx,1.05,sz);
  for(const sz of[-.5,.5])for(const sg of[-1,1]){const br=box(.1,1.5,.08,wood,0,1.02,sz);br.rotation.z=sg*.68;}
  for(const sx of[-.5,.5])for(const sg of[-1,1]){const br=box(.08,1.5,.1,wood,sx,1.02,0);br.rotation.x=sg*.68;}
  box(1.45,.16,1.45,wood,0,2.1,0);
  /* 护栏 */
  for(const sx of[-.65,.65])box(.07,.5,.07,wood,sx,2.4,.65);
  box(1.36,.07,.07,wood,0,2.6,.65);
  for(const sx of[-.65,.65])box(.07,.07,.07,wood,sx,2.56,.65);
  roofMesh(1.85,.85,1.85,roof,0,2.95,0);
  /* 正面的梯子 */
  for(const sx of[-.16,.16])box(.05,1.9,.06,wood,sx,1.0,.72);
  for(let i=0;i<5;i++)box(.32,.05,.05,wood,0,.4+i*.35,.76);
  /* 火盆 + 旗 */
  box(.3,.12,.3,mats.dark,.42,2.24,.42);box(.2,.12,.2,mats.fire,.42,2.35,.42);
  const wp=box(.05,.7,.05,mats.dark,0,3.45,0);wp.userData.stage='roof';
  const wf=box(.34,.22,.04,mats.gold,.19,3.65,0);wf.userData.stage='roof';
});
