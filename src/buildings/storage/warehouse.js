// 开放式工业堆场。样品用于区分堆位，实际库存与预留仍由仓储面板显示。
registerBuildingModel('warehouse', function (g, { box, roofPart, mats }) {
  const timber = cottagePaint(0x604831);
  const roofing = cottagePaint(0x526266);
  const ore = cottagePaint(0x535660);
  g.add(createSoilPad({ width: 2.88, depth: 2.82, thickness: .12, material: mats.soil }));
  for (const x of [-.93, 0, .93]) {
    box(.82, .12, 1.65, mats.stone, x, .17, -.34);
    for (const z of [-1.16, .48]) {
      box(.09, .22, .14, timber, x - .41, .29, z);
      box(.09, .22, .14, timber, x + .41, .29, z);
    }
  }
  for (const x of [-1.29, 1.29]) {
    box(.16, 1.37, .16, timber, x, .805, -1.08);
    box(.14, 1.63, .14, timber, x, .935, .36);
    box(.13, .14, 1.54, timber, x, 1.64, -.36).rotation.x = -.17;
  }
  box(2.72, .12, .15, timber, 0, 1.7, .36);
  roofPart(box(2.88, .10, 1.73, roofing, 0, 1.78, -.36)).rotation.x = -.17;
  for (const x of [-1.04, -.82]) {
    for (const y of [.31, .47]) {
      box(.17, .16, 1.0, mats.wood, x, y, -.36);
      box(.13, .12, .025, mats.sack, x, y, .153);
    }
  }
  for (const x of [-.19, .17]) {
    box(.29, .2, .67, mats.stone, x, .33, -.39);
    box(.27, .17, .55, mats.stone, x, .515, -.44);
  }
  box(.7, .22, .72, timber, .93, .34, -.4);
  for (const x of [.72, .98, 1.13]) {
    box(.21, .18, .26, ore, x, .52, -.33).rotation.y = x;
    box(.18, .14, .21, ore, x, .51, -.61).rotation.y = -x;
  }
});
