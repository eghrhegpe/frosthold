// 木框架零件（建筑套件第一批）。局部坐标：X=宽，Y=高度，Z=正面；材质均由调用者注入，不读取/不修改全局材质。
// createCornerPosts：四角立柱，原点为四柱底面中心；spanX/spanZ 为柱中心距，baseY 为柱底高度。
function createCornerPosts(opts = {}) {
  const { width = .12, depth = .12, height = 1, spanX = 1.6, spanZ = 1.6, baseY = 0 } = opts;
  const material = _partRequireMaterial('createCornerPosts', 'material', opts.material);
  const g = new THREE.Group();
  for (const x of [-spanX / 2, spanX / 2]) for (const z of [-spanZ / 2, spanZ / 2]) {
    _partBox(g, width, height, depth, material, x, baseY + height / 2, z);
  }
  return g;
}
// createTimberBrace：单根木梁/斜撑/立柱几何，原点在构件中心；方向/旋转由调用者设置。
function createTimberBrace(opts = {}) {
  const { width = .08, length = 1, depth = .08 } = opts;
  const material = _partRequireMaterial('createTimberBrace', 'material', opts.material);
  const g = new THREE.Group();
  _partBox(g, width, length, depth, material, 0, 0, 0);
  return g;
}
