// 双坡屋顶零件（阶段 3 从 10-defs-buildings.js 抽出）。
//
// 旧实现里 gable 是 makeBuilding 内的闭包，默认参数 plaster=wood / tiles=roof /
// trim=mats.dark 捕获的是「当前这栋楼」的材质（hall 的瓦是 roofBlue，其它是 roof）。
// 抽出后用 createGable(ctx) 为每次 makeBuilding 生成一个等价闭包：
//   ctx = { g, box, roofPart, wood, roof, mats }
// 这样 10 号文件内 granary/hall 分支、21-storage-market.js 的 barn p2 钩子、
// 以及 residential/house.js 都能拿到同一个签名与完全一致的几何：
//   gable(w, d, y, rise, overhang, plaster?, tiles?, trim?)
// 山墙与墙身齐平，坡面沿同一斜率伸出挑檐；几何缓存仍复用 10 号文件的 _boxGeoCache。

function createGable(ctx) {
  const { g, box, roofPart, wood, roof, mats } = ctx;
  return function gable(w, d, y, rise, overhang, plaster, tiles, trim) {
    if (plaster === undefined) plaster = wood;
    if (tiles === undefined) tiles = roof;
    if (trim === undefined) trim = mats.dark;
    const key = `gable:${w}:${d}:${rise}`;
    let geo = _boxGeoCache.get(key);
    if (!geo) {
      const shape = new THREE.Shape();
      shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(0, rise); shape.closePath();
      geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
      _boxGeoCache.set(key, geo);
    }
    const wall = roofPart(new THREE.Mesh(geo, plaster));
    wall.position.set(0, y, -d / 2); wall.castShadow = wall.receiveShadow = true; g.add(wall);
    const run = w / 2 + overhang, drop = rise * run / (w / 2), depth = d + 2 * overhang;
    for (const side of [-1, 1]) {
      const slope = roofPart(box(Math.hypot(run, drop), .12, depth, tiles, side * run / 2, y + rise - drop / 2 + .055, 0));
      slope.rotation.z = -side * Math.atan2(drop, run);
      roofPart(box(.09, .12, depth, trim, side * (run - .04), y + rise - drop, 0));
    }
    roofPart(box(.16, .14, depth + .04, trim, 0, y + rise + .1, 0));
    roofPart(box(w + .04, .11, d + .05, trim, 0, y, 0));
  };
}
