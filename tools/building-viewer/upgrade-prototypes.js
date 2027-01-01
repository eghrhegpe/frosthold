// 只拼入独立建筑预览器。原型不进入游戏模型注册表、经济或存档。
function installUpgradePrototypes() {
  for (const [type, key, label, build] of [
    ['mill', 'twinMillstones', '双磨盘水磨（预制）', twinMillstonesModel],
    ['bakery', 'coveredPrep', '备料面包房（预制）', coveredPrepBakeryModel],
    ['market', 'coveredStalls', '有棚市集（预制）', coveredStallsMarketModel],
  ]) {
    const base = getBuildingModel(type);
    registerBuildingModel(type, (g, ctx) => {
      if (ctx.variant === key) build(g, ctx, base);
      else base(g, ctx);
    });
    registerBuildingVariant(type, key, { label, prototype: true });
  }
}

function twinMillstonesModel(g, { box, roofPart, gable, mats }) {
  const timber = cottagePaint(0x64513b), plaster = cottagePaint(0xc9b68c);
  const roof = cottagePaint(0x4e686c);
  const drum = (r, h, mat, x, y, z, role) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.auditPart = role;
    g.add(mesh);
    return mesh;
  };

  // 单水轮仍在侧面；正面把两块水平磨盘摆进同一个加工间。
  g.add(createStonePlinth({ width: 1.35, depth: 1.18, height: .22, x: -.27, z: -.32, material: mats.stone }));
  box(1.29, 1.03, 1.1, plaster, -.27, .735, -.32);
  for (const x of [-.87, .33]) for (const z of [-.84, .21]) box(.1, 1.04, .1, timber, x, .74, z);
  gable(1.29, 1.1, 1.25, .64, .03, plaster, roof, timber, -.27, -.32);
  const win = createWindow({ width: .32, height: .25, depth: .05, frameMaterial: timber,
    glassMaterial: mats.gold, glassWidth: .2, glassHeight: .14, glassDepth: .03, glassZ: .035 });
  win.position.set(-.29, 1.47, .236); g.add(win);
  const door = createDoor({ width: .42, height: .72, depth: .09, slabMaterial: timber,
    handleMaterial: mats.gold, handleSize: .038, handleDepth: .03, handleX: .108, handleY: .33, handleZ: .056 });
  door.position.set(-.28, .22, -.88); door.rotation.y = Math.PI; g.add(door);
  box(.53, .11, .095, mats.stone, -.28, .055, -.934);

  box(1.32, .16, .69, mats.stone, -.26, .08, .58);
  for (const x of [-.84, .31]) box(.09, .96, .09, timber, x, .64, .86);
  box(1.31, .11, .09, timber, -.26, 1.1, .85);
  roofPart(box(1.41, .085, .74, roof, -.26, 1.21, .57)).rotation.x = .24;
  for (const x of [-.55, .01]) {
    drum(.223, .24, timber, x, .28, .58, 'millstand');
    drum(.235, .08, mats.stone, x, .44, .58, 'millstone');
    drum(.2, .08, mats.stone, x, .52, .58, 'millstone');
    drum(.046, .105, mats.dark, x, .608, .58, 'millspindle');
  }

  box(.37, .045, 1.93, mats.water, .72, .025, 0);
  for (const x of [.52, .94]) box(.065, .22, 1.94, mats.wood, x, .11, 0);
  for (const z of [-.85, .85]) box(.49, .095, .09, timber, .73, .29, z);
  drum(.13, .46, timber, .59, .61, -.1, 'waterwheel').rotation.z = Math.PI / 2;
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, y = .61 + .44 * Math.cos(a), z = -.1 + .44 * Math.sin(a);
    box(.26, .08, .32, timber, .73, y, z).rotation.x = a;
    if (i < 4) box(.09, .08, .87, mats.dark, .73, .61, -.1).rotation.x = a;
    for (const x of [.61, .85]) box(.05, .08, .39, mats.wood, x, y, z).rotation.x = a;
  }
}

function coveredPrepBakeryModel(g, ctx, base) {
  base(g, ctx);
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
