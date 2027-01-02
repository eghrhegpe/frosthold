// 哨塔（阶段 4 从 10-defs-buildings.js 内置分支迁出；默认木质几何/顺序不变）。
// 石基/高层沿用同一基础结构：石砌台基加固 → 塔身继续增高，外观随变体演进。
registerBuildingModel('watch', function (g, ctx) {
  const { box, roofMesh, roofPart, gable, wood, roof, mats, variant } = ctx;
  if (variant === 'stone') {
    /* 石基哨塔：石砌台基 + 加固木构 + 加高瞭望台 */
    box(1.72, .24, 1.72, mats.stone, 0, .12, 0);
    for (const sx of [-.62, .62]) for (const sz of [-.62, .62]) box(.24, .3, .24, mats.stone, sx, .27, sz);
    g.add(createCornerPosts({ width: .15, depth: .15, height: 2.45, spanX: 1.0, spanZ: 1.0, material: wood, baseY: .24 }));
    for (const sz of [-.5, .5]) for (const sg of [-1, 1]) { const br = createTimberBrace({ width: .1, length: 1.65, depth: .08, material: wood }); br.position.set(0, 1.32, sz); br.rotation.z = sg * .68; g.add(br); }
    for (const sx of [-.5, .5]) for (const sg of [-1, 1]) { const br = createTimberBrace({ width: .08, length: 1.65, depth: .1, material: wood }); br.position.set(sx, 1.32, 0); br.rotation.x = sg * .68; g.add(br); }
    box(1.5, .18, 1.5, wood, 0, 2.62, 0);
    /* 四面护栏 */
    for (const sg of [-1, 1]) {
      for (const sx of [-.65, .65]) box(.07, .5, .07, wood, sx, 2.96, sg * .65);
      box(1.36, .07, .07, wood, 0, 3.16, sg * .65);
      for (const sz of [-.65, .65]) box(.07, .5, .07, wood, sg * .65, 2.96, sz);
      box(.07, .07, 1.36, wood, sg * .65, 3.16, 0);
    }
    roofMesh(1.85, .95, 1.85, roof, 0, 3.58, 0);
    for (const sx of [-.16, .16]) box(.05, 2.25, .06, wood, sx, 1.2, .77);
    for (let i = 0; i < 6; i++) box(.32, .05, .05, wood, 0, .42 + i * .35, .8);
    box(.3, .12, .3, mats.dark, .42, 2.8, .42); box(.2, .12, .2, mats.fire, .42, 2.91, .42);
    const wp = box(.05, .8, .05, mats.dark, 0, 4.02, 0); wp.userData.stage = 'roof';
    const wf = box(.34, .22, .04, mats.gold, .19, 4.24, 0); wf.userData.stage = 'roof';
    return;
  }
  if (variant === 'high') {
    /* 高层石塔：双层石基 + 中段回廊 + 加高塔身与瞭望台 */
    box(1.82, .3, 1.82, mats.stone, 0, .15, 0);
    box(1.52, .48, 1.52, mats.stone, 0, .54, 0);
    for (const sx of [-.7, .7]) for (const sz of [-.7, .7]) box(.26, .62, .26, mats.stone, sx, .48, sz);
    g.add(createCornerPosts({ width: .16, depth: .16, height: 3.25, spanX: .94, spanZ: .94, material: wood, baseY: .78 }));
    for (const sz of [-.47, .47]) for (const sg of [-1, 1]) { const br = createTimberBrace({ width: .1, length: 1.95, depth: .08, material: wood }); br.position.set(0, 1.72, sz); br.rotation.z = sg * .66; g.add(br); }
    for (const sx of [-.47, .47]) for (const sg of [-1, 1]) { const br = createTimberBrace({ width: .08, length: 1.95, depth: .1, material: wood }); br.position.set(sx, 1.72, 0); br.rotation.x = sg * .66; g.add(br); }
    /* 中段回廊 */
    box(1.34, .14, 1.34, wood, 0, 2.42, 0);
    for (const sx of [-.6, .6]) for (const sz of [-.6, .6]) box(.06, .42, .06, wood, sx, 2.66, sz);
    for (const sg of [-1, 1]) { box(1.26, .06, .06, wood, 0, 2.84, sg * .6); box(.06, .06, 1.26, wood, sg * .6, 2.84, 0); }
    /* 顶层瞭望台 */
    box(1.52, .18, 1.52, wood, 0, 4.04, 0);
    for (const sg of [-1, 1]) {
      for (const sx of [-.66, .66]) box(.07, .52, .07, wood, sx, 4.4, sg * .66);
      box(1.38, .07, .07, wood, 0, 4.62, sg * .66);
      for (const sz of [-.66, .66]) box(.07, .52, .07, wood, sg * .66, 4.4, sz);
      box(.07, .07, 1.38, wood, sg * .66, 4.62, 0);
    }
    roofMesh(1.85, 1.04, 1.85, roof, 0, 5.08, 0);
    for (const sx of [-.16, .16]) box(.05, 3.5, .06, wood, sx, 1.82, .79);
    for (let i = 0; i < 10; i++) box(.32, .05, .05, wood, 0, .44 + i * .36, .82);
    box(.3, .12, .3, mats.dark, .42, 4.22, .42); box(.2, .12, .2, mats.fire, .42, 4.33, .42);
    const wp = box(.05, .85, .05, mats.dark, 0, 5.56, 0); wp.userData.stage = 'roof';
    const wf = box(.34, .22, .04, mats.gold, .19, 5.78, 0); wf.userData.stage = 'roof';
    return;
  }
  /* 瞭望塔：四柱脚手架 + 斜撑 + 平台护栏 + 顶棚 + 梯子 + 火盆 + 旗，剪影就是塔 */
  g.add(createCornerPosts({width:.14,depth:.14,height:2.1,spanX:1.0,spanZ:1.0,material:wood}));
  for(const sz of[-.5,.5])for(const sg of[-1,1]){const br=createTimberBrace({width:.1,length:1.5,depth:.08,material:wood});br.position.set(0,1.02,sz);br.rotation.z=sg*.68;g.add(br);}
  for(const sx of[-.5,.5])for(const sg of[-1,1]){const br=createTimberBrace({width:.08,length:1.5,depth:.1,material:wood});br.position.set(sx,1.02,0);br.rotation.x=sg*.68;g.add(br);}
  box(1.45,.16,1.45,wood,0,2.1,0);
  /* 护栏 */
  for(const sx of[-.65,.65])box(.07,.5,.07,wood,sx,2.4,.65);
  box(1.36,.07,.07,wood,0,2.6,.65);
  for(const sx of[-.65,.65])box(.07,.07,.07,wood,sx,2.56,.65);
  roofMesh(1.85,.85,1.85,roof,0,2.95,0);
  /* 正面的梯子 */
  for(const sx of[-.16,.16])box(.05,1.9,.06,wood,sx,1.0,.72);
  for(let i=0;i<5;i++)box(.32,.05,.05,wood,0,.4+i*.35,.76);
  /* 火盆 + 旗 */
  box(.3,.12,.3,mats.dark,.42,2.24,.42);box(.2,.12,.2,mats.fire,.42,2.35,.42);
  const wp=box(.05,.7,.05,mats.dark,0,3.45,0);wp.userData.stage='roof';
  const wf=box(.34,.22,.04,mats.gold,.19,3.65,0);wf.userData.stage='roof';
});
registerBuildingVariant('watch', 'stone', { label: WATCH_STATS.stone.label, upgradeOnly: true, legacyConstruction: true });
registerBuildingVariant('watch', 'high', { label: WATCH_STATS.high.label, upgradeOnly: true });
