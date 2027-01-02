// 矿场（阶段 4 从 12-p2-tools.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
// 轮子几何沿用原模块常量：
const MINE_WHEEL_GEO = new THREE.CylinderGeometry(.15,.15,.08,8);
registerBuildingModel('mine', function (g, ctx) {
  if (ctx.variant === mineUpgrade.variant) return bracedShaftMineModel(g, ctx);
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    const pad=createSoilPad({width:1.72,depth:1.52,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
    /* 矿石堆与散落矿石 */
    box(.78,.3,.66,mats.rock,-.36,.22,.1);
    box(.55,.24,.5,mats.rock,-.42,.46,.06);
    box(.42,.2,.38,mats.stone,.38,.16,-.28);
    /* 矿石轨道 + 矿车 */
    box(1.3,.05,.06,mats.dark,-.05,.09,.56);box(1.3,.05,.06,mats.dark,-.05,.09,.72);
    for(let i=0;i<4;i++)box(.07,.05,.26,mats.wood,-.55+i*.36,.09,.64);
    box(.52,.26,.32,mats.dark,.35,.36,.64);
    box(.44,.12,.24,mats.rock,.35,.55,.64);
    const mw1=new THREE.Mesh(MINE_WHEEL_GEO,mats.dark);mw1.position.set(.22,.18,.78);mw1.rotation.z=Math.PI/2;mw1.castShadow=true;g.add(mw1);
    const mw2=new THREE.Mesh(MINE_WHEEL_GEO,mats.dark);mw2.position.set(.48,.18,.78);mw2.rotation.z=Math.PI/2;mw2.castShadow=true;g.add(mw2);
    /* 井架 + 棚顶 + 吊桶 */
    box(.14,1.28,.14,wood,-.5,.64,.42);
    box(.14,1.28,.14,wood,.5,.64,.42);
    box(1.16,.1,.12,wood,0,1.26,.42);
    box(.14,1.02,.14,wood,-.5,.51,-.42);
    box(.14,1.02,.14,wood,.5,.51,-.42);
    box(1.16,.08,.08,wood,0,1.0,-.42);
    box(.04,1.0,.04,mats.dark,0,.82,.42);
    box(.24,.22,.24,mats.wood,0,.3,.42);
    roofMesh(1.55,.72,1.15,roof,0,1.48,.12);
    /* 靠在矿堆上的十字镐 */
    const pick=box(.05,.8,.05,wood,.62,.42,.18);pick.rotation.z=-.3;
    box(.34,.07,.07,mats.stone,.52,.8,.18);
});

registerBuildingVariant('mine', mineUpgrade.variant, { label: mineUpgrade.label, upgradeOnly: true });

function bracedShaftMineModel(g, { box, roofPart, gable, mats }) {
  const rock = cottagePaint(0x656267), shale = cottagePaint(0x777479), ore = cottagePaint(0x877266);
  const timber = cottagePaint(0x634b39), iron = cottagePaint(0x40494e), roof = cottagePaint(0x815b53);
  g.add(createSoilPad({width:1.92,depth:1.89,thickness:.085,material:mats.soil}));

  // 岩壁留出真实的凹口，坑木和短轨对齐；门口只有一辆装矿石的轨道车。
  box(1.72,.81,.49,rock,-.025,.49,-.674);
  for (const [x,w,h] of [[-.648,.465,.885],[.555,.64,.69]]) {
    box(w,h,.81,shale,x,.085+h/2,-.474);
    box(w*.82,.14,.63,rock,x-.018,.155+h,-.549);
  }
  box(.87,.173,.79,rock,-.165,1.001,-.48);
  box(.63,.75,.045,mats.dark,-.223,.477,-.405);
  for (const [x,y,z,s] of [[.574,.39,-.045,.14],[.726,.49,-.071,.15],[.438,.57,-.066,.12],[-.759,.512,-.044,.156]])
    box(s,.093,.064,ore,x,y,z).rotation.z=x*.55;

  for (const x of [-.614,.179]) {
    box(.125,1.03,.139,timber,x,.612,-.057);
    box(.185,.112,.204,mats.stone,x,.138,-.057);
    box(.081,.36,.093,timber,x+(x<0?.087:-.087),.941,-.013).rotation.z=x<0?-.57:.57;
  }
  box(.951,.13,.175,timber,-.218,1.142,-.057);
  gable(.879,.46,1.185,.36,.075,timber,roof,timber,-.218,-.19);
  box(.042,.21,.04,timber,.135,.955,.089);
  box(.092,.126,.099,iron,.135,.865,.089);
  box(.070,.070,.105,mats.gold,.135,.868,.091);

  for (let i=0;i<7;i++) box(.536,.048,.088,timber,-.223,.114,-.391+i*.207);
  for (const x of [-.368,-.078]) box(.051,.052,1.366,iron,x,.162,.23);
  for (const x of [-.389,-.057]) for (const z of [.367,.674]) {
    box(.068,.125,.121,iron,x,.227,z);
    box(.074,.063,.064,mats.stone,x,.236,z);
  }
  box(.43,.055,.47,timber,-.223,.315,.52);
  for (const x of [-.429,-.017]) box(.055,.194,.475,iron,x,.43,.52);
  for (const z of [.286,.749]) box(.412,.196,.049,iron,-.223,.43,z);
  box(.341,.073,.365,ore,-.223,.492,.52);
  for (const [x,z] of [[-.28,.41],[-.196,.56],[-.29,.65],[-.13,.41]])
    box(.122,.087,.104,ore,x,.556,z).rotation.y=z*2;
  box(.048,.51,.048,timber,.653,.39,.316).rotation.z=-.35;
  box(.248,.061,.073,mats.stone,.738,.622,.316);
}
