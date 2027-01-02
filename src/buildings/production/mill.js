// 水磨（从 10-defs-buildings.js 内置分支迁出；几何/顺序不变）。
registerBuildingModel('mill', function (g, ctx) {
  if (ctx.variant === millUpgrade.variant) return twinMillstonesModel(g, ctx);
  const { box, roofMesh, roofPart, gable, wood, roof, mats } = ctx;
  box(1.5,1.15,1.65,wood,-.14,.65,0);
  const millPlinth=createStonePlinth({width:1.58,depth:1.72,height:.22,material:mats.stone});millPlinth.position.set(-.14,.03,0);g.add(millPlinth);
  roofMesh(1.7,.8,1.8,roof,-.14,1.55,0);
  const millDoor=createDoor({width:.34,height:.66,depth:.06,slabMaterial:mats.dark});millDoor.position.set(-.14,.12,.85);g.add(millDoor);
  const millWin=createWindow({width:.2,height:.2,depth:.05,frameMaterial:mats.gold});millWin.position.set(.42,.78,.85);g.add(millWin);
  /* 引水槽 + 水闸：木轮旁一条明确的水路 */
  box(.28,.045,1.95,mats.water,.94,.035,0);
  box(.07,.26,1.95,mats.wood,.80,.13,0);
  box(.07,.26,1.95,mats.wood,1.08,.13,0);
  box(.09,.7,.09,mats.wood,.80,.4,.95);box(.09,.7,.09,mats.wood,1.08,.4,.95);
  box(.42,.09,.14,mats.wood,.94,.74,.95);
  /* 水轮 + 轮轴 */
  box(.18,.18,.18,mats.stone,.76,.62,0);
  for(let i=0;i<8;i++){const wheelSpoke=box(.14,.1,1.05,mats.dark,.86,.62,0);wheelSpoke.rotation.x=i*Math.PI/8;wheelSpoke.userData.wheel=true;}
  /* 门前粉袋、原粮袋与磨盘 */
  box(.34,.32,.3,mats.flour,.35,.16,.78);
  box(.3,.24,.28,mats.sack,-.55,.15,.8);
  box(.38,.08,.38,mats.stone,.58,.07,.7);
});

registerBuildingVariant('mill', millUpgrade.variant, { label: millUpgrade.label, upgradeOnly: true });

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
  const wheel = new THREE.Group();
  wheel.position.set(0, .61, -.1);
  wheel.userData.wheel = true;
  g.add(wheel);
  const wheelPart = mesh => wheel.add(mesh);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, y = .44 * Math.cos(a), z = .44 * Math.sin(a);
    const paddle = box(.26, .08, .32, timber, .73, y, z);
    paddle.rotation.x = a;
    wheelPart(paddle);
    if (i < 4) {
      const spoke = box(.09, .08, .87, mats.dark, .73, 0, 0);
      spoke.rotation.x = a;
      wheelPart(spoke);
    }
    for (const x of [.61,.85]) {
      const rim = box(.05, .08, .39, mats.wood, x, y, z);
      rim.rotation.x = a;
      wheelPart(rim);
    }
  }
}
