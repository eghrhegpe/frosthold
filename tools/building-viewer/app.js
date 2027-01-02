// 独立建筑预览器应用（阶段 5）。
// 只做展示：选建筑/变体/方向/施工进度/季节、摆拍相机、占地网格、统计、导出透明 PNG。
// 模型由同一作用域的 makeBuilding() 生成（模型源码来自 src/buildings，不复制粘贴）。

const VIEWER_SUPPLEMENT_DEFS = {
  // 这些 def 在游戏里由 12-p2-tools.js / 12b-stone.js / 14-p2-hunter.js / 18-tailor.js / 21-school.js / 22-family.js
  // 运行期挂到 buildingDefs 上；预览器不加载那些模块，补一份只读的标题与占地（tests/building_viewer.py 会核对）。
  mine: { label: '矿场', w: 2, d: 2 },
  blacksmith: { label: '铁匠铺', w: 2, d: 2 },
  stonePit: { label: '采石场', w: 2, d: 2 },
  hunter: { label: '狩猎小屋', w: 2, d: 2 },
  fisher: { label: '渔夫小屋', w: 2, d: 2 },
  tailor: { label: '裁缝铺', w: 2, d: 2 },
  school: { label: '学校', w: 3, d: 3 },
  dorm: { label: '宿舍', w: 2, d: 2 },
  // 面包房在游戏中由 19-bakery.js 登记。
  bakery: { label: '面包房', w: 3, d: 3 },
  // 水井/河岸水车由 16-irrigation.js 登记；预览器不加载农业模块，只补标题/占地和升级变体。
  well: { label: '水井', w: 1, d: 1 },
  waterwheel: { label: '河岸水车', w: 1, d: 1 },
  channel: { label: '水渠', w: 1, d: 1 },
};
for (const [t, d] of Object.entries(VIEWER_SUPPLEMENT_DEFS)) if (!buildingDefs[t]) buildingDefs[t] = d;
if (!getBuildingVariants('well').some(v => v.key === 'cistern')) registerBuildingVariant('well', 'cistern', { label: '蓄水井', upgradeOnly: true });
installUpgradePrototypes();
installApartmentPrototype();
function viewerDef(type) {
  return buildingDefs[type] || { label: type, w: 2, d: 2 };
}
const VIEWER_TYPES = (() => {
  const all = listBuildingModels();
  const first = ['house', 'stoneHouse'].filter(t => all.includes(t));
  return [...first, ...all.filter(t => !first.includes(t))];
})();
const VIEWER_SEASONS = {
  spring: { label: '春', bg: 0xbfd9cf, ground: 0x86a35e, sun: 0xfff0d0, sunI: 2.35, hemiSky: 0xeaf5ff, hemiGround: 0x5d6c4c, hemiI: 1.75 },
  summer: { label: '夏', bg: 0x9fc4d6, ground: 0x78975c, sun: 0xffe9b8, sunI: 2.5, hemiSky: 0xe8f3ff, hemiGround: 0x526044, hemiI: 1.8 },
  autumn: { label: '秋', bg: 0xc9b79a, ground: 0x9a8a52, sun: 0xffd9a0, sunI: 2.35, hemiSky: 0xfff1dc, hemiGround: 0x5c503a, hemiI: 1.7 },
  winter: { label: '冬', bg: 0xd6e2ec, ground: 0xdfe6e8, sun: 0xf0f4ff, sunI: 2.15, hemiSky: 0xf2f8ff, hemiGround: 0x7d8892, hemiI: 1.75 },
};
const viewerState = {
  type: 'house', variant: '', rot: 0, progress: 1, season: 'spring',
  outline: true, grid: true, ground: true, shadow: true, access: true, ui: true, bgOverride: null,
};

const stageEl = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.setClearColor(0x000000, 1);
stageEl.insertBefore(renderer.domElement, stageEl.firstChild);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, .05, 120);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;
controls.minDistance = .6;
controls.maxDistance = 40;
controls.maxPolarAngle = Math.PI * .495;
controls.rotateSpeed = .7;

