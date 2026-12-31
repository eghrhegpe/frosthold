// 基础零件（建筑套件第一批）：三种几何形态分开，不强行统一成一个 API。
// 三者都返回 THREE.Group，局部 Y=高度方向、正面 +Z；材质由调用者注入，不读取/不修改全局材质。
// 1) createSoilPad：地面泥土垫层，原点为垫层底面中心，可指定厚度/材质/平面偏移（x,z）。
function createSoilPad(opts = {}) {
  if (!(opts.width > 0) || !(opts.depth > 0)) throw new Error('createSoilPad: width/depth 必须大于 0');
  const thickness = opts.thickness ?? .12;
  const material = _partRequireMaterial('createSoilPad', 'material', opts.material);
  const g = new THREE.Group();
  _partBox(g, opts.width, thickness, opts.depth, material, opts.x ?? 0, thickness / 2, opts.z ?? 0);
  return g;
}
// 2) createStonePlinth：连续石台基，原点为台基底面中心，几何居中。
function createStonePlinth(opts = {}) {
  if (!(opts.width > 0) || !(opts.depth > 0) || !(opts.height > 0)) throw new Error('createStonePlinth: width/depth/height 必须大于 0');
  const material = _partRequireMaterial('createStonePlinth', 'material', opts.material);
  const g = new THREE.Group();
  _partBox(g, opts.width, opts.height, opts.depth, material, opts.x ?? 0, opts.height / 2, opts.z ?? 0);
  return g;
}
// 3) createStonePiers：四角独立石墩，原点为四墩底面的中心；spanX/spanZ 是两墩中心距。
function createStonePiers(opts = {}) {
  const { width = .28, depth = .28, height = .42, spanX = 1.36, spanZ = 1.36, baseY = 0 } = opts;
  const material = _partRequireMaterial('createStonePiers', 'material', opts.material);
  const g = new THREE.Group();
  for (const x of [-spanX / 2, spanX / 2]) for (const z of [-spanZ / 2, spanZ / 2]) {
    _partBox(g, width, height, depth, material, x, baseY + height / 2, z);
  }
  return g;
}
