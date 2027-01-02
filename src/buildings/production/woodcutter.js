// 劈柴场（阶段 4 从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('woodcutter', function (g, ctx) {
  if (ctx.variant === woodcutterUpgrade.variant) return dryingRackWoodcutterModel(g, ctx);
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  const pad=createSoilPad({width:1.7,depth:1.5,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
  /* 劈柴墩 + 大斧 + 木楔 */
  box(.42,.34,.42,wood,0,.24,.18);
  const wcaxe=box(.06,.55,.06,wood,.11,.6,.2);wcaxe.rotation.z=-.35;
  box(.26,.12,.12,mats.stone,.21,.82,.2);
  box(.07,.12,.07,mats.stone,.14,.44,.18);
  /* 劈好的柴垛两堆 */
  for(let i=0;i<3;i++)box(.95,.11,.14,wood,-.32,.14+i*.11,-.42);
  for(let i=0;i<2;i++)box(.5,.1,.12,wood,.45,.13+i*.1,-.36);
  /* 单坡柴棚 + 棚下新劈的柴 */
  box(.14,1.1,.14,wood,-.6,.55,.45);box(.14,1.1,.14,wood,.6,.55,.45);
  const wcs=box(1.55,.1,.95,roof,0,1.14,.45);wcs.rotation.x=.1;wcs.userData.stage='roof';
  box(.85,.12,.12,wood,0,.12,.48);box(.6,.1,.12,wood,0,.24,.48);
});

registerBuildingVariant('woodcutter', woodcutterUpgrade.variant, { label: woodcutterUpgrade.label, upgradeOnly: true });

function dryingRackWoodcutterModel(g, { box, roofPart, mats }) {
  const timber = cottagePaint(0x6e4b33), split = cottagePaint(0xcc9a59), bark = cottagePaint(0x835b3c);
  const shakes = cottagePaint(0x7b503a), batten = cottagePaint(0xa47350);
  g.add(createSoilPad({width: 1.91, depth: 1.86, thickness: .085, material: mats.soil}));

  // 前左留出劈柴工位，右后两格是离地的成品柴架，不做原木囤料堆。
  box(.44,.35,.39,bark,-.50,.26,.47);
  box(.41,.06,.36,split,-.50,.449,.47);
  box(.050,.57,.051,timber,-.47,.69,.47).rotation.z = -.30;
  box(.26,.105,.095,mats.stone,-.386,.937,.47);
  box(.29,.069,.24,split,-.74,.123,.74).rotation.y = -.29;
  box(.14,.11,.29,bark,-.19,.15,.69).rotation.z = .27;

  for (const z of [-.78, .34]) for (const x of [-.21, .83]) {
    box(.21,.14,.21,mats.stone,x,.155,z);
    box(.099,1.14,.099,timber,x,.796,z);
  }
  for (const x of [-.21,.83]) box(.12,.12,1.24,timber,x,1.302,-.22).rotation.x = .20;
  for (const [y,z] of [[1.42,-.78],[1.19,.34]]) box(1.14,.12,.10,timber,.31,y,z);
  for (const x of [-.16,.31,.78]) box(.055,1.0,.07,timber,x,.77,.22);
  for (const x of [-.08,.19,.46,.73]) {
    box(.17,.083,.92,mats.wood,x,.31,-.24);
    box(.16,.09,.89,mats.wood,x,.378,-.24);
  }
  for (const z of [-.68,-.39]) box(1.05,.105,.07,timber,.31,.83,z);

  for (let j=0;j<2;j++) for (let layer=0;layer<3-j;layer++) for (let i=0;i<3;i++) {
    const x = (j ? .416 : -.105) + i*.142, y = .485+layer*.117;
    const z = -.20 + ((layer+i)%2)*.041;
    box(.115,.10,.72,bark,x,y,z);
    box(.099,.074,.033,split,x,y+.005,z+.36);
  }
  for (let i=0;i<7;i++) {
    const x=-.226+i*.174;
    roofPart(box(.177,.085,1.47,i%3===0?batten:shakes,x,1.398,-.23)).rotation.x = .20;
  }
  roofPart(box(1.235,.10,.093,timber,.296,1.262,.491));
}