const hemi = new THREE.HemisphereLight(0xe8f3ff, 0x526044, 1.75);
const sun = new THREE.DirectionalLight(0xffe4b5, 2.5);
sun.position.set(-4, 8, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -4; sun.shadow.camera.right = 4;
sun.shadow.camera.top = 4; sun.shadow.camera.bottom = -4;
sun.shadow.camera.near = .5; sun.shadow.camera.far = 24;
sun.shadow.bias = -.0004;
sun.shadow.normalBias = .02;
scene.add(hemi, sun);

const groundMesh = new THREE.Mesh(
  new THREE.CircleGeometry(6, 64).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x86a35e, roughness: 1 })
);
groundMesh.position.y = -.002;
groundMesh.receiveShadow = true;
scene.add(groundMesh);

const gridGroup = new THREE.Group();
scene.add(gridGroup);
const gridMat = new THREE.LineBasicMaterial({ color: 0x3d4a3c, transparent: true, opacity: .55 });
let gridKey = '';
let model = null;

// Access tiles are scene overlays, never traversed as part of the building geometry.
const accessGroup = new THREE.Group();
scene.add(accessGroup);
const accessBaseMaterial = new THREE.MeshBasicMaterial({ color: 0x26333b, toneMapped: false });
const accessArrowMaterial = new THREE.MeshBasicMaterial({ color: 0xf4eee0, toneMapped: false });
const accessRoles = {
  worker: { material: new THREE.MeshBasicMaterial({ color: 0x52decc, toneMapped: false }), geometry: new THREE.CylinderGeometry(.108, .108, .014, 20) },
  cargo: { material: new THREE.MeshBasicMaterial({ color: 0xffbd59, toneMapped: false }), geometry: boxGeo(.188, .014, .188) },
  input: { material: new THREE.MeshBasicMaterial({ color: 0x99cfff, toneMapped: false }), geometry: boxGeo(.155, .014, .155).clone().rotateY(Math.PI / 4) },
  output: { material: new THREE.MeshBasicMaterial({ color: 0xffbd59, toneMapped: false }), geometry: boxGeo(.188, .014, .188) },
};
const accessArrow = new THREE.ConeGeometry(.088, .15, 3).rotateX(-Math.PI / 2);

function selectedAccessPoints() {
  return getBuildingVariants(viewerState.type).find(v => v.key === viewerState.variant)?.accessPoints ?? [];
}

function rebuildAccessMarkers() {
  accessGroup.clear();
  accessGroup.position.copy(model.position);
  accessGroup.rotation.copy(model.rotation);
  for (const point of selectedAccessPoints()) {
    const marker = new THREE.Group();
    marker.position.set(point.x, .045, point.z);
    marker.rotation.y = point.z > 0 ? 0 : Math.PI;
    marker.userData.accessPoint = point;
    marker.add(new THREE.Mesh(boxGeo(.58, .045, .55), accessBaseMaterial));
    const arrow = new THREE.Mesh(accessArrow, accessArrowMaterial);
    arrow.position.set(0, .038, -.166);
    marker.add(arrow);
    point.roles.forEach((role, i) => {
      const { geometry, material } = accessRoles[role];
      const icon = new THREE.Mesh(geometry, material);
      icon.position.set((i - (point.roles.length - 1) / 2) * .246, .03, .066);
      marker.add(icon);
    });
    accessGroup.add(marker);
  }
}

