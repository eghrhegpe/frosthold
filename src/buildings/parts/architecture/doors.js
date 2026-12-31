// 门零件（建筑套件第一批）。局部坐标：X=门宽，Y=高度，Z=建筑正面；原点在门底中心，正面朝 +Z。
// 调用者负责把返回的 Group 放到墙面位置与朝向；零件不读取/不修改任何全局材质或颜色。
// 几何参数（width/height/depth、panel*、lintel*、handle*）决定构造，材质由参数注入。
function _partRequireMaterial(fn, name, mat) {
  if (!mat) throw new Error(`${fn}: 缺少材质参数 ${name}`);
  return mat;
}
function _partBox(parent, w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  parent.add(m);
  return m;
}
function createDoor(opts = {}) {
  const { width = .5, height = 1, depth = .08 } = opts;
  const slabMaterial = _partRequireMaterial('createDoor', 'slabMaterial', opts.slabMaterial);
  const g = new THREE.Group();
  _partBox(g, width, height, depth, slabMaterial, 0, height / 2, 0);
  if (opts.panelMaterial) {
    const gap = opts.frameThickness ?? .05;
    const pw = opts.panelWidth ?? (width - gap * 2);
    const ph = opts.panelHeight ?? (height - gap * 2);
    const pd = opts.panelDepth ?? (depth * .6);
    const py = opts.panelY ?? (height / 2);
    const pz = opts.panelZ ?? (depth / 2 + pd / 2);
    _partBox(g, pw, ph, pd, opts.panelMaterial, 0, py, pz);
  }
  if (opts.lintelMaterial) {
    const lw = opts.lintelWidth ?? (width + .08);
    const lh = opts.lintelHeight ?? .1;
    const ld = opts.lintelDepth ?? depth;
    const ly = opts.lintelY ?? (height + lh / 2);
    const lz = opts.lintelZ ?? 0;
    _partBox(g, lw, lh, ld, opts.lintelMaterial, 0, ly, lz);
  }
  if (opts.handleMaterial && opts.handle !== false) {
    const hs = opts.handleSize ?? .052;
    const hd = opts.handleDepth ?? .045;
    const pd = opts.panelDepth ?? (depth * .6);
    const pz = opts.panelZ ?? (depth / 2 + pd / 2);
    const hx = opts.handleX ?? ((opts.panelWidth ?? (width - (opts.frameThickness ?? .05) * 2)) * .33);
    const hy = opts.handleY ?? (height * .435);
    const hz = opts.handleZ ?? (pz + pd / 2 + hd / 2);
    _partBox(g, hs, hs, hd, opts.handleMaterial, hx, hy, hz);
  }
  return g;
}
