// 水井（农业灌溉实验原型）：1×1 点状服务设施，无水车/管道动画，复用石础、木材与水面材质。
registerBuildingModel('well', (g, ctx) => {
  const { box, roofPart, mats } = ctx;
  if (ctx.variant === WELL_CISTERN_VARIANT) return storageWellModel(g, ctx);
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

// 蓄水井：1×1 低石砌蓄水槽，宽水面、连续压顶与石砌出水口；后侧横梁架圆柱辘轳、绳索和木桶。
function storageWellModel(g, { box, mats }) {
  g.add(createStonePlinth({ width: .92, depth: .92, height: .12, material: mats.stone }));
  const base = .12, wallH = .26, top = base + wallH;
  // 低矮四面石壁围成蓄水槽（外侧仍在 1×1 占地内）
  box(.88, wallH, .12, mats.stone, 0, base + wallH / 2, .35);
  box(.88, wallH, .12, mats.stone, 0, base + wallH / 2, -.35);
  box(.12, wallH, .58, mats.stone, .38, base + wallH / 2, 0);
  box(.12, wallH, .58, mats.stone, -.38, base + wallH / 2, 0);
  // 宽阔可见水面，没有高池壁遮挡
  box(.63, .035, .57, mats.water, 0, top - .045, 0);
  // 连续低石压顶（前侧留出水口缺口），避免城堡城垛感
  const rimH = .04, rimY = top + rimH / 2;
  box(.36, rimH, .13, mats.stone, -.27, rimY, .35);
  box(.36, rimH, .13, mats.stone, .27, rimY, .35);
  box(.88, rimH, .13, mats.stone, 0, rimY, -.35);
  box(.13, rimH, .58, mats.stone, .38, rimY, 0);
  box(.13, rimH, .58, mats.stone, -.38, rimY, 0);
  // 前侧石砌出水口：石槽 + 槽内可见水面
  box(.16, .10, .16, mats.stone, 0, .18, .40);
  box(.08, .03, .14, mats.water, 0, .235, .40);
  box(.03, .05, .14, mats.stone, -.075, .215, .40);
  box(.03, .05, .14, mats.stone, .075, .215, .40);
  // 后侧石柱与木横梁
  for (const x of [-.37, .37]) box(.08, .56, .08, mats.stone, x, base + .28, -.36);
  box(.84, .075, .085, mats.wood, 0, .71, -.36);
  // 圆柱形辘轳（横置圆木）与深色绳索卷
  const cylinder = (r, h, mat, x, y, z, axisX = false) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 10), mat);
    if (axisX) m.rotation.z = Math.PI / 2;
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  };
  cylinder(.06, .64, mats.wood, 0, .655, -.26, true);
  cylinder(.068, .07, mats.dark, .15, .655, -.26, true);
  // 绳索与悬在水面上方的木桶
  box(.022, .19, .022, mats.dark, .15, .55, -.26);
  box(.13, .14, .13, mats.wood, .15, .42, -.26);
  box(.14, .025, .14, mats.dark, .15, .45, -.26);
}
