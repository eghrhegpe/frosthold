// 采集小屋（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('gather', function (g, ctx) {
  if (ctx.variant === gatherUpgrade.variant) return sortingShelfGatherModel(g, ctx);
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

registerBuildingVariant('gather', gatherUpgrade.variant, { label: gatherUpgrade.label, upgradeOnly: true });

function sortingShelfGatherModel(g, { box, roofPart, gable, mats }) {
  const timber = cottagePaint(0x624731), clay = cottagePaint(0xb49c6f), straw = cottagePaint(0xc6a255);
  const strawEdge = cottagePaint(0xa98444), weave = cottagePaint(0xc2955f), red = cottagePaint(0xb74847);
  const herb = cottagePaint(0x658656), dried = cottagePaint(0x89945a), forest = cottagePaint(0x506b48);
  g.add(createSoilPad({width:1.92,depth:1.88,thickness:.087,material:mats.soil}));

  // 有背墙的开敞分拣棚，仍留一个小工作面，不画成种植园或仓库。
  const cx=-.09, cz=-.278, eave=1.206;
  box(1.54,.17,1.08,mats.stone,cx,.17,cz);
  box(1.46,.93,.095,clay,cx,.72,-.747);
  box(.094,.93,.96,clay,-.789,.72,-.286);
  for (const x of [-.817,.637]) for (const z of [-.751,.242]) box(.095,1.006,.094,timber,x,.749,z);
  for (const z of [-.751,.242]) box(1.57,.081,.098,timber,cx,1.187,z);
  gable(1.47,1.0,eave,.56,.071,clay,straw,strawEdge,cx,cz);
  // 前檐短束是茅草的体素边缘；不遮住正面货架。
  for (let i=0;i<9;i++) {
    const t=(i-4)*.168;
    roofPart(box(.112,.061,.112,i%3===0?strawEdge:straw,cx+t,eave+.56*(1-Math.abs(t)/.735)+.025,.301));
  }
  for (const x of [-.701,.56]) box(.068,.398,.083,timber,x,1.01,.251).rotation.z=x<0?-.67:.67;

  for (const x of [-.59,-.03,.51]) box(.065,.717,.105,timber,x,.61,-.246);
  for (const y of [.405,.751]) box(1.23,.067,.398,mats.wood,-.047,y,-.207);
  for (const [x,y,stock] of [[-.427,.784,red],[-.037,.784,herb],[.355,.784,dried],[-.261,.438,red],[.161,.438,herb]]) {
    box(.29,.117,.267,weave,x,y+.056,-.177);
    box(.313,.034,.285,strawEdge,x,y+.111,-.177);
    for (const dx of [-.076,.011,.08]) box(.063,.054,.113,stock,x+dx,y+.137,-.165);
  }
  box(.595,.042,.042,timber,.177,1.109,.09);
  for (const [x,mat] of [[-.03,herb],[.135,dried],[.30,herb],[.442,dried]]) {
    box(.023,.072,.027,weave,x,1.071,.091);
    box(.077,.084,.052,mat,x,1.010,.091);
    box(.108,.063,.069,mat,x,.957,.092);
  }
  // 前院留一个采回来的篮子和一丛野果，用于识别用途。
  box(.331,.171,.285,weave,-.55,.17,.522);
  box(.352,.043,.304,strawEdge,-.55,.248,.522);
  for (const x of [-.655,-.547,-.453]) box(.08,.081,.12,red,x,.288,.525);
  box(.35,.229,.31,forest,.611,.187,.676);
  box(.22,.16,.22,herb,.545,.331,.685);
  for (const [x,z] of [[.483,.76],[.647,.708],[.748,.621]]) box(.075,.072,.072,red,x,.34,z);
}
