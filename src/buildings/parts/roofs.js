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
//
// 位置约定（几何审查用）：默认原点在 (0,0)，可传可选参数 cx,cz 把整套双坡顶
// （山墙、两片坡面、檐口、屋脊）一次性对齐到墙身中心；旧调用不传时输出不变。
// 同时给网格打 auditPart 语义标记（gableWall / roof），供离线几何审查识别屋面与山墙，
// 不改变节点数量、几何缓存或渲染结果。

function createGable(ctx) {
  const { g, box, roofPart, wood, roof, mats } = ctx;
  return function gable(w, d, y, rise, overhang, plaster, tiles, trim, cx = 0, cz = 0) {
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
    wall.position.set(cx, y, cz - d / 2); wall.castShadow = wall.receiveShadow = true;
    wall.userData.auditPart = 'gableWall'; g.add(wall);
    const run = w / 2 + overhang, drop = rise * run / (w / 2), depth = d + 2 * overhang;
    const tagRoof = m => { m.userData.auditPart = 'roof'; return m; };
    for (const side of [-1, 1]) {
      const slope = roofPart(box(Math.hypot(run, drop), .12, depth, tiles, cx + side * run / 2, y + rise - drop / 2 + .055, cz));
      slope.rotation.z = -side * Math.atan2(drop, run);
      tagRoof(slope);
      tagRoof(roofPart(box(.09, .12, depth, trim, cx + side * (run - .04), y + rise - drop, cz)));
    }
    tagRoof(roofPart(box(.16, .14, depth + .04, trim, cx, y + rise + .1, cz)));
    tagRoof(roofPart(box(w + .04, .11, d + .05, trim, cx, y, cz)));
  };
}
