// 护林小屋（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('lumber', function (g, ctx) {
  if (ctx.variant === lumberUpgrade.variant) return seedlingYardForesterModel(g, ctx);
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  const pad=createSoilPad({width:1.86,depth:1.86,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
  /* 敞棚 + 横梁 */
  box(.14,1.08,.14,wood,-.6,.56,-.5);box(.14,1.08,.14,wood,.6,.56,-.5);
  box(1.5,.14,.1,wood,0,.5,-.78);
  const lshed=box(1.74,.1,1.25,roof,0,1.19,-.1);lshed.rotation.x=.34;lshed.userData.stage='roof';
  for(const sx of[-.6,.6])box(.1,1.0,.1,wood,sx,.52,.55);
  /* 整木垛：三层原木 */
  for(let i=0;i<3;i++)box(1.05,.16,.16,wood,-.38,.13,.25+i*.19);
  for(let i=0;i<2;i++)box(1.05,.16,.16,wood,-.38,.29,.345+i*.19);
  box(1.05,.16,.16,wood,-.38,.45,.44);
  /* 锯坑：暗槽 + 架上原木 + 大锯 */
  box(.7,.05,.9,mats.dark,.48,.03,.2);
  box(1.0,.18,.18,wood,.48,.22,.2);
  const lblad=box(.04,.5,.16,mats.stone,.48,.48,.42);lblad.rotation.z=.12;
  box(.14,.08,.22,mats.dark,.48,.7,.42);
  /* 新伐树桩与放倒的带枝原木 */
  box(.28,.36,.28,wood,.72,.18,-.5);box(.18,.06,.18,mats.pileFood,.72,.37,-.5);
  box(.9,.16,.16,wood,.1,.12,.74);
});

registerBuildingVariant('lumber', lumberUpgrade.variant, { label: lumberUpgrade.label, upgradeOnly: true });

function seedlingYardForesterModel(g, { box, roofPart, gable, mats }) {
  const cedar = cottagePaint(0x604731), boards = cottagePaint(0xa37b50), shake = cottagePaint(0x50654b);
  const bark = cottagePaint(0x755137), endgrain = cottagePaint(0xc0935a);
  const soil = cottagePaint(0x52432f), leaf = cottagePaint(0x476548), tips = cottagePaint(0x779156);
  g.add(createSoilPad({width:1.94,depth:1.9,thickness:.082,material:mats.soil}));

  // 左后还是护林工的架锯和整木，右前两行苗圃与采伐区分开。
  g.add(createStonePlinth({width:1.14,depth:1.02,height:.115,material:mats.stone,x:-.306,z:-.37}));
  box(1.05,.94,.11,boards,-.305,.595,-.79);
  for (const x of [-.832,.215]) for (const z of [-.79,.105]) box(.094,1.01,.094,cedar,x,.617,z);
  for (const x of [-.832,.215]) {
    box(.117,.10,1.04,cedar,x,1.104,-.337);
    box(.06,.42,.077,cedar,x,.944,-.020).rotation.x=-.58;
  }
  gable(1.05,.96,1.13,.44,.063,boards,shake,cedar,-.31,-.365);
  roofPart(box(.26,.119,.062,cedar,-.31,1.298,.143));
  roofPart(box(.14,.035,.016,tips,-.31,1.30,.181));

  for (const x of [-.74,-.19]) {
    for (const s of [-1,1]) box(.07,.398,.07,cedar,x,.31,.31+s*.075).rotation.x=s*.38;
    box(.114,.073,.29,cedar,x,.49,.31);
  }
  box(.84,.19,.19,bark,-.452,.602,.31);
  box(.038,.15,.15,endgrain,-.024,.601,.31);
  box(.027,.47,.11,mats.stone,-.425,.72,.421).rotation.z=.19;
  box(.096,.07,.15,cedar,-.465,.944,.421);
  box(.23,.22,.23,bark,-.77,.196,.744);
  box(.2,.043,.2,endgrain,-.77,.317,.744);

  for (const z of [-.005,.536]) {
    box(.56,.13,.378,boards,.632,.147,z);
    box(.48,.033,.296,soil,.632,.217,z);
    for (const x of [.49,.754]) {
      const h = x>.6 ? .28 : .34;
      box(.043,h,.043,cedar,x,.231+h/2,z);
      box(.12,.074,.12,leaf,x,.27+h*.54,z);
      box(.088,.064,.088,tips,x,.27+h*.72,z);
      box(.051,.052,.051,tips,x,.27+h*.91,z);
    }
  }
  // 苗牌与围栏只标出苗床边界，不新增林地或产量。
  for (const z of [-.35,.82]) box(.064,.43,.064,cedar,.92,.289,z);
  for (const y of [.23,.39]) box(.05,.06,1.18,boards,.92,y,.235);
  box(.071,.61,.071,cedar,.43,.39,.812);
  box(.24,.145,.052,boards,.43,.624,.84);
  box(.11,.032,.026,leaf,.43,.628,.875);
}
