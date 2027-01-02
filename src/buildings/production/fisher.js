// 渔夫小屋：水边木桩棚 + 晒鱼架与小船，贴合现有生产建筑的体块风格。
registerBuildingModel('fisher', function (g, ctx) {
  if (ctx.variant === fisherUpgrade.variant) return netShelterFisherModel(g, ctx);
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


registerBuildingVariant('fisher', fisherUpgrade.variant, { label: fisherUpgrade.label, upgradeOnly: true });

function netShelterFisherModel(g, { box, roofPart, gable, mats }) {
  const posts = cottagePaint(0x534339), boards = cottagePaint(0x947454), teal = cottagePaint(0x43666a);
  const gray = cottagePaint(0xadc0be), cord = cottagePaint(0xc6ab7a), tar = cottagePaint(0x394749);
  // 木桩平台不伸出地块；维持一只船，侧棚用来理网和挂鱼，不表示额外渔区。
  for (const x of [-.79,-.26,.26,.79]) for (const z of [-.72,.66]) box(.107,.33,.107,posts,x,.167,z);
  for (const x of [-.77,0,.77]) box(.119,.115,1.65,posts,x,.268,-.02);
  for (let i=0;i<10;i++) box(1.80,.082,.161,i%4===0?mats.wood:boards,0,.341,-.766+i*.169);

  const cx=-.47, cz=-.273, top=1.17;
  box(.81,.79,1.04,boards,cx,.775,cz);
  for (const y of [.51,.70,.90,1.095]) box(.824,.033,1.052,posts,cx,y,cz);
  for (const x of [-.857,-.081]) for (const z of [-.781,.229]) box(.077,.814,.081,posts,x,.778,z);
  gable(.81,1.04,top,.45,.044,boards,teal,posts,cx,cz);
  const door = createDoor({width:.31,height:.56,depth:.061,slabMaterial:posts,
    handleMaterial:mats.gold,handleSize:.042,handleDepth:.025,handleX:.09,handleY:.27,handleZ:.052});
  door.position.set(-.52,.381,.259); g.add(door);
  box(.17,.129,.034,tar,-.44,1.33,.255);
  box(.108,.047,.025,gray,-.44,1.33,.283);

  for (const x of [.085,.823]) for (const z of [-.732,.252]) box(.073,.87,.073,posts,x,.812,z);
  for (const z of [-.732,.252]) box(.826,.075,.083,posts,.454,1.222,z);
  roofPart(box(.899,.083,1.22,teal,.454,1.35,-.238)).rotation.x=.15;
  for (const x of [.077,.346,.612,.839]) roofPart(box(.041,.033,1.20,boards,x,1.401,-.238)).rotation.x=.15;

  // 后杆挂三条带鱼尾的鱼；前桌铺方格渔网，留出取货边。
  box(.71,.048,.049,posts,.45,1.057,-.47);
  for (const [x,y] of [[.21,.911],[.43,.879],[.65,.91]]) {
    box(.024,.115,.027,cord,x,1.006,-.459);
    box(.082,.186,.044,gray,x,y,-.447);
    box(.109,.047,.042,gray,x,y-.103,-.447);
  }
  for (const x of [.17,.73]) for (const z of [-.136,.276]) box(.057,.31,.055,posts,x,.533,z);
  box(.68,.077,.49,boards,.447,.712,.078);
  for (const x of [.28,.38,.48,.58]) box(.018,.022,.33,cord,x,.759,.081);
  for (const z of [-.044,.044,.132,.215]) box(.39,.022,.018,cord,.435,.762,z);
  for (const [x,z] of [[.29,-.057],[.59,.207]]) box(.039,.035,.047,mats.gold,x,.771,z);

  // 船托在前沿；舷板露出中间的暗色船舱。
  box(.56,.077,.344,posts,.412,.46,.641);
  for (const z of [.486,.797]) box(.53,.095,.062,boards,.412,.519,z);
  box(.101,.091,.29,boards,.134,.516,.641);
  box(.101,.091,.29,boards,.69,.516,.641);
  box(.36,.016,.23,tar,.411,.506,.64);
  box(.059,.04,.26,cord,.38,.54,.642);
  box(.25,.17,.235,cord,-.167,.463,.677);
  box(.18,.026,.159,gray,-.17,.556,.674);
}
