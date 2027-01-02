// 采石场（阶段 4 从 12b-stone.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('stonePit', function (g, ctx) {
  if (ctx.variant === stonePitUpgrade.variant) return derrickYardQuarryModel(g, ctx);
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

registerBuildingVariant('stonePit', stonePitUpgrade.variant, { label: stonePitUpgrade.label, upgradeOnly: true });

function derrickYardQuarryModel(g, { box, roofPart, mats }) {
  const face = cottagePaint(0x838986), shade = cottagePaint(0x686f71), block = cottagePaint(0xb0b7ad);
  const timber = cottagePaint(0x795238), brace = cottagePaint(0x573e30), rope = cottagePaint(0xbca070);
  g.add(createSoilPad({width:1.92,depth:1.89,thickness:.085,material:mats.soil}));

  // 与黑暗的矿口区分：裸露的浅色三级岩面，石块集中在前部平整的装卸台。
  box(1.80,.235,1.13,face,-.021,.201,-.328);
  box(1.61,.227,.787,shade,-.113,.423,-.492);
  box(1.41,.239,.49,face,-.18,.645,-.641);
  for (const [x,y,z,w,d] of [[-.57,.325,-.075,.31,.41],[-.07,.323,-.155,.36,.29],[-.6,.545,-.41,.46,.36],[-.20,.772,-.641,.53,.36]])
    box(w,.034,d,block,x,y,z);
  box(1.67,.087,.67,shade,.028,.123,.538);
  for (const [x,y,z,w] of [[-.59,.251,.579,.42],[-.51,.434,.577,.36],[-.048,.255,.677,.35],[.651,.258,.714,.33]]) {
    box(w,.178,.294,block,x,y,z);
    box(w*.77,.016,.030,face,x,y+.09,z+.068);
  }

  // 后脚落在岩台、前脚落在铺地上的双斜撑吊架，横梁上不加第二只吊钩。
  for (const [x,z,base] of [[-.61,.27,.164],[.55,.27,.164],[-.61,-.56,.77],[.55,-.56,.536]]) {
    const top=1.54;
    box(.237,.093,.22,shade,x,base+.043,z);
    box(.103,top-base,.105,timber,x,(top+base)/2,z);
  }
  for (const x of [-.61,.55]) {
    box(.119,.105,.976,brace,x,1.487,-.145);
    box(.069,.71,.087,timber,x,1.232,.084).rotation.x=-.58;
  }
  for (const z of [-.56,.27]) box(1.36,.13,.144,timber,-.03,1.545,z);
  roofPart(box(.15,.112,.974,brace,.335,1.642,-.148));
  roofPart(box(.221,.135,.185,mats.dark,.335,1.663,.365));
  const lift=roofPart(box(.037,.717,.037,rope,.326,1.277,.374));
  lift.userData.auditPart='hoist';
  roofPart(box(.39,.196,.329,block,.326,.768,.374));
  for (const x of [.166,.486]) {
    roofPart(box(.04,.286,.036,rope,(x+.326)/2,.884,.376)).rotation.z=x<.3?-.60:.60;
    roofPart(box(.035,.038,.338,rope,x,.667,.374));
  }
  box(.19,.104,.075,mats.stone,-.722,.303,.775).rotation.y=.54;
  box(.055,.054,.374,timber,-.672,.248,.681).rotation.y=.29;
}
