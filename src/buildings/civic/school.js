// 学校（阶段 4 从 21-school.js 的 p2.meshes 钩子原样迁出；几何/顺序不变）。
registerBuildingModel('school', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
    box(2.32,.1,2.02,mats.soil,0,.05,0);
    box(2.12,1.12,1.82,wood,0,.61,0);
    box(2.28,.14,1.98,mats.gold,0,1.16,0);
    roofMesh(2.38,.82,2.06,roof,0,1.52,0);
    box(.42,.8,.12,mats.dark,0,.42,.92);
    for(const sx of [-.62,.62])box(.34,.34,.06,mats.dark,sx,.72,.91);
    box(.34,.86,.34,wood,0,1.72,0);
    box(.52,.12,.52,mats.gold,0,2.18,0);
    box(.15,.15,.15,mats.gold,0,2.31,0);
});
