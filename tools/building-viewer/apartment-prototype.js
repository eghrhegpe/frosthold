// Experimental preview only: no construction, housing, logistics or save registration.
// The access tile and physical door share the same local X axis (+Z is front).
const VIEWER_APARTMENT = 'apartment';
const VIEWER_APARTMENT_DEFAULT = VIEWER_APARTMENT_STUDY.variants[0].id;
const apartmentBatches = new Map();

function installApartmentPrototype() {
  const { w, d, beds, variants } = VIEWER_APARTMENT_STUDY;
  buildingDefs[VIEWER_APARTMENT] = { label: '三层公寓（研究预览）', w, d, beds, prototype: true };
  registerBuildingModel(VIEWER_APARTMENT, apartmentPrototypeModel);
  for (const { id, label, accessPoints } of variants) {
    registerBuildingVariant(VIEWER_APARTMENT, id, { label, prototype: true, accessPoints });
  }
}

function apartmentPrototypeModel(g, { box, roofPart, gable, mats, variant }) {
  const key = variant || VIEWER_APARTMENT_DEFAULT;
  const cached = apartmentBatches.get(key);
  if (cached) {
    for (const mesh of cached) g.add(mesh.clone());
    return;
  }
  const stone = cottagePaint(0x777a78), mortar = cottagePaint(0x5c6464);
  const sandstone = cottagePaint(0x999282), oak = cottagePaint(0x543b32);
  const timber = cottagePaint(0x80573c), plaster = cottagePaint(0xd5b991);
  const shade = cottagePaint(0xbe986e), pine = cottagePaint(0x44635e);
  const slate = cottagePaint(0x4d6570), ridge = cottagePaint(0x3d4d55);
  const splitWood = cottagePaint(0xd2a06b);
  const { accessPoints } = VIEWER_APARTMENT_STUDY.variants.find(({ id }) => id === key);
  const front = accessPoints.filter(p => p.z > 0);
  const rear = accessPoints.find(p => p.z < 0);
  const wallW = 2.60, wallD = 1.98, ground = .275, floor = .865;
  const halfZ = wallD / 2, eave = ground + floor * 3, rise = .865;
  const put = (part, role, x = 0, y = 0, z = 0, angle = 0) => {
    part.position.set(x, y, z);
    part.rotation.y = angle;
    part.userData.auditPart = role;
    g.add(part);
    return part;
  };
  const detail = (role, ...args) => {
    const m = box(...args);
    m.userData.auditPart = role;
    return m;
  };

  put(createSoilPad({ width: 2.94, depth: 2.94, thickness: .035, material: mats.soil }), 'site');
  put(createStonePlinth({ width: 2.73, depth: 2.10, height: .232, material: mortar }), 'plinth', 0, .035);
  for (const side of [-1, 1]) {
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 7; i++) {
        const x = (i - 3) * .381 + (i === 0 || i === 6 ? 0 : (row - .5) * .078);
        detail('plinth', i === 0 || i === 6 ? .36 : .319, .098, .037,
          (i + row) % 3 === 0 ? sandstone : stone, x, .094 + row * .108, side * 1.048);
      }
      for (let i = 0; i < 5; i++) {
        detail('plinth', .04, .098, .364, (i + row) % 3 === 0 ? sandstone : stone,
          side * 1.357, .094 + row * .108, (i - 2) * .405 + (row - .5) * .055);
      }
    }
  }

  // Each floor has the same width and depth; the exposed belt beams make the three storeys readable.
  for (let storey = 0; storey < 3; storey++) {
    const y = ground + storey * floor;
    if (storey) box(wallW, floor - .022, wallD, storey === 1 ? plaster : shade, 0, y + floor / 2, 0);
    detail('storey-beam', 2.735, .095, 2.11, oak, 0, y + .035, 0);
    put(createCornerPosts({ width: .116, depth: .12, height: floor, spanX: 2.57, spanZ: 1.95, material: oak }),
      'frame', 0, y, 0);
    for (const sign of [-1, 1]) {
      for (const x of [-.61, .61]) box(.078, floor - .084, .076, timber, x, y + floor / 2, sign * halfZ);
      for (const z of [-.34, .34]) box(.072, floor - .084, .084, timber, sign * 1.30, y + floor / 2, z);
    }
  }
  for (const side of [-1, 1]) box(.1, floor - .075, 1.87, shade, side * 1.25, ground + floor / 2 + .024, 0);

  function groundFacade(side, openings) {
    let cursor = -wallW / 2;
    const wall = (from, to, bottom, height) => {
      if (to > from) box(to - from, height, .135, shade, (from + to) / 2, ground + bottom + height / 2, side * (halfZ - .0675));
    };
    for (const { x, width, height } of openings) {
      wall(cursor, x - width / 2, 0, floor);
      wall(x - width / 2, x + width / 2, height, floor - height);
      cursor = x + width / 2;
    }
    wall(cursor, wallW / 2, 0, floor);
  }
  groundFacade(1, front.map(p => ({ x: p.x, width: .45, height: .68 })));
  groundFacade(-1, rear ? [{ x: rear.x - .045, width: .637, height: .71 }] : []);

  const addWindow = (x, y, z, angle, shutters = false) => {
    const win = put(createWindow({ width: .302, height: .335, depth: .06, frameMaterial: oak,
      glassMaterial: mats.gold, sillMaterial: timber, sillDepth: .11 }), 'window', x, y, z, angle);
    _partBox(win, .027, .278, .023, timber, 0, 0, .069);
    _partBox(win, .242, .023, .023, timber, 0, .027, .069);
    if (shutters) for (const sign of [-1, 1]) {
      _partBox(win, .10, .321, .052, pine, sign * .211, 0, 0);
      for (const yy of [-.086, .086]) _partBox(win, .11, .029, .026, timber, sign * .211, yy, .029);
    }
  };
  const brace = (x, y, z, angle, side) => {
    const part = put(createTimberBrace({ width: .062, length: .352, depth: .061, material: timber }), 'frame', x, y, z, angle);
    part.rotateZ(side * .79);
  };
  for (let i = 0; i < 3; i++) {
    const y = ground + i * floor + .515;
    for (const z of [-.66, .66]) for (const side of [-1, 1]) addWindow(side * 1.303, y, z, side * Math.PI / 2, i > 0);
    for (const side of [-1, 1]) {
      const blocked = side > 0 ? front : rear ? [rear] : [];
      for (const x of [-.945, 0, .945]) if (i > 0 || !blocked.some(p => Math.abs(p.x - x) < .34)) {
        addWindow(x, y, side * 1.009, side < 0 ? Math.PI : 0, i > 0);
      }
      if (i > 0) for (const x of [-.45, .45]) brace(x, y - .263, side * 1.019, side < 0 ? Math.PI : 0, side * Math.sign(x));
    }
  }
  for (const p of front) {
    put(createDoor({ width: .434, height: .64, depth: .067, slabMaterial: oak, panelMaterial: pine,
      lintelMaterial: timber, lintelHeight: .07, handleMaterial: mats.gold, handleSize: .043 }), 'front-door', p.x, ground, 1.012);
    // Nested masonry treads align with each entrance but stop short of the plot edge.
    for (let i = 0; i < 3; i++) {
      const h = (i + 1) * .08, d = .43 - i * .106;
      detail('stair', .56 - i * .014, h, d, i === 2 ? sandstone : stone, p.x, .035 + h / 2, 1.04 + d / 2);
    }
  }

  gable(wallW, wallD, eave, rise, .107, shade, slate, oak);
  const pitch = Math.atan2(rise, wallW / 2);
  for (const s of [-1, 1]) for (let row = 0; row < 5; row++) {
    const x = .148 + row * .273;
    for (let i = 0; i < 8; i++) {
      const z = (i - 3.5) * .257 + (row % 2 === 0 ? 0 : .024);
      roofPart(detail('roof', .316, .029, .242, (row + i + (s > 0 ? 1 : 0)) % 4 ? slate : ridge,
        s * x, eave + rise - x * Math.tan(pitch) + .124, z)).rotation.z = -s * pitch;
    }
  }
  roofPart(detail('chimney', .286, .82, .318, mortar, -.63, eave + .715, -.51));
  for (let i = 0; i < 4; i++) roofPart(detail('chimney', .304, .116, .336, i % 2 ? stone : sandstone, -.63, eave + .69 + i * .115, -.51));
  roofPart(detail('chimney', .355, .092, .381, ridge, -.63, eave + 1.15, -.51));
  for (const side of [-1, 1]) {
    const end = put(createWindow({ width: .278, height: .251, frameMaterial: oak, glassMaterial: mats.gold, sillMaterial: timber }),
      'attic-window', 0, eave + .307, side * 1.001, side < 0 ? Math.PI : 0);
    end.traverse(o => { if (o.isMesh) roofPart(o); });
  }

  if (rear) {
    // Recessed, open woodshed: a delivery landing, partition and cut firewood, not a second building.
    const x = rear.x - .045;
    detail('service-bay', .626, .69, .082, oak, x, ground + .346, -.53);
    detail('service-bay', .08, .69, .475, timber, x - .306, ground + .346, -.755);
    for (const dx of [-.294, .289]) detail('service-bay', .071, .716, .092, oak, x + dx, ground + .35, -1.018);
    detail('service-bay', .679, .099, .093, timber, x, ground + .689, -1.061);
    detail('service-bay', .60, .142, .43, stone, x, .108, -1.246);
    detail('service-bay', .55, .116, .255, sandstone, x, .217, -1.166);
    roofPart(detail('service-bay', .684, .056, .405, pine, x, ground + .72, -1.217)).rotation.x = -.16;
    for (let i = 0; i < 4; i++) {
      detail('service-bay', .143, .056, .403, timber, x + (i - 1.5) * .151, ground + .035, -.796);
      for (let j = 0; j < (i < 2 ? 3 : 2); j++) {
        const px = x + (i - 1.5) * .129 + j * .012, py = ground + .113 + j * .102, pz = -.757 - (i % 2) * .024;
        detail('firewood', .121, .092, .371, timber, px, py, pz);
        detail('firewood', .092, .064, .016, splitWood, px, py, pz - .189);
      }
    }
    // A sack staged at the side of the landing, clear of the centre of the delivery face.
    detail('supply-sack', .132, .149, .156, mats.sack, x - .204, .349, -1.135);
    detail('supply-sack', .083, .043, .09, mats.sack, x - .204, .432, -1.135);
    detail('supply-sack', .078, .022, .091, oak, x - .204, .421, -1.135);
  }
  apartmentBatches.set(key, batchApartmentMeshes(g));
}

