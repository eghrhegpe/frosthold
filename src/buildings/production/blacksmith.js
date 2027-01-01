// 铁匠铺（阶段 4 从 12-p2-tools.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('blacksmith', function (g, ctx) {
  if (ctx.variant === blacksmithUpgrade.variant) return sortingRackSmithyModel(g, ctx);
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    const pad=createSoilPad({width:1.78,depth:1.58,thickness:0.08,material:mats.soil});pad.position.set(0,0.01,0);g.add(pad);
    /* 石炉 + 烟囱 + 炉口 + 炉火 */
    box(.98,.9,.86,mats.stone,-.38,.49,.02);
    box(.62,.32,.5,mats.dark,-.38,.22,.48);
    box(.42,.14,.06,mats.fire,-.38,.24,.75);
    box(.34,1.15,.34,mats.stone,-.62,1.48,-.24);
    /* 风箱：两块木板夹皮囊 */
    box(.4,.05,.5,wood,.52,.54,-.34);
    box(.36,.05,.46,wood,.52,.34,-.34);
    box(.3,.16,.4,mats.dark,.52,.44,-.34);
    box(.05,.3,.05,mats.dark,.78,.44,-.34);
    /* 铁砧 + 台面上待打的铁件 */
    box(.44,.34,.34,mats.dark,.48,.21,.18);
    box(.66,.14,.26,mats.dark,.48,.44,.18);
    box(.24,.05,.05,mats.gold,.48,.53,.18);
    /* 简易棚架与屋顶 */
    box(.13,1.08,.13,wood,.56,.54,-.5);
    box(.13,1.08,.13,wood,-.06,.54,-.5);
    roofMesh(1.72,.74,1.25,roof,.12,1.32,-.32);
});
// 分料架铁匠铺：左炉右料架（上格矿料、下格木柄），前方仍只有一张铁砧与一座炉，不新增炉灶或工位。
function sortingRackSmithyModel(g, { box, roofPart, mats }) {
  const timber = cottagePaint(0x604333), charcoal = cottagePaint(0x3e444a);
  const brick = cottagePaint(0x8b8274), ore = cottagePaint(0x697384), tiles = cottagePaint(0x435e68);
  g.add(createSoilPad({width: 1.94, depth: 1.88, thickness: .09, material: mats.soil}));

  // 左炉右料架，前方仍只有一张铁砧，保留铁匠铺的识别特征。
  box(.96, .13, 1.26, mats.stone, -.44, .145, -.13);
  box(.85, .61, .79, brick, -.45, .52, -.29);
  box(.73, .12, .85, mats.stone, -.45, .24, -.26);
  box(.83, .115, .84, mats.stone, -.45, .85, -.28);
  box(.49, .28, .055, mats.dark, -.44, .50, .12);
  box(.30, .09, .073, mats.fire, -.44, .42, .147);
  for (const x of [-.72, -.16]) box(.09, .28, .10, mats.stone, x, .50, .14);
  box(.58, .09, .12, mats.stone, -.44, .66, .14);
  box(.47, .29, .47, brick, -.57, 1, -.44);
  box(.35, .72, .35, brick, -.57, 1.49, -.44);
  roofPart(box(.46, .095, .46, mats.stone, -.57, 1.87, -.44));
  roofPart(box(.28, .037, .28, charcoal, -.57, 1.927, -.44));

  box(.36, .29, .36, timber, -.17, .29, .56);
  box(.32, .12, .25, charcoal, -.17, .49, .56);
  box(.48, .104, .19, charcoal, -.16, .59, .56);
  box(.21, .047, .072, mats.gold, -.16, .66, .56);
  box(.31, .16, .34, mats.dark, .02, .3, -.58); // 风箱
  for (const y of [.218, .393]) box(.34, .046, .39, timber, .02, y, -.58);

  for (const x of [.13, .86]) for (const z of [-.78, .69]) box(.083, 1.28, .083, timber, x, .73, z);
  for (const z of [-.78, .69]) box(.82, .091, .1, timber, .495, 1.35, z);
  roofPart(box(.89, .095, 1.74, tiles, .495, 1.487, -.044)).rotation.x = .14;
  for (const x of [.115, .44, .775]) roofPart(box(.039, .027, 1.70, mats.stone, x, 1.544, -.044)).rotation.x = .14;

  // 上格矿料、下格木柄：不同颜色和剪影，不暗示新增炉或工人。
  for (const x of [.273, .755]) box(.075, .96, .4, timber, x, .572, .25);
  for (const y of [.20, .64]) {
    box(.55, .065, .43, mats.wood, .514, y, .25);
    box(.49, .10, .057, timber, .514, y+.065, .446);
  }
  for (const [x,y,z,s] of [[.39,.76,.23,.18],[.57,.754,.28,.16],[.67,.74,.12,.13],[.49,.872,.18,.13]])
    box(s,.84*s,s,ore,x,y,z).rotation.y = x*2;
  for (const [x,y] of [[.4,.29],[.51,.29],[.62,.29],[.47,.37],[.59,.37]])
    box(.078,.07,.34,mats.wood,x,y,.26);
}
registerBuildingVariant('blacksmith', blacksmithUpgrade.variant, { label: blacksmithUpgrade.label, upgradeOnly: true });
