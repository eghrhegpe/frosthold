// 面包房（建筑作品库第一件）：主屋为木框灰泥墙，右侧接石砌烤炉与高烟囱，正面是门、面包展示窗和挂招牌。
// 共享零件只用构造能力（基础/角柱/门窗/斜撑）；烤炉、烟囱、雨棚、招牌与面包陈列属于面包房独有结构。
registerBuildingModel('bakery', function (g, ctx) {
  const { box, roofPart, gable, wood, roof, mats } = ctx;
  const plaster = cottagePaint(0xe6cfa0);
  const timber = cottagePaint(0x5d3e2c);
  const roofTile = cottagePaint(0xa84e36);
  const doorColor = cottagePaint(0x6f3f2d);
  const flour = mats.flour;

  // 地面与主屋石台基
  const pad = createSoilPad({ width: 2.84, depth: 2.66, thickness: .12, material: mats.soil, x: 0, z: .03 });
  pad.userData.auditPart = 'pad'; g.add(pad);
  const plinth = createStonePlinth({ width: 2.16, depth: 1.9, height: .2, material: mats.stone });
  plinth.position.set(-.32, .03, -.2); plinth.userData.auditPart = 'foundation'; g.add(plinth);

  // 主屋墙身与正立面木框
  const mx = -.32, mz = -.2, base = .23, wallH = 1.32, wallTop = base + wallH;
  const mainWall = box(1.96, wallH, 1.7, plaster, mx, base + wallH / 2, mz);
  mainWall.userData.auditPart = 'wall';
  const frame = createCornerPosts({ width: .105, depth: .105, height: wallH, spanX: 1.83, spanZ: 1.57, baseY: base, material: timber });
  frame.position.set(mx, 0, mz); g.add(frame);
  // 正立面横梁 + 门两侧立柱
  box(2.0, .1, .1, timber, mx, wallTop - .01, mz + .83);
  for (const sx of [-.2, .36]) {
    const stud = createTimberBrace({ width: .085, length: wallH, depth: .07, material: timber });
    stud.position.set(mx + sx, base + wallH / 2, mz + .85); g.add(stud);
  }
  // 左山墙一侧的小斜撑
  for (const sz of [-.45, .25]) {
    const brace = createTimberBrace({ width: .07, length: .72, depth: .085, material: timber });
    brace.position.set(mx - .91, base + .48, mz + sz); brace.rotation.x = sz < 0 ? .62 : -.62; g.add(brace);
  }

  // 入口（偏左）与门前石阶
  const door = createDoor({ width: .48, height: .92, depth: .1, slabMaterial: timber, panelMaterial: doorColor,
    panelWidth: .382, panelHeight: .832, panelDepth: .055, panelY: .455, panelZ: .075,
    handleMaterial: mats.gold, handleSize: .05, handleDepth: .042, handleX: .13, handleY: .43, handleZ: .118 });
  door.position.set(mx - .5, base, mz + .86); g.add(door);
  box(.62, .13, .28, mats.stone, mx - .5, .07, mz + 1.02);

  // 面包展示窗（宽窗 + 厚窗台），窗台上摆三只面包
  const display = createWindow({ width: .68, height: .48, depth: .085, frameMaterial: timber,
    glassMaterial: mats.gold, glassWidth: .56, glassHeight: .35, glassDepth: .04, glassZ: .057,
    sillMaterial: wood, sillWidth: .8, sillHeight: .07, sillDepth: .22, sillY: -.275, sillZ: .06 });
  display.position.set(mx + .38, base + .77, mz + .86); g.add(display);
  const sillY = base + .77 - .275 + .035;
  for (const [bx, bw, bh] of [[-.17, .18, .085], [.02, .2, .1], [.2, .15, .07]]) {
    box(bw, bh, .12, cottagePaint(0xc98a45), mx + .38 + bx, sillY + bh / 2, mz + .94);
  }
  // 条纹雨棚遮住展示窗
  for (let i = 0; i < 7; i++) {
    const stripe = roofPart(box(.14, .05, .42, i % 2 ? plaster : roofTile, mx + .05 + i * .14, base + 1.09, mz + .96));
    stripe.rotation.x = .26;
  }
  // 雨棚两根斜撑
  for (const sx of [-.28, .67]) {
    const strut = createTimberBrace({ width: .06, length: .44, depth: .06, material: timber });
    strut.position.set(mx + sx, base + .98, mz + .93); strut.rotation.x = -.72; g.add(strut);
  }

  // 屋顶（双坡顶，正面山墙留小圆窗与斜撑）
  // 屋顶必须以主屋四墙中心 (mx, mz) 为原点，否则山墙/屋脊/檐口会整体偏离墙体。
  gable(1.96, 1.7, wallTop, .95, .16, plaster, roofTile, timber, mx, mz);
  const attic = createWindow({ width: .28, height: .28, depth: .07, frameMaterial: timber, glassMaterial: mats.gold,
    glassWidth: .18, glassHeight: .18, glassDepth: .035, glassZ: .045 });
  attic.position.set(mx, wallTop + .28, mz + .86); g.add(attic);
  for (const s of [-1, 1]) {
    const strut = createTimberBrace({ width: .065, length: .7, depth: .07, material: timber });
    strut.position.set(mx + s * .25, wallTop + .26, mz + .86); strut.rotation.z = s * .72; g.add(strut);
  }

  // 右侧石砌烤炉：台基、炉身、收分炉顶、炉口火光与拱楣（auditPart='oven'）
  const ovenPlinth = createStonePlinth({ width: .92, depth: .88, height: .16, material: mats.stone, x: .98, z: .12 });
  ovenPlinth.userData.auditPart = 'oven'; g.add(ovenPlinth);
  for (const m of [
    box(.86, .42, .84, mats.stone, .98, .37, .12),
    box(.78, .3, .76, mats.stone, .98, .73, .1),
    box(.6, .24, .58, mats.stone, .98, 1.0, .08),
    box(.38, .14, .38, mats.stone, .98, 1.19, .06),
    box(.34, .24, .06, mats.dark, .98, .68, .51),
    box(.17, .1, .04, mats.fire, .98, .66, .545),
    box(.42, .075, .1, mats.stone, .98, .82, .52),
  ]) m.userData.auditPart = 'oven';
  // 高烟囱（压在炉顶后侧，高于屋脊）：肩部嵌入炉顶 0.08，保证烟囱与烤炉实体连通。
  for (const m of [
    box(.38, .4, .38, mats.stone, 1.12, 1.38, -.1),
    box(.3, 1.08, .3, mats.stone, 1.12, 2.1, -.1),
    roofPart(box(.4, .09, .4, mats.dark, 1.12, 2.66, -.1)),
    roofPart(box(.26, .07, .26, mats.stone, 1.12, 2.73, -.1)),
  ]) m.userData.auditPart = 'chimney';

  // 左侧墙与后墙小窗，让四个方向的立面都完整可读
  const sideWin = createWindow({ width: .36, height: .42, depth: .07, frameMaterial: timber,
    glassMaterial: mats.gold, glassWidth: .26, glassHeight: .32, glassDepth: .035, glassZ: .047,
    sillMaterial: wood, sillWidth: .44, sillHeight: .06, sillDepth: .14, sillY: -.24, sillZ: .05 });
  sideWin.position.set(mx - .99, base + .82, mz - .1); sideWin.rotation.y = -Math.PI / 2; g.add(sideWin);
  const backWin = createWindow({ width: .4, height: .44, depth: .07, frameMaterial: timber,
    glassMaterial: mats.gold, glassWidth: .29, glassHeight: .34, glassDepth: .035, glassZ: .047,
    sillMaterial: wood, sillWidth: .48, sillHeight: .06, sillDepth: .14, sillY: -.25, sillZ: .05 });
  backWin.position.set(mx + .12, base + .84, mz - .86); backWin.rotation.y = Math.PI; g.add(backWin);
  box(1.9, .1, .1, timber, mx, wallTop - .01, mz - .83);
  const backBrace = createTimberBrace({ width: .07, length: 1.34, depth: .08, material: timber });
  backBrace.position.set(mx - .55, base + .66, mz - .85); backBrace.rotation.z = .36; g.add(backBrace);

  // 正面伸出的挂架与面包招牌（避开屋檐阴影，从正面和斜侧都能看到）
  box(.05, .05, .68, mats.dark, mx - .74, wallTop + .01, mz + 1.02);
  for (const dz of [.96, 1.28]) box(.026, .16, .026, mats.dark, mx - .74, wallTop - .08, mz + dz);
  box(.46, .28, .06, timber, mx - .74, wallTop - .3, mz + 1.14);
  box(.27, .09, .085, cottagePaint(0xd9a45a), mx - .74, wallTop - .27, mz + 1.19);
  box(.15, .05, .095, cottagePaint(0xb97735), mx - .74, wallTop - .355, mz + 1.19);

  // 门外麻袋与长凳、右侧柴垛和面粉桶
  box(.32, .27, .28, mats.sack, mx - 1.03, .2, mz + .92);
  box(.28, .22, .24, mats.sack, mx - .86, .17, mz + 1.06);
  box(.44, .09, .16, wood, mx + .02, .34, mz + 1.05);
  for (const sx of [-.15, .15]) box(.06, .3, .06, wood, mx + .02 + sx, .18, mz + 1.05);
  for (const [lx, ly, lz] of [[1.05, .17, .7], [1.22, .15, .82], [.94, .14, .86]]) {
    box(.34, .1, .12, wood, lx, ly, lz);
  }
  box(.26, .3, .26, wood, .58, .27, .92);
  box(.22, .025, .22, mats.stone, .58, .43, .92);
  box(.1, .05, .1, flour, .58, .47, .92);
  if (ctx.variant === bakeryUpgrade.variant) addBakeryPrepShelter(ctx);
});