// Static facade details can share draw calls. Preserve surface normals, staged roof visibility,
// and audit roles while baking child transforms into model-local geometry (not world rotation).
function batchApartmentMeshes(g) {
  g.updateMatrixWorld(true);
  const inv = g.matrixWorld.clone().invert();
  const batches = new Map();
  g.traverse(mesh => {
    if (!mesh.isMesh) return;
    let role = 'other';
    for (let o = mesh; o !== g; o = o.parent) {
      if (o.userData.auditPart) { role = o.userData.auditPart; break; }
    }
    const { stage = 'body' } = mesh.userData;
    const key = `${mesh.material.id}/${role}/${stage}`;
    if (!batches.has(key)) batches.set(key, { material: mesh.material, role, stage, sources: [], count: 0 });
    const batch = batches.get(key);
    batch.sources.push(mesh);
    batch.count += mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count;
  });
  g.clear();
  const matrix = new THREE.Matrix4(), normalMatrix = new THREE.Matrix3(), point = new THREE.Vector3();
  for (const { material, role, stage, sources, count } of batches.values()) {
    const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2);
    let n = 0;
    for (const source of sources) {
      matrix.multiplyMatrices(inv, source.matrixWorld);
      normalMatrix.getNormalMatrix(matrix);
      const { position, normal, uv } = source.geometry.attributes;
      const idx = source.geometry.index;
      for (let i = 0, end = idx?.count ?? position.count; i < end; i++, n++) {
        const j = idx ? idx.getX(i) : i;
        point.fromBufferAttribute(position, j).applyMatrix4(matrix).toArray(positions, n * 3);
        point.fromBufferAttribute(normal, j).applyNormalMatrix(normalMatrix).toArray(normals, n * 3);
        uvs[n * 2] = uv.getX(j);
        uvs[n * 2 + 1] = uv.getY(j);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const mesh = new THREE.Mesh(geo, material);
    mesh.userData = { auditPart: role, stage };
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g.children.slice();
}
