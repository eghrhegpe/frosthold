// 建筑空间交互面：建筑定义声明合法访问点（局部坐标 + 用途 + 每次访问的通行代价），
// 占地区域复用 footprintCells() 推导外部边界，再旋转/吸附到实际格心。
// 访问点只描述“哪些外部边界格物理上可以交互”；占用与路径成本留给运行时各自计算。
// 未声明 accessPoints 的建筑保持旧的 siteApproach / buildingApproach 行为。
const ACCESS_CARGO_ROLES = ['cargo', 'input', 'output', 'storage'];

function matchAccessPurpose(roles, purpose) {
  const list = Array.isArray(roles) ? roles : [roles];
  if (!purpose || purpose === '*') return true;
  if (purpose === 'cargo') return list.some(r => ACCESS_CARGO_ROLES.includes(r));
  if (['input', 'output', 'storage'].includes(purpose)) return list.includes(purpose) || list.includes('cargo');
  return list.includes(purpose);
}

// 建筑局部点 -> 占地边界格。坐标与 Three.js Y 轴旋转及 meshOffset 保持同一口径。
// 3×3 等奇数占地先按 meshOffset 平移，再旋转，所以这里不能直接复用地图 floor 公式。
function buildingAccessSnapAxis(value) {
  const lo = Math.floor(value), hi = lo + 1;
  const dl = Math.abs(value - lo), dh = Math.abs(value - hi), m = Math.min(dl, dh), out = [];
  if (Math.abs(dl - m) < 1e-9) out.push(lo);
  if (Math.abs(dh - m) < 1e-9 && hi !== lo) out.push(hi);
  return out;
}

// ∂F：与占地四邻接、且不属于占地的可走边界格（仅几何；walkable 由 facts 另行判定）。
// P0：占地由生产 footprintCells 唯一定义，不再在访问模块复制 floor 公式。
function buildingAccessBoundaryCells(b) {
  const cells = footprintCells(b.type, b.x, b.z, b.rot || 0);
  const foot = new Set();
  for (const t of cells) if (t) foot.add(t.z * GRID_W + t.x);
  const boundary = new Set();
  for (const k of foot) {
    const gx = k % GRID_W, gz = (k - gx) / GRID_W;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = gx + dx, z = gz + dz;
      if (x < 0 || z < 0 || x >= GRID_W || z >= GRID_H) continue;
      const nk = z * GRID_W + x;
      if (foot.has(nk) || !grid[nk]) continue;
      boundary.add(nk);
    }
  }
  return [...boundary].sort((a, b) => a - b).map(k => {
    const gx = k % GRID_W, gz = Math.floor(k / GRID_W), t = grid[k];
    return {gx, gz, x: t.wx, z: t.wz};
  });
}

// 每个格保留按用途分开的规则（role -> 最小 penalty）；同一格同时承担 worker/input
// 等不同用途时不会因 Math.min 合并而丢失各自成本。
function buildingAccessRawCells(b) {
  const def = buildingDefs[b.type], pts = def && def.accessPoints;
  if (!pts || !pts.length) return [];
  const rot = (((b.rot || 0) % 4) + 4) % 4;
  const [ox, oz] = meshOffset(b.type, rot);
  const cx = b.x + ox, cz = b.z + oz;
  const th = rot * Math.PI / 2, cos = Math.cos(th), sin = Math.sin(th);
  const boundary = new Set(buildingAccessBoundaryCells(b).map(q => q.gz * GRID_W + q.gx));
  const map = new Map();
  for (const p of pts) {
    if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.z))) continue;
    const xw = cx + Number(p.x) * cos + Number(p.z) * sin;
    const zw = cz - Number(p.x) * sin + Number(p.z) * cos;
    const xs = buildingAccessSnapAxis(xw + HALF_W - .5), zs = buildingAccessSnapAxis(zw + HALF_H - .5);
    const roles = Array.isArray(p.roles) && p.roles.length ? p.roles : [p.role || 'cargo'];
    const penalty = Math.max(0, Number.isFinite(Number(p.penalty)) ? Number(p.penalty) : 0);
    for (const gx of xs) for (const gz of zs) {
      if (gx < 0 || gz < 0 || gx >= GRID_W || gz >= GRID_H) continue;
      const k = gz * GRID_W + gx;
      if (!boundary.has(k) || !grid[k]) continue;
      let cell = map.get(k);
      if (!cell) {
        const t = grid[k];
        cell = {gx, gz, x: t.wx, z: t.wz, rules: new Map()};
        map.set(k, cell);
      }
      for (const role of roles) {
        const key = String(role || 'cargo');
        const prev = cell.rules.get(key);
        cell.rules.set(key, prev === undefined ? penalty : Math.min(prev, penalty));
      }
    }
  }
  return [...map.values()].sort((a, b) => a.gz - b.gz || a.gx - b.gx).map(c => {
    const rules = [...c.rules.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([role, penalty]) => ({role, penalty}));
    return {gx: c.gx, gz: c.gz, x: c.x, z: c.z, rules, roles: rules.map(r => r.role)};
  });
}

