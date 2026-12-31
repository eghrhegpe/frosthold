// 窗零件（建筑套件第一批）。局部坐标：X=框宽，Y=高度，Z=建筑正面；原点在窗框中心，正面朝 +Z。
// 材质（frameMaterial/glassMaterial/sillMaterial）全部由调用者注入，零件不读取/不修改全局材质。
function createWindow(opts = {}) {
  const { width = .34, height = .43, depth = .08 } = opts;
  const frameMaterial = _partRequireMaterial('createWindow', 'frameMaterial', opts.frameMaterial);
  const g = new THREE.Group();
  _partBox(g, width, height, depth, frameMaterial, 0, 0, 0);
  if (opts.glassMaterial) {
    const gw = opts.glassWidth ?? (width * .75);
    const gh = opts.glassHeight ?? (height * .77);
    const gd = opts.glassDepth ?? (depth * .5);
    const gz = opts.glassZ ?? (depth / 2 + gd / 2);
    _partBox(g, gw, gh, gd, opts.glassMaterial, opts.glassX ?? 0, opts.glassY ?? 0, gz);
  }
  if (opts.sillMaterial) {
    const sw = opts.sillWidth ?? (width * 1.18);
    const sh = opts.sillHeight ?? .056;
    const sd = opts.sillDepth ?? .15;
    const sy = opts.sillY ?? (-height / 2 - sh);
    const sz = opts.sillZ ?? (depth * .5);
    _partBox(g, sw, sh, sd, opts.sillMaterial, 0, sy, sz);
  }
  return g;
}
