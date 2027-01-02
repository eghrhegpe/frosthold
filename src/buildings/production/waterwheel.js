// 河岸水车（农业供水原型）：1×1 提水水车，木架、辐条水轮与引水槽；无水库存/动画字段。
registerBuildingModel('waterwheel', (g, ctx) => {
  const { box, mats } = ctx;
  g.add(createStonePlinth({ width: .9, depth: .9, height: .09, material: mats.stone }));
  // 木支架：两侧立柱 + 横轴，水轮竖立在支架中间（轮面沿 y-z，轴向 x）。
  for (const z of [-.34, .34]) {
    box(.085, .78, .085, mats.wood, -.04, .48, z);
  }
  box(.08, .08, .76, mats.wood, -.04, .86, 0);
  // 水轮：轮毂圆柱、环圈与八根辐条/叶片，限制在 1×1 占地内。
  const wheel = new THREE.Group();
  wheel.position.set(-.08, .46, 0);
  wheel.userData.wheel = true;
  g.add(wheel);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(.075, .075, .22, 10), mats.dark);
  hub.rotation.z = Math.PI / 2; hub.castShadow = hub.receiveShadow = true;
  wheel.add(hub);
  const rimGeo = new THREE.TorusGeometry(.37, .035, 6, 14);
  const rim = new THREE.Mesh(rimGeo, mats.wood);
  rim.rotation.y = Math.PI / 2; rim.castShadow = rim.receiveShadow = true;
  wheel.add(rim);
  const hub2 = new THREE.Mesh(new THREE.CylinderGeometry(.11, .11, .11, 8), mats.stone);
  hub2.rotation.z = Math.PI / 2; hub2.position.x = .1; hub2.castShadow = true;
  wheel.add(hub2);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const spoke = box(.055, .055, .64, mats.dark, -.08, .46 + Math.cos(a) * 0, 0);
    spoke.position.set(-.08, .46 + Math.cos(a) * .2, Math.sin(a) * .2);
    spoke.rotation.x = a;
    g.add(spoke);
    const blade = box(.18, .11, .045, mats.wood, -.08, Math.cos(a) * .4, Math.sin(a) * .4);
    blade.position.set(-.08, .46 + Math.cos(a) * .4, Math.sin(a) * .4);
    blade.rotation.x = a;
    g.add(blade);
  }
  // 引水槽与木出水口：把提升的水送到田边一侧。
  for (const z of [-.38, .38]) box(.075, .42, .075, mats.wood, .3, .31, z);
  box(.28, .07, .86, mats.wood, .3, .56, 0);
  box(.17, .035, .78, mats.water, .3, .61, 0);
  box(.2, .14, .14, mats.wood, .3, .38, .42);
  box(.12, .035, .12, mats.water, .3, .46, .42);
  // 支架底座与脚桩。
  box(.78, .10, .14, mats.wood, -.06, .15, -.3);
  box(.78, .10, .14, mats.wood, -.06, .15, .3);
});
