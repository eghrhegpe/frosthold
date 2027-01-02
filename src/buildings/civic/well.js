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

// 蓄水井：1×1 石砌蓄水槽，宽水面、厚石壁与低矮水口；不加高屋顶，与普通水井一眼可分。
function storageWellModel(g, { box, mats }) {
  g.add(createStonePlinth({ width: .92, depth: .92, height: .14, material: mats.stone }));
  const wallH = .38, top = .14 + wallH;
  // 四面石壁围成蓄水槽
  box(.86, wallH, .18, mats.stone, 0, .14 + wallH / 2, .34);
  box(.86, wallH, .18, mats.stone, 0, .14 + wallH / 2, -.34);
  box(.18, wallH, .52, mats.stone, .34, .14 + wallH / 2, 0);
  box(.18, wallH, .52, mats.stone, -.34, .14 + wallH / 2, 0);
  // 宽阔可见水面
  box(.52, .035, .52, mats.water, 0, top - .05, 0);
  // 石砌压顶块，强调蓄水池而非井口
  for (const x of [-.28, 0, .28]) {
    box(.24, .08, .22, mats.stone, x, top + .02, .34);
    box(.24, .08, .22, mats.stone, x, top + .02, -.34);
  }
  for (const z of [-.18, .18]) {
    box(.22, .08, .24, mats.stone, .34, top + .02, z);
    box(.22, .08, .24, mats.stone, -.34, top + .02, z);
  }
  // 前侧低矮木质出水槽与蓄水提桶（收在 1×1 占地内）
  box(.16, .12, .16, mats.wood, 0, .22, .35);
  box(.24, .045, .22, mats.wood, 0, .35, .37);
  box(.12, .15, .12, mats.wood, .20, .48, .28);
  // 后侧石柱与横木，方便俯视时辨认朝向，但不封顶
  for (const x of [-.38, .38]) box(.11, .58, .11, mats.stone, x, .72, -.38);
  box(.86, .09, .10, mats.wood, 0, 1.03, -.38);
}