function syncGrid() {
  const def = viewerDef(viewerState.type);
  const rot = viewerState.rot;
  const [ox, oz] = meshOffset(viewerState.type, rot);
  const key = `${viewerState.type}|${rot}|${def.w}|${def.d}`;
  if (key === gridKey) { gridGroup.visible = viewerState.grid; return; }
  gridKey = key;
  for (const c of [...gridGroup.children]) { gridGroup.remove(c); if (c.geometry) c.geometry.dispose(); }
  const w = def.w, d = def.d;
  const pts = [];
  for (let i = 0; i <= w; i++) { const x = -w / 2 + i; pts.push(x, 0, -d / 2, x, 0, d / 2); }
  for (let j = 0; j <= d; j++) { const z = -d / 2 + j; pts.push(-w / 2, 0, z, w / 2, 0, z); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  gridGroup.add(new THREE.LineSegments(geo, gridMat));
  gridGroup.position.set(ox, .012, oz);
  gridGroup.rotation.y = rot * Math.PI / 2;
  gridGroup.visible = viewerState.grid;
}

function applyProgress() {
  if (!model) return;
  const p = viewerState.progress;
  model.scale.set(1, .18 + .82 * p, 1);
  model.position.y = 0;
  model.traverse(o => {
    if (o.isMesh && o.userData.stage === 'roof') o.visible = p >= .62;
    if (o.isLineSegments && o.material === mats.outline) o.visible = viewerState.outline;
  });
}

function rebuildModel() {
  if (model) scene.remove(model);
  const type = viewerState.type;
  const variant = viewerState.variant || undefined;
  model = makeBuilding(type, 0, 0, viewerState.rot, 1, variant);
  scene.add(model);
  applyProgress();
  rebuildAccessMarkers();
  syncGrid();
}

function applySeason() {
  const s = VIEWER_SEASONS[viewerState.season] || VIEWER_SEASONS.spring;
  const bg = viewerState.bgOverride != null ? new THREE.Color(viewerState.bgOverride) : new THREE.Color(s.bg);
  scene.background = bg;
  renderer.setClearColor(bg, 1);
  groundMesh.material.color.setHex(s.ground);
  hemi.color.setHex(s.hemiSky); hemi.groundColor.setHex(s.hemiGround); hemi.intensity = s.hemiI;
  sun.color.setHex(s.sun); sun.intensity = s.sunI;
  groundMesh.visible = viewerState.ground;
  sun.castShadow = viewerState.shadow;
}

function fitCamera() {
  if (!model) return;
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const fov = camera.fov * Math.PI / 180;
  const radius = Math.max(.9, sphere.radius);
  const dist = radius / Math.sin(fov / 2) * 1.08;
  const dir = new THREE.Vector3(1, .82, 1.12).normalize();
  camera.position.copy(sphere.center).addScaledVector(dir, dist);
  camera.near = Math.max(.05, dist / 40);
  camera.far = dist * 8;
  camera.updateProjectionMatrix();
  controls.target.copy(sphere.center);
  controls.update();
}

function resize() {
  const w = Math.max(1, stageEl.clientWidth), h = Math.max(1, stageEl.clientHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function modelStats() {
  let meshes = 0, triangles = 0, staged = 0;
  if (model) model.traverse(o => {
    if (o.isLineSegments) return;
    if (!o.isMesh) return;
    if (!o.visible) { if (o.userData.stage === 'roof') staged++; return; }
    meshes++;
    const g = o.geometry, n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
    const inst = o.isInstancedMesh ? o.count : 1;
    triangles += Math.round(n / 3 * inst);
  });
  return { meshes, triangles, roofHidden: staged };
}

function updateHud() {
  const def = viewerDef(viewerState.type);
  const st = modelStats();
  const info = renderer.info.render;
  const stats = document.getElementById('stats');
  if (stats) stats.innerHTML = `面数 <b>${st.triangles.toLocaleString()}</b> · 网格 <b>${st.meshes}</b><br>` +
    `绘制调用 <b>${info.calls}</b> · 本帧三角 <b>${info.triangles.toLocaleString()}</b><br>` +
    `占地 <b>${def.w}×${def.d}</b> · 方向 <b>${viewerState.rot * 90}°</b>` +
    (viewerState.type === VIEWER_APARTMENT ? `<br>仅研究预览 · 假设床位 <b>${def.beds}</b>` : '');
  const badge = document.getElementById('badge');
  const variantLabel = getBuildingVariants(viewerState.type).find(v => v.key === viewerState.variant)?.label;
  if (badge) badge.textContent = `${variantLabel || def.label} · ${viewerState.rot * 90}° · ${Math.round(viewerState.progress * 100)}% · ${VIEWER_SEASONS[viewerState.season].label}` +
    (st.roofHidden ? ` · 屋顶未封顶` : '');
  document.getElementById('progressVal').textContent = `${Math.round(viewerState.progress * 100)}%`;
}

function renderFrame() {
  controls.update();
  renderer.render(scene, camera);
  updateHud();
}

function exportPNG() {
  const prevBg = scene.background, gv = groundMesh.visible, gr = gridGroup.visible;
  const av = accessGroup.visible;
  const prevOutline = viewerState.outline;
  scene.background = null;
  renderer.setClearColor(0x000000, 0);
  groundMesh.visible = false;
  gridGroup.visible = false;
  accessGroup.visible = false;
  if (model) model.traverse(o => { if (o.isLineSegments && o.material === mats.outline) o.visible = prevOutline; });
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  scene.background = prevBg;
  renderer.setClearColor(prevBg || 0x000000, 1);
  groundMesh.visible = gv;
  gridGroup.visible = gr;
  accessGroup.visible = av;
  renderer.render(scene, camera);
  return url;
}

// ── UI 同步 ──
const $ = id => document.getElementById(id);
const selType = $('selType'), selVariant = $('selVariant'), selSeason = $('selSeason');
for (const t of VIEWER_TYPES) {
  const opt = document.createElement('option');
  opt.value = t; opt.textContent = viewerDef(t).label + (t === 'stoneHouse' ? '' : `（${t}）`);
  selType.appendChild(opt);
}
// 变体来自注册表；研究公寓只有三个具名方案，没有额外的「基础」选项。
let variantOptionsKey = '';
function syncVariantOptions(type) {
  if (variantOptionsKey === type) return;
  variantOptionsKey = type;
  const baseLabel = type === 'house' ? '木屋' : '基础';
  const variants = getBuildingVariants(type);
  const opts = type === VIEWER_APARTMENT
    ? VIEWER_APARTMENT_STUDY.variants.map(v => variants.find(o => o.key === v.id))
    : [{ key: '', label: baseLabel }, ...variants];
  selVariant.replaceChildren(...opts.map(o => {
    const el = document.createElement('option');
    el.value = o.key; el.textContent = o.label;
    return el;
  }));
  $('variantField').style.display = (getBuildingVariants(type).length > 0) ? '' : 'none';
}
function syncUI() {
  selType.value = viewerState.type;
  syncVariantOptions(viewerState.type);
  selVariant.value = viewerState.variant || '';
  selSeason.value = viewerState.season;
  $('rngProgress').value = String(Math.round(viewerState.progress * 100));
  $('chkOutline').checked = viewerState.outline;
  $('chkGrid').checked = viewerState.grid;
  $('chkGround').checked = viewerState.ground;
  $('chkShadow').checked = viewerState.shadow;
  $('chkAccess').checked = viewerState.access;
  const roles = new Set(selectedAccessPoints().flatMap(point => point.roles));
  $('accessLegend').hidden = roles.size === 0;
  for (const item of $('accessLegend').querySelectorAll('[data-role]')) item.hidden = !roles.has(item.dataset.role);
  for (const b of document.querySelectorAll('#rotBtns button')) b.classList.toggle('on', Number(b.dataset.rot) === viewerState.rot);
  document.body.classList.toggle('no-ui', !viewerState.ui);
  updateHud();
}

function setOptions(opts = {}, { refit = null } = {}) {
  const prevType = viewerState.type, prevVariant = viewerState.variant, prevRot = viewerState.rot;
  if (opts.type !== undefined) viewerState.type = String(opts.type);
  if (opts.variant !== undefined) viewerState.variant = opts.variant === null ? '' : String(opts.variant);
  if (opts.rot !== undefined) viewerState.rot = ((Number(opts.rot) % 4) + 4) % 4;
  if (opts.progress !== undefined) viewerState.progress = Math.max(0, Math.min(1, Number(opts.progress)));
  if (opts.season !== undefined) viewerState.season = String(opts.season);
  if (opts.outline !== undefined) viewerState.outline = !!opts.outline;
  if (opts.grid !== undefined) viewerState.grid = !!opts.grid;
  if (opts.ground !== undefined) viewerState.ground = !!opts.ground;
  if (opts.shadow !== undefined) viewerState.shadow = !!opts.shadow;
  if (opts.access !== undefined) viewerState.access = !!opts.access;
  if (opts.ui !== undefined) viewerState.ui = !!opts.ui;
  if (opts.bg !== undefined) viewerState.bgOverride = (opts.bg === null || opts.bg === '' || opts.bg === 'default') ? null : opts.bg;
  if (!VIEWER_TYPES.includes(viewerState.type)) viewerState.type = prevType;
  if (!getBuildingVariants(viewerState.type).some(v => v.key === viewerState.variant)) {
    viewerState.variant = viewerState.type === VIEWER_APARTMENT ? VIEWER_APARTMENT_DEFAULT : '';
  }
  const typeChanged = viewerState.type !== prevType || viewerState.variant !== prevVariant;
  const geomChanged = typeChanged || viewerState.rot !== prevRot || opts.force;
  applySeason();
  if (geomChanged || !model) {
    rebuildModel();
    if (refit === true || (refit === null && typeChanged)) fitCamera();
  } else {
    applyProgress();
    syncGrid();
  }
  accessGroup.visible = viewerState.access;
  syncUI();
  renderFrame();
}

// ── 事件绑定 ──
selType.addEventListener('change', () => setOptions({ type: selType.value, variant: '' }, { refit: true }));
selVariant.addEventListener('change', () => setOptions({ variant: selVariant.value }, { refit: true }));
selSeason.addEventListener('change', () => setOptions({ season: selSeason.value }));
$('rngProgress').addEventListener('input', () => setOptions({ progress: Number($('rngProgress').value) / 100 }));
for (const b of document.querySelectorAll('#rotBtns button')) b.addEventListener('click', () => setOptions({ rot: Number(b.dataset.rot) }));
$('chkOutline').addEventListener('change', () => setOptions({ outline: $('chkOutline').checked }));
$('chkGrid').addEventListener('change', () => setOptions({ grid: $('chkGrid').checked }));
$('chkGround').addEventListener('change', () => setOptions({ ground: $('chkGround').checked }));
$('chkShadow').addEventListener('change', () => setOptions({ shadow: $('chkShadow').checked }));
$('chkAccess').addEventListener('change', () => setOptions({ access: $('chkAccess').checked }));
$('btnReset').addEventListener('click', () => { fitCamera(); renderFrame(); });
$('btnExport').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = exportPNG();
  a.download = `${viewerState.type}${viewerState.variant ? '-' + viewerState.variant : ''}-r${viewerState.rot}.png`;
  a.click();
});
new ResizeObserver(() => { resize(); renderFrame(); }).observe(stageEl);
window.addEventListener('resize', () => { resize(); renderFrame(); });

function boolParam(v, dflt) {
  if (v == null || v === '') return dflt;
  return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

// 初始状态：URL 参数（便于脚本化截图）
const qp = new URLSearchParams(location.search);
const boot = {
  type: qp.get('type') || viewerState.type,
  variant: qp.get('variant') || '',
  rot: Number(qp.get('rot') || 0),
  progress: qp.has('progress') ? Number(qp.get('progress')) : 1,
  season: qp.get('season') || 'spring',
  outline: boolParam(qp.get('outline'), true),
  grid: boolParam(qp.get('grid'), true),
  ground: boolParam(qp.get('ground'), true),
  shadow: boolParam(qp.get('shadow'), true),
  access: boolParam(qp.get('access'), true),
  ui: boolParam(qp.get('ui'), true),
  bg: qp.get('bg'),
};
if (boot.bg === 'transparent') { boot.bg = null; boot.ground = false; boot.grid = false; scene.background = null; }
resize();
setOptions(boot, { refit: true });

let frame = 0;
function loop() {
  requestAnimationFrame(loop);
  if (frame === 0 && model && renderer.domElement.width > 0) {
    renderFrame();
  }
  frame++;
}
renderFrame();
loop();

window.__viewer = {
  ready: true,
  // 建筑套件零件函数（tests/building_parts.py 用真实 THREE 验证材质注入/尺寸/可选部件）
  parts: { createDoor, createWindow, createSoilPad, createStonePlinth, createStonePiers, createCornerPosts, createTimberBrace },
  types: VIEWER_TYPES,
  variants: (type) => getBuildingVariants(type),
  def: (type) => viewerDef(type),
  set: (opts, refit) => { setOptions(opts, { refit: refit === undefined ? null : refit }); return viewerState; },
  getState: () => ({ ...viewerState, stats: modelStats(), render: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles } }),
  // Read the drawn markers' world-space centres (including the model's odd-footprint offset).
  accessMarkers: () => accessGroup.children.map(marker => {
    const { x, z, roles, penalty } = marker.userData.accessPoint;
    const world = marker.getWorldPosition(new THREE.Vector3());
    return { x, z, roles: [...roles], penalty, world: { x: world.x, z: world.z }, visible: accessGroup.visible };
  }),
  // geometry() 默认返回模型局部坐标（刚体旋转/平移前的构件相对关系）；
  // geometry({world:true}) 返回世界坐标并附带模型原点，供四向占地边界检查。
  geometry: (opts) => {
    if (!model) return null;
    const world = !!(opts && opts.world);
    model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
    const meshes = [];
    let triangles = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const M = new THREE.Matrix4();
    model.traverse(o => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      let role = null;
      for (let n = o; n; n = n.parent) if (n.userData && n.userData.auditPart) { role = n.userData.auditPart; break; }
      if (!role) role = 'other';
      if (world) M.copy(o.matrixWorld); else M.multiplyMatrices(inv, o.matrixWorld);
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const count = idx ? idx.count : pos.count;
      const tris = [];
      const r = n => Math.round(n * 1e5) / 1e5;
      for (let i = 0; i < count; i += 3) {
        const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
        a.fromBufferAttribute(pos, ia).applyMatrix4(M);
        b.fromBufferAttribute(pos, ib).applyMatrix4(M);
        c.fromBufferAttribute(pos, ic).applyMatrix4(M);
        tris.push([r(a.x), r(a.y), r(a.z), r(b.x), r(b.y), r(b.z), r(c.x), r(c.y), r(c.z)]);
      }
      triangles += tris.length;
      meshes.push({ role, stage: o.userData.stage || 'body', tris });
    });
    if (world) return { meshes, triangles, space: 'world', rotation: viewerState.rot, origin: { x: model.position.x, z: model.position.z } };
    return { meshes, triangles, space: 'local' };
  },
  structure: () => {
    if (!model) return null;
    model.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(model);
    const colors = {}, stages = {};
    let meshes = 0, triangles = 0;
    model.traverse(o => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry, n = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
      triangles += Math.round(n / 3);
      const c = o.material && o.material.color ? o.material.color.getHexString() : 'none';
      colors[c] = (colors[c] || 0) + 1;
      const st = o.userData.stage || 'body';
      stages[st] = (stages[st] || 0) + 1;
    });
    return { meshes, triangles, colors, stages,
      size: { x: b.max.x - b.min.x, y: b.max.y - b.min.y, z: b.max.z - b.min.z },
      min: { x: b.min.x, y: b.min.y, z: b.min.z }, max: { x: b.max.x, y: b.max.y, z: b.max.z } };
  },
  exportPNG: () => exportPNG(),
  render: () => renderFrame(),
  fit: () => { fitCamera(); renderFrame(); },
};