registerBuildingVariant('bakery', bakeryUpgrade.variant, { label: bakeryUpgrade.label, upgradeOnly: true });

function addBakeryPrepShelter(ctx) {
  const { roofPart, mats } = ctx;
  const box = (...args) => {
    const mesh = ctx.box(...args);
    mesh.userData.auditPart = 'coveredPrep';
    return mesh;
  };
  const timber = cottagePaint(0x5d3e2c), tile = cottagePaint(0xa84e36);

  // 保留原炉、烟囱和门面，利用炉前原有备料区加木架与挡雨棚。
  for (const x of [.44, 1.37]) box(.085, 1.13, .085, timber, x, .565, 1.355);
  box(1.01, .09, .09, timber, .905, 1.11, 1.355);
  for (const x of [.44, 1.37]) box(.085, .085, .83, timber, x, 1.23, 1.02).rotation.x = .21;
  roofPart(box(1.08, .09, .91, tile, .91, 1.29, 1.015)).rotation.x = .21;
  for (const x of [.47, .91, 1.35]) roofPart(box(.045, .035, .89, timber, x, 1.34, 1.015)).rotation.x = .21;
  box(.73, .06, .27, mats.wood, .91, .66, 1.21);
  for (const x of [.55, 1.27]) box(.065, .65, .08, timber, x, .325, 1.28);
  for (const [x, w, h] of [[.68, .23, .29], [.97, .25, .34], [1.2, .16, .22]]) {
    box(w, h, .22, mats.sack, x, .69 + h / 2, 1.215);
    box(w * .64, .035, .14, mats.flour, x, .7 + h, 1.215);
  }
  for (let i = 0; i < 6; i++) box(.21, .075, .24, i % 2 ? mats.dark : mats.wood,
    .71 + (i % 3) * .22, .09 + Math.floor(i / 3) * .081, 1.17);
}
