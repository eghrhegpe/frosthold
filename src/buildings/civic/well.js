// 水井（农业灌溉实验原型）：1×1 点状服务设施，无水车/管道动画，复用石础、木材与水面材质。
registerBuildingModel('well', (g, ctx) => {
  const { box, roofPart, mats } = ctx;
  g.add(createStonePlinth({ width: .86, depth: .86, height: .10, material: mats.stone }));
  // 方形石井圈：四壁围住浅水面；中央只作视觉表现，不进入模拟。
  box(.86, .30, .15, mats.stone, 0, .25, .355);
  box(.86, .30, .15, mats.stone, 0, .25, -.355);
  box(.15, .30, .58, mats.stone, .355, .25, 0);
  box(.15, .30, .58, mats.stone, -.355, .25, 0);
  box(.58, .035, .58, mats.water, 0, .315, 0);
  // 两根木柱与小屋顶，让井在聚落俯视里可辨。
  box(.085, .95, .085, mats.wood, -.34, .74, 0);
  box(.085, .95, .085, mats.wood, .34, .74, 0);
  roofPart(box(.96, .08, .72, mats.roof, 0, 1.26, 0)).rotation.x = .10;
  box(.10, .10, .64, mats.wood, 0, .98, 0);
  box(.36, .025, .025, mats.wood, 0, .90, 0);
  box(.14, .16, .14, mats.wood, .25, .58, .25);
});
