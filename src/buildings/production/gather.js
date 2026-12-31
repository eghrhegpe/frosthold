// 采集小屋（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('gather', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  const pad=createSoilPad({width:1.7,depth:1.5,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
  /* 草顶敞棚 */
  box(.13,1.05,.13,wood,-.55,.55,.3);box(.13,1.05,.13,wood,.55,.55,.3);box(.13,.6,.13,wood,0,.3,-.55);
  roofMesh(1.55,.7,1.2,mats.sack,0,1.25,.28);
  /* 晾晒架 + 挂篮 */
  box(.95,.08,.08,wood,0,1.05,-.62);
  box(.05,.62,.05,wood,-.45,.55,-.62);box(.05,.62,.05,wood,.45,.55,-.62);
  box(.22,.2,.18,mats.sack,0,.9,-.62);
  /* 浆果丛：四丛，红点更大更多 */
  for(let i=0;i<4;i++){
   const bx=-.62+i*.34;
   box(.3,.28,.3,mats.leaf,bx,.19,-.28);
   for(const d of[[-.06,.1],[.07,.08],[0,.18]])box(.11,.11,.11,mats.berry,bx+d[0],.33+d[1],-.28);
  }
  /* 两只满篮红浆果 */
  for(const bx of[-.42,.05]){
   box(.34,.22,.32,mats.sack,bx,.18,.5);
   for(let j=0;j<3;j++)box(.1,.1,.1,mats.berry,bx-.1+j*.1,.32,.46);
  }
  /* 晾着的香草束 */
  for(const hx of[-.2,.2])box(.08,.22,.08,mats.leaf,hx,.85,-.66);
});
