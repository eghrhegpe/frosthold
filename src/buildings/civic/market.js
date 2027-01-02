registerBuildingModel('market', (g, ctx) => {
  if (ctx.variant === marketUpgrade.variant) return coveredStallsMarketModel(g, ctx);
  return genericBuildingModel(g, ctx);
});
registerBuildingVariant('market', marketUpgrade.variant, { label: marketUpgrade.label, upgradeOnly: true });

function coveredStallsMarketModel(g, { box, roofPart, mats }) {
  const timber = cottagePaint(0x664532), teal = cottagePaint(0x36685f), linen = cottagePaint(0xe4cda0);
  const apple = cottagePaint(0xb95a39), herb = cottagePaint(0x687d42);
  // 两档对着路、中间留通道：棚不是另一间封闭小屋。
  g.add(createStonePlinth({ width: 2.77, depth: 2.62, height: .13, z: -.04, material: mats.stone }));
  for (const x of [-1.19, 1.19]) for (const z of [-1.05, 1.05]) {
    box(.25, .18, .25, mats.stone, x, .2, z);
    box(.135, 1.62, .135, timber, x, .99, z);
  }
  for (const x of [-1.19, 1.19]) box(.13, .14, 2.25, timber, x, 1.69, 0);
  for (const z of [-1.05, 1.05]) {
    box(2.56, .13, .14, timber, 0, 1.71, z);
    for (const s of [-1, 1]) box(.09, .57, .1, timber, s * .99, 1.48, z).rotation.z = -s * .77;
  }
  const pitch = .43;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const z = (i - 4) * .292;
      roofPart(box(1.52, .06, .29, i % 2 ? linen : teal, s * .69, 2.04, z)).rotation.z = -s * pitch;
      roofPart(box(.061, .18, .29, i % 2 ? linen : teal, s * 1.377, 1.679, z));
    }
  }
  roofPart(box(.14, .085, 2.67, teal, 0, 2.365, 0));

  for (const s of [-1, 1]) {
    const x = s * .79;
    for (const dx of [-.34, .34]) box(.085, .59, .11, timber, x + dx, .422, .73);
    box(.86, .1, .61, mats.wood, x, .73, .68);
    box(.82, .33, .07, timber, x, .519, .949);
    box(.43, .29, .51, mats.wood, x, .275, -.74);
    for (const z of [.52, .79]) {
      box(.33, .07, .215, timber, x, .815, z);
      for (const dx of [-.095, 0, .095]) box(.074, .071, .092, s < 0 ? apple : herb, x + dx, .877, z);
    }
  }
  for (const x of [-.225, .225]) box(.026, .15, .026, timber, x, 1.632, 1.126);
  box(.56, .24, .075, timber, 0, 1.50, 1.126);
  box(.27, .065, .021, linen, 0, 1.51, 1.17);
}
