// 宿舍（阶段 4 从 22-family.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('dorm', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    box(1.86, 1.02, 1.54, wood, 0, .51, 0);
    box(1.96, .14, 1.64, mats.gold, 0, .70, 0);
    roofMesh(2.06, .70, 1.74, roof, 0, 1.38, 0);
    box(.36, .66, .10, mats.dark, -.43, .33, .79);
    box(.36, .66, .10, mats.dark, .43, .33, .79);
    box(.34, .30, .08, mats.gold, -.43, .72, .80);
    box(.34, .30, .08, mats.gold, .43, .72, .80);
});
