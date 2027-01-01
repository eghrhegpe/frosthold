// 渔夫小屋：水边木桩棚 + 晒鱼架与小船，贴合现有生产建筑的体块风格。
registerBuildingModel('fisher', function (g, ctx) {
  const { box, roofMesh, wood, roof, mats } = ctx;
  const pad=createSoilPad({width:1.7,depth:1.5,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
  /* 木桩平台 */
  box(1.45,.1,.98,wood,0,.23,-.05);
  for(const [sx,sz] of [[-.55,-.35],[.55,-.35],[-.55,.35],[.55,.35]])box(.08,.3,.08,mats.dark,sx,.08,sz);
  /* 主棚与小门 */
  box(.95,.72,.8,wood,-.2,.64,-.05);
  roofMesh(1.2,.5,1.0,roof,-.2,1.04,-.05);
  box(.28,.48,.05,mats.dark,-.2,.6,.36);
  box(.2,.16,.04,mats.sack,-.2,.83,.36);
  /* 晒鱼架：两根立柱 + 横杆 + 鱼干 */
  box(.06,.88,.06,wood,.48,.62,-.4);
  box(.06,.88,.06,wood,.88,.62,-.4);
  box(.46,.06,.06,wood,.68,.98,-.4);
  for(const fx of [.55,.68,.81])box(.05,.28,.04,mats.sack,fx,.78,-.4);
  /* 小船与鱼筐 */
  box(.55,.12,.32,wood,.48,.28,.38);box(.34,.1,.22,mats.dark,.48,.34,.38);
  box(.3,.18,.26,mats.sack,-.48,.38,.5);
});