// 纯几何筛选：只返回该用途下建筑定义明确允许的交互格，并带上该用途的 penalty。
// 返回对象仍保留所有 rules/roles，供旋转预览和 GameAPI 说明“这一格还能做什么”。
function buildingAccessCells(b, purpose) {
  const raw = buildingAccessRawCells(b);
  if (!raw.length) return [];
  const out = [];
  for (const cell of raw) {
    const matched = cell.rules.filter(r => matchAccessPurpose(r.role, purpose));
    if (!matched.length) continue;
    out.push({
      gx: cell.gx, gz: cell.gz, x: cell.x, z: cell.z,
      rules: cell.rules.map(r => ({role: r.role, penalty: r.penalty})),
      roles: cell.roles.slice(),
      matchedRoles: matched.map(r => r.role),
      penalty: Math.min(...matched.map(r => r.penalty))
    });
  }
  return out;
}

// 几何 + 地形事实：不包含工位占用、路径成本或村民状态，建造预览/GameAPI 可安全复用。
function buildingAccessFacts(b, purpose) {
  const raw = buildingAccessRawCells(b);
  const declared = raw.length > 0;
  const mark = c => {
    const ok = walkable(c.gx, c.gz);
    return {...c, walkable: ok, blocked: !ok};
  };
  return {
    type: b.type, rot: (((b.rot || 0) % 4) + 4) % 4,
    purpose: purpose || '*', declared, hasAccessDef: declared,
    cells: declared ? buildingAccessCells(b, purpose).map(mark) : [],
    boundary: buildingAccessBoundaryCells(b).map(mark)
  };
}

// 运行时选择：只考虑建筑定义声明且匹配用途的格；对每个候选格按
// pathCost + penalty 比较（不是先按路径成本选最近再事后加惩罚）。
function buildingAccessChoose(b, v, purpose) {
  const cells = buildingAccessCells(b, purpose);
  if (!cells.length) return null;
  const spots = workSpots(v);
  const candidates = cells.filter(c => freeStation(spots, c.x, c.z))
    .map(c => ({...c, penalty: Number(c.penalty) || 0}));
  if (!candidates.length) return null;
  const ap = reachableApproach(v, candidates, null, null,
    a => (Number(a.pathCost) || 0) + (Number(a.penalty) || 0));
  if (!ap) return null;
  ap.accessPenalty = Number(ap.penalty) || 0;
  ap.accessScore = (Number(ap.pathCost) || 0) + ap.accessPenalty;
  return ap;
}

// 初始生产建筑声明：水磨正面（+Z）是门口/粉袋/原粮袋所在的服务面，通行代价最低；
// 另外三侧作为建筑定义明确允许的现场作业面，保留旧世界任意朝向仍可工作的可达性，
// 但需要付出绕行/搬运惩罚。这里不是把“任意可走边界”当入口：未列出的格不合法。
buildingDefs.mill.accessPoints = [
  {x: 0, z: 1.5, roles: ['worker', 'input', 'output'], penalty: 0},
  {x: 0, z: -1.5, roles: ['worker', 'input', 'output'], penalty: 2},
  {x: -1.5, z: 0, roles: ['worker', 'input', 'output'], penalty: 2},
  {x: 1.5, z: 0, roles: ['worker', 'input', 'output'], penalty: 2}
];
